import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { runMorningDigest } from "../src/modules/deal";
import { NOTIFICATION_TYPES } from "../src/modules/notification";
import { addDays, collectDigest } from "../src/modules/notification/due-engine";
import { runTimedReminders, runWorkspaceDueRules, workspaceDigestCounts } from "../src/modules/workspace/due";
import { seedOrg, type Org } from "./fixtures";
import { actorOf, as, drainOutbox, fails } from "./dh-helpers";
import { devHeaders, makeApp, type TestApp } from "./helpers";

/**
 * Stage 10B2: Workhub notifications (design module10 7), deadline reminders on the shared due engine, reminders by the clock, the Workhub part of the digest.
 * Invented data only. Tree A: MgrA > LeaderA > UserA1, MgrA > UserA2. Tree B: MgrB > LeaderB > UserB1.
 */
let t: TestApp;
let org: Org;
type Who = "mgrA" | "mgrB" | "leaderA" | "leaderB" | "userA1" | "userA2" | "userB1" | "admin";
const call = (w: Who) => as(t, org[w].id);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Task = any;
const db = () => t.c.db.db;
beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
});
afterAll(async () => {
  await t.close();
});

let seq = 0;
const uniq = (s: string) => `${s} #${Date.now().toString(36)}${++seq}`;
const mk = (w: Who, o: Record<string, unknown> = {}): Promise<Task> => call(w)("workspace.task.create", { name: uniq("Việc thử"), ...o });
/** The notifications of a person, of one type, about tasks or lists whose name contains `part`. */
const mine = async (w: Who, type: string, part?: string) => {
  const r = (await call(w)("notification.list", { limit: 200 })) as { items: { type: string; title: string; body: string; priority: string; link: string | null }[] };
  return r.items.filter((n) => n.type === type && (!part || n.body.includes(part) || n.title.includes(part)));
};
/** Updates a task with its current version. */
const upd = async (w: Who, id: string, patch: Record<string, unknown>): Promise<Task> => {
  const cur = await call(w)("workspace.task.get", { id });
  return call(w)("workspace.task.update", { id, version: cur.version, ...patch });
};
const nameOf = (x: Task): string => x.name as string;
const vnParts = (d: Date): { date: string; time: string } => {
  const s = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  return { date: s.slice(0, 10), time: s.slice(11, 16) };
};
const T = NOTIFICATION_TYPES;

describe("notifications of events", () => {
  it("assigned: the receiver is told once; not the giver, not a self task, not a task made by a module or a recurrence; a new receiver is told", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id, due_date: "2026-12-30" });
    const self = await mk("userA1", { assignee_id: org.userA1.id });
    const auto = await mk("userA1", { assignee_id: org.userA2.id, due_date: "2026-12-31", approval: "none", name: uniq("Lặp thử"), recurrence: { rule: { freq: "day", interval: 1 } } });
    await call("userA2")("workspace.task.complete", { id: auto.id });
    await drainOutbox(t);
    const got = await mine("userA2", T.workspaceAssigned, nameOf(x));
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ title: "Bạn được giao một việc", priority: "important" });
    expect(got[0]!.body).toContain("Hạn 30/12/2026");
    expect(got[0]!.link).toContain("/workhub?viec=");
    expect(await mine("userA1", T.workspaceAssigned, nameOf(x))).toHaveLength(0);
    expect(await mine("userA1", T.workspaceAssigned, nameOf(self))).toHaveLength(0);
    // The next task of a recurrence is made by the system: the receiver is told of the first one only.
    expect(await mine("userA2", T.workspaceAssigned, nameOf(auto))).toHaveLength(1);
    await upd("userA1", x.id, { assignee_id: org.leaderA.id });
    await drainOutbox(t);
    expect((await mine("leaderA", T.workspaceAssigned, nameOf(x))).map((n) => n.title)).toEqual(["Bạn là người nhận một việc"]);
    expect(await mine("userA2", T.workspaceAssigned, nameOf(x))).toHaveLength(1);
  });

  it("approval: review goes to the approver; approved, returned (with the reason) and cancelled to the receiver; followers hear the end, never twice", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id, watcher_ids: [org.leaderA.id, org.userA2.id] });
    const n = nameOf(x);
    await call("userA2")("workspace.task.complete", { id: x.id });
    await drainOutbox(t);
    expect((await mine("userA1", T.workspaceReview, n))[0]).toMatchObject({ title: "Việc chờ bạn duyệt", priority: "important" });
    expect(await mine("userA2", T.workspaceReview, n)).toHaveLength(0);
    await call("userA1")("workspace.task.approval.decide", { id: x.id, decision: "return", note: "Thiếu số liệu quý 3" });
    await drainOutbox(t);
    const ret = await mine("userA2", T.workspaceReturned, n);
    expect(ret).toHaveLength(1);
    expect(ret[0]!.body).toContain("Lý do: Thiếu số liệu quý 3");
    expect(await mine("userA1", T.workspaceReturned, n)).toHaveLength(0);
    expect((await mine("leaderA", T.workspaceFollowed, n)).map((m) => m.title)).toEqual(["Việc bạn theo dõi bị trả lại"]);
    await call("userA2")("workspace.task.complete", { id: x.id });
    await call("userA1")("workspace.task.approval.decide", { id: x.id, decision: "approve" });
    await drainOutbox(t);
    expect(await mine("userA2", T.workspaceApproved, n)).toHaveLength(1);
    // The receiver is a follower too, but is told by the approval, not by the follower type.
    expect(await mine("userA2", T.workspaceFollowed, n)).toHaveLength(0);
    expect((await mine("leaderA", T.workspaceFollowed, n)).map((m) => m.title).sort()).toEqual(["Việc bạn theo dõi bị trả lại", "Việc bạn theo dõi đã xong"]);
    const y = await mk("userA1", { assignee_id: org.userA2.id });
    await call("userA1")("workspace.task.cancel", { id: y.id, reason: "Không cần nữa" });
    await drainOutbox(t);
    expect(await mine("userA2", T.workspaceCancelled, nameOf(y))).toHaveLength(1);
    expect(await mine("userA1", T.workspaceCancelled, nameOf(y))).toHaveLength(0);
  });

  it("due date: a request goes to the giver, the decision to the receiver; a deadline the giver changes goes to the receiver and the followers, an accepted request is not told twice", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id, due_date: "2026-12-20", watcher_ids: [org.leaderA.id] });
    const n = nameOf(x);
    await call("userA2")("workspace.task.due_request.create", { id: x.id, due_date: "2026-12-24", reason: "Chờ khách gửi file" });
    await drainOutbox(t);
    const req = await mine("userA1", T.workspaceDueRequested, n);
    expect(req).toHaveLength(1);
    expect(req[0]!.body).toContain("từ 20/12/2026 sang 24/12/2026");
    expect(req[0]!.body).toContain("Chờ khách gửi file");
    expect(await mine("userA2", T.workspaceDueRequested, n)).toHaveLength(0);
    await call("userA1")("workspace.task.due_request.decide", { id: x.id, decision: "accept" });
    await drainOutbox(t);
    expect((await mine("userA2", T.workspaceDueDecided, n))[0]!.title).toBe("Yêu cầu dời hạn được đồng ý");
    expect(await mine("userA2", T.workspaceDueChanged, n)).toHaveLength(0);
    expect((await mine("leaderA", T.workspaceFollowed, n)).map((m) => m.title)).toEqual(["Việc bạn theo dõi đổi thời hạn"]);
    await upd("userA1", x.id, { due_date: "2026-12-28" });
    await drainOutbox(t);
    expect(await mine("userA2", T.workspaceDueChanged, n)).toHaveLength(1);
    expect(await mine("leaderA", T.workspaceFollowed, n)).toHaveLength(2);
    await call("userA2")("workspace.task.due_request.create", { id: x.id, due_date: "2026-12-30", reason: "Thêm việc" });
    await call("userA1")("workspace.task.due_request.decide", { id: x.id, decision: "reject", note: "Không dời được" });
    await drainOutbox(t);
    const no = (await mine("userA2", T.workspaceDueDecided, n)).map((m) => m.title).sort();
    expect(no).toEqual(["Yêu cầu dời hạn không được đồng ý", "Yêu cầu dời hạn được đồng ý"]);
  });

  it("list: a person added to a team list is told (role in the text); not the one who added, not a role change", async () => {
    const name = uniq("List thử");
    const l = await call("userA1")("workspace.list.create", { name });
    await call("userA1")("workspace.list.member.set", { id: l.id, user_id: org.userA2.id, role: "member" });
    await call("userA1")("workspace.list.member.set", { id: l.id, user_id: org.userA2.id, role: "follower" });
    await drainOutbox(t);
    const got = await mine("userA2", T.workspaceListMember, name);
    expect(got).toHaveLength(1);
    expect(got[0]!.body).toContain("Thành viên");
    expect(await mine("userA1", T.workspaceListMember, name)).toHaveLength(0);
  });

  it("a private task tells nobody else, whatever happens to it", async () => {
    const x = await mk("userA2", { assignee_id: org.userA2.id, watcher_ids: [] });
    expect(x.is_private).toBe(true);
    await upd("userA2", x.id, { due_date: "2026-12-29" });
    await call("userA2")("workspace.task.complete", { id: x.id });
    await drainOutbox(t);
    for (const w of ["userA1", "leaderA", "mgrA", "userA2"] as Who[])
      for (const type of Object.values(T).filter((v) => v.startsWith("workspace."))) expect(await mine(w, type, nameOf(x)), `${w} ${type}`).toHaveLength(0);
  });

  it("each person can switch off the optional types and cannot switch off the mandatory ones", async () => {
    const settings = (await call("userA2")("notification.settings.get")) as { types: { type: string; mandatory: boolean }[] };
    const by = new Map(settings.types.map((x) => [x.type, x.mandatory]));
    expect(by.get(T.workspaceAssigned)).toBe(true);
    expect(by.get(T.workspaceFollowed)).toBe(false);
    expect(by.get(T.workspaceMeetingSoon)).toBe(false);
    expect(by.get(T.workspacePlanSoon)).toBe(false);
    await call("userA2")("notification.settings.set", { disabled_types: [T.workspaceListMember, T.workspaceFollowed] });
    const name = uniq("List tắt");
    const l = await call("userA1")("workspace.list.create", { name });
    await call("userA1")("workspace.list.member.set", { id: l.id, user_id: org.userA2.id, role: "member" });
    await drainOutbox(t);
    expect(await mine("userA2", T.workspaceListMember, name)).toHaveLength(0);
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    await drainOutbox(t);
    expect(await mine("userA2", T.workspaceAssigned, nameOf(x))).toHaveLength(1);
    await call("userA2")("notification.settings.set", { disabled_types: [] });
  });
});

describe("internal-only fields", () => {
  it("source_module and source_ref are refused on every channel: executor, HTTP, AI connection", async () => {
    const body = { name: uniq("Nguồn giả"), assignee_id: org.userA2.id };
    for (const extra of [{ source_module: "onboarding" }, { source_ref: "x" }]) {
      expect((await fails(call("userA1")("workspace.task.create", { ...body, ...extra }))).code).toBe("validation_error");
      const r = await t.app.inject({ method: "POST", url: "/api/v1/workspace/tasks", headers: { ...devHeaders(org.userA1.id), "content-type": "application/json" }, payload: { ...body, ...extra } });
      expect(r.statusCode).toBe(400);
      const ai = await fails(t.c.executor.execute("workspace.task.create", { ...body, ...extra }, { actor: actorOf(org.userA1.id, "mcp"), requestId: "r-src-0001" }));
      expect(["validation_error", "ai_not_allowed", "forbidden"]).toContain(ai.code);
    }
    const ok = await t.app.inject({ method: "POST", url: "/api/v1/workspace/tasks", headers: { ...devHeaders(org.userA1.id), "content-type": "application/json" }, payload: body });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().source_module ?? null).toBeNull();
  });
});

describe("deadline reminders (shared due engine)", () => {
  const DAY = "2026-10-10";
  const now = new Date(`${DAY}T02:00:00Z`); // 09:00 in Vietnam
  const D = (n: number) => addDays(DAY, n);
  const names: Record<string, string> = {};
  const marker = () => `workspace.due_rules.last_run:${org.mgrA.id}`;

  it("fires each milestone on the right Vietnam day to the right people, and skips closed, waiting, timed-on-the-day and meeting tasks", async () => {
    const give = async (key: string, due: string, o: Record<string, unknown> = {}) => {
      const x = await mk("userA1", { assignee_id: org.userA2.id, due_date: due, name: uniq(`Hạn ${key}`), ...o });
      names[key] = nameOf(x);
      return x;
    };
    await give("truoc1", D(1));
    await give("dungngay", D(0));
    await give("qua1", D(-1));
    await give("qua3", D(-3));
    await give("qua2", D(-2));
    await give("xong", D(0), { approval: "none" }).then((x) => call("userA2")("workspace.task.complete", { id: x.id }));
    await give("huy", D(0)).then((x) => call("userA1")("workspace.task.cancel", { id: x.id, reason: "Không cần nữa" }));
    await give("choduyet", D(-1)).then((x) => call("userA2")("workspace.task.complete", { id: x.id }));
    await give("cogio", D(0), { due_time: "15:00" });
    await give("hop", D(0), { kind: "meeting", plan_start: `${D(0)}T08:00:00Z`, due_date: undefined });
    await runWorkspaceDueRules(db(), now);
    const body = async (w: Who) => (await mine(w, T.workspaceDue)).map((n) => n.body).join("\n");
    const a2 = await body("userA2");
    for (const k of ["truoc1", "dungngay", "qua1", "qua3"]) expect(a2, k).toContain(names[k]!);
    for (const k of ["qua2", "xong", "huy", "choduyet", "cogio", "hop"]) expect(a2, k).not.toContain(names[k]!);
    const titles = (await mine("userA2", T.workspaceDue, names["truoc1"])).map((n) => n.title);
    expect(titles).toEqual([`Việc "${names.truoc1}" còn 1 ngày đến hạn`]);
    expect((await mine("userA2", T.workspaceDue, names["qua3"]))[0]!.title).toContain("quá hạn 3 ngày");
    // 3 days over: the giver too; the earlier milestones: the receiver only.
    const a1 = await body("userA1");
    expect(a1).toContain(names.qua3!);
    for (const k of ["truoc1", "dungngay", "qua1"]) expect(a1, k).not.toContain(names[k]!);
    expect(await body("leaderA")).not.toContain(names.truoc1!);
    expect(await body("userB1")).toBe("");
  });

  it("does not remind twice: a second run is skipped by the run marker, and without the marker the stable ids drop every repeat", async () => {
    const before = (await mine("userA2", T.workspaceDue)).length;
    await runWorkspaceDueRules(db(), now);
    expect((await mine("userA2", T.workspaceDue)).length).toBe(before);
    await db().execute(sql`DELETE FROM system_settings WHERE key = ${marker()}`);
    await runWorkspaceDueRules(db(), now);
    expect((await mine("userA2", T.workspaceDue)).length).toBe(before);
  });

  it("catches up a missed day: a run two days later also does yesterday", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id, due_date: D(2), name: uniq("Bù ngày") });
    // The marker says the last run was DAY; the next real run is DAY+2, so DAY+1 is the missed day (its 'before 1' milestone is the one for a task due DAY+2).
    await runWorkspaceDueRules(db(), new Date(`${D(2)}T02:00:00Z`));
    const got = await mine("userA2", T.workspaceDue, nameOf(x));
    expect(got.map((n) => n.title).sort()).toEqual([`Việc "${nameOf(x)}" còn 1 ngày đến hạn`, `Việc "${nameOf(x)}" đến hạn hôm nay`].sort());
  });

  it("the Manager of the tree changes the milestones; others cannot; a tree with its rules off is not reminded", async () => {
    expect((await call("userA2")("workspace.due_rules.get")).can_edit).toBe(false);
    expect((await fails(call("leaderA")("workspace.due_rules.set", { rules: { enabled: true, milestones: [] } }))).code).toBe("forbidden");
    const got = await call("mgrA")("workspace.due_rules.get");
    expect(got.can_edit).toBe(true);
    expect(got.rules.milestones).toHaveLength(4);
    await call("mgrA")("workspace.due_rules.set", { rules: { enabled: true, milestones: [{ kind: "before", days: 5, to: ["assignee", "watchers"] }, { kind: "on", days: 3, to: ["assigner"] }] } });
    expect((await call("userA2")("workspace.due_rules.get")).rules.milestones).toEqual([{ kind: "before", days: 5, to: ["assignee", "watchers"] }, { kind: "on", days: 0, to: ["assigner"] }]);
    const x = await mk("userA1", { assignee_id: org.userA2.id, due_date: D(15), name: uniq("Nhắc 5 ngày"), watcher_ids: [org.leaderA.id] });
    await runWorkspaceDueRules(db(), new Date(`${D(10)}T02:00:00Z`));
    expect(await mine("userA2", T.workspaceDue, nameOf(x))).toHaveLength(1);
    expect(await mine("leaderA", T.workspaceDue, nameOf(x))).toHaveLength(1);
    expect(await mine("userA1", T.workspaceDue, nameOf(x))).toHaveLength(0);
    await call("mgrA")("workspace.due_rules.set", { rules: { enabled: false, milestones: [] } });
    const y = await mk("userA1", { assignee_id: org.userA2.id, due_date: D(21), name: uniq("Tắt nhắc") });
    await runWorkspaceDueRules(db(), new Date(`${D(20)}T02:00:00Z`));
    expect(await mine("userA2", T.workspaceDue, nameOf(y))).toHaveLength(0);
    await call("mgrA")("workspace.due_rules.set", { rules: { enabled: true, milestones: [{ kind: "before", days: 1, to: ["assignee"] }] } });
  });

  it("more than 50 tasks for one person on one milestone: one grouped notification", async () => {
    const day = "2027-03-10";
    for (let i = 0; i < 51; i++) await mk("userA1", { assignee_id: org.userA2.id, due_date: addDays(day, 1), name: `Gộp ${i} ${Date.now()}` });
    await runWorkspaceDueRules(db(), new Date(`${day}T02:00:00Z`));
    const got = (await mine("userA2", T.workspaceDue)).filter((n) => n.title.startsWith("51 việc"));
    expect(got).toHaveLength(1);
    expect(got[0]!.title).toBe("51 việc còn 1 ngày đến hạn");
  });
});

describe("reminders by the clock", () => {
  it("a deadline time: once within the hour before; a meeting 15 minutes before to the receiver and who takes part; a planned start 10 minutes before; none for closed tasks", async () => {
    const now = new Date();
    const at = (min: number) => new Date(now.getTime() + min * 60_000);
    const p = vnParts(at(30));
    const timed = await mk("userA1", { assignee_id: org.userA2.id, due_date: p.date, due_time: p.time, name: uniq("Có giờ") });
    const far = vnParts(at(180));
    const later = await mk("userA1", { assignee_id: org.userA2.id, due_date: far.date, due_time: far.time, name: uniq("Giờ xa") });
    const closed = await mk("userA1", { assignee_id: org.userA2.id, due_date: p.date, due_time: p.time, name: uniq("Giờ đã đóng") });
    await call("userA1")("workspace.task.cancel", { id: closed.id, reason: "Không cần nữa" });
    const meet = await mk("userA1", { assignee_id: org.userA2.id, kind: "meeting", plan_start: at(10).toISOString(), watcher_ids: [org.leaderA.id], name: uniq("Họp thử") });
    const meetLater = await mk("userA1", { assignee_id: org.userA2.id, kind: "meeting", plan_start: at(60).toISOString(), name: uniq("Họp xa") });
    const plan = await mk("userA1", { assignee_id: org.userA2.id, due_date: far.date, plan_start: at(5).toISOString(), plan_end: at(65).toISOString(), name: uniq("Có lịch làm") });
    await runTimedReminders(db(), now);
    expect(await mine("userA2", T.workspaceDue, nameOf(timed))).toHaveLength(1);
    expect(await mine("userA2", T.workspaceDue, nameOf(later))).toHaveLength(0);
    expect(await mine("userA2", T.workspaceDue, nameOf(closed))).toHaveLength(0);
    expect(await mine("userA2", T.workspaceMeetingSoon, nameOf(meet))).toHaveLength(1);
    expect(await mine("leaderA", T.workspaceMeetingSoon, nameOf(meet))).toHaveLength(1);
    expect(await mine("userA1", T.workspaceMeetingSoon, nameOf(meet))).toHaveLength(0);
    expect(await mine("userA2", T.workspaceMeetingSoon, nameOf(meetLater))).toHaveLength(0);
    expect(await mine("userA2", T.workspacePlanSoon, nameOf(plan))).toHaveLength(1);
    // The same minute again, and five minutes later: nothing new.
    await runTimedReminders(db(), now);
    await runTimedReminders(db(), at(5));
    expect(await mine("userA2", T.workspaceDue, nameOf(timed))).toHaveLength(1);
    expect(await mine("userA2", T.workspaceMeetingSoon, nameOf(meet))).toHaveLength(1);
    expect(await mine("userA2", T.workspacePlanSoon, nameOf(plan))).toHaveLength(1);
    // The meeting later is within 15 minutes of its start only after 45 minutes.
    await runTimedReminders(db(), at(46));
    expect(await mine("userA2", T.workspaceMeetingSoon, nameOf(meetLater))).toHaveLength(1);
  });
});

describe("morning digest, Workhub part", () => {
  const DAY = "2026-11-10";
  const now = new Date(`${DAY}T01:30:00Z`); // 08:30 in Vietnam, after the 08:00 job
  it("counts the day's tasks, the overdue, approvals waiting, due requests waiting, meetings and the Inbox, for the right person only", async () => {
    // userB1 gives two tasks to leaderB: one due today, one overdue; one comes back for approval; one has a due request open.
    const toDo = await mk("userB1", { assignee_id: org.leaderB.id, due_date: DAY, name: uniq("Hôm nay B") });
    await mk("userB1", { assignee_id: org.leaderB.id, due_date: addDays(DAY, -2), name: uniq("Quá hạn B") });
    const rv = await mk("userB1", { assignee_id: org.leaderB.id, due_date: addDays(DAY, 3), name: uniq("Chờ duyệt B") });
    await call("leaderB")("workspace.task.complete", { id: rv.id });
    await call("leaderB")("workspace.task.due_request.create", { id: toDo.id, due_date: addDays(DAY, 4), reason: "Bận" });
    await mk("leaderB", { assignee_id: org.leaderB.id, kind: "meeting", plan_start: `${DAY}T03:00:00Z`, name: uniq("Họp B") });
    const counts = await workspaceDigestCounts(db(), DAY, [org.userB1.id, org.leaderB.id, org.admin.id]);
    expect(counts.get(org.leaderB.id)).toMatchObject({ today: 1, overdue: 1, to_approve: 0, due_requests: 0, meetings: 1 });
    expect(counts.get(org.userB1.id)).toMatchObject({ today: 0, overdue: 0, to_approve: 1, due_requests: 1, meetings: 0 });
    expect(counts.get(org.admin.id)).toEqual({ today: 0, overdue: 0, to_approve: 0, due_requests: 0, inbox: 0, meetings: 0 });
    await runMorningDigest(db(), now);
    const lb = await mine("leaderB", T.morningDigest);
    expect(lb).toHaveLength(1);
    expect(lb[0]!.body).toContain("1 việc đến hạn hôm nay.");
    expect(lb[0]!.body).toContain("1 việc đã quá hạn.");
    expect(lb[0]!.body).toContain("1 buổi họp hôm nay.");
    const ub = await mine("userB1", T.morningDigest);
    expect(ub[0]!.body).toContain("1 việc chờ bạn duyệt.");
    expect(ub[0]!.body).toContain("1 yêu cầu dời hạn chờ bạn quyết định.");
    expect(ub[0]!.link).toBe("/workhub");
    // Nothing of tree B reaches tree A.
    expect((await mine("userA2", T.morningDigest)).every((n) => !n.body.includes("B"))).toBe(true);
  });

  it("the Inbox count alone is not a digest: it only rides along with another line", async () => {
    const day = "2027-01-05";
    await call("mgrB")("workspace.task.create", { name: uniq("Chỉ ở Inbox") });
    expect((await collectDigest(db(), day, [org.mgrB.id])).has(org.mgrB.id)).toBe(false);
    await call("mgrB")("workspace.task.create", { name: uniq("Có hạn"), assignee_id: org.mgrB.id, due_date: day, priority: "low", approval: "none" });
    const part = (await collectDigest(db(), day, [org.mgrB.id])).get(org.mgrB.id)!;
    expect(part.lines[0]).toBe("1 việc đến hạn hôm nay.");
    expect(part.lines.at(-1)).toMatch(/việc còn trong Inbox/);
  });

  it("a person with the digest switched off gets none; switched on, the Workhub lines alone are enough to get one", async () => {
    const was = (await mine("userA1", T.morningDigest)).length;
    await call("userA1")("notification.settings.set", { morning_digest: false });
    await runMorningDigest(db(), new Date("2026-11-11T01:30:00Z"));
    expect(await mine("userA1", T.morningDigest)).toHaveLength(was);
    await call("userA1")("notification.settings.set", { morning_digest: true });
    await runMorningDigest(db(), new Date("2026-11-12T01:30:00Z"));
    const now = await mine("userA1", T.morningDigest);
    expect(now).toHaveLength(was + 1);
    expect(now[0]!.body).toMatch(/việc còn trong Inbox|việc chờ bạn duyệt|yêu cầu dời hạn/);
  });
});

describe("@ in a Description, a Result or a list note (design 3.2, 7)", () => {
  const person = (u: { id: string }, label = "Ai đó") => ({ type: "mention", attrs: { id: u.id, label } });
  const dc = (...ms: Task[]) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Nhờ " }, ...ms] }] });
  const setDesc = async (w: Who, id: string, region: "description" | "result", json: unknown) => {
    const cur = (await db().execute(sql`SELECT version FROM ws_task_contents WHERE /*scope:system*/ task_id = ${id}::uuid AND region = ${region}`)).rows[0] as { version: number } | undefined;
    await call(w)("workspace.task.content.set", { id, region, json, text: "Nhờ", ...(cur ? { version: cur.version } : {}) });
    await drainOutbox(t);
  };

  it("only the people newly named, only who sees the task, never the one who saved; the second save with the same names tells nobody", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    await setDesc("userA1", x.id, "description", dc(person(org.userA2)));
    const first = await mine("userA2", T.workspaceMention, nameOf(x));
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ title: "Bạn được nhắc tên", priority: "normal" });
    expect(first[0]!.body).toContain("Mô tả");
    // same name again, the giver himself, one who does not see the task, and one new who does (the leader of the giver)
    await setDesc("userA1", x.id, "description", dc(person(org.userA2), person(org.userA1), person(org.userB1), person(org.leaderA)));
    expect(await mine("userA2", T.workspaceMention, nameOf(x))).toHaveLength(1);
    expect(await mine("userA1", T.workspaceMention, nameOf(x))).toHaveLength(0);
    expect(await mine("userB1", T.workspaceMention, nameOf(x))).toHaveLength(0);
    expect(await mine("leaderA", T.workspaceMention, nameOf(x))).toHaveLength(1);
    // the Result: the receiver names the giver
    await setDesc("userA2", x.id, "result", dc(person(org.userA1)));
    const r = await mine("userA1", T.workspaceMention, nameOf(x));
    expect(r).toHaveLength(1);
    expect(r[0]!.body).toContain("Kết quả");
    expect(r[0]!.link).toContain("/workhub?viec=");
  });

  it("a private task tells nobody; the type can be switched off", async () => {
    const mine1 = await mk("userA1", { assignee_id: org.userA1.id });
    await setDesc("userA1", mine1.id, "description", dc(person(org.userA2)));
    expect(await mine("userA2", T.workspaceMention, nameOf(mine1))).toHaveLength(0);
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    await call("userA2")("notification.settings.set", { disabled_types: [T.workspaceMention] });
    await setDesc("userA1", x.id, "description", dc(person(org.userA2)));
    expect(await mine("userA2", T.workspaceMention, nameOf(x))).toHaveLength(0);
    await call("userA2")("notification.settings.set", { disabled_types: [] });
  });

  it("the note of a list: a member is told, a person outside the list is not", async () => {
    const l = await call("userA1")("workspace.list.create", { name: uniq("List nhắc tên") });
    await call("userA1")("workspace.list.member.set", { id: l.id, user_id: org.userA2.id, role: "member" });
    const v = (await call("userA1")("workspace.list.get", { id: l.id })).version;
    await call("userA1")("workspace.list.note.set", { id: l.id, version: v, note: dc(person(org.userA2), person(org.userB1)) });
    await drainOutbox(t);
    const got = await mine("userA2", T.workspaceMention, l.name);
    expect(got).toHaveLength(1);
    expect(got[0]!.body).toContain("ghi chú");
    expect(got[0]!.link).toContain("/workhub?list=");
    expect(await mine("userB1", T.workspaceMention, l.name)).toHaveLength(0);
  });
});
