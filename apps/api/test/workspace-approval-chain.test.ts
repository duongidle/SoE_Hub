import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { idToPath } from "@soe/shared";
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
