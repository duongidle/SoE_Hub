import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { automationMatcher, processQueuedRuns, type RunnerDeps } from "../src/modules/automation";
import { prefilterOf, surelyNoMatch } from "../src/modules/automation/matcher";
import { evaluateCondition } from "../src/modules/automation/expressions";
import { countStartedRun, NO_MATCH_REASON } from "../src/modules/automation/runner";
import { setRunnerWaker } from "../src/modules/automation/run-model";
import { as, drainOutbox, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** 13F-A: the matcher filters before it queues, the hourly cap counts runs that really started, the runner is woken at once. Invented data only. */
let t: TestApp;
let org: Org;
type Who = ReturnType<typeof as>;
let userA1: Who, admin: Who;
let deps: RunnerDeps;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  userA1 = as(t, org.userA1.id);
  admin = as(t, org.admin.id);
  await unlimit(t, org.userA1.id);
  deps = { db: t.c.db.db, executor: t.c.executor, registry: t.c.registry, logger: t.c.logger, retryBaseMs: 1 };
  const cur = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === "automation.max_personal");
  await admin("system.setting.set", { key: "automation.max_personal", value: 200, ...(cur ? { version: cur.version } : {}) });
});
afterAll(async () => {
  await t.close();
});

const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, label: id, config });
const edge = (source: string, target: string) => ({ source, target, handle: null });
async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await drainOutbox(t);
    if ((await processQueuedRuns(deps)) === 0) break;
  }
}
async function publish(flow: unknown, settings?: Record<string, unknown>) {
  const a = await userA1("automation.automation.create", { kind: "personal", name: `Q ${randomUUID().slice(0, 6)}`, flow, settings });
  await userA1("automation.automation.publish", { id: a.id, etag: a.draft_etag });
  return a.id as string;
}
type RunRow = { status: string; reason: string | null };
const runsOf = async (id: string) => ((await userA1("automation.run.list", { automation_id: id, limit: 200, include_no_match: "true" })).items as RunRow[]).reverse();
const rules = (...r: { left: string; op: string; right?: string }[]) => ({ mode: "rules", match: "all", rules: r });

describe("prefilter (pure)", () => {
  const cond = (left: string, op: string, right: string) => rules({ left, op, right });
  it("takes only positive rules on plain references with a fixed non-empty text", () => {
    expect(prefilterOf("t1", cond("{t1.changes.a.new}", "eq", "Won"))).not.toBeNull();
    expect(prefilterOf("t1", cond("{t1.row.a}", "contains", "x"))?.usesRow).toBe(true);
    expect(prefilterOf("t1", cond("{t1.changes.a.new}", "neq", "Won"))).toBeNull();
    expect(prefilterOf("t1", cond("{t1.changes.a.new}", "empty", ""))).toBeNull();
    expect(prefilterOf("t1", cond("{t1.changes.a.new}", "eq", ""))).toBeNull();
    expect(prefilterOf("t1", cond("{t1.changes.a.new}", "eq", "{t1.row.b}"))).toBeNull();
    expect(prefilterOf("t1", cond("{t1.changes.a}", "eq", "x"))).toBeNull();
    expect(prefilterOf("t1", cond("{t2.row.a}", "eq", "x"))).toBeNull();
    expect(prefilterOf("t1", { mode: "formula", formula: "=1" })).toBeNull();
  });
  it("drops only a surely false condition; a doubt (row not read) queues the run", () => {
    const p = prefilterOf("t1", cond("{t1.changes.a.new}", "eq", "Won"))!;
    const now = new Date();
    expect(surelyNoMatch(p, null, { a: { old: "x", new: "Lost" } }, now)).toBe(true);
    expect(surelyNoMatch(p, null, { a: { old: "x", new: "won" } }, now)).toBe(false);
    expect(surelyNoMatch(p, null, undefined, now)).toBe(true);
    const q = prefilterOf("t1", cond("{t1.row.a}", "eq", "Won"))!;
    expect(surelyNoMatch(q, null, undefined, now)).toBe(false);
    expect(surelyNoMatch(q, { a: "Won" }, undefined, now)).toBe(false);
    expect(surelyNoMatch(q, { a: "Lost" }, undefined, now)).toBe(true);
  });
  it("never says no where the runner could say yes: a column the automation cannot see is blank there, and blank fails every accepted rule", () => {
    const ops = ["eq", "gt", "gte", "contains", "starts_with", "ends_with"];
    for (const op of ops) for (const right of ["Won", "5", "a", "0"]) {
      const spec = rules({ left: "{t1.row.a}", op, right });
      const blank = evaluateCondition(spec as never, { t1: { row: {}, changes: {} } });
      expect(blank, `${op} ${right}`).toEqual({ ok: true, value: false });
      const blankNull = evaluateCondition(spec as never, { t1: { row: { a: null }, changes: {} } });
      expect(blankNull, `${op} ${right}`).toEqual({ ok: true, value: false });
    }
  });
});

describe("the matcher queues only what can match", () => {
  const mk = () => makeTable(userA1, { columns: [{ name: "Trạng thái", type: "text" }, { name: "Loại", type: "single_select", config: { options: [{ name: "A" }, { name: "B" }] } }, { name: "Ghi chú", type: "text" }] });
  it("a condition on the changed value: rows that cannot match make no run; the matching ones run; a redelivered event makes none more", async () => {
    const m = await mk();
    const st = m.cols["Trạng thái"]!.key;
    const id = await publish({
      nodes: [node("t1", "trigger.row.updated", { table_id: m.tableId, columns: [st], condition: rules({ left: `{t1.changes.${st}.new}`, op: "eq", right: "Won" }) }), node("n1", "logic.stop", {})],
      edges: [edge("t1", "n1")],
    });
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push((await userA1("datahub.row.create", { table_id: m.tableId, data: { [st]: "Open" } })).id);
    for (const [i, rid] of ids.entries()) {
      const r = await userA1("datahub.row.get", { table_id: m.tableId, row_id: rid });
      await userA1("datahub.row.update", { table_id: m.tableId, row_id: rid, data: { [st]: i < 2 ? "Won" : "Lost" }, version: r.version });
    }
    await settle();
    const runs = await runsOf(id);
    expect(runs.map((r) => r.status)).toEqual(["succeeded", "succeeded"]);
    const [ev] = (await t.c.db.db.execute(sql`SELECT * FROM outbox WHERE event = 'datahub.row.updated' AND payload->>'table_id' = ${m.tableId} ORDER BY created_at DESC LIMIT 1`)).rows as { id: string; event: string; payload: unknown; actor: unknown; created_at: Date }[];
    await automationMatcher.handle({ id: ev!.id, event: ev!.event, payload: ev!.payload, actor: ev!.actor, createdAt: new Date(ev!.created_at) } as never, t.c.db.db);
    expect(await runsOf(id)).toHaveLength(2);
  });

  it("a condition on the current row (one read of the rows for the event): a non-matching row makes no run", async () => {
    const m = await mk();
    const st = m.cols["Trạng thái"]!.key;
    const id = await publish({
      nodes: [node("t1", "trigger.row.created", { table_id: m.tableId, condition: rules({ left: `{t1.row.${st}}`, op: "contains", right: "vip" }) }), node("n1", "logic.stop", {})],
      edges: [edge("t1", "n1")],
    });
    for (const v of ["khach vip", "thuong", "VIP 2", null]) await userA1("datahub.row.create", { table_id: m.tableId, data: v ? { [st]: v } : {} });
    await settle();
    expect((await runsOf(id)).map((r) => r.status)).toEqual(["succeeded", "succeeded"]);
  });

  it("a condition the matcher cannot judge (a select column, a 'not equal' rule) is still decided by the runner: a no-match run is kept", async () => {
    const m = await mk();
    const st = m.cols["Trạng thái"]!.key;
    const ty = m.cols["Loại"]!.key;
    const a = await publish({
      nodes: [node("t1", "trigger.row.created", { table_id: m.tableId, condition: rules({ left: `{t1.row.${ty}}`, op: "eq", right: "A" }) }), node("n1", "logic.stop", {})],
      edges: [edge("t1", "n1")],
    });
    const b = await publish({
      nodes: [node("t1", "trigger.row.created", { table_id: m.tableId, condition: rules({ left: `{t1.row.${st}}`, op: "neq", right: "X" }) }), node("n1", "logic.stop", {})],
      edges: [edge("t1", "n1")],
    });
    await userA1("datahub.row.create", { table_id: m.tableId, data: { [ty]: "B", [st]: "X" } });
    await userA1("datahub.row.create", { table_id: m.tableId, data: { [ty]: "A", [st]: "Y" } });
    await settle();
    expect((await runsOf(a)).map((r) => r.status)).toEqual(["skipped", "succeeded"]);
    expect((await runsOf(a))[0]!.reason).toBe(NO_MATCH_REASON);
    expect((await runsOf(b)).map((r) => r.status)).toEqual(["skipped", "succeeded"]);
  });
});

describe("hourly cap", () => {
  it("counts runs that really started: queued and no-match runs do not count", async () => {
    const m = await makeTable(userA1, { columns: [{ name: "Trạng thái", type: "text" }] });
    const st = m.cols["Trạng thái"]!.key;
    // "not equal" is left to the runner: 6 rows queue 6 runs, 4 end as no match; only the 2 that held count against the cap of 3.
    const id = await publish({
      nodes: [node("t1", "trigger.row.created", { table_id: m.tableId, condition: rules({ left: `{t1.row.${st}}`, op: "neq", right: "X" }) }), node("n1", "logic.stop", {})],
      edges: [edge("t1", "n1")],
    }, { hourly_cap: 3 });
    for (const v of ["X", "X", "A", "X", "B", "X"]) await userA1("datahub.row.create", { table_id: m.tableId, data: { [st]: v } });
    await settle();
    expect((await userA1("automation.automation.get", { id })).status).toBe("active");
    const runs = await runsOf(id);
    expect(runs.filter((r) => r.status === "succeeded")).toHaveLength(2);
    expect(runs.filter((r) => r.reason === NO_MATCH_REASON)).toHaveLength(4);
    const [c] = (await t.c.db.db.execute(sql`SELECT runs FROM automation_hour_counters WHERE automation_id = ${id}::uuid`)).rows as { runs: number }[];
    expect(c!.runs).toBe(2);
  });

  it("the counter is raised atomically: parallel calls get distinct numbers", async () => {
    const id = await publish({ nodes: [node("t1", "trigger.manual", {}), node("n1", "logic.stop", {})], edges: [edge("t1", "n1")] });
    const got = await Promise.all(Array.from({ length: 20 }, () => countStartedRun(t.c.db.db, id)));
    expect([...got].sort((x, y) => x - y)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
});

describe("waking the runner", () => {
  it("the matcher wakes the runner right after it queued runs, and not when it queued none", async () => {
    const m = await makeTable(userA1, { columns: [{ name: "Trạng thái", type: "text" }] });
    const st = m.cols["Trạng thái"]!.key;
    await publish({ nodes: [node("t1", "trigger.row.created", { table_id: m.tableId, condition: rules({ left: `{t1.row.${st}}`, op: "eq", right: "go" }) }), node("n1", "logic.stop", {})], edges: [edge("t1", "n1")] });
    let woke = 0;
    setRunnerWaker(() => void woke++);
    try {
      await userA1("datahub.row.create", { table_id: m.tableId, data: { [st]: "no" } });
      await drainOutbox(t);
      expect(woke).toBe(0);
      await userA1("datahub.row.create", { table_id: m.tableId, data: { [st]: "go" } });
      await drainOutbox(t);
      expect(woke).toBeGreaterThan(0);
    } finally {
      setRunnerWaker(null);
    }
    await settle();
  });
});
