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
let userA1: Who, userB1: Who, mgrA: Who;
let deps: RunnerDeps;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  userA1 = as(t, org.userA1.id);
  userB1 = as(t, org.userB1.id);
  mgrA = as(t, org.mgrA.id);
  await unlimit(t, org.mgrA.id);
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
    const names = async (who: Who, ids: string[]) => (await who("automation.automation.table_names", { table_ids: ids.join(",") })) as { tables: { id: string; name: string; columns: { key: string; name: string; type: string; options: string[] }[] }[] };
    const a = await names(userA1, [mine.tableId, other.tableId]);
    expect(a.tables.map((x) => x.id)).toEqual([mine.tableId]);
    expect(a.tables[0]!.columns.map((c) => c.name)).toEqual(expect.arrayContaining(["Tên", "Ghi chú"]));
    // 13K-E: the type and the options go with the name, so a rule on a select column offers its options even to a person who cannot open the table
    expect(a.tables[0]!.columns.find((c) => c.name === "Tên")).toMatchObject({ type: "text", options: [] });
    expect((await names(userB1, [mine.tableId])).tables).toEqual([]);
    expect((await names(userA1, ["not-an-id"])).tables).toEqual([]);
  });
});

describe("Deals table of a tree (13I-4)", () => {
  it("table_names says which table is the Deals table of which tree (made from the Deals template)", async () => {
    const tpl = await mgrA("datahub.template.create", { name: "Deals 13I4", kind: "shared", role_set: "deals" });
    const ordinary = await table(mgrA);
    const a = await mgrA("automation.automation.create", { kind: "tree", name: "Deal mới 13I4", flow: { nodes: [node("t1", "trigger.row.created", { table_id: tpl.master_table_id }), node("t2", "trigger.row.created", { table_id: ordinary.tableId })], edges: [] } });
    expect(a.id).toBeTruthy();
    const r = (await mgrA("automation.automation.table_names", { table_ids: [tpl.master_table_id, ordinary.tableId].join(",") })) as { tables: { id: string; deal_tree: string | null }[] };
    expect(r.tables.find((x) => x.id === tpl.master_table_id)?.deal_tree).toBe(org.mgrA.name);
    expect(r.tables.find((x) => x.id === ordinary.tableId)?.deal_tree).toBeNull();
  });
});

describe("condition keeps what it compared (13I-4)", () => {
  it("a trial run of a rules condition records the values with the variables filled in; a formula records none", async () => {
    const m = await table(userA1);
    const key = m.cols["Tên"]!.key;
    const row = await userA1("datahub.row.create", { table_id: m.tableId, data: { [key]: "820000000" } });
    const flowOf = (condition: unknown) => ({ nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("c1", "logic.condition", { condition })], edges: [edge("t1", "c1")] });
    const stepOf = async (condition: unknown) => {
      const a = await userA1("automation.automation.create", { kind: "personal", name: `Điều kiện ${randomUUID().slice(0, 6)}`, flow: flowOf(condition) });
      const r = await userA1("automation.draft.test", { id: a.id, sample: { row_id: row.id } });
      return r.steps.find((s: { node_id: string }) => s.node_id === "c1") as { input: unknown; output: { result: boolean } };
    };
    const rules = await stepOf({ mode: "rules", match: "all", rules: [{ left: `{t1.row.${key}}`, op: "gte", right: "500000000" }] });
    expect(rules.output.result).toBe(true);
    expect(JSON.stringify(rules.input)).toContain("820000000");
    expect(JSON.stringify(rules.input)).toContain("500000000");
    expect(JSON.stringify(rules.input)).not.toContain("t1.row");
    const formula = await stepOf({ mode: "formula", formula: "1 = 1" });
    expect(formula.input ?? null).toBeNull();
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
