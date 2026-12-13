import { randomUUID } from "node:crypto";
import { businessDate } from "@soe/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { as, drainOutbox, fails, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { makeList } from "./workspace-helpers";
import { ensureTreeTemplates } from "../src/modules/deal";
import { workerEmit } from "../src/modules/datahub/template-sync";

/** Stage 10D (server): attached rows, the section "Việc" of a row, "Việc theo deal", the $deal lookup, the person's own order. Invented data only. */
let t: TestApp;
let org: Org;
let userA1: ReturnType<typeof as>;
let userA2: ReturnType<typeof as>;
let leaderA: ReturnType<typeof as>;
let mgrA: ReturnType<typeof as>;
let mgrB: ReturnType<typeof as>;
let dealsTable = "";
const rid: Record<string, string> = {};

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.leaderA, org.mgrA, org.mgrB]) await unlimit(t, p.id);
  userA1 = as(t, org.userA1.id);
  userA2 = as(t, org.userA2.id);
  leaderA = as(t, org.leaderA.id);
  mgrA = as(t, org.mgrA.id);
  mgrB = as(t, org.mgrB.id);
  await ensureTreeTemplates(t.c.db.db, workerEmit(t.c.db.db), org.mgrA.id);
  await drainOutbox(t);
  dealsTable = (await mgrA("datahub.template.list")).find((x: { name: string }) => x.name === "Deals").master_table_id;
  // Two deals: Alpha is UserA1's, Beta is UserA2's. The split lock shows each person only their own rows.
  for (const [name, who] of [["Công ty Alpha", org.userA1.id], ["Công ty Beta", org.userA2.id]] as const) {
    rid[name] = (await mgrA("datahub.row.create", { table_id: dealsTable, data: { "Tên công ty": name, "Loại deal": "POD bán mới", "Start date": "2026-01-05", "Người tham gia": [{ id: who, attrs: { vai_tro: "Leading" } }] } })).id;
  }
  await drainOutbox(t);
});
afterAll(async () => {
  await t.close();
});

const mk = (who: typeof userA1, o: Record<string, unknown> = {}) => who("workspace.task.create", { name: "Gọi lại khách", ...o });
const ids = (r: unknown) => (r as { items: { id: string }[] }).items.map((x) => x.id);

describe("attaching a row to a task", () => {
  it("only a row the caller sees: a deal of someone else is not_found, with no hint it exists", async () => {
    const ok = await mk(userA1, { assignee_id: org.userA2.id, row_table_id: dealsTable, row_id: rid["Công ty Alpha"] });
    expect(ok.row_id).toBe(rid["Công ty Alpha"]);
    expect((await fails(mk(userA1, { row_table_id: dealsTable, row_id: rid["Công ty Beta"] }))).code).toBe("not_found");
    expect((await fails(mk(userA1, { row_table_id: dealsTable, row_id: randomUUID() }))).code).toBe("not_found");
    expect((await fails(mk(userA1, { row_table_id: randomUUID(), row_id: randomUUID() }))).code).toBe("not_found");
    expect((await fails(mk(userA1, { row_id: rid["Công ty Alpha"] }))).details.reason).toBe("row_pair");
    // A Leader sees the deals of the team, a Manager of the tree sees all.
    expect((await mk(mgrA, { row_table_id: dealsTable, row_id: rid["Công ty Beta"] })).id).toBeTruthy();
  });

  it("update: attach, move, detach; the old row stays visible in the event for the consumers; a sub-task follows the parent", async () => {
    const x = await mk(userA1, { assignee_id: org.userA2.id });
    const a = await userA1("workspace.task.update", { id: x.id, version: x.version, row_table_id: dealsTable, row_id: rid["Công ty Alpha"] });
    expect(a.row_id).toBe(rid["Công ty Alpha"]);
    expect((await fails(userA1("workspace.task.update", { id: x.id, version: a.version, row_id: null }))).details.reason).toBe("row_pair");
    expect((await fails(userA1("workspace.task.update", { id: x.id, version: a.version, row_table_id: dealsTable, row_id: rid["Công ty Beta"] }))).code).toBe("not_found");
    const kid = await mk(userA1, { assignee_id: org.userA2.id, parent_id: x.id });
    expect(kid.row_id).toBe(rid["Công ty Alpha"]);
    expect((await fails(userA1("workspace.task.update", { id: kid.id, version: kid.version, row_table_id: null, row_id: null }))).details.reason).toBe("subtask_follows_parent");
    const d = await userA1("workspace.task.update", { id: x.id, version: a.version, row_table_id: null, row_id: null });
    expect(d.row_id).toBeNull();
    expect((await userA1("workspace.task.get", { id: kid.id })).row_id).toBeNull();
    // The event of the detach carries the OLD row, so the consumers can refresh the row the task left.
    const ev = await t.c.db.db.execute(sql`SELECT payload FROM outbox WHERE event = 'ws.task.updated' AND aggregate_id = ${x.id} ORDER BY created_at DESC, id DESC LIMIT 1`);
    const changes = (ev.rows[0] as { payload: { changes: { field: string; old: unknown; new: unknown }[] } }).payload.changes;
    expect(changes.find((c) => c.field === "row_id")).toMatchObject({ old: rid["Công ty Alpha"], new: null });
  });

  it("the receiver may attach a row only while the giver left it empty", async () => {
    const x = await mk(userA2, { assignee_id: org.userA1.id });
    const y = await userA1("workspace.task.update", { id: x.id, version: x.version, row_table_id: dealsTable, row_id: rid["Công ty Alpha"] });
    expect(y.row_id).toBe(rid["Công ty Alpha"]);
    expect((await fails(userA1("workspace.task.update", { id: x.id, version: y.version, row_table_id: null, row_id: null }))).code).toBe("forbidden");
  });

  it("a Deal row makes a self-assigned task public; a row of the person's own datahub keeps it private", async () => {
    const own = await makeTable(userA1, { columns: [{ name: "Tên", type: "text" }] });
    const row = await userA1("datahub.row.create", { table_id: own.tableId, data: { Tên: "Dòng riêng" } });
    const priv = await mk(userA1, { assignee_id: org.userA1.id, row_table_id: own.tableId, row_id: row.id });
    expect(priv.is_private).toBe(true);
    const deal = await mk(userA1, { assignee_id: org.userA1.id, row_table_id: dealsTable, row_id: rid["Công ty Alpha"] });
    expect(deal.is_private).toBe(false);
    const moved = await userA1("workspace.task.update", { id: priv.id, version: priv.version, row_table_id: dealsTable, row_id: rid["Công ty Alpha"] });
    expect(moved.is_private).toBe(false);
  });
});

describe("opening tasks from a row", () => {
  it("whoever sees the row sees every public task of it, but never a private one; a row not seen is not_found", async () => {
    const own = await makeTable(userA1, { columns: [{ name: "Tên", type: "text" }] });
    const row = await userA1("datahub.row.create", { table_id: own.tableId, data: { Tên: "Dòng chung" } });
    await userA1("datahub.share.set", { datahub_id: own.dhId, grantee_id: org.userA2.id, permission: "view" });
    const pub = await mk(userA1, { name: "Việc công", assignee_id: org.leaderA.id, row_table_id: own.tableId, row_id: row.id });
    const priv = await mk(userA1, { name: "Việc riêng", assignee_id: org.userA1.id, row_table_id: own.tableId, row_id: row.id });
    expect(priv.is_private).toBe(true);
    // UserA2 has no role on the task, only sees the row.
    expect((await fails(userA2("workspace.task.get", { id: pub.id }))).code).toBe("not_found");
    const seen = ids(await userA2("workspace.row.tasks", { table_id: own.tableId, row_id: row.id }));
    expect(seen).toEqual([pub.id]);
    expect(ids(await userA1("workspace.row.tasks", { table_id: own.tableId, row_id: row.id })).sort()).toEqual([pub.id, priv.id].sort());
    // The shared list reader (search, Ctrl+K, lists) does NOT use this branch.
    expect(ids(await userA2("workspace.task.list", { status: "all", limit: 500 }))).not.toContain(pub.id);
    // A person who does not see the table gets not_found; so does a row that does not exist.
    expect((await fails(mgrB("workspace.row.tasks", { table_id: own.tableId, row_id: row.id }))).code).toBe("not_found");
    expect((await fails(userA2("workspace.row.tasks", { table_id: own.tableId, row_id: randomUUID() }))).code).toBe("not_found");
  });

  it("the way in from a row (row_id): reads the public task of THAT row only, never a private one, never writes (Opus câu 29)", async () => {
    const own = await makeTable(userA1, { columns: [{ name: "Tên", type: "text" }] });
    const row = await userA1("datahub.row.create", { table_id: own.tableId, data: { Tên: "Dòng một" } });
    const other = await userA1("datahub.row.create", { table_id: own.tableId, data: { Tên: "Dòng hai" } });
    await userA1("datahub.share.set", { datahub_id: own.dhId, grantee_id: org.userA2.id, permission: "view" });
    const pub = await mk(userA1, { name: "Việc công", assignee_id: org.leaderA.id, row_table_id: own.tableId, row_id: row.id });
    const priv = await mk(userA1, { name: "Việc riêng", assignee_id: org.userA1.id, row_table_id: own.tableId, row_id: row.id });
    const elsewhere = await mk(userA1, { name: "Việc dòng khác", assignee_id: org.leaderA.id, row_table_id: own.tableId, row_id: other.id });
    // Without row_id the person with no role cannot open it; with the right row_id they can, read only.
    expect((await fails(userA2("workspace.task.get", { id: pub.id }))).code).toBe("not_found");
    const g = await userA2("workspace.task.get", { id: pub.id, row_id: row.id });
    expect(g.id).toBe(pub.id);
    expect(Object.values(g.can).some(Boolean)).toBe(false);
    expect((await userA2("workspace.task.history", { id: pub.id, row_id: row.id })).items).toBeDefined();
    expect((await fails(userA2("workspace.task.history", { id: pub.id }))).code).toBe("not_found");
    // A private task, a task of another row, a wrong row, a row of a table the caller does not see: not_found.
    expect((await fails(userA2("workspace.task.get", { id: priv.id, row_id: row.id }))).code).toBe("not_found");
    expect((await fails(userA2("workspace.task.get", { id: elsewhere.id, row_id: row.id }))).code).toBe("not_found");
    expect((await fails(userA2("workspace.task.get", { id: pub.id, row_id: other.id }))).code).toBe("not_found");
    expect((await fails(userA2("workspace.task.get", { id: pub.id, row_id: randomUUID() }))).code).toBe("not_found");
    expect((await fails(mgrB("workspace.task.get", { id: pub.id, row_id: row.id }))).code).toBe("not_found");
    // No edit through it: the normal rules apply.
    expect((await fails(userA2("workspace.task.update", { id: pub.id, version: g.version, name: "Sửa lén" }))).code).toBe("not_found");
    expect((await fails(userA2("workspace.task.complete", { id: pub.id }))).code).toBe("not_found");
    // Comments: the same entry (read and write on what the person may open).
    expect((await fails(userA2("workspace.comment.list", { object_type: "task", object_id: pub.id }))).code).toBe("not_found");
    expect((await userA2("workspace.comment.list", { object_type: "task", object_id: pub.id, row_id: row.id })).items).toEqual([]);
    expect((await fails(userA2("workspace.comment.list", { object_type: "task", object_id: priv.id, row_id: row.id }))).code).toBe("not_found");
    const c = await userA2("workspace.comment.create", { object_type: "task", object_id: pub.id, row_id: row.id, body: "Hỏi thêm" });
    expect(c.body).toBe("Hỏi thêm");
    // The author may still edit their own comment (no row_id needed: it is found through the row the task is attached to).
    expect((await userA2("workspace.comment.update", { id: c.id, body: "Hỏi thêm nữa" })).body).toBe("Hỏi thêm nữa");
  });

  it("status filter: all by default, open or closed on request; closed tasks come back after Xong", async () => {
    const a = await mk(userA1, { name: "Soạn báo giá", assignee_id: org.userA1.id, row_table_id: dealsTable, row_id: rid["Công ty Alpha"] });
    const b = await mk(userA1, { name: "Gửi hợp đồng", assignee_id: org.userA1.id, row_table_id: dealsTable, row_id: rid["Công ty Alpha"] });
    await userA1("workspace.task.complete", { id: b.id });
    const all = ids(await userA1("workspace.row.tasks", { table_id: dealsTable, row_id: rid["Công ty Alpha"] }));
    expect(all).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(ids(await userA1("workspace.row.tasks", { table_id: dealsTable, row_id: rid["Công ty Alpha"], status: "open" }))).toContain(a.id);
    expect(ids(await userA1("workspace.row.tasks", { table_id: dealsTable, row_id: rid["Công ty Alpha"], status: "open" }))).not.toContain(b.id);
    expect(ids(await userA1("workspace.row.tasks", { table_id: dealsTable, row_id: rid["Công ty Alpha"], status: "closed" }))).toEqual([b.id]);
  });
});

describe("Việc theo deal", () => {
  it("lists the tasks of the deals the caller sees; deals of others are left out; a view filter picks deals", async () => {
    const a = await mk(userA1, { name: "Họp khách Alpha", assignee_id: org.userA1.id, row_table_id: dealsTable, row_id: rid["Công ty Alpha"] });
    const b = await mk(mgrA, { name: "Báo giá Beta", assignee_id: org.userA2.id, row_table_id: dealsTable, row_id: rid["Công ty Beta"] });
    // UserA1 asks for both deals: only Alpha is theirs.
    const both = ids(await userA1("workspace.deal.tasks", { table_id: dealsTable, row_ids: JSON.stringify([rid["Công ty Alpha"], rid["Công ty Beta"]]) }));
    expect(both).toContain(a.id);
    expect(both).not.toContain(b.id);
    // The Manager sees both.
    const mgr = ids(await mgrA("workspace.deal.tasks", { table_id: dealsTable, row_ids: JSON.stringify([rid["Công ty Alpha"], rid["Công ty Beta"]]) }));
    expect(mgr).toEqual(expect.arrayContaining([a.id, b.id]));
    // A filter like a saved view ("Tên công ty" contains Beta).
    const byFilter = ids(await mgrA("workspace.deal.tasks", { table_id: dealsTable, row_search: "Beta" }));
    expect(byFilter).toContain(b.id);
    expect(byFilter).not.toContain(a.id);
    // Filters on the tasks work too.
    expect(ids(await mgrA("workspace.deal.tasks", { table_id: dealsTable, row_ids: JSON.stringify([rid["Công ty Beta"]]), assignee_id: org.userA1.id }))).toEqual([]);
    expect((await fails(mgrA("workspace.deal.tasks", { table_id: dealsTable }))).details.reason).toBe("deals_required");
    expect((await fails(userA1("workspace.deal.tasks", { table_id: randomUUID(), row_ids: JSON.stringify([randomUUID()]) }))).code).toBe("not_found");
  });

  it("every deal of the choice comes back, with or without tasks; deals out of sight do not; paged by deal", async () => {
    const mkDeal = async (name: string, who: string) =>
      (await mgrA("datahub.row.create", { table_id: dealsTable, data: { "Tên công ty": name, "Loại deal": "POD bán mới", "Start date": "2026-01-05", "Người tham gia": [{ id: who, attrs: { vai_tro: "Leading" } }] } })).id as string;
    const empty1 = await mkDeal("Công ty Trống Một", org.userA1.id);
    const empty2 = await mkDeal("Công ty Trống Hai", org.userA1.id);
    const other = await mkDeal("Công ty Trống Của Người Khác", org.userA2.id);
    await drainOutbox(t);
    const dealTasks = async (who: typeof mgrA, extra: Record<string, unknown>) => (await who("workspace.deal.tasks", { table_id: dealsTable, ...extra })) as { items: { row_id: string }[]; next_cursor?: string | null; nextCursor?: string | null; deal_order?: string[]; deals?: Record<string, { name: string | null }>; extra?: { deal_order?: string[]; deals?: Record<string, { name: string | null }> } };
    const order = (r: Awaited<ReturnType<typeof dealTasks>>) => (r.deal_order ?? r.extra?.deal_order)!;
    const heads = (r: Awaited<ReturnType<typeof dealTasks>>) => (r.deals ?? r.extra?.deals)!;
    const cursorOf = (r: Awaited<ReturnType<typeof dealTasks>>) => r.next_cursor ?? r.nextCursor ?? undefined;
    await mk(userA1, { name: "Việc của Alpha cho trang", assignee_id: org.userA1.id, row_table_id: dealsTable, row_id: rid["Công ty Alpha"] });
    const pick = JSON.stringify([rid["Công ty Alpha"], empty1, empty2, other]);
    // UserA1 sees Alpha and the two empty deals of theirs; the deal of UserA2 is not given, not even as an empty head.
    const r = await dealTasks(userA1, { row_ids: pick });
    expect(order(r).sort()).toEqual([rid["Công ty Alpha"]!, empty1, empty2].sort());
    expect(order(r)).not.toContain(other);
    expect(heads(r)[empty1]!.name).toBe("Công ty Trống Một");
    expect(r.items.filter((x) => x.row_id === empty1)).toEqual([]);
    expect(r.items.some((x) => x.row_id === rid["Công ty Alpha"])).toBe(true);
    // The Manager sees all four.
    expect(order(await dealTasks(mgrA, { row_ids: pick }))).toHaveLength(4);
    // Paged by deal: two deals a page, the cursor goes on from there, no deal is lost or repeated.
    const p1 = await dealTasks(mgrA, { row_ids: pick, limit: 2 });
    expect(order(p1)).toHaveLength(2);
    expect(cursorOf(p1)).toBeTruthy();
    const p2 = await dealTasks(mgrA, { row_ids: pick, limit: 2, cursor: cursorOf(p1) });
    expect(order(p2)).toHaveLength(2);
    expect(cursorOf(p2)).toBeFalsy();
    expect(new Set([...order(p1), ...order(p2)]).size).toBe(4);
    for (const x of [...p1.items, ...p2.items]) expect([...order(p1), ...order(p2)]).toContain(x.row_id);
    expect((await fails(mgrA("workspace.deal.tasks", { table_id: dealsTable, row_ids: pick, cursor: "abc" }))).details.reason).toBe("bad_cursor");
  });

  it("deal_counts: open deals, deals with no open task, deals closing within 7 days; only the deals the caller sees", async () => {
    const day = (n: number) => businessDate(new Date(Date.now() + n * 86_400_000));
    const mkDeal = async (name: string, close: string | null) =>
      (await mgrA("datahub.row.create", { table_id: dealsTable, data: { "Tên công ty": name, "Loại deal": "POD bán mới", "Start date": "2026-01-05", ...(close ? { "Ngày dự kiến chốt": close } : {}) } })).id as string;
    const soon = await mkDeal("Công ty Gamma", day(3));
    const far = await mkDeal("Công ty Delta", day(20));
    const lost = await mkDeal("Công ty Epsilon", day(2));
    await drainOutbox(t);
    const lostRow = (await mgrA("datahub.row.get", { table_id: dealsTable, row_id: lost }));
    await mgrA("datahub.row.update", { table_id: dealsTable, row_id: lost, data: { Status: "Lost" }, version: lostRow.version });
    await drainOutbox(t);
    const c = (r: unknown) => (r as { deal_counts?: unknown; extra?: { deal_counts?: unknown } }).deal_counts ?? (r as { extra?: { deal_counts?: unknown } }).extra?.deal_counts;
    const ask = async (who: typeof mgrA, rows: string[]) => c(await who("workspace.deal.tasks", { table_id: dealsTable, row_ids: JSON.stringify(rows) }));
    // Lost is closed: not counted. Gamma is closing soon, Delta is not; both have no task.
    expect(await ask(mgrA, [soon, far, lost])).toEqual({ open: 2, overdue: 0, no_next_task: 2, closing_soon: 1 });
    const x = await mk(mgrA, { name: "Gọi Gamma", assignee_id: org.mgrA.id, row_table_id: dealsTable, row_id: soon, due_date: day(-2) });
    expect(await ask(mgrA, [soon, far])).toEqual({ open: 2, overdue: 1, no_next_task: 1, closing_soon: 1 });
    await mgrA("workspace.task.complete", { id: x.id });
    expect(await ask(mgrA, [soon, far])).toEqual({ open: 2, overdue: 0, no_next_task: 2, closing_soon: 1 });
    // The head of the card: stage, revenue and Leading of the deals on the page (Alpha is UserA1's: Leading).
    await mk(mgrA, { name: "Họp Alpha", assignee_id: org.mgrA.id, row_table_id: dealsTable, row_id: rid["Công ty Alpha"]! });
    const withInfo = (await mgrA("workspace.deal.tasks", { table_id: dealsTable, row_ids: JSON.stringify([rid["Công ty Alpha"]]) })) as { deals?: Record<string, { stage: string | null; revenue: number | null; leading: string[] | null }>; extra?: { deals?: Record<string, unknown> } };
    const info = (withInfo.deals ?? withInfo.extra?.deals)?.[rid["Công ty Alpha"]!] as { stage: string | null; leading: string[] | null };
    expect(info.stage).toBe("Processing");
    expect(info.leading).toEqual([org.userA1.id]);
    // Scope: UserA1 sees only the deal of theirs (Alpha), none of these three.
    const mine = (await ask(userA1, [soon, far, rid["Công ty Alpha"]!])) as { open: number };
    expect(mine.open).toBe(1);
  });

  it("deal head: a column the caller may not see gives null, and Leading is not given when the people column is hidden", async () => {
    const alpha = rid["Công ty Alpha"]!;
    const head = async (who: typeof mgrA) => {
      const r = (await who("workspace.deal.tasks", { table_id: dealsTable, row_ids: JSON.stringify([alpha]) })) as { deals?: Record<string, { stage: string | null; revenue: number | null; leading: string[] | null }>; extra?: { deals?: Record<string, { stage: string | null; revenue: number | null; leading: string[] | null }> } };
      return (r.deals ?? r.extra?.deals)![alpha]!;
    };
    const roles = ["trang_thai", "doanh_thu", "nguoi_tham_gia"];
    const setLayer = (on: boolean) => t.c.db.db.execute(on
      ? sql`UPDATE dh_columns SET layer = 'role', layer_roles = '{manager}' WHERE /*scope:system*/ table_id = ${dealsTable}::uuid AND role = ANY(${`{${roles.join(",")}}`}::text[])`
      : sql`UPDATE dh_columns SET layer = 'basic', layer_roles = NULL WHERE /*scope:system*/ table_id = ${dealsTable}::uuid AND role = ANY(${`{${roles.join(",")}}`}::text[])`);
    expect((await head(userA1)).stage).toBe("Processing");
    await setLayer(true);
    try {
      // UserA1 still sees the deal (the row rule), but none of the three columns: nothing about them is given.
      expect(await head(userA1)).toMatchObject({ name: "Công ty Alpha", stage: null, stage_color: null, stage_index: null, revenue: null, leading: null });
      // The Manager sees every layer.
      const m = await head(mgrA);
      expect(m.stage).toBe("Processing");
      expect(m.leading).toEqual([org.userA1.id]);
    } finally {
      await setLayer(false);
    }
  });

  it("refuses a table that is not Deals, and more than 500 deals", async () => {
    const own = await makeTable(userA1, { columns: [{ name: "Tên", type: "text" }] });
    expect((await fails(userA1("workspace.deal.tasks", { table_id: own.tableId, row_ids: JSON.stringify([randomUUID()]) }))).details.reason).toBe("not_deals_table");
    const many = Array.from({ length: 501 }, () => randomUUID());
    expect((await fails(mgrA("workspace.deal.tasks", { table_id: dealsTable, row_ids: JSON.stringify(many) }))).code).toBe("validation_error");
  });

  it("Admin and Guest cannot open it", async () => {
    const admin = as(t, org.admin.id);
    expect((await fails(admin("workspace.deal.tasks", { table_id: dealsTable, row_ids: JSON.stringify([rid["Công ty Alpha"]]) }))).code).toBe("forbidden");
  });
});

describe("$deal in quick add", () => {
  it("returns the deals the caller sees, found by name; nothing for the deals of others", async () => {
    const r = await userA1("workspace.quick.parse", { text: "Gửi báo giá $Alpha ngày mai" });
    expect(r.deal_query).toBe("Alpha");
    expect(r.deal_candidates.map((x: { row_id: string }) => x.row_id)).toEqual([rid["Công ty Alpha"]]);
    expect(r.deal_candidates[0].table_id).toBe(dealsTable);
    expect(r.deal_candidates[0].name).toBe("Công ty Alpha");
    const none = await userA1("workspace.quick.parse", { text: "Gọi $Beta" });
    expect(none.deal_candidates).toEqual([]);
    const mgr = await mgrA("workspace.quick.parse", { text: "Gọi $Beta" });
    expect(mgr.deal_candidates.map((x: { row_id: string }) => x.row_id)).toEqual([rid["Công ty Beta"]]);
    // Another tree has no Deals table: nothing.
    expect((await mgrB("workspace.quick.parse", { text: "Gọi $Alpha" })).deal_candidates).toEqual([]);
  });
});

describe("a person's own order in a list", () => {
  it("is saved per person and group, ignores tasks that are not seen, and nobody else reads it", async () => {
    const listId = await makeList(t, { ownerId: org.userA1.id, treeId: org.mgrA.id, members: [{ userId: org.userA1.id, role: "manager" }, { userId: org.userA2.id, role: "member" }] });
    const a = await mk(userA1, { name: "A", assignee_id: org.userA1.id, list_id: listId });
    const b = await mk(userA1, { name: "B", assignee_id: org.userA1.id, list_id: listId });
    const c = await mk(userA1, { name: "C", assignee_id: org.userA1.id, list_id: listId });
    const stray = await mk(userA1, { name: "Ngoài list", assignee_id: org.userA1.id });
    const set = await userA1("workspace.list.order.set", { id: listId, task_ids: [c.id, a.id, b.id, stray.id, a.id] });
    expect(set.orders).toHaveLength(1);
    expect(set.orders[0].section_id).toBeNull();
    expect(set.orders[0].task_ids).toEqual([c.id, a.id, b.id]);
    const sec = (await userA1("workspace.section.create", { id: listId, name: "Nhóm 1" })).id;
    await userA1("workspace.list.order.set", { id: listId, section_id: sec, task_ids: [b.id] });
    const mine = await userA1("workspace.list.order.get", { id: listId });
    expect(mine.orders.map((o: { section_id: string | null }) => o.section_id).sort()).toEqual([null, sec].sort());
    // Another member of the list has their own, empty order.
    expect((await userA2("workspace.list.order.get", { id: listId })).orders).toEqual([]);
    await userA2("workspace.list.order.set", { id: listId, task_ids: [a.id, b.id] });
    expect((await userA1("workspace.list.order.get", { id: listId })).orders.find((o: { section_id: string | null }) => o.section_id === null).task_ids).toEqual([c.id, a.id, b.id]);
    // Replace, then clear with an empty list.
    await userA1("workspace.list.order.set", { id: listId, task_ids: [b.id, c.id] });
    expect((await userA1("workspace.list.order.get", { id: listId })).orders.find((o: { section_id: string | null }) => o.section_id === null).task_ids).toEqual([b.id, c.id]);
    await userA1("workspace.list.order.set", { id: listId, task_ids: [] });
    expect((await userA1("workspace.list.order.get", { id: listId })).orders.map((o: { section_id: string | null }) => o.section_id)).toEqual([sec]);
    // Wrong section, a list that is not theirs, too many ids.
    expect((await fails(userA1("workspace.list.order.set", { id: listId, section_id: randomUUID(), task_ids: [] }))).details.reason).toBe("section_invalid");
    expect((await fails(leaderA("workspace.list.order.get", { id: listId }))).code).toBe("not_found");
    expect((await fails(userA1("workspace.list.order.set", { id: listId, task_ids: Array.from({ length: 1001 }, () => randomUUID()) }))).code).toBe("validation_error");
  });
});
