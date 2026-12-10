import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { purgeContentVersions } from "../src/modules/workspace/content-versions";
import { addAnchorMark, collectAnchors } from "../src/modules/workspace/comment-anchors";
import { as, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** Stage 10I-A: versions of the content, comments on a piece of text, files on a comment, the two cells of the list matrix. Invented data only. Tree A: MgrA > LeaderA > UserA1, MgrA > UserA2. Tree B: MgrB, UserB1. */
let t: TestApp;
let org: Org;
type Who = "mgrA" | "mgrB" | "leaderA" | "userA1" | "userA2" | "userB1";
const call = (w: Who) => as(t, org[w].id);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.leaderA, org.mgrA, org.userB1, org.mgrB]) await unlimit(t, p.id);
});
afterAll(async () => {
  await t.close();
});

const uniq = (s: string) => s + " " + Math.random().toString(36).slice(2, 8);
const mk = (w: Who, o: Record<string, unknown> = {}): Promise<Any> => call(w)("workspace.task.create", { name: uniq("Soạn bản demo"), ...o });
const rows = async (q: ReturnType<typeof sql>): Promise<Any[]> => (await t.c.db.db.execute(q)).rows as Any[];
const doc = (...parts: (string | { id: string; text: string })[]) => ({
  type: "doc",
  content: [{ type: "paragraph", content: parts.map((p) => (typeof p === "string" ? { type: "text", text: p } : { type: "text", text: p.text, marks: [{ type: "commentAnchor", attrs: { id: p.id } }] })) }],
});
const plain = (...parts: (string | { id: string; text: string })[]) => parts.map((p) => (typeof p === "string" ? p : p.text)).join("");
const save = (w: Who, id: string, region: "description" | "result", d: ReturnType<typeof doc>, text: string, version?: number): Promise<Any> => call(w)("workspace.task.content.set", { id, region, json: d, text, ...(version !== undefined ? { version } : {}) });
const versions = async (w: Who, id: string, region: string, type = "task"): Promise<Any[]> => (await call(w)("workspace.content.version.list", { object_type: type, object_id: id, region })).items;
const backdate = (id: string, minutes: number) => t.c.db.db.execute(sql`UPDATE ws_content_versions SET created_at = created_at - make_interval(mins => ${minutes}), saved_at = saved_at - make_interval(mins => ${minutes}) WHERE /*scope:system*/ object_id = ${id}::uuid`);

async function upload(w: Who, body: string, name = "bao-cao.pdf"): Promise<string> {
  const bytes = Buffer.from(body);
  const { file, upload: up } = await call(w)("file.upload.init", { filename: name, content_type: "application/pdf", size_bytes: bytes.length });
  const u = new URL(up.url);
  expect((await t.app.inject({ method: "PUT", url: u.pathname + u.search, headers: up.headers, payload: bytes })).statusCode).toBe(204);
  await call(w)("file.upload.complete", { id: file.id });
  return file.id;
}

describe("versions of a task content", () => {
  it("saves of the same person within 5 minutes fold into one; another person or a later time makes a new one; the audit log has no text", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    const secret = uniq("noi-dung-rieng");
    await save("userA1", x.id, "description", doc("một"), "một");
    await save("userA1", x.id, "description", doc("một hai"), "một hai");
    await save("userA1", x.id, "description", doc(secret), secret);
    let v = await versions("userA2", x.id, "description");
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ saved_by: org.userA1.id, version: 3, restored_from: null });
    expect((await call("userA2")("workspace.content.version.get", { id: v[0].id })).text).toBe(secret);
    // 6 minutes later: a new version
    await backdate(x.id, 6);
    await save("userA1", x.id, "description", doc("bốn"), "bốn");
    v = await versions("userA1", x.id, "description");
    expect(v.map((r: Any) => r.version)).toEqual([4, 3]);
    // Result: another person starts another version, the first one stays
    await save("userA2", x.id, "result", doc("kết quả A2"), "kết quả A2");
    await save("userA1", x.id, "result", doc("kết quả A1"), "kết quả A1");
    expect((await versions("userA1", x.id, "result")).map((r: Any) => r.saved_by)).toEqual([org.userA1.id, org.userA2.id]);
    const audit = await rows(sql`SELECT details::text AS d FROM audit_log WHERE /*scope:system*/ target_id = ${x.id}`);
    expect(audit.length).toBeGreaterThan(0);
    expect(audit.every((a) => !a.d.includes(secret) && !a.d.includes("kết quả A1"))).toBe(true);
  });

  it("restore makes a new version, needs the current version, and follows the rights of the region", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    await save("userA1", x.id, "description", doc("bản đầu"), "bản đầu");
    await backdate(x.id, 30);
    const second = await save("userA1", x.id, "description", doc("bản hai"), "bản hai");
    const old = (await versions("userA1", x.id, "description")).find((r: Any) => r.version === 1);
    expect(old).toBeTruthy();
    // stale guard
    const stale = await fails(call("userA1")("workspace.content.version.restore", { id: old.id, version: 1 }));
    expect(stale.code).toBe("conflict");
    expect(stale.details.current_version).toBe(second.version);
    // the receiver does not write the Description
    expect((await fails(call("userA2")("workspace.content.version.restore", { id: old.id, version: second.version }))).details.reason).toBe("field_forbidden");
    const r = await call("userA1")("workspace.content.version.restore", { id: old.id, version: second.version });
    expect(r).toMatchObject({ region: "description", version: 3, restored_from: old.id });
    const g = await call("userA2")("workspace.task.get", { id: x.id });
    expect(g.contents.find((c: Any) => c.region === "description")).toMatchObject({ text: "bản đầu", version: 3 });
    const list = await versions("userA1", x.id, "description");
    expect(list.map((v: Any) => v.version)).toEqual([3, 2, 1]);
    expect(list[0].restored_from).toBe(old.id);
    // a save right after a restore does not fold into it
    await save("userA1", x.id, "description", doc("sau khôi phục"), "sau khôi phục");
    expect((await versions("userA1", x.id, "description")).map((v: Any) => v.version)).toEqual([4, 3, 2, 1]);
  });

  it("who does not see the task reads no version, even with the id; a private task shows its versions to nobody else", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    await save("userA1", x.id, "description", doc("riêng"), "riêng");
    const v = (await versions("userA1", x.id, "description"))[0];
    expect((await fails(call("userB1")("workspace.content.version.list", { object_type: "task", object_id: x.id, region: "description" }))).code).toBe("not_found");
    expect((await fails(call("userB1")("workspace.content.version.get", { id: v.id }))).code).toBe("not_found");
    expect((await fails(call("userB1")("workspace.content.version.restore", { id: v.id, version: 1 }))).code).toBe("not_found");
    const p = await mk("userA1", { assignee_id: org.userA1.id });
    await save("userA1", p.id, "description", doc("của riêng tôi"), "của riêng tôi");
    const pv = (await versions("userA1", p.id, "description"))[0];
    expect((await fails(call("leaderA")("workspace.content.version.get", { id: pv.id }))).code).toBe("not_found");
    expect((await fails(call("leaderA")("workspace.content.version.list", { object_type: "task", object_id: p.id, region: "description" }))).code).toBe("not_found");
    // a region that the object does not have
    expect((await fails(call("userA1")("workspace.content.version.list", { object_type: "task", object_id: x.id, region: "note" }))).details.reason).toBe("region_invalid");
  });

  it("the nightly clean-up drops versions older than 365 days but keeps the newest of each region", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    await save("userA1", x.id, "description", doc("cũ"), "cũ");
    await backdate(x.id, 30);
    await save("userA1", x.id, "description", doc("mới hơn"), "mới hơn");
    await save("userA1", x.id, "description", doc("mới nhất"), "mới nhất");
    await backdate(x.id, 400 * 24 * 60);
    await save("userA1", x.id, "result", doc("kq"), "kq");
    await backdate(x.id, 1); // result is a few minutes old, not old enough; description rows are all > 365 days
    const before = await versions("userA1", x.id, "description");
    expect(before.length).toBe(2);
    await purgeContentVersions(t.c.db.db);
    const after = await versions("userA1", x.id, "description");
    expect(after.map((v: Any) => v.version)).toEqual(before.slice(0, 1).map((v: Any) => v.version));
    expect(await versions("userA1", x.id, "result")).toHaveLength(1);
  });
});

describe("the list note: versions and the matrix cells Sửa ghi chú, Sửa nhóm", () => {
  async function newList(): Promise<string> {
    const l = await call("userA1")("workspace.list.create", { name: uniq("Demo HRM") });
    await call("userA1")("workspace.list.member.set", { id: l.id, user_id: org.userA2.id, role: "member" });
    await call("userA1")("workspace.list.member.set", { id: l.id, user_id: org.leaderA.id, role: "follower" });
    return l.id;
  }
  const verOf = async (w: Who, id: string): Promise<number> => (await call(w)("workspace.list.get", { id })).version;

  it("edit_notes: member yes, follower no by default; the two cells decide; a stale version conflicts; versions fold and restore", async () => {
    const id = await newList();
    const n1 = doc("ghi chú một");
    const a = await call("userA2")("workspace.list.note.set", { id, version: await verOf("userA2", id), note: n1 });
    expect(a.note).toEqual(n1);
    expect((await fails(call("leaderA")("workspace.list.note.set", { id, version: a.version, note: doc("x") }))).details.reason).toBe("edit_notes_off");
    expect((await fails(call("userB1")("workspace.list.note.set", { id, version: a.version, note: doc("x") }))).code).toBe("not_found");
    await call("userA1")("workspace.list.permission.set", { id, role: "follower", permission: "edit_notes", allowed: true });
    const b = await call("leaderA")("workspace.list.note.set", { id, version: a.version, note: doc("ghi chú hai") });
    expect((await fails(call("userA2")("workspace.list.note.set", { id, version: a.version, note: doc("y") }))).code).toBe("conflict");
    await call("userA1")("workspace.list.permission.set", { id, role: "member", permission: "edit_notes", allowed: false });
    expect((await fails(call("userA2")("workspace.list.note.set", { id, version: b.version, note: doc("z") }))).details.reason).toBe("edit_notes_off");
    // versions: A2's save and LeaderA's save are two versions; the manager's save folds into none of them
    const c = await call("userA1")("workspace.list.note.set", { id, version: b.version, note: doc("ghi chú ba"), goal: "Mục tiêu mới" });
    expect(c.goal).toBe("Mục tiêu mới");
    const list = await versions("leaderA", id, "note", "list");
    expect(list.map((v: Any) => v.saved_by)).toEqual([org.userA1.id, org.leaderA.id, org.userA2.id]);
    // restore the first note through the version list
    const first = list[2];
    const r = await call("userA1")("workspace.content.version.restore", { id: first.id, version: c.version });
    expect(r).toMatchObject({ object_type: "list", region: "note", restored_from: first.id });
    expect((await call("userA1")("workspace.list.get", { id })).note).toEqual(n1);
    expect((await versions("userA1", id, "note", "list"))[0].restored_from).toBe(first.id);
    // who cannot open the list reads no version
    expect((await fails(call("userB1")("workspace.content.version.list", { object_type: "list", object_id: id, region: "note" }))).code).toBe("not_found");
    // a note changed through list.update is recorded too
    const u = await call("userA1")("workspace.list.update", { id, version: await verOf("userA1", id), note: doc("qua update") });
    expect(u.version).toBeGreaterThan(0);
    expect((await versions("userA1", id, "note", "list"))[0].version).toBe(u.version);
  });

  it("edit_sections: the manager turns the cell on and off for a role", async () => {
    const id = await newList();
    expect((await fails(call("leaderA")("workspace.section.create", { id, name: "Nhóm một" }))).code).toBe("forbidden");
    await call("userA1")("workspace.list.permission.set", { id, role: "follower", permission: "edit_sections", allowed: true });
    expect((await call("leaderA")("workspace.section.create", { id, name: "Nhóm một" })).name).toBe("Nhóm một");
    await call("userA1")("workspace.list.permission.set", { id, role: "follower", permission: "edit_sections", allowed: false });
    expect((await fails(call("leaderA")("workspace.section.create", { id, name: "Nhóm hai" }))).code).toBe("forbidden");
    // the manager column is locked on, and only a manager sets a cell
    expect((await fails(call("userA1")("workspace.list.permission.set", { id, role: "manager", permission: "edit_notes", allowed: false }))).details.reason).toBe("manager_locked");
    expect((await fails(call("userA2")("workspace.list.permission.set", { id, role: "member", permission: "edit_sections", allowed: true }))).code).toBe("forbidden");
  });
});

describe("comments on a piece of text", () => {
  const M = "a1b2c3d4-0001";
  it("the anchor is the id of a mark in the saved content; it survives edits around, shows a change, and a removed piece stays readable", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    // the mark must be in the saved content first
    expect((await fails(call("userA2")("workspace.comment.create", { object_type: "task", object_id: x.id, body: "Chỗ này?", anchor: { region: "description", mark_id: M, quote: "hạn nộp" } }))).details.reason).toBe("anchor_mark_missing");
    const d0 = doc("Cần xong ", { id: M, text: "hạn nộp" }, " trước thứ sáu");
    await save("userA1", x.id, "description", d0, plain("Cần xong ", { id: M, text: "hạn nộp" }, " trước thứ sáu"));
    const c = await call("userA2")("workspace.comment.create", { object_type: "task", object_id: x.id, body: "Hạn nộp là mấy giờ?", anchor: { region: "description", mark_id: M, quote: "hạn nộp" } });
    expect(c).toMatchObject({ anchor: { region: "description", mark_id: M, quote: "hạn nộp" }, anchor_state: "ok", anchor_current: "hạn nộp", resolved: false, files: [] });
    // words around change: still ok
    await save("userA1", x.id, "description", doc("Nhớ ", { id: M, text: "hạn nộp" }, " vào cuối tuần, kèm file"), "Nhớ hạn nộp vào cuối tuần, kèm file");
    let l = (await call("userA1")("workspace.comment.list", { object_type: "task", object_id: x.id })).items;
    expect(l[0]).toMatchObject({ id: c.id, anchor_state: "ok" });
    // the marked words change: changed, with the words now
    await save("userA1", x.id, "description", doc("Nhớ ", { id: M, text: "ngày nộp bài" }, " vào cuối tuần"), "Nhớ ngày nộp bài vào cuối tuần");
    l = (await call("userA2")("workspace.comment.list", { object_type: "task", object_id: x.id })).items;
    expect(l[0]).toMatchObject({ anchor_state: "changed", anchor_current: "ngày nộp bài" });
    // the piece is deleted: removed, the comment and its quote still read
    await save("userA1", x.id, "description", doc("Nhớ vào cuối tuần"), "Nhớ vào cuối tuần");
    l = (await call("userA2")("workspace.comment.list", { object_type: "task", object_id: x.id })).items;
    expect(l[0]).toMatchObject({ body: "Hạn nộp là mấy giờ?", anchor_state: "removed", anchor_current: null, anchor: { quote: "hạn nộp" } });
  });

  it("thread, replies, resolve and reopen; an anchor only on a root, in a region of the object; who does not see the task reads nothing", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    await save("userA1", x.id, "result", doc("Kết quả ", { id: "b1b2b3b4-0002", text: "đạt 90%" }), "Kết quả đạt 90%");
    const a = { region: "result", mark_id: "b1b2b3b4-0002", quote: "đạt 90%" };
    const root = await call("userA1")("workspace.comment.create", { object_type: "task", object_id: x.id, body: "Số này lấy ở đâu?", anchor: a });
    const reply = await call("userA2")("workspace.comment.create", { object_type: "task", object_id: x.id, body: "Từ báo cáo tuần", parent_id: root.id });
    expect(reply).toMatchObject({ parent_id: root.id, anchor: null, anchor_state: null });
    expect((await fails(call("userA2")("workspace.comment.create", { object_type: "task", object_id: x.id, body: "Neo trên trả lời", parent_id: root.id, anchor: a }))).details.reason).toBe("anchor_on_reply");
    expect((await fails(call("userA2")("workspace.comment.create", { object_type: "task", object_id: x.id, body: "Sai vùng", anchor: { ...a, region: "note" } }))).details.reason).toBe("anchor_region_invalid");
    // resolve: anyone who sees the task; not a reply; not a stranger
    expect((await call("userA2")("workspace.comment.resolve", { id: root.id, resolved: true })).resolved).toBe(true);
    expect((await fails(call("userA2")("workspace.comment.resolve", { id: reply.id, resolved: true }))).details.reason).toBe("resolve_reply");
    expect((await fails(call("userB1")("workspace.comment.resolve", { id: root.id, resolved: false }))).code).toBe("not_found");
    expect((await call("userA1")("workspace.comment.resolve", { id: root.id, resolved: false })).resolved).toBe(false);
    expect((await fails(call("userB1")("workspace.comment.list", { object_type: "task", object_id: x.id }))).code).toBe("not_found");
    // the author deletes the root: it shows as deleted, the reply stays
    await call("userA1")("workspace.comment.delete", { id: root.id });
    const l = (await call("userA2")("workspace.comment.list", { object_type: "task", object_id: x.id })).items;
    expect(l.map((c: Any) => [c.deleted, c.anchor_state])).toEqual([[true, null], [false, null]]);
  });

  it("a comment on the note of a list", async () => {
    const l = await call("userA1")("workspace.list.create", { name: uniq("Demo HRM") });
    await call("userA1")("workspace.list.member.set", { id: l.id, user_id: org.userA2.id, role: "member" });
    const mark = "c1c2c3c4-0003";
    const ver = (await call("userA1")("workspace.list.get", { id: l.id })).version;
    await call("userA1")("workspace.list.note.set", { id: l.id, version: ver, note: doc("Quy trình ", { id: mark, text: "duyệt hai bước" }) });
    const c = await call("userA2")("workspace.comment.create", { object_type: "list", object_id: l.id, body: "Hai bước là gì?", anchor: { region: "note", mark_id: mark, quote: "duyệt hai bước" } });
    expect(c.anchor_state).toBe("ok");
    expect((await fails(call("userA2")("workspace.comment.create", { object_type: "list", object_id: l.id, body: "Sai vùng", anchor: { region: "description", mark_id: mark, quote: "duyệt hai bước" } }))).details.reason).toBe("anchor_region_invalid");
    expect(collectAnchors(doc("a", { id: mark, text: "b" }, { id: mark, text: "c" })).get(mark)).toBe("bc");
  });
});

describe("files on a comment", () => {
  it("five at most; only own finished files, one comment each; who sees the task downloads; deleting the comment sends the files to the trash", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    const f1 = await upload("userA1", "một", "mot.pdf");
    const f2 = await upload("userA1", "hai", "hai.pdf");
    const other = await upload("userA2", "của người khác", "khac.pdf");
    const c = await call("userA1")("workspace.comment.create", { object_type: "task", object_id: x.id, body: "Gửi kèm", file_ids: [f1, f2] });
    expect(c.files.map((f: Any) => f.filename)).toEqual(["mot.pdf", "hai.pdf"]);
    expect((await call("userA2")("workspace.comment.list", { object_type: "task", object_id: x.id })).items[0].files).toHaveLength(2);
    // not mine, unknown, already on a comment, too many
    expect((await fails(call("userA1")("workspace.comment.create", { object_type: "task", object_id: x.id, body: "x", file_ids: [other] }))).details.reason).toBe("attachment_invalid");
    expect((await fails(call("userA1")("workspace.comment.create", { object_type: "task", object_id: x.id, body: "x", file_ids: [crypto.randomUUID()] }))).details.reason).toBe("attachment_invalid");
    expect((await fails(call("userA1")("workspace.comment.create", { object_type: "task", object_id: x.id, body: "x", file_ids: [f1] }))).details.reason).toBe("attachment_in_use");
    expect((await fails(call("userA1")("workspace.comment.create", { object_type: "task", object_id: x.id, body: "x", file_ids: Array.from({ length: 6 }, () => crypto.randomUUID()) }))).code).toBe("validation_error");
    // download: who sees the task; not a stranger; not a file of another comment or of nobody
    expect((await call("userA2")("workspace.comment.file.url", { id: c.id, file_id: f1 })).url).toBeTruthy();
    expect((await fails(call("userB1")("workspace.comment.file.url", { id: c.id, file_id: f1 }))).code).toBe("not_found");
    expect((await fails(call("userA2")("workspace.comment.file.url", { id: c.id, file_id: other }))).code).toBe("not_found");
    // an edit that drops f2 sends it to the trash
    const e = await call("userA1")("workspace.comment.update", { id: c.id, body: "Gửi kèm (sửa)", file_ids: [f1] });
    expect(e.files.map((f: Any) => f.file_id)).toEqual([f1]);
    expect((await rows(sql`SELECT deleted_at FROM files WHERE /*scope:system*/ id = ${f2}::uuid`))[0].deleted_at).not.toBeNull();
    // deleting the comment: the file goes to the trash and no link works any more
    await call("userA1")("workspace.comment.delete", { id: c.id });
    expect((await rows(sql`SELECT deleted_at FROM files WHERE /*scope:system*/ id = ${f1}::uuid`))[0].deleted_at).not.toBeNull();
    expect((await fails(call("userA2")("workspace.comment.file.url", { id: c.id, file_id: f1 }))).code).toBe("not_found");
    expect((await call("userA2")("workspace.comment.list", { object_type: "task", object_id: x.id })).items[0].files).toEqual([]);
  });
});

describe("comments on a piece of text: the server puts the anchor in (anyone who sees the object)", () => {
  const para = (...parts: Any[]) => ({ type: "paragraph", content: parts });
  const txt = (text: string) => ({ type: "text", text });
  const d = (...blocks: Any[]) => ({ type: "doc", content: blocks });
  const row = async (id: string, region: string): Promise<Any> => (await rows(sql`SELECT version, text, content FROM ws_task_contents WHERE /*scope:system*/ task_id = ${id}::uuid AND region = ${region}`))[0];
  const nVersions = async (id: string): Promise<number> => (await rows(sql`SELECT count(*)::int AS n FROM ws_content_versions WHERE /*scope:system*/ object_id = ${id}::uuid`))[0].n;
  const text = "Cần xong hạn nộp trước thứ sáu";
  const at = (s: string) => ({ from: 1 + text.indexOf(s), to: 1 + text.indexOf(s) + s.length });

  it("the receiver, who only reads the Description, comments on a piece: same words, version +1, no content version, the mark is there for everyone", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    await save("userA1", x.id, "description", doc(text), text);
    expect((await fails(call("userA2")("workspace.task.content.set", { id: x.id, region: "description", json: doc("đổi"), text: "đổi" }))).code).toBe("forbidden");
    const before = await row(x.id, "description");
    const nv = await nVersions(x.id);
    const c = await call("userA2")("workspace.comment.create", { object_type: "task", object_id: x.id, body: "Hạn nộp là mấy giờ?", anchor_range: { region: "description", ...at("hạn nộp"), quote: "hạn nộp", content_version: before.version } });
    expect(c).toMatchObject({ anchor: { region: "description", quote: "hạn nộp" }, anchor_state: "ok", anchor_current: "hạn nộp" });
    const after = await row(x.id, "description");
    expect(after.version).toBe(before.version + 1);
    expect(after.text).toBe(text);
    expect(collectAnchors(after.content).get(c.anchor.mark_id)).toBe("hạn nộp");
    const flat = (n: Any): string => (typeof n.text === "string" ? n.text : (n.content ?? []).map(flat).join(""));
    expect(flat(after.content)).toBe(flat(before.content));
    expect(await nVersions(x.id)).toBe(nv);
    // the giver reads the same comment and the mark
    const l = (await call("userA1")("workspace.comment.list", { object_type: "task", object_id: x.id })).items;
    expect(l[0]).toMatchObject({ id: c.id, anchor_state: "ok" });
  });

  it("the giver comments on the Result written by the receiver", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    const res = "Đã đạt 90% chỉ tiêu";
    await save("userA2", x.id, "result", doc(res), res);
    const v = (await row(x.id, "result")).version;
    const c = await call("userA1")("workspace.comment.create", { object_type: "task", object_id: x.id, body: "Số này lấy ở đâu?", anchor_range: { region: "result", from: 1 + res.indexOf("90%"), to: 1 + res.indexOf("90%") + 3, quote: "90%", content_version: v } });
    expect(c.anchor_state).toBe("ok");
    expect((await row(x.id, "result")).version).toBe(v + 1);
  });

  it("a stale version is a conflict, a wrong range or quote is refused, a reply or both anchors too; a refused comment leaves no mark", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    await save("userA1", x.id, "description", doc(text), text);
    const v = (await row(x.id, "description")).version;
    const base = { object_type: "task", object_id: x.id, body: "Hỏi" };
    const ok = { region: "description", ...at("thứ sáu"), quote: "thứ sáu", content_version: v };
    const stale = await fails(call("userA2")("workspace.comment.create", { ...base, anchor_range: { ...ok, content_version: v - 1 } }));
    expect(stale.code).toBe("conflict");
    expect(stale.details).toMatchObject({ current_version: v });
    expect((await fails(call("userA2")("workspace.comment.create", { ...base, anchor_range: { ...ok, quote: "hạn nộp" } }))).details.reason).toBe("anchor_range_invalid");
    expect((await fails(call("userA2")("workspace.comment.create", { ...base, anchor_range: { ...ok, to: 9999 } }))).details.reason).toBe("anchor_range_invalid");
    expect((await fails(call("userA2")("workspace.comment.create", { ...base, anchor_range: { ...ok, region: "note" } }))).details.reason).toBe("anchor_region_invalid");
    // a mention of someone who does not see the task refuses the comment, and no mark stays
    expect((await fails(call("userA2")("workspace.comment.create", { ...base, mentions: [org.userB1.id], anchor_range: ok }))).details.reason).toBe("mention_cannot_see");
    const first = await call("userA2")("workspace.comment.create", { ...base, anchor_range: ok });
    expect((await row(x.id, "description")).version).toBe(v + 1);
    expect((await fails(call("userA2")("workspace.comment.create", { ...base, parent_id: first.id, anchor_range: { ...ok, content_version: v + 1 } }))).details.reason).toBe("anchor_on_reply");
    expect((await fails(call("userA2")("workspace.comment.create", { ...base, anchor: { region: "description", mark_id: first.anchor.mark_id, quote: "thứ sáu" }, anchor_range: { ...ok, content_version: v + 1 } }))).details.reason).toBe("anchor_both");
    expect((await row(x.id, "description")).version).toBe(v + 1);
    expect(collectAnchors((await row(x.id, "description")).content).size).toBe(1);
  });

  it("who does not see the task cannot comment on it or change its content", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    await save("userA1", x.id, "description", doc(text), text);
    const v = (await row(x.id, "description")).version;
    const e = await fails(call("userB1")("workspace.comment.create", { object_type: "task", object_id: x.id, body: "Xin chào", anchor_range: { region: "description", ...at("hạn nộp"), quote: "hạn nộp", content_version: v } }));
    expect(e.code).toBe("not_found");
    expect((await row(x.id, "description")).version).toBe(v);
  });

  it("the note of a list: a follower who cannot edit it still comments on a piece", async () => {
    const l = await call("userA1")("workspace.list.create", { name: uniq("Demo HRM") });
    await call("userA1")("workspace.list.member.set", { id: l.id, user_id: org.userA2.id, role: "follower" });
    const note = "Quy trình duyệt hai bước";
    await call("userA1")("workspace.list.note.set", { id: l.id, version: (await call("userA1")("workspace.list.get", { id: l.id })).version, note: doc(note) });
    const g = await call("userA2")("workspace.list.get", { id: l.id });
    expect((await fails(call("userA2")("workspace.list.note.set", { id: l.id, version: g.version, note: doc("x") }))).details.reason).toBe("edit_notes_off");
    const from = 1 + note.indexOf("duyệt hai bước");
    const range = { region: "note", from, to: from + "duyệt hai bước".length, quote: "duyệt hai bước", content_version: g.version };
    expect((await fails(call("userA2")("workspace.comment.create", { object_type: "list", object_id: l.id, body: "Cũ", anchor_range: { ...range, content_version: g.version - 1 } }))).code).toBe("conflict");
    const c = await call("userA2")("workspace.comment.create", { object_type: "list", object_id: l.id, body: "Hai bước là gì?", anchor_range: range });
    expect(c.anchor_state).toBe("ok");
    const after = await call("userA1")("workspace.list.get", { id: l.id });
    expect(after.version).toBe(g.version + 1);
    expect(collectAnchors(after.note).get(c.anchor.mark_id)).toBe("duyệt hai bước");
    expect((await versions("userA1", l.id, "note", "list")).length).toBe(1);
    expect((await fails(call("userB1")("workspace.comment.create", { object_type: "list", object_id: l.id, body: "x", anchor_range: { ...range, content_version: after.version } }))).code).toBe("not_found");
  });

  it("addAnchorMark counts positions like the editor: across blocks, around a mention, splitting marked text; the words never change", () => {
    const m = { type: "mention", attrs: { id: "u1", label: "An" } };
    const src = d(para(txt("Chào "), m, txt(" xem kế hoạch")), para({ type: "text", text: "Tháng mười", marks: [{ type: "bold" }] }));
    const flat = (n: Any): string => (typeof n.text === "string" ? n.text : (n.content ?? []).map(flat).join(""));
    // "Chào " = 1..6, mention = 6..7, " xem kế hoạch" = 7..20, paragraph end 20, next paragraph opens at 21, text from 22
    const one = addAnchorMark(src, 8, 11, "xem", "mk000001") as Any;
    expect(one.content[0].content.map((n: Any) => n.text ?? n.type)).toEqual(["Chào ", "mention", " ", "xem", " kế hoạch"]);
    expect(one.content[0].content[3].marks).toEqual([{ type: "commentAnchor", attrs: { id: "mk000001" } }]);
    expect(flat(one)).toBe(flat(src));
    const across = addAnchorMark(src, 15, 27, "hoạch Tháng", "mk000002") as Any;
    expect(collectAnchors(across).get("mk000002")).toBe("hoạch Tháng");
    expect(across.content[1].content[0].marks).toEqual([{ type: "bold" }, { type: "commentAnchor", attrs: { id: "mk000002" } }]);
    expect(addAnchorMark(src, 8, 11, "kế", "mk000003")).toBeNull();
    expect(addAnchorMark(src, 6, 7, "An", "mk000004")).toBeNull();
    expect(addAnchorMark(src, 15, 9999, "hoạch Tháng", "mk000005")).toBeNull();
    expect(src.content[0].content).toHaveLength(3);
  });
});
