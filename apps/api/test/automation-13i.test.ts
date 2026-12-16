import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { processQueuedRuns, type RunnerDeps } from "../src/modules/automation";
import { nextScheduleRun } from "../src/modules/automation/maintenance";
import { as, drainOutbox, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** 13I-1: the list's 24 hour health numbers (only automations the viewer sees), the outline of steps and the "still empty" count of a draft. Invented data only. */
let t: TestApp;
let org: Org;
type Who = ReturnType<typeof as>;
let userA1: Who, userB1: Who;
let deps: RunnerDeps;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  userA1 = as(t, org.userA1.id);
  userB1 = as(t, org.userB1.id);
  await unlimit(t, org.userA1.id);
  await unlimit(t, org.userB1.id);
  deps = { db: t.c.db.db, executor: t.c.executor, registry: t.c.registry, logger: t.c.logger, retryBaseMs: 1 };
});
afterAll(async () => {
  await t.close();
});

const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, label: id, config });
const edge = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });
const fixed = (value: unknown) => ({ mode: "fixed", value });
async function settle(): Promise<void> {
  for (let i = 0; i < 12; i++) {
    await drainOutbox(t);
    if ((await processQueuedRuns(deps)) === 0) {
      await drainOutbox(t);
      if ((await processQueuedRuns(deps)) === 0) break;
    }
  }
}
const table = (who: Who) => makeTable(who, { columns: [{ name: "Tên", type: "text" }, { name: "Ghi chú", type: "text" }] });
async function publish(who: Who, flow: unknown, name = `A ${randomUUID().slice(0, 6)}`) {
  const a = await who("automation.automation.create", { kind: "personal", name, flow });
  await who("automation.automation.publish", { id: a.id, etag: a.draft_etag });
  return a.id as string;
}
const health = async (who: Who) => (await who("automation.automation.health", {})) as { runs_24h: number; failed_24h: number; ok_percent: number | null };

describe("health 24h (13I-1)", () => {
  it("counts only the automations the viewer sees, and the percent is done / (done + failed)", async () => {
    const a0 = await health(userA1);
    const b0 = await health(userB1);
    const mine = await table(userA1);
    const theirs = await table(userB1);
    const own = await table(userA1);
    // one run that fails (writes into another person's table) and two that succeed
    await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: mine.tableId }), node("n1", "data.row.create", { table_id: theirs.tableId, values: { [theirs.cols["Tên"]!.key]: fixed("lén") } })], edges: [edge("t1", "n1")] });
    await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: mine.tableId }), node("n1", "data.row.create", { table_id: own.tableId, values: { [own.cols["Tên"]!.key]: fixed("ok") } })], edges: [edge("t1", "n1")] });
    for (let i = 0; i < 2; i++) await userA1("datahub.row.create", { table_id: mine.tableId, data: {} });
    await settle();
    const a1 = await health(userA1);
    expect(a1.runs_24h - a0.runs_24h).toBe(4);
    expect(a1.failed_24h - a0.failed_24h).toBe(2);
    expect(a1.ok_percent).toBe(Math.round(((a1.runs_24h - a1.failed_24h) * 100) / a1.runs_24h));
    const b1 = await health(userB1);
    expect(b1).toEqual(b0);
  });
});

describe("table names for the sentences (13I-3)", () => {
  it("names a table and its columns only for tables an automation the viewer sees uses", async () => {
    const mine = await table(userA1);
    const other = await table(userA1);
    await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: mine.tableId })], edges: [] });
    const names = async (who: Who, ids: string[]) => (await who("automation.automation.table_names", { table_ids: ids.join(",") })) as { tables: { id: string; name: string; columns: { key: string; name: string }[] }[] };
    const a = await names(userA1, [mine.tableId, other.tableId]);
    expect(a.tables.map((x) => x.id)).toEqual([mine.tableId]);
    expect(a.tables[0]!.columns.map((c) => c.name)).toEqual(expect.arrayContaining(["Tên", "Ghi chú"]));
    expect((await names(userB1, [mine.tableId])).tables).toEqual([]);
    expect((await names(userA1, ["not-an-id"])).tables).toEqual([]);
  });
});

describe("next schedule run (13I-1)", () => {
  it("finds the next slot in Vietnam time for each frequency", () => {
    const now = new Date("2026-12-16T01:00:00Z"); // 08:00 on Wed 16/12 in Vietnam
    expect(nextScheduleRun({ frequency: "daily", time: "08:00" }, now)?.toISOString()).toBe("2026-12-17T01:00:00.000Z");
    expect(nextScheduleRun({ frequency: "daily", time: "09:30" }, now)?.toISOString()).toBe("2026-12-16T02:30:00.000Z");
    expect(nextScheduleRun({ frequency: "weekly", weekday: 1, time: "09:00" }, now)?.toISOString()).toBe("2026-12-21T02:00:00.000Z");
    expect(nextScheduleRun({ frequency: "monthly", day_of_month: 31, time: "08:00" }, now)?.toISOString()).toBe("2026-12-31T01:00:00.000Z");
    expect(nextScheduleRun({ frequency: "hourly", minute: 15 }, now)?.toISOString()).toBe("2026-12-16T01:15:00.000Z");
  });
});

describe("list outline (13I-1)", () => {
  it("steps follow the order the flow runs them, at most two; a draft says how many cells are empty", async () => {
    const m = await table(userA1);
    const flow = {
      nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("n9", "code.js", { code: "return 1" }), node("n2", "logic.stop", {}), node("n3", "logic.stop", {})],
      edges: [edge("t1", "n9"), edge("n9", "n2"), edge("n2", "n3")],
    };
    const a = await userA1("automation.automation.create", { kind: "personal", name: "Có ba bước", flow });
    const row = (await userA1("automation.automation.list", { limit: 200 })).items.find((x: { id: string }) => x.id === a.id) as { steps: { id: string }[]; node_count: number; fill_gaps: number | null; from_sample: boolean };
    expect(row.steps.map((s) => s.id)).toEqual(["n9", "n2"]);
    expect(row.node_count).toBe(4);
    expect(row.from_sample).toBe(false);
    expect(row.fill_gaps).toBe(0);
    const e = await userA1("automation.automation.create", { kind: "personal", name: "Trigger trống", flow: { nodes: [node("t1", "trigger.row.created", {})], edges: [] } });
    const empty = (await userA1("automation.automation.list", { limit: 200 })).items.find((x: { id: string }) => x.id === e.id) as { fill_gaps: number | null };
    expect(empty.fill_gaps).toBeGreaterThan(0);
  });
});
