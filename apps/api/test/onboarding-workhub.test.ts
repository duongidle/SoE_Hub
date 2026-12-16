/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { businessDate } from "@soe/shared";
import { actorOf, as, drainOutbox, fails, unlimit } from "./dh-helpers";
import { activeToken, seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { NOTIFICATION_TYPES } from "../src/modules/notification";
import { runOnboardingDue } from "../src/modules/onboarding/reminders";
import { ensureList, runOnboardingMaterialize } from "../src/modules/onboarding/workhub";
import { loadPlan } from "../src/modules/onboarding/shared";
import { runTimedReminders } from "../src/modules/workspace/due";
import { invalidateMetricCache } from "../src/modules/metrics";
import { WORKHUB_TABLE_ID } from "../src/modules/workspace/metric-source";

/**
 * Stage 10E: Onboarding as a view of Workhub (design module10 5.2). Invented data only. Tree A: MgrA > LeaderA > UserA1; UserA2 under MgrA.
 */
let t: TestApp;
let org: Org;
let leader: ReturnType<typeof as>;
let staff: ReturnType<typeof as>;
let mgr: ReturnType<typeof as>;
const db = () => t.c.db.db;

const mondayThisWeek = (): string => {
  const d = businessDate(new Date());
  const m = new Date(`${d}T00:00:00Z`);
  m.setUTCDate(m.getUTCDate() - ((m.getUTCDay() + 6) % 7));
  return m.toISOString().slice(0, 10);
};
const plusDays = (d: string, n: number): string => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 86400_000).toISOString().slice(0, 10);
const occurrences = (plan: any) => plan.stages.flatMap((s: any) => s.weeks.flatMap((w: any) => w.items.flatMap((i: any) => i.occurrences.map((o: any) => ({ item: i.name, ...o })))));
const taskRows = async (planId: string) => (await db().execute(sql`/*scope:system*/ SELECT t.* FROM ws_tasks t JOIN onb_occurrences o ON o.task_id = t.id WHERE o.plan_id = ${planId}::uuid AND t.deleted_at IS NULL ORDER BY t.due_date, t.name`)).rows as any[];
const mineN = async (who: typeof staff, type: string) => ((await who("notification.list", { limit: 200 })) as { items: { type: string; body: string }[] }).items.filter((n) => n.type === type);

/** Four weeks: week 1 is this week (inside the 7-day window), week 4 is three weeks later (outside it). */
const structure = (extra: Record<string, unknown>[] = []) => ({
  stages: [{ name: "Tháng 1", weeks: [
    { name: "W1 - Làm quen", items: [{ name: "Session 1", weekday: 2, kind: "session", due_time: "10:00", description: "Gặp leader" }, { name: "Báo cáo cuối ngày", repeat: "daily_workdays", until_week_no: 1, due_time: "18:00", remind_before_min: 60 }, ...extra] },
    { name: "W2", items: [] },
    { name: "W3", items: [] },
    { name: "W4 - Xa", items: [{ name: "Review xa", weekday: 1, kind: "review_1_1" }] },
  ] }],
});
async function run(userId = org.userA1.id, s: unknown = structure()) {
  await db().execute(sql`/*scope:system*/ UPDATE onb_plans SET status = 'stopped' WHERE staff_id = ${userId}::uuid AND status = 'active'`);
  const made = await leader("onboarding.plan.create", { name: `Lộ trình ${randomUUID().slice(0, 6)}`, structure: s });
  await (userId === org.userA1.id ? leader : mgr)("onboarding.plan.assign", { plan_id: made.id, staff_id: userId, start_date: mondayThisWeek(), followers: [] });
  return made.id as string;
}

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.leaderA, org.mgrA, org.userA1, org.userA2]) await unlimit(t, p.id);
  leader = as(t, org.leaderA.id, "web");
  mgr = as(t, org.mgrA.id, "web");
  staff = as(t, org.userA1.id, "web");
});
afterAll(async () => {
  await t.close();
});

describe("onboarding as a view of Workhub", () => {
  it("assigning makes the team list and one task per occurrence of the next 7 days; nothing for later ones", async () => {
    const id = await run();
    const plan = await leader("onboarding.plan.get", { plan_id: id });
    const occ = occurrences(plan);
    const tasks = await taskRows(id);
    const horizon = plusDays(businessDate(new Date()), 7);
    expect(tasks).toHaveLength(occ.filter((o: any) => o.on_date <= horizon).length);
    expect(occ.find((o: any) => o.item === "Review xa").task_id).toBeNull();
    const one = tasks.find((x) => x.name === "Session 1");
    expect(one).toMatchObject({ source_module: "onboarding", human_only: true, assignee_id: org.userA1.id, assigner_id: org.leaderA.id, approval: "none", priority: "medium", status: "todo" });
    expect(one.source_ref).toBe(occ.find((o: any) => o.item === "Session 1").id);
    expect(one.due_at).not.toBeNull();
    // the list "Onboarding – <name>": Leader manages, the person is a Member
    const [l] = (await db().execute(sql`/*scope:system*/ SELECT l.id, l.name, l.kind FROM ws_lists l JOIN onb_plans p ON p.list_id = l.id WHERE p.id = ${id}::uuid`)).rows as any[];
    expect(l.name).toMatch(/^Onboarding – /);
    expect(one.list_id).toBe(l.id);
    const members = Object.fromEntries(((await db().execute(sql`/*scope:system*/ SELECT user_id, role FROM ws_list_members WHERE list_id = ${l.id}::uuid`)).rows as any[]).map((m) => [m.user_id, m.role]));
    expect(members).toMatchObject({ [org.leaderA.id]: "manager", [org.userA1.id]: "member" });
    // the person sees them in Workhub; a plain assigned-notice is not sent for tasks a module made
    const seen = ((await staff("workspace.task.list", { limit: 100 })) as any).items.filter((x: any) => x.source_module === "onboarding");
    expect(seen.length).toBe(tasks.length);
    await drainOutbox(t);
    expect(await mineN(staff, NOTIFICATION_TYPES.workspaceAssigned)).toHaveLength(0);
  });

  it("the job is idempotent and makes the later task when its day comes inside the window", async () => {
    const id = await run();
    const before = (await taskRows(id)).length;
    expect(await runOnboardingMaterialize(db())).toBe(0);
    expect(await runOnboardingMaterialize(db())).toBe(0);
    expect((await taskRows(id)).length).toBe(before);
    // 3 weeks later the far item is inside the window of that day
    const far = await runOnboardingMaterialize(db(), new Date(Date.now() + 22 * 86400_000));
    expect(far).toBeGreaterThanOrEqual(1);
    expect((await taskRows(id)).some((x) => x.name === "Review xa")).toBe(true);
    expect(await runOnboardingMaterialize(db(), new Date(Date.now() + 22 * 86400_000))).toBe(0);
  });

  it("a tick in Workhub is the tick of the onboarding page: progress, the occurrence and the Leader's daily summary follow", async () => {
    const id = await run();
    const occ = occurrences(await leader("onboarding.plan.get", { plan_id: id }));
    const s1 = occ.find((o: any) => o.item === "Session 1");
    expect(s1.done_at).toBeNull();
    await staff("workspace.task.complete", { id: s1.task_id });
    const after = occurrences(await leader("onboarding.plan.get", { plan_id: id })).find((o: any) => o.id === s1.id);
    expect(after.done_at).not.toBeNull();
    const prog = (await leader("onboarding.progress.get", { plan_id: id })) as any;
    expect(prog.items_by_kind.session.done).toBe(1);
    await drainOutbox(t);
    expect((await mineN(leader, "onboarding.daily")).some((n) => n.body.includes("xong 1 việc"))).toBe(true);
    // the page's own tick goes through the same task, and the undo reopens it
    const daily = occ.find((o: any) => o.item === "Báo cáo cuối ngày");
    const ticked = await staff("onboarding.item.tick", { occurrence_id: daily.id });
    expect(ticked.done_at).not.toBeNull();
    expect((await db().execute(sql`/*scope:system*/ SELECT status FROM ws_tasks WHERE id = ${ticked.task_id}::uuid`)).rows[0]).toMatchObject({ status: "done" });
    expect((await staff("onboarding.item.tick", { occurrence_id: daily.id, done: false })).done_at).toBeNull();
    // a later occurrence has no task yet: the tick makes it first
    const far = occ.find((o: any) => o.item === "Review xa");
    expect((await staff("onboarding.item.tick", { occurrence_id: far.id })).task_id).not.toBeNull();
  });

  it("a checkpoint counts the person's ticked tasks through the Workhub source (design 5.5): not another person's, only ticked ones", async () => {
    await db().execute(sql`/*scope:system*/ UPDATE onb_plans SET status = 'stopped' WHERE staff_id = ${org.userA1.id}::uuid AND status = 'active'`);
    const cond = { type: "metric", source: "workhub", form_id: null, agg: "count", range: "plan", threshold: 2, filter: { field: "Tên việc", op: "contains", value: "Báo cáo" } };
    const made = await leader("onboarding.plan.create", { name: `Lộ trình ${randomUUID().slice(0, 6)}`, structure: structure(), checkpoints: [{ week_no: 1, name: "Báo cáo ≥ 2", conditions: [cond] }] });
    await leader("onboarding.plan.assign", { plan_id: made.id, staff_id: org.userA1.id, start_date: mondayThisWeek(), followers: [] });
    const dailies = occurrences(await leader("onboarding.plan.get", { plan_id: made.id })).filter((o: any) => o.item === "Báo cáo cuối ngày" && o.task_id);
    expect(dailies.length).toBeGreaterThanOrEqual(2);
    const value = async () => ((await leader("onboarding.progress.get", { plan_id: made.id })) as any).checkpoints[0].conditions[0];
    expect(await value()).toMatchObject({ value: 0, met: false });
    await staff("workspace.task.complete", { id: dailies[0].task_id });
    invalidateMetricCache({ tables: [WORKHUB_TABLE_ID] }); // in production the worker clears the cache when a task changes
    expect(await value()).toMatchObject({ value: 1, met: false });
    await staff("workspace.task.complete", { id: dailies[1].task_id });
    invalidateMetricCache({ tables: [WORKHUB_TABLE_ID] });
    expect(await value()).toMatchObject({ value: 2, met: true });
    // a form on a Workhub condition is refused
    const bad = await fails(leader("onboarding.plan.create", { name: "x", structure: structure(), checkpoints: [{ week_no: 1, name: "Sai", conditions: [{ ...cond, form_id: randomUUID() }] }] }));
    expect(bad.details.reason).toBe("workhub_condition_no_form");
  });

  /** A plan with one item that asks for a new form, for UserA1 (the form is open). */
  async function formPlan() {
    const dh = await leader("datahub.datahub.create", { name: `DH ${randomUUID().slice(0, 8)}` });
    const f = await leader("form.form.create", { name: `Phiếu ${randomUUID().slice(0, 6)}`, datahub_id: dh.id });
    await leader("form.form.save_draft", { form_id: f.id, config: { schema: "soe-form/1", title: "P", description: "", appearance: {}, blocks: [{ id: "nguoi", type: "question", input: "user", label: "Người điền", hidden: true, fill_self: true }, { id: "tl", type: "question", input: "long_text", label: "Trả lời" }] } });
    await leader("form.question.create_columns", { form_id: f.id });
    await leader("form.form.publish", { form_id: f.id });
    await leader("form.form.update", { form_id: f.id, access: "selected", audience: { user_ids: [] } });
    const id = await run(org.userA1.id, { stages: [{ name: "T", weeks: [{ name: "W1", items: [{ name: "Nộp phiếu", weekday: 1, form_id: f.id, share_table: true }] }] }] });
    return { f, id };
  }

  it("a task whose item has a form is done by handing in the form: a tick is refused with the form; the response finishes the task of today as the person", async () => {
    const dh = await leader("datahub.datahub.create", { name: `DH ${randomUUID().slice(0, 8)}` });
    const f = await leader("form.form.create", { name: `Báo cáo ${randomUUID().slice(0, 6)}`, datahub_id: dh.id });
    const qn = (id: string, input: string, label: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input, label, ...extra });
    await leader("form.form.save_draft", { form_id: f.id, config: { schema: "soe-form/1", title: "Báo cáo", description: "", appearance: {}, blocks: [qn("nguoi", "user", "Người điền", { hidden: true, fill_self: true }), qn("tl", "long_text", "Câu trả lời")] } });
    await leader("form.question.create_columns", { form_id: f.id });
    await leader("form.form.publish", { form_id: f.id });
    await leader("form.form.update", { form_id: f.id, access: "selected", audience: { user_ids: [] } });
    const withForm = { stages: [{ name: "Tháng 1", weeks: [{ name: "W1", items: [{ name: "Báo cáo cuối ngày", repeat: "daily_workdays", until_week_no: 1, due_time: "18:00", form_id: f.id, share_table: true }] }] }] };
    const id = await run(org.userA1.id, withForm);
    const occs = occurrences(await leader("onboarding.plan.get", { plan_id: id })).filter((o: any) => o.task_id);
    const today = businessDate(new Date());
    const mine = occs.find((o: any) => o.on_date === today) ?? occs[0];
    // The tick, in Workhub and on the onboarding page, says which form to open and changes nothing.
    const refused = await fails(staff("workspace.task.complete", { id: mine.task_id }));
    expect(refused).toMatchObject({ code: "conflict", details: { reason: "form_required", form_id: f.id, form_code: f.code } });
    expect((await fails(staff("onboarding.item.tick", { occurrence_id: mine.id }))).details.reason).toBe("form_required");
    expect((await db().execute(sql`/*scope:system*/ SELECT status FROM ws_tasks WHERE id = ${mine.task_id}::uuid`)).rows[0]).toMatchObject({ status: "todo" });
    // The person hands the form in: the task of today is done, by the person; the other days stay open; a replay changes nothing more.
    const attempt = randomUUID();
    const sent = await staff("form.response.submit", { code: f.code, answers: { tl: "Hôm nay làm xong A" }, attempt_id: attempt });
    expect(sent.replayed).toBe(false);
    const rows = async () => (await db().execute(sql`/*scope:system*/ SELECT t.id, t.status, t.updated_by FROM ws_tasks t JOIN onb_occurrences o ON o.task_id = t.id WHERE o.plan_id = ${id}::uuid ORDER BY o.on_date`)).rows as any[];
    const after = await rows();
    expect(after.filter((x) => x.status === "done")).toHaveLength(1);
    expect(after.find((x) => x.id === mine.task_id)).toMatchObject({ status: "done", updated_by: org.userA1.id });
    expect((await staff("form.response.submit", { code: f.code, answers: { tl: "Hôm nay làm xong A" }, attempt_id: attempt })).replayed).toBe(true);
    expect((await rows()).filter((x) => x.status === "done")).toHaveLength(1);
    // Another response finishes the next task (never the same one twice); the person can un-tick as before.
    await staff("form.response.submit", { code: f.code, answers: { tl: "Thêm một phiếu" }, attempt_id: randomUUID() });
    expect((await rows()).filter((x) => x.status === "done").length).toBe(Math.min(2, occs.length));
    expect((await staff("onboarding.item.tick", { occurrence_id: mine.id, done: false })).done_at).toBeNull();
  });

  it("a response sent through an AI connection finishes no task", async () => {
    const dh = await leader("datahub.datahub.create", { name: `DH ${randomUUID().slice(0, 8)}` });
    const f = await leader("form.form.create", { name: `Phiếu ${randomUUID().slice(0, 6)}`, datahub_id: dh.id });
    await leader("form.form.save_draft", { form_id: f.id, config: { schema: "soe-form/1", title: "P", description: "", appearance: {}, blocks: [{ id: "nguoi", type: "question", input: "user", label: "Người điền", hidden: true, fill_self: true }, { id: "tl", type: "question", input: "long_text", label: "Trả lời" }] } });
    await leader("form.question.create_columns", { form_id: f.id });
    await leader("form.form.publish", { form_id: f.id });
    await leader("form.form.update", { form_id: f.id, access: "selected", audience: { user_ids: [] } });
    const id = await run(org.userA1.id, { stages: [{ name: "T", weeks: [{ name: "W1", items: [{ name: "Nộp phiếu", weekday: 1, form_id: f.id, share_table: true }] }] }] });
    const occ = occurrences(await leader("onboarding.plan.get", { plan_id: id })).find((o: any) => o.task_id);
    const tk = await activeToken(t, org.userA1.id, [], { menus: { form: "write" as const } });
    const actor = { ...actorOf(org.userA1.id, "mcp"), connectionId: tk.id, connectionKind: "personal" as const, connectionName: "test" };
    const r = (await t.c.executor.execute("form.response.submit", { code: f.code, answers: { tl: "AI nộp" }, attempt_id: randomUUID() }, { actor, requestId: randomUUID() })).result as any;
    expect(r.replayed).toBe(false); // the response is saved; only the task is left alone
    expect((await db().execute(sql`/*scope:system*/ SELECT status FROM ws_tasks WHERE id = ${occ.task_id}::uuid`)).rows[0]).toMatchObject({ status: "todo" });
  });

  it("a form that no longer takes responses opens the gate: the receiver ticks the task directly", async () => {
    const { f, id } = await formPlan();
    const occ = occurrences(await leader("onboarding.plan.get", { plan_id: id })).find((o: any) => o.task_id);
    expect((await fails(staff("workspace.task.complete", { id: occ.task_id }))).details.reason).toBe("form_required");
    await db().execute(sql`/*scope:system*/ UPDATE forms SET status = 'closed' WHERE id = ${f.id}::uuid`);
    expect((await staff("workspace.task.complete", { id: occ.task_id })).status).toBe("done");
  });

  it("a submit never fails because of the task: when the task cannot be closed it stays open, the response is saved and the person is told why", async () => {
    const { f, id } = await formPlan();
    const occ = occurrences(await leader("onboarding.plan.get", { plan_id: id })).find((o: any) => o.task_id);
    // An open sub-task stops the tick (open_children); the submit must still succeed.
    await staff("workspace.task.create", { name: "Việc con mở", parent_id: occ.task_id, assignee_id: org.userA1.id });
    const sent = await staff("form.response.submit", { code: f.code, answers: { tl: "Nộp dù việc kẹt" }, attempt_id: randomUUID() });
    expect(sent.replayed).toBe(false);
    expect(sent.row_id).toBeTruthy();
    expect((await db().execute(sql`/*scope:system*/ SELECT status FROM ws_tasks WHERE id = ${occ.task_id}::uuid`)).rows[0]).toMatchObject({ status: "todo" });
    await drainOutbox(t);
    const n = (await db().execute(sql`/*scope:system*/ SELECT title, body FROM notifications WHERE user_id = ${org.userA1.id}::uuid AND type = 'form.task.pending'`)).rows as any[];
    expect(n).toHaveLength(1);
    expect(n[0].body).toContain("chưa Xong");
    expect(n[0].body).toContain("việc con");
  });

  it("the person an onboarding task is for reopens it themselves (Opus câu 22); an ordinary task still reopens only by its giver", async () => {
    const id = await run();
    const s1 = occurrences(await leader("onboarding.plan.get", { plan_id: id })).find((o: any) => o.item === "Session 1");
    await staff("workspace.task.complete", { id: s1.task_id });
    const reopened = (await staff("workspace.task.reopen", { id: s1.task_id })) as any;
    expect(reopened.status).toBe("doing");
    expect(((await staff("workspace.task.get", { id: s1.task_id })) as any).can.reopen).toBe(false);
    const ordinary = (await leader("workspace.task.create", { name: "Việc thường giao cho nhân sự", assignee_id: org.userA1.id, due_date: "2099-01-01", priority: "medium", approval: "none" })) as any;
    await staff("workspace.task.complete", { id: ordinary.id });
    expect(((await staff("workspace.task.get", { id: ordinary.id })) as any).can.reopen).toBe(false);
    expect((await fails(staff("workspace.task.reopen", { id: ordinary.id }))).code).toBe("forbidden");
    expect(((await leader("workspace.task.reopen", { id: ordinary.id })) as any).status).toBe("doing");
  });

  it("human_only: no AI channel changes the status of an onboarding task", async () => {
    const id = await run();
    const occ = occurrences(await leader("onboarding.plan.get", { plan_id: id }));
    const s1 = occ.find((o: any) => o.item === "Session 1");
    const conn = async (userId: string) => {
      const tk = await activeToken(t, userId, [], { menus: { workspace: "write" as const } });
      const actor = { ...actorOf(userId, "mcp"), connectionId: tk.id, connectionKind: "personal" as const, connectionName: "test" };
      return async (name: string, input: Record<string, unknown> = {}) => (await t.c.executor.execute(name, input, { actor, requestId: randomUUID() })).result as any;
    };
    const ai = await conn(org.userA1.id);
    const e = await fails(ai("workspace.task.complete", { id: s1.task_id }));
    expect(e.code).toBe("ai_not_allowed");
    expect(e.details).toMatchObject({ reason: "human_only" });
    const lead = await conn(org.leaderA.id);
    expect((await fails(lead("workspace.task.cancel", { id: s1.task_id, reason: "thử" }))).code).toBe("ai_not_allowed");
    expect((await db().execute(sql`/*scope:system*/ SELECT status FROM ws_tasks WHERE id = ${s1.task_id}::uuid`)).rows[0]).toMatchObject({ status: "todo" });
    await staff("workspace.task.complete", { id: s1.task_id }); // the person themselves can
  });

  it("one place reminds: the template's reminder replaces the default Workhub reminders for these tasks", async () => {
    const id = await run();
    const [x] = (await db().execute(sql`/*scope:system*/ SELECT t.id, t.due_at FROM ws_tasks t JOIN onb_occurrences o ON o.task_id = t.id JOIN onb_items i ON i.id = o.item_id
      WHERE o.plan_id = ${id}::uuid AND i.name = 'Báo cáo cuối ngày' ORDER BY t.due_at DESC LIMIT 1`)).rows as any[];
    const due = new Date(x.due_at);
    // 30 minutes before the deadline: Workhub's "one hour before" would fire; for an onboarding task it must not
    await runTimedReminders(db(), new Date(due.getTime() - 30 * 60_000));
    await runOnboardingDue(db(), new Date(due.getTime() - 30 * 60_000));
    await drainOutbox(t);
    const body = (n: { body: string }) => n.body.includes("Báo cáo cuối ngày");
    expect((await mineN(staff, NOTIFICATION_TYPES.workspaceDue)).filter(body)).toHaveLength(0);
    expect((await mineN(staff, "onboarding.due")).filter(body).length).toBeGreaterThanOrEqual(1);
    // once the person ticked it, the template's reminder is silent too
    await staff("workspace.task.complete", { id: x.id });
    const n = (await mineN(staff, "onboarding.due")).length;
    await runOnboardingDue(db(), new Date(due.getTime() - 20 * 60_000));
    expect((await mineN(staff, "onboarding.due")).length).toBe(n);
  });

  it("changing the plan: untouched tasks follow, a touched one stays, a removed item takes its untouched tasks away", async () => {
    const id = await run();
    const plan = await leader("onboarding.plan.get", { plan_id: id });
    const s1 = plan.stages[0].weeks[0].items.find((i: any) => i.name === "Session 1");
    const rep = plan.stages[0].weeks[0].items.find((i: any) => i.name === "Báo cáo cuối ngày");
    const touched = occurrences(plan).filter((o: any) => o.item === "Báo cáo cuối ngày")[0];
    const cur = await staff("workspace.task.get", { id: touched.task_id });
    await staff("workspace.task.update", { id: touched.task_id, version: cur.version, estimate_min: 30 }); // the person edited it
    const items = plan.stages[0].weeks[0].items.map((i: any) => ({ id: i.id, name: i.id === s1.id ? "Session 1 (đổi tên)" : i.name, weekday: i.weekday, repeat: i.repeat, until_week_no: i.until_week_no ?? undefined, due_time: i.due_time ?? undefined, kind: i.kind }));
    const next = { stages: [{ name: "Tháng 1", weeks: [
      { week_no: 1, name: "W1 - Làm quen", items: items.filter((i: any) => i.id !== rep.id).concat([{ ...items.find((i: any) => i.id === rep.id), name: "Báo cáo (mới)" }]) },
      { week_no: 2, name: "W2", items: [] }, { week_no: 3, name: "W3", items: [] },
      { week_no: 4, name: "W4 - Xa", items: [{ id: plan.stages[0].weeks[3].items[0].id, name: "Review xa", weekday: 1, kind: "review_1_1" }] },
    ] }] };
    await leader("onboarding.plan.save", { plan_id: id, structure: next });
    const names = (await taskRows(id)).map((x) => x.name);
    expect(names).toContain("Session 1 (đổi tên)"); // untouched: followed
    expect(names).not.toContain("Session 1");
    expect(names).toContain("Báo cáo cuối ngày"); // the one the person edited keeps its old name
    // drop the item: untouched tasks go, the touched one stays
    const without = { stages: [{ name: "Tháng 1", weeks: [{ week_no: 1, name: "W1 - Làm quen", items: items.filter((i: any) => i.id === s1.id) }, { week_no: 2, name: "W2", items: [] }, { week_no: 3, name: "W3", items: [] }, { week_no: 4, name: "W4 - Xa", items: [] }] }] };
    await leader("onboarding.plan.save", { plan_id: id, structure: without });
    const refs = occurrences(plan).filter((o: any) => o.item === "Báo cáo cuối ngày").map((o: any) => o.id);
    const left = (await db().execute(sql`/*scope:system*/ SELECT id FROM ws_tasks WHERE deleted_at IS NULL AND source_ref = ANY(${`{${refs.join(",")}}`}::text[])`)).rows as any[];
    expect(left.map((x) => x.id)).toEqual([touched.task_id]);
  });

  it("ending the plan: the list goes to Xong, open tasks are kept and the Leader is told; 'huỷ hết' cancels them", async () => {
    const id = await run();
    await mgr("onboarding.plan.stop", { plan_id: id, reason: "thử" });
    const [l] = (await db().execute(sql`/*scope:system*/ SELECT l.status FROM ws_lists l JOIN onb_plans p ON p.list_id = l.id WHERE p.id = ${id}::uuid`)).rows as any[];
    expect(l.status).toBe("done");
    const open = (await taskRows(id)).filter((x) => x.status === "todo").length;
    expect(open).toBeGreaterThan(0);
    await drainOutbox(t);
    expect((await mineN(leader, NOTIFICATION_TYPES.onboardingEnded)).some((n) => n.body.includes(`${open} việc`))).toBe(true);
    expect((await fails(staff("onboarding.plan.cancel_open_tasks", { plan_id: id }))).code).toMatch(/forbidden|not_found/);
    const res = await leader("onboarding.plan.cancel_open_tasks", { plan_id: id });
    expect(res.cancelled).toBe(open);
    expect((await taskRows(id)).filter((x) => x.status === "todo")).toHaveLength(0);
    // an ended plan makes no more tasks
    expect(await runOnboardingMaterialize(db(), new Date(Date.now() + 30 * 86400_000))).toBe(0);
  });

  it("a follower removed while another step held an old copy of the plan is not put back on the list (ensureList reads the followers itself)", async () => {
    const id = await run();
    await leader("onboarding.plan.followers.set", { plan_id: id, followers: [org.userA2.id] });
    const stale = await loadPlan(db(), id); // what plan.save / week_break / a tick loaded before the followers changed
    expect(stale.followers).toEqual([org.userA2.id]);
    await leader("onboarding.plan.followers.set", { plan_id: id, followers: [] });
    const { listId } = await ensureList(db(), stale);
    const rows = (await db().execute(sql`/*scope:system*/ SELECT user_id, role FROM ws_list_members WHERE list_id = ${listId}::uuid`)).rows as { user_id: string; role: string }[];
    expect(rows.map((r) => r.user_id)).not.toContain(org.userA2.id);
    expect(rows.find((r) => r.user_id === org.leaderA.id)?.role).toBe("manager");
    expect(rows.find((r) => r.user_id === org.userA1.id)?.role).toBe("member");
  });

  it("a person under the Manager directly: the Manager is the giver and manages the list", async () => {
    const id = await run(org.userA2.id);
    const tasks = await taskRows(id);
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.every((x) => x.assigner_id === org.mgrA.id && x.assignee_id === org.userA2.id)).toBe(true);
  });
});
