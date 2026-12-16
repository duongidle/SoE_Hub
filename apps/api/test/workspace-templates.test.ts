import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actorOf, as, drainOutbox, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { BUILTIN_DEFAULT_SET, ensureTreeTemplates } from "../src/modules/deal";
import { workerEmit } from "../src/modules/datahub/template-sync";
import { processPendingColumns } from "../src/modules/datahub";
import { addDays } from "../src/modules/workspace/templates";

/** Stage 10J-A: list templates, applying a template to a deal, duplicating a list (design module10 2.7, 5.1, 13). Invented data only. Tree A: MgrA > LeaderA > UserA1, MgrA > UserA2. Tree B: MgrB > UserB1. */
let t: TestApp;
let org: Org;
type Who = "mgrA" | "mgrB" | "leaderA" | "userA1" | "userA2" | "userB1";
const call = (w: Who) => as(t, org[w].id);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const db = () => t.c.db.db;
let dealsTable = "";
let seq = 0;
const uniq = (s: string) => `${s} ${Date.now().toString(36)}${++seq}`;
const today = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const tasksOf = async (w: Who, listId: string): Promise<Any[]> => ((await call(w)("workspace.task.list", { list_id: listId, limit: 200 })) as Any).items;
const person = (id: string, vai_tro: string) => ({ id, attrs: { vai_tro, ty_le_com: 0.1 } });

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.userB1, org.leaderA, org.mgrA, org.mgrB]) await unlimit(t, p.id);
  await ensureTreeTemplates(db(), workerEmit(db()), org.mgrA.id);
  await drainOutbox(t);
  const list = (await call("mgrA")("datahub.template.list")) as { name: string; master_table_id: string }[];
  dealsTable = list.find((x) => x.name === BUILTIN_DEFAULT_SET.find((d) => d.name === "Deals")!.name)!.master_table_id;
}, 120_000);
afterAll(async () => {
  await t.close();
});

/** A list of the Manager with two groups, a result field, a matrix change, the Manager as default approver, and tasks at day 0, 3 and 5. */
async function sourceList(w: Who = "leaderA", o: { approver?: string | null } = {}) {
  const list = await call(w)("workspace.list.create", { name: uniq("Bàn giao"), approval: "none", start_date: "2099-01-10", due_date: "2099-01-20", goal: "Bàn giao khách", priority: "high", ...(o.approver ? { default_approver_id: o.approver } : {}) });
  const s1 = await call(w)("workspace.section.create", { id: list.id, name: "Chuẩn bị", due_date: "2099-01-12", approval: "required" });
  const s2 = await call(w)("workspace.section.create", { id: list.id, name: "Triển khai" });
  await call(w)("workspace.field.create", { list_id: list.id, region: "result", type: "text", name: "Link biên bản", required: true });
  await call(w)("workspace.list.permission.set", { id: list.id, role: "member", permission: "edit_notes", allowed: false });
  const self = org[w].id;
  const a = await call(w)("workspace.task.create", { name: "Gọi khách", list_id: list.id, section_id: s1.id, assignee_id: self, due_date: "2099-01-10", priority: "high" });
  await call(w)("workspace.task.content.set", { id: a.id, region: "description", text: "Gọi và hẹn lịch", json: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Gọi và hẹn lịch" }] }] } });
  await call(w)("workspace.task.create", { name: "Kiểm hợp đồng", parent_id: a.id, assignee_id: self, due_date: "2099-01-10" });
  await call(w)("workspace.task.create", { name: "Giao tài liệu", list_id: list.id, section_id: s2.id, assignee_id: org.userA2.id, due_date: "2099-01-13", priority: "low" });
  await call(w)("workspace.task.create", { name: "Họp tổng kết", list_id: list.id, assignee_id: self, due_date: "2099-01-15", approval: "none" });
  const x = await call(w)("workspace.task.create", { name: "Bỏ đi", list_id: list.id, assignee_id: self, due_date: "2099-01-16" });
  await call(w)("workspace.task.cancel", { id: x.id, reason: "Không cần" });
  return { list, s1, s2 };
}

describe("save as a template", () => {
  it("keeps groups, fields, matrix, settings, approver by role and the tasks with relative deadlines and roles; leaves out cancelled tasks and names of people", async () => {
    const { list } = await sourceList("mgrA", { approver: org.mgrA.id });
    const tpl = await call("mgrA")("workspace.template.save", { list_id: list.id, name: uniq("Mẫu bàn giao") });
    expect(tpl).toMatchObject({ scope: "mine", sections: 2, fields: 1, tasks: 4, can_edit: true });
    const p = (await call("mgrA")("workspace.template.get", { id: tpl.id })).payload;
    expect(p.list).toMatchObject({ approval: "none", approver: "applier", starts_on_day0: true, due_offset: 10, priority: "high", goal: "Bàn giao khách" });
    expect(p.sections.map((s: Any) => [s.name, s.due_offset, s.approval])).toEqual([["Chuẩn bị", 2, "required"], ["Triển khai", null, null]]);
    expect(p.fields[0]).toMatchObject({ region: "result", name: "Link biên bản", required: true });
    expect(p.matrix).toEqual([{ role: "member", permission: "edit_notes", allowed: false }]);
    const names = p.tasks.map((x: Any) => x.name);
    expect(names).toEqual(["Gọi khách", "Giao tài liệu", "Họp tổng kết"]);
    expect(p.tasks[0]).toMatchObject({ due_offset: 0, assignee: "applier", section: 0, priority: "high", description: { text: "Gọi và hẹn lịch" } });
    expect(p.tasks[0].children).toMatchObject([{ name: "Kiểm hợp đồng", due_offset: 0, assignee: "applier" }]);
    expect(p.tasks[1]).toMatchObject({ due_offset: 3, assignee: null, section: 1 });
    expect(p.tasks[2]).toMatchObject({ due_offset: 5, approval: "none", section: null });
    expect(JSON.stringify(p)).not.toContain(org.userA2.id);
  });

  it("who may save, see, edit: mine is private, tree templates are for Manager and Leader to make and everybody in the tree to use", async () => {
    const { list } = await sourceList("leaderA");
    expect((await fails(call("userA1")("workspace.template.save", { list_id: list.id, name: uniq("Chung"), scope: "tree" }))).code).toBe("forbidden");
    const mine = await call("leaderA")("workspace.template.save", { list_id: list.id, name: uniq("Của tôi") });
    const shared = await call("leaderA")("workspace.template.save", { list_id: list.id, name: uniq("Chung của cây"), scope: "tree" });
    expect(shared.scope).toBe("tree");
    const ids = async (w: Who) => ((await call(w)("workspace.template.list")) as Any).items.map((x: Any) => x.id);
    expect(await ids("leaderA")).toEqual(expect.arrayContaining([mine.id, shared.id]));
    expect(await ids("userA1")).toContain(shared.id);
    expect(await ids("userA1")).not.toContain(mine.id);
    expect(await ids("userB1")).not.toContain(shared.id);
    expect((await fails(call("userB1")("workspace.template.get", { id: shared.id }))).code).toBe("not_found");
    expect((await fails(call("userA1")("workspace.template.get", { id: mine.id }))).code).toBe("not_found");
    expect((await call("userA1")("workspace.template.list") as Any).items.find((x: Any) => x.id === shared.id).can_edit).toBe(false);
    expect((await fails(call("userA1")("workspace.template.update", { id: shared.id, name: "Đổi" }))).code).toBe("forbidden");
    expect((await call("mgrA")("workspace.template.update", { id: shared.id, name: uniq("Manager đổi tên") })).name).toContain("Manager đổi tên");
    expect((await fails(call("userA1")("workspace.template.delete", { id: shared.id }))).code).toBe("forbidden");
    await call("leaderA")("workspace.template.delete", { id: mine.id });
    expect((await fails(call("leaderA")("workspace.template.get", { id: mine.id }))).code).toBe("not_found");
    expect((await fails(call("leaderA")("workspace.template.save", { list_id: list.id, name: (await call("leaderA")("workspace.template.get", { id: shared.id })).name, scope: "tree" }))).details.reason).toBe("name_taken");
  });

  it("a template holds at most 200 tasks", async () => {
    const { list } = await sourceList("mgrA");
    const tpl = await call("mgrA")("workspace.template.save", { list_id: list.id, name: uniq("Đầy") });
    const kid = { name: "Con" };
    const many = Array.from({ length: 101 }, (_, i) => ({ name: "Việc " + i, children: [kid, kid] }));
    expect((await fails(call("mgrA")("workspace.template.update", { id: tpl.id, tasks: many }))).details.reason).toBe("template_payload_invalid");
    const ok = Array.from({ length: 100 }, (_, i) => ({ name: "Việc " + i, children: [kid] }));
    expect((await call("mgrA")("workspace.template.update", { id: tpl.id, tasks: ok })).tasks).toBe(200);
    expect((await fails(call("mgrA")("workspace.template.update", { id: tpl.id, tasks: [{ name: "Cha", due_offset: 1, children: [{ name: "Con", due_offset: 2 }] }] }))).details.reason).toBe("template_payload_invalid");
  });
});

describe("make a list from a template", () => {
  it("day 0 sets every deadline; roles resolve for the person who applies; groups, field, matrix and description come along; the team is added", async () => {
    const { list } = await sourceList("leaderA", { approver: org.mgrA.id });
    const tpl = await call("leaderA")("workspace.template.save", { list_id: list.id, name: uniq("Chung"), scope: "tree" });
    const made = await call("userA1")("workspace.template.create_list", { id: tpl.id, name: uniq("List mới"), day0: "2099-06-01", members: [{ user_id: org.userA2.id, role: "member" }] });
    expect(made).toMatchObject({ tasks_created: 4, skipped_members: [] });
    expect(made.list).toMatchObject({ start_date: "2099-06-01", due_date: "2099-06-11", approval: "none", priority: "high", default_approver_id: org.mgrA.id });
    const g = await call("userA1")("workspace.list.get", { id: made.list.id });
    expect(g.sections.map((s: Any) => [s.name, s.due_date, s.approval])).toEqual([["Chuẩn bị", "2099-06-03", "required"], ["Triển khai", null, null]]);
    expect(g.matrix.edit_notes.member).toBe(false);
    expect(g.members.map((m: Any) => [m.user_id, m.role]).sort()).toEqual([[org.userA1.id, "manager"], [org.userA2.id, "member"]].sort());
    expect(((await call("userA1")("workspace.field.list", { list_id: made.list.id })) as Any).items.map((f: Any) => f.name)).toEqual(["Link biên bản"]);
    const tasks = await tasksOf("userA1", made.list.id);
    const by = (n: string) => tasks.find((x: Any) => x.name === n);
    expect(by("Gọi khách")).toMatchObject({ due_date: "2099-06-01", assignee_id: org.userA1.id, priority: "high" });
    expect(by("Giao tài liệu")).toMatchObject({ due_date: "2099-06-04", assignee_id: null });
    expect(by("Họp tổng kết")).toMatchObject({ due_date: "2099-06-06" });
    expect(by("Kiểm hợp đồng")).toMatchObject({ due_date: "2099-06-01", parent_id: by("Gọi khách").id });
    expect(((await call("userA1")("workspace.task.get", { id: by("Gọi khách").id })).contents as Any[]).find((c) => c.region === "description")?.text).toBe("Gọi và hẹn lịch");
    // the template's own list is untouched, and the approver role "applier" becomes the person who applies
    const own = await call("mgrA")("workspace.template.save", { list_id: (await sourceList("mgrA", { approver: org.mgrA.id })).list.id, name: uniq("Của Manager"), scope: "tree" });
    const byLeader = await call("leaderA")("workspace.template.create_list", { id: own.id, name: uniq("List Leader"), day0: today() });
    expect(byLeader.list.default_approver_id).toBe(org.leaderA.id);
    expect((await fails(call("userA1")("workspace.template.create_list", { id: tpl.id, name: made.list.name }))).details.reason).toBe("name_taken");
  });

  it("the role Leader and Manager resolve from the org tree of the person who applies; a role with nobody leaves it empty", async () => {
    const lst = await sourceList("userA1", { approver: org.leaderA.id });
    const tpl = await call("userA1")("workspace.template.save", { list_id: lst.list.id, name: uniq("Cho nhóm") });
    expect((await call("userA1")("workspace.template.get", { id: tpl.id })).payload.list.approver).toBe("leader");
    const again = await call("userA1")("workspace.template.create_list", { id: tpl.id, name: uniq("A1 lần hai"), day0: today() });
    expect(again.list.default_approver_id).toBe(org.leaderA.id);
  });
});

describe("configured approval chain in templates and copies (design 3.9)", () => {
  it("saves the next approvers as roles (unmappable people dropped), maps them back for the person who applies, drops them without approver #1; older templates read as none", async () => {
    const list = await call("userA1")("workspace.list.create", { name: uniq("Chuỗi mẫu"), default_approver_id: org.leaderA.id, next_approver_ids: [org.mgrA.id, org.userA2.id, org.userA1.id] });
    const tpl = await call("userA1")("workspace.template.save", { list_id: list.id, name: uniq("Mẫu chuỗi") });
    expect((await call("userA1")("workspace.template.get", { id: tpl.id })).payload.list).toMatchObject({ approver: "leader", next_approvers: ["manager", "applier"] });
    const mine = await call("userA1")("workspace.template.create_list", { id: tpl.id, name: uniq("Từ mẫu chuỗi"), day0: today() });
    expect(mine.list).toMatchObject({ default_approver_id: org.leaderA.id, next_approver_ids: [org.mgrA.id, org.userA1.id] });
    // The same roles for MgrA: the "leader" role has nobody, so the list has no approver #1 and no chain.
    const tplTree = await call("userA1")("workspace.template.save", { list_id: list.id, name: uniq("Mẫu chuỗi chung"), scope: "mine" });
    await db().execute(sql`UPDATE ws_templates SET scope = 'tree' WHERE /*scope:system*/ id = ${tplTree.id}::uuid`);
    const byMgr = await call("mgrA")("workspace.template.create_list", { id: tplTree.id, name: uniq("Manager từ mẫu chuỗi"), day0: today() });
    expect(byMgr.list).toMatchObject({ default_approver_id: null, next_approver_ids: [] });
    // A template saved before the chain existed has no `next_approvers`: it still reads, as none.
    await db().execute(sql`UPDATE ws_templates SET payload = payload #- '{list,next_approvers}' WHERE /*scope:system*/ id = ${tpl.id}::uuid`);
    expect((await call("userA1")("workspace.template.get", { id: tpl.id })).payload.list.next_approvers).toEqual([]);
    const old = await call("userA1")("workspace.template.create_list", { id: tpl.id, name: uniq("Từ mẫu cũ"), day0: today() });
    expect(old.list).toMatchObject({ default_approver_id: org.leaderA.id, next_approver_ids: [] });
  });

  it("duplicating a list copies the chain", async () => {
    const list = await call("leaderA")("workspace.list.create", { name: uniq("Chuỗi bản sao"), default_approver_id: org.mgrA.id, next_approver_ids: [org.userA2.id, org.userA1.id] });
    const copy = await call("leaderA")("workspace.list.duplicate", { id: list.id, name: uniq("Bản sao chuỗi") });
    expect(copy.list).toMatchObject({ default_approver_id: org.mgrA.id, next_approver_ids: [org.userA2.id, org.userA1.id] });
  });
});

describe("apply to a deal", () => {
  async function deal(leading: string | null) {
    const name = uniq("Công ty Thử");
    const r = await call("mgrA")("datahub.row.create", {
      table_id: dealsTable,
      data: { "Tên công ty": name, "Loại deal": "POD bán mới", "Start date": "2026-06-10", "Người tham gia": leading ? [person(leading, "Leading"), person(org.userA2.id, "Associate")] : [person(org.userA2.id, "Associate")] },
    });
    await drainOutbox(t);
    await processPendingColumns(db());
    await drainOutbox(t);
    return r.id as string;
  }
  async function template() {
    const { list } = await sourceList("mgrA");
    const tpl = await call("mgrA")("workspace.template.save", { list_id: list.id, name: uniq("Bàn giao Won"), scope: "tree" });
    const tasks = [
      { name: "Chào khách", assignee: "leading", due_offset: 2, priority: "high", children: [{ name: "Soạn thư", assignee: "leading", due_offset: 1 }] },
      { name: "Báo cáo", assignee: "applier", due_offset: 7 },
      { name: "Lên lịch", assignee: null, due_offset: 0 },
    ];
    await call("mgrA")("workspace.template.update", { id: tpl.id, tasks });
    return tpl.id as string;
  }

  it("makes the tasks on the deal, Leading from the people column, relative deadlines, applier as giver; a second call with the same Idempotency-Key makes nothing new", async () => {
    const tplId = await template();
    const row = await deal(org.userA1.id);
    const key = randomUUID();
    const run = () => t.c.executor.execute("workspace.template.apply_row", { id: tplId, table_id: dealsTable, row_id: row, day0: "2099-03-01" }, { actor: actorOf(org.mgrA.id), requestId: randomUUID(), idempotencyKey: key });
    const first = (await run()).result as Any;
    expect(first).toMatchObject({ leading_id: org.userA1.id, leading_found: true });
    expect(first.tasks.map((x: Any) => [x.name, x.assignee_id, x.due_date])).toEqual([
      ["Chào khách", org.userA1.id, "2099-03-03"], ["Soạn thư", org.userA1.id, "2099-03-02"], ["Báo cáo", org.mgrA.id, "2099-03-08"], ["Lên lịch", null, "2099-03-01"],
    ]);
    const second = (await run()).result as Any;
    expect(second.tasks.map((x: Any) => x.id)).toEqual(first.tasks.map((x: Any) => x.id));
    const onRow = (await call("mgrA")("workspace.row.tasks", { table_id: dealsTable, row_id: row, limit: 100 })) as Any;
    expect(onRow.items).toHaveLength(4);
    expect(onRow.items.every((x: Any) => x.list_id === null && x.assigner_id === org.mgrA.id)).toBe(true);
    // Leading sees their task, the unassigned one is in the giver's Inbox
    expect(((await call("userA1")("workspace.task.list", { assignee_id: org.userA1.id, limit: 100 })) as Any).items.map((x: Any) => x.name)).toEqual(expect.arrayContaining(["Chào khách", "Soạn thư"]));
  });

  it("a deal with nobody Leading leaves the Leading tasks without receiver and says so; a person who cannot see the row cannot apply", async () => {
    const tplId = await template();
    const row = await deal(null);
    const r = (await call("mgrA")("workspace.template.apply_row", { id: tplId, table_id: dealsTable, row_id: row, day0: "2099-03-01" })) as Any;
    expect(r).toMatchObject({ leading_id: null, leading_found: false });
    expect(r.tasks.map((x: Any) => x.assignee_id)).toEqual([null, null, org.mgrA.id, null]);
    expect((await fails(call("userB1")("workspace.template.apply_row", { id: tplId, table_id: dealsTable, row_id: row }))).code).toBe("not_found");
    const mine = await call("userA1")("workspace.template.save", { list_id: (await sourceList("userA1")).list.id, name: uniq("Riêng") });
    expect((await fails(call("userA2")("workspace.template.apply_row", { id: mine.id, table_id: dealsTable, row_id: row }))).code).toBe("not_found");
    const empty = await call("mgrA")("workspace.template.update", { id: tplId, tasks: [] });
    expect((await fails(call("mgrA")("workspace.template.apply_row", { id: empty.id, table_id: dealsTable, row_id: row }))).details.reason).toBe("template_empty");
  });
});

describe("duplicate a list", () => {
  it("copies settings, groups, fields, matrix and team; open tasks only when asked, never done ones", async () => {
    const { list } = await sourceList("leaderA");
    const sec = (await call("leaderA")("workspace.list.get", { id: list.id })).sections[0].id;
    await call("leaderA")("workspace.list.member.set", { id: list.id, user_id: org.userA1.id, role: "member" });
    const doneTask = await call("leaderA")("workspace.task.create", { name: "Đã xong", list_id: list.id, section_id: sec, assignee_id: org.leaderA.id, due_date: "2099-01-11" });
    await call("leaderA")("workspace.task.complete", { id: doneTask.id, fields: { "Link biên bản": "https://x.test/bb" } });
    const plain = await call("leaderA")("workspace.list.duplicate", { id: list.id, name: uniq("Bản sao") });
    expect(plain.tasks_created).toBe(0);
    expect(plain.list).toMatchObject({ start_date: "2099-01-10", due_date: "2099-01-20", approval: "none", priority: "high" });
    const g = await call("leaderA")("workspace.list.get", { id: plain.list.id });
    expect(g.sections.map((s: Any) => s.name)).toEqual(["Chuẩn bị", "Triển khai"]);
    expect(g.matrix.edit_notes.member).toBe(false);
    expect(g.members.map((m: Any) => m.user_id).sort()).toEqual([org.leaderA.id, org.userA1.id].sort());
    expect(((await call("leaderA")("workspace.field.list", { list_id: plain.list.id })) as Any).items).toHaveLength(1);
    const withOpen = await call("leaderA")("workspace.list.duplicate", { id: list.id, name: uniq("Bản sao việc"), include_open_tasks: true });
    expect(withOpen.tasks_created).toBe(4);
    const tasks = await tasksOf("leaderA", withOpen.list.id);
    expect(tasks.map((x: Any) => x.name).sort()).toEqual(["Giao tài liệu", "Gọi khách", "Họp tổng kết", "Kiểm hợp đồng"].sort());
    expect(tasks.find((x: Any) => x.name === "Giao tài liệu")).toMatchObject({ assignee_id: org.userA2.id, due_date: "2099-01-13", status: "todo", assigner_id: org.leaderA.id });
    expect((await fails(call("leaderA")("workspace.list.duplicate", { id: list.id, name: list.name }))).details.reason).toBe("name_taken");
    expect((await fails(call("userA2")("workspace.list.duplicate", { id: list.id, name: uniq("Lén") }))).code).toBe("not_found");
  });
});

it("addDays steps whole days across month ends", () => {
  expect(addDays("2099-01-31", 1)).toBe("2099-02-01");
  expect(addDays("2099-03-01", -1)).toBe("2099-02-28");
});
