import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { processQueuedRuns, type RunnerDeps } from "../src/modules/automation";
import { BUILTIN_DEFAULT_SET, ensureExternalIdForAllTrees, ensureTreeTemplates } from "../src/modules/deal";
import { workerEmit } from "../src/modules/datahub/template-sync";
import { as, drainOutbox, fails, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/* eslint-disable @typescript-eslint/no-explicit-any */
/** 13B-2: the Deal side of Automation: `deal.upsert`, `deal.status.changed`, the deal triggers and the payment nodes (design module13 2, 5, 6.3, 11). Invented figures only. */
let t: TestApp;
let org: Org;
type Who = ReturnType<typeof as>;
let userA1: Who, mgrA: Who, mgrB: Who, admin: Who;
let deps: RunnerDeps;
const tables: Record<string, string> = {};

const node = (id: string, type: string, config: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id, type, label: id, config, ...extra });
const edge = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });
const fixed = (value: unknown) => ({ mode: "fixed", value });
/** The same call, but a refusal says why in the test log (the message alone is "Dữ liệu gửi lên không hợp lệ."). */
const said = (who: Who): Who =>
  (async (name: string, input?: Record<string, unknown>) => {
    try {
      return await who(name, input);
    } catch (e: any) {
      console.error("REFUSED", name, JSON.stringify(e.details));
      throw e;
    }
  }) as Who;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.mgrA, org.mgrB]) await unlimit(t, p.id);
  userA1 = said(as(t, org.userA1.id));
  mgrA = said(as(t, org.mgrA.id));
  mgrB = said(as(t, org.mgrB.id));
  admin = as(t, org.admin.id);
  deps = { db: t.c.db.db, executor: t.c.executor, registry: t.c.registry, logger: t.c.logger, retryBaseMs: 1 };
  const cur = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === "automation.max_personal");
  await admin("system.setting.set", { key: "automation.max_personal", value: 200, ...(cur ? { version: cur.version } : {}) });
  await ensureTreeTemplates(t.c.db.db, workerEmit(t.c.db.db), org.mgrA.id);
  await drainOutbox(t);
  const list = await mgrA("datahub.template.list");
  for (const d of BUILTIN_DEFAULT_SET) tables[d.name] = list.find((x: { name: string }) => x.name === d.name).master_table_id;
  await mgrA("datahub.row.create", { table_id: tables["Chính sách com"]!, data: { "Hiệu lực từ": "2026-01-01", "Nguồn lead": "ML", Level: "Level 1", Performance: "KPI", "Tỉ lệ": 0.2 } });
  await mgrA("datahub.row.create", { table_id: tables["Tham số com"]!, data: { "Hiệu lực từ": "2026-01-01", "Tên tham số": "Tỉ lệ SoE", "Giá trị": 0.5 } });
}, 120_000);
afterAll(async () => {
  await t.close();
});

async function settle(): Promise<void> {
  await drainOutbox(t);
  await processQueuedRuns(deps);
  await drainOutbox(t);
  await processQueuedRuns(deps);
}
async function publish(who: Who, flow: unknown, extra: Record<string, unknown> = {}) {
  const a = await who("automation.automation.create", { kind: "personal", name: `D ${Math.random().toString(36).slice(2, 8)}`, flow, ...extra });
  await who("automation.automation.publish", { id: a.id, etag: a.draft_etag });
  return a as any;
}
const runsOf = async (who: Who, id: string) => ((await who("automation.run.list", { automation_id: id, limit: 50, include_no_match: "true" })).items as any[]).reverse();
const detail = (who: Who, id: string) => who("automation.run.get", { id }) as Promise<any>;
const keyOf = async (table: string, name: string) => ((await mgrA("datahub.table.get", { table_id: table })).columns as { key: string; name: string }[]).find((c) => c.name === name)!.key;
const dealRows = async () => ((await mgrA("datahub.row.list", { table_id: tables["Deals"]!, limit: 200, labels: "true" })).items as any[]);
const statusEvents = async (row: string) => (await t.c.db.db.execute(sql`SELECT payload FROM outbox WHERE event = 'deal.status.changed' AND payload->>'row_id' = ${row} ORDER BY created_at, id`)).rows.map((r: any) => r.payload);

describe("deal.upsert", () => {
  it("adds a deal by its outside code, finds it again, and puts the people by email", async () => {
    const first = await mgrA("deal.upsert", { source: "bpm", external_id: "B-1", data: { "Tên công ty": "Công ty Mã Một", "Loại deal": "POD bán mới", "Start date": "2026-06-10" }, participants: [{ email: org.userA1.email, role: "Leading", com_pct: 0.15, revenue_pct: 1 }] });
    expect(first).toMatchObject({ created: true, outcome: "created" });
    const again = await mgrA("deal.upsert", { source: "bpm", external_id: "B-1", data: { "Ghi chú": "đã sửa" } });
    expect(again).toMatchObject({ deal_id: first.deal_id, created: false, outcome: "updated" });
    const same = await mgrA("deal.upsert", { source: "bpm", external_id: "B-1", data: { "Ghi chú": "đã sửa" } });
    expect(same.outcome).toBe("unchanged");
    const other = await mgrA("deal.upsert", { source: "form", external_id: "B-1", data: { "Tên công ty": "Công ty Mã Hai", "Loại deal": "POD bán mới", "Start date": "2026-06-11" } });
    expect(other.deal_id).not.toBe(first.deal_id);
    const row = (await dealRows()).find((r) => r.id === first.deal_id);
    expect(row.data[await keyOf(tables["Deals"]!, "Mã ngoài")]).toBe("bpm:B-1");
    expect(row.data[await keyOf(tables["Deals"]!, "Ghi chú")]).toBe("đã sửa");
    expect(JSON.stringify(row.data[await keyOf(tables["Deals"]!, "Người tham gia")])).toContain(org.userA1.id);
  });

  it("keeps the rules of the engine: no Won, the cap of the % com, no stranger, Manager only", async () => {
    const won = await fails(mgrA("deal.upsert", { source: "bpm", external_id: "B-2", data: { "Tên công ty": "Công ty Won", "Loại deal": "POD bán mới", "Start date": "2026-06-10", Status: "Won" } }));
    expect(won.details.reason).toBe("status_won_system_only");
    // 0.7 + 0.5 > the ceiling 100% of the com sale ("Trần % com"; "Tỉ lệ SoE" is only a minimum): the same check as typing the percents by hand (the cap is a formula of the deal: it holds once the deal exists and is calculated)
    await mgrA("deal.upsert", { source: "bpm", external_id: "B-3", data: { "Tên công ty": "Công ty Vượt", "Loại deal": "POD bán mới", "Start date": "2026-06-10" } });
    await drainOutbox(t);
    const over = await fails(mgrA("deal.upsert", { source: "bpm", external_id: "B-3", data: {}, participants: [{ email: org.userA1.email, role: "Leading", com_pct: 0.7 }, { email: org.userA2.email, role: "Associate", com_pct: 0.5 }] }));
    expect(JSON.stringify(over)).toMatch(/com|Com/);
    expect((await fails(mgrA("deal.upsert", { source: "bpm", external_id: "B-4", data: { "Tên công ty": "X", "Loại deal": "POD bán mới", "Start date": "2026-06-10" }, participants: [{ email: "khong.co@base.vn" }] }))).code).toBe("validation_error");
    expect((await fails(mgrA("deal.upsert", { source: "bpm", external_id: "B-5", data: { "Mã ngoài": "x" } }))).details.reason).toBe("external_id_in_data");
    expect((await fails(mgrA("deal.upsert", { source: "bpm", external_id: "B-5", data: { "Cột không có": "x" } }))).details.reason).toBe("column_not_found");
    expect((await fails(userA1("deal.upsert", { source: "bpm", external_id: "B-6", data: {} }))).code).toBe("forbidden");
    expect((await fails(mgrB("deal.upsert", { source: "bpm", external_id: "B-6", data: {} }))).details.reason).toBe("payment_table_missing");
  });

  it("a tree built before the column existed gets it once, and not again when the Manager removes it", async () => {
    const col = (await mgrA("datahub.table.get", { table_id: tables["Deals"]! })).columns.find((c: any) => c.name === "Mã ngoài");
    const tpl = (await mgrA("datahub.template.list")).find((x: { name: string }) => x.name === "Deals");
    await mgrA("datahub.template.column.delete", { template_id: tpl.id, column: col.key });
    await t.c.db.db.execute(sql`DELETE FROM system_settings WHERE key = 'deal.ma_ngoai_filled:' || ${tables["Deals"]!}`);
    expect(await ensureExternalIdForAllTrees(t.c.db.db, org.mgrA.id)).toBe(1);
    await drainOutbox(t);
    expect(await mgrA("deal.upsert", { source: "bpm", external_id: "B-7", data: { "Tên công ty": "Công ty Bù Cột", "Loại deal": "POD bán mới", "Start date": "2026-06-10" } })).toMatchObject({ created: true });
    expect(await ensureExternalIdForAllTrees(t.c.db.db, org.mgrA.id)).toBe(0);
  });
});

describe("deal.status.changed and the deal triggers", () => {
  it("is said once for every way to write: by hand, by deal.upsert, and by the payment that sets Won", async () => {
    const d = await mgrA("deal.upsert", { source: "bpm", external_id: "S-1", data: { "Tên công ty": "Công ty Trạng thái", "Loại deal": "POD bán mới", "Start date": "2026-06-10", "Nguồn lead": "ML", "Level BC": "Level 1", "Performance BC": "KPI" }, participants: [{ email: org.userA1.email, role: "Leading", com_pct: 0.15, revenue_pct: 1 }] });
    await drainOutbox(t);
    expect((await statusEvents(d.deal_id)).map((e) => [e.from_meaning, e.to_meaning])).toEqual([[null, "open"]]);
    const v = (await mgrA("datahub.row.get", { table_id: tables["Deals"]!, row_id: d.deal_id })).version;
    await mgrA("datahub.row.update", { table_id: tables["Deals"]!, row_id: d.deal_id, version: v, data: { Status: "Pending" } });
    const v2 = (await mgrA("datahub.row.get", { table_id: tables["Deals"]!, row_id: d.deal_id })).version;
    await mgrA("datahub.row.update", { table_id: tables["Deals"]!, row_id: d.deal_id, version: v2, data: { "Ghi chú": "không đổi trạng thái" } });
    const p = (await mgrA("payment.schedule", { deal_id: d.deal_id, payments: [{ amount: 10_000_000, due: "2026-08-01" }] })).payments[0].id;
    await mgrA("payment.confirm", { received_on: "2026-08-02", receipt: { amount: 10_000_000 }, allocations: [{ payment_id: p, amount: 10_000_000 }] });
    await drainOutbox(t);
    expect((await statusEvents(d.deal_id)).map((e) => [e.from_meaning, e.to_meaning])).toEqual([[null, "open"], ["open", "open"], ["open", "won"]]);
  });

  it("starts the trigger by meaning, hands over the deal, and a payment trigger carries the instalment and the amount", async () => {
    const log = await makeTable(mgrA, { columns: [{ name: "Ghi", type: "text" }] });
    const ghi = log.cols["Ghi"]!.key;
    const status = await publish(mgrA, {
      nodes: [node("t1", "trigger.deal.status_changed", { to: ["won"] }), node("c1", "data.row.create", { table_id: log.tableId, values: { [ghi]: fixed("won {t1.deal_id} {t1.status} {t1.previous_status}") } })],
      edges: [edge("t1", "c1")],
    }, { kind: "tree" });
    const paid = await publish(mgrA, {
      nodes: [node("t1", "trigger.deal.payment_confirmed", {}), node("c1", "data.row.create", { table_id: log.tableId, values: { [ghi]: fixed("paid {t1.payment_id} {t1.amount} {t1.status}") } })],
      edges: [edge("t1", "c1")],
    }, { kind: "tree" });
    const people = await publish(mgrA, {
      nodes: [node("t1", "trigger.deal.participants_changed", {}), node("c1", "data.row.create", { table_id: log.tableId, values: { [ghi]: fixed("people {t1.deal_id}") } })],
      edges: [edge("t1", "c1")],
    }, { kind: "tree" });
    const d = await mgrA("deal.upsert", { source: "bpm", external_id: "T-1", data: { "Tên công ty": "Công ty Trigger", "Loại deal": "POD bán mới", "Start date": "2026-06-10", "Nguồn lead": "ML", "Level BC": "Level 1", "Performance BC": "KPI" }, participants: [{ email: org.userA1.email, role: "Leading", com_pct: 0.15, revenue_pct: 1 }] });
    await settle();
    expect(await runsOf(mgrA, status.id)).toHaveLength(0); // created Open: not Won
    expect((await runsOf(mgrA, people.id)).map((r) => r.status)).toEqual(["succeeded"]);
    const p = (await mgrA("payment.schedule", { deal_id: d.deal_id, payments: [{ amount: 20_000_000, due: "2026-09-01" }] })).payments[0].id;
    await mgrA("payment.confirm", { received_on: "2026-09-02", receipt: { amount: 22_000_000 }, allocations: [{ payment_id: p, amount: 20_000_000, amount_received: 22_000_000 }] });
    await settle();
    const wonRuns = await runsOf(mgrA, status.id);
    expect(wonRuns.map((r) => r.status)).toEqual(["succeeded"]);
    const paidRuns = await runsOf(mgrA, paid.id);
    expect(paidRuns.map((r) => r.status)).toEqual(["succeeded"]);
    const rows = ((await mgrA("datahub.row.list", { table_id: log.tableId, limit: 50 })).items as any[]).map((r) => r.data[ghi] as string);
    expect(rows).toContain(`won ${d.deal_id} won open`);
    expect(rows).toContain(`paid ${p} 22000000 won`);
    expect(rows).toContain(`people ${d.deal_id}`);
    const out = (await detail(mgrA, wonRuns[0].id)).steps.find((s: any) => s.node_id === "t1").output;
    expect(out).toMatchObject({ deal_id: d.deal_id, status: "won", status_name: "Won", previous_status: "open" });
  });
});

describe("the trial run of a deal trigger", () => {
  it("starts as the real run does: the trigger hands on the deal, and the detail names the Deals table the sample is picked from", async () => {
    const d = await mgrA("deal.upsert", { source: "bpm", external_id: "T-TRIAL", data: { "Tên công ty": "Công ty Chạy thử", "Loại deal": "POD bán mới", "Start date": "2026-06-10", "Nguồn lead": "ML", "Level BC": "Level 1", "Performance BC": "KPI" } });
    const flow = {
      nodes: [node("t1", "trigger.deal.status_changed", { to: [], from: [] }), node("o1", "operation.call", { operation: "workspace.row.tasks", input: { table_id: tables["Deals"]!, row_id: "{t1.deal_id}", status: "open" } })],
      edges: [edge("t1", "o1")],
    };
    const a = await mgrA("automation.automation.create", { kind: "tree", name: `D ${Math.random().toString(36).slice(2, 8)}`, flow });
    expect(a.deals_table_id).toBe(tables["Deals"]);
    const r = await mgrA("automation.draft.test", { id: a.id, sample: { row_id: d.deal_id } });
    expect(r.steps.find((s: any) => s.node_id === "t1").output).toMatchObject({ deal_id: d.deal_id, deal_name: "Công ty Chạy thử" });
    expect(r.steps.find((s: any) => s.node_id === "o1").input).toMatchObject({ input: { row_id: d.deal_id } });
    expect(r.status).toBe("succeeded");
  });
});

describe("what a deal automation may and may not do", () => {
  const feedFlow = (feed: { tableId: string; cols: Record<string, { key: string }> }, lines: Record<string, unknown> = {}) => ({
    nodes: [
      node("t1", "trigger.row.created", { table_id: feed.tableId }),
      node("u1", "deal.upsert", { source: "bpm", external_id: `{t1.row.${feed.cols["Mã"]!.key}}`, values: { "Tên công ty": fixed(`{t1.row.${feed.cols["Tên"]!.key}}`), "Loại deal": fixed(`{t1.row.${feed.cols["Loại"]!.key}}`), "Start date": fixed("2026-06-10"), ...lines }, participants: [] }),
    ],
    edges: [edge("t1", "u1")],
  });
  const feedTable = (who: Who) => makeTable(who, { columns: [{ name: "Mã", type: "text" }, { name: "Tên", type: "text" }, { name: "Loại", type: "text" }] });

  it("the automation of the tree upserts deals of the tree, again and again without a second deal; the status Won it cannot set", async () => {
    const feed = await feedTable(mgrA);
    const a = await publish(mgrA, feedFlow(feed), { kind: "tree" });
    const row = (code: string, type = "POD bán mới") => mgrA("datahub.row.create", { table_id: feed.tableId, data: { [feed.cols["Mã"]!.key]: code, [feed.cols["Tên"]!.key]: `Công ty ${code}`, [feed.cols["Loại"]!.key]: type } });
    await row("F-1");
    await row("F-1");
    await settle();
    expect((await runsOf(mgrA, a.id)).map((r) => r.status)).toEqual(["succeeded", "succeeded"]);
    expect((await dealRows()).filter((r) => String(Object.values(r.data)).includes("bpm:F-1"))).toHaveLength(1);
    const run = (await runsOf(mgrA, a.id))[0];
    const steps = (await detail(mgrA, run.id)).steps;
    expect(steps.find((s: any) => s.node_id === "u1").output).toMatchObject({ created: true });
    // the same flow with a status Won is refused by the engine and the run fails (a step error, not a crash)
    const won = await publish(mgrA, feedFlow(feed, { Status: fixed("Won") }), { kind: "tree" });
    await row("F-2");
    await settle();
    const [w] = await runsOf(mgrA, won.id);
    expect(w.status).toBe("failed");
    expect((await detail(mgrA, w.id)).steps.find((s: any) => s.node_id === "u1").error.code).toBe("forbidden");
    expect((await dealRows()).filter((r) => String(Object.values(r.data)).includes("bpm:F-2")).length).toBe(1); // made once by the first flow, never Won
  });

  it("a closed period stops it with period_locked and no retry; a personal automation of a member cannot write the deals of a tree", async () => {
    const feed = await feedTable(mgrA);
    const d = await mgrA("deal.upsert", { source: "bpm", external_id: "L-1", data: { "Tên công ty": "Công ty Khoá", "Loại deal": "POD bán mới", "Start date": "2026-06-10", "Nguồn lead": "ML", "Level BC": "Level 1", "Performance BC": "KPI" }, participants: [{ email: org.userA1.email, role: "Leading", com_pct: 0.15, revenue_pct: 1 }] });
    const p = (await mgrA("payment.schedule", { deal_id: d.deal_id, payments: [{ amount: 30_000_000, due: "2026-10-01" }] })).payments[0].id;
    await mgrA("payment.confirm", { received_on: "2026-10-03", receipt: { amount: 30_000_000 }, allocations: [{ payment_id: p, amount: 30_000_000 }] });
    await drainOutbox(t);
    await mgrA("period.close", { month: "2026-10", close_anyway: true });
    const a = await publish(mgrA, { ...feedFlow(feed), nodes: [feedFlow(feed).nodes[0]!, node("u1", "deal.upsert", { source: "bpm", external_id: "L-1", values: { "Loại deal": fixed("PS kèm POD") }, participants: [] })] }, { kind: "tree" });
    await mgrA("datahub.row.create", { table_id: feed.tableId, data: { [feed.cols["Mã"]!.key]: "x" } });
    await settle();
    const [r] = await runsOf(mgrA, a.id);
    expect(r.status).toBe("failed");
    const step = (await detail(mgrA, r.id)).steps.find((s: any) => s.node_id === "u1");
    expect(step.error.code).toBe("period_locked");
    expect(step.attempts).toBe(1);
    // a member's personal automation: the command is the Manager's
    const mine = await makeTable(userA1, { columns: [{ name: "Mã", type: "text" }, { name: "Tên", type: "text" }, { name: "Loại", type: "text" }] });
    const own = await publish(userA1, feedFlow(mine));
    await userA1("datahub.row.create", { table_id: mine.tableId, data: { [mine.cols["Mã"]!.key]: "M-1", [mine.cols["Tên"]!.key]: "Công ty M", [mine.cols["Loại"]!.key]: "POD bán mới" } });
    await settle();
    const [o] = await runsOf(userA1, own.id);
    expect(o.status).toBe("failed");
    expect((await detail(userA1, o.id)).steps.find((s: any) => s.node_id === "u1").error.code).toBe("forbidden");
  });
});

describe("payment nodes", () => {
  it("matches a transfer and confirms the one strong instalment, filed as 'Automation' and left to be checked", async () => {
    const d = await mgrA("deal.upsert", { source: "bpm", external_id: "M-1", data: { "Tên công ty": "Công ty Ghép", "Loại deal": "POD bán mới", "Start date": "2026-06-10", "Nguồn lead": "ML", "Level BC": "Level 1", "Performance BC": "KPI", "Mã số thuế": "0312345678" }, participants: [{ email: org.userA1.email, role: "Leading", com_pct: 0.15, revenue_pct: 1 }] });
    const sched = await mgrA("payment.schedule", { deal_id: d.deal_id, payments: [{ amount: 55_000_000, due: "2026-11-15" }] });
    // the tax code of the instalment is what makes a transfer "strong" (with the amount)
    const dot = (await mgrA("datahub.row.get", { table_id: tables["Đợt thanh toán"]!, row_id: sched.payments[0].id })).version;
    await mgrA("datahub.row.update", { table_id: tables["Đợt thanh toán"]!, row_id: sched.payments[0].id, version: dot, data: { "Mã số thuế": "0312345678" } });
    await drainOutbox(t);
    const feed = await makeTable(mgrA, { columns: [{ name: "Tiền", type: "number" }, { name: "Nội dung", type: "text" }] });
    const a = await publish(mgrA, {
      nodes: [
        node("t1", "trigger.row.created", { table_id: feed.tableId }),
        node("m1", "payment.match", { amount: `{t1.row.${feed.cols["Tiền"]!.key}}`, reference: `{t1.row.${feed.cols["Nội dung"]!.key}}`, tax_code: "0312345678", received_on: "2026-11-16" }),
        node("c1", "logic.condition", { condition: { mode: "formula", formula: "=[m1.count]>0" } }),
        node("p1", "payment.confirm", { payment_id: "{m1.strong_payment_id}", amount: `{t1.row.${feed.cols["Tiền"]!.key}}`, received_on: "2026-11-16", reference: "{t1.row.x}" }),
      ],
      edges: [edge("t1", "m1"), edge("m1", "c1"), edge("c1", "p1", "true")],
    }, { kind: "tree" });
    await mgrA("datahub.row.create", { table_id: feed.tableId, data: { [feed.cols["Tiền"]!.key]: 55_000_000, [feed.cols["Nội dung"]!.key]: "thanh toan hop dong 0312345678" } });
    await settle();
    const [run] = await runsOf(mgrA, a.id);
    const steps = (await detail(mgrA, run.id)).steps as any[];
    const m = steps.find((s) => s.node_id === "m1").output;
    expect(m.count).toBeGreaterThan(0);
    expect(m.strong_payment_id).toBe(sched.payments[0].id);
    expect(steps.find((s) => s.node_id === "p1").output).toMatchObject({ confirmed: true, won: true });
    // the money that came in is filed as typed by an Automation and not yet checked: the Manager checks it before the period closes (module4 12)
    const receipts = (await mgrA("datahub.row.list", { table_id: tables["Tiền về"]!, limit: 20, labels: "true" })).items as any[];
    const mine = receipts.filter((r) => Object.values(r.data).includes("Automation"));
    expect(mine).toHaveLength(1);
    expect(Object.values(mine[0].data)).not.toContain(true);
  });
});
