import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { idToPath } from "@soe/shared";
import { orgMemberships, users } from "@soe/db";
import { randomUUID } from "node:crypto";
import { activeToken, seedOrg, type Org } from "./fixtures";
import { actorOf, as, drainOutbox, fails } from "./dh-helpers";
import { makeApp, type TestApp } from "./helpers";

/** Stage 10J-A: the approval chain with four actions (design module10 3.5, 13). Invented data only. */
let t: TestApp;
let org: Org;
type Who = "mgrA" | "leaderA" | "userA1" | "userA2" | "userB1";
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

const reported = async (): Promise<Task> => {
  const x: Task = await call("userA1")("workspace.task.create", { name: "Soạn báo giá", assignee_id: org.userA2.id });
  await call("userA2")("workspace.task.complete", { id: x.id });
  return x;
};
const decide = (w: Who, id: string, o: Record<string, unknown>) => call(w)("workspace.task.approval.decide", { id, ...o });
const steps = async (id: string): Promise<{ round: number; kind: string; approver_id: string | null; note: string | null }[]> => (await call("userA1")("workspace.task.get", { id })).approval_info.steps;
const notified = async (w: Who, taskId: string): Promise<number> => {
  const r = (await call(w)("notification.list", { limit: 200 })) as { items: { type: string; link: string | null }[] };
  return r.items.filter((n) => n.type === "workspace.task.review" && n.link?.includes(taskId.length ? idToPath(taskId) : "")).length;
};

describe("approval chain", () => {
  it("Chuyển tiếp keeps Chờ duyệt, records no approval, makes the new holder a follower and tells them; the last holder approves", async () => {
    const x = await reported();
    expect((await fails(decide("userA1", x.id, { decision: "forward" }))).details.reason).toBe("forward_to_required");
    const fw = await decide("userA1", x.id, { decision: "forward", forward_to: org.leaderA.id, note: "Anh xem giúp" });
    expect(fw).toMatchObject({ status: "review", current_approver_id: org.leaderA.id, completed_at: null });
    expect((await steps(x.id)).map((s) => s.kind)).toEqual(["submit", "forward"]);
    expect((await steps(x.id))[1]).toMatchObject({ approver_id: org.leaderA.id, note: "Anh xem giúp" });
    const g = await call("leaderA")("workspace.task.get", { id: x.id });
    expect(g.can.decide).toBe(true);
    expect(((await t.c.db.db.execute(sql`SELECT user_id FROM ws_task_watchers WHERE /*scope:system*/ task_id = ${x.id}::uuid`)).rows as { user_id: string }[]).map((w) => w.user_id)).toEqual([org.leaderA.id]);
    expect((await fails(decide("userA1", x.id, { decision: "approve" }))).details.reason).toBe("not_current_approver");
    const done = await decide("leaderA", x.id, { decision: "approve" });
    expect(done.status).toBe("done");
    expect((await steps(x.id)).map((s) => s.kind)).toEqual(["submit", "forward", "approve"]);
  });

  it("Duyệt và chuyển tiếp stays in Chờ duyệt, is recorded as approved, and Trả lại of the last holder closes the chain; the next report is round 2 from the first approver", async () => {
    const x = await reported();
    const fw = await decide("userA1", x.id, { decision: "approve_forward", forward_to: org.mgrA.id });
    expect(fw).toMatchObject({ status: "review", current_approver_id: org.mgrA.id });
    expect((await steps(x.id)).map((s) => s.kind)).toEqual(["submit", "approve_forward"]);
    await decide("mgrA", x.id, { decision: "return", note: "Làm lại phần giá" });
    expect((await call("userA2")("workspace.task.get", { id: x.id })).status).toBe("doing");
    await call("userA2")("workspace.task.complete", { id: x.id });
    const g = await call("userA2")("workspace.task.get", { id: x.id });
    expect(g).toMatchObject({ status: "review", current_approver_id: org.userA1.id });
    expect((await steps(x.id)).map((s) => `${s.round}:${s.kind}`)).toEqual(["1:submit", "1:approve_forward", "1:return", "2:submit"]);
    expect((await call("userA2")("workspace.task.get", { id: x.id })).approval_info.max_turns).toBe(10);
  });

  it("never to the receiver, never to oneself, only active people; the new approver is notified once, the forwarder not", async () => {
    const x = await reported();
    expect((await fails(decide("userA1", x.id, { decision: "forward", forward_to: org.userA2.id }))).details.reason).toBe("forward_to_assignee");
    expect((await fails(decide("userA1", x.id, { decision: "forward", forward_to: org.userA1.id }))).details.reason).toBe("forward_to_self");
    expect((await fails(call("userA2")("workspace.task.approval.decide", { id: x.id, decision: "forward", forward_to: org.mgrA.id }))).details.reason).toBe("assignee_cannot_approve");
    await decide("userA1", x.id, { decision: "forward", forward_to: org.leaderA.id });
    await drainOutbox(t);
    expect(await notified("leaderA", x.id)).toBe(1);
    expect(await notified("userA1", x.id)).toBe(1); // only the first "báo xong" notice reached the giver, never one for his own forward
  });

  it("the chain has at most 10 turns", async () => {
    const x = await reported();
    const ring = ["leaderA", "mgrA"] as const;
    let holder: Who = "userA1";
    // turn 1 is the first approver; nine forwards make turn 10; the tenth forward is refused.
    for (let n = 0; n < 9; n++) {
      const next: Who = holder === "userA1" ? "leaderA" : holder === "leaderA" ? "mgrA" : "leaderA";
      await decide(holder, x.id, { decision: n % 2 ? "approve_forward" : "forward", forward_to: org[next].id });
      holder = next;
    }
    const err = await fails(decide(holder, x.id, { decision: "forward", forward_to: org[ring.find((r) => r !== holder)!].id }));
    expect(err.details).toMatchObject({ reason: "chain_limit", limit: 10 });
    expect((await decide(holder, x.id, { decision: "approve" })).status).toBe("done");
  });

  it("a required review field blocks Duyệt, Duyệt và chuyển tiếp and Trả lại, not a plain Chuyển tiếp", async () => {
    const list = await call("userA1")("workspace.list.create", { name: `Chuỗi duyệt ${Math.random().toString(36).slice(2, 8)}` });
    await call("userA1")("workspace.field.create", { list_id: list.id, name: "Nhận xét", type: "text", region: "review", required: true });
    const x: Task = await call("userA1")("workspace.task.create", { name: "Có phiếu", due_date: new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10), priority: "high", assignee_id: org.userA2.id, list_id: list.id });
    await call("userA2")("workspace.task.complete", { id: x.id });
    expect((await fails(decide("userA1", x.id, { decision: "approve_forward", forward_to: org.leaderA.id }))).details.reason).toBe("required_fields_missing");
    await decide("userA1", x.id, { decision: "forward", forward_to: org.leaderA.id });
    const ok = await decide("leaderA", x.id, { decision: "approve_forward", forward_to: org.mgrA.id, fields: { "Nhận xét": "Ổn" } });
    expect(ok).toMatchObject({ status: "review", current_approver_id: org.mgrA.id });
  });

  it("the giver changes the current approver: not an approval, receiver cannot, new holder follows and is told, history kept", async () => {
    const x = await reported();
    await decide("userA1", x.id, { decision: "forward", forward_to: org.leaderA.id });
    expect((await fails(call("userA2")("workspace.task.approval.reassign", { id: x.id, approver_id: org.mgrA.id }))).code).toBe("forbidden");
    expect((await fails(call("userA1")("workspace.task.approval.reassign", { id: x.id, approver_id: org.userA2.id }))).details.reason).toBe("forward_to_assignee");
    expect((await fails(call("userA1")("workspace.task.approval.reassign", { id: x.id, approver_id: org.leaderA.id }))).details.reason).toBe("same_approver");
    const upd = await call("userA1")("workspace.task.approval.reassign", { id: x.id, approver_id: org.mgrA.id, note: "Anh Leader vắng" });
    expect(upd).toMatchObject({ status: "review", current_approver_id: org.mgrA.id, completed_at: null });
    expect((await steps(x.id)).map((s) => s.kind)).toEqual(["submit", "forward", "reassign"]);
    expect(((await t.c.db.db.execute(sql`SELECT user_id FROM ws_task_watchers WHERE /*scope:system*/ task_id = ${x.id}::uuid`)).rows as { user_id: string }[]).map((w) => w.user_id).sort()).toEqual([org.leaderA.id, org.mgrA.id].sort());
    expect((await fails(decide("leaderA", x.id, { decision: "approve" }))).details.reason).toBe("not_current_approver");
    expect((await decide("mgrA", x.id, { decision: "approve" })).status).toBe("done");
    expect((await fails(call("userA1")("workspace.task.approval.reassign", { id: x.id, approver_id: org.leaderA.id }))).details.reason).toBe("not_in_review");
  });

  it("an AI connection cannot forward a human-only task", async () => {
    const x: Task = await call("userA1")("workspace.task.create", { name: "Chỉ người thật", assignee_id: org.userA2.id, human_only: true });
    await call("userA2")("workspace.task.complete", { id: x.id });
    const tk = await activeToken(t, org.userA1.id, []);
    const actor = { ...actorOf(org.userA1.id, "mcp"), connectionId: tk.id, connectionKind: "personal" as const, connectionName: "bot" };
    expect((await fails(t.c.executor.execute("workspace.task.approval.decide", { id: x.id, decision: "forward", forward_to: org.leaderA.id }, { actor, requestId: randomUUID() }))).code).toBe("ai_not_allowed");
  });
});

/** Design 3.9 "Chuỗi duyệt cấu hình sẵn theo list": the list's default approver is #1, `next_approver_ids` follow; snapshot at "Báo xong". Invented people only. */
describe("configured approval chain of a list", () => {
  const db = () => t.c.db.db;
  /** A new person of tree A (team of leaderA), active Workhub user. */
  const person = async (key: string): Promise<string> => {
    const [u] = await db().insert(users).values({ email: `${key.replace(/\s/g, "").toLowerCase()}.${randomUUID().slice(0, 8)}@base.vn`, fullName: key, roles: ["user"], status: "active" }).returning({ id: users.id });
    await db().insert(orgMemberships).values({ userId: u!.id, managerId: org.mgrA.id, leaderId: org.leaderA.id });
    return u!.id;
  };
  const lock = (id: string) => db().execute(sql`UPDATE users SET status = 'locked' WHERE id = ${id}::uuid`);
  const listWith = async (next: string[]) =>
    call("userA1")("workspace.list.create", { name: `Chuỗi cấu hình ${Math.random().toString(36).slice(2, 8)}`, default_approver_id: org.leaderA.id, next_approver_ids: next });
  const submitted = async (listId: string): Promise<Task> => {
    const x: Task = await call("userA1")("workspace.task.create", { name: "Báo cáo tháng", assignee_id: org.userA2.id, list_id: listId });
    await call("userA2")("workspace.task.complete", { id: x.id });
    return x;
  };
  const pending = async (id: string): Promise<string[]> => ((await db().execute(sql`SELECT pending_approver_ids AS p FROM ws_tasks WHERE /*scope:system*/ id = ${id}::uuid`)).rows[0] as { p: string[] }).p;
  const info = async (id: string) => (await call("userA1")("workspace.task.get", { id })).approval_info as { current_approver_id: string | null; next_approvers: { id: string; name: string | null }[] };
  const by = (id: string) => as(t, id);

  it("advances #1 -> #2 -> #3 on Duyệt (recorded as Duyệt và chuyển tiếp, new holder follows), then Xong", async () => {
    const [p1, p2] = [await person("Duyet Hai"), await person("Duyet Ba")];
    const l = await listWith([p1, p2]);
    expect(l.next_approver_ids).toEqual([p1, p2]);
    const x = await submitted(l.id);
    expect(await info(x.id)).toMatchObject({ current_approver_id: org.leaderA.id, next_approvers: [{ id: p1, name: "Duyet Hai" }, { id: p2, name: "Duyet Ba" }] });
    const a1 = await decide("leaderA", x.id, { decision: "approve", note: "Ổn" });
    expect(a1).toMatchObject({ status: "review", current_approver_id: p1 });
    expect((await info(x.id)).next_approvers.map((n) => n.id)).toEqual([p2]);
    expect(((await db().execute(sql`SELECT user_id FROM ws_task_watchers WHERE /*scope:system*/ task_id = ${x.id}::uuid`)).rows as { user_id: string }[]).map((w) => w.user_id)).toContain(p1);
    expect((await by(p1)("workspace.task.approval.decide", { id: x.id, decision: "approve" })).current_approver_id).toBe(p2);
    const done = await by(p2)("workspace.task.approval.decide", { id: x.id, decision: "approve" });
    expect(done.status).toBe("done");
    expect(await pending(x.id)).toEqual([]);
    expect((await steps(x.id)).map((s) => `${s.kind}:${s.approver_id}`)).toEqual([`submit:${org.leaderA.id}`, `approve_forward:${p1}`, `approve_forward:${p2}`, `approve:${p2}`]);
  });

  it("skips the receiver and inactive people at submit, and people gone inactive at the advance", async () => {
    const [p1, p2, p3] = [await person("Nghi Som"), await person("Con Lam"), await person("Nghi Muon")];
    const l = await listWith([org.userA2.id, p1, p2, p3]);
    await lock(p1);
    const x = await submitted(l.id);
    expect(await pending(x.id)).toEqual([p2, p3]);
    await lock(p2);
    expect((await info(x.id)).next_approvers.map((n) => n.id)).toEqual([p3]);
    expect((await decide("leaderA", x.id, { decision: "approve" })).current_approver_id).toBe(p3);
    expect((await by(p3)("workspace.task.approval.decide", { id: x.id, decision: "approve" })).status).toBe("done");
  });

  it("a change of the list during review does not touch the snapshot; it applies to the next report", async () => {
    const [p1, p2] = [await person("Snap Mot"), await person("Snap Hai")];
    const l = await listWith([p1]);
    const x = await submitted(l.id);
    await call("userA1")("workspace.list.update", { id: l.id, version: l.version, next_approver_ids: [p2] });
    expect((await decide("leaderA", x.id, { decision: "approve" })).current_approver_id).toBe(p1);
    expect((await by(p1)("workspace.task.approval.decide", { id: x.id, decision: "approve" })).status).toBe("done");
    const y = await submitted(l.id);
    expect(await pending(y.id)).toEqual([p2]);
  });

  it("Trả lại clears what is left; the next report starts again from #1 with a fresh snapshot", async () => {
    const [p1, p2] = [await person("Tra Mot"), await person("Tra Hai")];
    const l = await listWith([p1, p2]);
    const x = await submitted(l.id);
    await decide("leaderA", x.id, { decision: "approve" });
    const back = await by(p1)("workspace.task.approval.decide", { id: x.id, decision: "return", note: "Thiếu số liệu" });
    expect(back).toMatchObject({ status: "doing", current_approver_id: null });
    expect(await pending(x.id)).toEqual([]);
    await call("userA2")("workspace.task.complete", { id: x.id });
    expect(await info(x.id)).toMatchObject({ current_approver_id: org.leaderA.id, next_approvers: [{ id: p1 }, { id: p2 }] });
  });

  it("a manual forward keeps the chain: the forwarded person's Duyệt goes on to the next configured approver; a configured person reached early is not asked twice", async () => {
    const [p1, p2] = [await person("Tay Mot"), await person("Tay Hai")];
    const l = await listWith([p1, p2]);
    const x = await submitted(l.id);
    await decide("leaderA", x.id, { decision: "forward", forward_to: org.mgrA.id });
    expect(await pending(x.id)).toEqual([p1, p2]);
    expect((await decide("mgrA", x.id, { decision: "approve" })).current_approver_id).toBe(p1);
    // p1 hands it by hand to p2 (approve and forward); p2's Duyệt finds nobody left (p2 is the holder) and ends the chain.
    await by(p1)("workspace.task.approval.decide", { id: x.id, decision: "approve_forward", forward_to: p2 });
    expect(await pending(x.id)).toEqual([p2]);
    expect((await by(p2)("workspace.task.approval.decide", { id: x.id, decision: "approve" })).status).toBe("done");
  });

  it("cancel and reopen leave no pending approvers", async () => {
    const [p1] = [await person("Huy Mot")];
    const l = await listWith([p1]);
    const x = await submitted(l.id);
    expect(await pending(x.id)).toEqual([p1]);
    await call("userA1")("workspace.task.cancel", { id: x.id, reason: "Không cần nữa" });
    expect(await pending(x.id)).toEqual([]);
    await call("userA1")("workspace.task.reopen", { id: x.id });
    expect(await pending(x.id)).toEqual([]);
    await call("userA2")("workspace.task.complete", { id: x.id });
    expect(await pending(x.id)).toEqual([p1]);
  });

  it("at the 10-turn cap Duyệt ends the chain as usual and drops the rest", async () => {
    const [p1] = [await person("Tran Mot")];
    const l = await listWith([p1]);
    const x = await submitted(l.id);
    let holder: Who = "leaderA";
    for (let n = 0; n < 9; n++) {
      const next: Who = holder === "leaderA" ? "mgrA" : "leaderA";
      await decide(holder, x.id, { decision: "forward", forward_to: org[next].id });
      holder = next;
    }
    expect(await pending(x.id)).toEqual([p1]);
    expect((await decide(holder, x.id, { decision: "approve" })).status).toBe("done");
    expect(await pending(x.id)).toEqual([]);
  });

  it("list rules: at most 4 next, no duplicate, not the default, needs a default, people of the tree; clearing the default clears the chain", async () => {
    const [p1, p2] = [await person("Luat Mot"), await person("Luat Hai")];
    const name = () => `Luật chuỗi ${Math.random().toString(36).slice(2, 8)}`;
    const five = [p1, p2, org.mgrA.id, org.userA1.id, org.userA2.id];
    expect((await fails(call("userA1")("workspace.list.create", { name: name(), default_approver_id: org.leaderA.id, next_approver_ids: five }))).code).toBe("validation_error");
    expect((await fails(call("userA1")("workspace.list.create", { name: name(), default_approver_id: org.leaderA.id, next_approver_ids: [p1, p1] }))).details.reason).toBe("next_approver_duplicate");
    expect((await fails(call("userA1")("workspace.list.create", { name: name(), default_approver_id: org.leaderA.id, next_approver_ids: [org.leaderA.id] }))).details.reason).toBe("next_approver_is_default");
    expect((await fails(call("userA1")("workspace.list.create", { name: name(), next_approver_ids: [p1] }))).details.reason).toBe("next_approvers_need_default");
    expect((await fails(call("userA1")("workspace.list.create", { name: name(), default_approver_id: org.leaderA.id, next_approver_ids: [org.userB1.id] }))).details.reason).toBe("person_not_allowed");
    const l = await call("userA1")("workspace.list.create", { name: name(), default_approver_id: org.leaderA.id, next_approver_ids: five.slice(0, 4) });
    expect(l.next_approver_ids).toEqual(five.slice(0, 4));
    // A next approver who becomes the default approver leaves the next ones.
    const moved = await call("userA1")("workspace.list.update", { id: l.id, version: l.version, default_approver_id: p1 });
    expect(moved).toMatchObject({ default_approver_id: p1, next_approver_ids: [p2, org.mgrA.id, org.userA1.id] });
    expect((await fails(call("userA1")("workspace.list.update", { id: l.id, version: moved.version, default_approver_id: null, next_approver_ids: [p2] }))).details.reason).toBe("next_approvers_need_default");
    const cleared = await call("userA1")("workspace.list.update", { id: l.id, version: moved.version, default_approver_id: null });
    expect(cleared).toMatchObject({ default_approver_id: null, next_approver_ids: [] });
    expect((await call("userA1")("workspace.list.get", { id: l.id })).next_approver_ids).toEqual([]);
  });

  it("people already in the chain are not tested again: a list manager still reorders or removes when one of them has left; a newly added person is tested", async () => {
    const [p1, p2, p3] = [await person("Giu Mot"), await person("Giu Hai"), await person("Giu Ba")];
    const l = await listWith([p1, p2]);
    await lock(p1);
    const swapped = await call("userA1")("workspace.list.update", { id: l.id, version: l.version, next_approver_ids: [p2, p1] });
    expect(swapped.next_approver_ids).toEqual([p2, p1]);
    await lock(p3);
    expect((await fails(call("userA1")("workspace.list.update", { id: l.id, version: swapped.version, next_approver_ids: [p2, p1, p3] }))).details.reason).toBe("person_not_allowed");
    expect((await call("userA1")("workspace.list.update", { id: l.id, version: swapped.version, next_approver_ids: [p2] })).next_approver_ids).toEqual([p2]);
  });

  it("next_approvers is empty for a closed task and for a task that needs no approval", async () => {
    const [p1] = [await person("Dong Mot")];
    const l = await listWith([p1]);
    const x: Task = await call("userA1")("workspace.task.create", { name: "Chưa báo xong", assignee_id: org.userA2.id, list_id: l.id });
    expect((await info(x.id)).next_approvers.map((n) => n.id)).toEqual([p1]);
    const fresh = await call("userA1")("workspace.task.get", { id: x.id });
    await call("userA1")("workspace.task.approval.set", { id: x.id, approval: "none", version: fresh.version });
    expect((await info(x.id)).next_approvers).toEqual([]);
    await call("userA2")("workspace.task.complete", { id: x.id });
    expect((await info(x.id)).next_approvers).toEqual([]);
  });

  it("a section's own default approver replaces #1 only; the next approvers still come from the list", async () => {
    const [p1] = [await person("Nhom Mot")];
    const l = await listWith([p1]);
    const s = await call("userA1")("workspace.section.create", { id: l.id, name: "Kỹ thuật", default_approver_id: org.mgrA.id });
    const x: Task = await call("userA1")("workspace.task.create", { name: "Việc nhóm", assignee_id: org.userA2.id, list_id: l.id, section_id: s.id });
    await call("userA2")("workspace.task.complete", { id: x.id });
    expect(await info(x.id)).toMatchObject({ current_approver_id: org.mgrA.id, next_approvers: [{ id: p1 }] });
  });
});

describe("the receiver cannot drop the approval by moving the task (design module10 3.5)", () => {
  const nm = () => `Né duyệt ${Math.random().toString(36).slice(2, 8)}`;
  /** A list that needs approval with a section that does not; the receiver is a member (or a list manager). */
  const setup = async (role: "member" | "manager") => {
    const list = await call("userA1")("workspace.list.create", { name: nm() });
    await call("userA1")("workspace.list.member.set", { id: list.id, user_id: org.userA2.id, role });
    const sec = await call("userA1")("workspace.section.create", { id: list.id, name: "Việc nhanh", approval: "none" });
    return { list, sec };
  };
  const need = async (id: string): Promise<string> => (await call("userA1")("workspace.task.get", { id })).approval_info.effective;

  it("moving to a section or a list that needs none: the task keeps needing approval (pinned on the task, in the history)", async () => {
    for (const role of ["member", "manager"] as const) {
      const { list, sec } = await setup(role);
      // From the Inbox straight into the free section.
      const a: Task = await call("userA1")("workspace.task.create", { name: "Vào nhóm tự do", assignee_id: org.userA2.id });
      expect(await need(a.id)).toBe("required");
      await call("userA2")("workspace.task.update", { id: a.id, version: a.version, list_id: list.id, section_id: sec.id });
      expect(await need(a.id)).toBe("required");
      expect((await call("userA1")("workspace.task.get", { id: a.id })).approval_info.own).toBe("required");
      // Inside a list, then into the free section.
      const b: Task = await call("userA1")("workspace.task.create", { name: "Đổi nhóm", assignee_id: org.userA2.id, list_id: list.id });
      await call("userA2")("workspace.task.update", { id: b.id, version: b.version, section_id: sec.id });
      expect(await need(b.id)).toBe("required");
      await call("userA2")("workspace.task.complete", { id: b.id });
      expect((await call("userA1")("workspace.task.get", { id: b.id })).status).toBe("review");
      const hist = await call("userA1")("workspace.task.history", { id: b.id }).catch(() => null);
      if (hist) expect(JSON.stringify(hist)).toContain("approval");
    }
  });

  it("a sub-task follows its parent, and a bulk move by the receiver is held the same way", async () => {
    const { list, sec } = await setup("member");
    const p: Task = await call("userA1")("workspace.task.create", { name: "Cha", assignee_id: org.userA2.id });
    const k: Task = await call("userA2")("workspace.task.create", { name: "Con", parent_id: p.id, assignee_id: org.userA1.id });
    await call("userA2")("workspace.task.update", { id: p.id, version: p.version, list_id: list.id, section_id: sec.id });
    expect(await need(p.id)).toBe("required");
    expect(await need(k.id)).toBe("required");
    const c: Task = await call("userA1")("workspace.task.create", { name: "Hàng loạt", assignee_id: org.userA2.id });
    await call("userA2")("workspace.task.bulk_update", { ids: [c.id], changes: { list_id: list.id, section_id: sec.id } });
    expect(await need(c.id)).toBe("required");
  });

  it("the giver moving the task to the free section still frees it; the receiver of a task of their own is free", async () => {
    const { list, sec } = await setup("member");
    const a: Task = await call("userA1")("workspace.task.create", { name: "Giao tự do", assignee_id: org.userA2.id });
    await call("userA1")("workspace.task.update", { id: a.id, version: a.version, list_id: list.id, section_id: sec.id });
    expect(await need(a.id)).toBe("none");
    const own: Task = await call("userA2")("workspace.task.create", { name: "Của tôi", assignee_id: org.userA2.id });
    await call("userA2")("workspace.task.update", { id: own.id, version: own.version, list_id: list.id, section_id: sec.id });
    expect(await need(own.id)).toBe("none");
  });

  it("the receiver cannot set the approval or change the approver, even as list manager; the giver can", async () => {
    const { list } = await setup("manager");
    const x: Task = await call("userA1")("workspace.task.create", { name: "Giữ duyệt", assignee_id: org.userA2.id, list_id: list.id });
    expect((await fails(call("userA2")("workspace.task.approval.set", { id: x.id, approval: "none" }))).code).toBe("forbidden");
    expect((await call("userA2")("workspace.task.get", { id: x.id })).can.set_approval).toBe(false);
    await call("userA2")("workspace.task.complete", { id: x.id });
    expect((await fails(call("userA2")("workspace.task.approval.reassign", { id: x.id, approver_id: org.mgrA.id }))).code).toBe("forbidden");
    expect((await call("userA1")("workspace.task.approval.reassign", { id: x.id, approver_id: org.mgrA.id })).current_approver_id).toBe(org.mgrA.id);
  });
});

describe("a receiver who manages the list or leads the team has only the rights of the receiver (Dương 18/12/2026)", () => {
  const nm = () => `Chỉ nhận ${Math.random().toString(36).slice(2, 8)}`;
  const future = new Date(Date.now() + 9 * 86400_000).toISOString().slice(0, 10);
  const later = new Date(Date.now() + 12 * 86400_000).toISOString().slice(0, 10);

  it("list manager who is the receiver of a task someone else gave: no edit of the due date, the description or the approval; the giver and a task nobody holds stay as before", async () => {
    const list = await call("userA1")("workspace.list.create", { name: nm() });
    await call("userA1")("workspace.list.member.set", { id: list.id, user_id: org.userA2.id, role: "manager" });
    const x: Task = await call("userA1")("workspace.task.create", { name: "Giao quản lý list", assignee_id: org.userA2.id, list_id: list.id, due_date: future, priority: "high" });
    const g = await call("userA2")("workspace.task.get", { id: x.id });
    expect(g.can).toMatchObject({ edit_all: false, set_approval: false, cancel: false, edit_assignee_fields: true });
    expect((await fails(call("userA2")("workspace.task.update", { id: x.id, version: x.version, due_date: later }))).details.reason).toBe("field_forbidden");
    expect((await fails(call("userA2")("workspace.task.update", { id: x.id, version: x.version, list_id: null }))).details.reason).toBe("field_forbidden");
    expect((await fails(call("userA2")("workspace.task.approval.set", { id: x.id, approval: "none" }))).code).toBe("forbidden");
    // Still sorts the task between the groups of the list; the approval is pinned when the group needs none.
    const sec = await call("userA1")("workspace.section.create", { id: list.id, name: "Nhóm A", approval: "none" });
    const moved = await call("userA2")("workspace.task.update", { id: x.id, version: x.version, section_id: sec.id });
    expect(moved.section_id).toBe(sec.id);
    expect((await call("userA1")("workspace.task.get", { id: x.id })).approval_info.effective).toBe("required");
    // Due-date request: the receiver cannot decide their own; the giver can.
    await call("userA2")("workspace.task.due_request.create", { id: x.id, due_date: later, reason: "Cần thêm thời gian" });
    expect((await fails(call("userA2")("workspace.task.due_request.decide", { id: x.id, decision: "accept" }))).code).toBe("forbidden");
    expect((await call("userA1")("workspace.task.due_request.decide", { id: x.id, decision: "accept" })).task.due_date).toBe(later);
    // A task nobody holds: the list manager edits as before. A task the list manager gave: as before.
    const free: Task = await call("userA1")("workspace.task.create", { name: "Chưa ai nhận", list_id: list.id, due_date: future });
    expect((await call("userA2")("workspace.task.update", { id: free.id, version: free.version, due_date: later })).due_date).toBe(later);
    const given: Task = await call("userA2")("workspace.task.create", { name: "Tôi giao", assignee_id: org.userA1.id, list_id: list.id, due_date: future });
    expect((await call("userA2")("workspace.task.update", { id: given.id, version: given.version, due_date: later })).due_date).toBe(later);
  });

  it("a Leader who is the receiver cannot edit the task; the Manager of the tree keeps editing but not the approval; a task of their own list is theirs to edit", async () => {
    const x: Task = await call("userA1")("workspace.task.create", { name: "Giao Leader", assignee_id: org.leaderA.id, due_date: future });
    expect((await call("leaderA")("workspace.task.get", { id: x.id })).can.edit_all).toBe(false);
    expect((await fails(call("leaderA")("workspace.task.update", { id: x.id, version: x.version, due_date: later }))).details.reason).toBe("field_forbidden");
    const y: Task = await call("userA1")("workspace.task.create", { name: "Giao Manager", assignee_id: org.mgrA.id, due_date: future });
    expect((await call("mgrA")("workspace.task.update", { id: y.id, version: y.version, due_date: later })).due_date).toBe(later);
    expect((await fails(call("mgrA")("workspace.task.approval.set", { id: y.id, approval: "none" }))).code).toBe("forbidden");
    // The receiver files the task into a list they made themselves, then tries to edit it: still no.
    const own = await call("leaderA")("workspace.list.create", { name: nm() });
    await call("leaderA")("workspace.task.update", { id: x.id, version: x.version, list_id: own.id });
    const after = await call("leaderA")("workspace.task.get", { id: x.id });
    expect(after.can).toMatchObject({ edit_all: false, set_approval: false });
    expect((await fails(call("leaderA")("workspace.task.update", { id: x.id, version: after.version, due_date: later }))).details.reason).toBe("field_forbidden");
    expect((await fails(call("leaderA")("workspace.task.approval.set", { id: x.id, approval: "none" }))).code).toBe("forbidden");
    // Self-assigned stays whole.
    const mine: Task = await call("leaderA")("workspace.task.create", { name: "Tự giao", assignee_id: org.leaderA.id, list_id: own.id, due_date: future });
    expect((await call("leaderA")("workspace.task.update", { id: mine.id, version: mine.version, due_date: later })).due_date).toBe(later);
  });
});
