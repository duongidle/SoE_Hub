import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { sweepRecurrences } from "../src/modules/workspace/recurrence";
import { activeToken, seedOrg, type Org } from "./fixtures";
import { actorOf, as, fails } from "./dh-helpers";
import { makeApp, type TestApp } from "./helpers";

/** Stage 10B1: approval, due-date requests, recurrence, tags, attachments, leaving a list (design module10 3.5-3.7, 3.10, 9.5). Invented data only. */
let t: TestApp;
let org: Org;
type Who = "mgrA" | "mgrB" | "leaderA" | "userA1" | "userA2" | "userB1" | "admin";
const call = (w: Who) => as(t, org[w].id);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Task = any;
beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
});
afterAll(async () => {
  await t.close();
});

const uniq = (s: string) => `${s} ${Math.random().toString(36).slice(2, 8)}`;
const day = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
const mk = (w: Who, o: Record<string, unknown> = {}): Promise<Task> => call(w)("workspace.task.create", { name: "Soạn kịch bản demo", ...o });
const get = (w: Who, id: string): Promise<Task> => call(w)("workspace.task.get", { id });
const events = async (aggregateId: string, name?: string): Promise<{ event: string; payload: any }[]> =>
  (await t.c.db.db.execute(sql`SELECT event, payload FROM outbox WHERE aggregate_id::text = ${aggregateId} ${name ? sql`AND event = ${name}` : sql``} ORDER BY created_at, id`)).rows as never;
const chain = async (recurrenceId: string): Promise<{ id: string; seq: number; due_date: string; status: string; assignee_id: string }[]> =>
  (await t.c.db.db.execute(sql`SELECT id, recurrence_seq AS seq, due_date::text AS due_date, status, assignee_id FROM ws_tasks WHERE /*scope:system*/ recurrence_id = ${recurrenceId}::uuid ORDER BY recurrence_seq`)).rows as never;

describe("approval (one round)", () => {
  it("a task given to someone else needs approval by default; the receiver cannot approve; the giver approves; a self task needs none", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    const review = await call("userA2")("workspace.task.complete", { id: x.id });
    expect(review).toMatchObject({ status: "review", current_approver_id: org.userA1.id, completed_at: null });
    expect((await fails(call("userA2")("workspace.task.status.set", { id: x.id, status: "doing" }))).details.reason).toBe("in_review");
    expect((await fails(call("userA2")("workspace.task.complete", { id: x.id }))).details.reason).toBe("already_review");
    expect((await fails(call("userA2")("workspace.task.approval.decide", { id: x.id, decision: "approve" }))).details.reason).toBe("assignee_cannot_approve");
    expect((await fails(call("leaderA")("workspace.task.approval.decide", { id: x.id, decision: "approve" }))).details.reason).toBe("not_current_approver");
    const g = await get("userA2", x.id);
    expect(g.approval_info).toMatchObject({ effective: "required", source: "default", current_approver_id: org.userA1.id, can_decide: false });
    expect((await get("userA1", x.id)).can.decide).toBe(true);
    const done = await call("userA1")("workspace.task.approval.decide", { id: x.id, decision: "approve", note: "Tốt" });
    expect(done).toMatchObject({ status: "done", current_approver_id: null });
    expect(done.completed_at).not.toBeNull();
    const steps = (await get("userA2", x.id)).approval_info.steps;
    expect(steps.map((s: any) => s.kind)).toEqual(["submit", "approve"]);
    const self = await mk("userA1", { assignee_id: org.userA1.id });
    expect((await call("userA1")("workspace.task.complete", { id: self.id })).status).toBe("done");
    const meeting = await mk("userA1", { assignee_id: org.userA2.id, kind: "meeting", plan_start: new Date(Date.now() + 86400_000).toISOString() });
    expect((await call("userA2")("workspace.task.complete", { id: meeting.id })).status).toBe("done");
  });

  it("Trả lại needs a reason, goes back to Đang làm, keeps the chain; the next report starts round 2", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    await call("userA2")("workspace.task.complete", { id: x.id });
    expect((await fails(call("userA1")("workspace.task.approval.decide", { id: x.id, decision: "return" }))).details.reason).toBe("return_note_required");
    const back = await call("userA1")("workspace.task.approval.decide", { id: x.id, decision: "return", note: "Thiếu số liệu quý 3" });
    expect(back).toMatchObject({ status: "doing", current_approver_id: null });
    expect((await fails(call("userA1")("workspace.task.approval.decide", { id: x.id, decision: "approve" }))).details.reason).toBe("not_in_review");
    await call("userA2")("workspace.task.complete", { id: x.id });
    await call("userA1")("workspace.task.approval.decide", { id: x.id, decision: "approve" });
    const steps = (await get("userA1", x.id)).approval_info.steps as { round: number; kind: string; note: string | null }[];
    expect(steps.map((s) => `${s.round}:${s.kind}`)).toEqual(["1:submit", "1:return", "2:submit", "2:approve"]);
    expect(steps[1]!.note).toBe("Thiếu số liệu quý 3");
    const ev = await events(x.id, "ws.task.status_changed");
    expect(ev.map((e) => `${e.payload.from}>${e.payload.to}`)).toEqual(["todo>review", "review>doing", "doing>review", "review>done"]);
    expect(ev[1]!.payload).toMatchObject({ reason: "Thiếu số liệu quý 3", current_approver_id: null });
    expect(ev[0]!.payload.current_approver_id).toBe(org.userA1.id);
  });

  it("three levels: task over section over list; unset follows the level above; Bỏ đặt goes back", async () => {
    const list = await call("userA1")("workspace.list.create", { name: uniq("Duyệt ba cấp"), approval: "none" });
    const sec = await call("userA1")("workspace.section.create", { id: list.id, name: "Cần duyệt", approval: "required", default_approver_id: org.mgrA.id });
    const plain = await call("userA1")("workspace.section.create", { id: list.id, name: "Theo list" });
    const inList = await mk("userA1", { assignee_id: org.userA2.id, list_id: list.id });
    expect((await get("userA1", inList.id)).approval_info).toMatchObject({ effective: "none", source: "list" });
    const inSec = await mk("userA1", { assignee_id: org.userA2.id, list_id: list.id, section_id: sec.id });
    expect((await get("userA1", inSec.id)).approval_info).toMatchObject({ effective: "required", source: "section", first_approver_id: org.mgrA.id, first_approver_source: "section" });
    const inPlain = await mk("userA1", { assignee_id: org.userA2.id, list_id: list.id, section_id: plain.id });
    expect((await get("userA1", inPlain.id)).approval_info.source).toBe("list");
    // The task's own value beats the section, and "Bỏ đặt" (null) returns to the section.
    const own = await call("userA1")("workspace.task.approval.set", { id: inSec.id, approval: "none" });
    expect((await get("userA1", inSec.id)).approval_info).toMatchObject({ effective: "none", source: "task" });
    await call("userA1")("workspace.task.approval.set", { id: inSec.id, approval: null, version: own.version });
    expect((await get("userA1", inSec.id)).approval_info).toMatchObject({ effective: "required", source: "section" });
    // The receiver does not turn approval off; a section with a default approver sends the task to that person (the Manager sees it through the tree).
    expect((await fails(call("userA2")("workspace.task.approval.set", { id: inSec.id, approval: "none" }))).code).toBe("forbidden");
    expect((await call("userA2")("workspace.task.complete", { id: inList.id })).status).toBe("done");
    const r = await call("userA2")("workspace.task.complete", { id: inSec.id });
    expect(r).toMatchObject({ status: "review", current_approver_id: org.mgrA.id });
    expect((await call("mgrA")("workspace.task.approval.decide", { id: inSec.id, decision: "approve" })).status).toBe("done");
    // Changing the setting does not move a task that already waits.
    const w = await mk("userA1", { assignee_id: org.userA2.id });
    await call("userA2")("workspace.task.complete", { id: w.id });
    await call("userA1")("workspace.task.approval.set", { id: w.id, approval: "none" });
    expect((await get("userA1", w.id)).status).toBe("review");
    // A list default approver is used when the section has none; a default approver that is the receiver is skipped (the giver approves).
    const l2 = await call("userA1")("workspace.list.create", { name: uniq("Có người duyệt"), default_approver_id: org.leaderA.id });
    const y = await mk("userA1", { assignee_id: org.userA2.id, list_id: l2.id });
    expect((await get("userA1", y.id)).approval_info).toMatchObject({ first_approver_id: org.leaderA.id, first_approver_source: "list" });
    const z = await mk("userA1", { assignee_id: org.leaderA.id, list_id: l2.id });
    expect((await get("userA1", z.id)).approval_info).toMatchObject({ first_approver_id: org.userA1.id, first_approver_source: "giver" });
    expect((await fails(call("userA1")("workspace.list.update", { id: l2.id, version: l2.version, default_approver_id: org.userB1.id }))).details.reason).toBe("person_not_allowed");
  });

  it("a sub-task follows its parent's own setting; Chờ tôi duyệt lists by approver; human_only blocks the AI from approving", async () => {
    const parent = await mk("userA1", { assignee_id: org.userA2.id, approval: "none", due_date: day(10) });
    const kid = await mk("userA2", { assignee_id: org.userA2.id, parent_id: parent.id });
    const kid2 = await mk("userA1", { assignee_id: org.userA2.id, parent_id: parent.id });
    expect((await get("userA1", kid2.id)).approval_info).toMatchObject({ effective: "none", source: "parent" });
    expect((await get("userA2", kid.id)).approval_info.source).toBe("self");
    const x = await mk("userA1", { assignee_id: org.userA2.id, human_only: true });
    await call("userA2")("workspace.task.complete", { id: x.id });
    const mine = (await call("userA1")("workspace.task.list", { approver_id: org.userA1.id, limit: 100 })) as { items: { id: string }[] };
    expect(mine.items.map((i) => i.id)).toContain(x.id);
    const tk = await activeToken(t, org.userA1.id, []);
    const actor = { ...actorOf(org.userA1.id, "mcp"), connectionId: tk.id, connectionKind: "personal" as const, connectionName: "bot" };
    expect((await fails(t.c.executor.execute("workspace.task.approval.decide", { id: x.id, decision: "approve" }, { actor, requestId: randomUUID() }))).code).toBe("ai_not_allowed");
    expect((await call("userA1")("workspace.task.approval.decide", { id: x.id, decision: "approve" })).status).toBe("done");
  });
});

describe("due-date requests", () => {
  it("the receiver asks, the giver answers; one open request; refusing needs a comment; accepting moves the deadline and counts it", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id, due_date: day(5) });
    const rq = (o: Record<string, unknown>) => call("userA2")("workspace.task.due_request.create", { id: x.id, reason: "Chờ dữ liệu từ khách", ...o });
    expect((await fails(call("userA1")("workspace.task.due_request.create", { id: x.id, due_date: day(8), reason: "x" }))).details.reason).toBe("not_assignee");
    expect((await fails(rq({ due_date: day(4) }))).details.reason).toBe("not_later");
    expect((await fails(rq({ due_date: day(5) }))).details.reason).toBe("not_later");
    const a = await rq({ due_date: day(8) });
    expect(a).toMatchObject({ status: "open", old_due_date: day(5), new_due_date: day(8) });
    expect((await fails(rq({ due_date: day(9) }))).code).toBe("conflict");
    expect((await get("userA2", x.id)).due_request.id).toBe(a.id);
    expect((await fails(call("userA2")("workspace.task.due_request.decide", { id: x.id, decision: "accept" }))).code).toBe("forbidden");
    expect((await fails(call("userA1")("workspace.task.due_request.decide", { id: x.id, decision: "reject" }))).details.reason).toBe("reject_note_required");
    const no = await call("userA1")("workspace.task.due_request.decide", { id: x.id, decision: "reject", note: "Không dời được" });
    expect(no.request.status).toBe("rejected");
    expect(no.task).toMatchObject({ due_date: day(5), due_change_count: 0 });
    // The receiver never edits the deadline directly.
    expect((await fails(call("userA2")("workspace.task.update", { id: x.id, version: no.task.version, due_date: day(8) }))).details.reason).toBe("field_forbidden");
    await rq({ due_date: day(7), due_time: "17:00" });
    const yes = await call("userA1")("workspace.task.due_request.decide", { id: x.id, decision: "accept" });
    expect(yes.task).toMatchObject({ due_date: day(7), due_change_count: 1, due_at: new Date(`${day(7)}T17:00:00+07:00`).toISOString() });
    expect((await fails(call("userA1")("workspace.task.due_request.decide", { id: x.id, decision: "accept" }))).details.reason).toBe("no_open_request");
    const list = (await call("userA2")("workspace.task.due_request.list", { id: x.id })) as { items: { status: string }[] };
    expect(list.items.map((r) => r.status)).toEqual(["accepted", "rejected"]);
    const ev = await events(x.id, "ws.task.due_request");
    expect(ev.map((e) => e.payload.state)).toEqual(["requested", "rejected", "requested", "accepted"]);
    expect(ev[1]!.payload.decision_note).toBe("Không dời được");
    // Withdraw; a self-assigned task and a meeting do not use requests.
    const w = await mk("userA1", { assignee_id: org.userA2.id, due_date: day(5) });
    await call("userA2")("workspace.task.due_request.create", { id: w.id, due_date: day(6), reason: "x" });
    expect((await fails(call("userA1")("workspace.task.due_request.withdraw", { id: w.id }))).details.reason).toBe("not_requester");
    expect((await call("userA2")("workspace.task.due_request.withdraw", { id: w.id })).status).toBe("withdrawn");
    const self = await mk("userA2", { assignee_id: org.userA2.id, due_date: day(5) });
    expect((await fails(call("userA2")("workspace.task.due_request.create", { id: self.id, due_date: day(6), reason: "x" }))).code).toBe("forbidden");
  });

  it("a sub-task cannot be moved past its parent's deadline", async () => {
    const parent = await mk("userA1", { assignee_id: org.userA2.id, due_date: day(10), approval: "none" });
    const kid = await mk("userA1", { assignee_id: org.userA2.id, parent_id: parent.id, due_date: day(9) });
    expect((await fails(call("userA2")("workspace.task.due_request.create", { id: kid.id, due_date: day(11), reason: "x" }))).details.reason).toBe("due_after_parent");
    await call("userA2")("workspace.task.due_request.create", { id: kid.id, due_date: day(10), reason: "x" });
    expect((await call("userA1")("workspace.task.due_request.decide", { id: kid.id, decision: "accept" })).task.due_date).toBe(day(10));
  });
});

describe("recurring tasks", () => {
  const rec = (o: Record<string, unknown> = {}) => ({ rule: { freq: "day", interval: 1 }, ...o });

  it("done makes the next one at once (same rule, Description kept, Result empty); running it again makes nothing", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id, due_date: day(1), approval: "none", priority: "high", estimate_min: 30, recurrence: rec(), watcher_ids: [org.leaderA.id] });
    expect(x).toMatchObject({ recurrence_seq: 1 });
    await call("userA1")("workspace.task.content.set", { id: x.id, region: "description", text: "Mô tả giữ lại" });
    await call("userA2")("workspace.task.content.set", { id: x.id, region: "result", text: "Kết quả lần 1" });
    await call("userA2")("workspace.task.complete", { id: x.id });
    let c = await chain(x.recurrence_id);
    expect(c.map((r) => [r.seq, r.due_date, r.status])).toEqual([[1, day(1), "done"], [2, day(2), "todo"]]);
    const next = await get("userA2", c[1]!.id);
    expect(next).toMatchObject({ assignee_id: org.userA2.id, priority: "high", estimate_min: 30, recurrence_id: x.recurrence_id, recurrence_seq: 2 });
    expect(next.contents.map((r: any) => r.region)).toEqual(["description"]);
    expect(next.watchers.map((w: any) => w.user_id)).toEqual([org.leaderA.id]);
    // The same N-th task is never made twice: the daily job finds nothing to do.
    expect(await sweepRecurrences(t.c.db.db, actorOf(org.admin.id, "worker"))).toBe(0);
    c = await chain(x.recurrence_id);
    expect(c).toHaveLength(2);
    expect((await events(c[1]!.id, "ws.task.created")).length).toBe(1);
    const g = await call("userA1")("workspace.task.recurrence.get", { id: x.id });
    expect(g.recurrence).toMatchObject({ made_count: 2, status: "active" });
    expect(g.occurrences.map((o: any) => o.seq)).toEqual([1, 2]);
  });

  it("the daily job makes a missed next task, once", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id, due_date: day(1), approval: "none", recurrence: rec() });
    await t.c.db.db.execute(sql`UPDATE ws_tasks SET status = 'done', completed_at = now() WHERE /*scope:system*/ id = ${x.id}::uuid`);
    expect((await chain(x.recurrence_id))).toHaveLength(1);
    expect(await sweepRecurrences(t.c.db.db, actorOf(org.admin.id, "worker"))).toBeGreaterThanOrEqual(1);
    expect(await chain(x.recurrence_id)).toHaveLength(2);
    expect(await sweepRecurrences(t.c.db.db, actorOf(org.admin.id, "worker"))).toBe(0);
    expect(await chain(x.recurrence_id)).toHaveLength(2);
  });

  it("with approval the next task comes after the approval, not at the report", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id, due_date: day(1), recurrence: rec() });
    await call("userA2")("workspace.task.complete", { id: x.id });
    expect(await chain(x.recurrence_id)).toHaveLength(1);
    await call("userA1")("workspace.task.approval.decide", { id: x.id, decision: "approve" });
    expect(await chain(x.recurrence_id)).toHaveLength(2);
  });

  it("from completion, weekdays, end after N times, end on a date", async () => {
    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const c1 = await mk("userA1", { assignee_id: org.userA1.id, due_date: day(-3), recurrence: rec({ rule: { freq: "day", interval: 4 }, anchor: "completion" }) });
    await call("userA1")("workspace.task.complete", { id: c1.id });
    const [, n1] = await chain(c1.recurrence_id);
    expect(n1!.due_date).toBe(new Date(new Date(`${today}T00:00:00Z`).getTime() + 4 * 86400_000).toISOString().slice(0, 10));
    const w = await mk("userA1", { assignee_id: org.userA1.id, due_date: "2030-12-13", recurrence: rec({ rule: { freq: "weekday" } }) });
    await call("userA1")("workspace.task.complete", { id: w.id });
    expect((await chain(w.recurrence_id))[1]!.due_date).toBe("2030-12-16");
    const n = await mk("userA1", { assignee_id: org.userA1.id, due_date: day(1), recurrence: rec({ end_kind: "count", max_count: 2 }) });
    await call("userA1")("workspace.task.complete", { id: n.id });
    const second = (await chain(n.recurrence_id))[1]!;
    await call("userA1")("workspace.task.complete", { id: second.id });
    expect(await chain(n.recurrence_id)).toHaveLength(2);
    expect((await call("userA1")("workspace.task.recurrence.get", { id: n.id })).recurrence).toMatchObject({ status: "ended", ended_reason: "count" });
    const u = await mk("userA1", { assignee_id: org.userA1.id, due_date: "2030-01-01", recurrence: rec({ end_kind: "until", until_date: "2030-01-02" }) });
    await call("userA1")("workspace.task.complete", { id: u.id });
    await call("userA1")("workspace.task.complete", { id: (await chain(u.recurrence_id))[1]!.id });
    expect(await chain(u.recurrence_id)).toHaveLength(2);
  });

  it("cancel asks continue or stop; skip cancels this one and makes the next; wont_do continues", async () => {
    const x = await mk("userA1", { assignee_id: org.userA1.id, due_date: day(1), recurrence: rec() });
    expect((await fails(call("userA1")("workspace.task.cancel", { id: x.id, reason: "Hết cần" }))).details.reason).toBe("recurrence_choice");
    await call("userA1")("workspace.task.cancel", { id: x.id, reason: "Hết cần", recurrence: "continue" });
    let c = await chain(x.recurrence_id);
    expect(c.map((r) => r.status)).toEqual(["cancelled", "todo"]);
    await call("userA1")("workspace.task.recurrence.skip", { id: c[1]!.id });
    c = await chain(x.recurrence_id);
    expect(c.map((r) => r.status)).toEqual(["cancelled", "cancelled", "todo"]);
    expect((await get("userA1", c[1]!.id)).cancel_reason).toBe("Bỏ qua một lần");
    await call("userA1")("workspace.task.wont_do", { id: c[2]!.id });
    c = await chain(x.recurrence_id);
    expect(c).toHaveLength(4);
    await call("userA1")("workspace.task.cancel", { id: c[3]!.id, reason: "Dừng hẳn", recurrence: "stop" });
    expect(await chain(x.recurrence_id)).toHaveLength(4);
    expect(await sweepRecurrences(t.c.db.db, actorOf(org.admin.id, "worker"))).toBe(0);
  });

  it("this-only vs following: the shared rule changes for later tasks; \"this\" changes only the next one", async () => {
    const x = await mk("userA1", { assignee_id: org.userA1.id, due_date: day(1), recurrence: rec() });
    await call("userA1")("workspace.task.recurrence.set", { id: x.id, scope: "this", recurrence: rec({ rule: { freq: "day", interval: 5 } }) });
    await call("userA1")("workspace.task.complete", { id: x.id });
    const c = await chain(x.recurrence_id);
    expect(c[1]!.due_date).toBe(new Date(new Date(`${day(1)}T00:00:00Z`).getTime() + 5 * 86400_000).toISOString().slice(0, 10));
    await call("userA1")("workspace.task.complete", { id: c[1]!.id });
    expect((await chain(x.recurrence_id))[2]!.due_date).toBe(new Date(new Date(`${c[1]!.due_date}T00:00:00Z`).getTime() + 86400_000).toISOString().slice(0, 10));
    const third = (await chain(x.recurrence_id))[2]!;
    await call("userA1")("workspace.task.recurrence.set", { id: third.id, scope: "following", recurrence: rec({ rule: { freq: "day", interval: 2 } }) });
    await call("userA1")("workspace.task.complete", { id: third.id });
    expect((await chain(x.recurrence_id))[3]!.due_date).toBe(new Date(new Date(`${third.due_date}T00:00:00Z`).getTime() + 2 * 86400_000).toISOString().slice(0, 10));
    // "This is the last one".
    const last = (await chain(x.recurrence_id))[3]!;
    await call("userA1")("workspace.task.recurrence.set", { id: last.id, scope: "this", recurrence: null });
    await call("userA1")("workspace.task.complete", { id: last.id });
    expect(await chain(x.recurrence_id)).toHaveLength(4);
  });

  it("who may set the rule; sub-tasks and tasks without a deadline cannot repeat; a closed list ends the chain", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id, due_date: day(3), approval: "none" });
    expect((await fails(call("userA2")("workspace.task.recurrence.set", { id: x.id, recurrence: rec() }))).details.reason).toBe("field_forbidden");
    expect((await call("userA1")("workspace.task.recurrence.set", { id: x.id, recurrence: rec() })).recurrence).toMatchObject({ status: "active", made_count: 1 });
    const none = await mk("userA1", { assignee_id: org.userA1.id });
    expect((await fails(call("userA1")("workspace.task.recurrence.set", { id: none.id, recurrence: rec() }))).details.reason).toBe("recurrence_needs_due");
    const parent = await mk("userA1", { assignee_id: org.userA1.id, due_date: day(5) });
    const kid = await mk("userA1", { assignee_id: org.userA1.id, parent_id: parent.id, due_date: day(4) });
    expect((await fails(call("userA1")("workspace.task.recurrence.set", { id: kid.id, recurrence: rec() }))).details.reason).toBe("subtask_no_recurrence");
    expect((await fails(mk("userA1", { assignee_id: org.userA1.id, due_date: day(3), recurrence: { rule: { freq: "day", weekdays: [1] } } }))).code).toBe("validation_error");
    const list = await call("userA1")("workspace.list.create", { name: uniq("Lặp trong list") });
    const y = await mk("userA1", { assignee_id: org.userA1.id, due_date: day(1), list_id: list.id, approval: "none", recurrence: rec() });
    await call("userA1")("workspace.list.update", { id: list.id, version: list.version, status: "archived", open_tasks: "keep" });
    await call("userA1")("workspace.task.complete", { id: y.id });
    expect(await chain(y.recurrence_id)).toHaveLength(1);
    expect((await call("userA1")("workspace.task.recurrence.get", { id: y.id })).recurrence).toMatchObject({ status: "ended", ended_reason: "list_closed" });
  });

  it("a recurring task that nobody else sees is not shown in the history of another tree", async () => {
    const x = await mk("userA1", { assignee_id: org.userA1.id, due_date: day(1), recurrence: rec() });
    expect((await fails(call("userB1")("workspace.task.recurrence.get", { id: x.id }))).code).toBe("not_found");
  });
});

describe("tags", () => {
  it("shared tags: Manager, Leader or list manager make them; a plain person cannot; names are unique without accents", async () => {
    const name = uniq("Khách");
    expect((await fails(call("userA2")("workspace.tag.create", { name, scope: "shared" }))).code).toBe("forbidden");
    const s = await call("mgrA")("workspace.tag.create", { name, scope: "shared", color: "#f00" });
    expect(s).toMatchObject({ scope: "shared", name });
    expect((await fails(call("leaderA")("workspace.tag.create", { name: name.toUpperCase().normalize("NFD").replace(/\p{M}/gu, ""), scope: "shared" }))).details.reason).toBe("tag_name_taken");
    // A person who manages a list of the tree makes shared tags too.
    await call("userA1")("workspace.list.create", { name: uniq("List của A1") });
    expect((await call("userA1")("workspace.tag.create", { name: uniq("Của quản lý list"), scope: "shared" })).scope).toBe("shared");
    const names = ((await call("userA2")("workspace.tag.list", { q: "khach" })) as { items: { name: string }[] }).items.map((x) => x.name);
    expect(names).toContain(name);
    expect(((await call("userB1")("workspace.tag.list", {})) as { items: { name: string }[] }).items.map((x) => x.name)).not.toContain(name);
    expect((await fails(call("userB1")("workspace.tag.update", { id: s.id, name: "Đổi" }))).code).toBe("not_found");
    expect((await call("leaderA")("workspace.tag.update", { id: s.id, color: "#00f" })).color).toBe("#00f");
  });

  it("a personal tag on someone else's task is seen, filtered and used only by its owner, and never reaches the shared history or events", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id, due_date: day(3) });
    const secret = await call("userA2")("workspace.tag.create", { name: uniq("Tôi nên nhắc"), scope: "personal" });
    const shared = await call("mgrA")("workspace.tag.create", { name: uniq("Chung"), scope: "shared" });
    await call("userA2")("workspace.task.tag.add", { id: x.id, tag_id: secret.id });
    await call("userA2")("workspace.task.tag.add", { id: x.id, tag_id: shared.id });
    expect((await get("userA2", x.id)).tags.map((g: any) => g.id).sort()).toEqual([secret.id, shared.id].sort());
    expect((await get("userA1", x.id)).tags.map((g: any) => g.id)).toEqual([shared.id]);
    expect((await get("leaderA", x.id)).tags.map((g: any) => g.id)).toEqual([shared.id]);
    expect((await fails(call("userA1")("workspace.task.tag.add", { id: x.id, tag_id: secret.id }))).code).toBe("not_found");
    expect((await fails(call("userA1")("workspace.task.tag.remove", { id: x.id, tag_id: secret.id }))).code).toBe("not_found");
    const by = async (w: Who, tag: string) => ((await call(w)("workspace.task.list", { tag_id: tag, limit: 50 })) as { items: { id: string }[] }).items.map((i) => i.id);
    expect(await by("userA2", secret.id)).toEqual([x.id]);
    expect(await by("userA1", secret.id)).toEqual([]);
    expect(await by("userA1", shared.id)).toEqual([x.id]);
    const hist = JSON.stringify((await call("userA1")("workspace.task.history", { id: x.id })).items);
    expect(hist).toContain(shared.id);
    expect(hist).not.toContain(secret.id);
    expect(hist).not.toContain(secret.name);
    expect(JSON.stringify(await events(x.id))).not.toContain(secret.name);
    expect((await fails(call("userB1")("workspace.tag.list", {}).then(() => call("userB1")("workspace.task.tag.add", { id: x.id, tag_id: shared.id })))).code).toBe("not_found");
    // A person outside the task cannot see it, so cannot tag it.
    expect((await fails(call("userB1")("workspace.task.tag.add", { id: x.id, tag_id: shared.id }))).code).toBe("not_found");
  });

  it("who puts a shared tag on a task; delete asks first and removes it everywhere", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    const stranger = await mk("userA1", { assignee_id: org.userA1.id });
    const shared = await call("mgrA")("workspace.tag.create", { name: uniq("Quý 4"), scope: "shared" });
    await call("userA1")("workspace.task.tag.add", { id: x.id, tag_id: shared.id });
    await call("userA1")("workspace.task.tag.add", { id: stranger.id, tag_id: shared.id });
    expect((await call("userA2")("workspace.task.tag.remove", { id: x.id, tag_id: shared.id })).tags).toEqual([]);
    await call("userA2")("workspace.task.tag.add", { id: x.id, tag_id: shared.id });
    const watcherOnly = await mk("userA1", { assignee_id: org.userA1.id, watcher_ids: [org.userA2.id] });
    expect((await fails(call("userA2")("workspace.task.tag.add", { id: watcherOnly.id, tag_id: shared.id }))).details.reason).toBe("field_forbidden");
    expect((await fails(call("mgrA")("workspace.tag.delete", { id: shared.id }))).details).toMatchObject({ reason: "tag_in_use", tasks: 2 });
    expect(await call("mgrA")("workspace.tag.delete", { id: shared.id, confirm: true })).toMatchObject({ removed_from: 2 });
    expect((await get("userA1", x.id)).tags).toEqual([]);
    const h = (await call("userA1")("workspace.task.history", { id: x.id })).items as { field: string }[];
    expect(h.map((e) => e.field)).toEqual(expect.arrayContaining(["tag_added", "tag_removed"]));
  });

  it("a task can be created with tags", async () => {
    const mine = await call("userA1")("workspace.tag.create", { name: uniq("Riêng"), scope: "personal" });
    const x = await mk("userA1", { assignee_id: org.userA2.id, tag_ids: [mine.id] });
    expect((await get("userA1", x.id)).tags.map((g: any) => g.id)).toEqual([mine.id]);
    expect((await get("userA2", x.id)).tags).toEqual([]);
  });
});

describe("attachments", () => {
  async function upload(w: Who, body: string, name = "bao-cao.pdf"): Promise<string> {
    const bytes = Buffer.from(body);
    const { file, upload: up } = await call(w)("file.upload.init", { filename: name, content_type: "application/pdf", size_bytes: bytes.length });
    const u = new URL(up.url);
    const put = await t.app.inject({ method: "PUT", url: u.pathname + u.search, headers: up.headers, payload: bytes });
    expect(put.statusCode).toBe(204);
    await call(w)("file.upload.complete", { id: file.id });
    return file.id;
  }

  it("the people who write a region attach to it; whoever sees the task downloads; whoever does not see it cannot", async () => {
    const x = await mk("userA1", { assignee_id: org.userA2.id });
    const f1 = await upload("userA1", "mô tả");
    const f2 = await upload("userA2", "kết quả");
    expect((await call("userA1")("workspace.task.attachment.add", { id: x.id, file_id: f1, region: "description" })).attachments).toHaveLength(1);
    expect((await fails(call("userA2")("workspace.task.attachment.add", { id: x.id, file_id: f2, region: "description" }))).details.reason).toBe("field_forbidden");
    expect((await call("userA2")("workspace.task.attachment.add", { id: x.id, file_id: f2, region: "result" })).attachments).toHaveLength(2);
    // Not yours, or not finished, is refused.
    expect((await fails(call("userA2")("workspace.task.attachment.add", { id: x.id, file_id: f1, region: "result" }))).details.reason).toBe("attachment_invalid");
    const g = await get("userA2", x.id);
    expect(g.attachments.map((a: any) => [a.region, a.filename])).toEqual([["description", "bao-cao.pdf"], ["result", "bao-cao.pdf"]]);
    for (const w of ["userA1", "userA2", "leaderA", "mgrA"] as Who[]) {
      const d = await call(w)("workspace.task.attachment.url", { id: x.id, file_id: f1 });
      const u = new URL(d.url);
      const got = await t.app.inject({ method: "GET", url: u.pathname + u.search });
      expect(got.statusCode).toBe(200);
      expect(got.body).toBe("mô tả");
    }
    // Somebody who cannot see the task cannot get the file, even with the ids; nor the file through Module 0 (it is the uploader's).
    expect((await fails(call("userB1")("workspace.task.attachment.url", { id: x.id, file_id: f1 }))).code).toBe("not_found");
    expect((await fails(call("userB1")("file.download.url", { id: f1 }))).code).toBe("not_found");
    // A private task: only its owner.
    const priv = await mk("userA1", { assignee_id: org.userA1.id });
    const f3 = await upload("userA1", "riêng");
    await call("userA1")("workspace.task.attachment.add", { id: priv.id, file_id: f3, region: "description" });
    expect((await fails(call("leaderA")("workspace.task.attachment.url", { id: priv.id, file_id: f3 }))).code).toBe("not_found");
    // Removing: the one who attached, or the giver; another person cannot.
    expect((await fails(call("userA2")("workspace.task.attachment.remove", { id: x.id, file_id: f1 }))).details.reason).toBe("field_forbidden");
    expect((await call("userA1")("workspace.task.attachment.remove", { id: x.id, file_id: f2 })).attachments).toHaveLength(1);
    expect((await fails(call("userA1")("workspace.task.attachment.url", { id: x.id, file_id: f2 }))).code).toBe("not_found");
    const h = (await call("userA1")("workspace.task.history", { id: x.id })).items as { field: string }[];
    expect(h.map((e) => e.field)).toEqual(expect.arrayContaining(["attachment_added", "attachment_removed"]));
  });

  it("at most 10 files per region", async () => {
    const x = await mk("userA1", { assignee_id: org.userA1.id });
    await t.c.db.db.execute(sql`INSERT INTO ws_task_attachments (task_id, file_id, region, added_by) /*scope:system*/ SELECT ${x.id}::uuid, gen_random_uuid(), 'description', ${org.userA1.id}::uuid FROM generate_series(1, 10)`);
    const f = await upload("userA1", "thứ 11");
    expect((await fails(call("userA1")("workspace.task.attachment.add", { id: x.id, file_id: f, region: "description" }))).details.reason).toBe("too_many_attachments");
    expect((await call("userA1")("workspace.task.attachment.add", { id: x.id, file_id: f, region: "result" })).attachments.length).toBe(1);
  });
});

describe("leaving a list", () => {
  it("anyone may leave except the last Quản lý list; their open tasks go to their Inbox; a stranger cannot", async () => {
    const l = await call("userA2")("workspace.list.create", { name: uniq("Rời tự nguyện") });
    await call("userA2")("workspace.list.member.set", { id: l.id, user_id: org.userA1.id, role: "member" });
    const task = await mk("userA2", { assignee_id: org.userA1.id, list_id: l.id, priority: "high", due_date: day(3) });
    expect((await fails(call("userA2")("workspace.list.leave", { id: l.id }))).details.reason).toBe("last_manager");
    expect((await fails(call("leaderA")("workspace.list.leave", { id: l.id }))).code).toBe("not_found");
    const r = await call("userA1")("workspace.list.leave", { id: l.id });
    expect(r.moved_to_inbox).toBe(1);
    expect(r.members).toHaveLength(1);
    expect((await get("userA1", task.id)).list_id).toBeNull();
    expect((await fails(call("userA1")("workspace.list.leave", { id: l.id }))).code).toBe("not_found");
    // A second manager lets the first one leave.
    const l2 = await call("userA2")("workspace.list.create", { name: uniq("Hai quản lý") });
    await call("userA2")("workspace.list.member.set", { id: l2.id, user_id: org.userA1.id, role: "manager" });
    expect((await call("userA2")("workspace.list.leave", { id: l2.id })).members.map((m: any) => m.user_id)).toEqual([org.userA1.id]);
    // The Manager of the tree is not a member and has nothing to leave.
    expect((await fails(call("mgrA")("workspace.list.leave", { id: l2.id }))).details.reason).toBe("not_member");
  });
});

describe("quick parse (command)", () => {
  it("resolves people, tags and lists for the caller; several matches come back as candidates", async () => {
    const tag = await call("userA1")("workspace.tag.create", { name: "Khách VIP", scope: "personal" });
    const list = await call("userA1")("workspace.list.create", { name: uniq("Demo HRM") });
    const first = org.userA2.name.split(" ")[0]!.toLowerCase();
    const r = await call("userA1")("workspace.quick.parse", { text: `Gửi báo giá mai 15h @${first} #[khách vip] #mới ~Demo !cao`, now: "2026-12-09T02:00:00+07:00" });
    expect(r).toMatchObject({ name: "Gửi báo giá", due_date: "2026-12-10", due_time: "15:00", priority: "high" });
    expect(r.assignee ?? r.assignee_candidates.length).toBeTruthy();
    expect(r.resolved_tags).toEqual([{ name: "khách vip", tag_id: tag.id, scope: "personal" }, { name: "mới", tag_id: null, scope: null }]);
    expect(r.list_candidates.map((l: any) => l.id)).toContain(list.id);
    const me = await call("userA1")("workspace.quick.parse", { text: "Việc @me" });
    expect(me.assignee.id).toBe(org.userA1.id);
    // Someone from another tree is never offered.
    const other = await call("userA1")("workspace.quick.parse", { text: `Việc @${org.userB1.name.split(" ")[0]!.toLowerCase()}` });
    expect(other.assignee).toBeNull();
    expect(other.assignee_candidates.map((c: any) => c.id)).not.toContain(org.userB1.id);
  });
});
