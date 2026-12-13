import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { enqueueOutbox } from "@soe/db";
import { as, drainOutbox, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { BUILTIN_DEFAULT_SET, ensureTreeTemplates, runDueRules } from "../src/modules/deal";
import { NOTIFICATION_TYPES, notify } from "../src/modules/notification";
import { workerEmit } from "../src/modules/datahub/template-sync";
import { processPendingColumns } from "../src/modules/datahub";
import { newId } from "@soe/db";

/**
 * V1-S1: notifications "Cần xử lý" (open / done / snooze), settled by the work itself through the outbox (no code in the commands), the counts and the
 * tabs of `notification.list`. Invented data only. Tree A: MgrA > LeaderA > UserA1, MgrA > UserA2.
 */
let t: TestApp;
let org: Org;
let admin: ReturnType<typeof as>;
let mgrA: ReturnType<typeof as>;
let a1: ReturnType<typeof as>;
let a2: ReturnType<typeof as>;
const tables: Record<string, string> = {};
const db = () => t.c.db.db;

interface N { id: string; type: string; title: string; action_state: string | null; done_at: string | null; snooze_until: string | null; read_at: string | null; object_type: string | null; object_id: string | null }
const list = async (call: ReturnType<typeof as>, tab?: string, type?: string): Promise<N[]> => {
  const r = (await call("notification.list", { limit: 200, ...(tab ? { tab } : {}) })) as { items: N[] };
  return type ? r.items.filter((n) => n.type === type) : r.items;
};
const emit = async (event: string, payload: Record<string, unknown>) => {
  await enqueueOutbox(db(), { event, aggregateType: "test", aggregateId: null, payload, actor: null });
  await drainOutbox(t);
};
const send = (userId: string, type: string, o: { action?: boolean; object?: { type: string; id: string } } = {}) =>
  notify.send(db(), { type, recipients: [userId], object: o.object ?? null, action: o.action, render: () => ({ title: "Thử cần xử lý", body: "x" }) });

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.leaderA, org.mgrA, org.admin]) await unlimit(t, p.id);
  admin = as(t, org.admin.id);
  mgrA = as(t, org.mgrA.id);
  a1 = as(t, org.userA1.id);
  a2 = as(t, org.userA2.id);
  await ensureTreeTemplates(db(), workerEmit(db()), org.mgrA.id);
  await drainOutbox(t);
  const l = (await mgrA("datahub.template.list")) as { id: string; name: string; master_table_id: string }[];
  for (const d of BUILTIN_DEFAULT_SET) tables[d.name] = l.find((x) => x.name === d.name)!.master_table_id;
}, 120_000);
afterAll(async () => {
  await t.close();
});

describe("the three commands and the tabs", () => {
  it("a type declared with action is created open; a type that is only to know has no state", async () => {
    const before = (await a1("notification.unread_count")).unread;
    await send(org.userA1.id, NOTIFICATION_TYPES.formTaskFailed); // declared `action: {}`
    await send(org.userA1.id, NOTIFICATION_TYPES.importDone); // only to know
    const all = await list(a1);
    expect(all.find((n) => n.type === NOTIFICATION_TYPES.formTaskFailed)?.action_state).toBe("open");
    expect(all.find((n) => n.type === NOTIFICATION_TYPES.importDone)?.action_state).toBeNull();
    expect((await list(a1, "action")).map((n) => n.type)).toEqual([NOTIFICATION_TYPES.formTaskFailed]);
    expect(await list(a1, "done")).toHaveLength(0);
    const c = await a1("notification.unread_count");
    expect(c.action).toBe(1);
    expect(c.unread).toBe(before + 2);
  });

  it("Xong moves it to the done tab and marks it read; reopen brings it back; only the owner can touch it", async () => {
    const [n] = await list(a1, "action");
    expect((await a2("notification.action.done", { ids: [n!.id] })).done).toBe(0);
    expect((await list(a1, "action")).length).toBe(1);
    expect((await a1("notification.action.done", { ids: [n!.id] })).done).toBe(1);
    expect(await list(a1, "action")).toHaveLength(0);
    const done = await list(a1, "done");
    expect(done).toHaveLength(1);
    expect(done[0]!.done_at).toBeTruthy();
    expect(done[0]!.read_at).toBeTruthy();
    expect((await a1("notification.unread_count")).action).toBe(0);
    expect((await a1("notification.action.done", { ids: [n!.id] })).done).toBe(0); // already done
    expect((await a1("notification.action.reopen", { ids: [n!.id] })).reopened).toBe(1);
    expect(await list(a1, "done")).toHaveLength(0);
    expect(await list(a1, "action")).toHaveLength(1);
  });

  it("Nhắc lại sau hides it until the time, then it shows again by itself; a past or a too far time is refused", async () => {
    const [n] = await list(a1, "action");
    const hour = new Date(Date.now() + 3600_000).toISOString();
    expect((await a1("notification.action.snooze", { ids: [n!.id], until: hour })).snoozed).toBe(1);
    expect(await list(a1, "action")).toHaveLength(0);
    expect((await a1("notification.unread_count")).action).toBe(0);
    expect((await list(a1)).find((x) => x.id === n!.id)?.snooze_until).toBeTruthy(); // still in "all"
    await db().execute(sql`/*scope:system*/ UPDATE notifications SET snooze_until = now() - interval '1 minute' WHERE id = ${n!.id}::uuid`);
    expect(await list(a1, "action")).toHaveLength(1);
    expect((await a1("notification.unread_count")).action).toBe(1);
    expect((await fails(a1("notification.action.snooze", { ids: [n!.id], until: new Date(Date.now() - 1000).toISOString() }))).details.reason).toBe("snooze_in_past");
    expect((await fails(a1("notification.action.snooze", { ids: [n!.id], until: new Date(Date.now() + 200 * 86_400_000).toISOString() }))).details.reason).toBe("snooze_too_far");
    // a snooze can be cancelled with reopen
    await a1("notification.action.snooze", { ids: [n!.id], until: hour });
    expect((await a1("notification.action.reopen", { ids: [n!.id] })).reopened).toBe(1);
    expect(await list(a1, "action")).toHaveLength(1);
    // a notification that is only to know cannot be snoozed or done
    const [know] = (await list(a1)).filter((x) => x.action_state === null);
    expect((await a1("notification.action.snooze", { ids: [know!.id], until: hour })).snoozed).toBe(0);
    expect((await a1("notification.action.done", { ids: [know!.id] })).done).toBe(0);
  });
});

describe("settled by the work itself (no code in the commands)", () => {
  it("AI connection request: Admin's open notification is done when the connection is decided", async () => {
    const token = newId();
    await emit("auth.token.requested", { token_id: token, name: "Kết nối thử" });
    const mineOpen = (await list(admin, "action", NOTIFICATION_TYPES.aiRequested)).filter((n) => n.object_id === token);
    expect(mineOpen).toHaveLength(1);
    expect(mineOpen[0]!.object_type).toBe("api_token");
    await emit("auth.token.decided", { token_id: token, user_id: org.userA1.id, status: "active" });
    expect((await list(admin, "action", NOTIFICATION_TYPES.aiRequested)).filter((n) => n.object_id === token)).toHaveLength(0);
    expect((await list(admin, "done", NOTIFICATION_TYPES.aiRequested)).filter((n) => n.object_id === token)).toHaveLength(1);
    // another connection stays open
    const other = newId();
    await emit("auth.token.requested", { token_id: other, name: "Kết nối khác" });
    await emit("auth.token.decided", { token_id: token, user_id: org.userA1.id, status: "revoked" });
    expect((await list(admin, "action", NOTIFICATION_TYPES.aiRequested)).filter((n) => n.object_id === other)).toHaveLength(1);
  });

  it("Workhub: a task waiting for review is done when it leaves review; due request is done when decided; a handover settles the old approver", async () => {
    const task = newId();
    const base = { task_id: task, name: "Việc thử", is_private: false, assignee_id: org.userA2.id, assigner_id: org.mgrA.id };
    await emit("ws.task.status_changed", { ...base, from: "doing", to: "review", reason: null, current_approver_id: org.userA1.id });
    expect(await list(a1, "action", NOTIFICATION_TYPES.workspaceReview)).toHaveLength(1);
    await emit("ws.task.status_changed", { ...base, from: "review", to: "done", reason: null, current_approver_id: org.userA1.id });
    expect(await list(a1, "action", NOTIFICATION_TYPES.workspaceReview)).toHaveLength(0);
    expect(await list(a1, "done", NOTIFICATION_TYPES.workspaceReview)).toHaveLength(1);

    const task2 = newId();
    const req = { request_id: newId(), task_id: task2, name: "Việc xin dời", requested_by: org.userA2.id, assigner_id: org.userA1.id, assignee_id: org.userA2.id, old_due_date: "2026-12-01", new_due_date: "2026-12-05", reason: "bận", decision_note: null, due_change_count: 1, is_private: false, actor_id: org.userA2.id };
    await emit("ws.task.due_request", { ...req, state: "requested" });
    expect((await list(a1, "action", NOTIFICATION_TYPES.workspaceDueRequested)).filter((n) => n.object_id === task2)).toHaveLength(1);
    await emit("ws.task.due_request", { ...req, state: "accepted" });
    expect((await list(a1, "action", NOTIFICATION_TYPES.workspaceDueRequested)).filter((n) => n.object_id === task2)).toHaveLength(0);

    // handover of the approval: the old approver is settled, the new one has an open notification
    const task3 = newId();
    const b3 = { ...base, task_id: task3 };
    await emit("ws.task.status_changed", { ...b3, from: "doing", to: "review", reason: null, current_approver_id: org.userA1.id });
    await emit("ws.task.updated", { ...b3, status: "review", current_approver_id: org.mgrA.id, changed: ["current_approver_id"], changes: [{ field: "current_approver_id", old: org.userA1.id, new: org.mgrA.id }] });
    expect((await list(a1, "action", NOTIFICATION_TYPES.workspaceReview)).filter((n) => n.object_id === task3)).toHaveLength(0);
    expect((await list(mgrA, "action", NOTIFICATION_TYPES.workspaceReview)).filter((n) => n.object_id === task3)).toHaveLength(1);
  });

  it("a post waiting for review and an exam waiting for grading are done by post.review.decided and form.response.graded", async () => {
    const post = newId();
    await send(org.mgrA.id, NOTIFICATION_TYPES.postPending, { object: { type: "post", id: post } });
    await send(org.mgrA.id, NOTIFICATION_TYPES.postPending, { object: { type: "post", id: newId() } });
    expect(await list(mgrA, "action", NOTIFICATION_TYPES.postPending)).toHaveLength(2);
    await emit("post.review.decided", { post_id: post, kind: "article", version: 1, decision: "approve" });
    const left = await list(mgrA, "action", NOTIFICATION_TYPES.postPending);
    expect(left).toHaveLength(1);
    expect(left[0]!.object_id).not.toBe(post);

    const resp = newId();
    await send(org.userA1.id, NOTIFICATION_TYPES.formGradePending, { object: { type: "form_response", id: resp } });
    expect(await list(a1, "action", NOTIFICATION_TYPES.formGradePending)).toHaveLength(1);
    await emit("form.response.graded", { form_id: newId(), response_id: resp });
    expect(await list(a1, "action", NOTIFICATION_TYPES.formGradePending)).toHaveLength(0);
  });

  it("only the notifications made before the event are settled (a retry never closes the one a handover made)", async () => {
    const task = newId();
    const base = { task_id: task, name: "Việc quay lại", is_private: false, assignee_id: org.userA2.id, assigner_id: org.mgrA.id };
    await emit("ws.task.status_changed", { ...base, from: "doing", to: "review", reason: null, current_approver_id: org.userA1.id });
    // an event "from review" that is older than the notification does not touch it
    await db().execute(sql`INSERT INTO outbox (id, event, aggregate_type, payload, created_at) SELECT gen_random_uuid(), 'ws.task.status_changed', 'test', ${JSON.stringify({ ...base, from: "review", to: "doing", reason: null, current_approver_id: null })}::jsonb, now() - interval '1 hour'`);
    await drainOutbox(t);
    expect((await list(a1, "action", NOTIFICATION_TYPES.workspaceReview)).filter((n) => n.object_id === task)).toHaveLength(1);
  });
});

describe("deal payment due: Cần xử lý, settled by the confirmed money", () => {
  it("an instalment row is something to do and is done when payment.confirm confirms it; an expected-close deal is only to know", async () => {
    const person = (id: string, vai_tro: string) => ({ id, attrs: { vai_tro, ty_le_com: 0.1 } });
    const mk = async (name: string, exp?: string) =>
      (await mgrA("datahub.row.create", { table_id: tables["Deals"]!, data: { "Tên công ty": name, "Loại deal": "POD bán mới", "Start date": "2026-06-10", ...(exp ? { "Ngày dự kiến chốt": exp } : {}), "Người tham gia": [person(org.userA1.id, "Leading")] } })).id as string;
    const payDeal = await mk("Công ty Thanh toán A");
    await mk("Công ty Chốt B", "2026-10-13");
    const s = await mgrA("payment.schedule", { deal_id: payDeal, payments: [{ amount: 1_000_000, due: "2026-10-10" }] });
    await drainOutbox(t);
    await processPendingColumns(db());
    await drainOutbox(t);
    await runDueRules(db(), new Date("2026-10-10T02:00:00Z"));
    const due = await list(a1, undefined, NOTIFICATION_TYPES.dealDue);
    const pay = due.find((n) => n.object_type === "deal_payment");
    expect(pay?.action_state).toBe("open");
    expect(pay?.object_id).toBe(s.payments[0].id);
    expect(due.filter((n) => n.object_type !== "deal_payment").every((n) => n.action_state === null)).toBe(true);
    expect((await list(a1, "action", NOTIFICATION_TYPES.dealDue)).map((n) => n.id)).toEqual([pay!.id]);
    await mgrA("payment.confirm", { received_on: "2026-10-11", receipt: { amount: 1_000_000 }, allocations: [{ payment_id: s.payments[0].id, amount: 1_000_000 }] });
    await drainOutbox(t);
    expect(await list(a1, "action", NOTIFICATION_TYPES.dealDue)).toHaveLength(0);
    expect((await list(a1, "done", NOTIFICATION_TYPES.dealDue)).map((n) => n.id)).toEqual([pay!.id]);
  });
});

describe("action_summary (cards of Tổng quan)", () => {
  it("counts only the caller's own open notifications by group, with the same condition as the Cần xử lý tab", async () => {
    type Sum = { total: number; groups: { category: string; count: number }[] };
    const cnt = (s: Sum, c: string) => s.groups.find((g) => g.category === c)?.count ?? 0;
    const b1 = (await a2("notification.action_summary")) as Sum;
    const bOther = (await mgrA("notification.action_summary")) as Sum;
    await send(org.userA2.id, NOTIFICATION_TYPES.formTaskFailed); // category form, open
    const s1 = (await a2("notification.action_summary")) as Sum;
    expect(s1.total).toBe(b1.total + 1);
    expect(cnt(s1, "form")).toBe(cnt(b1, "form") + 1);
    expect(s1.total).toBe((await a2("notification.unread_count")).action); // one number everywhere
    expect(((await mgrA("notification.action_summary")) as Sum).total).toBe(bOther.total); // nobody sees another person's count
    const [n] = (await list(a2, "action")).filter((x) => x.type === NOTIFICATION_TYPES.formTaskFailed);
    await a2("notification.action.done", { ids: [n!.id] });
    expect(((await a2("notification.action_summary")) as Sum).total).toBe(b1.total);
  });
});
