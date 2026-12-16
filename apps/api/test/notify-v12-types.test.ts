import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, sql } from "drizzle-orm";
import { outbox, SYSTEM_USER_ID } from "@soe/db";
import { as, drainOutbox, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { BUILTIN_DEFAULT_SET, DEAL_SETTINGS, ensureExpectedRevenueRoleForAllTrees, ensureTreeTemplates } from "../src/modules/deal";
import { NOTIFICATION_TYPES } from "../src/modules/notification";
import { deliverEvent } from "../src/modules/notification/notify";
import { resetDealNotifyCaches } from "../src/modules/deal/notify";
import { loadTemplate, systemCtx, workerEmit } from "../src/modules/datahub/template-sync";
import { masterAccess, setTemplateColumnRole } from "../src/modules/datahub/template-ops";
import { columnFromDb } from "../src/modules/datahub/table-schema";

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
let mgrB: ReturnType<typeof as>;
let tplId: string;
const tables: Record<string, string> = {};
const db = () => t.c.db.db;
const person = (id: string, attrs: Record<string, unknown>) => ({ id, attrs });
let seq = 0;

type Got = { id: string; title: string; body: string; link: string | null; read_at: string | null; data: Record<string, string> & { columns?: string[]; events?: string[] } };
const got = async (userId: string, type: string): Promise<Got[]> =>
  (await db().execute(sql`SELECT id, title, body, link, read_at, data FROM notifications WHERE /*scope:system*/ user_id = ${userId}::uuid AND type = ${type} ORDER BY created_at`)).rows as Got[];
const aboutRow = async (userId: string, rowId: string) => (await got(userId, NOTIFICATION_TYPES.dealLeadingEdited)).filter((n) => n.data.row_id === rowId);
const tableOf = async (call: ReturnType<typeof as>, name: string) => ((await call("datahub.template.list")) as { name: string; my_table_id: string }[]).find((x) => x.name === name)!.my_table_id;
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
  mgrB = as(t, org.mgrB.id);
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
    // A second edit within 10 minutes while the notice is unread: the same notice, rewritten with every column edited.
    await upd(mgrA, tables["Deals"]!, d.id, { Status: "Pending" });
    await drainOutbox(t);
    const merged = await aboutRow(org.userA1.id, d.id);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.id).toBe(mine[0]!.id);
    expect(merged[0]!.body).toContain('các cột "Ngày dự kiến chốt", "Doanh thu dự kiến", "Status"');
    expect(merged[0]!.data.columns).toEqual(["Ngày dự kiến chốt", "Doanh thu dự kiến", "Status"]);
    expect(merged[0]!.read_at).toBeNull();
    // Read, then edited again within the 10 minutes: a new notice, with only the new column; the read one stays as it was.
    await a1("notification.mark_read", { ids: [merged[0]!.id] });
    await upd(mgrA, tables["Deals"]!, d.id, { "Ngày dự kiến chốt": "2026-08-20" });
    await drainOutbox(t);
    const after = await aboutRow(org.userA1.id, d.id);
    expect(after).toHaveLength(2);
    expect(after[0]!.body).toBe(merged[0]!.body);
    expect(after[1]!.body).toContain('cột "Ngày dự kiến chốt" ở deal');
    expect(after[1]!.body).not.toContain("Status");
    // Another column than the three: nothing (the role `doanh_thu_du_kien` came with the default set).
    const other = await newDeal([{ id: org.userA1.id, role: "Leading" }]);
    await upd(mgrA, tables["Deals"]!, other.id, { "Start date": "2026-06-11" });
    await drainOutbox(t);
    expect(await aboutRow(org.userA1.id, other.id)).toHaveLength(0);
  });

  it("two editors within 10 minutes: two notices, each with its own editor and its own columns; a later edit joins its editor's notice", async () => {
    const d = await newDeal([{ id: org.userA1.id, role: "Leading" }, { id: org.userA2.id, role: "Associate" }], { "Ngày dự kiến chốt": "2026-08-01", "Doanh thu dự kiến": 50_000_000 });
    await upd(mgrA, tables["Deals"]!, d.id, { "Ngày dự kiến chốt": "2026-08-15" });
    await drainOutbox(t);
    await upd(as(t, org.userA2.id), await tableOf(as(t, org.userA2.id), "Deals"), d.id, { "Doanh thu dự kiến": 60_000_000 });
    await drainOutbox(t);
    const n = await aboutRow(org.userA1.id, d.id);
    expect(n).toHaveLength(2);
    expect(n[0]!.body).toContain(org.mgrA.name);
    expect(n[0]!.body).not.toContain(org.userA2.name);
    expect(n[0]!.data.columns).toEqual(["Ngày dự kiến chốt"]);
    expect(n[1]!.body).toContain(org.userA2.name);
    expect(n[1]!.body).not.toContain(org.mgrA.name);
    expect(n[1]!.data.columns).toEqual(["Doanh thu dự kiến"]);
    // The Manager edits again: into the Manager's own notice (still unread, in its window), not into the other editor's newer one.
    await upd(mgrA, tables["Deals"]!, d.id, { Status: "Pending" });
    await drainOutbox(t);
    const m = await aboutRow(org.userA1.id, d.id);
    expect(m).toHaveLength(2);
    expect(m[0]!.data.columns).toEqual(["Ngày dự kiến chốt", "Status"]);
    expect(m[0]!.data.events).toHaveLength(2);
    expect(m[1]!.data.columns).toEqual(["Doanh thu dự kiến"]);
  });

  it("a retried event tells nobody twice and never marks a read notice unread", async () => {
    const d = await newDeal([{ id: org.userA1.id, role: "Leading" }, { id: org.userA2.id, role: "Associate" }]);
    await upd(mgrA, tables["Deals"]!, d.id, { "Ngày dự kiến chốt": "2026-11-01" });
    await drainOutbox(t);
    await upd(as(t, org.userA2.id), await tableOf(as(t, org.userA2.id), "Deals"), d.id, { "Ngày dự kiến chốt": "2026-11-02" });
    await drainOutbox(t);
    await upd(mgrA, tables["Deals"]!, d.id, { "Doanh thu dự kiến": 10_000_000 });
    await drainOutbox(t);
    const before = await aboutRow(org.userA1.id, d.id);
    expect(before).toHaveLength(2);
    await a1("notification.mark_read", { ids: before.map((n) => n.id) });
    // Every event of the deal delivered again (as the outbox does after a failure): nothing new, nothing rewritten, nothing unread.
    const evs = await db().select().from(outbox).where(and(eq(outbox.event, "datahub.row.updated"), sql`${outbox.payload} -> 'row_ids' ? ${d.id}::text`)).orderBy(asc(outbox.createdAt));
    expect(evs.length).toBeGreaterThanOrEqual(3);
    for (const ev of evs) await deliverEvent(ev, { db: db(), secret: t.c.config.AUTH_SECRET });
    const after = await aboutRow(org.userA1.id, d.id);
    expect(after.map((n) => [n.id, n.body, n.read_at !== null])).toEqual(before.map((n) => [n.id, n.body, true]));
  });

  it("names only the columns the Leading person sees; nothing when they see none of the edited ones", async () => {
    const deals = tables["Deals"]!;
    const [was] = (await db().execute(sql`SELECT id, layer, layer_roles FROM dh_columns WHERE /*scope:system*/ table_id = ${deals}::uuid AND role = 'doanh_thu_du_kien' AND deleted_at IS NULL`)).rows as { id: string; layer: string; layer_roles: string[] | null }[];
    expect(was).toBeTruthy();
    // The column becomes a `role` column that only Managers see (A1 is a user): changed in the database, so the remembered columns are dropped by hand.
    await db().execute(sql`UPDATE dh_columns SET layer = 'role', layer_roles = '{manager}' WHERE /*scope:system*/ id = ${was!.id}::uuid`);
    resetDealNotifyCaches();
    try {
      const d = await newDeal([{ id: org.userA1.id, role: "Leading" }], { "Doanh thu dự kiến": 5_000_000 });
      await upd(mgrA, tables["Deals"]!, d.id, { "Doanh thu dự kiến": 6_000_000 });
      await drainOutbox(t);
      expect(await aboutRow(org.userA1.id, d.id)).toHaveLength(0);
      await upd(mgrA, tables["Deals"]!, d.id, { "Ngày dự kiến chốt": "2026-12-01", "Doanh thu dự kiến": 7_000_000 });
      await drainOutbox(t);
      const n = await aboutRow(org.userA1.id, d.id);
      expect(n).toHaveLength(1);
      expect(n[0]!.data.columns).toEqual(["Ngày dự kiến chốt"]);
      expect(n[0]!.body).not.toContain("Doanh thu");
    } finally {
      await db().execute(sql`UPDATE dh_columns SET layer = ${was!.layer}, layer_roles = ${was!.layer_roles ? `{${was!.layer_roles.join(",")}}` : null}::text[] WHERE /*scope:system*/ id = ${was!.id}::uuid`);
      resetDealNotifyCaches();
    }
  });

  it("a renamed column shows under its new name at once (the remembered columns are dropped on the structure change)", async () => {
    const d = await newDeal([{ id: org.userA1.id, role: "Leading" }]);
    // Remembered now: the next edit of a deal reads the columns from the cache.
    await upd(mgrA, tables["Deals"]!, d.id, { "Ngày dự kiến chốt": "2026-12-10" });
    await drainOutbox(t);
    await a1("notification.mark_read", { ids: (await aboutRow(org.userA1.id, d.id)).map((n) => n.id) });
    await mgrA("datahub.template.column.update", { template_id: tplId, column: "Ngày dự kiến chốt", name: "Ngày dự kiến chốt V12" });
    await drainOutbox(t);
    try {
      await upd(mgrA, tables["Deals"]!, d.id, { "Ngày dự kiến chốt V12": "2026-12-11" });
      await drainOutbox(t);
      const n = await aboutRow(org.userA1.id, d.id);
      expect(n).toHaveLength(2);
      expect(n[1]!.data.columns).toEqual(["Ngày dự kiến chốt V12"]);
    } finally {
      await mgrA("datahub.template.column.update", { template_id: tplId, column: "Ngày dự kiến chốt V12", name: "Ngày dự kiến chốt" });
      await drainOutbox(t);
    }
  });

  it("not to a Leading person who cannot see the row", async () => {
    // A2 is Leading, then the Deals table stops being shared with A2 (as when a person leaves the tree): A2 no longer sees the row.
    const d = await newDeal([{ id: org.userA2.id, role: "Leading" }]);
    const shares = (await db().execute(sql`DELETE FROM dh_shares s USING dh_tables t WHERE /*scope:system*/ t.id = ${tables["Deals"]!}::uuid AND s.datahub_id = t.datahub_id AND s.grantee_id = ${org.userA2.id}::uuid RETURNING s.*`)).rows;
    expect(shares.length).toBeGreaterThan(0);
    try {
      await upd(mgrA, tables["Deals"]!, d.id, { "Ngày dự kiến chốt": "2026-10-01" });
      await drainOutbox(t);
      expect(await aboutRow(org.userA2.id, d.id)).toHaveLength(0);
    } finally {
      await db().execute(sql`INSERT INTO dh_shares SELECT * FROM jsonb_populate_recordset(NULL::dh_shares, ${JSON.stringify(shares)}::jsonb)`);
    }
    // Shared again: the next edit tells A2.
    await upd(mgrA, tables["Deals"]!, d.id, { "Ngày dự kiến chốt": "2026-10-02" });
    await drainOutbox(t);
    expect(await aboutRow(org.userA2.id, d.id)).toHaveLength(1);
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
    resetDealNotifyCaches();
    await drainOutbox(t);
    expect((await got(org.mgrA.id, NOTIFICATION_TYPES.dealTemplateChanged)).length).toBe(before);
    // Written to the audit log as the system.
    const [log] = (await db().execute(sql`SELECT actor_user_id, target_type, details FROM audit_log WHERE command = 'deal.backfill.expected_revenue_role' ORDER BY at DESC LIMIT 1`)).rows as { actor_user_id: string; target_type: string; details: Record<string, unknown> }[];
    expect(log).toMatchObject({ actor_user_id: SYSTEM_USER_ID, target_type: "datahub_template", details: { column: "Doanh thu dự kiến", role: "doanh_thu_du_kien", backfill: true } });
  });

  it("the backfill never gives the role to a member's private column of the same name; no caller can give a role to a private column", async () => {
    const deals = tables["Deals"]!;
    await db().execute(sql`UPDATE dh_columns SET role = NULL, name = 'Doanh thu dự kiến (cũ)' WHERE /*scope:system*/ table_id = ${deals}::uuid AND name = 'Doanh thu dự kiến' AND layer = 'basic'`);
    const mine = ((await a1("datahub.template.list")) as { name: string; my_table_id: string }[]).find((x) => x.name === "Deals")!.my_table_id;
    await a1("datahub.column.create", { table_id: mine, name: "Doanh thu dự kiến", type: "currency" });
    const [priv] = (await db().execute(sql`SELECT * FROM dh_columns WHERE /*scope:system*/ table_id = ${deals}::uuid AND name = 'Doanh thu dự kiến' AND layer = 'custom' AND deleted_at IS NULL`)).rows as Record<string, unknown>[];
    expect(priv).toBeTruthy();
    await db().execute(sql`DELETE FROM system_settings WHERE key = ${`deal.doanh_thu_du_kien_role:${deals}`}`);
    expect(await ensureExpectedRevenueRoleForAllTrees(db(), org.mgrA.id)).toBe(1);
    const holders = (await db().execute(sql`SELECT name, layer FROM dh_columns WHERE /*scope:system*/ table_id = ${deals}::uuid AND role = 'doanh_thu_du_kien' AND deleted_at IS NULL`)).rows;
    expect(holders).toEqual([]);
    // The guard is in the shared function, not only in the command.
    const ctx = systemCtx(db(), workerEmit(db()), org.mgrA.id);
    const tpl = (await loadTemplate(db(), tplId))!;
    await expect(setTemplateColumnRole(ctx, tpl, await masterAccess(ctx, tpl), columnFromDb(priv!), "doanh_thu_du_kien")).rejects.toMatchObject({ code: "validation_error" });
    // Back as it was for the tests below.
    await db().execute(sql`UPDATE dh_columns SET deleted_at = now() WHERE /*scope:system*/ id = ${priv!.id as string}::uuid`);
    await db().execute(sql`UPDATE dh_columns SET role = 'doanh_thu_du_kien', name = 'Doanh thu dự kiến' WHERE /*scope:system*/ table_id = ${deals}::uuid AND name = 'Doanh thu dự kiến (cũ)'`);
    resetDealNotifyCaches();
    await drainOutbox(t);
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

  it("tells the people on a deal closed in that month (closing date), not the people of another tree", async () => {
    // Tree B gets its own tables and a deal closed in the same month: closing tree A's month tells nobody of tree B.
    await ensureTreeTemplates(db(), workerEmit(db()), org.mgrB.id);
    await drainOutbox(t);
    const dealsB = ((await mgrB("datahub.template.list")) as { name: string; master_table_id: string }[]).find((x) => x.name === "Deals")!.master_table_id;
    await mgrB("datahub.row.create", {
      table_id: dealsB,
      data: { "Tên công ty": "Công ty B V12", "Loại deal": "POD bán mới", "Start date": "2026-04-01", "Nguồn lead": "ML", "Level BC": "Level 1", "Performance BC": "KPI", Status: "Lost", "Ngày đóng (sửa tay)": "2026-05-12", "Người tham gia": [person(org.userB1.id, { vai_tro: "Leading", ty_le_com: 0.1, ty_le_dt: 1 })] },
    });
    const lost = await newDeal([{ id: org.userA2.id, role: "Leading" }], { Status: "Lost", "Ngày đóng (sửa tay)": "2026-05-20" });
    const row = (await mgrA("datahub.row.get", { table_id: tables["Deals"]!, row_id: lost.id })) as { data: Record<string, unknown> };
    expect(Object.values(row.data)).toContain("2026-05-20");
    const was = { a2: (await got(org.userA2.id, NOTIFICATION_TYPES.dealPeriodChanged)).length, a1: (await got(org.userA1.id, NOTIFICATION_TYPES.dealPeriodChanged)).length };
    await mgrA("period.close", { month: "2026-05", close_anyway: true });
    await drainOutbox(t);
    const n = await got(org.userA2.id, NOTIFICATION_TYPES.dealPeriodChanged);
    expect(n).toHaveLength(was.a2 + 1);
    expect(n.at(-1)!.body).toContain("Manager đã chốt kỳ tháng 05/2026");
    expect(await got(org.userA1.id, NOTIFICATION_TYPES.dealPeriodChanged)).toHaveLength(was.a1);
    expect(await got(org.userB1.id, NOTIFICATION_TYPES.dealPeriodChanged)).toHaveLength(0);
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

  it("a row whose date is changed to a new date tells the tree", async () => {
    const of = async (userId: string, date: string) => (await got(userId, NOTIFICATION_TYPES.commissionPolicyVersion)).filter((n) => n.data.date === date);
    const r = await mgrA("datahub.row.create", { table_id: tables["Chính sách com"]!, data: { "Hiệu lực từ": "2027-03-01", "Nguồn lead": "SH", Level: "Level 1", Performance: "KPI", "Tỉ lệ": 0.3 } });
    await drainOutbox(t);
    expect(await of(org.userA1.id, "2027-03-01")).toHaveLength(1);
    // Another column: nothing new.
    const all = (await got(org.userA1.id, NOTIFICATION_TYPES.commissionPolicyVersion)).length;
    await upd(mgrA, tables["Chính sách com"]!, r.id as string, { "Tỉ lệ": 0.31 });
    await drainOutbox(t);
    expect(await got(org.userA1.id, NOTIFICATION_TYPES.commissionPolicyVersion)).toHaveLength(all);
    await upd(mgrA, tables["Chính sách com"]!, r.id as string, { "Hiệu lực từ": "2027-04-01" });
    await drainOutbox(t);
    const n = await of(org.userA1.id, "2027-04-01");
    expect(n).toHaveLength(1);
    expect(n[0]!.body).toContain("hiệu lực từ 01/04/2027");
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
    const def = (await got(org.mgrB.id, NOTIFICATION_TYPES.dealTemplateChanged)).at(-1)!.body;
    expect(def).toContain("bộ template mặc định");
    expect(def).toContain("chưa có sẽ được thêm vào cây đó");
  });

  it("a Leader's edit of another tree template table tells the Manager; a team template tells nobody", async () => {
    const count = async (userId: string) => (await got(userId, NOTIFICATION_TYPES.dealTemplateChanged)).length;
    const policyTpl = ((await mgrA("datahub.template.list")) as { id: string; name: string }[]).find((x) => x.name === "Chính sách com")!.id;
    await mgrA("datahub.template.update", { template_id: policyTpl, leader_can_add_columns: true });
    const was = await count(org.mgrA.id);
    await leaderA("datahub.template.column.create", { template_id: policyTpl, name: "Ghi chú team CS V12", type: "text", layer: "team", team_leader_id: org.leaderA.id });
    await drainOutbox(t);
    const n = await got(org.mgrA.id, NOTIFICATION_TYPES.dealTemplateChanged);
    expect(n).toHaveLength(was + 1);
    expect(n.at(-1)!.body).toContain('thêm cột "Ghi chú team CS V12" vào template "Chính sách com"');
    // A team template (the Leader's own): its edits are the team's business, the Manager is not told.
    const team = (await leaderA("datahub.template.create", { name: "Bảng team V12", kind: "shared", scope: "team" })) as { id: string };
    await leaderA("datahub.template.column.create", { template_id: team.id, name: "Cột team V12", type: "text" });
    await drainOutbox(t);
    expect(await count(org.mgrA.id)).toBe(was + 1);
  });
});
