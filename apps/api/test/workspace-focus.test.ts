import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { newId, wsTaskHistory, wsTasks, wsTags, wsTaskTags } from "@soe/db";
import { as, fails } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { makeList } from "./workspace-helpers";

/** Stage 10M-A: Focus, Sticky notes, ticking the checklist, Summary (design module10 9.6, 9.7). Invented data only. Tree A: MgrA > LeaderA > UserA1, MgrA > UserA2. */
let t: TestApp;
let org: Org;
type Call = ReturnType<typeof as>;
/* eslint-disable @typescript-eslint/no-explicit-any */
let userA1: Call, userA2: Call, leaderA: Call, mgrA: Call, admin: Call;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  userA1 = as(t, org.userA1.id);
  userA2 = as(t, org.userA2.id);
  leaderA = as(t, org.leaderA.id);
  mgrA = as(t, org.mgrA.id);
  admin = as(t, org.admin.id);
});
afterAll(async () => {
  await t.close();
});

const db = () => t.c.db.db;
const vn = (n: number) => new Date(Date.now() + 7 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const at = (n: number, hhmm: string) => new Date(`${vn(n)}T${hhmm}:00+07:00`);
/** A task by the leader for UserA1 (visible to the leader as giver and to UserA1 as receiver). */
const mk = (o: Record<string, unknown> = {}) => leaderA("workspace.task.create", { name: "Soạn báo giá", assignee_id: org.userA1.id, priority: "high", due_date: vn(5), ...o }) as Promise<{ id: string; version: number; status: string }>;
const clean = async (userId: string) => {
  await db().execute(sql`UPDATE ws_focus_sessions SET deleted_at = now() /*scope:system*/ WHERE user_id = ${userId}::uuid AND deleted_at IS NULL`);
};
const closeTask = (id: string) => db().execute(sql`UPDATE ws_tasks SET status = 'done', completed_at = now() /*scope:system*/ WHERE id = ${id}::uuid`);
const shift = (id: string, col: string, secAgo: number) => db().execute(sql`UPDATE ws_focus_sessions SET ${sql.raw(col)} = now() - make_interval(secs => ${secAgo}) /*scope:system*/ WHERE id = ${id}::uuid`);

describe("Focus: one running session, pause, the seconds of focus", () => {
  it("one running session per person; pause and resume; the seconds are fixed at the end minus the paused time", async () => {
    await clean(org.userA1.id);
    const s = await userA1("workspace.focus.start", { kind: "pomodoro" });
    expect(s).toMatchObject({ state: "running", kind: "pomodoro", work_min: 25, break_min: 5, task_id: null });
    expect((await fails(userA1("workspace.focus.start", { kind: "stopwatch" }))).details.reason).toBe("focus_running");
    // another person is free to start
    const other = await userA2("workspace.focus.start", { kind: "stopwatch" });
    expect(other.state).toBe("running");
    await userA2("workspace.focus.end", {});

    await shift(s.id, "started_at", 1200);
    const p = await userA1("workspace.focus.pause", {});
    expect(p.state).toBe("paused");
    expect((await fails(userA1("workspace.focus.pause", {}))).details.reason).toBe("focus_paused");
    await shift(s.id, "paused_at", 300);
    const r = await userA1("workspace.focus.resume", {});
    expect(r.state).toBe("running");
    expect(r.paused_sec).toBeGreaterThanOrEqual(299);
    expect((await fails(userA1("workspace.focus.resume", {}))).details.reason).toBe("focus_not_paused");
    const cur = await userA1("workspace.focus.current", {});
    expect(cur.session.id).toBe(s.id);
    expect(cur.session.focus_sec).toBeGreaterThanOrEqual(898);
    expect(cur.session.focus_sec).toBeLessThanOrEqual(905);
    const e = await userA1("workspace.focus.end", { note: "xong" });
    expect(e.state).toBe("ended");
    expect(e.focus_sec).toBeGreaterThanOrEqual(898);
    expect(e.focus_sec).toBeLessThanOrEqual(905);
    expect((await userA1("workspace.focus.current", {})).session).toBeNull();
    expect((await fails(userA1("workspace.focus.end", {}))).details.reason).toBe("focus_none");
  });

  it("ending a paused session counts the open pause as paused; the settings of the person set the Pomodoro", async () => {
    await clean(org.userA1.id);
    await userA1("home.prefs.set", { key: "workhub.pomodoro", value: { work_min: 50, break_min: 10 } });
    const s = await userA1("workspace.focus.start", { kind: "pomodoro" });
    expect([s.work_min, s.break_min]).toEqual([50, 10]);
    const own = await userA1("workspace.focus.start", { kind: "pomodoro", work_min: 15 }).catch((e: any) => e);
    expect(own.code).toBe("conflict");
    await shift(s.id, "started_at", 600);
    await userA1("workspace.focus.pause", {});
    await shift(s.id, "paused_at", 200);
    const e = await userA1("workspace.focus.end", {});
    expect(e.focus_sec).toBeGreaterThanOrEqual(398);
    expect(e.focus_sec).toBeLessThanOrEqual(403);
    await userA1("home.prefs.set", { key: "workhub.pomodoro", value: { work_min: 25, break_min: 5 } });
  });

  it("Admin has no Workhub: forbidden", async () => {
    expect((await fails(admin("workspace.focus.start", {}))).code).toBe("forbidden");
    expect((await fails(admin("workspace.sticky.list", {}))).code).toBe("forbidden");
  });
});

describe("Focus on a task", () => {
  it("starts Đang làm for the receiver; a closed or unseen task is refused; the person sees only their own sessions", async () => {
    await clean(org.userA1.id);
    const task = await mk();
    const s = await userA1("workspace.focus.start", { task_id: task.id, kind: "stopwatch" });
    expect(s.task_name).toBe("Soạn báo giá");
    expect((await userA1("workspace.task.get", { id: task.id })).status).toBe("doing");
    await userA1("workspace.focus.end", {});
    // UserA2 is in the tree but is not on this task: not seen
    expect((await fails(userA2("workspace.focus.start", { task_id: task.id }))).code).toBe("not_found");
    // the giver (Leader) may focus on it; it does not change the status of a task they do not receive
    const mine = await mk({ assignee_id: org.userA1.id, name: "Việc khác" });
    const ls = await leaderA("workspace.focus.start", { task_id: mine.id });
    expect(ls.task_id).toBe(mine.id);
    await leaderA("workspace.focus.end", {});
    expect((await leaderA("workspace.task.get", { id: mine.id })).status).toBe("todo");
    await closeTask(mine.id);
    expect((await fails(userA1("workspace.focus.start", { task_id: mine.id }))).details.reason).toBe("task_closed");
  });

  it("the total on the task is for everyone who sees the task; the sessions never leave their person; a private task is for its owner only", async () => {
    await clean(org.userA1.id);
    await clean(org.leaderA.id);
    const task = await mk({ name: "Việc có Focus" });
    await userA1("workspace.focus.add_manual", { task_id: task.id, started_at: at(-1, "09:00").toISOString(), ended_at: at(-1, "10:00").toISOString() });
    await leaderA("workspace.focus.add_manual", { task_id: task.id, started_at: at(-1, "09:00").toISOString(), ended_at: at(-1, "09:30").toISOString() });
    const forLeader = await leaderA("workspace.task.get", { id: task.id });
    expect(forLeader.focus).toEqual({ total_sec: 5400, my_sec: 1800 });
    const forUser = await userA1("workspace.task.get", { id: task.id });
    expect(forUser.focus).toEqual({ total_sec: 5400, my_sec: 3600 });
    const mgr = await mgrA("workspace.task.get", { id: task.id });
    expect(mgr.focus.total_sec).toBe(5400);
    // the Leader lists only their own sessions: never the receiver's
    const list = await leaderA("workspace.focus.list", { task_id: task.id });
    expect(list.items).toHaveLength(1);
    expect(list.items[0].started_at).toBe(at(-1, "09:00").toISOString());
    expect(JSON.stringify(forLeader)).not.toContain(org.userA1.id + "\",\"state");
    // deleting a session leaves the totals
    await leaderA("workspace.focus.delete", { id: list.items[0].id });
    expect((await userA1("workspace.task.get", { id: task.id })).focus.total_sec).toBe(3600);
    expect((await fails(leaderA("workspace.focus.delete", { id: list.items[0].id }))).code).toBe("not_found");

    // a private task (own task, no list): Focus is the owner's; nobody else even finds the task
    const priv = await userA1("workspace.task.create", { name: "Việc riêng của tôi", assignee_id: org.userA1.id });
    expect(priv.is_private).toBe(true);
    await userA1("workspace.focus.add_manual", { task_id: priv.id, started_at: at(-2, "09:00").toISOString(), ended_at: at(-2, "09:20").toISOString() });
    expect((await userA1("workspace.task.get", { id: priv.id })).focus.total_sec).toBe(1200);
    expect((await fails(leaderA("workspace.task.get", { id: priv.id }))).code).toBe("not_found");
    expect((await fails(leaderA("workspace.focus.add_manual", { task_id: priv.id, started_at: at(-2, "11:00").toISOString(), ended_at: at(-2, "11:30").toISOString() }))).code).toBe("not_found");
    expect((await fails(leaderA("workspace.focus.start", { task_id: priv.id }))).code).toBe("not_found");
    // another person's session id is not found
    const mine = (await userA1("workspace.focus.list", {})).items[0];
    expect((await fails(userA2("workspace.focus.delete", { id: mine.id }))).code).toBe("not_found");
  });
});

describe("Focus: make-up sessions", () => {
  it("may not overlap another session (also the running one), may not be in the future, too long or too old", async () => {
    await clean(org.userA2.id);
    const a = await userA2("workspace.focus.add_manual", { started_at: at(-1, "09:00").toISOString(), ended_at: at(-1, "10:00").toISOString(), note: "bù" });
    expect(a).toMatchObject({ kind: "manual", state: "ended", focus_sec: 3600 });
    const clash = await fails(userA2("workspace.focus.add_manual", { started_at: at(-1, "09:30").toISOString(), ended_at: at(-1, "10:30").toISOString() }));
    expect([clash.code, clash.details.reason, clash.details.with]).toEqual(["conflict", "focus_overlap", a.id]);
    expect((await fails(userA2("workspace.focus.add_manual", { started_at: at(-1, "08:00").toISOString(), ended_at: at(-1, "09:01").toISOString() }))).details.reason).toBe("focus_overlap");
    // touching ends is fine
    await userA2("workspace.focus.add_manual", { started_at: at(-1, "10:00").toISOString(), ended_at: at(-1, "11:00").toISOString() });
    await userA2("workspace.focus.add_manual", { started_at: at(-1, "08:00").toISOString(), ended_at: at(-1, "09:00").toISOString() });
    expect((await fails(userA2("workspace.focus.add_manual", { started_at: new Date(Date.now() - 600_000).toISOString(), ended_at: new Date(Date.now() + 3600_000).toISOString() }))).details.reason).toBe("focus_future");
    expect((await fails(userA2("workspace.focus.add_manual", { started_at: at(-3, "01:00").toISOString(), ended_at: at(-3, "15:00").toISOString() }))).details.reason).toBe("focus_too_long");
    expect((await fails(userA2("workspace.focus.add_manual", { started_at: at(-100, "09:00").toISOString(), ended_at: at(-100, "10:00").toISOString() }))).details.reason).toBe("focus_too_old");
    expect((await fails(userA2("workspace.focus.add_manual", { started_at: at(-3, "10:00").toISOString(), ended_at: at(-3, "10:00").toISOString() }))).details.reason).toBe("focus_range");
    // the running session blocks a make-up that covers its time
    const run = await userA2("workspace.focus.start", { kind: "stopwatch" });
    await shift(run.id, "started_at", 1800);
    const now = Date.now();
    expect((await fails(userA2("workspace.focus.add_manual", { started_at: new Date(now - 1200_000).toISOString(), ended_at: new Date(now - 600_000).toISOString() }))).details.reason).toBe("focus_overlap");
    await userA2("workspace.focus.add_manual", { started_at: new Date(now - 4000_000).toISOString(), ended_at: new Date(now - 2400_000).toISOString() });
    // cancelling the running session counts for nothing
    await userA2("workspace.focus.delete", { id: run.id });
    expect((await userA2("workspace.focus.current", {})).session).toBeNull();
    expect((await userA2("workspace.focus.list", { limit: 200 })).items.every((x: any) => x.id !== run.id)).toBe(true);
  });
});

/** A description with a checklist, as the editor stores it. */
const checklistDoc = (items: [string, boolean][]) => ({
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "Việc cần làm" }] },
    { type: "taskList", content: items.map(([text, checked]) => ({ type: "taskItem", attrs: { checked }, content: [{ type: "paragraph", content: [{ type: "text", text }] }] })) },
  ],
});

describe("Sticky notes and ticking the checklist", () => {
  it("a free note and a note on a task; repeating gives back the same note; one person's notes are not another's", async () => {
    const task = await mk({ name: "Việc gắn Sticky" });
    await leaderA("workspace.task.content.set", { id: task.id, region: "description", text: "Việc cần làm Gửi bản nháp Chốt giá", json: checklistDoc([["Gửi bản nháp", false], ["Chốt giá", true]]) });
    const free = await userA1("workspace.sticky.create", { content: "Gọi khách lúc 3 giờ", color: "pink" });
    expect(free).toMatchObject({ task_id: null, task: null, color: "pink", content: "Gọi khách lúc 3 giờ", font_size: 14, collapsed: false });
    const s = await userA1("workspace.sticky.create", { task_id: task.id });
    expect(s.task).toMatchObject({ state: "ok", name: "Việc gắn Sticky", can_tick: true });
    expect(s.task.checklist).toEqual([{ index: 0, text: "Gửi bản nháp", checked: false }, { index: 1, text: "Chốt giá", checked: true }]);
    expect(s.task.description_excerpt).toContain("Việc cần làm");
    expect((await userA1("workspace.sticky.create", { task_id: task.id })).id).toBe(s.id);
    const taskVersion = (await userA1("workspace.task.get", { id: task.id })).version;
    // "Ghi chú riêng" of a note tied to a task: own text, saved in the note, the task is untouched, nobody else reads it
    expect((await userA1("workspace.sticky.update", { id: s.id, content: "Nhớ hỏi giá" })).content).toBe("Nhớ hỏi giá");
    expect((await userA1("workspace.sticky.list", {})).items.find((x: any) => x.id === s.id).content).toBe("Nhớ hỏi giá");
    expect((await userA1("workspace.sticky.create", { task_id: task.id })).content).toBe("Nhớ hỏi giá");
    expect((await userA1("workspace.task.get", { id: task.id })).version).toBe(taskVersion);
    const u = await userA1("workspace.sticky.update", { id: s.id, color: "blue", collapsed: true, x: 300, y: 120, w: 320, h: 260, font_size: 18 });
    expect(u).toMatchObject({ color: "blue", collapsed: true, x: 300, y: 120, w: 320, h: 260, font_size: 18 });
    expect((await fails(userA1("workspace.sticky.update", { id: s.id, version: 1 }))).code).toBe("conflict");
    expect((await fails(userA2("workspace.sticky.update", { id: s.id, color: "gray" }))).code).toBe("not_found");
    expect((await userA2("workspace.sticky.list", {})).items).toEqual([]);
    expect((await fails(userA2("workspace.sticky.create", { task_id: task.id }))).code).toBe("not_found");
    await userA1("workspace.sticky.reorder", { ids: [s.id, free.id] });
    expect((await userA1("workspace.sticky.list", {})).items.map((x: any) => x.id).slice(0, 2)).toEqual([s.id, free.id]);
    const gone = await userA1("workspace.sticky.delete", { id: free.id });
    expect(gone.id).toBe(free.id);
    expect((await userA1("workspace.sticky.list", {})).items.map((x: any) => x.id)).toEqual([s.id]);
  });

  it("ticking from the note is the task's rule: the receiver and the giver tick, others do not; the list changing under the person is refused", async () => {
    const task = await mk({ name: "Việc có checklist" });
    await leaderA("workspace.task.content.set", { id: task.id, region: "description", text: "a b c", json: checklistDoc([["Một", false], ["Hai", false], ["Ba", false]]) });
    const tick = await userA1("workspace.task.checklist.tick", { id: task.id, index: 1, checked: true, text: "Hai" });
    expect(tick.items.map((x: any) => x.checked)).toEqual([false, true, false]);
    const g = await userA1("workspace.task.get", { id: task.id });
    expect(g.contents.find((c: any) => c.region === "description").version).toBe(tick.version);
    expect(checklistFromGet(g)).toEqual([false, true, false]);
    // the same state again changes nothing
    expect((await userA1("workspace.task.checklist.tick", { id: task.id, index: 1, checked: true })).version).toBe(tick.version);
    // the giver may too; another person who sees the task as a watcher may not
    await leaderA("workspace.task.checklist.tick", { id: task.id, index: 0, checked: true });
    await leaderA("workspace.task.watcher.add", { id: task.id, user_id: org.userA2.id });
    expect((await fails(userA2("workspace.task.checklist.tick", { id: task.id, index: 2, checked: true }))).details.reason).toBe("field_forbidden");
    expect((await fails(userA1("workspace.task.checklist.tick", { id: task.id, index: 2, checked: true, text: "Sai chữ" }))).details.reason).toBe("checklist_changed");
    expect((await fails(userA1("workspace.task.checklist.tick", { id: task.id, index: 9, checked: true }))).details.reason).toBe("checklist_item_missing");
    // the note shows can_tick by role
    const mine = await userA1("workspace.sticky.create", { task_id: task.id });
    expect(mine.task.can_tick).toBe(true);
    const theirs = await userA2("workspace.sticky.create", { task_id: task.id });
    expect(theirs.task.can_tick).toBe(false);
    // a closed task is not ticked
    await closeTask(task.id);
    expect((await fails(userA1("workspace.task.checklist.tick", { id: task.id, index: 2, checked: true }))).details.reason).toBe("task_closed");
  });

  it("a note on a task the person no longer sees stays, as unavailable, with nothing of the task", async () => {
    const task = await mk({ name: "Việc sẽ đổi người" });
    const s = await userA1("workspace.sticky.create", { task_id: task.id });
    expect(s.task.state).toBe("ok");
    await leaderA("workspace.task.update", { id: task.id, version: task.version, assignee_id: org.userA2.id });
    const list = (await userA1("workspace.sticky.list", {})).items.find((x: any) => x.id === s.id);
    expect(list.task).toEqual({ state: "unavailable" });
    expect(JSON.stringify(list)).not.toContain("Việc sẽ đổi người");
  });
});

const checklistFromGet = (g: any): boolean[] => {
  const doc = g.contents.find((c: any) => c.region === "description").content;
  return doc.content[1].content.map((i: any) => i.attrs.checked);
};

describe("Summary", () => {
  it("counts only the person's own tasks, in the period, against numbers built by hand", async () => {
    const A1 = org.userA1.id;
    await clean(A1); // sessions and tasks of the tests above would add to the numbers
    await db().execute(sql`UPDATE ws_tasks SET deleted_at = now() /*scope:system*/ WHERE assignee_id = ${A1}::uuid AND deleted_at IS NULL`);
    const listId = await makeList(t, { ownerId: org.leaderA.id, treeId: org.mgrA.id, name: "List Summary", members: [{ userId: org.leaderA.id, role: "manager" }, { userId: A1, role: "member" }] });
    const tagId = newId();
    await db().insert(wsTags).values({ id: tagId, scope: "personal", ownerId: A1, name: "bao-cao", nameNorm: "bao-cao", createdBy: A1, updatedBy: A1 });
    const mkRow = async (o: { name: string; status?: string; due?: number | null; done?: number | null; est?: number | null; priv?: boolean; list?: string | null; assignee?: string; giver?: string }) => {
      const id = newId();
      const giver = o.giver ?? (o.priv ? A1 : org.leaderA.id);
      await db().insert(wsTasks).values({
        id, name: o.name, assignerId: o.priv ? A1 : giver, assigneeId: o.assignee ?? A1, status: o.status ?? "todo", isPrivate: o.priv ?? false, listId: o.list ?? null,
        dueDate: o.due == null ? null : vn(o.due), completedAt: o.done == null ? null : at(o.done, "12:00"), estimateMin: o.est ?? null, createdBy: giver, updatedBy: giver,
      });
      return id;
    };
    // period = the last three days up to today (custom range)
    const from = vn(-3);
    const to = vn(0);
    const d1 = await mkRow({ name: "Xong 1", status: "done", done: -1, est: 60, list: listId });
    const d2 = await mkRow({ name: "Xong 2", status: "done", done: -2, est: 30 });
    await mkRow({ name: "Xong riêng", status: "done", done: -1, priv: true });
    await mkRow({ name: "Xong từ trước", status: "done", done: -10 }); // outside the period
    await mkRow({ name: "Huỷ", status: "cancelled", done: -1 }); // not done
    await mkRow({ name: "Quá hạn 1", status: "doing", due: -2 });
    await mkRow({ name: "Quá hạn riêng", due: -5, priv: true });
    await mkRow({ name: "Còn hạn", due: 4 }); // not overdue
    await mkRow({ name: "Của người khác", status: "doing", due: -2, assignee: org.userA2.id }); // not mine
    await db().insert(wsTaskTags).values({ taskId: d1, tagId });
    // Focus: 90 min on d1 (in the period), 30 min on d2 (in the period), 20 min with no task, and one outside the period
    const ses = (task: string | null, start: Date, sec: number) => db().execute(sql`INSERT INTO ws_focus_sessions (id, user_id, task_id, kind, state, started_at, ended_at, active_sec) /*scope:system*/ VALUES (${newId()}::uuid, ${A1}::uuid, ${task}::uuid, 'manual', 'ended', ${start}, ${new Date(start.getTime() + sec * 1000)}, ${sec})`);
    await ses(d1, at(-1, "09:00"), 5400);
    await ses(d2, at(-2, "14:00"), 1800);
    await ses(null, at(-1, "16:00"), 1200);
    await ses(d1, at(-20, "09:00"), 600);
    // history: one move to a later deadline in the period, one in the past, one to an EARLIER date, and the first setting of a deadline (no move)
    const hist = (taskId: string, oldV: string | null, newV: string, when: Date) => db().insert(wsTaskHistory).values({ id: newId(), taskId, createdAt: when, actorId: org.leaderA.id, via: "api", field: "due_date", oldValue: oldV, newValue: newV });
    await hist(d1, vn(-4), vn(-1), at(-1, "10:00"));
    await hist(d1, vn(-30), vn(-25), at(-12, "10:00"));
    await hist(d2, vn(3), vn(1), at(-1, "11:00"));
    await hist(d2, null as unknown as string, vn(1), at(-1, "12:00"));

    const s = await userA1("workspace.summary.get", { range: "custom", from, to });
    expect(s.period).toEqual({ range: "custom", from, to, days: 4 });
    expect(s.done).toEqual({ total: 3, private: 1 });
    expect(s.overdue).toEqual({ total: 2, private: 1 });
    expect(s.focus.total_sec).toBe(5400 + 1800 + 1200);
    expect(s.focus.sessions).toBe(3);
    expect(s.focus.no_task_sec).toBe(1200);
    expect(s.focus.by_task.map((x: any) => [x.name, x.sec])).toEqual([["Xong 1", 5400], ["Xong 2", 1800]]);
    expect(s.focus.by_list).toEqual([{ list_id: listId, name: "List Summary", sec: 5400 }, { list_id: null, name: null, sec: 1800 }]);
    expect(s.focus.by_tag).toEqual([{ tag_id: tagId, name: "bao-cao", sec: 5400 }]);
    // estimate against the real time: both done tasks with an estimate and some Focus (60+30 min against 90+30 min; all Focus of the person on them, also the old session)
    expect(s.estimate).toEqual({ tasks: 2, estimate_min: 90, actual_min: 90 + 10 + 30 });
    expect(s.due_moves).toBe(1);
    expect(s.text).toContain("xong 3 việc (1 việc riêng)");
    expect(s.text).toContain("còn 2 việc quá hạn");
    expect(s.text).toContain("Focus 2 giờ 20 phút trong 3 phiên");
    expect(s.text).toContain('"Xong 1"');
    expect(s.text).toContain("Giờ dự kiến 1 giờ 30 phút so với giờ thực tế 2 giờ 10 phút");
    expect(s.text).toContain("Dời hạn 1 lần");

    // day, week and month cover the right days; a week is Monday to Sunday
    const wk = await userA1("workspace.summary.get", { range: "week", date: "2026-12-09" });
    expect([wk.period.from, wk.period.to, wk.period.days]).toEqual(["2026-12-07", "2026-12-13", 7]);
    const mo = await userA1("workspace.summary.get", { range: "month", date: "2026-02-10" });
    expect([mo.period.from, mo.period.to]).toEqual(["2026-02-01", "2026-02-28"]);
    const dy = await userA1("workspace.summary.get", { range: "day", date: vn(-1) });
    expect(dy.done).toEqual({ total: 2, private: 1 }); // d1 and the private one
    expect((await fails(userA1("workspace.summary.get", { range: "custom", from }))).details.reason).toBe("range_required");
    expect((await fails(userA1("workspace.summary.get", { range: "custom", from: vn(0), to: vn(-1) }))).details.reason).toBe("range_invalid");
    expect((await fails(userA1("workspace.summary.get", { range: "custom", from: vn(-400), to: vn(0) }))).details.reason).toBe("range_too_long");

    // the Leader's own Summary is the Leader's tasks only: nothing of UserA1's, no Focus of UserA1
    const lead = await leaderA("workspace.summary.get", { range: "custom", from, to });
    expect([lead.done.total, lead.overdue.total, lead.focus.total_sec]).toEqual([0, 0, 0]);

    // staff: the Leader sees UserA1 without the private tasks and without a single session; the Manager sees the same; a User is refused
    const st = await leaderA("workspace.summary.staff", { range: "custom", from, to });
    const row = st.people.find((p: any) => p.id === A1);
    expect(row).toMatchObject({ done: 2, overdue: 1, due_moves: 1 });
    expect(row.estimate).toEqual({ tasks: 2, estimate_min: 90, actual_min: 90 + 10 + 30 });
    expect(JSON.stringify(st)).not.toContain("Xong riêng");
    expect(st.text).toContain(row.full_name);
    expect((await mgrA("workspace.summary.staff", { range: "custom", from, to })).people.find((p: any) => p.id === A1)).toMatchObject({ done: 2, overdue: 1 });
    expect((await fails(userA1("workspace.summary.staff", {}))).code).toBe("forbidden");
    expect((await fails(admin("workspace.summary.get", {}))).code).toBe("forbidden");
  });
});
