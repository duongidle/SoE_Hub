import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { as, drainOutbox, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { BUILTIN_DEFAULT_SET, DEAL_SETTINGS, ensureExpectedRevenueRoleForAllTrees, ensureTreeTemplates } from "../src/modules/deal";
import { NOTIFICATION_TYPES } from "../src/modules/notification";
import { workerEmit } from "../src/modules/datahub/template-sync";

/**
 * Notification types of v1.2 (design module6 3.2): deal you lead edited by someone else, period closed or reopened, new commission policy date, template
 * changed. Invented data only. Tree A: MgrA > LeaderA > UserA1, MgrA > UserA2. Tree B: MgrB > LeaderB > UserB1.
 */
let t: TestApp;
let org: Org;
let mgrA: ReturnType<typeof as>;
let leaderA: ReturnType<typeof as>;
let a1: ReturnType<typeof as>;
let admin: ReturnType<typeof as>;
let tplId: string;
const tables: Record<string, string> = {};
const db = () => t.c.db.db;
const person = (id: string, attrs: Record<string, unknown>) => ({ id, attrs });
let seq = 0;

type Got = { title: string; body: string; link: string | null; data: Record<string, string> };
const got = async (userId: string, type: string): Promise<Got[]> =>
  (await db().execute(sql`SELECT title, body, link, data FROM notifications WHERE /*scope:system*/ user_id = ${userId}::uuid AND type = ${type} ORDER BY created_at`)).rows as Got[];
const aboutRow = async (userId: string, rowId: string) => (await got(userId, NOTIFICATION_TYPES.dealLeadingEdited)).filter((n) => n.data.row_id === rowId);
const upd = async (call: ReturnType<typeof as>, table: string, id: string, data: Record<string, unknown>) =>
  call("datahub.row.update", { table_id: table, row_id: id, data, version: (await call("datahub.row.get", { table_id: table, row_id: id })).version });

async function newDeal(people: { id: string; role: string }[], extra: Record<string, unknown> = {}): Promise<{ id: string; name: string }> {
  const name = `Công ty V12 ${++seq}`;
  const r = await mgrA("datahub.row.create", {
    table_id: tables["Deals"]!,
    data: {
      "Tên công ty": name,
      "Loại deal": "POD bán mới",
      "Start date": "2026-06-10",
      "Nguồn lead": "ML",
      "Level BC": "Level 1",
      "Performance BC": "KPI",
      "Người tham gia": people.map((p, k) => person(p.id, { vai_tro: p.role, ty_le_com: k === 0 ? 0.15 : 0.05, ty_le_dt: k === 0 ? 1 : 0 })),
      ...extra,
    },
  });
  await drainOutbox(t);
  return { id: r.id as string, name };
}
const schedule = (deal: string, payments: Record<string, unknown>[]) => mgrA("payment.schedule", { deal_id: deal, payments });
const confirm = (payment: string, on: string, amount: number) => mgrA("payment.confirm", { received_on: on, receipt: { amount }, allocations: [{ payment_id: payment, amount }] });

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.leaderA, org.mgrA, org.mgrB]) await unlimit(t, p.id);
  mgrA = as(t, org.mgrA.id);
  leaderA = as(t, org.leaderA.id);
  a1 = as(t, org.userA1.id);
  admin = as(t, org.admin.id);
  await ensureTreeTemplates(db(), workerEmit(db()), org.mgrA.id);
  await drainOutbox(t);
  const list = (await mgrA("datahub.template.list")) as { id: string; name: string; master_table_id: string }[];
  for (const d of BUILTIN_DEFAULT_SET) tables[d.name] = list.find((x) => x.name === d.name)!.master_table_id;
  tplId = list.find((x) => x.name === "Deals")!.id;
  await mgrA("datahub.row.create", { table_id: tables["Chính sách com"]!, data: { "Hiệu lực từ": "2026-01-01", "Nguồn lead": "ML", Level: "Level 1", Performance: "KPI", "Tỉ lệ": 0.2 } });
  await mgrA("datahub.row.create", { table_id: tables["Tham số com"]!, data: { "Hiệu lực từ": "2026-01-01", "Tên tham số": "Tỉ lệ SoE", "Giá trị": 0.2 } });
  await drainOutbox(t);
}, 120_000);
afterAll(async () => {
  await t.close();
});

describe("deal you lead edited by someone else", () => {
  it("tells the Leading person, by column name only, once per deal in 10 minutes; not the others on the deal", async () => {
    const d = await newDeal([{ id: org.userA1.id, role: "Leading" }, { id: org.userA2.id, role: "Associate" }], { "Ngày dự kiến chốt": "2026-08-01", "Doanh thu dự kiến": 50_000_000 });
    await upd(mgrA, tables["Deals"]!, d.id, { "Ngày dự kiến chốt": "2026-08-15", "Doanh thu dự kiến": 70_000_000 });
    await drainOutbox(t);
    const mine = await aboutRow(org.userA1.id, d.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.body).toContain(`deal "${d.name}"`);
    expect(mine[0]!.body).toContain('"Ngày dự kiến chốt"');
    expect(mine[0]!.body).toContain('"Doanh thu dự kiến"');
    expect(mine[0]!.body).not.toMatch(/70|2026-08-15|15\/08/);
    expect(mine[0]!.link).toMatch(/^\/quan-ly-deal\/.+/);
    expect(mine[0]!.data).toMatchObject({ row_id: d.id, table_id: tables["Deals"] });
    expect(await aboutRow(org.userA2.id, d.id)).toHaveLength(0);
    // A second edit within 10 minutes: still one.
    await upd(mgrA, tables["Deals"]!, d.id, { Status: "Pending" });
    await drainOutbox(t);
    expect(await aboutRow(org.userA1.id, d.id)).toHaveLength(1);
    // Another column than the three: nothing (the role `doanh_thu_du_kien` came with the default set).
    const other = await newDeal([{ id: org.userA1.id, role: "Leading" }]);
    await upd(mgrA, tables["Deals"]!, other.id, { "Start date": "2026-06-11" });
    await drainOutbox(t);
    expect(await aboutRow(org.userA1.id, other.id)).toHaveLength(0);
  });

  it("not for the Leading person's own edit", async () => {
    const d = await newDeal([{ id: org.userA1.id, role: "Leading" }]);
    const mine = ((await a1("datahub.template.list")) as { name: string; my_table_id: string }[]).find((x) => x.name === "Deals")!.my_table_id;
    await upd(a1, mine, d.id, { "Ngày dự kiến chốt": "2026-09-01" });
    await drainOutbox(t);
    expect(await aboutRow(org.userA1.id, d.id)).toHaveLength(0);
  });

  it("not when the system sets Won on a confirmed payment", async () => {
    const d = await newDeal([{ id: org.userA1.id, role: "Leading" }]);
    const p = (await schedule(d.id, [{ amount: 10_000_000, due: "2026-09-01" }])).payments[0].id as string;
    await confirm(p, "2026-09-05", 10_000_000);
    await drainOutbox(t);
    const status = (await mgrA("datahub.row.get", { table_id: tables["Deals"]!, row_id: d.id, labels: "true" })) as { data: Record<string, unknown> };
    expect(Object.values(status.data)).toContain("Won");
    expect(await aboutRow(org.userA1.id, d.id)).toHaveLength(0);
  });

  it("the backfill gives the role to the column of the default set once, as the system", async () => {
    const col = async () => ((await db().execute(sql`SELECT role FROM dh_columns WHERE /*scope:system*/ table_id = ${tables["Deals"]!}::uuid AND name = 'Doanh thu dự kiến' AND deleted_at IS NULL`)).rows[0] as { role: string | null }).role;
    expect(await col()).toBe("doanh_thu_du_kien");
    await db().execute(sql`UPDATE dh_columns SET role = NULL WHERE /*scope:system*/ table_id = ${tables["Deals"]!}::uuid AND name = 'Doanh thu dự kiến'`);
    await db().execute(sql`DELETE FROM system_settings WHERE key = ${`deal.doanh_thu_du_kien_role:${tables["Deals"]!}`}`);
    const before = (await got(org.mgrA.id, NOTIFICATION_TYPES.dealTemplateChanged)).length;
    expect(await ensureExpectedRevenueRoleForAllTrees(db(), org.mgrA.id)).toBe(1);
    expect(await col()).toBe("doanh_thu_du_kien");
    // Marked: a role the Manager takes off later stays off.
    await db().execute(sql`UPDATE dh_columns SET role = NULL WHERE /*scope:system*/ table_id = ${tables["Deals"]!}::uuid AND name = 'Doanh thu dự kiến'`);
    expect(await ensureExpectedRevenueRoleForAllTrees(db(), org.mgrA.id)).toBe(0);
    expect(await col()).toBeNull();
    await db().execute(sql`UPDATE dh_columns SET role = 'doanh_thu_du_kien' WHERE /*scope:system*/ table_id = ${tables["Deals"]!}::uuid AND name = 'Doanh thu dự kiến'`);
    await drainOutbox(t);
    expect((await got(org.mgrA.id, NOTIFICATION_TYPES.dealTemplateChanged)).length).toBe(before);
  });
});

describe("period closed or reopened", () => {
  it("tells the people on the deals with money in or closing in that month; never the reason", async () => {
    const inJuly = await newDeal([{ id: org.userA1.id, role: "Leading" }, { id: org.userA2.id, role: "Associate" }]);
    const p = (await schedule(inJuly.id, [{ amount: 20_000_000, due: "2026-07-01" }])).payments[0].id as string;
    await confirm(p, "2026-07-03", 20_000_000);
    await newDeal([{ id: org.leaderA.id, role: "Leading" }]);
    await drainOutbox(t);
    await mgrA("period.close", { month: "2026-07", close_anyway: true });
    await drainOutbox(t);
    const n1 = await got(org.userA1.id, NOTIFICATION_TYPES.dealPeriodChanged);
    expect(n1).toHaveLength(1);
    expect(n1[0]!.body).toContain("Manager đã chốt kỳ tháng 07/2026");
    expect(n1[0]!.link).toMatch(/^\/quan-ly-deal\//);
    expect(await got(org.userA2.id, NOTIFICATION_TYPES.dealPeriodChanged)).toHaveLength(1);
    expect(await got(org.leaderA.id, NOTIFICATION_TYPES.dealPeriodChanged)).toHaveLength(0);
    expect(await got(org.mgrA.id, NOTIFICATION_TYPES.dealPeriodChanged)).toHaveLength(0);
    await mgrA("period.reopen", { month: "2026-07", reason: "Sửa nhầm lý do bí mật" });
    await drainOutbox(t);
    const n2 = await got(org.userA1.id, NOTIFICATION_TYPES.dealPeriodChanged);
    expect(n2).toHaveLength(2);
    expect(n2[1]!.body).toContain("Manager đã mở lại kỳ tháng 07/2026");
    expect(n2[1]!.body).not.toContain("bí mật");
  });
});

describe("new commission policy date", () => {
  it("tells the tree once per date; a second row with the same date tells nobody; another date tells again", async () => {
    const policy = async (from: string) => {
      await mgrA("datahub.row.create", { table_id: tables["Chính sách com"]!, data: { "Hiệu lực từ": from, "Nguồn lead": "ML", Level: "Level 2", Performance: "KPI", "Tỉ lệ": 0.25 } });
      await drainOutbox(t);
    };
    const of = async (userId: string, date: string) => (await got(userId, NOTIFICATION_TYPES.commissionPolicyVersion)).filter((n) => n.data.date === date);
    await policy("2027-01-01");
    const n = await of(org.userA1.id, "2027-01-01");
    expect(n).toHaveLength(1);
    expect(n[0]!.body).toContain("Có chính sách com mới hiệu lực từ 01/01/2027");
    expect(n[0]!.body).not.toContain("0.25");
    expect(n[0]!.body).not.toContain("25%");
    expect(await of(org.leaderA.id, "2027-01-01")).toHaveLength(1);
    expect(await of(org.userB1.id, "2027-01-01")).toHaveLength(0);
    expect(await of(org.mgrA.id, "2027-01-01")).toHaveLength(0);
    await policy("2027-01-01");
    expect(await of(org.userA1.id, "2027-01-01")).toHaveLength(1);
    expect(await of(org.leaderA.id, "2027-01-01")).toHaveLength(1);
    await policy("2027-02-01");
    expect(await of(org.userA1.id, "2027-02-01")).toHaveLength(1);
  });
});

describe("template changed", () => {
  it("a Leader's edit of a tree template tells the Manager; the Manager's own edit tells nobody; the default set by Admin tells every Manager", async () => {
    const count = async (userId: string) => (await got(userId, NOTIFICATION_TYPES.dealTemplateChanged)).length;
    const was = { mgrA: await count(org.mgrA.id), mgrB: await count(org.mgrB.id), leaderA: await count(org.leaderA.id) };
    await mgrA("datahub.template.update", { template_id: tplId, leader_can_add_columns: true });
    await drainOutbox(t);
    expect(await count(org.mgrA.id)).toBe(was.mgrA);
    await leaderA("datahub.template.column.create", { template_id: tplId, name: "Ghi chú team V12", type: "text", layer: "team", team_leader_id: org.leaderA.id });
    await drainOutbox(t);
    const n = await got(org.mgrA.id, NOTIFICATION_TYPES.dealTemplateChanged);
    expect(n).toHaveLength(was.mgrA + 1);
    expect(n.at(-1)!.body).toContain('thêm cột "Ghi chú team V12" vào template "Deals"');
    expect(await count(org.leaderA.id)).toBe(was.leaderA);
    const cur = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === DEAL_SETTINGS.defaultTemplates.key);
    await admin("system.setting.set", { key: DEAL_SETTINGS.defaultTemplates.key, value: BUILTIN_DEFAULT_SET, ...(cur ? { version: cur.version } : {}) });
    await drainOutbox(t);
    expect(await count(org.mgrA.id)).toBe(was.mgrA + 2);
    expect(await count(org.mgrB.id)).toBe(was.mgrB + 1);
    expect(await count(org.leaderA.id)).toBe(was.leaderA);
    expect((await got(org.mgrB.id, NOTIFICATION_TYPES.dealTemplateChanged)).at(-1)!.body).toContain("bộ template mặc định");
  });
});
