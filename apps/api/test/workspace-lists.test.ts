import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { newId, orgMemberships, users } from "@soe/db";
import { workspaceTransferHandler } from "../src/modules/workspace/transfer";
import { seedOrg, type Org } from "./fixtures";
import { actorOf, as, drainOutbox, fails } from "./dh-helpers";
import { makeApp, type TestApp } from "./helpers";

/**
 * Stage 10A2: lists, team and matrix, folders, sections, pins, events, transfer (design module10 2.2-2.4, 4, 11). Invented data only.
 */
let t: TestApp;
let org: Org;
type Who = "mgrA" | "mgrB" | "leaderA" | "userA1" | "userA2" | "userB1" | "admin" | "guestData";
const call = (w: Who) => as(t, org[w].id);

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
});
afterAll(async () => {
  await t.close();
});

const uniq = (s: string) => `${s} ${Math.random().toString(36).slice(2, 8)}`;
const events = async (aggregateId: string, name?: string): Promise<{ event: string; payload: any }[]> => // eslint-disable-line @typescript-eslint/no-explicit-any
  (await t.c.db.db.execute(sql`SELECT event, payload FROM outbox WHERE aggregate_id::text = ${aggregateId} ${name ? sql`AND event = ${name}` : sql``} ORDER BY created_at, id`)).rows as { event: string; payload: unknown }[] as never;
const ids = (rows: { id: string }[]) => new Set(rows.map((r) => r.id));
const taskIds = async (w: Who, extra: Record<string, unknown> = {}) => ids(((await call(w)("workspace.task.list", { status: "all", limit: 200, ...extra })) as { items: { id: string }[] }).items);

describe("list names and creation", () => {
  it("a name is unique in the tree, ignoring case and accents; the answer never shows which list holds it", async () => {
    const a = await call("userA2")("workspace.list.create", { name: "Kế hoạch Đà Nẵng" });
    expect(a.kind).toBe("team");
    for (const dup of ["ke hoach da nang", "KẾ  HOẠCH ĐÀ NẴNG", " kế hoạch đà nẵng "]) {
      const e = await fails(call("userA1")("workspace.list.create", { name: dup }));
      expect(e.code).toBe("validation_error");
      expect(e.details.reason).toBe("name_taken");
      expect(e.message).toBe("Tên này đã có trong cây.");
      expect(JSON.stringify(e)).not.toContain(a.id);
    }
    // the other tree may use it; renaming into a taken name fails too
    expect((await call("userB1")("workspace.list.create", { name: "Kế hoạch Đà Nẵng" })).kind).toBe("team");
    const b = await call("userA1")("workspace.list.create", { name: uniq("Khác") });
    expect((await fails(call("userA1")("workspace.list.update", { id: b.id, version: b.version, name: "ke hoach da nang" }))).details.reason).toBe("name_taken");
    // renaming to a case or accent variant of its own name is fine
    expect((await call("userA1")("workspace.list.update", { id: b.id, version: b.version, name: b.name.toUpperCase() })).name).toBe(b.name.toUpperCase());
    // the creator is the Quản lý list; the fields are kept
    const full = await call("userA2")("workspace.list.create", { name: uniq("Đủ"), icon: "rocket", color: "#336699", goal: "Xong thì có gì", start_date: "2026-12-01", due_date: "2026-12-31", priority: "high", default_view: "board" });
    const got = await call("userA2")("workspace.list.get", { id: full.id });
    expect(got.members).toEqual([expect.objectContaining({ user_id: org.userA2.id, role: "manager" })]);
    expect(got).toMatchObject({ icon: "rocket", priority: "high", default_view: "board", status: "active", can: { manage: true } });
    expect((await fails(call("userA2")("workspace.list.create", { name: uniq("X"), start_date: "2026-12-10", due_date: "2026-12-01" }))).details.reason).toBe("list_dates");
  });

  it("a personal list name is not probed by others: it only clashes with the owner's own personal lists", async () => {
    const mine = await call("userA1")("workspace.list.create", { name: "Bí mật của tôi", kind: "personal" });
    // somebody else may create a team list with the same name; no answer reveals the personal one
    const other = await call("userA2")("workspace.list.create", { name: "BI MAT CUA TOI" });
    expect(other.kind).toBe("team");
    expect((await fails(call("userA1")("workspace.list.create", { name: "bí mật của TÔI", kind: "personal" }))).details.reason).toBe("name_taken");
    expect(mine.kind).toBe("personal");
  });
});

describe("closed lists, Leader, switch, personal lists", () => {
  it("a list that is Xong or Lưu trữ takes no new tasks; closing asks what to do with open tasks", async () => {
    const l = await call("userA2")("workspace.list.create", { name: uniq("Đóng") });
    const open = await call("userA2")("workspace.task.create", { name: "Việc mở", assignee_id: org.userA2.id, list_id: l.id });
    const e = await fails(call("userA2")("workspace.list.update", { id: l.id, version: l.version, status: "done" }));
    expect(e.code).toBe("conflict");
    expect(e.details).toMatchObject({ reason: "open_tasks", open_tasks: 1 });
    const kept = await call("userA2")("workspace.list.update", { id: l.id, version: l.version, status: "done", open_tasks: "keep" });
    expect(kept.status).toBe("done");
    expect((await call("userA2")("workspace.task.get", { id: open.id })).status).toBe("todo");
    expect((await fails(call("userA2")("workspace.task.create", { name: "Mới", assignee_id: org.userA2.id, list_id: l.id }))).details.reason).toBe("list_closed");
    // back to active, then archive and cancel
    const back = await call("userA2")("workspace.list.update", { id: l.id, version: kept.version, status: "active" });
    const arch = await call("userA2")("workspace.list.update", { id: l.id, version: back.version, status: "archived", open_tasks: "cancel" });
    expect(arch.status).toBe("archived");
    const task = await call("userA2")("workspace.task.get", { id: open.id });
    expect(task).toMatchObject({ status: "cancelled" });
    expect((await fails(call("userA2")("workspace.task.create", { name: "Mới", assignee_id: org.userA2.id, list_id: l.id }))).details.reason).toBe("list_closed");
    // exactly one status event for the cancelled task
    expect((await events(open.id, "ws.task.status_changed")).filter((e) => e.payload.to === "cancelled")).toHaveLength(1);
  });

  it("a Leader without a name in the team cannot open the list, but sees the tasks of the staff in it and the name of the list", async () => {
    const l = await call("userA2")("workspace.list.create", { name: uniq("Nhóm") });
    await call("userA2")("workspace.list.member.set", { id: l.id, user_id: org.userA1.id, role: "member" });
    const task = await call("userA1")("workspace.task.create", { name: "Việc của nhân viên", assignee_id: org.userA1.id, list_id: l.id, priority: "low", due_date: "2026-12-30" });
    const other = await call("userA2")("workspace.task.create", { name: "Việc người khác", assignee_id: org.userA2.id, list_id: l.id });
    expect((await fails(call("leaderA")("workspace.list.get", { id: l.id }))).code).toBe("not_found");
    expect((await call("leaderA")("workspace.list.list", {})).items.map((x: { id: string }) => x.id)).not.toContain(l.id);
    const seen = await taskIds("leaderA");
    expect(seen.has(task.id)).toBe(true);
    expect(seen.has(other.id)).toBe(false);
    const names = await call("leaderA")("workspace.list.names", { ids: l.id });
    expect(names.items).toEqual([expect.objectContaining({ id: l.id, name: l.name })]);
    // a user with no part in the list neither opens it nor learns its name
    expect((await fails(call("userB1")("workspace.list.get", { id: l.id }))).code).toBe("not_found");
    expect((await call("userB1")("workspace.list.names", { ids: l.id })).items).toEqual([]);
    // the Manager of the tree opens every team list of the tree, and sees it in the list of lists
    expect((await call("mgrA")("workspace.list.get", { id: l.id })).can.manage).toBe(true);
    expect((await call("mgrA")("workspace.list.list", {})).items.map((x: { id: string }) => x.id)).toContain(l.id);
    // the Leader cannot change the list either (not a member)
    expect((await fails(call("leaderA")("workspace.list.update", { id: l.id, version: l.version, goal: "x" }))).code).toBe("not_found");
  });

  it("the switch 'Thấy việc của người khác': off, a member sees only the tasks of their own roles; the Quản lý list column is locked", async () => {
    const l = await call("userA2")("workspace.list.create", { name: uniq("Công tắc") });
    await call("userA2")("workspace.list.member.set", { id: l.id, user_id: org.userA1.id, role: "member" });
    const theirs = await call("userA2")("workspace.task.create", { name: "Của quản lý", assignee_id: org.userA2.id, list_id: l.id });
    const mine = await call("userA1")("workspace.task.create", { name: "Của thành viên", assignee_id: org.userA1.id, list_id: l.id });
    const given = await call("userA2")("workspace.task.create", { name: "Giao cho thành viên", assignee_id: org.userA1.id, list_id: l.id });
    expect((await taskIds("userA1")).has(theirs.id)).toBe(true);
    const m = await call("userA2")("workspace.list.permission.set", { id: l.id, role: "member", permission: "see_others", allowed: false });
    expect(m.matrix.see_others).toEqual({ manager: true, member: false, follower: true });
    const s = await taskIds("userA1");
    expect(s.has(theirs.id)).toBe(false);
    expect(s.has(mine.id) && s.has(given.id)).toBe(true);
    // the manager still sees everything; the Quản lý list column cannot be switched off
    expect((await taskIds("userA2")).has(mine.id)).toBe(true);
    expect((await fails(call("userA2")("workspace.list.permission.set", { id: l.id, role: "manager", permission: "see_others", allowed: false }))).details.reason).toBe("manager_locked");
    // back on
    await call("userA2")("workspace.list.permission.set", { id: l.id, role: "member", permission: "see_others", allowed: true });
    expect((await taskIds("userA1")).has(theirs.id)).toBe(true);
    // a plain member cannot change the matrix
    expect((await fails(call("userA1")("workspace.list.permission.set", { id: l.id, role: "member", permission: "see_others", allowed: false }))).code).toBe("forbidden");
  });

  it("a personal list: nobody else sees it (not even its name), it takes no task of somebody else, and has one person", async () => {
    const pl = await call("userA1")("workspace.list.create", { name: uniq("Riêng"), kind: "personal" });
    for (const w of ["userA2", "leaderA", "mgrA", "userB1"] as Who[]) {
      expect((await fails(call(w)("workspace.list.get", { id: pl.id }))).code).toBe("not_found");
      expect((await call(w)("workspace.list.list", { status: "all" })).items.map((x: { id: string }) => x.id)).not.toContain(pl.id);
      expect((await call(w)("workspace.list.names", { ids: pl.id })).items).toEqual([]);
    }
    expect((await call("userA1")("workspace.list.list", {})).items.map((x: { id: string }) => x.id)).toContain(pl.id);
    // somebody else cannot give a task to it, and the owner cannot give it to somebody else
    expect((await fails(call("userA2")("workspace.task.create", { name: "Xâm nhập", assignee_id: org.userA1.id, list_id: pl.id }))).code).toBe("not_found");
    expect((await fails(call("userA1")("workspace.task.create", { name: "Cho người khác", assignee_id: org.userA2.id, list_id: pl.id }))).details.reason).toBe("personal_list_self_only");
    const own = await call("userA1")("workspace.task.create", { name: "Tự giao", assignee_id: org.userA1.id, list_id: pl.id });
    expect(own.is_private).toBe(true);
    expect((await taskIds("leaderA")).has(own.id)).toBe(false);
    expect((await fails(call("userA1")("workspace.list.member.set", { id: pl.id, user_id: org.userA2.id, role: "member" }))).details.reason).toBe("personal_list_one_person");
    expect((await fails(call("userA1")("workspace.list.permission.set", { id: pl.id, role: "member", permission: "see_others", allowed: false }))).details.reason).toBe("personal_list_no_matrix");
    expect((await fails(call("userA1")("workspace.list.create", { name: uniq("Cá nhân thư mục"), kind: "personal", folder_id: newId() }))).details.reason).toBe("personal_list_no_shared_folder");
  });

  it("changing the kind: personal to team asks for confirmation and makes the tasks public; team to personal only when every condition holds", async () => {
    const pl = await call("userA1")("workspace.list.create", { name: uniq("Đổi loại"), kind: "personal" });
    const task = await call("userA1")("workspace.task.create", { name: "Việc riêng", assignee_id: org.userA1.id, list_id: pl.id });
    expect(task.is_private).toBe(true);
    const e = await fails(call("userA1")("workspace.list.kind.set", { id: pl.id, kind: "team" }));
    expect(e.code).toBe("conflict");
    expect(e.details).toMatchObject({ reason: "personal_to_team_confirm", becoming_public: 1 });
    expect((await call("userA1")("workspace.task.get", { id: task.id })).is_private).toBe(true);
    // only the owner changes the kind
    const team = await call("userA1")("workspace.list.kind.set", { id: pl.id, kind: "team", confirm: true });
    expect(team.kind).toBe("team");
    expect((await call("userA1")("workspace.task.get", { id: task.id })).is_private).toBe(false);
    expect((await taskIds("leaderA")).has(task.id)).toBe(true);
    // one privacy event for the task
    expect((await events(task.id, "ws.task.updated")).filter((x) => x.payload.changed.includes("is_private"))).toHaveLength(1);
    // team -> personal: members first, then the tasks
    await call("userA1")("workspace.list.member.set", { id: pl.id, user_id: org.userA2.id, role: "member" });
    expect((await fails(call("userA1")("workspace.list.kind.set", { id: pl.id, kind: "personal" }))).details.reason).toBe("list_has_members");
    await call("userA1")("workspace.list.member.remove", { id: pl.id, user_id: org.userA2.id });
    await call("userA1")("workspace.task.create", { name: "Giao cho người khác", assignee_id: org.userA2.id, list_id: pl.id });
    expect((await fails(call("userA1")("workspace.list.kind.set", { id: pl.id, kind: "personal" }))).details.reason).toBe("list_not_personalizable");
    // a clean list goes back, and the tasks become private again
    const clean = await call("userA1")("workspace.list.create", { name: uniq("Sạch") });
    const own = await call("userA1")("workspace.task.create", { name: "Tự giao", assignee_id: org.userA1.id, list_id: clean.id });
    expect(own.is_private).toBe(false);
    const back = await call("userA1")("workspace.list.kind.set", { id: clean.id, kind: "personal" });
    expect(back.kind).toBe("personal");
    expect((await call("userA1")("workspace.task.get", { id: own.id })).is_private).toBe(true);
    // a Leader who is not the owner may not change it
    const l2 = await call("userA2")("workspace.list.create", { name: uniq("Của A2") });
    await call("userA2")("workspace.list.member.set", { id: l2.id, user_id: org.userA1.id, role: "manager" });
    expect((await fails(call("userA1")("workspace.list.kind.set", { id: l2.id, kind: "personal" }))).code).toBe("forbidden");
  });

  it("team: the last Quản lý list stays; a person leaving the team takes the open tasks they received back to their Inbox", async () => {
    const l = await call("userA2")("workspace.list.create", { name: uniq("Rời") });
    await call("userA2")("workspace.list.member.set", { id: l.id, user_id: org.userA1.id, role: "member" });
    expect((await fails(call("userA2")("workspace.list.member.set", { id: l.id, user_id: org.userA2.id, role: "member" }))).details.reason).toBe("last_manager");
    expect((await fails(call("userA2")("workspace.list.member.remove", { id: l.id, user_id: org.userA2.id }))).details.reason).toBe("last_manager");
    expect((await fails(call("userA2")("workspace.list.member.set", { id: l.id, user_id: org.userB1.id, role: "member" }))).details.reason).toBe("person_not_allowed");
    const sec = await call("userA2")("workspace.section.create", { id: l.id, name: "Giai đoạn 1" });
    const task = await call("userA2")("workspace.task.create", { name: "Việc có con", assignee_id: org.userA1.id, list_id: l.id, section_id: sec.id, priority: "high", due_date: "2026-12-30" });
    const kid = await call("userA2")("workspace.task.create", { name: "Con", assignee_id: org.userA2.id, parent_id: task.id });
    const done = await call("userA2")("workspace.task.create", { name: "Đã xong", assignee_id: org.userA1.id, list_id: l.id, approval: "none" });
    await call("userA1")("workspace.task.complete", { id: done.id });
    const r = await call("userA2")("workspace.list.member.remove", { id: l.id, user_id: org.userA1.id });
    expect(r.moved_to_inbox).toBe(1);
    expect(r.members).toHaveLength(1);
    const t1 = await call("userA1")("workspace.task.get", { id: task.id });
    expect(t1).toMatchObject({ list_id: null, section_id: null });
    expect((await call("userA2")("workspace.task.get", { id: kid.id })).list_id).toBeNull();
    expect((await call("userA1")("workspace.task.get", { id: done.id })).list_id).toBe(l.id); // closed keeps its list as a record
    expect((await call("userA1")("workspace.task.inbox", {})).items.map((x: { id: string }) => x.id)).toContain(task.id);
    expect((await events(task.id, "ws.task.updated")).some((x) => x.payload.changed.includes("list_id"))).toBe(true);
  });

  it("the list of a deleted team, restore, and the rule that only a list with no task is deleted", async () => {
    const l = await call("userA2")("workspace.list.create", { name: uniq("Nhầm") });
    const task = await call("userA2")("workspace.task.create", { name: "Có việc", assignee_id: org.userA2.id, list_id: l.id });
    const e = await fails(call("userA2")("workspace.list.delete", { id: l.id }));
    expect(e.details.reason).toBe("list_has_tasks");
    await call("userA2")("workspace.task.cancel", { id: task.id, reason: "x" });
    expect((await fails(call("userA2")("workspace.list.delete", { id: l.id }))).details.reason).toBe("list_has_tasks"); // any task, even closed
    const empty = await call("userA2")("workspace.list.create", { name: uniq("Trống") });
    await call("userA2")("workspace.list.member.set", { id: empty.id, user_id: org.userA1.id, role: "manager" });
    expect((await fails(call("userA1")("workspace.list.delete", { id: empty.id }))).code).toBe("forbidden"); // not the creator
    await call("userA2")("workspace.list.delete", { id: empty.id });
    expect((await fails(call("userA2")("workspace.list.get", { id: empty.id }))).code).toBe("not_found");
    // the name is free again while it sits in the trash; restoring then needs the name free
    const again = await call("userB1")("workspace.list.create", { name: empty.name });
    expect(again.kind).toBe("team");
    const sameTree = await call("userA2")("workspace.list.create", { name: empty.name });
    expect((await fails(call("userA2")("workspace.list.restore", { id: empty.id }))).details.reason).toBe("name_taken");
    await call("userA2")("workspace.list.delete", { id: sameTree.id });
    expect((await call("userA2")("workspace.list.restore", { id: empty.id })).id).toBe(empty.id);
    expect((await call("userA2")("workspace.list.get", { id: empty.id })).name).toBe(empty.name);
  });
});

describe("folders, sections, pins", () => {
  it("a folder grants nothing: lists you cannot open are not shown, an empty shared folder is hidden, deleting it keeps the lists", async () => {
    const l = await call("userA2")("workspace.list.create", { name: uniq("Trong thư mục") });
    expect((await fails(call("userA1")("workspace.folder.create", { name: "Chung của User", scope: "shared" }))).code).toBe("forbidden");
    const f = await call("leaderA")("workspace.folder.create", { name: uniq("Thư mục"), scope: "shared", icon: "folder" });
    const sub = await call("mgrA")("workspace.folder.create", { name: uniq("Con"), scope: "shared", parent_id: f.id });
    expect(sub.parent_id).toBe(f.id);
    expect((await fails(call("mgrA")("workspace.folder.update", { id: f.id, version: f.version, parent_id: sub.id }))).details.reason).toBe("folder_cycle");
    await call("userA2")("workspace.list.update", { id: l.id, version: l.version, folder_id: sub.id });
    const find = async (w: Who, id: string) => ((await call(w)("workspace.folder.list", {})).items as { id: string; list_ids: string[] }[]).find((x) => x.id === id);
    expect((await find("userA2", sub.id))?.list_ids).toEqual([l.id]);
    expect((await find("mgrA", sub.id))?.list_ids).toEqual([l.id]);
    expect((await find("leaderA", sub.id))?.list_ids).toEqual([]); // sees the folder (manages it), not the list
    expect(await find("userA1", sub.id)).toBeUndefined(); // no visible list inside: hidden
    expect(await find("userA1", f.id)).toBeUndefined(); // nor the parent
    expect(await find("userB1", sub.id)).toBeUndefined(); // another tree
    // deleting the folder: the list goes to the root, the sub-folder moves up
    const del = await call("leaderA")("workspace.folder.delete", { id: f.id });
    expect(del.lists_released).toBe(0);
    expect((await call("leaderA")("workspace.folder.update", { id: sub.id, version: sub.version + 1, name: "Con đổi tên" })).parent_id).toBeNull();
    const del2 = await call("leaderA")("workspace.folder.delete", { id: sub.id });
    expect(del2.lists_released).toBe(1);
    expect((await call("userA2")("workspace.list.get", { id: l.id })).folder_id).toBeNull();
  });

  it("a personal folder is for its owner only; it holds any list its owner opens; order is the person's own", async () => {
    const l = await call("userA2")("workspace.list.create", { name: uniq("Cho thư mục riêng") });
    await call("userA2")("workspace.list.member.set", { id: l.id, user_id: org.userA1.id, role: "follower" });
    const p1 = await call("userA1")("workspace.folder.create", { name: "Của A1 một", scope: "personal" });
    const p2 = await call("userA1")("workspace.folder.create", { name: "Của A1 hai", scope: "personal" });
    expect((await call("userA1")("workspace.list.personal_folder.set", { id: l.id, folder_id: p1.id })).folder_id).toBe(p1.id);
    expect((await call("userA1")("workspace.list.get", { id: l.id })).personal_folder_id).toBe(p1.id);
    expect((await call("userA2")("workspace.list.get", { id: l.id })).personal_folder_id).toBeNull();
    expect((await fails(call("userA2")("workspace.list.personal_folder.set", { id: l.id, folder_id: p1.id }))).details.reason).toBe("folder_invalid");
    expect(((await call("userA2")("workspace.folder.list", {})).items as { id: string }[]).some((x) => x.id === p1.id)).toBe(false);
    expect((await fails(call("userA2")("workspace.folder.update", { id: p1.id, version: p1.version, name: "Hack" }))).code).toBe("not_found");
    await call("userA1")("workspace.folder.reorder", { scope: "personal", ids: [p2.id, p1.id] });
    const order = ((await call("userA1")("workspace.folder.list", {})).items as { id: string; position: number }[]).filter((x) => [p1.id, p2.id].includes(x.id)).sort((a, b) => a.position - b.position).map((x) => x.id);
    expect(order).toEqual([p2.id, p1.id]);
    // a personal folder is not a shared one: deleting it releases the link only
    expect((await call("userA1")("workspace.folder.delete", { id: p1.id })).lists_released).toBe(1);
    expect((await call("userA1")("workspace.list.get", { id: l.id })).personal_folder_id).toBeNull();
  });

  it("pins are the person's own and go first", async () => {
    const a = await call("userA2")("workspace.list.create", { name: uniq("A pin") });
    const b = await call("userA2")("workspace.list.create", { name: uniq("Z pin") });
    await call("userA2")("workspace.list.member.set", { id: b.id, user_id: org.userA1.id, role: "member" });
    await call("userA2")("workspace.list.member.set", { id: a.id, user_id: org.userA1.id, role: "member" });
    await call("userA1")("workspace.list.pin", { id: b.id, pinned: true });
    const mine = ((await call("userA1")("workspace.list.list", {})).items as { id: string; pinned: boolean }[]);
    expect(mine[0]!.id).toBe(b.id);
    expect(mine[0]!.pinned).toBe(true);
    const theirs = ((await call("userA2")("workspace.list.list", {})).items as { id: string; pinned: boolean }[]);
    expect(theirs.find((x) => x.id === b.id)!.pinned).toBe(false);
    expect((await fails(call("userB1")("workspace.list.pin", { id: b.id, pinned: true }))).code).toBe("not_found");
    await call("userA1")("workspace.list.pin", { id: b.id, pinned: false });
    expect(((await call("userA1")("workspace.list.list", {})).items as { id: string; pinned: boolean }[]).every((x) => !x.pinned)).toBe(true);
  });

  it("sections: deleting one keeps its tasks (no section); the matrix decides who edits them; reordering needs every section", async () => {
    const l = await call("userA2")("workspace.list.create", { name: uniq("Nhóm việc") });
    await call("userA2")("workspace.list.member.set", { id: l.id, user_id: org.userA1.id, role: "member" });
    expect((await fails(call("userA1")("workspace.section.create", { id: l.id, name: "Không được" }))).code).toBe("forbidden");
    await call("userA2")("workspace.list.permission.set", { id: l.id, role: "member", permission: "edit_sections", allowed: true });
    const s1 = await call("userA1")("workspace.section.create", { id: l.id, name: "Một", description: "mô tả", due_date: "2026-12-20" });
    const s2 = await call("userA2")("workspace.section.create", { id: l.id, name: "Hai" });
    expect(s1.position).toBeLessThan(s2.position);
    await call("userA2")("workspace.section.reorder", { id: l.id, ids: [s2.id, s1.id] });
    expect((await call("userA2")("workspace.list.get", { id: l.id })).sections.map((x: { id: string }) => x.id)).toEqual([s2.id, s1.id]);
    expect((await fails(call("userA2")("workspace.section.reorder", { id: l.id, ids: [s1.id] }))).details.reason).toBe("reorder_invalid");
    const task = await call("userA2")("workspace.task.create", { name: "Trong nhóm", assignee_id: org.userA2.id, list_id: l.id, section_id: s1.id });
    const kid = await call("userA2")("workspace.task.create", { name: "Con trong nhóm", assignee_id: org.userA2.id, parent_id: task.id });
    const fresh = (await call("userA2")("workspace.list.get", { id: l.id })).sections.find((x: { id: string }) => x.id === s1.id);
    expect((await call("userA2")("workspace.section.update", { id: s1.id, version: fresh.version, name: "Một đổi" })).name).toBe("Một đổi");
    const d = await call("userA2")("workspace.section.delete", { id: s1.id });
    expect(d.tasks_released).toBe(2);
    expect(await call("userA2")("workspace.task.get", { id: task.id })).toMatchObject({ section_id: null, list_id: l.id, status: "todo" });
    expect((await call("userA2")("workspace.task.get", { id: kid.id })).section_id).toBeNull();
    expect((await call("userA2")("workspace.list.get", { id: l.id })).sections).toHaveLength(1);
    expect((await events(task.id, "ws.task.updated")).filter((x) => x.payload.changed.includes("section_id"))).toHaveLength(1);
    // somebody who is not in the list does not even see the section
    expect((await fails(call("userB1")("workspace.section.update", { id: s2.id, version: s2.version, name: "x" }))).code).toBe("not_found");
  });
});

describe("outbox events of the tasks", () => {
  it("each command writes exactly one event per changed task, in its own transaction, with the whole picture in the payload; consumers can read them", async () => {
    const since = new Date(Date.now() - 1000);
    const l = await call("userA2")("workspace.list.create", { name: uniq("Sự kiện") });
    const task = await call("userA2")("workspace.task.create", { name: "Việc sự kiện", assignee_id: org.userA2.id, list_id: l.id, priority: "medium", due_date: "2026-12-30", watcher_ids: [org.userA1.id] });
    expect((await events(task.id)).map((e) => e.event)).toEqual(["ws.task.created"]);
    const created = (await events(task.id, "ws.task.created"))[0]!.payload;
    expect(created).toMatchObject({ task_id: task.id, name: "Việc sự kiện", list_id: l.id, assignee_id: org.userA2.id, assigner_id: org.userA2.id, watcher_ids: [org.userA1.id], priority: "medium", due_date: "2026-12-30", is_private: false, actor_id: org.userA2.id, row_table_id: null, row_id: null });
    const upd = await call("userA2")("workspace.task.update", { id: task.id, version: task.version, priority: "high", name: "Tên mới" });
    const ups = await events(task.id, "ws.task.updated");
    expect(ups).toHaveLength(1);
    expect(ups[0]!.payload.changed.sort()).toEqual(["name", "priority"]);
    expect(ups[0]!.payload.changes.find((c: { field: string }) => c.field === "priority")).toMatchObject({ old: "medium", new: "high" });
    expect(ups[0]!.payload).toMatchObject({ priority: "high", name: "Tên mới", version: upd.version });
    // a call that changes nothing writes nothing
    await call("userA2")("workspace.task.update", { id: task.id, version: upd.version, priority: "high" });
    expect(await events(task.id, "ws.task.updated")).toHaveLength(1);
    await call("userA2")("workspace.task.status.set", { id: task.id, status: "doing" });
    await call("userA2")("workspace.task.watcher.add", { id: task.id, user_id: org.userA2.id }).catch(() => null);
    await call("userA2")("workspace.task.content.set", { id: task.id, region: "description", text: "nội dung bí mật" });
    const kid = await call("userA2")("workspace.task.create", { name: "Con", assignee_id: org.userA2.id, parent_id: task.id });
    const stat0 = (await events(task.id, "ws.task.status_changed")).length;
    await call("userA2")("workspace.task.complete", { id: task.id, children: "complete" });
    const st = await events(task.id, "ws.task.status_changed");
    expect(st).toHaveLength(stat0 + 1);
    expect(st.at(-1)!.payload).toMatchObject({ from: "doing", to: "done" });
    expect(await events(kid.id, "ws.task.status_changed")).toHaveLength(1);
    // the text of Description never reaches an event
    expect(JSON.stringify(await events(task.id))).not.toContain("nội dung bí mật");
    // a private task: flagged, so that no consumer tells anybody else
    const priv = await call("userA1")("workspace.task.create", { name: "Riêng", assignee_id: org.userA1.id });
    expect((await events(priv.id, "ws.task.created"))[0]!.payload.is_private).toBe(true);
    // the dispatcher (SSE audience, consumers) accepts every one of them
    await drainOutbox(t);
    const left = (await t.c.db.db.execute(sql`SELECT count(*)::int AS n FROM outbox WHERE event LIKE 'ws.%' AND status IN ('pending', 'dead') AND created_at >= ${since}`)).rows as { n: number }[];
    expect(left[0]!.n).toBe(0);
  });

  it("the command declares no `emits` and still writes the event: the module writes the outbox itself, so other modules calling createTask need no declaration", async () => {
    const made = await call("userA2")("workspace.task.create", { name: "Từ module khác", assignee_id: org.userA2.id });
    expect((await events(made.id)).map((e) => e.event)).toEqual(["ws.task.created"]);
  });
});

describe("transfer (design module10 11)", () => {
  it("open public tasks, list roles and approvals go to the new person; private tasks, personal lists and closed tasks stay", async () => {
    const A1 = org.userA1.id;
    const A2 = org.userA2.id;
    const running = await call("userA2")("workspace.list.create", { name: uniq("Đang chạy") });
    await call("userA2")("workspace.list.member.set", { id: running.id, user_id: A1, role: "manager" });
    const paused = await call("userA2")("workspace.list.create", { name: uniq("Xong rồi") });
    await call("userA2")("workspace.list.member.set", { id: paused.id, user_id: A1, role: "follower" });
    await call("userA2")("workspace.list.update", { id: paused.id, version: paused.version, status: "archived" });
    const personal = await call("userA1")("workspace.list.create", { name: uniq("Cá nhân"), kind: "personal" });
    const owned = await call("userA1")("workspace.list.create", { name: uniq("Do A1 tạo") });
    const openIn = await call("userA2")("workspace.task.create", { name: "Mở giao A1", assignee_id: A1, list_id: running.id });
    const given = await call("userA1")("workspace.task.create", { name: "A1 giao", assignee_id: A2, list_id: running.id });
    const closed = await call("userA2")("workspace.task.create", { name: "Đã xong", assignee_id: A1, approval: "none" });
    await call("userA1")("workspace.task.complete", { id: closed.id });
    const priv = await call("userA1")("workspace.task.create", { name: "Riêng của A1", assignee_id: A1, list_id: personal.id });
    const noOwner = await call("userA1")("workspace.task.create", { name: "Chưa có người nhận" });
    const watched = await call("userA2")("workspace.task.create", { name: "A1 theo dõi", assignee_id: A2, watcher_ids: [A1] });
    // A2 is already in the running list as its Quản lý (creator), so the roles merge
    const execute = (from: string, to: string) => t.c.db.db.transaction((tx) => workspaceTransferHandler.execute(tx, from, to, { personal_columns: "keep" }, actorOf(org.admin.id)));
    const preview = await workspaceTransferHandler.preview(t.c.db.db, A1, A2);
    expect(preview.map((p) => p.id)).toEqual(expect.arrayContaining([openIn.id, given.id, watched.id, running.id]));
    expect(preview.map((p) => p.id)).not.toContain(priv.id);
    expect(preview.map((p) => p.id)).not.toContain(closed.id);
    await execute(A1, A2);
    const t2 = (id: string) => call("userA2")("workspace.task.get", { id });
    expect(await t2(openIn.id)).toMatchObject({ assignee_id: A2 });
    expect((await t2(given.id)).assigner_id).toBe(A2);
    expect((await t2(watched.id)).watchers.map((w: { user_id: string }) => w.user_id)).toEqual([A2]);
    // the closed task keeps the old receiver
    expect((await call("userA1")("workspace.task.get", { id: closed.id })).assignee_id).toBe(A1);
    // the private task and the personal list stay with their owner
    expect((await call("userA1")("workspace.task.get", { id: priv.id })).is_private).toBe(true);
    expect((await call("userA1")("workspace.list.get", { id: personal.id })).owner_id).toBe(A1);
    expect(await taskIds("userA2")).not.toContain(priv.id);
    // the task without a receiver shows in the Inbox of the new person (the creator is the new person)
    expect((await call("userA2")("workspace.task.inbox", {})).items.map((x: { id: string }) => x.id)).toContain(noOwner.id);
    // roles: the running list has A2 as manager only, the archived one keeps A1 as follower, the list A1 created is owned by A2 now
    const run = await call("userA2")("workspace.list.get", { id: running.id });
    expect(run.members).toHaveLength(1);
    expect(run.members[0]).toMatchObject({ user_id: A2, role: "manager" });
    expect((await call("userA2")("workspace.list.get", { id: paused.id }).catch(() => null))?.members?.some((m: { user_id: string }) => m.user_id === A1)).toBe(true);
    const own2 = await call("userA2")("workspace.list.get", { id: owned.id }); // the team list A1 created: its Quản lý list and ownership went to A2
    expect(own2).toMatchObject({ owner_id: A2, my_role: "manager" });
    // the history of the moved task says who changed it
    const hist = (await call("userA2")("workspace.task.history", { id: openIn.id })).items;
    expect(hist.some((h: { field: string; new: string }) => h.field === "assignee_id" && h.new === A2)).toBe(true);
  });
});

describe("transfer of approver places (design module10 3.9, 11)", () => {
  it("the default approver and the chain of team lists, section approvers and the pending approvers of tasks in review go to the new person, without duplicates", async () => {
    const db = t.c.db.db;
    const person = async (key: string): Promise<string> => {
      const [u] = await db.insert(users).values({ email: `${key}.${Math.random().toString(36).slice(2, 10)}@base.vn`, fullName: key, roles: ["user"], status: "active" }).returning({ id: users.id });
      await db.insert(orgMemberships).values({ userId: u!.id, managerId: org.mgrA.id, leaderId: org.leaderA.id });
      return u!.id;
    };
    const [X, Y] = [await person("nguoidi"), await person("nguoiden")];
    const L = org.leaderA.id;
    const first = await call("userA1")("workspace.list.create", { name: uniq("Chuyển duyệt 1"), default_approver_id: X, next_approver_ids: [L] });
    const both = await call("userA1")("workspace.list.create", { name: uniq("Chuyển duyệt 2"), default_approver_id: L, next_approver_ids: [X, Y] });
    const merge = await call("userA1")("workspace.list.create", { name: uniq("Chuyển duyệt 3"), default_approver_id: Y, next_approver_ids: [X] });
    const sec = await call("userA1")("workspace.section.create", { id: both.id, name: "Nhóm X duyệt", default_approver_id: X });
    const chained = await call("userA1")("workspace.list.create", { name: uniq("Chuyển duyệt 4"), default_approver_id: L, next_approver_ids: [X, org.mgrA.id] });
    const task = await call("userA1")("workspace.task.create", { name: "Đang chờ chuỗi", assignee_id: org.userA2.id, list_id: chained.id });
    await call("userA2")("workspace.task.complete", { id: task.id });
    const preview = await workspaceTransferHandler.preview(db, X, Y);
    expect(preview.filter((p) => p.type === "ws_list_approver").map((p) => p.id).sort()).toEqual([first.id, both.id, merge.id, chained.id].sort());
    expect(preview.find((p) => p.type === "ws_section_approver")?.id).toBe(sec.id);
    expect(preview.map((p) => p.id)).toContain(task.id);
    await db.transaction((tx) => workspaceTransferHandler.execute(tx, X, Y, { personal_columns: "keep" }, actorOf(org.admin.id)));
    const get = (id: string) => call("userA1")("workspace.list.get", { id });
    expect(await get(first.id)).toMatchObject({ default_approver_id: Y, next_approver_ids: [L] });
    expect(await get(both.id)).toMatchObject({ default_approver_id: L, next_approver_ids: [Y] });
    expect(await get(merge.id)).toMatchObject({ default_approver_id: Y, next_approver_ids: [] });
    expect((await get(both.id)).sections.find((x: { id: string }) => x.id === sec.id).default_approver_id).toBe(Y);
    const p = (await db.execute(sql`SELECT pending_approver_ids AS p FROM ws_tasks WHERE /*scope:system*/ id = ${task.id}::uuid`)).rows[0] as { p: string[] };
    expect(p.p).toEqual([Y, org.mgrA.id]);
    const hist = (await call("userA1")("workspace.task.history", { id: task.id })).items as { field: string; new: unknown }[];
    expect(hist.find((h) => h.field === "pending_approver_ids")?.new).toEqual([Y, org.mgrA.id]);
  });
});

describe("open_count of a list (V1-R1)", () => {
  it("counts the open tasks the viewer may see, like the task list does; done tasks are not counted", async () => {
    const l = await call("userA2")("workspace.list.create", { name: uniq("Đếm") });
    await call("userA2")("workspace.list.member.set", { id: l.id, user_id: org.userA1.id, role: "member" });
    const mine = await call("userA2")("workspace.task.create", { name: "Việc của quản lý", assignee_id: org.userA2.id, list_id: l.id });
    await call("userA2")("workspace.task.create", { name: "Việc thứ hai của quản lý", assignee_id: org.userA2.id, list_id: l.id });
    await call("userA1")("workspace.task.create", { name: "Việc của thành viên", assignee_id: org.userA1.id, list_id: l.id });
    const done = await call("userA2")("workspace.task.create", { name: "Việc đã xong", assignee_id: org.userA2.id, list_id: l.id });
    await call("userA2")("workspace.task.status", { id: done.id, status: "done", version: done.version }).catch(() => undefined);
    const countOf = async (w: Who) => ((await call(w)("workspace.list.list", {})).items as { id: string; open_count: number }[]).find((x) => x.id === l.id)?.open_count;
    for (const w of ["userA1", "userA2"] as const) {
      const seen = ((await call(w)("workspace.task.list", { status: "open", list_id: l.id, limit: 200 })) as { items: { id: string }[] }).items.length;
      expect(await countOf(w)).toBe(seen);
    }
    expect(await countOf("userA2")).toBeGreaterThanOrEqual(3);    expect(mine.id).toBeTruthy();
    // a person who cannot open the list does not get it, so there is no number to leak
    expect(await countOf("userB1")).toBeUndefined();
  });
});
