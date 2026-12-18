import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { NOTIFICATION_TYPES } from "../src/modules/notification";
import { workerEmit } from "../src/modules/datahub/template-sync";
import { ensureTreeTemplates } from "../src/modules/deal";
import { purgeRowComments } from "../src/modules/workspace/comments";
import { seedOrg, type Org } from "./fixtures";
import { purgeTrash } from "@soe/db";
import { as, drainOutbox, fails, makeTable, unlimit } from "./dh-helpers";
import { makeApp, type TestApp } from "./helpers";
import { makeList } from "./workspace-helpers";

/** Stage 10D (server): comments on a task, a list and a row of a Datahub table, permissions, mentions and notifications. Invented data only. */
let t: TestApp;
let org: Org;
type Who = "mgrA" | "mgrB" | "leaderA" | "userA1" | "userA2" | "userB1";
const call = (w: Who) => as(t, org[w].id);
const T = NOTIFICATION_TYPES;
let dealsTable = "";
let alpha = "";
let seq = 0;
const note = (s: string) => `${s} #${Date.now().toString(36)}${++seq}`;
const got = async (w: Who, type: string, part: string) => {
  await drainOutbox(t);
  const r = (await call(w)("notification.list", { limit: 200 })) as { items: { type: string; body: string }[] };
  return r.items.filter((n) => n.type === type && n.body.includes(part));
};
const watchersOf = async (id: string) => ((await t.c.db.db.execute(sql`SELECT user_id FROM ws_task_watchers WHERE /*scope:system*/ task_id = ${id}::uuid`)).rows as { user_id: string }[]).map((x) => x.user_id);
const on = (type: "task" | "list" | "row", id: string, table_id?: string) => ({ object_type: type, object_id: id, ...(table_id ? { table_id } : {}) });

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.leaderA, org.mgrA]) await unlimit(t, p.id);
  await ensureTreeTemplates(t.c.db.db, workerEmit(t.c.db.db), org.mgrA.id);
  await drainOutbox(t);
  dealsTable = (await call("mgrA")("datahub.template.list")).find((x: { name: string }) => x.name === "Deals").master_table_id;
  alpha = (await call("mgrA")("datahub.row.create", { table_id: dealsTable, data: { "Tên công ty": "Công ty Alpha", "Loại deal": "POD bán mới", "Start date": "2026-01-05", "Người tham gia": [{ id: org.userA1.id, attrs: { vai_tro: "Leading" } }] } })).id;
  await drainOutbox(t);
});
afterAll(async () => {
  await t.close();
});

describe("comments on a row of a Datahub table", () => {
  it("only who sees the row reads and writes; mention of someone who does not see it is refused", async () => {
    const c = await call("userA1")("workspace.comment.create", { ...on("row", alpha, dealsTable), body: "Khách hẹn gặp tuần sau" });
    expect(c).toMatchObject({ body: "Khách hẹn gặp tuần sau", author_id: org.userA1.id, deleted: false, parent_id: null });
    // UserA2 does not see Alpha (split lock): not_found on read and write, with no hint
    expect((await fails(call("userA2")("workspace.comment.list", on("row", alpha, dealsTable)))).code).toBe("not_found");
    expect((await fails(call("userA2")("workspace.comment.create", { ...on("row", alpha, dealsTable), body: "xin chào" }))).code).toBe("not_found");
    const e = await fails(call("userA1")("workspace.comment.create", { ...on("row", alpha, dealsTable), body: "Nhờ anh xem", mentions: [org.userA2.id] }));
    expect(e.details).toMatchObject({ reason: "mention_cannot_see", user_ids: [org.userA2.id] });
    // a table id is needed for a row
    expect((await fails(call("userA1")("workspace.comment.create", { object_type: "row", object_id: alpha, body: "x" }))).details.reason).toBe("table_required");
    // the Manager and the Leader see the row
    const list = await call("leaderA")("workspace.comment.list", on("row", alpha, dealsTable));
    expect(list.total).toBe(1);
    expect(list.items[0].author_name).toBeTruthy();
  });

  it("a row comment tells only the people named, never the author", async () => {
    const m = note("Chốt báo giá");
    await call("userA1")("workspace.comment.create", { ...on("row", alpha, dealsTable), body: m, mentions: [org.mgrA.id, org.userA1.id] });
    expect(await got("mgrA", T.workspaceCommentMention, m)).toHaveLength(1);
    expect(await got("userA1", T.workspaceCommentMention, m)).toHaveLength(0);
    expect(await got("leaderA", T.workspaceComment, m)).toHaveLength(0);
    expect(await got("mgrA", T.workspaceComment, m)).toHaveLength(0);
  });

  it("an admin or a guest-like caller without Workhub rights sees nothing", async () => {
    expect((await fails(as(t, org.admin.id)("workspace.comment.list", on("row", alpha, dealsTable)))).code).toMatch(/forbidden|not_found/);
  });
});

describe("comments on a task", () => {
  it("the giver, the receiver and the followers are told; the named person is told once as a mention; the author is not told", async () => {
    const task = await call("userA1")("workspace.task.create", { name: note("Việc có bình luận"), assignee_id: org.userA2.id });
    await call("userA1")("workspace.task.add_watcher", { id: task.id, user_id: org.mgrA.id }).catch(() => undefined);
    const m = note("Cần sửa lại số liệu");
    await call("userA2")("workspace.comment.create", { ...on("task", task.id), body: m, mentions: [org.userA1.id] });
    expect(await got("userA1", T.workspaceCommentMention, m)).toHaveLength(1);
    expect(await got("userA1", T.workspaceComment, m)).toHaveLength(0);
    expect(await got("userA2", T.workspaceComment, m)).toHaveLength(0);
    const m2 = note("Đã gửi lại");
    await call("userA2")("workspace.comment.create", { ...on("task", task.id), body: m2 });
    expect(await got("userA1", T.workspaceComment, m2)).toHaveLength(1);
  });

  it("reply: two levels only; the one answered is told", async () => {
    const task = await call("userA1")("workspace.task.create", { name: note("Việc trả lời"), assignee_id: org.userA2.id });
    const root = await call("userA1")("workspace.comment.create", { ...on("task", task.id), body: "Gốc" });
    const m = note("Trả lời gốc");
    const reply = await call("userA2")("workspace.comment.create", { ...on("task", task.id), body: m, parent_id: root.id });
    expect(reply.parent_id).toBe(root.id);
    expect(await got("userA1", T.workspaceCommentReply, m)).toHaveLength(1);
    // the giver is the one answered: told as a reply, not twice
    expect(await got("userA1", T.workspaceComment, m)).toHaveLength(0);
    expect((await fails(call("userA1")("workspace.comment.create", { ...on("task", task.id), body: "cấp ba", parent_id: reply.id }))).details.reason).toBe("reply_depth");
    // an answer under another object's comment is refused
    const other = await call("userA1")("workspace.task.create", { name: note("Việc khác") });
    expect((await fails(call("userA1")("workspace.comment.create", { ...on("task", other.id), body: "lạc", parent_id: root.id }))).code).toBe("not_found");
  });

  it("a private task is commented by its owner only", async () => {
    const mine = await call("userA1")("workspace.task.create", { name: note("Việc riêng"), assignee_id: org.userA1.id });
    expect(mine.is_private).toBe(true);
    await call("userA1")("workspace.comment.create", { ...on("task", mine.id), body: "ghi chú riêng" });
    for (const w of ["userA2", "leaderA", "mgrA"] as Who[]) expect((await fails(call(w)("workspace.comment.list", on("task", mine.id)))).code).toBe("not_found");
    // naming another person makes it public: refused without the confirm flag, then the person becomes a follower
    expect((await fails(call("userA1")("workspace.comment.create", { ...on("task", mine.id), body: "gọi", mentions: [org.mgrA.id] }))).details.reason).toBe("private_task_needs_confirm");
    expect((await fails(call("userA1")("workspace.comment.create", { ...on("task", mine.id), body: "gọi", mentions: [org.userB1.id], confirm_public: true }))).details.reason).toBe("mention_cannot_see");
    await call("userA1")("workspace.comment.create", { ...on("task", mine.id), body: "gọi", mentions: [org.mgrA.id], confirm_public: true });
    const after = await call("userA1")("workspace.task.get", { id: mine.id });
    expect(after.is_private).toBe(false);
    expect(await watchersOf(mine.id)).toContain(org.mgrA.id);
    await drainOutbox(t);
  });

  it("a mention adds the person as a follower (Dương 18/12): one notification, edit adds too, no removal, rights and cap", async () => {
    const task = await call("userA1")("workspace.task.create", { name: note("Việc nhắc theo dõi"), assignee_id: org.userA2.id });
    const watchers = () => watchersOf(task.id);
    // the writer without the right to add (a plain viewer) cannot name someone who does not see the task
    const sug = (await call("userA1")("workspace.comment.mentionable", { ...on("task", task.id), q: "" })).items as { id: string; will_watch?: boolean }[];
    expect(sug.find((x) => x.id === org.userA2.id)?.will_watch).toBeUndefined();
    expect(sug.find((x) => x.id === org.leaderA.id)?.will_watch).toBe(true);
    const m = note("nhắc");
    await call("userA1")("workspace.comment.create", { ...on("task", task.id), body: m, mentions: [org.leaderA.id] });
    expect(await watchers()).toContain(org.leaderA.id);
    expect(await got("leaderA", T.workspaceComment, m)).toHaveLength(0);
    // one notification only: the mention (no "followed" notice for the same comment)
    await drainOutbox(t);
    const all = (await call("leaderA")("notification.list", { limit: 200 })) as { items: { body: string }[] };
    expect(all.items.filter((n) => n.body.includes(m))).toHaveLength(1);
    // deleting the comment keeps the follower; naming again does not duplicate
    const c2 = await call("userA1")("workspace.comment.create", { ...on("task", task.id), body: note("lại"), mentions: [org.leaderA.id] });
    await call("userA1")("workspace.comment.delete", { id: c2.id });
    expect((await watchers()).filter((x) => x === org.leaderA.id)).toHaveLength(1);
    // editing to name a new person adds them
    const c3 = await call("userA1")("workspace.comment.create", { ...on("task", task.id), body: note("sửa") });
    await call("userA1")("workspace.comment.update", { id: c3.id, body: note("sửa 2"), mentions: [org.mgrA.id] });
    expect(await watchers()).toContain(org.mgrA.id);
    // someone outside the tree is refused
    expect((await fails(call("userA1")("workspace.comment.create", { ...on("task", task.id), body: "x", mentions: [org.userB1.id] }))).details.reason).toBe("mention_cannot_see");
    // a follower who only watches may name a person who already sees the task (the Leader sees it), who then follows it
    const t2 = await call("userA1")("workspace.task.create", { name: note("Việc người xem"), assignee_id: org.userA1.id });
    await call("userA1")("workspace.task.watcher.add", { id: t2.id, user_id: org.userA2.id });
    await call("userA2")("workspace.comment.create", { ...on("task", t2.id), body: "x", mentions: [org.leaderA.id] });
    expect(await watchersOf(t2.id)).toContain(org.leaderA.id);
  });

  it("a public task attached to a row is commented by who sees the row", async () => {
    const task = await call("userA1")("workspace.task.create", { name: note("Việc theo deal"), assignee_id: org.userA1.id, row_table_id: dealsTable, row_id: alpha });
    // UserA2 neither sees the task nor the row
    expect((await fails(call("userA2")("workspace.comment.list", on("task", task.id)))).code).toBe("not_found");
    // the Leader sees the row, so the public task opened from it
    const c = await call("leaderA")("workspace.comment.create", { ...on("task", task.id), body: "Leader góp ý" });
    expect(c.author_id).toBe(org.leaderA.id);
  });
});

describe("edit, delete, history", () => {
  it("only the author edits or deletes; the old text is kept; a deleted comment shows who and when, and no text", async () => {
    const task = await call("userA1")("workspace.task.create", { name: note("Việc sửa bình luận"), assignee_id: org.userA2.id });
    const c = await call("userA2")("workspace.comment.create", { ...on("task", task.id), body: "Bản đầu" });
    expect((await fails(call("userA1")("workspace.comment.update", { id: c.id, body: "sửa hộ" }))).code).toBe("forbidden");
    expect((await fails(call("userA1")("workspace.comment.delete", { id: c.id }))).code).toBe("forbidden");
    const edited = await call("userA2")("workspace.comment.update", { id: c.id, body: "Bản hai" });
    expect(edited).toMatchObject({ body: "Bản hai" });
    expect(edited.edited_at).toBeTruthy();
    const v = await call("userA1")("workspace.comment.versions", { id: c.id });
    expect(v.items.map((x: { body: string }) => x.body)).toEqual(["Bản đầu"]);
    const del = await call("userA2")("workspace.comment.delete", { id: c.id });
    expect(del).toMatchObject({ deleted: true, body: "", deleted_by: org.userA2.id });
    expect(del.deleted_by_name).toBeTruthy();
    const list = await call("userA1")("workspace.comment.list", on("task", task.id));
    expect(list.items).toHaveLength(1);
    expect(list.total).toBe(0);
    expect((await fails(call("userA2")("workspace.comment.update", { id: c.id, body: "lại" }))).code).toBe("not_found");
    expect((await call("userA1")("workspace.comment.versions", { id: c.id })).items.map((x: { body: string }) => x.body)).toEqual(["Bản hai", "Bản đầu"]);
    // someone who cannot see the task cannot read its comment by id either
    expect((await fails(call("userB1")("workspace.comment.versions", { id: c.id }))).code).toBe("not_found");
  });

  it("an edit tells only the newly named people", async () => {
    const task = await call("userA1")("workspace.task.create", { name: note("Việc sửa nhắc tên"), assignee_id: org.userA2.id });
    const m = note("Nhắc lần đầu");
    const c = await call("userA2")("workspace.comment.create", { ...on("task", task.id), body: m, mentions: [org.userA1.id] });
    await drainOutbox(t);
    const m2 = note("Nhắc thêm");
    await call("userA2")("workspace.comment.update", { id: c.id, body: m2, mentions: [org.userA1.id, org.mgrA.id] });
    // MgrA sees the task as the Manager of the tree: valid, and the only one newly named
    expect(await got("mgrA", T.workspaceCommentMention, m2)).toHaveLength(1);
    expect(await got("userA1", T.workspaceCommentMention, m2)).toHaveLength(0);
  });
});

describe("comments on a list", () => {
  it("who opens the list comments; the managers of the list are told; an outsider gets not_found", async () => {
    const list = await makeList(t, { ownerId: org.leaderA.id, treeId: org.mgrA.id, name: note("List bình luận"), members: [{ userId: org.leaderA.id, role: "manager" }, { userId: org.userA1.id, role: "member" }] });
    const m = note("Họp đầu tuần");
    await call("userA1")("workspace.comment.create", { ...on("list", list), body: m });
    expect(await got("leaderA", T.workspaceComment, m)).toHaveLength(1);
    expect(await got("userA1", T.workspaceComment, m)).toHaveLength(0);
    expect((await fails(call("userA2")("workspace.comment.list", on("list", list)))).code).toBe("not_found");
    expect((await fails(call("userB1")("workspace.comment.create", { ...on("list", list), body: "lạc" }))).code).toBe("not_found");
  });
});

describe("purging a row", () => {
  it("takes its comments with it and lets go of its tasks", async () => {
    const row = (await call("mgrA")("datahub.row.create", { table_id: dealsTable, data: { "Tên công ty": "Công ty Xoá", "Loại deal": "POD bán mới", "Start date": "2026-01-08", "Người tham gia": [{ id: org.userA1.id, attrs: { vai_tro: "Leading" } }] } })).id;
    const task = await call("userA1")("workspace.task.create", { name: note("Việc dòng xoá"), assignee_id: org.userA1.id, row_table_id: dealsTable, row_id: row });
    await call("userA1")("workspace.comment.create", { ...on("row", row, dealsTable), body: "sẽ mất" });
    const keep = await call("userA1")("workspace.comment.list", on("row", alpha, dealsTable));
    await t.c.db.db.execute(sql`UPDATE dh_rows SET deleted_at = now() - interval '30 days' WHERE /*scope:system*/ id = ${row}::uuid`);
    await purgeRowComments(t.c.db.db, new Date());
    const n = await t.c.db.db.execute(sql`SELECT count(*)::int AS n FROM comments WHERE /*scope:system*/ object_id = ${row}::uuid`);
    expect((n.rows[0] as { n: number }).n).toBe(0);
    const tk = await call("userA1")("workspace.task.get", { id: task.id });
    expect(tk.row_id).toBeNull();
    // the Deals row made the self-assigned task public; with the row gone it is private again
    expect(tk.is_private).toBe(true);
    expect((await call("userA1")("workspace.comment.list", on("row", alpha, dealsTable))).total).toBe(keep.total);
  });
});

describe("purging a table or a datahub of Datahub", () => {
  it.each(["table", "datahub"] as const)("a purged %s takes the comments of its rows and lets go of the tasks attached to them", async (what) => {
    const a = call("userA1");
    const made = await makeTable(a, { columns: [{ name: "Tên", type: "text" }] });
    const row = (await a("datahub.row.create", { table_id: made.tableId, data: { Tên: "Dòng thử" } })).id;
    const task = await a("workspace.task.create", { name: note("Việc dòng riêng"), assignee_id: org.userA1.id, row_table_id: made.tableId, row_id: row });
    await a("workspace.comment.create", { ...on("row", row, made.tableId), body: "sẽ mất theo " + what });
    const db = t.c.db.db;
    (await import("../src/modules/datahub/trash")).registerDatahubTrash();
    if (what === "table") {
      await a("datahub.table.delete", { table_id: made.tableId });
      await db.execute(sql`UPDATE dh_tables SET deleted_at = now() - interval '30 days' WHERE /*scope:system*/ id = ${made.tableId}::uuid`);
    } else {
      await a("datahub.datahub.delete", { datahub_id: made.dhId });
      await db.execute(sql`UPDATE dh_datahubs SET deleted_at = now() - interval '30 days' WHERE /*scope:system*/ id = ${made.dhId}::uuid`);
    }
    await purgeTrash(db, 7);
    const n = await db.execute(sql`SELECT count(*)::int AS n FROM comments WHERE /*scope:system*/ object_id = ${row}::uuid`);
    expect((n.rows[0] as { n: number }).n).toBe(0);
    const tk = await a("workspace.task.get", { id: task.id });
    expect(tk).toMatchObject({ row_id: null, row_table_id: null });
  });
});

describe("live signal of a comment", () => {
  it("reaches the people who see the object and nobody else", async () => {
    const { workspaceEvents } = await import("../src/modules/workspace/events");
    const def = workspaceEvents.find((e) => e.name === "ws.comment.changed")!;
    const db = t.c.db.db;
    const base = { comment_id: crypto.randomUUID(), state: "created", author_id: org.userA1.id, parent_id: null, reply_to_id: null, mention_ids: [], audience_ids: [], excerpt: "x", link: "/", is_private: false, object_label: "x" };
    const task = await call("userA1")("workspace.task.create", { name: note("Việc tín hiệu"), assignee_id: org.userA2.id });
    const tu = (await def.audience!({ ...base, object_type: "task", object_id: task.id, table_id: null }, db))!.users!;
    expect(tu).toEqual(expect.arrayContaining([org.userA1.id, org.userA2.id, org.mgrA.id]));
    expect(tu).not.toContain(org.userB1.id);
    const mine = await call("userA1")("workspace.task.create", { name: note("Việc riêng tín hiệu"), assignee_id: org.userA1.id });
    const pu = (await def.audience!({ ...base, is_private: true, object_type: "task", object_id: mine.id, table_id: null }, db))!.users!;
    expect(pu).toEqual([org.userA1.id]);
    const ru = (await def.audience!({ ...base, object_type: "row", object_id: alpha, table_id: dealsTable }, db))!.users!;
    expect(ru).toContain(org.userA1.id);
    expect(ru).not.toContain(org.userA2.id);
  });
});
