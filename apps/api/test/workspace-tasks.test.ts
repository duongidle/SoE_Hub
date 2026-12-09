import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { activeToken, seedOrg, type Org } from "./fixtures";
import { as, actorOf, fails } from "./dh-helpers";
import { makeApp, type TestApp } from "./helpers";
import { makeList } from "./workspace-helpers";

/** Stage 10A1: tasks, sub-tasks, meetings, status, privacy, Inbox, history (design module10 2.1, 3, 4.0). Invented data only. */
let t: TestApp;
let org: Org;
let userA1: ReturnType<typeof as>;
let userA2: ReturnType<typeof as>;
let leaderA: ReturnType<typeof as>;
let mgrA: ReturnType<typeof as>;
let mgrB: ReturnType<typeof as>;
let admin: ReturnType<typeof as>;
let guest: ReturnType<typeof as>;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  userA1 = as(t, org.userA1.id);
  userA2 = as(t, org.userA2.id);
  leaderA = as(t, org.leaderA.id);
  mgrA = as(t, org.mgrA.id);
  mgrB = as(t, org.mgrB.id);
  admin = as(t, org.admin.id);
  guest = as(t, org.guestData.id);
});
afterAll(async () => {
  await t.close();
});

type Task = { id: string; version: number; status: string; is_private: boolean; due_date: string | null; due_at: string | null; priority: string | null; assignee_id: string | null; list_id: string | null; parent_id: string | null; due_change_count: number };
const day = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
const mk = (who: typeof userA1, o: Record<string, unknown> = {}) => who("workspace.task.create", { name: "Soạn kịch bản demo", ...o }) as Promise<Task>;
const ids = (r: unknown) => (r as { items: { id: string }[] }).items.map((x) => x.id);
const inbox = async (who: typeof userA1) => ids(await who("workspace.task.inbox", { limit: 200 }));

describe("create and who may use Workhub", () => {
  it("Manager, Leader and User create; Admin and Guest are refused; nobody gets in from another tree", async () => {
    expect((await mk(userA1)).id).toBeTruthy();
    expect((await mk(leaderA)).id).toBeTruthy();
    expect((await mk(mgrA)).id).toBeTruthy();
    expect((await fails(mk(admin))).code).toBe("forbidden");
    expect((await fails(mk(guest))).code).toBe("forbidden");
    expect((await fails(admin("workspace.task.list", {}))).code).toBe("forbidden");
    expect((await fails(mk(userA1, { assignee_id: org.userB1.id }))).details.reason).toBe("person_not_allowed");
    expect((await fails(mk(userA1, { assignee_id: org.guestData.id }))).details.reason).toBe("person_not_allowed");
    expect((await fails(mk(userA1, { watcher_ids: [org.userB1.id] }))).details.reason).toBe("person_not_allowed");
  });

  it("the giver is the caller; another giver is refused (only the system account names one)", async () => {
    const x = await mk(userA1, { assignee_id: org.userA2.id });
    const g = await userA1("workspace.task.get", { id: x.id });
    expect(g.assigner_id).toBe(org.userA1.id);
    expect((await fails(mk(userA1, { assigner_id: org.userA2.id }))).details.reason).toBe("assigner_forbidden");
  });

  it("the same Idempotency-Key twice creates one task", async () => {
    const key = `key-${randomUUID()}`;
    const run = () => t.c.executor.execute("workspace.task.create", { name: "Gửi báo giá một lần" }, { actor: actorOf(org.userA1.id), requestId: randomUUID(), idempotencyKey: key });
    const a = await run();
    const b = await run();
    expect(b.replayed).toBe(true);
    expect((a.result as Task).id).toBe((b.result as Task).id);
    const n = await t.c.db.db.execute(sql`SELECT count(*)::int AS n FROM ws_tasks WHERE /*scope:system*/ name = 'Gửi báo giá một lần' AND assigner_id = ${org.userA1.id}::uuid`);
    expect((n.rows[0] as { n: number }).n).toBe(1);
  });

  it("validates dates, estimate step and the list", async () => {
    expect((await fails(mk(userA1, { due_time: "09:00" }))).details.reason).toBe("due_time_without_date");
    expect((await fails(mk(userA1, { estimate_min: 7 }))).code).toBe("validation_error");
    expect((await fails(mk(userA1, { list_id: randomUUID() }))).code).toBe("not_found");
    const a = await mk(userA1, { due_date: day(3), due_time: "17:30" });
    expect(a.due_date).toBe(day(3));
    expect(a.due_at).toBe(new Date(`${day(3)}T17:30:00+07:00`).toISOString());
  });
});

describe("privacy (design 4.0)", () => {
  it("a self-assigned task with no list, no followers is private: only the owner sees it, not the Leader, Manager or Admin", async () => {
    const p = await mk(userA1, { assignee_id: org.userA1.id, due_date: day(2), priority: "low" });
    expect(p.is_private).toBe(true);
    expect(ids(await userA1("workspace.task.list", { limit: 200 }))).toContain(p.id);
    for (const who of [leaderA, mgrA, userA2]) {
      expect(ids(await who("workspace.task.list", { limit: 200, status: "all" }))).not.toContain(p.id);
      expect((await fails(who("workspace.task.get", { id: p.id }))).code).toBe("not_found");
      expect((await fails(who("workspace.task.update", { id: p.id, version: 1, name: "chen vào" }))).code).toBe("not_found");
    }
    expect((await fails(admin("workspace.task.get", { id: p.id }))).code).toBe("forbidden");
  });

  it("becomes public when a follower is added, and private again when the follower leaves; the change is in the history", async () => {
    const p = await mk(userA1, { assignee_id: org.userA1.id });
    expect(p.is_private).toBe(true);
    const add = await userA1("workspace.task.watcher.add", { id: p.id, user_id: org.userA2.id });
    expect(add.is_private).toBe(false);
    expect(ids(await userA2("workspace.task.list", { limit: 200 }))).toContain(p.id);
    expect(ids(await leaderA("workspace.task.list", { limit: 200 }))).toContain(p.id);
    const rm = await userA1("workspace.task.watcher.remove", { id: p.id, user_id: org.userA2.id });
    expect(rm.is_private).toBe(true);
    expect(ids(await leaderA("workspace.task.list", { limit: 200 }))).not.toContain(p.id);
    const h = (await userA1("workspace.task.history", { id: p.id })).items as { field: string; new: unknown }[];
    expect(h.filter((x) => x.field === "is_private").map((x) => x.new)).toEqual([false, true]);
  });

  it("a task in a personal list stays private; changing the receiver or moving it to a team list makes it public", async () => {
    const personal = await makeList(t, { ownerId: org.userA1.id, treeId: org.mgrA.id, kind: "personal" });
    const team = await makeList(t, { ownerId: org.userA1.id, treeId: org.mgrA.id, members: [{ userId: org.userA1.id, role: "manager" }, { userId: org.userA2.id, role: "member" }] });
    const p = await mk(userA1, { assignee_id: org.userA1.id, list_id: personal });
    expect(p.is_private).toBe(true);
    expect((await fails(mk(userA1, { assignee_id: org.userA2.id, list_id: personal }))).details.reason).toBe("personal_list_self_only");
    expect((await fails(userA1("workspace.task.update", { id: p.id, version: p.version, assignee_id: org.userA2.id }))).details.reason).toBe("personal_list_self_only");
    const moved = await userA1("workspace.task.update", { id: p.id, version: p.version, list_id: team });
    expect(moved.is_private).toBe(false);
    expect(ids(await userA2("workspace.task.list", { limit: 200 }))).toContain(p.id);
    // nobody else can put a task in somebody's personal list
    expect((await fails(mk(userA2, { assignee_id: org.userA2.id, list_id: personal }))).code).toBe("not_found");
  });

  it("a row of the Deal datahub makes it public, a row of an ordinary datahub keeps it private (the condition lives in the function)", async () => {
    const { recomputePrivacy } = await import("../src/modules/workspace");
    const { makeTable } = await import("./dh-helpers");
    const { unlimit } = await import("./dh-helpers");
    await unlimit(t, org.userA1.id);
    const tb = await makeTable(userA1, {});
    const p = await mk(userA1, { assignee_id: org.userA1.id });
    const db = t.c.db.db;
    await db.execute(sql`UPDATE ws_tasks SET row_table_id = ${tb.tableId}::uuid, row_id = ${randomUUID()}::uuid WHERE /*scope:system*/ id = ${p.id}::uuid`);
    await recomputePrivacy(db, { ids: [p.id] });
    expect((await userA1("workspace.task.get", { id: p.id })).is_private).toBe(true);
    await db.execute(sql`UPDATE dh_datahubs SET system_key = 'deal' WHERE /*scope:system*/ id = ${tb.dhId}::uuid`);
    const changed = await recomputePrivacy(db, { ids: [p.id] });
    expect(changed).toEqual([{ id: p.id, isPrivate: false }]);
  });
});

describe("Inbox (design 2.1)", () => {
  it("lists open tasks that miss a place, a priority, a deadline or a receiver, and drops them once complete", async () => {
    const full = await mk(userA1, { assignee_id: org.userA1.id, list_id: await makeList(t, { ownerId: org.userA1.id, treeId: org.mgrA.id, kind: "personal" }), priority: "high", due_date: day(5) });
    const noPrio = await mk(userA1, { assignee_id: org.userA1.id, due_date: day(5) });
    const noDue = await mk(userA1, { assignee_id: org.userA1.id, priority: "low" });
    const noReceiver = await mk(userA1, { due_date: day(5), priority: "low" });
    const forMe = await mk(userA2, { assignee_id: org.userA1.id });
    const box = await inbox(userA1);
    expect(box).not.toContain(full.id);
    for (const x of [noPrio, noDue, noReceiver, forMe]) expect(box).toContain(x.id);
    // somebody else's Inbox has none of these
    expect(await inbox(userA2)).not.toContain(noPrio.id);
    const fixed = await userA1("workspace.task.update", { id: noPrio.id, version: noPrio.version, priority: "medium", list_id: await makeList(t, { ownerId: org.userA1.id, treeId: org.mgrA.id, kind: "personal" }) });
    expect(fixed.priority).toBe("medium");
    expect(await inbox(userA1)).not.toContain(noPrio.id);
    await userA1("workspace.task.complete", { id: noDue.id });
    expect(await inbox(userA1)).not.toContain(noDue.id);
    expect(ids(await userA1("workspace.task.list", { in_inbox: true, limit: 200 }))).toContain(noReceiver.id);
  });

  it("a meeting needs no priority and a sub-task follows its parent's place", async () => {
    const start = new Date(Date.now() + 86400_000).toISOString();
    const list = await makeList(t, { ownerId: org.userA1.id, treeId: org.mgrA.id, kind: "personal" });
    const meet = await mk(userA1, { kind: "meeting", plan_start: start, assignee_id: org.userA1.id, list_id: list });
    expect(await inbox(userA1)).not.toContain(meet.id);
    const parent = await mk(userA1, { assignee_id: org.userA1.id, list_id: list, priority: "high", due_date: day(9) });
    const child = await mk(userA1, { assignee_id: org.userA1.id, parent_id: parent.id, priority: "low", due_date: day(8) });
    expect(child.list_id).toBe(list);
    expect(await inbox(userA1)).not.toContain(child.id);
    const nameless = await mk(userA1, { assignee_id: org.userA1.id, parent_id: parent.id, priority: "low" });
    expect(await inbox(userA1)).toContain(nameless.id); // no deadline
  });
});

describe("update: who changes what", () => {
  it("the receiver cannot change the deadline, the receiver or the name; changes priority, planning and fills empty fields; the giver changes all", async () => {
    const x = await mk(userA1, { assignee_id: org.userA2.id, due_date: day(4) });
    const bad = (patch: Record<string, unknown>) => fails(userA2("workspace.task.update", { id: x.id, version: x.version, ...patch }));
    expect((await bad({ due_date: day(9) })).details.reason).toBe("field_forbidden");
    expect((await bad({ assignee_id: org.userA1.id })).details.field).toBe("assignee_id");
    expect((await bad({ name: "Đổi tên" })).code).toBe("forbidden");
    const ok = await userA2("workspace.task.update", { id: x.id, version: x.version, priority: "high", estimate_min: 90, plan_start: new Date().toISOString() });
    expect(ok.priority).toBe("high");
    const [y] = [await mk(userA1, { assignee_id: org.userA2.id })];
    const filled = await userA2("workspace.task.update", { id: y.id, version: y.version, due_date: day(6) });
    expect(filled.due_date).toBe(day(6));
    expect((await fails(userA2("workspace.task.update", { id: y.id, version: filled.version, due_date: day(7) }))).code).toBe("forbidden");
    const giver = await userA1("workspace.task.update", { id: x.id, version: ok.version, due_date: day(10), name: "Tên mới" });
    expect(giver.due_change_count).toBe(1);
    expect(giver.name).toBe("Tên mới");
    expect((await fails(userA1("workspace.task.update", { id: x.id, version: 1, name: "cũ" }))).code).toBe("conflict");
  });

  it("a Leader edits a task of the team with no list; in a list managed by someone else the Leader only reads", async () => {
    const x = await mk(userA1, { assignee_id: org.userA1.id, watcher_ids: [org.userA2.id] });
    expect((await leaderA("workspace.task.update", { id: x.id, version: x.version, name: "Leader sửa" })).name).toBe("Leader sửa");
    const list = await makeList(t, { ownerId: org.userA2.id, treeId: org.mgrA.id, members: [{ userId: org.userA2.id, role: "manager" }, { userId: org.userA1.id, role: "member" }] });
    const y = await mk(userA1, { assignee_id: org.userA1.id, list_id: list, watcher_ids: [org.userA2.id] });
    expect(ids(await leaderA("workspace.task.list", { limit: 200 }))).toContain(y.id);
    expect((await fails(leaderA("workspace.task.update", { id: y.id, version: y.version, name: "x" }))).code).toBe("forbidden");
    // the list manager and the Manager of the tree do; the Manager of the other tree sees nothing
    expect((await userA2("workspace.task.update", { id: y.id, version: y.version, name: "Quản lý list sửa" })).name).toBe("Quản lý list sửa");
    expect((await fails(mgrB("workspace.task.get", { id: y.id }))).code).toBe("not_found");
    expect((await mgrA("workspace.task.get", { id: y.id })).can.edit_all).toBe(true);
  });

  it("the history records each field with who, how and the old and new value, and never the text of Description or Result", async () => {
    const x = await mk(userA1, { assignee_id: org.userA2.id });
    await userA1("workspace.task.update", { id: x.id, version: x.version, priority: "low", due_date: day(3) });
    await userA1("workspace.task.content.set", { id: x.id, region: "description", text: "Bí mật nội bộ về khách A" });
    const h = (await userA1("workspace.task.history", { id: x.id })).items as { field: string; old: unknown; new: unknown; via: string; actor_id: string }[];
    expect(h.map((r) => r.field)).toEqual(expect.arrayContaining(["create", "priority", "due_date", "content:description"]));
    expect(h.find((r) => r.field === "priority")).toMatchObject({ old: null, new: "low", actor_id: org.userA1.id });
    expect(JSON.stringify(h)).not.toContain("Bí mật");
    const audit = await t.c.db.db.execute(sql`SELECT details FROM audit_log WHERE /*scope:system*/ target_id = ${x.id}`);
    expect(JSON.stringify(audit.rows)).not.toContain("Bí mật");
  });

  it("Description: the giver's side; Result: the receiver and the followers; the version guards a second writer", async () => {
    const x = await mk(userA1, { assignee_id: org.userA2.id, watcher_ids: [org.leaderA.id] });
    expect((await fails(userA2("workspace.task.content.set", { id: x.id, region: "description", text: "x" }))).code).toBe("forbidden");
    const a = await userA2("workspace.task.content.set", { id: x.id, region: "result", text: "Đã gửi" });
    expect(a.version).toBe(1);
    expect((await leaderA("workspace.task.content.set", { id: x.id, region: "result", text: "Bổ sung", version: 1 })).version).toBe(2);
    expect((await fails(userA2("workspace.task.content.set", { id: x.id, region: "result", text: "cũ", version: 1 }))).code).toBe("conflict");
    const g = await userA2("workspace.task.get", { id: x.id });
    expect(g.contents).toMatchObject([{ region: "result", text: "Bổ sung", version: 2 }]);
  });
});

describe("status", () => {
  it("tick is done when the task needs no approval; only the receiver ticks; closed tasks reopen by the giver", async () => {
    const x = await mk(userA1, { assignee_id: org.userA2.id, approval: "none" });
    expect((await fails(userA1("workspace.task.complete", { id: x.id }))).code).toBe("forbidden");
    expect((await userA2("workspace.task.status.set", { id: x.id, status: "doing" })).status).toBe("doing");
    const done = await userA2("workspace.task.complete", { id: x.id });
    expect(done.status).toBe("done");
    expect((await fails(userA2("workspace.task.complete", { id: x.id }))).details.reason).toBe("task_closed");
    expect((await fails(userA2("workspace.task.reopen", { id: x.id }))).code).toBe("forbidden");
    expect((await userA1("workspace.task.reopen", { id: x.id })).status).toBe("doing");
  });

  it("cancel needs a reason and the giver; wont_do only for a self-assigned task and the receiver reopens it", async () => {
    const x = await mk(userA1, { assignee_id: org.userA2.id });
    expect((await fails(userA1("workspace.task.cancel", { id: x.id, reason: " " }))).code).toBe("validation_error");
    expect((await fails(userA2("workspace.task.cancel", { id: x.id, reason: "thử" }))).code).toBe("forbidden");
    const c = await userA1("workspace.task.cancel", { id: x.id, reason: "Tạo nhầm" });
    expect(c.status).toBe("cancelled");
    expect(ids(await userA1("workspace.task.list", { limit: 200 }))).not.toContain(x.id);
    expect(ids(await userA1("workspace.task.list", { limit: 200, status: "closed" }))).toContain(x.id);
    expect((await fails(userA1("workspace.task.wont_do", { id: (await mk(userA1, { assignee_id: org.userA2.id })).id }))).code).toBe("forbidden");
    const own = await mk(userA1, { assignee_id: org.userA1.id });
    expect((await userA1("workspace.task.wont_do", { id: own.id })).status).toBe("wont_do");
    expect((await userA1("workspace.task.reopen", { id: own.id })).status).toBe("doing");
  });

  it("human_only: every AI channel is refused on a status change, a person is not", async () => {
    const x = await mk(userA1, { assignee_id: org.userA1.id, human_only: true });
    const tk = await activeToken(t, org.userA1.id, []);
    const actor = { ...actorOf(org.userA1.id, "mcp"), connectionId: tk.id, connectionKind: "personal" as const, connectionName: "bot" };
    const ai = async (name: string, input: Record<string, unknown>) => (await t.c.executor.execute(name, input, { actor, requestId: randomUUID() })).result as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    for (const [name, input] of [["workspace.task.complete", {}], ["workspace.task.status.set", { status: "doing" }], ["workspace.task.wont_do", {}], ["workspace.task.cancel", { reason: "x" }]] as const) {
      expect((await fails(ai(name, { id: x.id, ...input }))).code).toBe("ai_not_allowed");
    }
    expect((await ai("workspace.task.get", { id: x.id })).human_only).toBe(true);
    expect((await userA1("workspace.task.complete", { id: x.id })).status).toBe("done");
    const free = await mk(userA1, { assignee_id: org.userA1.id });
    expect((await ai("workspace.task.complete", { id: free.id })).status).toBe("done");
  });
});

describe("sub-tasks (design 3.11)", () => {
  it("one level, at most 50, deadline not after the parent's, parent tick asks about open children", async () => {
    const parent = await mk(userA1, { assignee_id: org.userA2.id, due_date: day(10), approval: "none" });
    const c1 = await mk(userA2, { assignee_id: org.userA2.id, parent_id: parent.id, due_date: day(9) });
    expect((await fails(mk(userA2, { parent_id: c1.id }))).details.reason).toBe("subtask_depth");
    expect((await fails(mk(userA2, { parent_id: parent.id, due_date: day(11) }))).details.reason).toBe("due_after_parent");
    expect((await fails(userA1("workspace.task.update", { id: parent.id, version: parent.version, due_date: day(5) }))).details.reason).toBe("due_before_child");
    expect((await fails(userA2("workspace.task.update", { id: c1.id, version: c1.version, due_date: day(12) }))).details.reason).toBe("due_after_parent");
    const g = await userA1("workspace.task.get", { id: parent.id });
    expect(g.children).toMatchObject([{ id: c1.id, status: "todo", assignee_id: org.userA2.id }]);
    const ask = await fails(userA2("workspace.task.complete", { id: parent.id }));
    expect(ask).toMatchObject({ code: "conflict", details: { reason: "open_children", open_children: 1 } });
    expect((await userA2("workspace.task.complete", { id: parent.id, children: "complete" })).status).toBe("done");
    expect((await userA2("workspace.task.get", { id: c1.id })).status).toBe("done");
    const keep = await mk(userA1, { assignee_id: org.userA2.id, approval: "none" });
    const k = await mk(userA2, { assignee_id: org.userA2.id, parent_id: keep.id });
    expect((await userA2("workspace.task.complete", { id: keep.id, children: "keep" })).status).toBe("done");
    expect((await userA2("workspace.task.get", { id: k.id })).status).toBe("todo");
  });

  it("the 51st sub-task is refused; a sub-task of a private parent goes only to the owner; the receiver of a sub-task sees the parent", async () => {
    const parent = await mk(userA1, { assignee_id: org.userA1.id });
    expect(parent.is_private).toBe(true);
    expect((await fails(mk(userA1, { parent_id: parent.id, assignee_id: org.userA2.id }))).details.reason).toBe("private_parent_self_only");
    const db = t.c.db.db;
    const p2 = await mk(userA1, { assignee_id: org.userA2.id });
    await db.execute(sql`INSERT INTO ws_tasks (id, name, assigner_id, assignee_id, parent_id, created_by, updated_by)
      SELECT gen_random_uuid(), 'con ' || g, ${org.userA1.id}::uuid, ${org.userA2.id}::uuid, ${p2.id}::uuid, ${org.userA1.id}::uuid, ${org.userA1.id}::uuid FROM generate_series(1, 50) g`);
    expect((await fails(mk(userA1, { parent_id: p2.id, assignee_id: org.userA2.id }))).details.reason).toBe("too_many_children");
    // userA2 receives a sub-task of a task userA1 gave to someone else's list: sees the parent
    const solo = await mk(userA1, { assignee_id: org.userA1.id, watcher_ids: [org.leaderA.id] });
    const sub = await mk(userA1, { assignee_id: org.userA2.id, parent_id: solo.id });
    expect(ids(await userA2("workspace.task.list", { limit: 200 }))).toEqual(expect.arrayContaining([sub.id, solo.id]));
  });
});

describe("meetings (design 3.12)", () => {
  it("needs a start; the deadline comes from the end time, or two hours after the start", async () => {
    expect((await fails(mk(userA1, { kind: "meeting" }))).details.reason).toBe("meeting_start_required");
    expect((await fails(mk(userA1, { kind: "meeting", plan_start: new Date().toISOString(), due_date: day(2) }))).details.reason).toBe("meeting_due_derived");
    const start = new Date("2027-01-15T07:00:00Z");
    const m = await mk(userA1, { kind: "meeting", plan_start: start.toISOString(), assignee_id: org.userA1.id, watcher_ids: [org.userA2.id], meeting: { guest: "Công ty A", link: "https://meet.example/x" } });
    expect(new Date(m.due_at!).getTime()).toBe(start.getTime() + 120 * 60_000);
    expect(m.due_date).toBe("2027-01-15");
    expect(m.is_private).toBe(false);
    const withEnd = await mk(userA1, { kind: "meeting", plan_start: start.toISOString(), plan_end: new Date(start.getTime() + 30 * 60_000).toISOString() });
    expect(new Date(withEnd.due_at!).getTime()).toBe(start.getTime() + 30 * 60_000);
    const moved = await userA1("workspace.task.update", { id: withEnd.id, version: withEnd.version, plan_end: new Date(start.getTime() + 60 * 60_000).toISOString() });
    expect(new Date(moved.due_at!).getTime()).toBe(start.getTime() + 60 * 60_000);
    expect((await fails(userA1("workspace.task.update", { id: m.id, version: m.version, due_date: day(1) }))).details.reason).toBe("meeting_due_derived");
    expect((await fails(mk(userA1, { meeting: { guest: "x" } }))).details.reason).toBe("meeting_only");
    expect((await userA1("workspace.task.complete", { id: m.id })).status).toBe("done");
  });
});

describe("list filters", () => {
  it("filters by receiver, giver, status and deadline range; pages by keyset", async () => {
    const a = await mk(userA1, { assignee_id: org.userA2.id, due_date: "2027-03-01" });
    const b = await mk(userA1, { assignee_id: org.userA2.id, due_date: "2027-03-05" });
    const c = await mk(userA1, { assignee_id: org.userA2.id, due_date: "2027-04-01" });
    const r = await userA2("workspace.task.list", { assignee_id: org.userA2.id, assigner_id: org.userA1.id, due_from: "2027-03-01", due_to: "2027-03-31", limit: 50 });
    expect(ids(r)).toEqual([a.id, b.id]);
    const p1 = await userA2("workspace.task.list", { assignee_id: org.userA2.id, due_from: "2027-03-01", limit: 1 });
    expect(ids(p1)).toEqual([a.id]);
    const p2 = await userA2("workspace.task.list", { assignee_id: org.userA2.id, due_from: "2027-03-01", limit: 1, cursor: p1.nextCursor });
    expect(ids(p2)).toEqual([b.id]);
    void c;
  });
});

describe("sub-tasks follow the privacy of the parent (Opus 09/12)", () => {
  it("a self-assigned sub-task under a public parent is public; the parent's change carries to its sub-tasks; a private parent's sub-tasks stay with the owner", async () => {
    const parent = await mk(userA2, { assignee_id: org.userA2.id });
    expect(parent.is_private).toBe(true);
    const own = await mk(userA2, { assignee_id: org.userA2.id, parent_id: parent.id });
    expect(own.is_private).toBe(true);
    expect((await fails(mk(userA2, { assignee_id: org.userA1.id, parent_id: parent.id }))).details.reason).toBe("private_parent_self_only");
    expect(ids(await mgrA("workspace.task.list", { limit: 200, status: "all" }))).not.toContain(own.id);
    // parent turns public: the sub-task follows in the same transaction
    await userA2("workspace.task.watcher.add", { id: parent.id, user_id: org.userA1.id });
    expect((await userA2("workspace.task.get", { id: own.id })).is_private).toBe(false);
    expect(ids(await mgrA("workspace.task.list", { limit: 200 }))).toContain(own.id);
    // a self-assigned sub-task of a public parent is public: the giver of the parent and the Leader see it
    const pub = await mk(userA1, { assignee_id: org.userA2.id });
    const sub = await mk(userA2, { assignee_id: org.userA2.id, parent_id: pub.id });
    expect(sub.is_private).toBe(false);
    expect(ids(await mgrA("workspace.task.list", { limit: 200 }))).toContain(sub.id);
    expect((await userA1("workspace.task.get", { id: pub.id })).children.map((c: { id: string }) => c.id)).toContain(sub.id);
    const sub1 = await mk(userA1, { assignee_id: org.userA1.id, parent_id: pub.id });
    expect(sub1.is_private).toBe(false);
    expect(ids(await leaderA("workspace.task.list", { limit: 200 }))).toContain(sub1.id);
    // and back to private
    await userA2("workspace.task.watcher.remove", { id: parent.id, user_id: org.userA1.id });
    expect((await userA2("workspace.task.get", { id: own.id })).is_private).toBe(true);
  });
});
