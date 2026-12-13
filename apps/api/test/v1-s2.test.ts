/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { businessDate } from "@soe/shared";
import { as, drainOutbox, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { makeList } from "./workspace-helpers";
import { fillToken, resetSpamState } from "../src/modules/form";
import { workspaceDigestCounts } from "../src/modules/workspace/due";

/**
 * V1-S2 (server for the new screens): form list numbers, sharing a form (who filled, reminder, link on/off), mentor reminder, Knowledge feedback and counts,
 * Inbox name and extra criteria, focus_minutes on task rows. Invented data only. Tree A: MgrA > LeaderA > UserA1, MgrA > UserA2.
 */
let t: TestApp;
let org: Org;
type Call = ReturnType<typeof as>;
let a1: Call, a2: Call, leader: Call, mgr: Call;
const db = () => t.c.db.db;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.leaderA, org.mgrA]) await unlimit(t, p.id);
  a1 = as(t, org.userA1.id, "web");
  a2 = as(t, org.userA2.id, "web");
  leader = as(t, org.leaderA.id, "web");
  mgr = as(t, org.mgrA.id, "web");
}, 120_000);
afterAll(async () => {
  await t.close();
});
beforeEach(() => resetSpamState());

const q = (id: string, input: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input, label: `Câu ${id}`, ...extra });
const cfgOf = (blocks: unknown[], quiz: Record<string, unknown> | null = null) => ({ schema: "soe-form/1", title: "Form", description: "", appearance: {}, ...(quiz ? { quiz: { enabled: true, ...quiz } } : {}), blocks });
async function mkForm(who: Call, blocks: unknown[], o: { quiz?: Record<string, unknown>; access?: string; audience?: unknown } = {}) {
  const dh = await who("datahub.datahub.create", { name: `DH ${randomUUID().slice(0, 8)}` });
  const f = await who("form.form.create", { name: `Form ${randomUUID().slice(0, 6)}`, datahub_id: dh.id });
  await who("form.form.save_draft", { form_id: f.id, config: cfgOf(blocks, o.quiz ?? null) });
  await who("form.question.create_columns", { form_id: f.id });
  await who("form.form.publish", { form_id: f.id });
  if (o.access) await who("form.form.update", { form_id: f.id, access: o.access, ...(o.audience ? { audience: o.audience } : {}) });
  return { id: f.id as string, code: f.code as string, tableId: f.table_id as string };
}
const submit = (who: Call, code: string, answers: Record<string, unknown>) => who("form.response.submit", { code, answers, attempt_id: randomUUID() });
const notes = async (who: Call, type: string) => ((await who("notification.list", { limit: 100, tab: "all" })) as { items: { type: string; action_state: string | null; body: string; title: string }[] }).items.filter((n) => n.type === type);
const listed = async (who: Call, id: string) => ((await who("form.form.list", {})).items as any[]).find((f) => f.id === id);

describe("form list numbers", () => {
  it("responses_7d for every form, quiz numbers only for a quiz and equal to the Phản hồi tab", async () => {
    const plain = await mkForm(a1, [q("t", "text")]);
    await submit(a2, plain.code, { t: "x" });
    await submit(a2, plain.code, { t: "y" });
    await db().execute(sql`UPDATE form_responses SET created_at = now() - interval '9 days' /*scope:system*/ WHERE form_id = ${plain.id}::uuid AND attempt_id = (SELECT attempt_id FROM form_responses WHERE form_id = ${plain.id}::uuid ORDER BY created_at LIMIT 1)`);
    const p = await listed(a1, plain.id);
    expect(p).toMatchObject({ responses_7d: 1, response_count: 2, pending_grade: null, avg_score: null, avg_score_max: null, link_enabled: true, last_nudge_at: null });

    const quiz = await mkForm(a1, [q("s", "single_select", { options: [{ label: "A" }, { label: "B" }], answer: "A", points: 2 }), q("e", "long_text", { points: 4 })], { quiz: { scale: "100", show: "score" } });
    const r = await submit(a2, quiz.code, { s: "A", e: "bài luận" });
    expect(await listed(a1, quiz.id)).toMatchObject({ pending_grade: 1, avg_score: null });
    await a1("form.grade.submit", { response_id: r.id, items: [{ question_id: "e", points: 2 }] });
    const l = await listed(a1, quiz.id);
    const sum = await a1("form.response.summary", { form_id: quiz.id });
    expect(l.pending_grade).toBe(0);
    expect(l.avg_score).toBe(sum.quiz.avg_score);
    expect(l.avg_score_max).toBe(sum.quiz.max_score);
    expect(l.avg_score).toBeCloseTo(66.67, 1);
  });
});

describe("form list stats (one place: the server)", () => {
  it("stats cover every form of the scope, pool the graded sheets on a 100 scale and equal the sums of the cards", async () => {
    const auto = (id: string) => [q(id, "single_select", { options: [{ label: "A" }, { label: "B" }], answer: "A", points: 2 })];
    const quiz = await mkForm(leader, [...auto("s"), q("e", "long_text", { points: 4 })], { quiz: { scale: "100", show: "score" } });
    const r = await submit(a2, quiz.code, { s: "A", e: "bài luận" });
    await leader("form.grade.submit", { response_id: r.id, items: [{ question_id: "e", points: 2 }] });
    const quiz2 = await mkForm(leader, auto("s"), { quiz: { scale: "100", show: "score" } });
    await submit(a2, quiz2.code, { s: "A" });
    await submit(a1, quiz2.code, { s: "A" });
    const plain = await mkForm(leader, [q("t", "text")]);
    await submit(a2, plain.code, { t: "x" });
    await mkForm(leader, [q("t", "text")]);
    await leader("form.form.update", { form_id: plain.id, name: "Form thường" });

    const page = await leader("form.form.list", {});
    const items = page.items as any[];
    const stats = page.extra.stats;
    const mine = items.filter((f) => [quiz.id, quiz2.id, plain.id].includes(f.id));
    expect(mine).toHaveLength(3);
    expect(stats).toMatchObject({
      open: items.filter((f) => f.state === "open").length,
      drafts: items.filter((f) => f.state === "draft").length,
      responses_7d: items.reduce((n, f) => n + f.responses_7d, 0),
      responses_total: items.reduce((n, f) => n + f.response_count, 0),
      quiz_forms: items.filter((f) => f.is_quiz).length,
      pending_grade: items.reduce((n, f) => n + (f.pending_grade ?? 0), 0),
    });
    expect(stats.quiz_forms).toBe(2);
    expect(stats.responses_total).toBe(4);
    // Pooled over the three graded sheets (66.67, 100, 100), not the mean of the two averages (83.33).
    expect(stats.avg_score).toBeCloseTo(88.89, 1);
    // Not by page: the same numbers from the Phản hồi tab of each quiz.
    let sum = 0, n = 0;
    for (const f of [quiz, quiz2]) { const s = (await leader("form.response.summary", { form_id: f.id })).quiz; sum += s.avg_score * s.graded; n += s.graded; }
    expect(stats.avg_score).toBeCloseTo(sum / n, 1);
    // No quiz graded yet: null.
    const lone = await as(t, org.mgrA.id, "web")("form.form.list", {});
    expect(lone.extra.stats.avg_score).toBeNull();
    expect(lone.extra.stats.quiz_forms).toBe(0);
  });
});

describe("sharing a form", () => {
  it("who filled, reminder once a day, the reminder settles when the person fills", async () => {
    const f = await mkForm(a1, [q("t", "text")], { access: "selected", audience: { user_ids: [org.userA2.id, org.leaderA.id] } });
    let aud = await a1("form.response.audience", { form_id: f.id });
    expect(aud).toMatchObject({ listed: true, total: 2, filled: 0, pending: 2, can_remind_at: null });
    await submit(a2, f.code, { t: "đã điền" });
    aud = await a1("form.response.audience", { form_id: f.id });
    expect(aud).toMatchObject({ total: 2, filled: 1, pending: 1 });
    expect(aud.people.map((p: any) => [p.user_id, p.filled])).toEqual([[org.leaderA.id, false], [org.userA2.id, true]]);
    // outsiders see nothing and cannot remind
    expect((await fails(a2("form.response.audience", { form_id: f.id }))).code).toBe("not_found");
    expect((await fails(a2("form.form.nudge", { form_id: f.id }))).code).toBe("not_found");
    expect((await fails(mgr("form.form.nudge", { form_id: f.id }))).code).toBe("not_found");

    const n = await a1("form.form.nudge", { form_id: f.id });
    expect(n).toMatchObject({ pending: 1, sent: 1, skipped: 0 });
    const got = await notes(leader, "form.nudge");
    expect(got).toHaveLength(1);
    expect(got[0]!.action_state).toBe("open");
    expect(await notes(a2, "form.nudge")).toHaveLength(0);
    const again = await fails(a1("form.form.nudge", { form_id: f.id }));
    expect(again.code).toBe("rate_limited");
    expect(again.details).toMatchObject({ reason: "nudge_too_soon" });
    expect((await a1("form.response.audience", { form_id: f.id })).can_remind_at).not.toBeNull();
    // her own submit settles her own reminder
    await submit(leader, f.code, { t: "xong" });
    await drainOutbox(t);
    expect((await notes(leader, "form.nudge"))[0]!.action_state).toBe("done");
    // everybody filled: nothing to remind, and it does not use up the day
    await db().execute(sql`UPDATE forms SET last_nudge_at = now() - interval '25 hours' /*scope:system*/ WHERE id = ${f.id}::uuid`);
    expect(await a1("form.form.nudge", { form_id: f.id })).toMatchObject({ pending: 0, sent: 0 });
  });

  it("a form with no list of people (public, every account) cannot be reminded", async () => {
    const pub = await mkForm(a1, [q("t", "text")], { access: "public" });
    expect((await fails(a1("form.form.nudge", { form_id: pub.id }))).details.reason).toBe("no_audience_list");
    expect(await a1("form.response.audience", { form_id: pub.id })).toMatchObject({ listed: false, total: null, people: [] });
    const all = await mkForm(a1, [q("t", "text")]);
    expect((await fails(a1("form.form.nudge", { form_id: all.id }))).details.reason).toBe("no_audience_list");
  });

  it("switching the public link off refuses everything through it and leaks nothing; switching it on restores it", async () => {
    const f = await mkForm(a1, [q("t", "text")], { access: "public" });
    const call = (name: string, input: Record<string, unknown>) => t.c.executor.execute(name, input, { actor: null, requestId: randomUUID(), client: { via: "web", ip: "10.1.1.1", userAgent: "vitest" } }).then((r) => r.result as any);
    expect((await call("form.public.get", { code: f.code })).state).toBe("open");
    expect((await fails(a2("form.form.set_link", { form_id: f.id, enabled: false }))).code).toBe("not_found");
    expect((await a1("form.form.set_link", { form_id: f.id, enabled: false })).link_enabled).toBe(false);
    const off = await call("form.public.get", { code: f.code });
    expect(off).toMatchObject({ state: "link_off", message: "Form không nhận phản hồi qua link.", config: null, fill_token: null, name: "" });
    const err = await fails(call("form.public.submit", { code: f.code, answers: { t: "x" }, attempt_id: randomUUID(), fill_token: fillToken(t.c.config.AUTH_SECRET, f.code, Date.now() - 10_000) }));
    expect(err.details.reason).toBe("link_off");
    // the code is kept; the owner list shows the flag
    expect((await listed(a1, f.id)).link_enabled).toBe(false);
    expect((await listed(a1, f.id)).code).toBe(f.code);
    await a1("form.form.set_link", { form_id: f.id, enabled: true });
    expect((await call("form.public.get", { code: f.code })).state).toBe("open");
  });
});

describe("onboarding: nudge the mentor", () => {
  const mondayWeeksAgo = (w: number): string => {
    const m = new Date(`${businessDate(new Date())}T00:00:00Z`);
    m.setUTCDate(m.getUTCDate() - ((m.getUTCDay() + 6) % 7) - 7 * w);
    return m.toISOString().slice(0, 10);
  };
  async function plan(weekday: number, start: string) {
    await db().execute(sql`/*scope:system*/ UPDATE onb_plans SET status = 'stopped' WHERE staff_id = ${org.userA1.id}::uuid AND status = 'active'`);
    const made = await leader("onboarding.plan.create", { name: `Lộ trình ${randomUUID().slice(0, 6)}`, structure: { stages: [{ name: "T1", weeks: [{ name: "W1", items: [{ name: "Việc trễ", weekday, due_time: "10:00" }] }] }] }, checkpoints: [] });
    await leader("onboarding.plan.assign", { plan_id: made.id, staff_id: org.userA1.id, start_date: start });
    return made.id as string;
  }

  it("goes to the Leader with the late items, once a day, only to people who follow", async () => {
    const id = await plan(1, mondayWeeksAgo(2));
    const ov = ((await mgr("onboarding.overview", {})) as any[]).find((r) => r.plan_id === id);
    expect(ov).toMatchObject({ mentor_id: org.leaderA.id, last_mentor_nudge_at: null });
    expect((await fails(a2("onboarding.plan.nudge_mentor", { plan_id: id }))).code).toBe("not_found");
    expect((await fails(leader("onboarding.plan.nudge_mentor", { plan_id: id }))).details.reason).toBe("you_are_mentor");
    const r = await mgr("onboarding.plan.nudge_mentor", { plan_id: id });
    expect(r).toMatchObject({ mentor_id: org.leaderA.id, late_total: 1, sent: 1 });
    expect(r.late_items[0].name).toBe("Việc trễ");
    const got = await notes(leader, "onboarding.mentor_nudge");
    expect(got).toHaveLength(1);
    expect(got[0]!.body).toContain("Việc trễ");
    const again = await fails(mgr("onboarding.plan.nudge_mentor", { plan_id: id }));
    expect(again.code).toBe("rate_limited");
    expect(again.details.next_at).toBeTruthy();
    expect(((await mgr("onboarding.overview", {})) as any[]).find((x) => x.plan_id === id).last_mentor_nudge_at).not.toBeNull();
  });

  it("a person who is not late cannot be reported", async () => {
    const id = await plan(7, mondayWeeksAgo(-2)); // starts in two weeks: nothing is due yet
    const err = await fails(mgr("onboarding.plan.nudge_mentor", { plan_id: id }));
    expect(err.details.reason).toBe("not_late");
    expect(((await mgr("onboarding.overview", {})) as any[]).find((x) => x.plan_id === id).last_mentor_nudge_at).toBeNull();
  });
});

describe("Knowledge: feedback and counts", () => {
  const doc = (text: string) => ({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Các bước" }] }, { type: "paragraph", content: [{ type: "text", text }] }] });
  const PARA = "Quy trình tạo deal mới gồm nhiều bước: kiểm tra khách hàng, nhập thông tin cơ bản, chọn người tham gia và xác nhận tỉ lệ com với quản lý. ";
  let postId: string;
  beforeAll(async () => {
    const r = await a1("knowledge.article.save", { title: `Hướng dẫn ${randomUUID().slice(0, 6)}`, summary: "Cách tạo một deal mới.", body: doc(PARA.repeat(3)), category: "business", type: "guide", tags: ["deal"] });
    postId = r.post_id;
    expect((await a1("knowledge.article.counts", {})).mine).toMatchObject({ draft: 1, published: 0, total: 1 });
    await a1("knowledge.article.submit", { id: postId });
    await mgr("review.decide", { post_id: postId, decision: "approve" });
  });

  it("one vote each, changeable; only the author and the reviewers read the totals and the reasons, never the names", async () => {
    expect((await fails(a1("knowledge.article.feedback", { id: postId, helpful: true }))).details.reason).toBe("own_article");
    await a2("knowledge.article.feedback", { id: postId, helpful: false, reason: "  Thiếu\nví dụ   thực tế  " });
    expect((await a2("knowledge.article.feedback_get", { id: postId }))).toMatchObject({ mine: { helpful: false, reason: "Thiếu ví dụ thực tế" }, summary: null });
    await leader("knowledge.article.feedback", { id: postId, helpful: true, reason: "bị bỏ qua" });
    const s = (await a1("knowledge.article.feedback_get", { id: postId })).summary;
    expect(s).toMatchObject({ yes: 1, no: 1 });
    expect(s.reasons.map((x: any) => x.reason)).toEqual(["Thiếu ví dụ thực tế"]);
    expect(JSON.stringify(s)).not.toContain(org.userA2.id);
    // changing the vote replaces it (still one vote)
    await a2("knowledge.article.feedback", { id: postId, helpful: true });
    expect((await mgr("knowledge.article.feedback_get", { id: postId })).summary).toMatchObject({ yes: 2, no: 0, reasons: [] });
  });

  it("an article that is not published takes no feedback", async () => {
    const d = await a1("knowledge.article.save", { title: `Nháp ${randomUUID().slice(0, 6)}`, summary: "x", body: doc(PARA), category: "business", type: "guide" });
    expect((await fails(a2("knowledge.article.feedback", { id: d.post_id, helpful: true }))).code).toBe("not_found");
    expect((await fails(a2("knowledge.article.feedback_get", { id: d.post_id }))).code).toBe("not_found");
  });

  it("counts follow the search scope and the state of my own articles", async () => {
    const c = await a2("knowledge.article.counts", {});
    const found = await a2("knowledge.article.search", { category: "business", limit: 50 });
    expect(c.by_category.business).toBe(found.items.length);
    expect(c.total).toBe((await a2("knowledge.article.search", { limit: 50 })).items.length);
    expect(c.mine.total).toBe(0);
    expect((await a1("knowledge.article.counts", {})).mine).toMatchObject({ published: 1, draft: 1 });
  });
});

describe("Inbox: name and extra criteria", () => {
  const vn = (n: number) => new Date(Date.now() + 7 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
  it("extra criteria only widen the Inbox; the count, the list and the digest agree", async () => {
    const listId = await makeList(t, { ownerId: org.leaderA.id, treeId: org.mgrA.id, members: [{ userId: org.leaderA.id, role: "manager" }, { userId: org.userA1.id, role: "member" }] });
    const full = (name: string) => leader("workspace.task.create", { name, assignee_id: org.userA1.id, list_id: listId, priority: "high", due_date: vn(5) });
    const vip = await full("Gọi khách VIP");
    await full("Việc bình thường");
    const lacking = await leader("workspace.task.create", { name: "Thiếu thông tin", assignee_id: org.userA1.id });
    const ids = async () => ((await a1("workspace.task.inbox", { limit: 100 })).items as any[]).map((x) => x.id);
    expect(await ids()).toEqual([lacking.id]);
    expect(await a1("workspace.inbox.get", {})).toMatchObject({ name: "Inbox", default_name: "Inbox", filter: null, valid: true });

    const set = await a1("workspace.inbox.set", { name: "  Cần xử lý  ", filter: { field: "name", op: "contains", value: "VIP" } });
    expect(set).toMatchObject({ name: "Cần xử lý", valid: true });
    expect((await ids()).sort()).toEqual([lacking.id, vip.id].sort());
    const day = vn(0);
    expect((await workspaceDigestCounts(db() as any, day, [org.userA1.id])).get(org.userA1.id)!.inbox).toBe(2);
    // somebody else is not affected, and cannot read this setting
    expect(await a2("workspace.inbox.get", {})).toMatchObject({ name: "Inbox", filter: null });
    // the minimum cannot be removed: the task that lacks information stays when the filter changes
    await a1("workspace.inbox.set", { filter: { field: "name", op: "contains", value: "không có việc nào tên thế này" } });
    expect(await ids()).toEqual([lacking.id]);
    // a bad filter is refused with the place of the error; null clears it; an empty name restores the default
    expect((await fails(a1("workspace.inbox.set", { filter_expr: "khong_co_cot = 1" }))).code).toBe("invalid_filter");
    const cleared = await a1("workspace.inbox.set", { name: "", filter: null });
    expect(cleared).toMatchObject({ name: "Inbox", filter: null });
    expect(await ids()).toEqual([lacking.id]);
  });
});

describe("focus_minutes on task rows", () => {
  it("is the viewer's own ended Focus, rounded to minutes, in one list call", async () => {
    const mk = (name: string) => leader("workspace.task.create", { name, assignee_id: org.userA1.id, priority: "high", due_date: new Date(Date.now() + 7 * 3600_000 + 5 * 86400_000).toISOString().slice(0, 10) });
    const x = await mk("Có Focus");
    const y = await mk("Không Focus");
    const ins = (userId: string, taskId: string, sec: number, state = "ended") => db().execute(sql`INSERT INTO ws_focus_sessions (id, user_id, task_id, kind, state, started_at, ended_at, active_sec) /*scope:system*/ VALUES (${randomUUID()}::uuid, ${userId}::uuid, ${taskId}::uuid, 'stopwatch', ${state}, now() - interval '1 hour', now(), ${state === "ended" ? sec : null})`);
    await ins(org.userA1.id, x.id, 150);
    await ins(org.userA1.id, x.id, 600);
    await ins(org.leaderA.id, x.id, 3600);
    const rows = async (who: Call) => Object.fromEntries(((await who("workspace.task.list", { assignee_id: org.userA1.id, limit: 100 })).items as any[]).map((r) => [r.id, r.focus_minutes]));
    expect(await rows(a1)).toMatchObject({ [x.id]: 13, [y.id]: 0 });
    expect(await rows(leader)).toMatchObject({ [x.id]: 60, [y.id]: 0 });
    const only = (await a1("workspace.task.list", { assignee_id: org.userA1.id, fields: "id,name,focus_minutes", limit: 100 })).items.find((r: any) => r.id === x.id);
    expect(only).toMatchObject({ name: "Có Focus", focus_minutes: 13 });
    expect((await a1("workspace.task.list", { assignee_id: org.userA1.id, fields: "id,name", limit: 100 })).items[0]).not.toHaveProperty("focus_minutes");
  });
});
