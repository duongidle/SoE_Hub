import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { isHumanOnlyBlockedActor } from "../src/core/ai-gate";
import { automationMatcher, claimRun, executeRun, processQueuedRuns, purgeRuns, resumeStaleRuns, runScheduleTick, type RunnerDeps } from "../src/modules/automation";
import { scheduleHits, vnTime } from "../src/modules/automation/maintenance";
import { maskForStore, NO_MATCH_REASON } from "../src/modules/automation/runner";
import { actorOf, as, drainOutbox, fails, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** 13A-2: the matcher, the queue, the runner and the clean-up of Automation (design module13 5, 6, 8). Invented data only. */
let t: TestApp;
let org: Org;
type Who = ReturnType<typeof as>;
let userA1: Who, userA2: Who, mgrA: Who, admin: Who;
let deps: RunnerDeps;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  userA1 = as(t, org.userA1.id);
  userA2 = as(t, org.userA2.id);
  mgrA = as(t, org.mgrA.id);
  admin = as(t, org.admin.id);
  await unlimit(t, org.userA1.id);
  await unlimit(t, org.userA2.id);
  deps = { db: t.c.db.db, executor: t.c.executor, registry: t.c.registry, logger: t.c.logger, retryBaseMs: 1 };
  const cur = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === "automation.max_personal");
  await admin("system.setting.set", { key: "automation.max_personal", value: 200, ...(cur ? { version: cur.version } : {}) });
});
afterAll(async () => {
  await t.close();
});

const node = (id: string, type: string, config: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id, type, label: id, config, ...extra });
const edge = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });
const fixed = (value: unknown) => ({ mode: "fixed", value });

/** Delivers the outbox (the matcher queues runs) and runs the queue, until nothing is left. */
async function settle(): Promise<number> {
  let ran = 0;
  for (let i = 0; i < 12; i++) {
    await drainOutbox(t);
    const n = await processQueuedRuns(deps);
    ran += n;
    if (n === 0) {
      await drainOutbox(t);
      if ((await processQueuedRuns(deps)) === 0) break;
    }
  }
  return ran;
}

async function table(who: Who, columns: { name: string; type: string; config?: unknown; unique?: boolean }[] = [{ name: "Tên", type: "text" }, { name: "Trạng thái", type: "text" }, { name: "Ghi chú", type: "text" }, { name: "Giá", type: "number" }]) {
  return makeTable(who, { columns });
}
type Made = Awaited<ReturnType<typeof table>>;
const key = (m: Made, name: string) => m.cols[name]!.key;

/** Creates, publishes and returns an automation of `who`. */
async function publish(who: Who, flow: unknown, o: { name?: string; kind?: "personal" | "tree"; settings?: Record<string, unknown>; tree_manager_id?: string } = {}) {
  const a = await who("automation.automation.create", { kind: o.kind ?? "personal", name: o.name ?? `A ${randomUUID().slice(0, 6)}`, flow, settings: o.settings, tree_manager_id: o.tree_manager_id });
  await who("automation.automation.publish", { id: a.id, etag: a.draft_etag });
  return a.id as string;
}
type RunRow = { id: string; status: string; reason: string | null; chain_depth: number; trigger: { kind: string; row_id?: string } };
const runsOf = async (who: Who, automation_id: string, include_no_match = true) => ((await who("automation.run.list", { automation_id, limit: 200, include_no_match: String(include_no_match) })).items as RunRow[]).reverse();
const detail = (who: Who, id: string) => who("automation.run.get", { id }) as Promise<{ status: string; reason: string | null; steps: { node_id: string; status: string; output: any; input: any; error: any }[] }>; // eslint-disable-line @typescript-eslint/no-explicit-any
const inbox = async (who: Who) => ((await who("notification.list", { limit: 100 })).items as { type: string; title: string; body: string }[]);

describe("trigger: a row is created", () => {
  it("queues one run per row, runs the steps, writes each step and tells the person", async () => {
    const m = await table(userA1);
    const id = await publish(userA1, {
      nodes: [
        node("t1", "trigger.row.created", { table_id: m.tableId }),
        node("n1", "logic.set_variable", { variables: [{ name: "gia", value: fixed("{t1.row.${KEY_GIA}}") }] }),
        node("n2", "notify.send", { recipients: [{ kind: "user", user_id: org.userA1.id }], title: "Dòng mới {t1.row_id}", body: "Tên: {t1.row.${KEY_TEN}}, giá {n1.gia}" }),
      ].map((n) => JSON.parse(JSON.stringify(n).replace("${KEY_GIA}", key(m, "Giá")).replace("${KEY_TEN}", key(m, "Tên")))),
      edges: [edge("t1", "n1"), edge("n1", "n2")],
    });
    const row = await userA1("datahub.row.create", { table_id: m.tableId, data: { [key(m, "Tên")]: "Công ty X", [key(m, "Giá")]: 1500 } });
    await settle();
    const runs = await runsOf(userA1, id);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.status).toBe("succeeded");
    expect(runs[0]!.trigger.row_id).toBe(row.id);
    const d = await detail(userA1, runs[0]!.id);
    expect(d.steps.map((s) => [s.node_id, s.status])).toEqual([["t1", "succeeded"], ["n1", "succeeded"], ["n2", "succeeded"]]);
    expect(d.steps[1]!.output).toEqual({ gia: 1500 });
    const note = (await inbox(userA1)).find((n) => n.title === `Dòng mới ${row.id}`);
    expect(note?.body).toBe("Tên: Công ty X, giá 1500");
  });

  it("a delivered-again event makes no second run, and an event nobody listens to makes none", async () => {
    const m = await table(userA1);
    const id = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("n1", "logic.stop", {})], edges: [edge("t1", "n1")] });
    const other = await table(userA1);
    await userA1("datahub.row.create", { table_id: other.tableId, data: {} });
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await settle();
    expect(await runsOf(userA1, id)).toHaveLength(1);
    const [ev] = (await t.c.db.db.execute(sql`SELECT * FROM outbox WHERE event = 'datahub.row.created' AND payload->>'table_id' = ${m.tableId} ORDER BY created_at DESC LIMIT 1`)).rows as { id: string; event: string; payload: unknown; actor: unknown; created_at: Date }[];
    const row = { id: ev!.id, event: ev!.event, payload: ev!.payload, actor: ev!.actor, createdAt: new Date(ev!.created_at) } as never;
    await automationMatcher.handle(row, t.c.db.db);
    await automationMatcher.handle(row, t.c.db.db);
    expect(await runsOf(userA1, id)).toHaveLength(1);
  });
});

describe("trigger: a row changes (old -> new, condition, becomes true)", () => {
  it("gives the changes with old and new, only for the chosen columns, and checks the condition", async () => {
    const m = await table(userA1);
    const st = key(m, "Trạng thái");
    const id = await publish(userA1, {
      nodes: [
        node("t1", "trigger.row.updated", { table_id: m.tableId, columns: [st], condition: { mode: "rules", match: "all", rules: [{ left: `{t1.changes.${st}.new}`, op: "eq", right: "Won" }] } }),
        node("n1", "logic.set_variable", { variables: [{ name: "before", value: fixed(`{t1.changes.${st}.old}`) }] }),
      ],
      edges: [edge("t1", "n1")],
    });
    const row = await userA1("datahub.row.create", { table_id: m.tableId, data: { [st]: "Open" } });
    await userA1("datahub.row.update", { table_id: m.tableId, row_id: row.id, data: { [key(m, "Ghi chú")]: "x" }, version: row.version });
    const r2 = await userA1("datahub.row.get", { table_id: m.tableId, row_id: row.id });
    await userA1("datahub.row.update", { table_id: m.tableId, row_id: row.id, data: { [st]: "Lost" }, version: r2.version });
    const r3 = await userA1("datahub.row.get", { table_id: m.tableId, row_id: row.id });
    await userA1("datahub.row.update", { table_id: m.tableId, row_id: row.id, data: { [st]: "Won" }, version: r3.version });
    await settle();
    const runs = await runsOf(userA1, id);
    // The note edit has no "Trạng thái" change: no run. Open -> Lost never matches "Won": the matcher does not even queue it (13F-A); Lost -> Won runs.
    expect(runs.map((r) => r.status)).toEqual(["succeeded"]);
    const d = await detail(userA1, runs[0]!.id);
    expect(d.steps[1]!.output).toEqual({ before: "Lost" });
    expect(((await runsOf(userA1, id, false)) as RunRow[]).map((r) => r.status)).toEqual(["succeeded"]);
  });

  it("only when it becomes true: a later edit of a row that already matches does not run again", async () => {
    const m = await table(userA1);
    const st = key(m, "Trạng thái");
    const id = await publish(userA1, {
      nodes: [node("t1", "trigger.row.changed", { table_id: m.tableId, only_when_becomes_match: true, condition: { mode: "rules", match: "all", rules: [{ left: `{t1.row.${st}}`, op: "eq", right: "Won" }] } }), node("n1", "logic.stop", {})],
      edges: [edge("t1", "n1")],
    });
    const row = await userA1("datahub.row.create", { table_id: m.tableId, data: { [st]: "Open" } });
    await userA1("datahub.row.update", { table_id: m.tableId, row_id: row.id, data: { [st]: "Won" }, version: row.version });
    const r2 = await userA1("datahub.row.get", { table_id: m.tableId, row_id: row.id });
    await userA1("datahub.row.update", { table_id: m.tableId, row_id: row.id, data: { [key(m, "Ghi chú")]: "đã chốt" }, version: r2.version });
    await settle();
    // created (Open: no match), Open -> Won (runs), note edit while Won (matched before too: no run).
    expect((await runsOf(userA1, id)).map((r) => r.status)).toEqual(["skipped", "succeeded", "skipped"]);
  });

  it("a deleted row triggers with the row as it was", async () => {
    const m = await table(userA1);
    const id = await publish(userA1, { nodes: [node("t1", "trigger.row.deleted", { table_id: m.tableId }), node("n1", "logic.set_variable", { variables: [{ name: "ten", value: fixed(`{t1.row.${key(m, "Tên")}}`) }] })], edges: [edge("t1", "n1")] });
    const row = await userA1("datahub.row.create", { table_id: m.tableId, data: { [key(m, "Tên")]: "Sắp xoá" } });
    await userA1("datahub.row.delete", { table_id: m.tableId, row_id: row.id });
    await settle();
    const [run] = await runsOf(userA1, id);
    expect(run!.status).toBe("succeeded");
    expect((await detail(userA1, run!.id)).steps[1]!.output).toEqual({ ten: "Sắp xoá" });
  });
});

describe("the flag only_when_becomes_match of an old draft", () => {
  it("is ignored for a new row: it still runs", async () => {
    const m = await table(userA1);
    const st = key(m, "Trạng thái");
    const id = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId, only_when_becomes_match: true, condition: { mode: "rules", match: "all", rules: [{ left: `{t1.row.${st}}`, op: "eq", right: "Open" }] } }), node("n1", "logic.stop", {})], edges: [edge("t1", "n1")] });
    await userA1("datahub.row.create", { table_id: m.tableId, data: { [st]: "Open" } });
    await settle();
    expect((await runsOf(userA1, id)).map((r) => r.status)).toEqual(["succeeded"]);
  });
  it("is ignored for a deleted row: it still runs", async () => {
    const m = await table(userA1);
    const nm = key(m, "Tên");
    const id = await publish(userA1, { nodes: [node("t1", "trigger.row.deleted", { table_id: m.tableId, only_when_becomes_match: true, condition: { mode: "rules", match: "all", rules: [{ left: `{t1.row.${nm}}`, op: "eq", right: "Sắp xoá" }] } }), node("n1", "logic.stop", {})], edges: [edge("t1", "n1")] });
    const row = await userA1("datahub.row.create", { table_id: m.tableId, data: { [nm]: "Sắp xoá" } });
    await userA1("datahub.row.delete", { table_id: m.tableId, row_id: row.id });
    await settle();
    expect((await runsOf(userA1, id)).map((r) => r.status)).toEqual(["succeeded"]);
  });
});

describe("the queue", () => {
  it("runs of one automation and one record go one after the other, oldest first", async () => {
    const m = await table(userA1);
    const id = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("n1", "logic.stop", {})], edges: [edge("t1", "n1")] });
    const a = await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await drainOutbox(t);
    // Two more runs on the same record, as a second change would make them.
    const [first] = await runsOf(userA1, id);
    const ids = [randomUUID(), randomUUID()];
    for (const rid of ids) await t.c.db.db.execute(sql`INSERT INTO automation_runs (id, automation_id, version_id, trigger_key, trigger, status, record_key) SELECT ${rid}::uuid, automation_id, version_id, ${rid}, trigger, 'queued', record_key FROM automation_runs WHERE /*scope:system*/ id = ${first!.id}::uuid`);
    const c1 = await claimRun(t.c.db.db);
    expect(c1?.id).toBe(first!.id);
    // The record is busy: nothing else of this record can start while the first one runs.
    expect(await claimRun(t.c.db.db)).toBeNull();
    await executeRun(deps, c1!);
    const c2 = await claimRun(t.c.db.db);
    expect(c2?.id).toBe(ids[0]);
    expect(await claimRun(t.c.db.db)).toBeNull();
    await executeRun(deps, c2!);
    expect((await claimRun(t.c.db.db))?.id).toBe(ids[1]);
    expect(a.id).toBeTruthy();
  });

  it("a run left running by a dead worker is queued again and does not repeat what it did", async () => {
    const m = await table(userA1);
    const id = await publish(userA1, {
      nodes: [
        node("t1", "trigger.row.created", { table_id: m.tableId }),
        node("n1", "data.row.create", { table_id: m.tableId, values: { [key(m, "Tên")]: fixed("bản sao") } }),
        node("n2", "data.row.create", { table_id: m.tableId, values: { [key(m, "Tên")]: fixed("bản sao 2") } }),
      ],
      edges: [edge("t1", "n1"), edge("n1", "n2")],
    }, { settings: { ignore_own_changes: true } });
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await settle();
    const [run] = await runsOf(userA1, id);
    expect(run!.status).toBe("succeeded");
    const count = async () => ((await t.c.db.db.execute(sql`SELECT count(*)::int AS n FROM dh_rows WHERE /*scope:system*/ table_id = ${m.tableId}::uuid`)).rows[0] as { n: number }).n;
    expect(await count()).toBe(3);
    // The worker "died" after step n1: n2 never finished, the heartbeat is old.
    await t.c.db.db.execute(sql`UPDATE automation_runs SET status = 'running', finished_at = NULL, heartbeat_at = now() - interval '1 hour', state = state #- '{out,n2#0}' WHERE /*scope:system*/ id = ${run!.id}::uuid`);
    await t.c.db.db.execute(sql`DELETE FROM automation_run_steps WHERE /*scope:system*/ run_id = ${run!.id}::uuid AND node_id = 'n2'`);
    expect(await resumeStaleRuns(t.c.db.db)).toBeGreaterThanOrEqual(1);
    await processQueuedRuns(deps);
    expect((await runsOf(userA1, id))[0]!.status).toBe("succeeded");
    // n1 was not run again, and n2 ran again with the same Idempotency-Key: its stored answer came back, no row was added.
    expect(await count()).toBe(3);
    const steps = (await detail(userA1, run!.id)).steps.map((s) => s.node_id);
    expect(steps.filter((s) => s === "n1")).toHaveLength(1);
    expect(steps.filter((s) => s === "n2")).toHaveLength(1);
  });
});

describe("chains, own changes, hourly cap", () => {
  it("a chain stops at depth 3: the run over it is skipped with a reason", async () => {
    const m = await table(userA1);
    const id = await publish(userA1, {
      nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("n1", "data.row.create", { table_id: m.tableId, values: { [key(m, "Tên")]: fixed("lặp") } })],
      edges: [edge("t1", "n1")],
    }, { settings: { ignore_own_changes: false } });
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await settle();
    const runs = await runsOf(userA1, id);
    expect(runs.map((r) => [r.chain_depth, r.status])).toEqual([[0, "succeeded"], [1, "succeeded"], [2, "succeeded"], [3, "succeeded"], [4, "skipped"]]);
    expect(runs[4]!.reason).toMatch(/quá sâu/);
  });

  it("changes the automation made itself are ignored by default", async () => {
    const m = await table(userA1);
    const id = await publish(userA1, {
      nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("n1", "data.row.create", { table_id: m.tableId, values: { [key(m, "Tên")]: fixed("một lần") } })],
      edges: [edge("t1", "n1")],
    });
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await settle();
    expect(await runsOf(userA1, id)).toHaveLength(1);
  });

  it("over the hourly cap (runs that really started) the automation pauses itself, tells its owner and cancels the rest", async () => {
    const m = await table(userA1);
    const id = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("n1", "logic.stop", {})], edges: [edge("t1", "n1")] }, { settings: { hourly_cap: 3 } });
    for (let i = 0; i < 5; i++) await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await settle();
    const a = await userA1("automation.automation.get", { id });
    expect(a.status).toBe("paused");
    expect(a.paused_reason).toMatch(/Vượt 3 lượt/);
    const runs = await runsOf(userA1, id);
    // Three runs started (within the cap); the fourth went over and paused it; the fifth was cancelled.
    expect(runs.filter((r) => r.status === "succeeded")).toHaveLength(3);
    expect(runs.filter((r) => r.status === "skipped")).toHaveLength(1);
    expect(runs.filter((r) => r.status === "cancelled")).toHaveLength(1);
    expect((await inbox(userA1)).some((n) => n.type === "automation.paused" && n.title.includes("tự tạm dừng"))).toBe(true);
    const att = await userA1("automation.attention.list");
    expect(att.paused.map((p: { id: string }) => p.id)).toContain(id);
  });
});

describe("permissions of a run", () => {
  it("a personal automation cannot write a table that is not its owner's: the run fails and the owner is told", async () => {
    const mine = await table(userA1);
    const theirs = await table(userA2);
    const id = await publish(userA1, {
      nodes: [node("t1", "trigger.row.created", { table_id: mine.tableId }), node("n1", "data.row.create", { table_id: theirs.tableId, values: { [key(theirs, "Tên")]: fixed("lén") } })],
      edges: [edge("t1", "n1")],
    });
    await userA1("datahub.row.create", { table_id: mine.tableId, data: {} });
    await settle();
    const [run] = await runsOf(userA1, id);
    expect(run!.status).toBe("failed");
    const d = await detail(userA1, run!.id);
    expect(d.steps.find((s) => s.node_id === "n1")!.status).toBe("failed");
    expect(d.steps.find((s) => s.node_id === "n1")!.error.code).toMatch(/not_found|forbidden/);
    expect(((await t.c.db.db.execute(sql`SELECT count(*)::int AS n FROM dh_rows WHERE /*scope:system*/ table_id = ${theirs.tableId}::uuid`)).rows[0] as { n: number }).n).toBe(0);
    expect((await inbox(userA1)).some((n) => n.type === "automation.run_failed")).toBe(true);
    expect((await userA1("automation.attention.list")).groups.flatMap((g: { run_ids: string[] }) => g.run_ids)).toContain(run!.id);
    await userA1("automation.run.dismiss", { id: run!.id });
    expect((await userA1("automation.attention.list")).groups.flatMap((g: { run_ids: string[] }) => g.run_ids)).not.toContain(run!.id);
  });

  it("an automation never ticks a task only a person may tick (human_only)", async () => {
    const m = await table(userA1);
    const task = await userA1("workspace.task.create", { name: "Chỉ người thật", human_only: true, assignee_id: org.userA1.id });
    const id = await publish(userA1, {
      nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("n1", "task.set_status", { task_id: task.id, status: "done" })],
      edges: [edge("t1", "n1")],
    });
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await settle();
    const [run] = await runsOf(userA1, id);
    expect(run!.status).toBe("failed");
    expect((await detail(userA1, run!.id)).steps[1]!.error.code).toBe("ai_not_allowed");
    expect((await userA1("workspace.task.get", { id: task.id })).status).toBe("todo");
    expect(isHumanOnlyBlockedActor(actorOf(org.userA1.id, "automation"))).toBe(true);
    expect(isHumanOnlyBlockedActor(actorOf(org.userA1.id, "mcp"))).toBe(true);
    expect(isHumanOnlyBlockedActor(actorOf(org.userA1.id, "web"))).toBe(false);
  });

  it("an operation the policy closes to automations stops the step (and an automation cannot call automation.*)", async () => {
    const m = await table(userA1);
    const id = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("n1", "operation.call", { operation: "workspace.task.list", input: {} })], edges: [edge("t1", "n1")] });
    // The catalog accepts what is allowed; a closed one is refused at publish and again at run time (the flow below is stored behind the check).
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await settle();
    expect((await runsOf(userA1, id))[0]!.status).toMatch(/succeeded|failed/);
    await t.c.db.db.execute(sql`UPDATE automation_versions SET flow = jsonb_set(flow, '{nodes,1,config,operation}', '"automation.automation.delete"') WHERE /*scope:system*/ automation_id = ${id}::uuid`);
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await settle();
    const last = (await runsOf(userA1, id)).pop()!;
    expect(last.status).toBe("failed");
    expect((await detail(userA1, last.id)).steps[1]!.error.code).toBe("automation_forbidden");
  });

  it("a notice shows a row's value only to people who can see the row (— for the others)", async () => {
    const m = await table(userA1);
    const ten = key(m, "Tên");
    const id = await publish(userA1, {
      nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("n1", "notify.send", { recipients: [{ kind: "user", user_id: org.userA1.id }, { kind: "user", user_id: org.userA2.id }], title: "Có dòng", body: `Tên {t1.row.${ten}}` })],
      edges: [edge("t1", "n1")],
    });
    await userA1("datahub.row.create", { table_id: m.tableId, data: { [ten]: "Bí mật" } });
    await settle();
    expect((await runsOf(userA1, id))[0]!.status).toBe("succeeded");
    expect((await inbox(userA1)).find((n) => n.title === "Có dòng")?.body).toBe("Tên Bí mật");
    expect((await inbox(userA2)).find((n) => n.title === "Có dòng")?.body).toBe("Tên —");
  });
});

describe("steps: data, loop of values, errors", () => {
  it("find, update, upsert, delete and a condition with two branches", async () => {
    const m = await table(userA1, [{ name: "Tên", type: "text", unique: true }, { name: "Trạng thái", type: "text" }, { name: "Giá", type: "number" }]);
    const [ten, st, gia] = [key(m, "Tên"), key(m, "Trạng thái"), key(m, "Giá")];
    const seed = await userA1("datahub.row.create", { table_id: m.tableId, data: { [ten]: "Cũ", [st]: "Open", [gia]: 10 } });
    const trigger = await table(userA1);
    const id = await publish(userA1, {
      nodes: [
        node("t1", "trigger.row.created", { table_id: trigger.tableId }),
        node("f1", "data.row.find_one", { table_id: m.tableId, filter: { mode: "rules", match: "all", rules: [{ left: ten, op: "eq", right: "Cũ" }] } }),
        node("c1", "logic.condition", { condition: { mode: "formula", formula: "=[f1.found]" } }),
        node("u1", "data.row.update", { table_id: m.tableId, row_id: "{f1.row_id}", values: { [st]: fixed("Won"), [gia]: { mode: "formula", formula: `=[f1.row.${gia}] * 2` } } }),
        node("s1", "data.row.upsert", { table_id: m.tableId, key_column: ten, values: { [ten]: fixed("Mới"), [st]: fixed("Open") } }),
        node("x1", "logic.set_variable", { variables: [{ name: "khong", value: fixed("không thấy") }] }),
      ],
      edges: [edge("t1", "f1"), edge("f1", "c1"), edge("c1", "u1", "true"), edge("u1", "s1"), edge("c1", "x1", "false")],
    });
    void id;
    await userA1("datahub.row.create", { table_id: trigger.tableId, data: {} });
    await settle();
    const [run] = await runsOf(userA1, id);
    expect(run!.status).toBe("succeeded");
    const d = await detail(userA1, run!.id);
    expect(d.steps.map((s) => s.node_id)).toEqual(["t1", "f1", "c1", "u1", "s1"]);
    const row = await userA1("datahub.row.get", { table_id: m.tableId, row_id: seed.id });
    expect(row.data[st]).toBe("Won");
    expect(Number(row.data[gia])).toBe(20);
    expect(d.steps[4]!.output.created).toBe(true);
  });

  it("'Khi lỗi' skip goes on after a failed step; stop (default) ends the run as failed", async () => {
    const m = await table(userA1);
    const base = (mode: string) => ({
      nodes: [
        node("t1", "trigger.row.created", { table_id: m.tableId }),
        node("n1", "operation.call", { operation: "workspace.task.get", input: { id: randomUUID() } }, { on_error: { mode } }),
        node("n2", "logic.set_variable", { variables: [{ name: "v", value: fixed(1) }] }),
      ],
      edges: [edge("t1", "n1"), edge("n1", "n2")],
    });
    const skip = await publish(userA1, base("skip"));
    const stop = await publish(userA1, base("stop"));
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await settle();
    const [r1] = await runsOf(userA1, skip);
    expect(r1!.status).toBe("succeeded");
    expect((await detail(userA1, r1!.id)).steps.map((s) => s.status)).toEqual(["succeeded", "failed", "succeeded"]);
    const [r2] = await runsOf(userA1, stop);
    expect(r2!.status).toBe("failed");
    expect(r2!.reason).toMatch(/lỗi/);
  });

  it("a step input hides what looks like a secret and is cut at 16 KB", () => {
    expect(maskForStore({ url: "x", headers: { Authorization: "Bearer abc", "X-Api-Key": "k" }, body: { password: "p", ok: 1 } })).toEqual({ url: "x", headers: { Authorization: "***", "X-Api-Key": "***" }, body: { password: "***", ok: 1 } });
    const big = maskForStore({ text: "a".repeat(40_000) }) as { _truncated: boolean; text: string };
    expect(big._truncated).toBe(true);
    expect(big.text.length).toBe(16 * 1024);
  });

  it("a task made by an automation is marked as such", async () => {
    const m = await table(userA1);
    const list = await userA1("workspace.list.create", { name: `List ${randomUUID().slice(0, 6)}`, kind: "personal" });
    const id = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("n1", "task.create", { title: "Việc từ automation", list_id: list.id, assignee_id: org.userA1.id })], edges: [edge("t1", "n1")] });
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await settle();
    const [run] = await runsOf(userA1, id);
    expect(run!.status).toBe("succeeded");
    const taskId = (await detail(userA1, run!.id)).steps[1]!.output.task_id;
    const task = await userA1("workspace.task.get", { id: taskId });
    expect(task.source_module).toBe("automation");
    const a = await userA1("workspace.task.create", { name: "tay" });
    expect(a.source_module).toBeNull();
  });
});

describe("schedule and manual triggers", () => {
  it("schedule hits: hourly, daily, weekly, monthly (the 31st is the last day of a short month)", () => {
    const at = (iso: string) => vnTime(new Date(iso));
    expect(at("2026-12-14T01:30:00Z").slot).toBe("2026-12-14T08:30");
    expect(scheduleHits({ frequency: "daily", time: "08:30" }, at("2026-12-14T01:30:00Z"))).toBe(true);
    expect(scheduleHits({ frequency: "daily", time: "08:30" }, at("2026-12-14T01:31:00Z"))).toBe(false);
    expect(scheduleHits({ frequency: "hourly", minute: 15 }, at("2026-12-14T03:15:00Z"))).toBe(true);
    expect(scheduleHits({ frequency: "weekly", time: "08:30", weekday: 1 }, at("2026-12-14T01:30:00Z"))).toBe(true);
    expect(scheduleHits({ frequency: "weekly", time: "08:30", weekday: 2 }, at("2026-12-14T01:30:00Z"))).toBe(false);
    expect(scheduleHits({ frequency: "monthly", time: "00:00", day_of_month: 31 }, at("2027-02-27T17:00:00Z"))).toBe(true);
    expect(scheduleHits({ frequency: "monthly", time: "00:00", day_of_month: 31 }, at("2027-02-26T17:00:00Z"))).toBe(false);
  });

  it("a schedule makes one run per slot, even when the job runs twice or late", async () => {
    const id = await publish(userA1, { nodes: [node("t1", "trigger.schedule", { frequency: "daily", time: "08:30" }), node("n1", "logic.set_variable", { variables: [{ name: "gio", value: fixed("{t1.scheduled_at}") }] })], edges: [edge("t1", "n1")] });
    const now = new Date(Date.now() + 5 * 86_400_000);
    now.setUTCHours(1, 30, 0, 0);
    expect(await runScheduleTick(t.c.db.db, now)).toBeGreaterThanOrEqual(1);
    expect(await runScheduleTick(t.c.db.db, now)).toBe(0);
    expect(await runScheduleTick(t.c.db.db, new Date(now.getTime() + 3 * 60_000))).toBe(0);
    await processQueuedRuns(deps);
    const runs = await runsOf(userA1, id);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.status).toBe("succeeded");
    expect((await detail(userA1, runs[0]!.id)).steps[1]!.output.gio).toBe(vnTime(now).slot);
  });

  it("a manual run makes one run per chosen row and only for rows the person sees", async () => {
    const m = await table(userA1);
    const other = await table(userA2);
    const r1 = await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    const r2 = await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    const foreign = await userA2("datahub.row.create", { table_id: other.tableId, data: {} });
    const id = await publish(userA1, { nodes: [node("t1", "trigger.manual", { table_id: m.tableId }), node("n1", "logic.set_variable", { variables: [{ name: "id", value: fixed("{t1.row_id}") }] })], edges: [edge("t1", "n1")] });
    await settle();
    const res = await userA1("automation.automation.run_manual", { id, row_ids: [r1.id, r2.id] });
    expect(res.runs).toBe(2);
    await settle();
    const runs = await runsOf(userA1, id);
    expect(runs.map((r) => r.status)).toEqual(["succeeded", "succeeded"]);
    expect(new Set(runs.map((r) => r.trigger.row_id))).toEqual(new Set([r1.id, r2.id]));
    expect((await fails(userA1("automation.automation.run_manual", { id, row_ids: [foreign.id] }))).code).toBe("not_found");
    expect((await fails(userA2("automation.automation.run_manual", { id, row_ids: [r1.id] }))).code).toBe("not_found");
    const filtered = await userA1("automation.automation.run_manual", { id, filter: { field: "_id", op: "eq", value: r1.id } });
    expect(filtered.runs).toBe(1);
  });
});

describe("tree automation", () => {
  it("runs as the tree manager: writes what the manager may write, is refused for what the manager cannot", async () => {
    const mine = await table(mgrA);
    const theirs = await table(userA2);
    const src = await table(mgrA);
    const id = await publish(mgrA, {
      nodes: [
        node("t1", "trigger.row.created", { table_id: src.tableId }),
        node("n1", "data.row.create", { table_id: mine.tableId, values: { [key(mine, "Tên")]: fixed("từ cây") } }),
        node("n2", "data.row.create", { table_id: theirs.tableId, values: { [key(theirs, "Tên")]: fixed("không được") } }),
      ],
      edges: [edge("t1", "n1"), edge("n1", "n2")],
    }, { kind: "tree", tree_manager_id: org.mgrA.id });
    await mgrA("datahub.row.create", { table_id: src.tableId, data: {} });
    await settle();
    const runs = await runsOf(mgrA, id);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.status).toBe("failed");
    const d = await detail(mgrA, runs[0]!.id);
    expect(d.steps.map((s) => [s.node_id, s.status])).toEqual([["t1", "succeeded"], ["n1", "succeeded"], ["n2", "failed"]]);
    expect(((await mgrA("datahub.row.list", { table_id: mine.tableId })).items as unknown[]).length).toBe(1);
  });
});

describe("handling runs", () => {
  it("list, get, retry, cancel and who sees what", async () => {
    const m = await table(userA1);
    const id = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("n1", "operation.call", { operation: "workspace.task.get", input: { id: randomUUID() } })], edges: [edge("t1", "n1")] });
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await settle();
    const [run] = await runsOf(userA1, id);
    expect(run!.status).toBe("failed");
    // Nobody else sees it (Admin has no business access to a personal automation).
    expect((await fails(userA2("automation.run.get", { id: run!.id }))).code).toBe("not_found");
    expect((await fails(admin("automation.run.get", { id: run!.id }))).code).toBe("not_found");
    expect(((await admin("automation.run.list", { automation_id: id })).items as unknown[]).length).toBe(0);
    // Retry: a new run on the same version and trigger, not for a run that did not fail.
    const again = await userA1("automation.run.retry", { id: run!.id });
    const all = await runsOf(userA1, id);
    expect(all).toHaveLength(2);
    expect(all[1]!.id).toBe(again.id);
    expect(all[1]!.trigger.row_id).toBe(run!.trigger.row_id);
    expect((await fails(userA1("automation.run.retry", { id: again.id }))).code).toBe("conflict");
    expect((await userA1("automation.run.cancel", { id: again.id })).status).toBe("cancelled");
    expect((await fails(userA1("automation.run.cancel", { id: again.id }))).code).toBe("conflict");
    expect(t.c.registry.get("automation.run.retry")!.aiAllowed).toBe(false);
    expect(t.c.registry.get("automation.automation.run_manual")!.aiAllowed).toBe(false);
    // Keyset pages.
    const p1 = await t.c.executor.execute("automation.run.list", { automation_id: id, limit: 1 }, { actor: actorOf(org.userA1.id), requestId: randomUUID() });
    expect(((p1.result as { items: unknown[]; nextCursor: string | null }).items).length).toBe(1);
    expect((p1.result as { nextCursor: string | null }).nextCursor).toBeTruthy();
  });
});

describe("clean-up", () => {
  it("deletes old runs in batches, keeps what must be kept", async () => {
    const m = await table(userA1);
    const id = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("n1", "logic.stop", {})], edges: [edge("t1", "n1")] });
    const version_id = ((await t.c.db.db.execute(sql`SELECT published_version_id AS version_id FROM automations WHERE /*scope:system*/ id = ${id}::uuid`)).rows as { version_id: string }[])[0]!.version_id;
    const mk = async (label: string, status: string, ageDays: number, extra = "") => {
      const rid = randomUUID();
      await t.c.db.db.execute(sql`INSERT INTO automation_runs (id, automation_id, version_id, trigger_key, status, reason, created_at, finished_at ${sql.raw(extra ? ", dismissed_at" : "")})
        VALUES (${rid}::uuid, ${id}::uuid, ${version_id}::uuid, ${label + rid}, ${status}, ${label === "nomatch" ? NO_MATCH_REASON : null}, now() - make_interval(days => ${ageDays}), now() ${sql.raw(extra ? ", now()" : "")})`);
      await t.c.db.db.execute(sql`INSERT INTO automation_run_steps (id, run_id, node_id, status) VALUES (gen_random_uuid(), ${rid}::uuid, 't1', 'succeeded')`);
      return rid;
    };
    const oldOk = await mk("ok", "succeeded", 40);
    const newOk = await mk("ok", "succeeded", 5);
    const oldFailed = await mk("f", "failed", 40);
    const veryOldFailed = await mk("f", "failed", 100);
    const oldFailedDone = await mk("f", "failed", 40, "dismissed");
    const noMatch = await mk("nomatch", "skipped", 2);
    const queued = await mk("q", "queued", 60);
    expect(await purgeRuns(t.c.db.db)).toBe(4);
    const left = new Set(((await t.c.db.db.execute(sql`SELECT id FROM automation_runs WHERE /*scope:system*/ automation_id = ${id}::uuid`)).rows as { id: string }[]).map((r) => r.id));
    expect([...left].sort()).toEqual([newOk, oldFailed, queued].sort());
    expect([oldOk, veryOldFailed, oldFailedDone, noMatch].some((x) => left.has(x))).toBe(false);
    expect(((await t.c.db.db.execute(sql`SELECT count(*)::int AS n FROM automation_run_steps WHERE /*scope:system*/ run_id = ANY(${`{${[oldOk, veryOldFailed, oldFailedDone, noMatch].join(",")}}`}::uuid[])`)).rows[0] as { n: number }).n).toBe(0);
  });
});
