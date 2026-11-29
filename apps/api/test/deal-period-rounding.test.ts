import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, drainOutbox, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { BUILTIN_DEFAULT_SET, ensureTreeTemplates } from "../src/modules/deal";
import { workerEmit } from "../src/modules/datahub/template-sync";

/** Closing a month freezes Com into the VND column "Com cố định": a commission that is not a whole number of đồng must still close (rounded to the nearest đồng). Invented figures only. */
let t: TestApp;
let org: Org;
let mgrA: ReturnType<typeof as>;
const tables: Record<string, string> = {};

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.mgrA]) await unlimit(t, p.id);
  mgrA = as(t, org.mgrA.id);
  await ensureTreeTemplates(t.c.db.db, workerEmit(t.c.db.db), org.mgrA.id);
  await drainOutbox(t);
  for (const d of BUILTIN_DEFAULT_SET) tables[d.name] = ((await mgrA("datahub.template.list")) as { name: string; master_table_id: string }[]).find((x) => x.name === d.name)!.master_table_id;
  await mgrA("datahub.row.create", { table_id: tables["Chính sách com"]!, data: { "Hiệu lực từ": "2026-01-01", "Nguồn lead": "ML", Level: "Level 1", Performance: "KPI", "Tỉ lệ": 0.037 } });
  await mgrA("datahub.row.create", { table_id: tables["Tham số com"]!, data: { "Hiệu lực từ": "2026-01-01", "Tên tham số": "Tỉ lệ SoE", "Giá trị": 0.2 } });
}, 120_000);
afterAll(async () => {
  await t.close();
});

describe("period.close with a commission that is not a whole number of đồng", () => {
  it("rounds the frozen value to the nearest đồng instead of failing", async () => {
    const deal = await mgrA("datahub.row.create", {
      table_id: tables["Deals"]!,
      data: { "Tên công ty": "Công ty Làm tròn", "Loại deal": "POD bán mới", "Start date": "2026-06-10", "Nguồn lead": "ML", "Level BC": "Level 1", "Performance BC": "KPI", "Người tham gia": [{ id: org.userA1.id, attrs: { vai_tro: "Leading", ty_le_com: 0.15, ty_le_dt: 1 } }] },
    });
    const sched = await mgrA("payment.schedule", { deal_id: deal.id, payments: [{ amount: 33_333_000, due: "2026-07-01" }] });
    const conf = await mgrA("payment.confirm", { received_on: "2026-07-03", receipt: { amount: 33_333_000 }, allocations: [{ payment_id: sched.payments[0].id, amount: 33_333_000 }] });
    await drainOutbox(t);
    // 33 333 000 × 0,037 × 0,15 = 185 000,0...: pick figures whose product is fractional
    const before = await mgrA("datahub.row.get", { table_id: tables["Sổ com"]!, row_id: conf.ledger_ids[0], labels: "true" });
    const comKey = ((await mgrA("datahub.table.get", { table_id: tables["Sổ com"]! })).columns as { key: string; name: string }[]).find((c) => c.name === "Com")!.key;
    const com = (before.data as Record<string, number>)[comKey]!;
    expect(Number.isInteger(com)).toBe(false);
    await mgrA("period.close", { month: "2026-07", close_anyway: true });
    await drainOutbox(t);
    const after = await mgrA("datahub.row.get", { table_id: tables["Sổ com"]!, row_id: conf.ledger_ids[0], labels: "true" });
    const fixedKey = ((await mgrA("datahub.table.get", { table_id: tables["Sổ com"]! })).columns as { key: string; name: string }[]).find((c) => c.name === "Com cố định")!.key;
    expect((after.data as Record<string, number>)[fixedKey]).toBe(Math.round(com));
  });
});
