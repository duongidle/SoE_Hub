import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, drainOutbox, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { BUILTIN_DEFAULT_SET, ensureComRulesForTree, ensureTreeTemplates } from "../src/modules/deal";
import { workerEmit, systemCtx } from "../src/modules/datahub/template-sync";
import { processPendingColumns } from "../src/modules/datahub";

/**
 * V1-L1 (13/12/2026): `Tỉ lệ SoE` is a minimum, not a cap; `% com SoE theo Request`; warnings on the deal and in the period review; Data counts toward KPI and earns
 * commission like POD; POD Express has a fixed commission (one ledger line); a tree built before gets the columns and formulas. INVENTED figures only (no real policy number).
 */
let t: TestApp;
let org: Org;
let mgrA: ReturnType<typeof as>;
const tables: Record<string, string> = {};
const keyOf: Record<string, Record<string, string>> = {};
const person = (id: string, attrs: Record<string, unknown> = {}) => ({ id, attrs });
const tplOf = async (call: ReturnType<typeof as>, name: string) => (await call("datahub.template.list")).find((x: { name: string }) => x.name === name);
const keys = async (call: ReturnType<typeof as>, table: string) => Object.fromEntries(((await call("datahub.table.get", { table_id: table })).columns as { key: string; name: string }[]).map((c) => [c.name, c.key]));
const settle = async () => {
  await drainOutbox(t);
  await processPendingColumns(t.c.db.db);
  await drainOutbox(t);
};
const cell = async (table: string, row: string, name: string) => (await mgrA("datahub.row.get", { table_id: table, row_id: row })).data[keyOf[table]![name]!];
let seq = 0;
const deal = (extra: Record<string, unknown>, split: [number, number?] = [0.15, 0.1]) =>
  mgrA("datahub.row.create", {
    table_id: tables["Deals"]!,
    data: {
      "Tên công ty": `Công ty L1 ${++seq}`,
      "Loại deal": "POD bán mới",
      "Start date": "2026-06-10",
      "Nguồn lead": "ML",
      "Level BC": "Level 1",
      "Performance BC": "KPI",
      "Người tham gia": [person(org.userA1.id, { vai_tro: "Leading", ty_le_com: split[0], ty_le_dt: 1 }), ...(split[1] !== undefined ? [person(org.userA2.id, { vai_tro: "Associate", ty_le_com: split[1], ty_le_dt: 0 })] : [])],
      ...extra,
    },
  }).then((r: { id: string }) => r.id);
const sched = (d: string, amount = 100_000_000, due = "2026-07-01") => mgrA("payment.schedule", { deal_id: d, payments: [{ amount, due }] }).then((r: { payments: { id: string }[] }) => r.payments.map((x) => x.id));
const confirm = (p: string, on: string, amount: number) => mgrA("payment.confirm", { received_on: on, receipt: { amount }, allocations: [{ payment_id: p, amount }] });
async function ledgerOf(dealId: string): Promise<{ person: unknown; com: unknown; fixed: unknown; reason: unknown; status: unknown }[]> {
  const k = keyOf[tables["Sổ com"]!]!;
  const rows = (await mgrA("datahub.row.list", { table_id: tables["Sổ com"]!, limit: 500 })).items as { data: Record<string, unknown> }[];
  return rows.filter((r) => (r.data[k["Deal"]!] as string[] | undefined)?.[0] === dealId).map((r) => ({ person: r.data[k["Người"]!], com: r.data[k["Com"]!], fixed: r.data[k["Com cố định"]!], reason: r.data[k["Lý do"]!], status: r.data[k["Trạng thái"]!] }));
}

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.leaderA, org.mgrA, org.mgrB]) await unlimit(t, p.id);
  mgrA = as(t, org.mgrA.id);
  await ensureTreeTemplates(t.c.db.db, workerEmit(t.c.db.db), org.mgrA.id);
  await drainOutbox(t);
  for (const d of BUILTIN_DEFAULT_SET) {
    tables[d.name] = (await tplOf(mgrA, d.name)).master_table_id;
    keyOf[tables[d.name]!] = await keys(mgrA, tables[d.name]!);
  }
  await mgrA("datahub.row.create", { table_id: tables["Chính sách com"]!, data: { "Hiệu lực từ": "2026-01-01", "Nguồn lead": "ML", Level: "Level 1", Performance: "KPI", "Tỉ lệ": 0.2 } });
  await mgrA("datahub.row.create", { table_id: tables["Tham số com"]!, data: { "Hiệu lực từ": "2026-01-01", "Tên tham số": "Tỉ lệ SoE", "Giá trị": 0.2 } });
  await mgrA("datahub.row.create", { table_id: tables["Tham số com"]!, data: { "Hiệu lực từ": "2026-01-01", "Tên tham số": "Com POD Express", "Giá trị": 4_000_000 } });
  // a later version of the same parameter: the amount follows the day the money arrived (= the Closing date), not the expected closing date
  await mgrA("datahub.row.create", { table_id: tables["Tham số com"]!, data: { "Hiệu lực từ": "2026-11-01", "Tên tham số": "Com POD Express", "Giá trị": 6_000_000 } });
  await settle();
}, 120_000);
afterAll(async () => {
  await t.close();
});

describe("Tỉ lệ SoE is a minimum, the ceiling is 100% of the com sale", () => {
  it("a deal of 25% and a deal of 40% are saved and paid; 120% is refused; 15% is saved with a warning", async () => {
    const d25 = await deal({}, [0.15, 0.1]);
    const d40 = await deal({}, [0.3, 0.1]);
    const d15 = await deal({}, [0.1, 0.05]);
    await settle();
    expect(await cell(tables["Deals"]!, d25, "Trần % com")).toBe(1);
    expect(await cell(tables["Deals"]!, d25, "Mức com tối thiểu")).toBe(0.2);
    const [p25] = await sched(d25);
    const [p40] = await sched(d40);
    await confirm(p25!, "2026-07-03", 100_000_000);
    await confirm(p40!, "2026-07-03", 100_000_000);
    const com = async (d: string) => (await ledgerOf(d)).reduce((s, l) => s + Number(l.com ?? 0), 0);
    await settle();
    expect(await com(d25)).toBeCloseTo(100_000_000 * 0.2 * 0.25, 0);
    expect(await com(d40)).toBeCloseTo(100_000_000 * 0.2 * 0.4, 0);
    const bad = await deal({}, [0.7, 0.5]).catch((e: unknown) => e);
    if (typeof bad === "string") {
      await settle();
      expect((await fails(sched(bad))).details?.reason).toBe("com_over_cap");
    } else expect(String((bad as Error).message)).toMatch(/Trần % com|vượt/);
    // 15% is under the minimum: saved, and the deal says so
    expect(await cell(tables["Deals"]!, d15, "Cảnh báo com")).toBe("Dưới mức tối thiểu");
    expect(await cell(tables["Deals"]!, d25, "Cảnh báo com")).toBe("");
  });

  it("% com SoE theo Request: a different total warns, the same total does not, empty is not compared (deal and period review)", async () => {
    const same = await deal({ "% com SoE theo Request": 0.25 }, [0.15, 0.1]);
    const diff = await deal({ "% com SoE theo Request": 0.3 }, [0.15, 0.1]);
    const both = await deal({ "% com SoE theo Request": 0.3 }, [0.1, 0.05]);
    const none = await deal({}, [0.15, 0.1]);
    await settle();
    expect(await cell(tables["Deals"]!, same, "Cảnh báo com")).toBe("");
    expect(await cell(tables["Deals"]!, diff, "Cảnh báo com")).toBe("Lệch % theo Request");
    expect(await cell(tables["Deals"]!, both, "Cảnh báo com")).toBe("Dưới mức tối thiểu; Lệch % theo Request");
    expect(await cell(tables["Deals"]!, none, "Cảnh báo com")).toBe("");
    for (const d of [same, diff, both, none]) {
      const [p] = await sched(d, 10_000_000, "2026-08-01");
      await confirm(p!, "2026-08-05", 10_000_000);
    }
    await settle();
    const r = await mgrA("period.review", { month: "2026-08" });
    const of = (kind: string) => r.items.filter((x: { kind: string }) => x.kind === kind).map((x: { deal_id: string }) => x.deal_id).sort();
    expect(of("com_request_mismatch")).toEqual([diff, both].sort());
    expect(of("com_below_min")).toEqual([both]);
    expect(r.items.find((x: { kind: string; deal_id: string }) => x.kind === "com_request_mismatch" && x.deal_id === diff)).toMatchObject({ detail: { total: 0.25, request: 0.3 } });
  });

  it("deal.upsert writes request_com_pct, takes Advisor as a role, and a bad value is refused", async () => {
    const r = await mgrA("deal.upsert", { source: "bpm", external_id: "L1-1", data: { "Tên công ty": "Công ty upsert", "Loại deal": "POD bán mới", "Start date": "2026-06-10" }, request_com_pct: 0.4, participants: [{ email: org.userA1.email, role: "Leading", revenue_pct: 1, com_pct: 0.3 }, { email: org.userA2.email, role: "Advisor", com_pct: 0.1 }] });
    expect(r.created).toBe(true);
    await settle();
    expect(await cell(tables["Deals"]!, r.deal_id, "% com SoE theo Request")).toBe(0.4);
    expect(await cell(tables["Deals"]!, r.deal_id, "Cảnh báo com")).toBe("");
    const again = await mgrA("deal.upsert", { source: "bpm", external_id: "L1-1", request_com_pct: null });
    expect(again.deal_id).toBe(r.deal_id);
    expect((await cell(tables["Deals"]!, r.deal_id, "% com SoE theo Request")) ?? null).toBeNull();
    expect((await fails(mgrA("deal.upsert", { source: "bpm", external_id: "L1-2", request_com_pct: 1.5 }))).code).toBe("validation_error");
  });
});

describe("Data counts toward KPI and earns commission like POD", () => {
  it("Data com = paid amount x the policy rate x % com; KPI tổng adds KPI Data; Đã đạt counts the Data revenue", async () => {
    const d = await deal({ "Loại deal": "Data", "Ngày dự kiến chốt": "2026-09-01" }, [0.2]);
    await settle();
    expect(await cell(tables["Deals"]!, d, "Tỉ lệ com sale")).toBe(0.2);
    const [p] = await sched(d, 40_000_000, "2026-09-01");
    await confirm(p!, "2026-09-02", 40_000_000);
    await settle();
    expect((await ledgerOf(d)).reduce((s, l) => s + Number(l.com ?? 0), 0)).toBeCloseTo(40_000_000 * 0.2 * 0.2, 0);
    const k = await mgrA("datahub.row.create", { table_id: tables["Probation KPI"]!, data: { Người: org.userA1.id, Năm: 2026, "KPI Software": 100_000_000, "KPI Non-software": 50_000_000, "KPI Data": 25_000_000 } });
    await settle();
    expect(await cell(tables["Probation KPI"]!, k.id, "KPI tổng")).toBe(175_000_000);
    expect(await cell(tables["Probation KPI"]!, k.id, "Đã đạt")).toBeGreaterThanOrEqual(40_000_000);
    expect(keyOf[tables["Index"]!]!["Doanh thu Data"]).toBeTruthy();
    // Index: Doanh thu Tổng has the same definition as KPI tổng, so it includes Data
    const a1 = as(t, org.userA1.id);
    const my = (await tplOf(a1, "Index")).my_table_id as string;
    const made = await a1("datahub.row.create", { table_id: my, data: { Tháng: "2026-09-01" } });
    await settle();
    const ix = (await a1("datahub.row.get", { table_id: my, row_id: made.id })).data;
    const ik = await keys(a1, my);
    expect(ix[ik["Doanh thu Data"]!]).toBe(40_000_000);
    expect(ix[ik["Doanh thu Tổng"]!]).toBe(40_000_000);
    expect(ix[ik["Doanh thu POD"]!]).toBe(0);
  });
});

describe("POD Express: one fixed commission line for the Leading when the deal is won", () => {
  it("makes ONE line (Com POD Express), confirming the next payment adds none, unconfirm removes it, a second confirmation brings it back once", async () => {
    const d = await deal({ "Loại deal": "POD Express", "Ngày dự kiến chốt": "2026-10-01" }, [0.0]);
    await settle();
    expect(await cell(tables["Deals"]!, d, "Com cố định")).toBe(4_000_000);
    const p = await mgrA("payment.schedule", { deal_id: d, payments: [{ amount: 30_000_000, due: "2026-10-01" }, { amount: 30_000_000, due: "2026-11-01" }] }).then((r: { payments: { id: string }[] }) => r.payments.map((x) => x.id));
    const first = await confirm(p[0]!, "2026-10-02", 30_000_000);
    expect(first.won_deal_ids).toEqual([d]);
    await settle();
    let lines = await ledgerOf(d);
    expect(lines.filter((l) => l.reason === "Com cố định theo deal")).toHaveLength(1);
    expect(lines.find((l) => l.reason === "Com cố định theo deal")).toMatchObject({ person: expect.anything(), com: 4_000_000, fixed: 4_000_000 });
    // the confirmation of the same instalment again is refused and the next instalment adds no line
    expect((await fails(confirm(p[0]!, "2026-10-02", 30_000_000))).details?.reason).toBe("payment_already_confirmed");
    await confirm(p[1]!, "2026-11-02", 30_000_000);
    await settle();
    lines = await ledgerOf(d);
    expect(lines).toHaveLength(1);
    // unconfirm of the instalment that holds the line removes it, confirming again makes it once
    await mgrA("payment.unconfirm", { payment_ids: [p[0]!, p[1]!] });
    await settle();
    expect(await ledgerOf(d)).toHaveLength(0);
    await confirm(p[0]!, "2026-10-03", 30_000_000);
    await settle();
    expect((await ledgerOf(d)).filter((l) => l.reason === "Com cố định theo deal")).toHaveLength(1);
    // the amount is the version in force on the received date: expected closing in October (4M), money arrives in November (6M)
    const late = await deal({ "Loại deal": "POD Express", "Ngày dự kiến chốt": "2026-10-15" }, [0.0]);
    await settle();
    expect(await cell(tables["Deals"]!, late, "Com cố định")).toBe(4_000_000);
    const [pl] = await sched(late, 20_000_000, "2026-10-20");
    await confirm(pl!, "2026-11-05", 20_000_000);
    await settle();
    expect((await ledgerOf(late)).find((l) => l.reason === "Com cố định theo deal")).toMatchObject({ com: 6_000_000, fixed: 6_000_000 });
    // a POD deal gets no fixed line
    const pod = await deal({}, [0.2]);
    await settle();
    expect((await cell(tables["Deals"]!, pod, "Com cố định")) ?? null).toBeNull();
    const [pp] = await sched(pod, 10_000_000, "2026-10-05");
    await confirm(pp!, "2026-10-06", 10_000_000);
    await settle();
    expect((await ledgerOf(pod)).filter((l) => l.reason === "Com cố định theo deal")).toHaveLength(0);
  });
});

describe("a tree built before gets the com rules", () => {
  it("adds the columns and rewrites the formulas the set had before, once; an edited formula stays", async () => {
    // Tree B is built from the set as it was before 13/12/2026.
    const old = structuredClone(BUILTIN_DEFAULT_SET) as typeof BUILTIN_DEFAULT_SET;
    const drop = new Set(["com_toi_thieu", "request_com_pct", "com_co_dinh_deal", "canh_bao_com"]);
    for (const tb of old) {
      tb.columns = tb.columns.filter((c) => !(c.role && drop.has(c.role)) && c.name !== "KPI Data");
      tb.late_columns = tb.late_columns?.filter((c) => c.name !== "Doanh thu Data");
      if (tb.role_set === "revenue") tb.columns = tb.columns.filter((c) => c.name !== "Loại deal");
      for (const c of tb.late_columns ?? []) {
        const L = (await import("../src/modules/deal/default-templates")).LEGACY_FORMULAS;
        if (tb.role_set === "index" && c.name === "Doanh thu Tổng") (c.config as { formula: string }).formula = L.doanhThuTong();
        // before 18/12/2026 the personal groups read "Đợt thanh toán"; the owner of the tree edited "Doanh thu POD Express", which must stay
        if (tb.role_set === "index" && (c.name === "Doanh thu POD" || c.name === "Doanh thu PS")) (c.config as { formula: string }).formula = L.doanhThuCaNhan(c.name)[0]!;
        if (tb.role_set === "index" && c.name === "Doanh thu POD Express") (c.config as { formula: string }).formula = "=1+1";
        if (tb.role_set === "index" && c.name === "Doanh thu Tổng (team)") {
          (c.config as { formula: string }).formula = L.doanhThuTeam();
          c.description = L.doanhThuTeamDescription;
        }
      }
      for (const c of tb.columns) {
        const cfg = c.config as { formula?: string; attrs?: Record<string, unknown>[] } | undefined;
        if (tb.role_set === "deals" && c.role === "tran_com" && cfg) cfg.formula = (await import("../src/modules/deal/default-templates")).LEGACY_FORMULAS.tranCom();
        if (tb.role_set === "deals" && c.name === "Tỉ lệ com sale" && cfg) cfg.formula = (await import("../src/modules/deal/default-templates")).LEGACY_FORMULAS.tiLeComSale();
        if (tb.role_set === "ledger" && c.role === "com" && cfg) cfg.formula = (await import("../src/modules/deal/default-templates")).LEGACY_FORMULAS.ledgerCom;
        if (tb.role_set === "kpi" && c.name === "KPI tổng" && cfg) cfg.formula = (await import("../src/modules/deal/default-templates")).LEGACY_FORMULAS.kpiTong;
        if (c.role === "nguoi_tham_gia" && cfg?.attrs) for (const a of cfg.attrs) if (a.key === "ty_le_com") a.cap_param = "Tỉ lệ SoE";
      }
    }
    await ensureTreeTemplates(t.c.db.db, workerEmit(t.c.db.db), org.mgrB.id, old);
    await drainOutbox(t);
    const mgrB = as(t, org.mgrB.id);
    const before = await keys(mgrB, (await tplOf(mgrB, "Deals")).master_table_id);
    expect(before["Cảnh báo com"]).toBeUndefined();
    expect(before["Com cố định"]).toBeUndefined();
    const ctx = systemCtx(t.c.db.db, workerEmit(t.c.db.db), org.mgrB.id);
    const first = await ensureComRulesForTree(ctx, org.mgrB.id);
    expect(first.columns).toBe(7); // four on Deals, KPI Data, Doanh thu Data, Loại deal of Doanh thu theo người
    expect(first.formulas).toBe(9); // Trần % com, Tỉ lệ com sale, Com (Sổ com), KPI tổng, Doanh thu Tổng (twice: with Data, then from the people) và (team) (Index), Doanh thu POD và PS (personal)
    await drainOutbox(t);
    const dealsB = (await tplOf(mgrB, "Deals")).master_table_id;
    const after = await keys(mgrB, dealsB);
    for (const n of ["Mức com tối thiểu", "% com SoE theo Request", "Com cố định", "Cảnh báo com"]) expect(after[n], n).toBeTruthy();
    const col = (await mgrB("datahub.table.get", { table_id: dealsB })).columns as { name: string; config: { formula?: string; attrs?: { cap_param?: string }[] } }[];
    expect(col.find((c) => c.name === "Trần % com")!.config.formula).toContain(",1)");
    expect(col.find((c) => c.name === "Tỉ lệ com sale")!.config.formula).toContain('[Loại deal]="Data"');
    expect(col.find((c) => c.name === "Người tham gia")!.config.attrs!.some((a) => a.cap_param)).toBe(false);
    expect(Object.keys(await keys(mgrB, (await tplOf(mgrB, "Probation KPI")).master_table_id))).toContain("KPI Data");
    // the Index of a person (a copy of the personal template) got the new formula too: a copy is not rewritten by the sync, so the patch walks the copies
    const idxCopy = (await tplOf(as(t, org.userB1.id), "Index")).my_table_id as string;
    const cc = (await as(t, org.userB1.id)("datahub.table.get", { table_id: idxCopy })).columns as { name: string; config: { formula?: string } }[];
    expect(cc.find((c) => c.name === "Doanh thu Tổng")!.config.formula).toContain('"Data"');
    expect(cc.find((c) => c.name === "Doanh thu Tổng (team)")?.config.formula ?? "").toContain("Doanh thu theo người");
    // personal revenue reads "Doanh thu theo người" (18/12/2026): the master and the copy; the edited column stays
    for (const n of ["Doanh thu Tổng", "Doanh thu POD", "Doanh thu PS", "Doanh thu Data"]) expect(cc.find((c) => c.name === n)!.config.formula, n).toContain("Doanh thu theo người");
    expect(cc.find((c) => c.name === "Doanh thu POD Express")!.config.formula).toBe("=1+1");
    // a second run changes nothing (columns are not doubled, formulas are already the new ones)
    expect(await ensureComRulesForTree(ctx, org.mgrB.id)).toEqual({ columns: 0, formulas: 0 });
  });
});
