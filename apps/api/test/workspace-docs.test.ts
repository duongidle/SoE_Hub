import JSZip from "jszip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { drainTexts } from "../src/modules/system/file-docs";
import { as, fails } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { makeList } from "./workspace-helpers";

/** Stage 10Q-A: file versions and text (Module 0), the Documents of a list, the rights of each document (design module10 2.5). Invented data only. */
let t: TestApp;
let org: Org;
type Who = "mgrA" | "mgrB" | "leaderA" | "userA1" | "userA2" | "userB1" | "admin";
const call = (w: Who) => as(t, org[w].id);
/* eslint-disable @typescript-eslint/no-explicit-any */
beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
});
afterAll(async () => {
  await t.close();
});

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const uniq = (s: string) => s + " " + Math.random().toString(36).slice(2, 8);

async function upload(w: Who, body: string | Buffer, name = "bao-cao.txt", type = "text/plain"): Promise<string> {
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const { file, upload: up } = await call(w)("file.upload.init", { filename: name, content_type: type, size_bytes: bytes.length });
  const u = new URL(up.url);
  const put = await t.app.inject({ method: "PUT", url: u.pathname + u.search, headers: up.headers, payload: bytes });
  expect(put.statusCode).toBe(204);
  await call(w)("file.upload.complete", { id: file.id });
  return file.id;
}
async function docx(text: string): Promise<Buffer> {
  const z = new JSZip();
  z.file("word/document.xml", "<w:document><w:body><w:p><w:r><w:t>" + text + "</w:t></w:r></w:p></w:body></w:document>");
  return z.generateAsync({ type: "nodebuffer" });
}
const drain = () => drainTexts(t.c.db.db, t.c.storage);
const list = (w: Who, listId: string, o: Record<string, unknown> = {}) => call(w)("workspace.doc.list", { list_id: listId, ...o });
const ids = (r: { items: { id: string }[] }) => r.items.map((x) => x.id);
const mkTask = (w: Who, listId: string | null, o: Record<string, unknown> = {}): Promise<any> =>
  call(w)("workspace.task.create", { name: uniq("Việc tài liệu"), assignee_id: org[w].id, ...(listId ? { list_id: listId } : {}), ...o });
async function fileDocOf(docId: string): Promise<string | null> {
  return ((await t.c.db.db.execute(sql`SELECT file_doc_id FROM ws_list_docs WHERE /*scope:system*/ id = ${docId}::uuid`)).rows[0] as { file_doc_id: string } | undefined)?.file_doc_id ?? null;
}

/** A team list of tree A: userA1 manages, userA2 is a member, leaderA follows. */
const teamList = () =>
  makeList(t, { ownerId: org.userA1.id, treeId: org.mgrA.id, members: [{ userId: org.userA1.id, role: "manager" }, { userId: org.userA2.id, role: "member" }, { userId: org.leaderA.id, role: "follower" }] });

describe("versions of a document (Module 0 mục 15)", () => {
  it("a new version keeps the old ones; a restore moves the version in force back; old versions are deleted one by one; quota counts them", async () => {
    const L = await teamList();
    const f1 = await upload("userA1", "bản một", "bang-gia.txt");
    const d = await call("userA1")("workspace.doc.create", { list_id: L, file_id: f1 });
    expect(d).toMatchObject({ name: "bang-gia.txt", version: 1, version_count: 1, source: "upload", can: { edit: true, download: true, new_version: true, delete: true } });
    // a member adds a version by default (design 2.5), the follower may not
    const f2 = await upload("userA2", "bản hai dài hơn", "bang-gia-v2.txt");
    const v2 = await call("userA2")("workspace.doc.version.add", { id: d.id, file_id: f2, note: "Cập nhật đơn giá" });
    expect(v2).toMatchObject({ version: 2, version_count: 2, filename: "bang-gia-v2.txt", name: "bang-gia.txt" });
    expect(v2.versions.map((x: any) => [x.version, x.note, x.is_current, x.uploaded_by])).toEqual([[2, "Cập nhật đơn giá", true, org.userA2.id], [1, null, false, org.userA1.id]]);
    const f3 = await upload("userA1", "x", "x.txt");
    expect((await fails(call("leaderA")("workspace.doc.version.add", { id: d.id, file_id: f3 }))).details.reason).toBe("doc_version_forbidden");
    // the file of a document cannot be put on another one
    expect((await fails(call("userA2")("workspace.doc.version.add", { id: d.id, file_id: f2 }))).details.reason).toBe("attachment_invalid");
    // the size of every version stays in the quota of the one who uploaded it
    const used = async (w: Who) => Number((await t.c.db.db.execute(sql`SELECT coalesce(sum(size_bytes), 0)::float8 AS n FROM files WHERE /*scope:system*/ owner_id = ${org[w].id}::uuid AND deleted_at IS NULL`)).rows[0]!.n);
    const before = await used("userA2");
    expect(before).toBeGreaterThanOrEqual(Buffer.byteLength("bản hai dài hơn"));
    // restore version 1: it is the one in force again, version 2 is kept
    const r = await call("userA1")("workspace.doc.version.restore", { id: d.id, version_no: 1 });
    expect(r).toMatchObject({ version: 1, filename: "bang-gia.txt", version_count: 2 });
    expect((await fails(call("userA1")("workspace.doc.version.restore", { id: d.id, version_no: 1 }))).details.reason).toBe("already_current");
    expect((await fails(call("userA2")("workspace.doc.version.restore", { id: d.id, version_no: 2 }))).details.reason).toBe("doc_edit_forbidden");
    // the version in force cannot be deleted; an old one goes to the trash and leaves the quota
    expect((await fails(call("userA1")("workspace.doc.version.delete", { id: d.id, version_no: 1 }))).details.reason).toBe("current_version");
    const after = await call("userA1")("workspace.doc.version.delete", { id: d.id, version_no: 2 });
    expect(after.version_count).toBe(1);
    expect(await used("userA2")).toBeLessThan(before);
    // a new version is numbered after the highest ever given: numbers are not reused
    const f4 = await upload("userA1", "bản ba", "bang-gia-v3.txt");
    expect((await call("userA1")("workspace.doc.version.add", { id: d.id, file_id: f4 })).version).toBe(3);
    // deleting the document sends every version to the trash
    const fd = await fileDocOf(d.id);
    await call("userA1")("workspace.doc.delete", { id: d.id });
    expect(ids(await list("userA1", L))).not.toContain(d.id);
    const left = (await t.c.db.db.execute(sql`SELECT count(*)::int AS n FROM files WHERE /*scope:system*/ doc_id = ${fd}::uuid AND deleted_at IS NULL`)).rows[0] as { n: number };
    expect(left.n).toBe(0);
  });
});

describe("text of files, searched without accents", () => {
  it("the worker takes the text out of each type; the state is kept; a damaged file is recorded as failed, not dropped", async () => {
    const L = await teamList();
    const a = await call("userA1")("workspace.doc.create", { list_id: L, file_id: await upload("userA1", await docx("Điều khoản thanh toán đợt hai"), "hop-dong.docx", DOCX) });
    const img = await call("userA1")("workspace.doc.create", { list_id: L, file_id: await upload("userA1", Buffer.from([137, 80, 78, 71]), "logo.png", "image/png") });
    const bad = await call("userA1")("workspace.doc.create", { list_id: L, file_id: await upload("userA1", "không phải file docx", "hong.docx", DOCX) });
    expect((await call("userA1")("workspace.doc.get", { id: a.id })).text).toEqual({ status: "pending", truncated: false });
    expect((await call("userA1")("workspace.doc.get", { id: img.id })).text).toEqual({ status: "skipped", truncated: false });
    await drain();
    expect((await call("userA1")("workspace.doc.get", { id: a.id })).text).toEqual({ status: "done", truncated: false });
    const failed = await t.c.db.db.execute(sql`SELECT t.status, t.attempts, t.error FROM file_texts t JOIN files f ON f.id = t.file_id /*scope:system*/ WHERE f.doc_id = ${(await fileDocOf(bad.id))!}::uuid`);
    expect(failed.rows[0]).toMatchObject({ status: "failed", attempts: 3 });
    expect((failed.rows[0] as any).error).toBeTruthy();
    // the view of a blocked person: an office file as text
    const v = await call("userA1")("workspace.doc.view", { id: a.id });
    expect(v).toMatchObject({ mode: "text", text: "Điều khoản thanh toán đợt hai", text_status: "done" });
    expect((await call("userA1")("workspace.doc.view", { id: img.id })).mode).toBe("inline");
  });

  it("retry: a failed text goes back in the queue by whoever may edit the document; nothing else does", async () => {
    const L = await teamList();
    const bad = await call("userA1")("workspace.doc.create", { list_id: L, file_id: await upload("userA1", "không phải file docx", "hong2.docx", DOCX) });
    const ok = await call("userA1")("workspace.doc.create", { list_id: L, file_id: await upload("userA1", await docx("Nội dung ổn"), "on.docx", DOCX) });
    await drain();
    expect((await call("userA1")("workspace.doc.get", { id: bad.id })).text.status).toBe("failed");
    // only a failed text can be retried; a follower cannot edit
    expect((await fails(call("userA1")("workspace.doc.text.retry", { id: ok.id }))).details.reason).toBe("text_not_failed");
    expect((await fails(call("leaderA")("workspace.doc.text.retry", { id: bad.id }))).details.reason).toBe("doc_edit_forbidden");
    const r = await call("userA1")("workspace.doc.text.retry", { id: bad.id });
    expect(r.text).toEqual({ status: "pending", truncated: false });
    const row = await t.c.db.db.execute(sql`SELECT t.attempts, t.error FROM file_texts t JOIN files f ON f.id = t.file_id /*scope:system*/ WHERE f.doc_id = ${(await fileDocOf(bad.id))!}::uuid`);
    expect(row.rows[0]).toMatchObject({ attempts: 0, error: null });
    // the worker tries again and, the file still being damaged, records the failure again
    await drain();
    expect((await call("userA1")("workspace.doc.get", { id: bad.id })).text.status).toBe("failed");
  });

  it("finds by name (no accents, any case, a slip of a key), then by note, then by the words inside the file; names rank first; a snippet shows the words", async () => {
    const L = await teamList();
    const tag = Math.random().toString(36).slice(2, 7);
    const byName = await call("userA1")("workspace.doc.create", { list_id: L, file_id: await upload("userA1", "nội dung khác hẳn", "Biên bản thanh toán " + tag + ".txt"), note: "Ghi chú: gửi kế toán" });
    const byText = await call("userA1")("workspace.doc.create", { list_id: L, file_id: await upload("userA1", await docx("Bảng kê thanh toán " + tag + " của quý ba"), "ke-hoach.docx", DOCX) });
    await drain();
    const s1 = await call("userA2")("workspace.doc.search", { q: "THANH TOAN " + tag });
    expect(ids(s1)).toEqual([byName.id, byText.id]);
    expect(s1.items.map((x: any) => x.match)).toEqual(["name", "content"]);
    expect(s1.items[1].snippet).toContain("«thanh»");
    // a slip of a key still finds the name
    expect(ids(await call("userA2")("workspace.doc.search", { q: "Bien ban thamh " + tag }))).toContain(byName.id);
    expect(ids(await call("userA2")("workspace.doc.search", { q: "bien ban tooan " + tag }))).toContain(byName.id);
    expect(ids(await call("userA2")("workspace.doc.search", { q: "bien ban xyzzy " + tag }))).toEqual([]);
    // the note
    const n = await call("userA2")("workspace.doc.search", { q: "ke toan gui" });
    expect(n.items.find((x: any) => x.id === byName.id)?.match).toBe("note");
    // only the version in force is searched
    const v2 = await upload("userA1", await docx("Nội dung mới hoàn toàn " + tag + " zebra"), "ke-hoach-v2.docx", DOCX);
    await call("userA1")("workspace.doc.version.add", { id: byText.id, file_id: v2 });
    await drain();
    expect(ids(await call("userA1")("workspace.doc.search", { q: "zebra " + tag }))).toEqual([byText.id]);
    await call("userA1")("workspace.doc.version.restore", { id: byText.id, version_no: 1 });
    expect(ids(await call("userA1")("workspace.doc.search", { q: "zebra " + tag }))).toEqual([]);
    expect(ids(await call("userA1")("workspace.doc.search", { q: "bang ke " + tag }))).toEqual([byText.id]);
    // an empty query is refused
    expect((await fails(call("userA1")("workspace.doc.search", { q: "  ,, " }))).code).toBe("validation_error");
  });

  it("a link to Google Drive is found by its name and note only, never by the web address", async () => {
    const L = await teamList();
    const tag = Math.random().toString(36).slice(2, 7);
    const link = await call("userA2")("workspace.doc.link.create", { list_id: L, url: "https://docs.google.com/document/d/abc" + tag + "/edit", name: "Kế hoạch quý " + tag, note: "bản nháp của Lan" });
    expect(link).toMatchObject({ kind: "drive", version: null, version_count: 0, can: { download: false } });
    expect((await fails(call("userA2")("workspace.doc.link.create", { list_id: L, url: "https://evil.example.com/x", name: "x" }))).details.reason).toBe("not_drive_link");
    expect((await fails(call("userA2")("workspace.doc.link.create", { list_id: L, url: "http://docs.google.com/x", name: "x" }))).details.reason).toBe("not_drive_link");
    expect(ids(await call("userA1")("workspace.doc.search", { q: "ke hoach quy " + tag }))).toEqual([link.id]);
    expect(ids(await call("userA1")("workspace.doc.search", { q: "nhap cua lan" }))).toContain(link.id);
    expect(ids(await call("userA1")("workspace.doc.search", { q: "abc" + tag }))).toEqual([]);
    expect(await call("userA1")("workspace.doc.view", { id: link.id })).toMatchObject({ mode: "link", url: expect.stringContaining("docs.google.com") });
    expect((await fails(call("userA1")("workspace.doc.download", { id: link.id }))).details.reason).toBe("drive_no_download");
  });
});

describe("documents gathered from the attachments of tasks", () => {
  it("a file attached to a task of a list is a document of that list (and not before the task has a list); it follows the task; a cancelled task keeps it; taking the file off removes it", async () => {
    const L = await teamList();
    const L2 = await makeList(t, { ownerId: org.userA1.id, treeId: org.mgrA.id, members: [{ userId: org.userA1.id, role: "manager" }] });
    const x = await mkTask("userA1", null);
    const f = await upload("userA1", "đính kèm của việc", "phu-luc.txt");
    await call("userA1")("workspace.task.attachment.add", { id: x.id, file_id: f, region: "description" });
    expect((await list("userA1", L)).items).toHaveLength(0);
    // the task is given a list: the document appears there, with its task as the source
    await call("userA1")("workspace.task.update", { id: x.id, list_id: L, version: x.version });
    const got = (await list("userA1", L)).items;
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ name: "phu-luc.txt", source: "task", region: "description", version: 1, task: { id: x.id, name: x.name } });
    // the member sees it too (the task is public), the task detail shows the document and its version
    expect(ids(await list("userA2", L))).toEqual([got[0].id]);
    expect((await call("userA1")("workspace.task.get", { id: x.id })).attachments[0]).toMatchObject({ file_id: f, doc_id: got[0].id, version: 1, download_blocked: false });
    // a new version of the document is what the task serves from now on
    const f2 = await upload("userA1", "bản mới của phụ lục", "phu-luc-v2.txt");
    await call("userA1")("workspace.doc.version.add", { id: got[0].id, file_id: f2 });
    const att = (await call("userA1")("workspace.task.get", { id: x.id })).attachments[0];
    expect(att).toMatchObject({ file_id: f, filename: "phu-luc-v2.txt", version: 2 });
    const url = await call("userA2")("workspace.task.attachment.url", { id: x.id, file_id: f });
    expect(decodeURIComponent(url.url)).toContain("phu-luc-v2.txt");
    // the task moves to another list: the documents move with it
    const cur = await call("userA1")("workspace.task.get", { id: x.id });
    await call("userA1")("workspace.task.update", { id: x.id, list_id: L2, version: cur.version });
    expect((await list("userA1", L)).items).toHaveLength(0);
    expect(ids(await list("userA1", L2))).toEqual([got[0].id]);
    // a cancelled task does not take its documents away
    const c2 = await call("userA1")("workspace.task.get", { id: x.id });
    await call("userA1")("workspace.task.cancel", { id: x.id, reason: "Huỷ để thử", version: c2.version });
    expect(ids(await list("userA1", L2))).toEqual([got[0].id]);
    // filters
    expect((await list("userA1", L2, { source: "upload" })).items).toHaveLength(0);
    expect((await list("userA1", L2, { task_id: x.id })).items).toHaveLength(1);
    expect((await list("userA1", L2, { uploader_id: org.userA2.id })).items).toHaveLength(0);
    expect((await list("userA1", L2, { kind: "drive" })).items).toHaveLength(0);
    expect((await list("userA1", L2, { from: "2999-01-01" })).items).toHaveLength(0);
    // taking the file off a task: the document leaves the list, and the file can be attached again
    const y = await mkTask("userA1", L2);
    const fy = await upload("userA1", "tạm", "tam.txt");
    await call("userA1")("workspace.task.attachment.add", { id: y.id, file_id: fy, region: "description" });
    expect((await list("userA1", L2)).items).toHaveLength(2);
    await call("userA1")("workspace.task.attachment.remove", { id: y.id, file_id: fy });
    expect((await list("userA1", L2)).items).toHaveLength(1);
    await call("userA1")("workspace.task.attachment.add", { id: y.id, file_id: fy, region: "description" });
    expect((await list("userA1", L2)).items).toHaveLength(2);
  });

  it("a person who cannot open the list cannot list its documents", async () => {
    const L = await teamList();
    expect((await fails(list("userB1", L))).code).toBe("not_found");
  });
});

describe("rights of one document", () => {
  async function docIn(L: string, w: Who = "userA1", name = "tai-lieu.txt") {
    return call(w)("workspace.doc.create", { list_id: L, file_id: await upload(w, uniq("nội dung"), name) });
  }

  it("hidden from a person: they see it nowhere, even though they open the list; the uploader and the list manager cannot be hidden", async () => {
    const L = await teamList();
    const d = await docIn(L, "userA1", "ke-hoach-mat.txt");
    expect(ids(await list("userA2", L))).toContain(d.id);
    const x = await mkTask("userA1", L);
    const fa = await upload("userA1", "gắn vào việc", "gan-viec.txt");
    await call("userA1")("workspace.task.attachment.add", { id: x.id, file_id: fa, region: "description" });
    const td = (await list("userA1", L, { task_id: x.id })).items[0];
    await call("userA1")("workspace.doc.perms.set", { id: td.id, hidden: [org.userA2.id] });
    // the list, the search, the detail and the view
    expect(ids(await list("userA2", L))).not.toContain(td.id);
    expect(ids(await call("userA2")("workspace.doc.search", { q: "gan viec" }))).not.toContain(td.id);
    expect((await fails(call("userA2")("workspace.doc.get", { id: td.id }))).code).toBe("not_found");
    expect((await fails(call("userA2")("workspace.doc.view", { id: td.id }))).code).toBe("not_found");
    // the task shows no such attachment to them, and the file's own link is closed too (the detour through the task)
    expect((await call("userA2")("workspace.task.get", { id: x.id })).attachments).toHaveLength(0);
    expect((await fails(call("userA2")("workspace.task.attachment.url", { id: x.id, file_id: fa }))).code).toBe("not_found");
    expect((await call("userA1")("workspace.task.get", { id: x.id })).attachments).toHaveLength(1);
    // the Ctrl+K source
    expect((await call("userA2")("workspace.search", { q: "gan viec", groups: "docs" })).docs).toHaveLength(0);
    expect((await call("userA1")("workspace.search", { q: "gan viec", groups: "docs" })).docs.map((z: any) => z.id)).toEqual([td.id]);
    // the one who uploaded and the one who manages the list cannot be hidden
    expect((await fails(call("userA1")("workspace.doc.perms.set", { id: d.id, hidden: [org.userA1.id] }))).details.reason).toBe("cannot_hide");
    const dB = await docIn(L, "userA2", "cua-a2.txt");
    expect((await fails(call("userA2")("workspace.doc.perms.set", { id: dB.id, hidden: [org.userA1.id] }))).details.reason).toBe("cannot_hide");
    // someone who cannot set the rights
    expect((await fails(call("userA2")("workspace.doc.perms.set", { id: d.id, hidden: [org.leaderA.id] }))).details.reason).toBe("doc_perms_forbidden");
    // the uploader and the manager still see what is hidden from others
    expect((await call("userA2")("workspace.doc.get", { id: dB.id })).can.set_perms).toBe(true);
    expect(ids(await list("userA1", L))).toContain(dB.id);
    // the hide is lifted by setting the list again
    await call("userA1")("workspace.doc.perms.set", { id: td.id, hidden: [] });
    expect(ids(await list("userA2", L))).toContain(td.id);
  });

  it("a person outside the list (same tree) added to one document sees only that document; a person of the other tree cannot be added", async () => {
    const L = await makeList(t, { ownerId: org.userA1.id, treeId: org.mgrA.id, members: [{ userId: org.userA1.id, role: "manager" }] });
    const d = await call("userA1")("workspace.doc.create", { list_id: L, file_id: await upload("userA1", "riêng", "chi-chia-cho-a2.txt") });
    const other = await call("userA1")("workspace.doc.create", { list_id: L, file_id: await upload("userA1", "không chia", "khong-chia.txt") });
    expect((await fails(list("userA2", L))).code).toBe("not_found");
    expect((await fails(call("userA2")("workspace.doc.get", { id: d.id }))).code).toBe("not_found");
    expect((await fails(call("userA1")("workspace.doc.perms.set", { id: d.id, viewers: [org.userB1.id] }))).details.reason).toBe("person_not_allowed");
    const set = await call("userA1")("workspace.doc.perms.set", { id: d.id, viewers: [org.userA2.id] });
    expect(set.perms.viewers.map((x: any) => x.user_id)).toEqual([org.userA2.id]);
    // they see it, and read it, but not the list, not the other document, and cannot change it
    const got = await call("userA2")("workspace.doc.get", { id: d.id });
    expect(got).toMatchObject({ name: "chi-chia-cho-a2.txt", can: { edit: false, delete: false, set_perms: false, new_version: false, download: true }, perms: null });
    expect((await fails(call("userA2")("workspace.doc.get", { id: other.id }))).code).toBe("not_found");
    expect((await fails(list("userA2", L))).code).toBe("not_found");
    expect(ids(await call("userA2")("workspace.doc.search", { q: "chi chia cho" }))).toEqual([d.id]);
    expect((await call("userA2")("workspace.search", { q: "chi chia cho", groups: "docs" })).docs.map((z: any) => z.id)).toEqual([d.id]);
    expect((await call("userA2")("workspace.doc.download", { id: d.id })).filename).toBe("chi-chia-cho-a2.txt");
    expect((await fails(call("userA2")("workspace.doc.update", { id: d.id, name: "đổi" }))).details.reason).toBe("doc_edit_forbidden");
    // one person in one list only
    expect((await fails(call("userA1")("workspace.doc.perms.set", { id: d.id, viewers: [org.userA2.id], editors: [org.userA2.id] }))).details.reason).toBe("person_twice");
  });

  it("editors: named editors change the name and versions, and once there are editors members no longer add versions by default", async () => {
    const L = await teamList();
    const d = await docIn(L, "userA1", "dieu-chinh.txt");
    expect((await call("userA2")("workspace.doc.get", { id: d.id })).can).toMatchObject({ edit: false, new_version: true });
    await call("userA1")("workspace.doc.perms.set", { id: d.id, editors: [org.leaderA.id] });
    expect((await call("userA2")("workspace.doc.get", { id: d.id })).can).toMatchObject({ edit: false, new_version: false });
    expect((await fails(call("userA2")("workspace.doc.version.add", { id: d.id, file_id: await upload("userA2", "z", "z.txt") }))).details.reason).toBe("doc_version_forbidden");
    expect((await call("leaderA")("workspace.doc.update", { id: d.id, name: "Điều chỉnh (Leader sửa)", note: "ghi chú mới" })).name).toBe("Điều chỉnh (Leader sửa)");
    expect((await call("leaderA")("workspace.doc.version.add", { id: d.id, file_id: await upload("leaderA", "bản của leader", "l.txt") })).version).toBe(2);
    expect((await fails(call("leaderA")("workspace.doc.delete", { id: d.id }))).details.reason).toBe("doc_delete_forbidden");
  });

  it("block download: the person previews but has no download link, in any place the file shows (document, task attachment, comment, the file's own link)", async () => {
    const L = await teamList();
    const x = await mkTask("userA1", L);
    const f = await upload("userA1", "không được tải", "noi-bo.txt");
    await call("userA1")("workspace.task.attachment.add", { id: x.id, file_id: f, region: "description" });
    const d = (await list("userA1", L, { task_id: x.id })).items[0];
    const fb = await upload("userA1", Buffer.from("%PDF-1.4"), "xem-thoi.pdf", "application/pdf");
    const pdf = await call("userA1")("workspace.doc.create", { list_id: L, file_id: fb });
    for (const id of [d.id, pdf.id]) expect((await call("userA1")("workspace.doc.perms.set", { id, block_download: true })).block_download).toBe(true);
    // a blocked person: no download, but the view
    expect((await call("userA2")("workspace.doc.get", { id: d.id })).can.download).toBe(false);
    expect((await fails(call("userA2")("workspace.doc.download", { id: d.id }))).details.reason).toBe("download_blocked");
    expect((await call("userA2")("workspace.doc.view", { id: d.id })).mode).toBe("text");
    const pv = await call("userA2")("workspace.doc.view", { id: pdf.id });
    expect(pv.mode).toBe("inline");
    expect(pv.can_download).toBe(false);
    // the detour through the task
    expect((await fails(call("userA2")("workspace.task.attachment.url", { id: x.id, file_id: f }))).details.reason).toBe("download_blocked");
    expect((await call("userA2")("workspace.task.get", { id: x.id })).attachments[0]).toMatchObject({ download_blocked: true });
    // the detour through a comment that carries the same file (the owner may link her own file anywhere)
    const c = await call("userA1")("workspace.comment.create", { object_type: "task", object_id: x.id, body: "xem file", mentions: [], file_ids: [f] });
    expect((await fails(call("userA2")("workspace.comment.file.url", { id: c.id, file_id: f }))).details.reason).toBe("download_blocked");
    expect((await call("userA1")("workspace.comment.file.url", { id: c.id, file_id: f })).url).toBeTruthy();
    // Module 0's own link is the owner's alone
    expect((await fails(call("userA2")("file.download.url", { id: f }))).code).toBe("not_found");
    expect((await call("userA1")("file.download.url", { id: f })).url).toBeTruthy();
    // the uploader and the list manager download; another member does not
    const mine = await call("userA2")("workspace.doc.create", { list_id: L, file_id: await upload("userA2", "của a2", "cua-a2.txt") });
    await call("userA2")("workspace.doc.perms.set", { id: mine.id, block_download: true });
    expect((await call("userA2")("workspace.doc.download", { id: mine.id })).filename).toBe("cua-a2.txt");
    expect((await call("userA1")("workspace.doc.download", { id: mine.id })).filename).toBe("cua-a2.txt");
    expect((await fails(call("leaderA")("workspace.doc.download", { id: mine.id }))).details.reason).toBe("download_blocked");
    // the block lifted
    await call("userA1")("workspace.doc.perms.set", { id: d.id, block_download: false });
    expect((await call("userA2")("workspace.doc.download", { id: d.id })).filename).toBe("noi-bo.txt");
    expect((await call("userA2")("workspace.task.attachment.url", { id: x.id, file_id: f })).url).toBeTruthy();
  });

  it("the matrix of the list still decides the default: a role without the right to see documents sees none, a person added by hand does", async () => {
    const L = await teamList();
    const d = await docIn(L, "userA1", "ma-tran.txt");
    await call("userA1")("workspace.list.permission.set", { id: L, role: "follower", permission: "view_documents", allowed: false });
    expect(ids(await list("leaderA", L))).toEqual([]);
    expect((await fails(call("leaderA")("workspace.doc.get", { id: d.id }))).code).toBe("not_found");
    await call("userA1")("workspace.doc.perms.set", { id: d.id, viewers: [org.leaderA.id] });
    expect(ids(await list("leaderA", L))).toEqual([d.id]);
    // a follower has no right to upload by default
    expect((await fails(call("leaderA")("workspace.doc.create", { list_id: L, file_id: await upload("leaderA", "a", "a.txt") }))).details.reason).toBe("upload_forbidden");
    // the Manager of the tree sees every document of its lists
    expect(ids(await list("mgrA", L))).toContain(d.id);
  });

  it("a personal list: its documents are the owner's alone, no rights to set", async () => {
    const P = await makeList(t, { ownerId: org.userA1.id, treeId: org.mgrA.id, kind: "personal" });
    const d = await call("userA1")("workspace.doc.create", { list_id: P, file_id: await upload("userA1", "riêng tư", "rieng.txt") });
    expect((await fails(call("userA1")("workspace.doc.perms.set", { id: d.id, viewers: [org.userA2.id] }))).details.reason).toBe("personal_list");
    expect((await fails(call("mgrA")("workspace.doc.get", { id: d.id }))).code).toBe("not_found");
    expect(ids(await call("userA2")("workspace.doc.search", { q: "rieng" }))).not.toContain(d.id);
    expect(ids(await call("mgrA")("workspace.doc.search", { q: "rieng" }))).not.toContain(d.id);
  });
});

describe("search speed on a middling set", () => {
  it("5.000 documents: the search and the list answer from the indexes", async () => {
    const L = await teamList();
    await t.c.db.db.execute(sql`INSERT INTO ws_list_docs (id, list_id, kind, name, note, created_by, updated_by) /*scope:system*/
      SELECT gen_random_uuid(), ${L}::uuid, 'drive', 'Báo cáo tháng ' || g || ' khu vực ' || (g % 17), CASE WHEN g % 50 = 0 THEN 'ghi chú đặc biệt ' || g END, ${org.userA1.id}::uuid, ${org.userA1.id}::uuid
      FROM generate_series(1, 5000) g`);
    await t.c.db.db.execute(sql`ANALYZE ws_list_docs`);
    const hit = await call("userA2")("workspace.doc.search", { q: "bao cao thang 4321", limit: 20 });
    const all = await call("userA2")("workspace.doc.search", { q: "bao cao", limit: 20 });
    const listed = await list("userA2", L, { limit: 100 });
    expect(hit.items.map((x: any) => x.name)).toContain("Báo cáo tháng 4321 khu vực " + (4321 % 17));
    expect(all.items).toHaveLength(20);
    expect(listed.items).toHaveLength(100);
    expect(listed.total).toBe(5000);
    expect(listed.nextCursor).toEqual(expect.any(String));
  });

  it("pages by cursor with no cap: every document once, in order, the same total on each page, the last page has no cursor; a bad cursor is refused", async () => {
    const L = await teamList();
    await t.c.db.db.execute(sql`INSERT INTO ws_list_docs (id, list_id, kind, name, created_by, updated_by, updated_at) /*scope:system*/
      SELECT gen_random_uuid(), ${L}::uuid, 'drive', 'Tài liệu trang ' || g, ${org.userA1.id}::uuid, ${org.userA1.id}::uuid, now() - ((g / 3) || ' seconds')::interval
      FROM generate_series(1, 450) g`);
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const r: any = await list("userA2", L, { limit: 200, ...(cursor ? { cursor } : {}) });
      expect(r.total).toBe(450);
      seen.push(...ids(r));
      cursor = r.nextCursor ?? undefined;
      pages++;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(450);
    expect(seen).toHaveLength(450);
    const whole = ids(await list("userA2", L, { limit: 200 }));
    expect(seen.slice(0, 200)).toEqual(whole);
    expect((await fails(list("userA2", L, { cursor: "xx" }))).details.reason).toBe("bad_cursor");
  });
});
