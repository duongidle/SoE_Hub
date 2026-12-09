import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { as, drainOutbox, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { NOTIFICATION_TYPES } from "../src/modules/notification";
import { ensureNextTaskForAllTrees, ensureTreeTemplates, NEXT_TASK_VIEW, runMorningDigest } from "../src/modules/deal";
import { refreshNextTask } from "../src/modules/workspace/next-task";
import { workerEmit } from "../src/modules/datahub/template-sync";

/** Stage 10D (server): the columns "Việc tiếp theo" and "Hạn việc tiếp theo" of the Deals table, their backfill and the view. Invented data only. */
let t: TestApp;
let org: Org;
let userA1: ReturnType<typeof as>;
let mgrA: ReturnType<typeof as>;
let dealsTable = "";
let deal = "";
let nextKey = "";
let dueKey = "";

const db = () => t.c.db.db;
const mk = (o: Record<string, unknown> = {}) => userA1("workspace.task.create", { name: "Gọi lại khách", assignee_id: org.userA1.id, row_table_id: dealsTable, row_id: deal, ...o });
const upd = async (id: string, o: Record<string, unknown>) => userA1("workspace.task.update", { id, version: (await userA1("workspace.task.get", { id })).version, ...o });
const read = async (id = deal) => {
  await drainOutbox(t);
  const r = await db().execute(sql`SELECT /*scope:system*/ data, version FROM dh_rows WHERE id = ${id}::uuid`);
  const x = r.rows[0] as { data: Record<string, unknown>; version: number };
  return { next: (x.data[nextKey] as string | undefined) ?? null, due: (x.data[dueKey] as string | undefined) ?? null, version: x.version };
};
const cols = async (table = dealsTable) =>
  (await db().execute(sql`SELECT /*scope:system*/ key, role FROM dh_columns WHERE table_id = ${table}::uuid AND deleted_at IS NULL`)).rows as { key: string; role: string | null }[];

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.mgrA]) await unlimit(t, p.id);
  userA1 = as(t, org.userA1.id);
  mgrA = as(t, org.mgrA.id);
  await ensureTreeTemplates(db(), workerEmit(db()), org.mgrA.id);
  await drainOutbox(t);
  dealsTable = (await mgrA("datahub.template.list")).find((x: { name: string }) => x.name === "Deals").master_table_id;
  const c = await cols();
  nextKey = c.find((x) => x.role === "viec_tiep_theo")!.key;
  dueKey = c.find((x) => x.role === "han_viec_tiep_theo")!.key;
  deal = (await mgrA("datahub.row.create", { table_id: dealsTable, data: { "Tên công ty": "Công ty Gamma", "Loại deal": "POD bán mới", "Start date": "2026-01-05", "Người tham gia": [{ id: org.userA1.id, attrs: { vai_tro: "Leading" } }] } })).id;
  await drainOutbox(t);
});
afterAll(async () => {
  await t.close();
});

describe("the columns of the Deals template", () => {
  it("are in the template with their roles, and the cell cannot be typed into", async () => {
    expect(nextKey).toBeTruthy();
    expect(dueKey).toBeTruthy();
    await expect(mgrA("datahub.row.update", { table_id: dealsTable, row_id: deal, data: { "Việc tiếp theo": "tự gõ" } })).rejects.toBeTruthy();
  });
});

describe("the next task of a deal", () => {
  it("is empty without tasks, and follows create, due change, done, cancel and several tasks", async () => {
    expect(await read()).toMatchObject({ next: null, due: null });
    const a = await mk({ name: "Gửi báo giá", due_date: "2026-03-20" });
    expect(await read()).toMatchObject({ next: "Gửi báo giá", due: "2026-03-20" });
    const b = await mk({ name: "Gọi khách", due_date: "2026-03-10" });
    expect(await read()).toMatchObject({ next: "Gọi khách", due: "2026-03-10" });
    // a task without a deadline counts, after the ones with a deadline
    const c = await mk({ name: "Không hạn" });
    expect(await read()).toMatchObject({ next: "Gọi khách", due: "2026-03-10" });
    // due change reorders
    await upd(b.id, { due_date: "2026-04-01" });
    expect(await read()).toMatchObject({ next: "Gửi báo giá", due: "2026-03-20" });
    // same deadline: higher priority first
    await upd(b.id, { due_date: "2026-03-20", priority: "high" });
    expect(await read()).toMatchObject({ next: "Gọi khách", due: "2026-03-20" });
    // done
    await userA1("workspace.task.complete", { id: b.id });
    expect(await read()).toMatchObject({ next: "Gửi báo giá", due: "2026-03-20" });
    // cancel
    await userA1("workspace.task.cancel", { id: a.id, reason: "Khách dừng" });
    expect(await read()).toMatchObject({ next: "Không hạn", due: null });
    // detach the last one
    await upd(c.id, { row_table_id: null, row_id: null });
    expect(await read()).toMatchObject({ next: null, due: null });
  });

  it("a sub-task does not count; moving a task to another row refreshes both", async () => {
    const x = await mk({ name: "Việc chính", due_date: "2026-05-01" });
    const sub = await userA1("workspace.task.create", { name: "Bước nhỏ", parent_id: x.id, due_date: "2026-04-01" });
    expect(sub.id).toBeTruthy();
    expect(await read()).toMatchObject({ next: "Việc chính", due: "2026-05-01" });
    const other = (await mgrA("datahub.row.create", { table_id: dealsTable, data: { "Tên công ty": "Công ty Delta", "Loại deal": "POD bán mới", "Start date": "2026-01-06", "Người tham gia": [{ id: org.userA1.id, attrs: { vai_tro: "Leading" } }] } })).id;
    await upd(x.id, { row_table_id: dealsTable, row_id: other });
    expect(await read()).toMatchObject({ next: null });
    expect(await read(other)).toMatchObject({ next: "Việc chính" });
  });

  it("writes only what changed: a second refresh bumps no version and leaves one history entry per change", async () => {
    const before = await read();
    expect(await refreshNextTask(db(), dealsTable, [deal])).toBe(0);
    expect(await refreshNextTask(db(), dealsTable, null)).toBe(0);
    expect((await read()).version).toBe(before.version);
    const h = await db().execute(sql`SELECT /*scope:system*/ count(*)::int AS n, count(DISTINCT version)::int AS v FROM row_history WHERE table_id = ${dealsTable}::text AND row_id = ${deal}::uuid`);
    const { n, v } = h.rows[0] as { n: number; v: number };
    expect(n).toBe(v);
  });
});

describe("the backfill and the view of a tree that exists", () => {
  it("fills a column created later from the tasks already attached, and runs twice without duplicates", async () => {
    // an old tree: the two columns do not exist
    const ids = (await cols()).filter((x) => x.role === "viec_tiep_theo" || x.role === "han_viec_tiep_theo").map((x) => x.key);
    await db().execute(sql`UPDATE /*scope:system*/ dh_columns SET deleted_at = now() WHERE table_id = ${dealsTable}::uuid AND key = ANY(${`{${ids.join(",")}}`}::text[])`);
    await db().execute(sql`UPDATE /*scope:system*/ dh_rows SET data = data - ${nextKey}::text - ${dueKey}::text WHERE table_id = ${dealsTable}::uuid`);
    await db().execute(sql`DELETE /*scope:system*/ FROM dh_views WHERE table_id = ${dealsTable}::uuid AND name = ${NEXT_TASK_VIEW}`);
    const own = await mk({ name: "Việc cũ", due_date: "2026-06-01" });
    await drainOutbox(t);
    expect(own.id).toBeTruthy();
    expect(await ensureNextTaskForAllTrees(db(), org.mgrA.id)).toBeGreaterThan(0);
    await drainOutbox(t);
    const c = await cols();
    expect(c.filter((x) => x.role === "viec_tiep_theo")).toHaveLength(1);
    expect(c.filter((x) => x.role === "han_viec_tiep_theo")).toHaveLength(1);
    nextKey = c.find((x) => x.role === "viec_tiep_theo")!.key;
    dueKey = c.find((x) => x.role === "han_viec_tiep_theo")!.key;
    expect(await read()).toMatchObject({ next: "Việc cũ", due: "2026-06-01" });
    // second run: nothing new
    expect(await ensureNextTaskForAllTrees(db(), org.mgrA.id)).toBe(0);
    await drainOutbox(t);
    const c2 = await cols();
    expect(c2.filter((x) => x.role === "viec_tiep_theo")).toHaveLength(1);
    expect(c2.filter((x) => x.role === "han_viec_tiep_theo")).toHaveLength(1);
    const v = await db().execute(sql`SELECT /*scope:system*/ count(*)::int AS n FROM dh_views WHERE table_id = ${dealsTable}::uuid AND name = ${NEXT_TASK_VIEW} AND deleted_at IS NULL`);
    expect((v.rows[0] as { n: number }).n).toBe(1);
  });

  it("runs once per Deals table: a column the Admin removed after the catch-up is not added again", async () => {
    const gone = (await db().execute(sql`UPDATE dh_columns SET deleted_at = now() WHERE /*scope:system*/ table_id = ${dealsTable}::uuid AND role = 'han_viec_tiep_theo' AND deleted_at IS NULL RETURNING id`)).rows.map((x) => (x as { id: string }).id);
    expect(await ensureNextTaskForAllTrees(db(), org.mgrA.id)).toBe(0);
    await drainOutbox(t);
    expect((await cols()).filter((x) => x.role === "han_viec_tiep_theo")).toHaveLength(0);
    // put it back for the tests after this one
    await db().execute(sql`UPDATE dh_columns SET deleted_at = NULL WHERE /*scope:system*/ id = ANY(${`{${gone.join(",")}}`}::uuid[])`);
  });

  it("the view shows open deals with no next task", async () => {
    const views = await mgrA("datahub.view.list", { table_id: dealsTable });
    const view = views.views.find((x: { name: string }) => x.name === NEXT_TASK_VIEW);
    expect(view).toBeTruthy();
    const empty = (await mgrA("datahub.row.create", { table_id: dealsTable, data: { "Tên công ty": "Công ty Trống", "Loại deal": "POD bán mới", "Start date": "2026-01-07", "Người tham gia": [{ id: org.userA1.id, attrs: { vai_tro: "Leading" } }] } })).id;
    await drainOutbox(t);
    const res = await mgrA("datahub.row.list", { table_id: dealsTable, filter: view.config.filter, limit: 100 });
    const got = (res.items as { id: string }[]).map((x) => x.id);
    expect(got).toContain(empty);
    expect(got).not.toContain(deal);
  });
});

describe("a write of the column while a person edits another cell", () => {
  it("does not conflict: the person sends base and the server merges by cell", async () => {
    const x = (await mgrA("datahub.row.create", { table_id: dealsTable, data: { "Tên công ty": "Công ty Zeta", "Loại deal": "POD bán mới", "Start date": "2026-01-10", "Người tham gia": [{ id: org.userA1.id, attrs: { vai_tro: "Leading" } }] } })).id;
    await drainOutbox(t);
    // the person reads the row (its version and note), then Workhub writes the column, then the person edits the note with their old base
    const was = await db().execute(sql`SELECT version FROM dh_rows WHERE /*scope:system*/ id = ${x}::uuid`);
    await mk({ name: "Việc giữa chừng", row_id: x, due_date: "2027-03-01" });
    expect((await read(x)).version).toBeGreaterThan((was.rows[0] as { version: number }).version);
    const res = await mgrA("datahub.row.update", { table_id: dealsTable, row_id: x, data: { "Ghi chú": "đã gọi" }, base: { "Ghi chú": null } });
    expect(res).toBeTruthy();
    expect(await read(x)).toMatchObject({ next: "Việc giữa chừng", due: "2027-03-01" });
  });
});

describe("the 08:00 digest", () => {
  it("tells the Leading person how many open deals have no next task, and stops when a task is open", async () => {
    const lines = async (now: Date) => {
      await runMorningDigest(db(), now);
      await drainOutbox(t);
      const r = (await userA1("notification.list", { limit: 200 })) as { items: { type: string; body: string; created_at?: string }[] };
      return r.items.filter((n) => n.type === NOTIFICATION_TYPES.morningDigest).map((n) => n.body);
    };
    const bare = (await mgrA("datahub.row.create", { table_id: dealsTable, data: { "Tên công ty": "Công ty Epsilon", "Loại deal": "POD bán mới", "Start date": "2026-01-09", "Người tham gia": [{ id: org.userA1.id, attrs: { vai_tro: "Leading" } }] } })).id;
    await drainOutbox(t);
    const first = await lines(new Date("2027-02-01T01:00:00Z"));
    expect(first.some((b) => /\d+ deal bạn là Leading chưa có việc tiếp theo\./.test(b))).toBe(true);
    const count = (b: string) => Number(/(\d+) deal bạn là Leading chưa có việc tiếp theo/.exec(b)?.[1] ?? 0);
    const before = count(first[0]!);
    await mk({ name: "Hẹn khách", row_id: bare, due_date: "2027-02-10" });
    await drainOutbox(t);
    const second = await lines(new Date("2027-02-02T01:00:00Z"));
    expect(second.length).toBe(first.length + 1);
    expect(count(second[0]!)).toBe(before - 1);
  });
});
