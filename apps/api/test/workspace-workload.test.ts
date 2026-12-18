import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { newId, wsTags, wsTaskTags, wsTasks } from "@soe/db";
import { as, fails } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { devHeaders, makeApp, type TestApp } from "./helpers";
import { setGoogleApi, type GoogleApi } from "../src/modules/workspace/google/client";
import { makeList } from "./workspace-helpers";
import { addDays, isoDow, vnDate } from "../src/modules/workspace/workload-calc";
import { runWorkloadWarnings } from "../src/modules/workspace/workload-warn";

/**
 * Stage 10N-A: Workload (design module10 8.1): the hours of a task in three tiers, the order of the default rows, the capacity (shift, lunch, meetings, days
 * off), overload and its suggestions, who may look at whom, private hours, the shift commands, the settings, the cut of a late Pomodoro, the daily warning.
 * Invented data only. Tree A: MgrA > LeaderA > UserA1, MgrA > UserA2.
 */
let t: TestApp;
let org: Org;
type Call = ReturnType<typeof as>;
let userA1: Call, userA2: Call, leaderA: Call, mgrA: Call, admin: Call;
beforeAll(async () => {
  t = await makeApp({ GOOGLE_CLIENT_ID: "cid.apps.example", GOOGLE_CLIENT_SECRET: "csecret" });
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
afterAll(() => { setGoogleApi(null); });
const A1 = () => org.userA1.id;
const vn = (n: number) => new Date(Date.now() + 7 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
/** The first Monday at least a week ahead: every day of the range is in the future, so the hours already gone today never matter. */
const monday = (() => {
  let d = vn(7);
  while (isoDow(d) !== 1) d = addDays(d, 1);
  return d;
})();
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`);

interface Day { date: string; working: boolean; capacity_min: number; meeting_min: number; planned_min: number; private_min: number; free_min: number; fill_pct: number; overloaded: boolean; over_min: number; tasks: { id: string; name: string | null; minutes: number; source: string; estimated: boolean; private: boolean }[]; meetings: { id: string | null; name: string | null; start: string; end: string }[] }
interface Out { stuck: { date: string; over_min: number; reason: string; meeting_min: number }[]; shift: { start: string; end: string; is_default: boolean }; days: Day[]; unscheduled: number; no_estimate: number; overdue: number; overloaded_days: number; total_planned_min: number; suggestions: { task_id: string; to_date: string; from_date: string; minutes: number; plan_start: string; plan_end: string }[] }
const get = (call: Call, o: Record<string, unknown> = {}) => call("workspace.workload.get", { from: monday, days: 7, ...o }) as Promise<Out>;
/** Minutes of one task over the whole range, and where its hours came from. */
const hoursOf = (w: Out, id: string) => {
  const mine = w.days.flatMap((d) => d.tasks.filter((x) => x.id === id));
  return { minutes: mine.reduce((n, x) => n + x.minutes, 0), source: mine[0]?.source, estimated: mine[0]?.estimated };
};

async function task(o: { name?: string; assignee?: string; assigner?: string; due?: string | null; est?: number | null; listId?: string | null; kind?: string; start?: Date; end?: Date; priv?: boolean; status?: string; priority?: string | null }) {
  const id = newId();
  const who = o.assignee ?? A1();
  const giver = o.assigner ?? org.leaderA.id;
  await db().insert(wsTasks).values({
    id, name: o.name ?? "Việc bình thường", kind: o.kind ?? "task", assignerId: o.priv ? who : giver, assigneeId: who, isPrivate: o.priv ?? false, status: o.status ?? "todo",
    dueDate: o.due === undefined ? addDays(monday, 4) : o.due, estimateMin: o.est ?? null, listId: o.listId ?? null, planStart: o.start ?? null, planEnd: o.end ?? null, priority: o.priority ?? null,
    createdBy: giver, updatedBy: giver,
  });
  return id;
}
const wipe = async () => {
  await db().execute(sql`UPDATE ws_tasks SET deleted_at = now() /*scope:system*/ WHERE deleted_at IS NULL AND (assignee_id = ${A1()}::uuid OR assignee_id = ${org.userA2.id}::uuid)`);
  await db().execute(sql`UPDATE ws_focus_sessions SET deleted_at = now() /*scope:system*/ WHERE deleted_at IS NULL AND user_id = ${A1()}::uuid`);
  await db().execute(sql`DELETE FROM ws_user_shifts /*scope:system*/`);
};
beforeEach(wipe);
const setSetting = async (key: string, value: unknown) => {
  const cur = (await db().execute(sql`SELECT version FROM system_settings WHERE key = ${key}`)).rows[0] as { version: number } | undefined;
  return admin("system.setting.set", { key, value, ...(cur ? { version: cur.version } : {}) });
};
/** A finished task with a Focus session of `sec` seconds of the person. */
async function finished(name: string, sec: number) {
  const id = await task({ name, status: "done" });
  await db().execute(sql`INSERT INTO ws_focus_sessions (id, user_id, task_id, kind, state, started_at, ended_at, active_sec) /*scope:system*/
    VALUES (${newId()}::uuid, ${A1()}::uuid, ${id}::uuid, 'stopwatch', 'ended', now() - interval '2 days', now() - interval '2 days' + make_interval(secs => ${sec}), ${sec})`);
  return id;
}

describe("capacity", () => {
  it("a week from Monday: 8 hours Monday to Friday, none at the weekend; the meeting and the settings change it", async () => {
    let w = await get(userA1);
    expect(w.days.map((d) => d.capacity_min)).toEqual([480, 480, 480, 480, 480, 0, 0]);
    expect(w.days[5]!.working).toBe(false);
    expect(w.shift).toEqual({ start: "08:30", end: "18:00", is_default: true });
    // a meeting of the person (their own, and one they only attend) takes 90 + 60 minutes of Tuesday
    await task({ name: "Họp nội bộ", kind: "meeting", start: at(addDays(monday, 1), "14:00"), end: at(addDays(monday, 1), "15:30"), due: addDays(monday, 1) });
    const other = await task({ name: "Họp của người khác", kind: "meeting", assignee: org.userA2.id, start: at(addDays(monday, 1), "16:00"), end: at(addDays(monday, 1), "17:00"), due: addDays(monday, 1) });
    await db().execute(sql`INSERT INTO ws_task_watchers (task_id, user_id) /*scope:system*/ VALUES (${other}::uuid, ${A1()}::uuid)`);
    w = await get(userA1);
    expect(w.days[1]).toMatchObject({ meeting_min: 150, capacity_min: 480, free_min: 330 });
    // the meeting the person only attends is a block of time without a name
    expect(w.days[1]!.meetings.map((m) => m.name)).toEqual(["Họp nội bộ", null]);
    // a Google event I declined does not cut the capacity (Google counts it as free); one I accepted or that has no answer does
    const tue = addDays(monday, 1);
    await db().execute(sql`INSERT INTO ws_calendar_events (id, user_id, calendar_id, event_id, title, starts_at, ends_at, all_day, busy, self_response) /*scope:system*/ VALUES
      (${newId()}::uuid, ${A1()}::uuid, 'c', 'dec', 'Đã từ chối', ${at(tue, "09:00").toISOString()}::timestamptz, ${at(tue, "10:00").toISOString()}::timestamptz, false, true, 'declined'),
      (${newId()}::uuid, ${A1()}::uuid, 'c', 'acc', 'Đã nhận', ${at(tue, "10:00").toISOString()}::timestamptz, ${at(tue, "10:30").toISOString()}::timestamptz, false, true, 'accepted'),
      (${newId()}::uuid, ${A1()}::uuid, 'c', 'own', 'Của mình', ${at(tue, "11:00").toISOString()}::timestamptz, ${at(tue, "11:15").toISOString()}::timestamptz, false, true, NULL)`);
    w = await get(userA1);
    expect(w.days[1]!.meeting_min).toBe(150 + 30 + 15);
    await db().execute(sql`DELETE FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${A1()}::uuid AND calendar_id = 'c'`);
    // the Leader sees the same numbers
    const lead = await get(leaderA, { person_id: A1() });
    expect(lead.days[1]).toMatchObject({ meeting_min: 150, capacity_min: 480, free_min: 330 });
    // capacity 6 hours, a holiday on Wednesday
    await setSetting("workload.params", { capacity_hours: 6, overload_margin_min: 15, overrun_min: 15, per_task_day_min: 240, name_similarity_pct: 60 });
    await setSetting("workload.holidays", [addDays(monday, 2)]);
    w = await get(userA1);
    expect(w.days.map((d) => d.capacity_min)).toEqual([360, 360, 0, 360, 360, 0, 0]); // the meetings no longer lower the capacity: they are counted next to the tasks
    expect(w.days[1]).toMatchObject({ meeting_min: 150, free_min: 210 });
    expect(w.days[2]!.working).toBe(false);
    await setSetting("workload.params", { capacity_hours: 8, overload_margin_min: 15, overrun_min: 15, per_task_day_min: 240, name_similarity_pct: 60 });
    await setSetting("workload.holidays", []);
  });

  it("a calendar I only subscribed to, already in calendar_ids with cached meetings, takes no hours of the capacity after the next read (10U-H)", async () => {
    const ME = "a1-load@example.com";
    const COL = "colleague-load@example.com";
    const tue = addDays(monday, 1);
    const ev = { id: "mine", status: "confirmed", summary: "Của mình", start: at(tue, "10:00").toISOString(), end: at(tue, "10:30").toISOString(), allDay: false, busy: true };
    let asked: string[] = [];
    const fake = {
      authUrl: ({ state, scopes }: { state: string; scopes: string[] }) => { asked = scopes; return "https://accounts.example/auth?state=" + state; },
      exchangeCode: async (code: string) => ({ accessToken: "at-" + code, refreshToken: "rt-1", scope: asked.join(" "), email: ME, expiresIn: 3600 }),
      refresh: async () => ({ accessToken: "access-1", expiresIn: 3600 }),
      revoke: async () => undefined,
      listCalendars: async () => [{ id: ME, summary: "Lịch chính", primary: true, owned: true, color: null }, { id: COL, summary: "Lịch đồng nghiệp", primary: false, owned: false, color: null }],
      listEvents: async (_t: string, cal: string) => (cal === ME ? [ev] : []),
    } as unknown as GoogleApi;
    await db().execute(sql`DELETE FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${A1()}::uuid`);
    await db().execute(sql`DELETE FROM ws_google_links /*scope:system*/ WHERE user_id = ${A1()}::uuid`);
    setGoogleApi(fake);
    const { url } = await userA1("workspace.google.connect", { calendar: true, drive: false });
    await t.app.inject({ method: "GET", url: "/api/google/link/callback?code=abc&state=" + encodeURIComponent(new URL(url).searchParams.get("state")!), headers: devHeaders(A1()) });
    await db().execute(sql`UPDATE ws_google_links SET calendar_ids = ${"{" + [ME, COL].map((i) => '"' + i + '"').join(",") + "}"}::text[] /*scope:system*/ WHERE user_id = ${A1()}::uuid`);
    await db().execute(sql`INSERT INTO ws_calendar_events (id, user_id, calendar_id, event_id, title, starts_at, ends_at, all_day, busy) /*scope:system*/ VALUES
      (${newId()}::uuid, ${A1()}::uuid, ${ME}, 'mine', 'Của mình', ${at(tue, "10:00").toISOString()}::timestamptz, ${at(tue, "10:30").toISOString()}::timestamptz, false, true),
      (${newId()}::uuid, ${A1()}::uuid, ${COL}, 'theirs', 'Họp của đồng nghiệp', ${at(tue, "14:00").toISOString()}::timestamptz, ${at(tue, "15:00").toISOString()}::timestamptz, false, true) ON CONFLICT DO NOTHING`);
    expect((await get(userA1)).days[1]!.meeting_min).toBe(90);
    await userA1("calendar.sync");
    expect((await get(userA1)).days[1]).toMatchObject({ meeting_min: 30, capacity_min: 480, free_min: 450 });
    await userA1("workspace.google.disconnect");
    await db().execute(sql`DELETE FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${A1()}::uuid`);
    setGoogleApi(null);
  });

  it("the settings keep their shape: a wrong shape is refused, and a non-Admin cannot write them", async () => {
    const e = await fails(setSetting("workload.default_hours", [{ name: "x", kind: "any", keywords: [], tags: [], minutes: 0 }]));
    expect(e.code).toBe("validation_error");
    expect((await fails(setSetting("workload.shifts", [{ start: "18:00", end: "09:00" }]))).code).toBe("validation_error");
    expect((await fails(setSetting("workload.lunch", { start: "12:00", end: "25:00" }))).code).toBe("validation_error");
    expect((await fails(mgrA("system.setting.set", { key: "workload.params", value: {} }))).code).toBe("forbidden");
  });
});

describe("the hours of a task: three tiers and the order of the default rows", () => {
  it("typed hours (field, then the end of the name) beat everything; a default is labelled 'chưa ước giờ'", async () => {
    await finished("Báo giá khách ngân hàng", 7200); // would give 120 minutes by tier 2 if tier 1 did not win
    const est = await task({ name: "Báo giá khách ngân hàng", est: 60 });
    const named = await task({ name: "Báo giá khách ngân hàng 1h30" });
    const plain = await task({ name: "Việc chẳng giống ai" });
    const w = await get(userA1);
    expect(hoursOf(w, est)).toMatchObject({ minutes: 60, source: "estimate", estimated: true });
    expect(hoursOf(w, named)).toMatchObject({ minutes: 90, source: "name", estimated: true });
    expect(hoursOf(w, plain)).toMatchObject({ minutes: 30, source: "default", estimated: false });
    expect(w.no_estimate).toBe(1);
  });

  it("tier 2: the MEDIAN Focus of the tasks of an alike name that the person finished (not other names, not other people, not open tasks)", async () => {
    await finished("Soạn hợp đồng mua bán", 3600);
    await finished("Soạn hợp đồng mua bán", 7200);
    await finished("Soạn hợp đồng mua bán xe", 5400);
    await finished("Họp ban giám đốc về chiến lược", 36000);
    const target = await task({ name: "Soạn hợp đồng mua bán" });
    const other = await task({ name: "Chuẩn bị bữa tiệc cuối năm" });
    // the same kind of task done by somebody else does not count for UserA1
    await db().execute(sql`INSERT INTO ws_focus_sessions (id, user_id, task_id, kind, state, started_at, ended_at, active_sec) /*scope:system*/
      SELECT ${newId()}::uuid, ${org.userA2.id}::uuid, id, 'stopwatch', 'ended', now() - interval '3 days', now() - interval '3 days' + interval '10 hours', 36000 FROM ws_tasks WHERE id = ${target}::uuid`);
    const w = await get(userA1);
    expect(hoursOf(w, target)).toMatchObject({ minutes: 90, source: "focus", estimated: true });
    expect(hoursOf(w, other)).toMatchObject({ minutes: 30, source: "default" });
  });

  it("tier 3 order: a word or a tag of the table, then the default hours of the list, then 'Việc khác'", async () => {
    const listId = await makeList(t, { ownerId: org.leaderA.id, treeId: org.mgrA.id, members: [{ userId: org.leaderA.id, role: "manager" }, { userId: A1(), role: "member" }] });
    await db().execute(sql`UPDATE ws_lists SET default_est_min = 45 /*scope:system*/ WHERE id = ${listId}::uuid`);
    const inList = await task({ name: "Việc thường trong list", listId });
    const word = await task({ name: "Setup phòng họp", listId });
    const none = await task({ name: "Việc thường không list" });
    const tagId = newId();
    await db().insert(wsTags).values({ id: tagId, scope: "shared", treeId: org.mgrA.id, name: "setup", nameNorm: "setup", createdBy: org.leaderA.id, updatedBy: org.leaderA.id });
    const tagged = await task({ name: "Dựng môi trường thử", listId });
    await db().insert(wsTaskTags).values({ taskId: tagged, tagId });
    const w = await get(userA1);
    expect(hoursOf(w, inList).minutes).toBe(45);
    expect(hoursOf(w, word).minutes).toBe(420);
    expect(hoursOf(w, tagged).minutes).toBe(420);
    expect(hoursOf(w, none).minutes).toBe(30);
    // the default hours of a list are set by the list's manager only
    const l = (await leaderA("workspace.list.get", { id: listId })) as { version: number; default_est_min: number | null };
    expect(l.default_est_min).toBe(45);
    const upd = (await leaderA("workspace.list.update", { id: listId, version: l.version, default_est_min: 90 })) as { default_est_min: number; version: number };
    expect(upd.default_est_min).toBe(90);
    expect(hoursOf(await get(userA1), inList).minutes).toBe(90);
    expect((await fails(userA1("workspace.list.update", { id: listId, version: upd.version, default_est_min: 10 }))).code).toBe("forbidden");
  });

  it("the table of default hours is the Admin's: a changed row has effect at once", async () => {
    const id = await task({ name: "Việc thường" });
    expect(hoursOf(await get(userA1), id).minutes).toBe(30);
    const rows = [
      { name: "Họp catchup", kind: "meeting", keywords: ["catchup", "catch up"], tags: ["catchup"], minutes: 30 },
      { name: "Họp chưa có giờ kết thúc", kind: "meeting", keywords: [], tags: [], minutes: 120 },
      { name: "Việc setup", kind: "any", keywords: ["setup"], tags: ["setup"], minutes: 420 },
      { name: "Việc khác", kind: "any", keywords: [], tags: [], minutes: 25 },
    ];
    await setSetting("workload.default_hours", rows);
    expect(hoursOf(await get(userA1), id).minutes).toBe(25);
    await setSetting("workload.default_hours", [...rows.slice(0, 3), { ...rows[3], minutes: 45 }]);
    expect(hoursOf(await get(userA1), id).minutes).toBe(45);
    await setSetting("workload.default_hours", [...rows.slice(0, 3), { ...rows[3], minutes: 30 }]); // back to the default for the tests after this one
  });

  it("only what is left is planned: the Focus done comes off; past the hours it is 15 minutes; a meeting without an end takes 2 hours", async () => {
    const a = await task({ name: "Viết báo cáo", est: 60 });
    const b = await task({ name: "Gọi điện", est: 30 });
    for (const [id, sec] of [[a, 1200], [b, 2700]] as const) {
      await db().execute(sql`INSERT INTO ws_focus_sessions (id, user_id, task_id, kind, state, started_at, ended_at, active_sec) /*scope:system*/
        VALUES (${newId()}::uuid, ${A1()}::uuid, ${id}::uuid, 'stopwatch', 'ended', now() - interval '1 day', now() - interval '1 day' + make_interval(secs => ${sec}), ${sec})`);
    }
    const m = await task({ name: "Họp khách", kind: "meeting", start: at(addDays(monday, 2), "09:00"), due: addDays(monday, 2) });
    const w = await get(userA1);
    expect(hoursOf(w, a).minutes).toBe(40);
    expect(hoursOf(w, b).minutes).toBe(15);
    expect(w.days[2]).toMatchObject({ meeting_min: 120 });
    void m;
  });
});

describe("names that are alike", () => {
  it("the trigram similarity of the app is the one of pg_trgm, and 'alike' means at least 60%", async () => {
    const { trigrams, similarity, alikeValues } = await import("../src/modules/workspace/workload-calc");
    const pairs = [["soan hop dong mua ban", "soan hop dong mua ban xe"], ["gui bao gia #123", "gui bao gia #4567"], ["hop ban giam doc", "chuan bi tiec cuoi nam"], ["a", "ab"], ["bao gia khach", "bao gia khach"], ["dao tao khach hang moi", "dao tao khach"]];
    for (const [a, b] of pairs) {
      const pg = (await db().execute(sql`SELECT similarity(${a}, ${b}) AS s`)).rows[0] as { s: number };
      expect(similarity(trigrams(a!), trigrams(b!))).toBeCloseTo(pg.s, 5);
    }
    const m = alikeValues(["soan hop dong mua ban", "tiec cuoi nam"], [{ name: "soan hop dong mua ban xe", value: 10 }, { name: "soan hop dong mua ban xe", value: 30 }, { name: "hop ban giam doc", value: 99 }], 0.6);
    expect(m.get("soan hop dong mua ban")).toEqual([10, 30]);
    expect(m.has("tiec cuoi nam")).toBe(false);
  });
});

describe("parent tasks and the staff page", () => {
  it("a parent with an open sub-task is not counted, only its sub-tasks; with no open sub-task it counts again", async () => {
    const parent = await task({ name: "Việc cha", est: 300 });
    const kid1 = await task({ name: "Con một", est: 60 });
    const kid2 = await task({ name: "Con hai", est: 30, status: "done" });
    await db().execute(sql`UPDATE ws_tasks SET parent_id = ${parent}::uuid /*scope:system*/ WHERE id IN (${kid1}::uuid, ${kid2}::uuid)`);
    let w = await get(userA1);
    expect(hoursOf(w, parent).minutes).toBe(0);
    expect(hoursOf(w, kid1).minutes).toBe(60);
    expect(w.total_planned_min).toBe(60);
    await db().execute(sql`UPDATE ws_tasks SET status = 'done' /*scope:system*/ WHERE id = ${kid1}::uuid`);
    w = await get(userA1);
    expect(hoursOf(w, parent).minutes).toBe(300);
    // the same for a private parent and for the count of tasks with no deadline
    const noDue = await task({ name: "Cha chưa hạn", due: null });
    const k = await task({ name: "Con chưa hạn", due: null });
    await db().execute(sql`UPDATE ws_tasks SET parent_id = ${noDue}::uuid /*scope:system*/ WHERE id = ${k}::uuid`);
    expect((await get(userA1)).unscheduled).toBe(1);
  });

  it("the staff page is one read for the group, 20 people a page, and gives the same numbers as the Workload of each person", async () => {
    await task({ name: "Việc một", est: 120, due: addDays(monday, 1) });
    await task({ name: "Việc hai", est: 90, assignee: org.userA2.id, assigner: org.mgrA.id, due: addDays(monday, 1) });
    const p = (await mgrA("workspace.workload.staff", { from: monday, days: 7 })) as { total: number; page: number; page_size: number; people: { id: string; planned_min: number; capacity_min: number; overloaded_days: number; days: { date: string; planned_minutes: number; capacity_minutes: number; overloaded: boolean }[] }[] };
    expect(p).toMatchObject({ page: 1, page_size: 20 });
    expect(p.total).toBe(p.people.length);
    for (const row of p.people) {
      const w = await get(mgrA, { person_id: row.id });
      expect(row.planned_min).toBe(w.total_planned_min);
      expect(row.capacity_min).toBe(w.days.reduce((n, d) => n + d.capacity_min, 0));
      // the heat map days are the very days of the person's Workload, and the overloaded ones are the ones counted
      expect(row.days).toEqual(w.days.map((d) => ({ date: d.date, planned_minutes: d.planned_min, capacity_minutes: d.capacity_min, overloaded: d.overloaded })));
      expect(row.days.filter((d) => d.overloaded).length).toBe(row.overloaded_days);
    }
    const two = (await mgrA("workspace.workload.staff", { from: monday, days: 7, page: 2 })) as { total: number; people: unknown[] };
    expect(two.people).toEqual([]);
    expect(two.total).toBe(p.total);
  });
});

describe("overload and suggestions", () => {
  it("who answered \"no\" counts for nothing: accepted, tentative, no answer and my own count; declined does not; a Workhub meeting made from (or written to) a Google event I declined is left out; one that is both counts once and is listed once", async () => {
    const tue = addDays(monday, 1);
    const ev = async (id: string, from: string, to: string, resp: string | null) => db().execute(sql`INSERT INTO ws_calendar_events (id, user_id, calendar_id, event_id, title, starts_at, ends_at, all_day, busy, self_response) /*scope:system*/ VALUES
      (${newId()}::uuid, ${A1()}::uuid, 'c', ${id}, ${"Sự kiện " + id}, ${at(tue, from).toISOString()}::timestamptz, ${at(tue, to).toISOString()}::timestamptz, false, true, ${resp})`);
    await ev("acc", "09:00", "09:30", "accepted");
    await ev("ten", "09:30", "10:00", "tentative");
    await ev("nee", "10:00", "10:30", "needsAction");
    await ev("own", "10:30", "11:00", null); // a meeting I made myself, no guests
    await ev("dec", "11:00", "11:30", "declined");
    let w = await get(userA1);
    expect(w.days[1]!.meeting_min).toBe(120); // four of 30 minutes, the declined one not
    expect(w.days[1]!.meetings.map((m) => m.name).sort()).toEqual(["Sự kiện acc", "Sự kiện nee", "Sự kiện own", "Sự kiện ten"]);
    // a Workhub meeting made from the declined event (source_ref = the event id): not counted, not listed
    const fromDeclined = await task({ name: "Họp từ sự kiện đã từ chối", kind: "meeting", start: at(tue, "11:00"), end: at(tue, "11:30"), due: tue });
    await db().execute(sql`UPDATE ws_tasks SET source_ref = 'dec' /*scope:system*/ WHERE id = ${fromDeclined}::uuid`);
    // a Workhub meeting written to Google (ws_task_gcal) whose event I declined there: same
    const written = await task({ name: "Họp đã ghi vào Google", kind: "meeting", start: at(tue, "14:00"), end: at(tue, "15:00"), due: tue });
    await ev("wr", "14:00", "15:00", "declined");
    await db().execute(sql`INSERT INTO ws_task_gcal (id, task_id, user_id, calendar_id, event_id, summary, starts_at, ends_at) /*scope:system*/ VALUES (${newId()}::uuid, ${written}::uuid, ${A1()}::uuid, 'c', 'wr', 'x', ${at(tue, "14:00").toISOString()}::timestamptz, ${at(tue, "15:00").toISOString()}::timestamptz)`);
    w = await get(userA1);
    expect(w.days[1]!.meeting_min).toBe(120);
    expect(w.days[1]!.meetings.some((m) => m.name === "Họp từ sự kiện đã từ chối" || m.name === "Họp đã ghi vào Google")).toBe(false);
    // a Workhub meeting made from an accepted event: counted ONCE (it is also in the Google cache) and listed once
    const both = await task({ name: "Họp vừa là việc vừa là sự kiện", kind: "meeting", start: at(tue, "16:00"), end: at(tue, "17:00"), due: tue });
    await db().execute(sql`UPDATE ws_tasks SET source_ref = 'both' /*scope:system*/ WHERE id = ${both}::uuid`);
    await ev("both", "16:00", "17:00", "accepted");
    w = await get(userA1);
    expect(w.days[1]!.meeting_min).toBe(180);
    expect(w.days[1]!.meetings.filter((m) => m.start === at(tue, "16:00").toISOString())).toHaveLength(1);
    // the list is what is counted: the minutes of the listed meetings (the 30 + 30 + 30 + 30 + 60) = meeting_min when none overlaps
    const sum = w.days[1]!.meetings.reduce((n, m) => n + (new Date(m.end).getTime() - new Date(m.start).getTime()) / 60000, 0);
    expect(sum).toBe(w.days[1]!.meeting_min);
    // a meeting outside the working hours is neither counted nor listed; one that is already over (today) still counts is covered by the unit tests of dayFigures
    await ev("early", "06:30", "07:30", "accepted");
    w = await get(userA1);
    expect(w.days[1]!.meeting_min).toBe(180);
    expect(w.days[1]!.meetings.some((m) => m.name === "Sự kiện early")).toBe(false);
    await db().execute(sql`DELETE FROM ws_task_gcal /*scope:system*/ WHERE user_id = ${A1()}::uuid`);
    await db().execute(sql`DELETE FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${A1()}::uuid AND calendar_id = 'c'`);
  });

  it("tasks + meetings past the capacity make an overloaded day (no margin: 8h05 is over by 5 minutes); the piece to move is the lowest priority (then the smaller), to the earliest day with room, before its deadline, and just enough", async () => {
    const thu = addDays(monday, 3);
    const big = await task({ name: "Việc lớn", est: 240, due: thu, priority: "high" });
    const mid = await task({ name: "Việc vừa", est: 200, due: thu });
    const small = await task({ name: "Việc nhỏ", est: 100, due: thu });
    const w = await get(userA1);
    expect(w.days[3]).toMatchObject({ planned_min: 540, capacity_min: 480, overloaded: true, over_min: 60, fill_pct: 100 });
    expect(w.overloaded_days).toBe(1);
    expect(w.days[3]!.tasks.map((x) => x.id)).toEqual([big, mid, small]); // by priority, then by size
    // 60 over: the High one stays; of the two with no priority the smaller piece (100, enough) moves to Monday, the first day with room
    expect(w.suggestions).toEqual([expect.objectContaining({ task_id: small, from_date: thu, to_date: monday, minutes: 100, plan_start: `${monday}T08:30:00+07:00`, plan_end: `${monday}T10:10:00+07:00` })]);
    expect(w.stuck).toEqual([]);
    // exactly the capacity is not over; 5 minutes more is over by 5 (and with no day over there is nothing to suggest)
    await db().execute(sql`UPDATE ws_tasks SET estimate_min = 140 /*scope:system*/ WHERE id = ${mid}::uuid`);
    const ok = await get(userA1);
    expect(ok.days[3]).toMatchObject({ planned_min: 480, overloaded: false, over_min: 0, free_min: 0 });
    expect(ok.suggestions).toEqual([]);
    await db().execute(sql`UPDATE ws_tasks SET estimate_min = 145 /*scope:system*/ WHERE id = ${mid}::uuid`);
    const five = await get(userA1);
    expect(five.days[3]).toMatchObject({ planned_min: 485, overloaded: true, over_min: 5 });
    expect(five.suggestions).toEqual([]); // 5 minutes over: the chart says over, nothing is suggested for under 15
    await db().execute(sql`UPDATE ws_tasks SET estimate_min = 155 /*scope:system*/ WHERE id = ${mid}::uuid`);
    const fifteen = await get(userA1);
    expect(fifteen.days[3]).toMatchObject({ over_min: 15 });
    expect(fifteen.suggestions).toEqual([expect.objectContaining({ task_id: small, minutes: 100 })]);
  });

  it("a private task is suggested to move only for its owner; the Leader and the Manager looking at the same overloaded day never get it", async () => {
    const thu = addDays(monday, 3);
    const priv = await task({ name: "Việc riêng lớn", priv: true, est: 120, due: thu });
    const pub = await task({ name: "Việc chung", est: 200, due: thu });
    await task({ name: "Việc to chung", est: 260, due: thu });
    const mine = await get(userA1);
    expect(mine.suggestions).toEqual([expect.objectContaining({ task_id: priv, from_date: thu, to_date: monday, minutes: 120, name: "Việc riêng lớn" })]);
    for (const viewer of [leaderA, mgrA]) {
      const w = await get(viewer, { person_id: A1() });
      expect(w.days[3]).toMatchObject({ overloaded: true });
      expect(w.suggestions).toEqual([expect.objectContaining({ task_id: pub, minutes: 200 })]);
      expect(JSON.stringify(w.suggestions)).not.toContain(priv);
      expect(JSON.stringify(w)).not.toContain("Việc riêng lớn");
    }
  });

  it("what may move: not a task with a Lịch làm, not one spread over days; the rest of the excess is ONE stuck line; the move keeps the minutes of the task and ends the excess; a task with Lịch làm and no deadline counts on its day", async () => {
    const tue = addDays(monday, 1);
    const wed = addDays(monday, 2);
    await task({ name: "Khối cả ngày", est: 60, due: tue, start: at(tue, "09:00"), end: at(tue, "18:00") }); // 450 minutes, lunch out
    await task({ name: "Việc rải", est: 400, due: wed }); // 240 on Wednesday, 160 on Tuesday
    const est = await task({ name: "Việc dời được", est: 100, due: tue });
    let w = await get(userA1);
    expect(w.days[1]).toMatchObject({ planned_min: 710, over_min: 230 });
    expect(w.suggestions).toEqual([expect.objectContaining({ task_id: est, from_date: tue, to_date: monday, minutes: 100 })]); // the block and the spread task are never offered
    expect(w.stuck).toEqual([{ date: tue, over_min: 130, reason: "partial", meeting_min: 0 }]);
    const before = hoursOf(w, est).minutes;
    // the person accepts: the Lịch làm the server chose is written as it is, the minutes stay and the day is no longer over by those 100
    const s = w.suggestions[0]!;
    await db().execute(sql`UPDATE ws_tasks SET plan_start = ${s.plan_start}::timestamptz, plan_end = ${s.plan_end}::timestamptz /*scope:system*/ WHERE id = ${est}::uuid`);
    w = await get(userA1);
    expect(hoursOf(w, est).minutes).toBe(before);
    expect(w.days[1]).toMatchObject({ over_min: 130 });
    expect(w.days[0]!.planned_min).toBe(before);
    expect(w.suggestions).toEqual([]);
    expect(w.stuck).toEqual([{ date: tue, over_min: 130, reason: "none", meeting_min: 0 }]);
    // a task with a Lịch làm and NO deadline (dragged from the tray) counts on its day and stays in "Việc chưa có hạn"
    const free = await task({ name: "Việc không hạn có lịch", est: 60, due: null, start: at(addDays(monday, 4), "09:00"), end: at(addDays(monday, 4), "10:30") });
    w = await get(userA1);
    expect(w.days[4]!.planned_min).toBe(90);
    expect(w.unscheduled).toBe(1);
    void free;
  });

  it("a task with no deadline is not planned, only counted; an overdue task is planned on the first day of the range", async () => {
    await task({ name: "Chưa có hạn", due: null });
    const late = await task({ name: "Quá hạn", due: addDays(vn(0), -5), est: 120 });
    const w = await get(userA1);
    expect(w.unscheduled).toBe(1);
    expect(w.overdue).toBe(1);
    expect(w.days[0]!.tasks.find((x) => x.id === late)).toMatchObject({ minutes: 120 });
  });

  it("a big task is spread back from its deadline, at most 4 hours a day", async () => {
    const id = await task({ name: "Dự án lớn", est: 600, due: addDays(monday, 4) });
    const w = await get(userA1);
    expect(w.days.map((d) => d.tasks.find((x) => x.id === id)?.minutes ?? 0)).toEqual([0, 0, 120, 240, 240, 0, 0]);
  });
});

describe("who may look, and what a private task shows", () => {
  it("self; the Leader for their staff, the Manager for the tree; nobody else; the Admin has no Workhub", async () => {
    await task({ name: "Việc của A1" });
    expect((await get(leaderA, { person_id: A1() })).days.length).toBe(7);
    expect((await get(mgrA, { person_id: A1() })).days.length).toBe(7);
    expect((await fails(get(leaderA, { person_id: org.userA2.id }))).code).toBe("not_found"); // not the Leader's team
    expect((await fails(get(userA1, { person_id: org.userA2.id }))).code).toBe("forbidden");
    expect((await fails(get(admin))).code).toBe("forbidden");
    expect((await fails(admin("workspace.workload.config", {}))).code).toBe("forbidden");
    const people = ((await leaderA("workspace.workload.staff", { from: monday, days: 7 })) as { people: { id: string; planned_min: number; capacity_min: number }[] }).people;
    expect(people.map((p) => p.id)).toEqual([A1()]);
    expect(people[0]).toMatchObject({ planned_min: 30, capacity_min: 2400 });
    expect((await fails(userA1("workspace.workload.staff", { days: 7 }))).code).toBe("forbidden");
  });

  it("a private task counts its hours for the owner; the Leader and the Manager only see the hours, never the name", async () => {
    const priv = await task({ name: "Chuyện riêng của A1", priv: true, est: 120, due: addDays(monday, 2) });
    const self = await get(userA1);
    expect(self.days[2]).toMatchObject({ planned_min: 120, private_min: 120 });
    expect(self.days[2]!.tasks).toEqual([expect.objectContaining({ id: priv, name: "Chuyện riêng của A1", private: true })]);
    for (const viewer of [leaderA, mgrA]) {
      const w = await get(viewer, { person_id: A1() });
      expect(w.days[2]).toMatchObject({ planned_min: 120, private_min: 120 });
      expect(w.days[2]!.tasks).toEqual([expect.objectContaining({ id: priv, name: null, private: true })]);
      expect(JSON.stringify(w)).not.toContain("Chuyện riêng");
    }
    // a private task with no deadline is counted as "chưa xử lý" for the owner only through the same number
    await task({ name: "Riêng chưa hạn", priv: true, due: null });
    expect((await get(userA1)).unscheduled).toBe(1);
  });
});

describe("the shift of a person", () => {
  it("the Leader sets it for staff, the Manager for the tree; only a shift of the system list; null goes back to the default", async () => {
    const r = (await leaderA("workspace.workload.shift.set", { user_id: A1(), shift: { start: "09:00", end: "18:30" } })) as { shift: { is_default: boolean } };
    expect(r.shift.is_default).toBe(false);
    expect((await get(userA1)).shift).toEqual({ start: "09:00", end: "18:30", is_default: false });
    expect((await get(userA1)).days[0]!.capacity_min).toBe(480);
    expect((await fails(leaderA("workspace.workload.shift.set", { user_id: A1(), shift: { start: "07:00", end: "16:30" } }))).details.reason).toBe("shift_not_allowed");
    expect((await fails(leaderA("workspace.workload.shift.set", { user_id: org.userA2.id, shift: { start: "09:00", end: "18:30" } }))).code).toBe("forbidden");
    expect((await fails(userA1("workspace.workload.shift.set", { user_id: A1(), shift: { start: "09:00", end: "18:30" } }))).code).toBe("forbidden");
    await mgrA("workspace.workload.shift.set", { user_id: org.userA2.id, shift: { start: "08:00", end: "17:30" } });
    expect(((await userA2("workspace.workload.config", {})) as { my_shift: { start: string } }).my_shift.start).toBe("08:00");
    await mgrA("workspace.workload.shift.set", { user_id: A1(), shift: null });
    expect((await get(userA1)).shift.is_default).toBe(true);
    // the Admin changes the list of shifts: the old one is no longer allowed for new assignments
    await setSetting("workload.shifts", [{ start: "08:30", end: "18:00" }]);
    expect((await fails(leaderA("workspace.workload.shift.set", { user_id: A1(), shift: { start: "09:00", end: "18:30" } }))).details.reason).toBe("shift_not_allowed");
    await setSetting("workload.shifts", [{ start: "08:00", end: "17:30" }, { start: "08:30", end: "18:00" }, { start: "09:00", end: "18:30" }]);
  });

  it("config gives the numbers the web needs", async () => {
    const c = (await userA1("workspace.workload.config", {})) as { lunch: { start: string }; work_days: number[]; shifts: unknown[]; hours: { name: string }[]; params: { capacity_hours: number } };
    expect(c.lunch.start).toBe("12:00");
    expect(c.work_days).toEqual([1, 2, 3, 4, 5]);
    expect(c.shifts.length).toBe(3);
    expect(c.hours.map((h) => h.name)).toContain("Việc khác");
    expect(c.params.capacity_hours).toBe(8);
  });
});

describe("Pomodoro cut", () => {
  it("a Pomodoro ended late is cut to its work minutes; one ended in time and a stopwatch are not", async () => {
    const ago = (id: string, sec: number) => db().execute(sql`UPDATE ws_focus_sessions SET started_at = now() - make_interval(secs => ${sec}) /*scope:system*/ WHERE id = ${id}::uuid`);
    const s = (await userA1("workspace.focus.start", { kind: "pomodoro" })) as { id: string };
    await ago(s.id, 40 * 60); // 40 minutes ago: the page was closed
    const e = (await userA1("workspace.focus.end", {})) as { focus_sec: number; started_at: string; ended_at: string; state: string };
    expect(e).toMatchObject({ state: "ended", focus_sec: 25 * 60 });
    expect(new Date(e.ended_at).getTime() - new Date(e.started_at).getTime()).toBe(25 * 60_000);
    // in time: the real end
    const s2 = (await userA1("workspace.focus.start", { kind: "pomodoro" })) as { id: string };
    await ago(s2.id, 10 * 60);
    expect(((await userA1("workspace.focus.end", {})) as { focus_sec: number }).focus_sec).toBeGreaterThanOrEqual(600);
  });
  it("a stopwatch is never cut, and a paused Pomodoro keeps its closed pauses", async () => {
    const s = (await userA1("workspace.focus.start", { kind: "stopwatch" })) as { id: string };
    await db().execute(sql`UPDATE ws_focus_sessions SET started_at = now() - interval '3 hours' /*scope:system*/ WHERE id = ${s.id}::uuid`);
    expect(((await userA1("workspace.focus.end", {})) as { focus_sec: number }).focus_sec).toBeGreaterThanOrEqual(3 * 3600 - 2);
    const p = (await userA1("workspace.focus.start", { kind: "pomodoro", work_min: 25 })) as { id: string };
    // 50 minutes ago, with a 10 minute pause already closed: active so far is 40 minutes, past the 25
    await db().execute(sql`UPDATE ws_focus_sessions SET started_at = now() - interval '50 minutes', paused_sec = 600 /*scope:system*/ WHERE id = ${p.id}::uuid`);
    const e = (await userA1("workspace.focus.end", {})) as { focus_sec: number; started_at: string; ended_at: string };
    expect(e.focus_sec).toBe(25 * 60);
    expect(new Date(e.ended_at).getTime() - new Date(e.started_at).getTime()).toBe(35 * 60_000);
  });
});

describe("daily warning of an overloaded day", () => {
  it("one notification per person per day, with the same numbers as the Workload; a second run sends nothing", async () => {
    const day = addDays(monday, 1);
    for (const est of [240, 240, 200]) await task({ name: `Việc cùng ngày ${est}`, est, due: day });
    const now = at(addDays(monday, -2), "08:10");
    const n = await runWorkloadWarnings(db(), now);
    expect(n).toBeGreaterThanOrEqual(0);
    // the 7 days seen from `now` reach Monday+1 only when it is within a week: from Saturday before, Monday+1 is 3 days ahead
    const sent = (await db().execute(sql`SELECT count(*)::int AS n FROM notifications /*scope:system*/ WHERE user_id = ${A1()}::uuid AND type = 'workspace.workload.warn'`)).rows[0] as { n: number };
    expect(sent.n).toBe(1);
    expect(await runWorkloadWarnings(db(), now)).toBe(0);
    const w = await get(userA1);
    expect(w.days[1]!.overloaded).toBe(true);
    void vnDate;
  });
});
