import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { sweepRecurrences } from "../src/modules/workspace/recurrence";
import { as, fails, unlimit } from "./dh-helpers";
import { activeToken, seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** Stage 10H-A: custom fields in three regions (design module10 3.3, 3.5, 3.7, 3.8). Invented data only. Tree A: MgrA > LeaderA > UserA1, MgrA > UserA2. Tree B: MgrB, UserB1. */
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
const day = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
const mk = (w: Who, o: Record<string, unknown> = {}): Promise<Any> => call(w)("workspace.task.create", { name: "Soạn bản demo", ...o });
const get = (w: Who, id: string): Promise<Any> => call(w)("workspace.task.get", { id });
const field = (w: Who, listId: string | null, o: Record<string, unknown>): Promise<Any> => call(w)("workspace.field.create", { ...(listId ? { list_id: listId } : {}), region: "result", type: "text", name: uniq("Trường"), ...o });
const valueOf = async (w: Who, taskId: string, fieldId: string) => ((await get(w, taskId)).fields as Any[]).find((f) => f.id === fieldId);
const cf = (id: string) => "cf_" + id.replace(/-/g, "");
const ids = (r: Any) => (r.items as { id: string }[]).map((x) => x.id);
const rows = async (q: ReturnType<typeof sql>): Promise<Any[]> => (await t.c.db.db.execute(q)).rows as Any[];

/** A list of tree A: UserA1 manages it; UserA2 and LeaderA are members. */
async function newList(approval: "required" | "none" = "required"): Promise<string> {
  const l = await call("userA1")("workspace.list.create", { name: uniq("Demo HRM"), approval });
  await call("userA1")("workspace.list.member.set", { id: l.id, user_id: org.userA2.id, role: "member" });
  await call("userA1")("workspace.list.member.set", { id: l.id, user_id: org.leaderA.id, role: "member" });
  return l.id;
}

describe("definitions: who, which types, names", () => {
  it("the list manager and the Manager of the tree define; a member, an outsider and the wrong tree cannot", async () => {
    const list = await newList();
    const a = await field("userA1", list, { name: "Link bản demo", type: "url", required: true });
    expect(a).toMatchObject({ list_id: list, region: "result", type: "url", required: true, hidden: false });
    expect((await field("mgrA", list, { name: "Ghi chú", type: "long_text", region: "description" })).region).toBe("description");
    expect((await fails(field("userA2", list, {}))).code).toBe("forbidden");
    expect((await fails(field("leaderA", list, {}))).code).toBe("forbidden");
    expect((await fails(field("userB1", list, {}))).code).toBe("not_found");
    expect((await fails(call("userB1")("workspace.field.update", { id: a.id, name: "X" }))).code).toBe("not_found");
    expect((await fails(call("userA2")("workspace.field.hide", { id: a.id, hidden: true }))).code).toBe("forbidden");
    expect((await call("userA2")("workspace.field.list", { list_id: list })).items.map((x: Any) => x.name)).toEqual(["Ghi chú", "Link bản demo"]);
    expect((await fails(call("userB1")("workspace.field.list", { list_id: list }))).code).toBe("not_found");
  });

  it("only the types of Module 2 groups Basic, Select, Contact, File; names are unique without case and accents", async () => {
    const list = await newList();
    for (const type of ["relation", "lookup", "rollup", "formula", "auto_number", "created_time", "nope"]) {
      expect((await fails(field("userA1", list, { type }))).details.reason, type).toBe("field_type_not_allowed");
    }
    for (const type of ["text", "long_text", "number", "currency", "percent", "date", "datetime", "checkbox", "rating", "email", "phone", "url", "user", "attachment"]) {
      expect((await field("userA1", list, { type })).type).toBe(type);
    }
    expect((await field("userA1", list, { type: "single_select", config: { options: [{ name: "A" }, { name: "B" }] } })).config.options).toHaveLength(2);
    expect((await fails(field("userA1", list, { type: "single_select", config: { options: [{ name: "A" }, { name: "a" }] } }))).code).toBe("validation_error");
    const f = await field("userA1", list, { name: "Điểm chất lượng", region: "review", type: "rating" });
    expect((await fails(field("userA1", list, { name: "diem chat luong " }))).details.reason).toBe("field_name_taken");
    const other = await newList();
    expect((await field("userA1", other, { name: "Điểm chất lượng", region: "review", type: "rating" })).id).not.toBe(f.id);
    expect((await fails(field("userA1", list, { type: "user", default_value: org.userA2.id }))).details.reason).toBe("default_not_supported");
    expect((await fails(field("userA1", list, { type: "number", default_value: "abc" }))).details.reason).toBe("field_value_invalid");
  });

  it("rename, hint, required, options; the order needs every field", async () => {
    const list = await newList();
    const a = await field("userA1", list, { name: "Khách hàng", type: "single_select", region: "description", config: { options: [{ name: "VNG" }, { name: "FPT" }] } });
    const b = await field("userA1", list, { name: "Số giờ", type: "number", region: "description" });
    const upd = await call("userA1")("workspace.field.update", { id: a.id, name: "Tên khách", hint: "Chọn một", required: true, config: { options: [...a.config.options, { name: "Viettel" }] } });
    expect(upd).toMatchObject({ name: "Tên khách", hint: "Chọn một", required: true, region: "description", type: "single_select", version: 2 });
    expect(upd.config.options.map((o: Any) => o.id).slice(0, 2)).toEqual(a.config.options.map((o: Any) => o.id));
    expect((await fails(call("userA1")("workspace.field.update", { id: a.id, version: 1, name: "Lại" }))).code).toBe("conflict");
    await call("userA1")("workspace.field.reorder", { list_id: list, ids: [b.id, a.id] });
    expect((await call("userA1")("workspace.field.list", { list_id: list })).items.map((x: Any) => x.id)).toEqual([b.id, a.id]);
    expect((await fails(call("userA1")("workspace.field.reorder", { list_id: list, ids: [a.id] }))).details.reason).toBe("reorder_invalid");
  });
});

describe("values are checked by the column types of Module 2", () => {
  it("numbers, dates, options, people and links use the Datahub code; a wrong value saves nothing", async () => {
    const list = await newList();
    const num = await field("userA1", list, { name: "Số giờ", type: "number", region: "description" });
    const dat = await field("userA1", list, { name: "Ngày giao", type: "date", region: "description" });
    const sel = await field("userA1", list, { name: "Khách", type: "single_select", region: "description", config: { options: [{ name: "VNG" }, { name: "FPT" }] } });
    const mul = await field("userA1", list, { name: "Nhãn", type: "multi_select", region: "description", config: { options: [{ name: "Gấp" }, { name: "Dài" }] } });
    const usr = await field("userA1", list, { name: "Người liên quan", type: "user", region: "description" });
    const eml = await field("userA1", list, { name: "Email khách", type: "email", region: "description" });
    const chk = await field("userA1", list, { name: "Đã báo khách", type: "checkbox", region: "description" });
    const x = await mk("userA1", { assignee_id: org.userA2.id, list_id: list, due_date: day(5), priority: "high" });
    const set = (values: Record<string, unknown>) => call("userA1")("workspace.task.fields.set", { id: x.id, values });
    const r = await set({ [num.id]: "1,200.5", "ngay giao": "05/12/2026", Khách: "fpt", Nhãn: ["gấp", "Dài"], [usr.id]: org.userA2.id, "Email khách": "khach@example.com", "Đã báo khách": true });
    const by = (id: string) => r.fields.find((f: Any) => f.id === id);
    expect(by(num.id).value).toBe(1200.5);
    expect(by(dat.id).value).toBe("2026-12-05");
    expect(by(sel.id).value).toBe(sel.config.options[1].id);
    expect(by(sel.id).label).toBe("FPT");
    expect(by(mul.id).value).toEqual(mul.config.options.map((o: Any) => o.id));
    expect(by(mul.id).label).toEqual(["Gấp", "Dài"]);
    expect(by(usr.id).value).toBe(org.userA2.id);
    expect(by(eml.id).value).toBe("khach@example.com");
    expect(by(chk.id).value).toBe(true);
    expect(r.changed).toHaveLength(7);
    expect((await fails(set({ [num.id]: 9, "Email khách": "khong-phai-email" }))).details).toMatchObject({ reason: "field_value_invalid", field: "Email khách" });
    expect((await valueOf("userA1", x.id, num.id)).value).toBe(1200.5);
    expect((await fails(set({ [sel.id]: "Viettel" }))).details.reason).toBe("field_value_invalid");
    expect((await fails(set({ [dat.id]: "31/02/2026" }))).details.reason).toBe("field_value_invalid");
    expect((await fails(set({ [num.id]: "abc" }))).details.reason).toBe("field_value_invalid");
    expect((await fails(set({ [usr.id]: org.userB1.id }))).details.reason).toBe("person_not_allowed");
    expect((await fails(set({ "Không có trường này": 1 }))).details.reason).toBe("field_not_found");
    expect((await set({ [num.id]: "" })).changed).toHaveLength(1);
    expect((await set({ [num.id]: null })).changed).toHaveLength(0);
    expect((await valueOf("userA1", x.id, num.id)).value).toBeNull();
    const h = (await call("userA1")("workspace.task.history", { id: x.id })).items as Any[];
    const hn = h.filter((e) => e.field === "field:" + num.id);
    expect(hn.map((e) => [e.old, e.new])).toEqual([[null, 1200.5], [1200.5, null]]);
    expect(hn[0]).toMatchObject({ field_name: "Số giờ", field_type: "number" });
  });

  it("a file field takes only the writer's own finished files, and the file downloads from the task", async () => {
    const list = await newList("none");
    const att = await field("userA1", list, { name: "Bản demo", type: "attachment", region: "result" });
    const x = await mk("userA1", { assignee_id: org.userA2.id, list_id: list, due_date: day(5), priority: "high" });
    expect((await fails(call("userA2")("workspace.task.fields.set", { id: x.id, values: { [att.id]: [crypto.randomUUID()] } }))).details.reason).toBe("attachment_invalid");
    const bytes = Buffer.from("demo");
    const { file, upload: up } = await call("userA2")("file.upload.init", { filename: "demo.pdf", content_type: "application/pdf", size_bytes: bytes.length });
    const u = new URL(up.url);
    expect((await t.app.inject({ method: "PUT", url: u.pathname + u.search, headers: up.headers, payload: bytes })).statusCode).toBe(204);
    await call("userA2")("file.upload.complete", { id: file.id });
    expect((await fails(call("userA1")("workspace.task.fields.set", { id: x.id, values: { [att.id]: [file.id] } }))).details.reason).toBe("attachment_invalid");
    const ok = await call("userA2")("workspace.task.fields.set", { id: x.id, values: { [att.id]: [file.id] } });
    expect(ok.fields[0].value).toEqual([file.id]);
    expect(ok.fields[0].files).toEqual([{ id: file.id, filename: "demo.pdf", size_bytes: bytes.length }]);
    expect(((await get("userA1", x.id)).fields[0] as Any).files[0].filename).toBe("demo.pdf");
    expect((await call("userA1")("workspace.task.attachment.url", { id: x.id, file_id: file.id })).url).toBeTruthy();
    expect((await fails(call("userB1")("workspace.task.attachment.url", { id: x.id, file_id: file.id }))).code).toBe("not_found");
  });
});

describe("who fills which region", () => {
  it("Description: the giver's side; Result: receiver, followers and the giver's side; Review: only the current approver while the task waits", async () => {
    const list = await newList();
    const d = await field("userA1", list, { name: "Yêu cầu", region: "description" });
    const r = await field("userA1", list, { name: "Kết quả chính", region: "result" });
    const v = await field("userA1", list, { name: "Nhận xét", region: "review", type: "long_text" });
    const x = await mk("userA1", { assignee_id: org.userA2.id, list_id: list, due_date: day(5), priority: "high", watcher_ids: [org.leaderA.id] });
    const set = (w: Who, values: Record<string, unknown>) => call(w)("workspace.task.fields.set", { id: x.id, values });
    expect((await fails(set("userA2", { [d.id]: "xin lỗi" }))).details).toMatchObject({ reason: "field_forbidden", region: "description" });
    expect((await set("userA1", { [d.id]: "Làm gấp" })).fields.find((f: Any) => f.id === d.id).value).toBe("Làm gấp");
    expect((await set("mgrA", { [d.id]: "Sếp sửa" })).changed).toHaveLength(1);
    await set("userA2", { [r.id]: "xong phần 1" });
    await set("leaderA", { [r.id]: "bổ sung" });
    await set("userA1", { [r.id]: "giao diện" });
    // A list member who is neither the receiver nor a follower of THIS task does not fill its Result.
    const b = await mk("userA1", { assignee_id: org.userA2.id, list_id: list, due_date: day(5), priority: "high" });
    expect((await fails(call("leaderA")("workspace.task.fields.set", { id: b.id, values: { [r.id]: "không phải việc của tôi" } }))).details.reason).toBe("field_forbidden");
    expect((await fails(set("userA1", { [v.id]: "sớm quá" }))).details.reason).toBe("field_forbidden");
    await call("userA2")("workspace.task.complete", { id: x.id });
    expect((await get("userA1", x.id)).can).toMatchObject({ fill_review_fields: true, fill_result_fields: true, fill_description_fields: true });
    expect((await get("userA2", x.id)).can).toMatchObject({ fill_review_fields: false, fill_result_fields: true, fill_description_fields: false });
    expect((await fails(set("userA2", { [v.id]: "tự khen" }))).details.reason).toBe("field_forbidden");
    expect((await fails(set("leaderA", { [v.id]: "tôi không duyệt" }))).details.reason).toBe("field_forbidden");
    expect((await set("userA1", { [v.id]: "Tốt" })).fields.find((f: Any) => f.id === v.id)).toMatchObject({ value: "Tốt", round: 1, can_edit: true });
    expect((await valueOf("userA2", x.id, v.id)).value).toBe("Tốt");
    expect((await fails(call("userB1")("workspace.task.get", { id: x.id }))).code).toBe("not_found");
  });
});

describe("required fields block the step", () => {
  it("Báo xong: a missing Result field stops it and lists the field; giving it in the same call lets it through; self-assigned tasks too", async () => {
    const list = await newList();
    const link = await field("userA1", list, { name: "Link bản demo", type: "url", required: true });
    const hours = await field("userA1", list, { name: "Số giờ thực tế", type: "number", required: true });
    await field("userA1", list, { name: "Ghi chú", type: "long_text" });
    const x = await mk("userA1", { assignee_id: org.userA2.id, list_id: list, due_date: day(5), priority: "high" });
    const e = await fails(call("userA2")("workspace.task.complete", { id: x.id }));
    expect(e.code).toBe("validation_error");
    expect(e.details.reason).toBe("required_fields_missing");
    expect(e.details.fields.map((f: Any) => f.name)).toEqual(["Link bản demo", "Số giờ thực tế"]);
    expect((await get("userA2", x.id)).status).toBe("todo");
    const e2 = await fails(call("userA2")("workspace.task.complete", { id: x.id, fields: { [link.id]: "https://demo.example.com" } }));
    expect(e2.details.fields.map((f: Any) => f.name)).toEqual(["Số giờ thực tế"]);
    expect((await valueOf("userA2", x.id, link.id)).value).toBeNull();
    const r = await call("userA2")("workspace.task.complete", { id: x.id, fields: { [link.id]: "https://demo.example.com", "Số giờ thực tế": 3 } });
    expect(r.status).toBe("review");
    expect((await valueOf("userA1", x.id, hours.id)).value).toBe(3);
    const s = await mk("userA1", { assignee_id: org.userA1.id, list_id: list, due_date: day(5), priority: "high" });
    expect((await fails(call("userA1")("workspace.task.complete", { id: s.id }))).details.reason).toBe("required_fields_missing");
    await call("userA1")("workspace.task.fields.set", { id: s.id, values: { [link.id]: "https://x.example.com", [hours.id]: 1 } });
    expect((await call("userA1")("workspace.task.complete", { id: s.id })).status).toBe("done");
  });

  it("Duyệt and Trả lại: the required Review fields must be filled, in each chain separately", async () => {
    const list = await newList();
    const score = await field("userA1", list, { name: "Điểm chất lượng", region: "review", type: "single_select", required: true, config: { options: [{ name: "1" }, { name: "2" }, { name: "3" }] } });
    await field("userA1", list, { name: "Ghi chú duyệt", region: "review", type: "long_text" });
    const x = await mk("userA1", { assignee_id: org.userA2.id, list_id: list, due_date: day(5), priority: "high" });
    await call("userA2")("workspace.task.complete", { id: x.id });
    const decide = (o: Record<string, unknown>) => call("userA1")("workspace.task.approval.decide", { id: x.id, ...o });
    expect((await fails(decide({ decision: "approve" }))).details).toMatchObject({ reason: "required_fields_missing", region: "review", fields: [{ id: score.id, name: "Điểm chất lượng" }] });
    expect((await fails(decide({ decision: "return", note: "Làm lại" }))).details.reason).toBe("required_fields_missing");
    expect((await get("userA1", x.id)).status).toBe("review");
    expect((await decide({ decision: "return", note: "Làm lại", fields: { "Điểm chất lượng": "1" } })).status).toBe("doing");
    expect((await valueOf("userA1", x.id, score.id)).round).toBe(1);
    await call("userA2")("workspace.task.complete", { id: x.id });
    expect((await fails(decide({ decision: "approve" }))).details.reason).toBe("required_fields_missing");
    expect((await decide({ decision: "approve", fields: { [score.id]: "3", "Ghi chú duyệt": "Đạt" } })).status).toBe("done");
    const f = await valueOf("userA2", x.id, score.id);
    expect([f.round, f.label]).toEqual([2, "3"]);
    const vals = await rows(sql`SELECT round FROM ws_field_values WHERE /*scope:system*/ task_id = ${x.id}::uuid AND field_id = ${score.id}::uuid ORDER BY round`);
    expect(vals.map((r) => r.round)).toEqual([1, 2]);
  });

  it("a hidden field never blocks; its values stay and come back when it is shown again", async () => {
    const list = await newList();
    const need = await field("userA1", list, { name: "Biên bản", required: true });
    const x = await mk("userA1", { assignee_id: org.userA1.id, list_id: list, due_date: day(5), priority: "high" });
    const y = await mk("userA1", { assignee_id: org.userA1.id, list_id: list, due_date: day(5), priority: "high" });
    await call("userA1")("workspace.task.fields.set", { id: x.id, values: { [need.id]: "BB-01" } });
    expect((await fails(call("userA1")("workspace.task.complete", { id: y.id }))).details.reason).toBe("required_fields_missing");
    expect((await call("userA1")("workspace.field.hide", { id: need.id, hidden: true })).hidden).toBe(true);
    expect((await get("userA1", x.id)).fields).toEqual([]);
    expect((await call("userA1")("workspace.task.complete", { id: y.id })).status).toBe("done");
    expect((await call("userA1")("workspace.field.list", { list_id: list })).items).toEqual([]);
    expect((await call("userA1")("workspace.field.list", { list_id: list, include_hidden: true })).items).toHaveLength(1);
    const again = await field("userA1", list, { name: "Biên bản" });
    expect((await fails(call("userA1")("workspace.field.hide", { id: need.id, hidden: false }))).details.reason).toBe("field_name_taken");
    await call("userA1")("workspace.field.hide", { id: again.id, hidden: true });
    expect((await call("userA1")("workspace.field.hide", { id: need.id, hidden: false })).hidden).toBe(false);
    expect((await valueOf("userA1", x.id, need.id)).value).toBe("BB-01");
  });

  it("changing the definition does not touch done tasks", async () => {
    const list = await newList("none");
    const f = await field("userA1", list, { name: "Số giờ", type: "number", default_value: 2 });
    const x = await mk("userA1", { assignee_id: org.userA2.id, list_id: list, due_date: day(5), priority: "high" });
    expect((await valueOf("userA1", x.id, f.id)).value).toBe(2);
    await call("userA2")("workspace.task.fields.set", { id: x.id, values: { [f.id]: 4 } });
    await call("userA2")("workspace.task.complete", { id: x.id });
    const before = await get("userA1", x.id);
    expect(before.status).toBe("done");
    const added = await field("userA1", list, { name: "Biên bản", required: true, default_value: "mặc định" });
    await call("userA1")("workspace.field.update", { id: f.id, name: "Giờ làm", required: true, default_value: 8, config: {} });
    const after = await get("userA1", x.id);
    expect(after.status).toBe("done");
    expect(after.version).toBe(before.version);
    expect(after.fields.find((q: Any) => q.id === f.id)).toMatchObject({ name: "Giờ làm", value: 4 });
    expect(after.fields.find((q: Any) => q.id === added.id).value).toBeNull();
    const y = await mk("userA1", { assignee_id: org.userA2.id, list_id: list, due_date: day(5), priority: "high" });
    const fy = (await get("userA1", y.id)).fields;
    expect(fy.find((q: Any) => q.id === f.id).value).toBe(8);
    expect(fy.find((q: Any) => q.id === added.id).value).toBe("mặc định");
  });
});

describe("the default set of the tree, defaults and recurrence", () => {
  it("a task with no list uses the Manager's default set; only the Manager sets it; another tree has its own", async () => {
    const f = await call("mgrA")("workspace.field.create", { region: "description", type: "text", name: uniq("Nguồn yêu cầu") });
    expect(f.list_id).toBeNull();
    expect((await fails(call("leaderA")("workspace.field.create", { region: "result", type: "text", name: "Không được" }))).code).toBe("forbidden");
    expect((await call("userA2")("workspace.field.list", {})).items.map((x: Any) => x.id)).toContain(f.id);
    expect((await call("userB1")("workspace.field.list", {})).items.map((x: Any) => x.id)).not.toContain(f.id);
    const loose = await mk("userA1", { assignee_id: org.userA2.id });
    expect((await get("userA1", loose.id)).fields.map((q: Any) => q.id)).toContain(f.id);
    const list = await newList();
    const inList = await mk("userA1", { assignee_id: org.userA2.id, list_id: list });
    expect((await get("userA1", inList.id)).fields).toEqual([]);
    const all = (await call("mgrA")("workspace.field.list", {})).items.map((x: Any) => x.id);
    await call("mgrA")("workspace.field.reorder", { ids: [...all].reverse() });
    expect((await call("mgrA")("workspace.field.list", {})).items.map((x: Any) => x.id)).toEqual([...all].reverse());
    await call("mgrB")("workspace.field.create", { region: "result", type: "text", name: "Của cây B" });
    expect((await get("userA1", loose.id)).fields.map((q: Any) => q.name)).not.toContain("Của cây B");
  });

  it("a repeating task keeps the Description values and starts the Result and Review empty", async () => {
    const list = await newList("none");
    const d = await field("userA1", list, { name: "Khách hàng", region: "description" });
    const r = await field("userA1", list, { name: "Kết quả tuần", region: "result" });
    const x = await mk("userA1", { assignee_id: org.userA2.id, list_id: list, due_date: day(1), priority: "high", recurrence: { rule: { freq: "day", interval: 1 } } });
    await call("userA1")("workspace.task.fields.set", { id: x.id, values: { [d.id]: "VNG", [r.id]: "tuần 1" } });
    await call("userA2")("workspace.task.complete", { id: x.id });
    const nx = await rows(sql`SELECT id FROM ws_tasks WHERE /*scope:system*/ recurrence_id = (SELECT recurrence_id FROM ws_tasks WHERE id = ${x.id}::uuid) AND recurrence_seq = 2`);
    const next = nx[0].id as string;
    expect((await valueOf("userA1", next, d.id)).value).toBe("VNG");
    expect((await valueOf("userA1", next, r.id)).value).toBeNull();
    await sweepRecurrences(t.c.db.db, { userId: org.userA1.id, via: "worker" } as never);
    expect((await valueOf("userA1", next, d.id)).value).toBe("VNG");
  });
});

describe("filter, sort and group by a field, always inside what the caller sees", () => {
  it("the list filter and sort take cf_<id>; the task list can return the value; groups count by option", async () => {
    const list = await newList("none");
    const num = await field("userA1", list, { name: "Điểm", type: "number", region: "description" });
    const sel = await field("userA1", list, { name: "Khách", type: "single_select", region: "description", config: { options: [{ name: "VNG" }, { name: "FPT" }, { name: "Viettel" }] } });
    const mul = await field("userA1", list, { name: "Nhãn", type: "multi_select", region: "description", config: { options: [{ name: "Gấp" }, { name: "Dài" }] } });
    const mkv = async (name: string, n: number | null, s: string | null, m: string[] = []) => {
      const x = await mk("userA1", { name, assignee_id: org.userA2.id, list_id: list, due_date: day(5), priority: "high" });
      const values: Record<string, unknown> = {};
      if (n !== null) values[num.id] = n;
      if (s) values[sel.id] = s;
      if (m.length) values[mul.id] = m;
      if (Object.keys(values).length) await call("userA1")("workspace.task.fields.set", { id: x.id, values });
      return x.id as string;
    };
    const a = await mkv("A", 30, "VNG", ["Gấp"]);
    const b = await mkv("B", 10, "FPT", ["Gấp", "Dài"]);
    const c = await mkv("C", 20, "VNG");
    const d = await mkv("D", null, null);
    const q = (o: Record<string, unknown>) => call("userA2")("workspace.task.list", { list_id: list, limit: 50, ...o });
    expect(ids(await q({ sort: cf(num.id) + ":asc" }))).toEqual([b, c, a, d]);
    expect(ids(await q({ sort: cf(num.id) + ":desc" }))).toEqual([d, a, c, b]);
    expect(ids(await q({ filter: JSON.stringify({ field: cf(num.id), op: "gte", value: 20 }), sort: cf(num.id) + ":asc" }))).toEqual([c, a]);
    expect(ids(await q({ filter: JSON.stringify({ field: cf(num.id), op: "is_empty" }) }))).toEqual([d]);
    const opt = (n: string) => sel.config.options.find((o: Any) => o.name === n).id;
    expect(ids(await q({ filter: JSON.stringify({ and: [{ field: cf(sel.id), op: "eq", value: opt("VNG") }, { field: cf(num.id), op: "lt", value: 25 }] }) }))).toEqual([c]);
    const bySel = ids(await q({ sort: cf(sel.id) + ":asc" }));
    expect(bySel.slice(0, 2).sort()).toEqual([a, c].sort());
    expect(bySel[2]).toBe(b);
    expect(bySel[3]).toBe(d);
    const mopt = (n: string) => mul.config.options.find((o: Any) => o.name === n).id;
    expect(ids(await q({ filter: JSON.stringify({ field: cf(mul.id), op: "eq", value: mopt("Dài") }) }))).toEqual([b]);
    const row = (await q({ fields: "id," + cf(num.id), filter: JSON.stringify({ field: cf(num.id), op: "eq", value: 30 }) })).items[0];
    expect(row).toMatchObject({ id: a });
    expect(Number(row[cf(num.id)])).toBe(30);
    expect((await fails(q({ filter: JSON.stringify({ field: cf(num.id), op: "contains", value: "1" }) }))).code).toBe("invalid_filter");
    expect((await fails(q({ sort: "cf_" + "0".repeat(32) }))).code).toBe("invalid_filter");
    expect((await fails(call("userB1")("workspace.task.list", { sort: cf(num.id) }))).code).toBe("invalid_filter");
    const g = await call("userA2")("workspace.task.field_groups", { field_id: sel.id, list_id: list });
    expect(g.groups).toEqual([{ value: opt("VNG"), label: "VNG", count: 2 }, { value: opt("FPT"), label: "FPT", count: 1 }, { value: null, label: null, count: 1 }]);
    const gm = await call("userA2")("workspace.task.field_groups", { field_id: mul.id, list_id: list });
    expect(gm.groups).toEqual([{ value: mopt("Gấp"), label: "Gấp", count: 2 }, { value: mopt("Dài"), label: "Dài", count: 1 }, { value: null, label: null, count: 2 }]);
    expect((await fails(call("userB1")("workspace.task.field_groups", { field_id: sel.id }))).code).toBe("not_found");
    // field.values: the value on each task (tasks with no value are left out), for grouping a list on the screen.
    const fv = await call("userA2")("workspace.field.values", { field_id: sel.id, list_id: list });
    expect(Object.fromEntries(fv.items.map((x: Any) => [x.task_id, x.value]))).toEqual({ [a]: opt("VNG"), [b]: opt("FPT"), [c]: opt("VNG") });
    expect(fv.truncated).toBe(false);
    const fm = await call("userA2")("workspace.field.values", { field_id: mul.id, list_id: list });
    expect(fm.items.find((x: Any) => x.task_id === b).value).toEqual([mopt("Gấp"), mopt("Dài")]);
    expect((await fails(call("userB1")("workspace.field.values", { field_id: sel.id }))).code).toBe("not_found");
  });

  it("a person who does not see a task never gets its value, in a list, a filter, a sort or a group", async () => {
    const list = await newList("none");
    const sel = await field("userA1", list, { name: "Mức", type: "single_select", region: "description", config: { options: [{ name: "Cao" }, { name: "Thấp" }] } });
    const o = (n: string) => sel.config.options.find((x: Any) => x.name === n).id;
    const pub = await mk("userA1", { name: "Công khai", assignee_id: org.userA2.id, list_id: list, due_date: day(5), priority: "high" });
    const own = await call("userA1")("workspace.list.create", { name: uniq("Riêng"), kind: "personal" });
    const field2 = await call("userA1")("workspace.field.create", { list_id: own.id, region: "description", type: "single_select", name: "Mức", config: { options: [{ name: "Cao" }] } });
    const priv = await mk("userA1", { name: "Riêng tư", assignee_id: org.userA1.id, list_id: own.id, due_date: day(5), priority: "high" });
    await call("userA1")("workspace.task.fields.set", { id: pub.id, values: { [sel.id]: "Cao" } });
    await call("userA1")("workspace.task.fields.set", { id: priv.id, values: { [field2.id]: "Cao" } });
    await call("userA1")("workspace.list.permission.set", { id: list, role: "member", permission: "see_others", allowed: false });
    const watched = await mk("userA1", { name: "Có theo dõi", assignee_id: org.userA1.id, list_id: list, due_date: day(5), priority: "high", watcher_ids: [org.userA2.id] });
    await call("userA1")("workspace.task.fields.set", { id: watched.id, values: { [sel.id]: "Cao" } });
    const tight = await mk("userA1", { name: "Chỉ giao cho tôi", assignee_id: org.userA1.id, list_id: list, due_date: day(5), priority: "high" });
    await call("userA1")("workspace.task.fields.set", { id: tight.id, values: { [sel.id]: "Cao" } });
    const cao = JSON.stringify({ field: cf(sel.id), op: "eq", value: o("Cao") });
    expect(ids(await call("userA1")("workspace.task.list", { list_id: list, sort: cf(sel.id), filter: cao })).sort()).toEqual([pub.id, watched.id, tight.id].sort());
    expect((await call("userA1")("workspace.task.field_groups", { field_id: sel.id, list_id: list })).groups).toEqual([{ value: o("Cao"), label: "Cao", count: 3 }]);
    expect(ids(await call("userA2")("workspace.task.list", { list_id: list, filter: cao })).sort()).toEqual([pub.id, watched.id].sort());
    expect((await call("userA2")("workspace.field.values", { field_id: sel.id, list_id: list })).items.map((x: Any) => x.task_id).sort()).toEqual([pub.id, watched.id].sort());
    expect((await call("userA2")("workspace.task.field_groups", { field_id: sel.id, list_id: list })).groups).toEqual([{ value: o("Cao"), label: "Cao", count: 2 }]);
    const viaTree = await call("mgrA")("workspace.task.list", { filter: JSON.stringify({ field: cf(field2.id), op: "eq", value: field2.config.options[0].id }), status: "all" });
    expect(viaTree.items).toEqual([]);
    expect((await fails(call("mgrA")("workspace.task.get", { id: priv.id }))).code).toBe("not_found");
    expect((await fails(call("userA2")("workspace.task.fields.set", { id: tight.id, values: { [sel.id]: "Thấp" } }))).code).toBe("not_found");
    expect((await fails(call("userA2")("workspace.task.get", { id: tight.id }))).code).toBe("not_found");
  });
});

describe("the reminder rules of a tree live in ws_settings", () => {
  it("setting the rules writes ws_settings (one row per tree), nothing in system_settings, and the others still read them", async () => {
    const rules = { enabled: true, milestones: [{ kind: "before", days: 2, to: ["assignee", "watchers"] }] };
    await call("mgrA")("workspace.due_rules.set", { rules });
    await call("mgrA")("workspace.due_rules.set", { rules: { ...rules, enabled: false } });
    const ws = await rows(sql`SELECT value, version FROM ws_settings WHERE /*scope:system*/ tree_id = ${org.mgrA.id}::uuid AND key = 'due_rules'`);
    expect(ws).toHaveLength(1);
    expect(ws[0].value).toMatchObject({ enabled: false });
    expect(ws[0].version).toBe(2);
    expect(await rows(sql`SELECT 1 FROM system_settings WHERE key = ${"workspace.due_rules:" + org.mgrA.id}`)).toHaveLength(0);
    expect((await call("userA2")("workspace.due_rules.get")).rules.enabled).toBe(false);
    expect((await call("mgrB")("workspace.due_rules.get")).rules.enabled).toBe(true);
  });
});

describe("the AI tools read and write custom fields by name", () => {
  async function rpc(token: string, method: string, params: Record<string, unknown> = {}) {
    return (await t.app.inject({ method: "POST", url: "/mcp", headers: { authorization: "Bearer " + token }, payload: { jsonrpc: "2.0", id: 1, method, params } })).json();
  }
  it("task_get shows the fields with options and who may fill them; tasks_save and task_action fill them by name", async () => {
    const list = await newList();
    await field("userA1", list, { name: "Mức ưu tiên khách", region: "description", type: "single_select", config: { options: [{ name: "Cao" }, { name: "Thấp" }] } });
    await field("userA1", list, { name: "Link bản demo", type: "url", required: true });
    await field("userA1", list, { name: "Điểm chất lượng", region: "review", type: "number", required: true });
    const giver = await activeToken(t, org.userA1.id, [], { menus: { workspace: "write" }, name: "claude-giver" });
    const taker = await activeToken(t, org.userA2.id, [], { menus: { workspace: "write" }, name: "claude-taker" });
    const tool = async (tk: { token: string }, name: string, args: Record<string, unknown>) => (await rpc(tk.token, "tools/call", { name, arguments: args })).result as Any;
    const saved = (await tool(giver, "tasks_save", { tasks: [{ name: "Làm demo", assignee_id: org.userA2.id, list_id: list, due_date: day(7), priority: "high", fields: { "muc uu tien khach": "cao" } }] })).structuredContent;
    expect(saved.saved).toBe(1);
    const id = saved.results[0].id as string;
    const got = (await tool(taker, "task_get", { id })).structuredContent;
    expect(got.custom_fields).toEqual([
      expect.objectContaining({ name: "Mức ưu tiên khách", region: "description", type: "single_select", options: ["Cao", "Thấp"], value: "Cao", can_fill: false }),
      expect.objectContaining({ name: "Link bản demo", region: "result", required: true, value: null, can_fill: true }),
      expect.objectContaining({ name: "Điểm chất lượng", region: "review", required: true, can_fill: false }),
    ]);
    const bad = (await tool(giver, "tasks_save", { tasks: [{ id, version: got.version, fields: { "Mức ưu tiên khách": "Không có" } }] })).structuredContent;
    expect(bad.results[0].warnings[0].error.details.reason).toBe("field_value_invalid");
    const miss = await tool(taker, "task_action", { id, action: "complete" });
    expect(miss.isError).toBe(true);
    expect(JSON.stringify(miss.content)).toContain("Link bản demo");
    const done = await tool(taker, "task_action", { id, action: "complete", fields: { "Link bản demo": "https://demo.example.com" } });
    expect(done.isError).toBeFalsy();
    expect((await tool(giver, "task_action", { id, action: "approve" })).isError).toBe(true);
    const ok = await tool(giver, "task_action", { id, action: "approve", fields: { "Điểm chất lượng": 4 } });
    expect(ok.isError).toBeFalsy();
    expect((await tool(giver, "task_get", { id })).structuredContent.custom_fields.find((f: Any) => f.region === "review").value).toBe(4);
  });
});
