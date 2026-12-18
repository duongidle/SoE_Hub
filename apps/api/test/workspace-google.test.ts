import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { AppError } from "@soe/shared";
import { decrypt } from "../src/auth/crypto";
import { as, drainOutbox, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { devHeaders, makeApp, type TestApp } from "./helpers";
import { makeList } from "./workspace-helpers";
import { ensureTreeTemplates } from "../src/modules/deal";
import { workerEmit } from "../src/modules/datahub/template-sync";
import { GoogleRevokedError, setGoogleApi, SCOPES, type DriveMeta, type GoogleApi, type GoogleEvent } from "../src/modules/workspace/google/client";
import { syncAllCalendars } from "../src/modules/workspace/google/calendar";
import { writeFailure } from "../src/modules/workspace/google/client";
import { autoBatch, ensureAuto, stableEventId } from "../src/modules/workspace/google/task-calendar";
import { driveIdOf, driveKindOf } from "../src/modules/workspace/google/drive";
import { linkState, scopesFor } from "../src/modules/workspace/google/link";
import { addDays, isoDow } from "../src/modules/workspace/workload-calc";

/** Stage 10R-A: linking Google per person, the calendar cache, meetings taken off the Workload capacity, "Gắn vào deal", Drive. The Google API is a fake: no network. Invented data only. */
let t: TestApp;
let off: TestApp;
let org: Org;
type Call = ReturnType<typeof as>;
let userA1: Call, userA2: Call, leaderA: Call, mgrA: Call;
let dealsTable = "";
let alpha = "";
let beta = "";

let stampLast = 0;
let seqId = 0;
/** Strictly rising ISO times, like the `updated` of Google. */
const stamp = (): string => new Date((stampLast = Math.max(Date.now(), stampLast + 1))).toISOString();
type Fev = GoogleEvent & { cal?: string };
const state = { events: [] as GoogleEvent[], writes: [] as string[], files: {} as Record<string, DriveMeta>, revoked: false, requestedScopes: [] as string[], revokedTokens: [] as string[], driveDown: false, detailDown: false, limitIn: 0 };
const fake: GoogleApi = {
  authUrl: ({ state: s, scopes, loginHint }) => {
    state.requestedScopes = scopes;
    return `https://accounts.example/auth?state=${s}${loginHint ? `&login_hint=${encodeURIComponent(loginHint)}` : ""}`;
  },
  exchangeCode: async (code) => ({ accessToken: "at-" + code, refreshToken: "rt-secret-1", scope: state.requestedScopes.join(" "), email: "a1@example.com", expiresIn: 3600 }),
  refresh: async () => {
    if (state.revoked) throw new GoogleRevokedError("invalid_grant");
    return { accessToken: "access-1", expiresIn: 3600 };
  },
  revoke: async (tok) => void state.revokedTokens.push(tok),
  listCalendars: async () => [{ id: "primary-a1", summary: "Lịch chính", primary: true, owned: true }, { id: "team", summary: "Team", primary: false, owned: true }],
  listEvents: async (_t, cal) => state.events.filter((e) => !(e as Fev).cal || (e as Fev).cal === cal),
  getEvent: async (_t, cal, id) => (state.events.find((e) => e.id === id && (e as Fev).cal === cal && e.status !== "cancelled") as GoogleEvent | undefined) ?? null,
  createEvent: async (_t, cal, i) => {
    if (state.limitIn > 0 && --state.limitIn === 0) throw new AppError("internal_error", "quá nhịp", { reason: "google_error", status: 429 });
    if (i.id && state.events.some((x) => x.id === i.id && (x as Fev).cal === cal)) throw new AppError("conflict", "exists", { reason: "google_event_exists" });
    const e: Fev = { id: i.id ?? `soe-${++seqId}`, status: "confirmed", summary: i.summary, start: i.start.toISOString(), end: i.end.toISOString(), allDay: false, busy: true, etag: "e1", updated: stamp(), visibility: i.visibility, soeTaskId: i.soeTaskId, cal };
    state.events.push(e);
    state.writes.push(`create ${e.id} ${i.visibility}`);
    return { id: e.id, etag: e.etag!, updated: e.updated!, visibility: e.visibility! };
  },
  patchEvent: async (_t, cal, id, p) => {
    const e = state.events.find((x) => x.id === id && (x as Fev).cal === cal) as Fev | undefined;
    if (!e) return null;
    if (p.summary !== undefined) e.summary = p.summary;
    if (p.start) e.start = p.start.toISOString();
    if (p.end) e.end = p.end.toISOString();
    if (p.visibility) e.visibility = p.visibility;
    e.updated = stamp();
    state.writes.push(`patch ${id}`);
    return { id, etag: "e2", updated: e.updated, visibility: e.visibility ?? null };
  },
  deleteEvent: async (_t, cal, id) => {
    state.events = state.events.filter((x) => !(x.id === id && (x as Fev).cal === cal));
    state.writes.push(`delete ${id}`);
  },
  driveFile: async (_t, id) => {
    if (state.driveDown) throw new Error("down");
    return state.files[id] ?? null;
  },
  // The Lịch menu (10U) has its own test file (calendar-events.test.ts).
  getEventDetail: async (_t, _c, id) => {
    const e = state.events.find((x) => x.id === id);
    return e && !state.detailDown ? ({ id, meetLink: e.meetLink ?? null, status: "confirmed" } as never) : null;
  },
  insertEvent: async () => Promise.reject(new Error("not used")),
  modifyEvent: async () => null,
  removeEvent: async () => undefined,
  respondEvent: async () => null,
  listInstances: async () => [],
  searchDirectory: async () => [],
  listPeerEvents: async () => null,
  freeBusy: async () => [],
  sheetMeta: async () => null,
  sheetRead: async () => [],
  sheetAppend: async () => ({ updatedRange: "" }),
  sheetWrite: async () => {},
};

beforeAll(async () => {
  const google = { GOOGLE_CLIENT_ID: "cid.apps.example", GOOGLE_CLIENT_SECRET: "csecret", GOOGLE_API_KEY: "api-key", GOOGLE_APP_ID: "1234567890" };
  t = await makeApp(google);
  off = await makeApp();
  org = await seedOrg(t);
  setGoogleApi(fake);
  for (const p of [org.userA1, org.userA2, org.leaderA, org.mgrA]) await unlimit(t, p.id);
  userA1 = as(t, org.userA1.id);
  userA2 = as(t, org.userA2.id);
  leaderA = as(t, org.leaderA.id);
  mgrA = as(t, org.mgrA.id);
  await ensureTreeTemplates(t.c.db.db, workerEmit(t.c.db.db), org.mgrA.id);
  await drainOutbox(t);
  dealsTable = (await mgrA("datahub.template.list")).find((x: { name: string }) => x.name === "Deals").master_table_id;
  for (const [name, who] of [["Công ty Alpha", org.userA1.id], ["Công ty Beta", org.userA2.id]] as const) {
    const id = (await mgrA("datahub.row.create", { table_id: dealsTable, data: { "Tên công ty": name, "Loại deal": "POD bán mới", "Start date": "2026-01-05", "Người tham gia": [{ id: who, attrs: { vai_tro: "Leading" } }] } })).id;
    if (name.endsWith("Alpha")) alpha = id;
    else beta = id;
  }
  await drainOutbox(t);
});
afterAll(async () => {
  setGoogleApi(null);
  await t.close();
  await off.close();
});

const db = () => t.c.db.db;
const vn = (n: number) => new Date(Date.now() + 7 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const monday = (() => {
  let d = vn(7);
  while (isoDow(d) !== 1) d = addDays(d, 1);
  return d;
})();
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`).toISOString();
const ev = (id: string, o: Partial<GoogleEvent> & { date?: string; from?: string; to?: string } = {}): GoogleEvent => ({
  id, status: "confirmed", summary: "Họp " + id, start: at(o.date ?? monday, o.from ?? "09:00"), end: at(o.date ?? monday, o.to ?? "10:00"), allDay: false, busy: true, ...o,
});
const inject = (url: string, who: string) => t.app.inject({ method: "GET", url, headers: devHeaders(who) });
const stateOf = (url: string) => new URL(url).searchParams.get("state")!;

/** Connects a person through the real callback route: start, then the redirect Google would send. */
async function connect(who: Call, userId: string, o: { calendar?: boolean; drive?: boolean } = {}) {
  const { url } = await who("workspace.google.connect", { calendar: o.calendar ?? true, drive: o.drive ?? false });
  const r = await inject(`/api/google/link/callback?code=abc&state=${encodeURIComponent(stateOf(url))}`, userId);
  return r.headers.location as string;
}
const workload = (who: Call, o: Record<string, unknown> = {}) => who("workspace.workload.get", { from: monday, days: 7, ...o });
const mondayOf = (w: { days: { date: string; capacity_min: number; meeting_min: number; meetings: { name: string | null; source: string }[] }[] }, d = monday) => w.days.find((x) => x.date === d)!;

describe("not configured", () => {
  it("every command says so clearly and the status lets the web hide the buttons", async () => {
    const who = as(off, org.userA1.id);
    expect(await who("workspace.google.status")).toMatchObject({ configured: false, picker_configured: false, linked: false });
    expect((await fails(who("workspace.google.connect", { calendar: true }))).details.reason).toBe("google_not_configured");
    expect((await fails(who("workspace.google.calendars"))).details.reason).toBe("google_not_configured");
    expect(await who("workspace.google.drive.resolve", { url: "https://drive.google.com/file/d/abcdefghijk1234/view" })).toMatchObject({ resolved: false, name: null });
  });
});

describe("linking", () => {
  it("the auth URL carries the SoE email as login_hint, only a hint", async () => {
    const email = ((await db().execute(sql`SELECT email FROM users /*scope:system*/ WHERE id = ${org.userA1.id}::uuid`)).rows[0] as { email: string }).email;
    const { url } = await userA1("workspace.google.connect", { calendar: true });
    expect(new URL(url).searchParams.get("login_hint")).toBe(email);
  });

  it("the token is stored encrypted and the callback only links the person who started", async () => {
    expect(await userA1("workspace.google.status")).toMatchObject({ configured: true, picker_configured: true, linked: false });
    const { url } = await userA1("workspace.google.connect", { calendar: true, drive: true });
    expect(state.requestedScopes).toEqual(expect.arrayContaining([SCOPES.calendar, SCOPES.driveFile, SCOPES.driveMeta]));
    const s = encodeURIComponent(stateOf(url));
    // somebody else opening the link links nothing
    const other = await inject(`/api/google/link/callback?code=abc&state=${s}`, org.userA2.id);
    expect(other.headers.location).toContain("google_loi=");
    expect((await userA2("workspace.google.status")).linked).toBe(false);
    // a state that was changed is refused
    expect((await inject(`/api/google/link/callback?code=abc&state=${s}x`, org.userA1.id)).headers.location).toContain("google_loi=");
    const ok = await inject(`/api/google/link/callback?code=abc&state=${s}`, org.userA1.id);
    expect(ok.headers.location).toBe("/cai-dat?google=ok");
    expect(await userA1("workspace.google.status")).toMatchObject({ linked: true, email: "a1@example.com", calendar_on: true, drive_on: true, status: "ok" });
    const row = (await db().execute(sql`SELECT refresh_token_enc FROM ws_google_links /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`)).rows[0] as { refresh_token_enc: string };
    expect(row.refresh_token_enc).not.toContain("rt-secret-1");
    expect(decrypt(t.c.config.AUTH_SECRET, row.refresh_token_enc)).toBe("rt-secret-1");
    expect((await userA1("workspace.google.calendars")).items.map((c: { id: string }) => c.id)).toEqual(["primary-a1", "team"]);
    // turning Calendar on without the scope is refused
    await connect(userA2, org.userA2.id, { calendar: false, drive: true });
    expect((await fails(userA2("workspace.google.update", { calendar_on: true }))).details.reason).toBe("google_scope_missing");
  });

  it("a refusal from Google or a missing session sends the person back with a message", async () => {
    const { url } = await userA2("workspace.google.connect", { calendar: true });
    const r = await inject(`/api/google/link/callback?error=access_denied&state=${encodeURIComponent(stateOf(url))}`, org.userA2.id);
    expect(r.headers.location).toContain("google_loi=");
    const anon = await t.app.inject({ method: "GET", url: "/api/google/link/callback?code=x&state=y" });
    expect(anon.statusCode).toBe(302);
  });
});

describe("calendar cache and Workload", () => {
  it("keeps hours, title and busy only; a free event, a cancelled one and a removed one are not counted; two at the same time count once", async () => {
    state.events = [
      ev("m1"),
      ev("m2", { from: "09:30", to: "10:30" }),
      ev("free", { from: "14:00", to: "15:00", busy: false }),
      ev("gone", { from: "16:00", to: "17:00", status: "cancelled" }),
    ];
    const s = await userA1("workspace.google.sync");
    expect(s).toEqual({ events: 3, calendars: 1 });
    const cols = (await db().execute(sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'ws_calendar_events'`)).rows.map((r) => (r as { column_name: string }).column_name);
    expect(cols).not.toContain("description");
    expect(cols).not.toContain("attendees");
    const w = await workload(userA1);
    expect(w.calendar_linked).toBe(true);
    // 09:00-10:30 once: 90 minutes, off the 8 hours
    expect(mondayOf(w)).toMatchObject({ meeting_min: 90, capacity_min: 480, free_min: 480 - 90 });
    expect(mondayOf(w).meetings.map((m) => [m.name, m.source])).toEqual([["Họp m1", "google"], ["Họp m2", "google"], ["Họp free", "google"]].slice(0, 2));
    // a meeting of Workhub at the same time adds nothing
    await userA1("workspace.task.create", { name: "Họp nội bộ", kind: "meeting", assignee_id: org.userA1.id, plan_start: at(monday, "09:15"), plan_end: at(monday, "10:00") });
    expect(mondayOf(await workload(userA1)).meeting_min).toBe(90);
    // an event removed on Google's side leaves the cache at the next sync
    state.events = [ev("m1")];
    await userA1("workspace.google.sync");
    expect(mondayOf(await workload(userA1)).meeting_min).toBe(60);
  });

  it("an all-day event takes the whole working window of its day", async () => {
    const tue = addDays(monday, 1);
    state.events = [ev("m1"), { id: "off", status: "confirmed", summary: "Nghỉ phép", start: tue, end: addDays(tue, 1), allDay: true, busy: true }];
    await userA1("workspace.google.sync");
    const w = await workload(userA1);
    expect(mondayOf(w, tue)).toMatchObject({ capacity_min: 480, meeting_min: 480, free_min: 0 });
  });

  it("the person sees titles; a Leader or Manager sees only the hours; an unlinked person is told so", async () => {
    const mine = mondayOf(await workload(userA1));
    expect(mine.meetings.map((m) => m.name)).toContain("Họp m1");
    const seen = await workload(leaderA, { person_id: org.userA1.id });
    expect(seen.calendar_linked).toBeNull();
    expect(mondayOf(seen).meeting_min).toBe(60);
    expect(JSON.stringify(seen)).not.toContain("Họp m1");
    expect((await workload(mgrA, { person_id: org.userA1.id })).days.flatMap((d: { meetings: { name: string | null }[] }) => d.meetings.map((m) => m.name)).every((n: string | null) => n === null)).toBe(true);
    expect(await userA1("workspace.google.event.list", { from: monday, to: monday })).toMatchObject({ linked: true });
    const none = await workload(userA2);
    expect(none.calendar_linked).toBe(false);
    expect(mondayOf(none).meeting_min).toBe(0);
    expect(await userA2("workspace.google.event.list", { from: monday, to: monday })).toEqual({ linked: false, items: [] });
  });

  it("the job syncs everyone who linked, one failing person does not stop the others, and a refused token is marked revoked", async () => {
    await connect(userA2, org.userA2.id, { calendar: true });
    const log = { warn: () => undefined, info: () => undefined } as never;
    state.events = [ev("only-a2", { date: addDays(monday, 2) })];
    expect(await syncAllCalendars(db(), t.c.config, log)).toBe(2);
    state.revoked = true;
    // the access token of A1 is cached; clear it by disconnecting nobody: a fresh person fails first time
    await db().execute(sql`UPDATE ws_google_links SET status = 'ok' /*scope:system*/ WHERE user_id = ${org.userA2.id}::uuid`);
    const { accessTokenFor } = await import("../src/modules/workspace/google/link");
    await expect(accessTokenFor(db(), t.c.config, org.userA2.id, Date.now() + 2 * 3600_000)).rejects.toMatchObject({ details: { reason: "google_revoked" } });
    expect((await userA2("workspace.google.status")).status).toBe("revoked");
    state.revoked = false;
  });

  it("disconnecting deletes the token and the cached events", async () => {
    await userA2("workspace.google.disconnect");
    expect(await userA2("workspace.google.status")).toMatchObject({ linked: false });
    expect((await db().execute(sql`SELECT 1 FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${org.userA2.id}::uuid`)).rows).toHaveLength(0);
    expect((await db().execute(sql`SELECT 1 FROM ws_google_links /*scope:system*/ WHERE user_id = ${org.userA2.id}::uuid`)).rows).toHaveLength(0);
    expect(state.revokedTokens).toContain("rt-secret-1");
  });
});

describe("Link họp từ Google Meet", () => {
  const taskOf = async (id: string) => (await userA1("workspace.task.get", { id })) as { meeting: { link?: string; guest?: string } | null };
  it("\"Gắn vào deal\" copies the Meet link; no link or an unreadable event leaves it empty; the sync fills it later", async () => {
    state.events = [ev("ml1", { summary: "Họp có link", meetLink: "https://meet.google.com/aaa-bbbb-ccc" }), ev("ml2", { summary: "Họp không link" }), ev("ml3", { summary: "Họp đọc lỗi", meetLink: "https://meet.google.com/zzz-yyyy-xxx" })];
    await userA1("workspace.google.sync");
    const items = (await userA1("workspace.google.event.list", { from: monday, to: monday })).items as { id: string; title: string }[];
    const idOf = (t: string) => items.find((x) => x.title === t)!.id;
    const a = await userA1("workspace.google.event.to_meeting", { event_id: idOf("Họp có link"), row_table_id: dealsTable, row_id: alpha });
    expect((await taskOf(a.id)).meeting?.link).toBe("https://meet.google.com/aaa-bbbb-ccc");
    const b = await userA1("workspace.google.event.to_meeting", { event_id: idOf("Họp không link"), row_table_id: dealsTable, row_id: alpha });
    expect((await taskOf(b.id)).meeting?.link ?? "").toBe("");
    state.detailDown = true;
    const c = await userA1("workspace.google.event.to_meeting", { event_id: idOf("Họp đọc lỗi"), row_table_id: dealsTable, row_id: alpha });
    state.detailDown = false;
    expect((await taskOf(c.id)).meeting?.link ?? "").toBe("");
    await userA1("workspace.google.sync");
    expect((await taskOf(c.id)).meeting?.link).toBe("https://meet.google.com/zzz-yyyy-xxx");
  });
  it("sync fills an empty link when the event gets one later; never overwrites a typed link; does not refill after the person deleted it", async () => {
    state.events = [ev("ml4", { summary: "Họp sau có link" }), ev("ml5", { summary: "Họp gõ tay" }), ev("ml6", { summary: "Họp xoá link" })];
    await userA1("workspace.google.sync");
    const items = (await userA1("workspace.google.event.list", { from: monday, to: monday })).items as { id: string; title: string }[];
    const mk = async (t: string) => (await userA1("workspace.google.event.to_meeting", { event_id: items.find((x) => x.title === t)!.id, row_table_id: dealsTable, row_id: alpha })).id as string;
    const [t4, t5, t6] = [await mk("Họp sau có link"), await mk("Họp gõ tay"), await mk("Họp xoá link")];
    await userA1("workspace.task.update", { id: t5, version: (await userA1("workspace.task.get", { id: t5 })).version, meeting: { link: "https://zoom.example/typed" } });
    for (const e of state.events) { e.meetLink = "https://meet.google.com/" + e.id; e.updated = stamp(); }
    await userA1("workspace.google.sync");
    expect((await taskOf(t4)).meeting?.link).toBe("https://meet.google.com/ml4");
    expect((await taskOf(t5)).meeting?.link).toBe("https://zoom.example/typed");
    expect((await taskOf(t6)).meeting?.link).toBe("https://meet.google.com/ml6");
    await userA1("workspace.task.update", { id: t6, version: (await userA1("workspace.task.get", { id: t6 })).version, meeting: { link: "" } });
    await userA1("workspace.google.sync");
    expect((await taskOf(t6)).meeting?.link ?? "").toBe("");
  });
});

describe("Gắn vào deal", () => {
  it("makes a meeting task with the hours and name of the event, attached to a deal the person sees; once per event; no deal of somebody else", async () => {
    state.events = [ev("m1", { summary: "Họp khách Alpha" })];
    await userA1("workspace.google.sync");
    const e = (await userA1("workspace.google.event.list", { from: monday, to: monday })).items[0];
    expect((await fails(userA1("workspace.google.event.to_meeting", { event_id: e.id, row_table_id: dealsTable, row_id: beta }))).code).toBe("not_found");
    const m = await userA1("workspace.google.event.to_meeting", { event_id: e.id, row_table_id: dealsTable, row_id: alpha });
    expect(m).toMatchObject({ name: "Họp khách Alpha", kind: "meeting", row_id: alpha, plan_start: e.start, plan_end: e.end, source_module: "google_calendar" });
    expect((await userA1("workspace.google.event.to_meeting", { event_id: e.id, row_table_id: dealsTable, row_id: alpha })).id).toBe(m.id);
    // somebody else's event
    expect((await fails(userA2("workspace.google.event.to_meeting", { event_id: e.id, row_table_id: dealsTable, row_id: beta }))).code).toBe("not_found");
    // the meeting and the event are the same hour: it counts once
    expect(mondayOf(await workload(userA1)).meeting_min).toBe(60);
  });
});

describe("10T: ghi việc vào Google Calendar", () => {
  const evOf = (taskId: string) => state.events.find((e) => e.soeTaskId === taskId) as Fev | undefined;
  const tie = async (taskId: string, userId = org.userA1.id) => ((await db().execute(sql`SELECT * FROM ws_task_gcal /*scope:system*/ WHERE task_id = ${taskId}::uuid AND user_id = ${userId}::uuid`)).rows[0] as Record<string, unknown> | undefined);
  const meeting = (who: Call, name: string, o: Record<string, unknown> = {}) => who("workspace.task.create", { name, kind: "meeting", assignee_id: org.userA1.id, plan_start: at(monday, "11:00"), plan_end: at(monday, "12:00"), ...o });
  const sync = async () => void (await userA1("workspace.google.sync"));
  const resetCalendar = () => {
    state.events = [];
    state.writes = [];
  };

  it("calendar list grant: asked with Calendar, missing means needs_reconsent, old calendar.readonly counts", () => {
    expect(scopesFor({ calendar: true, drive: false })).toContain(SCOPES.calendarList);
    expect(scopesFor({ calendar: false, drive: true })).not.toContain(SCOPES.calendarList);
    const base = [SCOPES.calendar, SCOPES.directoryRead, SCOPES.calendarFreebusy];
    expect(linkState({ status: "ok", scopes: base })).toBe("needs_reconsent");
    expect(linkState({ status: "ok", scopes: [...base, SCOPES.calendarList] })).toBe("ok");
    expect(linkState({ status: "ok", scopes: [...base, SCOPES.calendarReadonly] })).toBe("ok");
  });

  it("needs a link with the write grant: not linked, old read-only grant (needs_reconsent), then ok", async () => {
    resetCalendar();
    const t1 = await meeting(userA2, "Họp thử quyền", { assignee_id: org.userA2.id });
    // A2 is not linked
    expect(await userA2("workspace.task.gcal.get", { id: t1.id })).toMatchObject({ linked: false, can_write: false, blocked: "not_linked" });
    expect((await fails(userA2("workspace.task.gcal.write", { id: t1.id, visibility: "private" }))).details.reason).toBe("google_not_linked");
    // A1 linked with the old grant only
    const scopes = (await db().execute(sql`SELECT scopes FROM ws_google_links /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`)).rows[0] as { scopes: string[] };
    await db().execute(sql`UPDATE ws_google_links SET scopes = ${`{${SCOPES.calendarReadonly}}`}::text[] /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`);
    const t2 = await meeting(userA1, "Họp quyền cũ");
    expect(await userA1("workspace.google.status")).toMatchObject({ status: "needs_reconsent", calendar_write: false, calendar_on: true });
    expect(await userA1("workspace.task.gcal.get", { id: t2.id })).toMatchObject({ can_write: false, blocked: "needs_reconsent" });
    expect((await fails(userA1("workspace.task.gcal.write", { id: t2.id, visibility: "default" }))).details.reason).toBe("google_needs_reconsent");
    // reading the calendar still works with the old grant
    await sync();
    await db().execute(sql`UPDATE ws_google_links SET scopes = ${`{${scopes.scopes.join(",")}}`}::text[] /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`);
    expect(await userA1("workspace.google.status")).toMatchObject({ status: "ok", calendar_write: true });
    expect(state.requestedScopes).toContain(SCOPES.calendar);
    expect(state.requestedScopes).not.toContain(SCOPES.calendarReadonly);
    expect(state.writes).toEqual([]);
  });

  it("writes a task as private or default; a second call makes no second event; the display and the calendar can change; one can remove it", async () => {
    resetCalendar();
    const m = await meeting(userA1, "Họp khách Gamma");
    const w1 = await userA1("workspace.task.gcal.write", { id: m.id, visibility: "private" });
    expect(w1).toMatchObject({ linked: true, visibility: "private", calendar_id: "primary-a1", can_write: true, blocked: null });
    expect(evOf(m.id)).toMatchObject({ summary: "Họp khách Gamma", visibility: "private", start: at(monday, "11:00"), end: at(monday, "12:00"), cal: "primary-a1" });
    expect(state.writes).toHaveLength(1);
    // the same call again changes nothing
    await userA1("workspace.task.gcal.write", { id: m.id, visibility: "private" });
    expect(state.writes).toHaveLength(1);
    // default display
    expect(await userA1("workspace.task.gcal.write", { id: m.id, visibility: "default" })).toMatchObject({ visibility: "default" });
    expect(evOf(m.id)!.visibility).toBe("default");
    expect(await userA1("workspace.task.gcal.visibility", { id: m.id, visibility: "private" })).toMatchObject({ visibility: "private" });
    expect(evOf(m.id)!.visibility).toBe("private");
    expect(state.events.filter((e) => e.soeTaskId === m.id)).toHaveLength(1);
    // another calendar: the event moves there
    const moved = await userA1("workspace.task.gcal.write", { id: m.id, visibility: "private", calendar_id: "team" });
    expect(moved.calendar_id).toBe("team");
    expect(state.events.filter((e) => e.soeTaskId === m.id).map((e) => (e as Fev).cal)).toEqual(["team"]);
    // remove: the event and the tie go; again is a no-op
    expect(await userA1("workspace.task.gcal.remove", { id: m.id })).toMatchObject({ linked: false });
    expect(evOf(m.id)).toBeUndefined();
    expect(await tie(m.id)).toBeUndefined();
    expect(await userA1("workspace.task.gcal.remove", { id: m.id })).toMatchObject({ linked: false });
    expect((await fails(userA1("workspace.task.gcal.visibility", { id: m.id, visibility: "default" }))).details.reason).toBe("gcal_not_linked");
  });

  it("only a task with hours, that is open and that the person sees", async () => {
    resetCalendar();
    const plain = await userA1("workspace.task.create", { name: "Việc không giờ", assignee_id: org.userA1.id, due_date: addDays(monday, 2) });
    expect(await userA1("workspace.task.gcal.get", { id: plain.id })).toMatchObject({ can_write: false, blocked: "no_time" });
    expect((await fails(userA1("workspace.task.gcal.write", { id: plain.id, visibility: "default" }))).details.reason).toBe("gcal_task_no_time");
    // a deadline with a time and a Lịch làm both count
    const due = await userA1("workspace.task.create", { name: "Hạn có giờ", assignee_id: org.userA1.id, due_date: addDays(monday, 2), due_time: "15:00" });
    await userA1("workspace.task.gcal.write", { id: due.id, visibility: "default" });
    expect(evOf(due.id)).toMatchObject({ start: at(addDays(monday, 2), "15:00"), end: at(addDays(monday, 2), "15:30") });
    const planned = await userA1("workspace.task.create", { name: "Có Lịch làm", assignee_id: org.userA1.id, due_date: addDays(monday, 3), plan_start: at(monday, "13:00"), plan_end: at(monday, "14:30") });
    await userA1("workspace.task.gcal.write", { id: planned.id, visibility: "default" });
    expect(evOf(planned.id)).toMatchObject({ start: at(monday, "13:00"), end: at(monday, "14:30") });
    // a task of somebody else (not seen) and a closed one
    expect((await fails(userA2("workspace.task.gcal.write", { id: planned.id, visibility: "default" }))).code).toBe("not_found");
    const done = await meeting(userA1, "Họp đã đóng");
    await userA1("workspace.task.complete", { id: done.id });
    expect((await fails(userA1("workspace.task.gcal.write", { id: done.id, visibility: "default" }))).details.reason).toBe("task_closed");
    await userA1("workspace.task.gcal.remove", { id: due.id });
    await userA1("workspace.task.gcal.remove", { id: planned.id });
  });

  it("Workhub to Google: a new name, new hours and a cancel reach the event", async () => {
    resetCalendar();
    const m = await meeting(userA1, "Họp Delta");
    await userA1("workspace.task.gcal.write", { id: m.id, visibility: "default" });
    await userA1("workspace.task.update", { id: m.id, version: m.version, name: "Họp Delta (dời)", plan_start: at(monday, "14:00"), plan_end: at(monday, "15:00") });
    await drainOutbox(t);
    expect(evOf(m.id)).toMatchObject({ summary: "Họp Delta (dời)", start: at(monday, "14:00"), end: at(monday, "15:00") });
    expect(state.writes.filter((x) => x.startsWith("patch"))).toHaveLength(1);
    await drainOutbox(t);
    expect(state.writes.filter((x) => x.startsWith("patch"))).toHaveLength(1);
    const cur = await userA1("workspace.task.get", { id: m.id });
    await userA1("workspace.task.cancel", { id: m.id, version: cur.version, reason: "Khách huỷ" });
    await drainOutbox(t);
    expect(evOf(m.id)).toBeUndefined();
    expect(await tie(m.id)).toBeUndefined();
  });

  it("Google to Workhub: dragging the event changes the hours of the task, once; it is not a [M] block and the capacity is not cut twice", async () => {
    resetCalendar();
    const m = await meeting(userA1, "Họp Epsilon");
    await userA1("workspace.task.gcal.write", { id: m.id, visibility: "private" });
    await sync();
    expect((await db().execute(sql`SELECT 1 FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid AND title = 'Họp Epsilon'`)).rows).toHaveLength(0);
    expect(mondayOf(await workload(userA1)).meetings.filter((x) => x.name === "Họp Epsilon").map((x) => x.source)).toEqual(["task"]);
    // dragged to 16:00-17:30 in Google
    const e = evOf(m.id)!;
    e.start = at(monday, "16:00");
    e.end = at(monday, "17:30");
    e.updated = stamp();
    await sync();
    const got = await userA1("workspace.task.get", { id: m.id });
    expect(got).toMatchObject({ plan_start: at(monday, "16:00"), plan_end: at(monday, "17:30") });
    expect(got.version).toBeGreaterThan(m.version);
    expect(await tie(m.id)).toMatchObject({ last_error: null });
    const writes = state.writes.length;
    await drainOutbox(t);
    await sync();
    expect(state.writes.length).toBe(writes); // the change that came from Google is not sent back
    expect(mondayOf(await workload(userA1)).meetings.filter((x) => x.name === "Họp Epsilon")).toHaveLength(1);
    // a visibility changed in Google is kept
    e.visibility = "default";
    e.updated = stamp();
    await sync();
    expect((await tie(m.id))!.visibility).toBe("default");
    await userA1("workspace.task.gcal.remove", { id: m.id });
  });

  it("the later edit wins: a Workhub edit made after the Google one puts its hours back on the event", async () => {
    resetCalendar();
    const m = await meeting(userA1, "Họp Zeta");
    await userA1("workspace.task.gcal.write", { id: m.id, visibility: "default" });
    const e = evOf(m.id)!;
    e.start = at(monday, "08:00");
    e.end = at(monday, "08:30");
    e.updated = stamp();
    await new Promise((r) => setTimeout(r, 30));
    // the Workhub edit comes later and the outbox has not delivered it yet when the sync runs
    await userA1("workspace.task.update", { id: m.id, version: m.version, plan_start: at(monday, "09:00"), plan_end: at(monday, "09:30") });
    await sync();
    expect(await userA1("workspace.task.get", { id: m.id })).toMatchObject({ plan_start: at(monday, "09:00"), plan_end: at(monday, "09:30") });
    expect(evOf(m.id)).toMatchObject({ start: at(monday, "09:00"), end: at(monday, "09:30") });
    await userA1("workspace.task.gcal.remove", { id: m.id });
  });

  it("an event deleted in Google ends the tie and leaves the task; an event moved out of the sync window is found by id", async () => {
    resetCalendar();
    const m = await meeting(userA1, "Họp Eta");
    await userA1("workspace.task.gcal.write", { id: m.id, visibility: "default" });
    const far = await meeting(userA1, "Họp xa", { plan_start: at(addDays(monday, 2), "10:00"), plan_end: at(addDays(monday, 2), "11:00") });
    await userA1("workspace.task.gcal.write", { id: far.id, visibility: "default" });
    // Google no longer lists the second one in the window, but it exists
    const kept = evOf(far.id)!;
    state.events = state.events.filter((x) => x.soeTaskId !== m.id);
    state.events = state.events.filter((x) => x.id !== kept.id);
    const real = fake.getEvent;
    fake.getEvent = async (tk, cal, id) => (id === kept.id ? kept : real(tk, cal, id));
    await sync();
    fake.getEvent = real;
    expect(await tie(m.id)).toBeUndefined();
    expect(await userA1("workspace.task.get", { id: m.id })).toMatchObject({ status: "todo", plan_start: at(monday, "11:00") });
    expect(await tie(far.id)).toBeTruthy();
    state.events.push(kept);
    await userA1("workspace.task.gcal.remove", { id: far.id });
  });

  it("an edit in Google that the person may not make is refused and the event is put back; a person who cannot see the task any more loses the event", async () => {
    resetCalendar();
    await connect(userA2, org.userA2.id, { calendar: true });
    // A1 gives A2 a task with a deadline time: the receiver may not change the deadline
    const task = await userA1("workspace.task.create", { name: "Việc hạn giờ của A2", assignee_id: org.userA2.id, due_date: addDays(monday, 1), due_time: "10:00" });
    await userA2("workspace.task.gcal.write", { id: task.id, visibility: "private" });
    const e = evOf(task.id)!;
    expect(e).toMatchObject({ start: at(addDays(monday, 1), "10:00") });
    e.start = at(addDays(monday, 1), "11:00");
    e.end = at(addDays(monday, 1), "11:30");
    e.updated = stamp();
    await userA2("workspace.google.sync");
    expect(await userA1("workspace.task.get", { id: task.id })).toMatchObject({ due_date: addDays(monday, 1), due_at: at(addDays(monday, 1), "10:00") });
    expect(evOf(task.id)).toMatchObject({ start: at(addDays(monday, 1), "10:00"), end: at(addDays(monday, 1), "10:30") });
    expect((await tie(task.id, org.userA2.id))!.last_error).toContain("không đổi được giờ");
    // told once: a second drag the same day does not tell again
    const refused = async (): Promise<number> => JSON.stringify(await userA2("notification.list", {})).split("workspace.google.time_refused").length - 1;
    const first = await refused();
    expect(first).toBe(1);
    const e2 = evOf(task.id)!;
    e2.start = at(addDays(monday, 1), "12:00");
    e2.end = at(addDays(monday, 1), "12:30");
    e2.updated = stamp();
    await userA2("workspace.google.sync");
    expect(await refused()).toBe(1);
    // moved to somebody who is not A2: A2 does not see it any more and the event goes
    const cur = await userA1("workspace.task.get", { id: task.id });
    await userA1("workspace.task.update", { id: task.id, version: cur.version, assignee_id: org.userA1.id });
    await drainOutbox(t);
    const seen = await userA2("workspace.task.get", { id: task.id }).then(() => true, () => false);
    expect(seen).toBe(false);
    expect(evOf(task.id)).toBeUndefined();
    expect(await tie(task.id, org.userA2.id)).toBeUndefined();
    await userA2("workspace.google.disconnect");
  });

  it("a revoked Google grant is told to the person, kept on the tie, and does not make the outbox retry for ever", async () => {
    resetCalendar();
    const m = await meeting(userA1, "Họp Theta");
    await userA1("workspace.task.gcal.write", { id: m.id, visibility: "default" });
    state.revoked = true;
    const { accessTokenFor } = await import("../src/modules/workspace/google/link");
    await expect(accessTokenFor(db(), t.c.config, org.userA1.id, Date.now() + 2 * 3600_000)).rejects.toMatchObject({ details: { reason: "google_revoked" } });
    await userA1("workspace.task.update", { id: m.id, version: m.version, plan_start: at(monday, "15:00"), plan_end: at(monday, "16:00") });
    await drainOutbox(t);
    expect((await tie(m.id))!.last_error).toContain("thu hồi");
    expect(JSON.stringify(await userA1("notification.list", {}))).toContain("workspace.google.revoked");
    expect((await db().execute(sql`SELECT 1 FROM outbox /*scope:system*/ WHERE status IN ('pending', 'dead') AND event LIKE 'ws.task.%'`)).rows).toHaveLength(0);
    state.revoked = false;
    // connecting again restores the link and the next change reaches Google
    await connect(userA1, org.userA1.id, { calendar: true, drive: true });
    const cur = await userA1("workspace.task.get", { id: m.id });
    await userA1("workspace.task.update", { id: m.id, version: cur.version, name: "Họp Theta (lại)" });
    await drainOutbox(t);
    expect(evOf(m.id)).toMatchObject({ summary: "Họp Theta (lại)" });
    await userA1("workspace.task.gcal.remove", { id: m.id });
  });
});

describe("10V: đồng bộ Workhub vào Google Calendar", () => {
  const evOf = (taskId: string) => state.events.find((e) => e.soeTaskId === taskId) as Fev | undefined;
  const evCount = (taskId: string) => state.events.filter((e) => e.soeTaskId === taskId).length;
  const tie = async (taskId: string, userId = org.userA1.id) => ((await db().execute(sql`SELECT * FROM ws_task_gcal /*scope:system*/ WHERE task_id = ${taskId}::uuid AND user_id = ${userId}::uuid`)).rows[0] as Record<string, unknown> | undefined);
  const skipped = async (taskId: string) => (await db().execute(sql`SELECT 1 FROM ws_task_gcal_skip /*scope:system*/ WHERE task_id = ${taskId}::uuid AND user_id = ${org.userA1.id}::uuid`)).rows.length > 0;
  const mk = (name: string, o: Record<string, unknown> = {}) => userA1("workspace.task.create", { name, assignee_id: org.userA1.id, plan_start: at(monday, "09:00"), plan_end: at(monday, "10:00"), ...o });
  const drain = async () => { await drainOutbox(t); await drainOutbox(t); };
  const reset = () => { state.events = []; state.writes = []; };
  const fresh = async (id: string) => userA1("workspace.task.get", { id });

  it("only with the write grant; off by default; the calendar must be the person's own", async () => {
    expect(await userA1("workspace.google.status")).toMatchObject({ tasks_auto: false, tasks_auto_calendar_id: null, tasks_auto_visibility: "private" });
    const scopes = (await db().execute(sql`SELECT scopes FROM ws_google_links /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`)).rows[0] as { scopes: string[] };
    await db().execute(sql`UPDATE ws_google_links SET scopes = ${`{${SCOPES.calendarReadonly}}`}::text[] /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`);
    const e = await fails(userA1("workspace.google.update", { tasks_auto: true }));
    expect(e.details).toMatchObject({ reason: "google_scope_missing", scope: "calendar_write" });
    await db().execute(sql`UPDATE ws_google_links SET scopes = ${`{${scopes.scopes.join(",")}}`}::text[] /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`);
    expect((await fails(userA1("workspace.google.update", { tasks_auto: true, tasks_auto_calendar_id: "someone-else" }))).details.reason).toBe("google_calendar_not_owned");
    expect(await userA1("workspace.google.status")).toMatchObject({ tasks_auto: false });
    expect((await fails(userA2("workspace.google.update", { tasks_auto: true }))).details.reason).toBe("google_not_linked");
  });

  it("turning it on writes the qualifying tasks in the background, once, and leaves the rest alone", async () => {
    reset();
    const planned = await mk("Việc có Lịch làm");
    const meet = await mk("Họp có giờ", { kind: "meeting", plan_start: at(monday, "11:00"), plan_end: at(monday, "12:00") });
    const dueOnly = await userA1("workspace.task.create", { name: "Chỉ hạn có giờ", assignee_id: org.userA1.id, due_date: addDays(monday, 1), due_time: "15:00" });
    const others = await userA1("workspace.task.create", { name: "Giao cho người khác", assignee_id: org.userA2.id, plan_start: at(monday, "13:00"), plan_end: at(monday, "14:00") });
    const fromGoogle = await mk("Từ sự kiện Google", { plan_start: at(monday, "15:00"), plan_end: at(monday, "16:00") });
    await db().execute(sql`UPDATE ws_tasks SET source_module = 'google_calendar' /*scope:system*/ WHERE id = ${fromGoogle.id}::uuid`);
    const past = await mk("Đã qua", { plan_start: at(addDays(monday, -40), "09:00"), plan_end: at(addDays(monday, -40), "10:00") });
    const manual = await mk("Đã ghi tay", { plan_start: at(monday, "16:30"), plan_end: at(monday, "17:00") });
    await userA1("workspace.task.gcal.write", { id: manual.id, visibility: "default" });
    const manualEvent = evOf(manual.id)!.id;
    await drain();
    expect(state.writes).toHaveLength(1); // only the manual one, so far
    const st = await userA1("workspace.google.update", { tasks_auto: true });
    expect(st).toMatchObject({ tasks_auto: true, tasks_auto_visibility: "private" });
    expect(state.writes).toHaveLength(1); // not inside the request
    await drain();
    expect(evOf(planned.id)).toMatchObject({ summary: "Việc có Lịch làm", visibility: "private", start: at(monday, "09:00"), end: at(monday, "10:00"), cal: "primary-a1" });
    expect(evOf(meet.id)).toMatchObject({ start: at(monday, "11:00") });
    expect((await tie(planned.id))!.auto).toBe(true);
    for (const x of [dueOnly, others, fromGoogle, past]) expect(evOf(x.id)).toBeUndefined();
    expect(evCount(manual.id)).toBe(1);
    expect(evOf(manual.id)!.id).toBe(manualEvent);
    expect((await tie(manual.id))!.auto).toBe(false);
    // the same again writes nothing more
    const n = state.writes.length;
    await userA1("workspace.google.update", { tasks_auto: true });
    await drain();
    expect(state.writes).toHaveLength(n);
  });

  it("after it is on: a new task, a new name, new hours and a hand-over are followed; closing keeps the event", async () => {
    const m = await mk("Việc mới sau khi bật", { plan_start: at(monday, "08:00"), plan_end: at(monday, "08:30") });
    await drain();
    expect(evOf(m.id)).toMatchObject({ summary: "Việc mới sau khi bật" });
    expect((await tie(m.id))!.auto).toBe(true);
    let cur = await fresh(m.id);
    await userA1("workspace.task.update", { id: m.id, version: cur.version, name: "Đổi tên", plan_start: at(monday, "08:15"), plan_end: at(monday, "09:00") });
    await drain();
    expect(evOf(m.id)).toMatchObject({ summary: "Đổi tên", start: at(monday, "08:15"), end: at(monday, "09:00") });
    expect(evCount(m.id)).toBe(1);
    // the Lịch làm is taken off: the automatic event goes (a deadline alone is not written)
    cur = await fresh(m.id);
    await userA1("workspace.task.update", { id: m.id, version: cur.version, plan_start: null, plan_end: null, due_date: addDays(monday, 2), due_time: "10:00" });
    await drain();
    expect(evOf(m.id)).toBeUndefined();
    expect(await tie(m.id)).toBeUndefined();
    cur = await fresh(m.id);
    await userA1("workspace.task.update", { id: m.id, version: cur.version, plan_start: at(monday, "08:00"), plan_end: at(monday, "08:30") });
    await drain();
    expect(evCount(m.id)).toBe(1);
    // handed to somebody else: no longer mine, the event goes
    cur = await fresh(m.id);
    await userA1("workspace.task.update", { id: m.id, version: cur.version, assignee_id: org.userA2.id });
    await drain();
    expect(evOf(m.id)).toBeUndefined();
    // done keeps it; cancelled drops it
    const d = await mk("Sẽ xong", { plan_start: at(monday, "07:30"), plan_end: at(monday, "07:45") });
    await drain();
    await userA1("workspace.task.complete", { id: d.id });
    await drain();
    expect(evCount(d.id)).toBe(1);
    const c = await mk("Sẽ huỷ", { plan_start: at(monday, "07:00"), plan_end: at(monday, "07:15") });
    await drain();
    expect(evCount(c.id)).toBe(1);
    await userA1("workspace.task.cancel", { id: c.id, version: (await fresh(c.id)).version, reason: "bỏ" });
    await drain();
    expect(evOf(c.id)).toBeUndefined();
  });

  it("what the person took off, or deleted in Google, is not written again; a manual write lifts the mark", async () => {
    const m = await mk("Gỡ tay", { plan_start: at(monday, "06:00"), plan_end: at(monday, "06:30") });
    await drain();
    expect(evCount(m.id)).toBe(1);
    await userA1("workspace.task.gcal.remove", { id: m.id });
    expect(await skipped(m.id)).toBe(true);
    await userA1("workspace.task.update", { id: m.id, version: (await fresh(m.id)).version, name: "Gỡ tay (đổi tên)" });
    await drain();
    expect(evOf(m.id)).toBeUndefined();
    await userA1("workspace.task.gcal.write", { id: m.id, visibility: "default" });
    expect(await skipped(m.id)).toBe(false);
    expect(evCount(m.id)).toBe(1);
    expect((await tie(m.id))!.auto).toBe(false);
    // deleted in Google: the tie ends, the task and its Lịch làm stay, and it is not written back
    const g = await mk("Xoá bên Google", { plan_start: at(monday, "05:00"), plan_end: at(monday, "05:30") });
    await drain();
    state.events = state.events.filter((e) => e.soeTaskId !== g.id);
    await userA1("workspace.google.sync");
    expect(await tie(g.id)).toBeUndefined();
    expect(await skipped(g.id)).toBe(true);
    const after = await fresh(g.id);
    expect(after.plan_start).toBe(at(monday, "05:00"));
    await userA1("workspace.task.update", { id: g.id, version: after.version, name: "Xoá bên Google (đổi tên)" });
    await drain();
    await userA1("workspace.google.sync");
    expect(evOf(g.id)).toBeUndefined();
    expect((await fresh(g.id)).plan_start).toBe(at(monday, "05:00"));
  });

  it("two workers at once make one event; an event left by a crash is taken over; a remembered deleted id gets a fresh event", async () => {
    const m = await mk("Hai worker", { plan_start: at(monday, "04:00"), plan_end: at(monday, "04:30") });
    await db().execute(sql`DELETE FROM outbox /*scope:system*/ WHERE status = 'pending'`);
    const r = await Promise.all([ensureAuto(db(), t.c.config, org.userA1.id, m.id), ensureAuto(db(), t.c.config, org.userA1.id, m.id)]);
    expect(r.filter(Boolean)).toHaveLength(1);
    expect(evCount(m.id)).toBe(1);
    expect(evOf(m.id)!.id).toBe(stableEventId(m.id, org.userA1.id));
    // a crash after Google made the event and before the tie was saved
    const o = await mk("Mồ côi", { plan_start: at(monday, "03:00"), plan_end: at(monday, "03:30") });
    await db().execute(sql`DELETE FROM outbox /*scope:system*/ WHERE status = 'pending'`);
    state.events.push({ id: stableEventId(o.id, org.userA1.id), status: "confirmed", summary: "cũ", start: at(monday, "01:00"), end: at(monday, "01:30"), allDay: false, busy: true, soeTaskId: o.id, cal: "primary-a1" } as Fev);
    expect(await ensureAuto(db(), t.c.config, org.userA1.id, o.id)).toBe(true);
    expect(evCount(o.id)).toBe(1);
    expect(evOf(o.id)).toMatchObject({ summary: "Mồ côi", start: at(monday, "03:00") });
    // the id is taken by something that is not ours
    const z = await mk("Id đã dùng", { plan_start: at(monday, "02:00"), plan_end: at(monday, "02:30") });
    await db().execute(sql`DELETE FROM outbox /*scope:system*/ WHERE status = 'pending'`);
    state.events.push({ id: stableEventId(z.id, org.userA1.id), status: "confirmed", summary: "của người khác", start: at(monday, "01:00"), end: at(monday, "01:30"), allDay: false, busy: true, cal: "primary-a1" } as Fev);
    expect(await ensureAuto(db(), t.c.config, org.userA1.id, z.id)).toBe(true);
    expect(evCount(z.id)).toBe(1);
  });

  it("the automatic events are tasks already: not in the cache, not a [M] block; and a drag in Google changes the Lịch làm once", async () => {
    const m = await mk("Kéo bên Google", { plan_start: at(monday, "18:00"), plan_end: at(monday, "19:00") });
    await drain();
    await userA1("workspace.google.sync");
    expect((await db().execute(sql`SELECT 1 FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid AND title = 'Kéo bên Google'`)).rows).toHaveLength(0);
    const e = evOf(m.id)!;
    e.start = at(monday, "18:30");
    e.end = at(monday, "19:30");
    e.updated = stamp();
    await userA1("workspace.google.sync");
    const cur = await fresh(m.id);
    expect(cur.plan_start).toBe(at(monday, "18:30"));
    const patches = state.writes.filter((x) => x.startsWith("patch")).length;
    await userA1("workspace.google.sync");
    await drain();
    expect(state.writes.filter((x) => x.startsWith("patch"))).toHaveLength(patches);
    expect(evCount(m.id)).toBe(1);
  });

  it("turning it off: keep leaves the events (two-way as by hand); remove deletes only the automatic ones, in the background", async () => {
    // keep
    const k = await mk("Giữ lại", { plan_start: at(monday, "20:00"), plan_end: at(monday, "20:30") });
    await drain();
    expect((await tie(k.id))!.auto).toBe(true);
    const manual = await mk("Ghi tay còn mãi", { plan_start: at(monday, "21:00"), plan_end: at(monday, "21:30") });
    await userA1("workspace.task.gcal.write", { id: manual.id, visibility: "default" });
    expect(await userA1("workspace.google.update", { tasks_auto: false })).toMatchObject({ tasks_auto: false });
    await drain();
    expect(evCount(k.id)).toBe(1);
    expect((await tie(k.id))!.auto).toBe(false);
    await userA1("workspace.task.update", { id: k.id, version: (await fresh(k.id)).version, name: "Giữ lại (đổi tên)" });
    await drain();
    expect(evOf(k.id)).toMatchObject({ summary: "Giữ lại (đổi tên)" });
    // nothing new is written while it is off
    const off = await mk("Khi tắt", { plan_start: at(monday, "22:00"), plan_end: at(monday, "22:30") });
    await drain();
    expect(evOf(off.id)).toBeUndefined();
    // remove: on again, then off with removal
    await userA1("workspace.google.update", { tasks_auto: true, tasks_auto_visibility: "default" });
    await drain();
    expect(evOf(off.id)).toMatchObject({ visibility: "default" });
    const autoIds = (await db().execute(sql`SELECT task_id FROM ws_task_gcal /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid AND auto`)).rows.map((x) => (x as { task_id: string }).task_id);
    const extra = await mk("Thêm khi đang bật", { plan_start: at(monday, "22:40"), plan_end: at(monday, "22:50") });
    await drain();
    autoIds.push(extra.id);
    expect(autoIds.length).toBeGreaterThan(1);
    await userA1("workspace.google.update", { tasks_auto: false, auto_off: "remove" });
    await drain();
    for (const id of autoIds) expect(evOf(id)).toBeUndefined();
    expect((await db().execute(sql`SELECT 1 FROM ws_task_gcal /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid AND auto`)).rows).toHaveLength(0);
    expect(evOf(manual.id)).toBeDefined();
    expect(evOf(k.id)).toBeDefined(); // kept earlier: it is a hand-written tie now
  });

  it("Google's 403 for a too fast caller is a rate limit (retried); any other 403 and 404 stay \"not writable\"", () => {
  const rate = (reason: string) => JSON.stringify({ error: { code: 403, errors: [{ domain: "usageLimits", reason }] } });
    for (const reason of ["rateLimitExceeded", "userRateLimitExceeded"]) expect(writeFailure(403, rate(reason), "tạo sự kiện").details).toMatchObject({ reason: "google_error", status: 429 });
    expect(writeFailure(403, rate("forbiddenForNonOrganizer"), "x").details).toMatchObject({ reason: "google_calendar_not_writable", status: 403 });
    expect(writeFailure(403, "", "x").details).toMatchObject({ reason: "google_calendar_not_writable" });
    expect(writeFailure(404, "", "x").details).toMatchObject({ reason: "google_calendar_not_writable" });
    expect(writeFailure(429, "", "x").details).toMatchObject({ reason: "google_error", status: 429 });
    expect(writeFailure(500, "", "x").details).toMatchObject({ reason: "google_error", status: 500 });
  });

  it("a rate limit in the middle of a batch stops it for a retry; running it again writes the rest, with no event twice", async () => {
    await userA1("workspace.google.update", { tasks_auto: false });
    const ids: string[] = [];
    for (const [n, hh] of [["Lô 1", "03:10"], ["Lô 2", "03:20"], ["Lô 3", "03:40"]] as const) ids.push((await mk(n, { plan_start: at(monday, hh), plan_end: at(monday, hh.replace(":10", ":15").replace(":20", ":25").replace(":40", ":45")) })).id);
    await db().execute(sql`UPDATE ws_google_links SET tasks_auto = true /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`);
    await db().execute(sql`DELETE FROM outbox /*scope:system*/ WHERE status = 'pending'`);
    state.limitIn = 2; // the second create of the batch is refused as too fast
    await expect(autoBatch(db(), t.c.config, org.userA1.id, null)).rejects.toMatchObject({ details: { reason: "google_error", status: 429 } });
    const done = (await Promise.all(ids.map((id) => tie(id)))).filter(Boolean).length;
    expect(done).toBeLessThan(ids.length);
    await autoBatch(db(), t.c.config, org.userA1.id, null);
    for (const id of ids) {
      expect(evCount(id)).toBe(1);
      expect(await tie(id)).toBeDefined();
    }
    const soeIds = state.events.map((e) => e.soeTaskId).filter(Boolean);
    expect(new Set(soeIds).size).toBe(soeIds.length);
    await userA1("workspace.google.update", { tasks_auto: false });
  });

  it("turning it on with another calendar and display saves them first: every first event goes to that calendar", async () => {
    const m = await mk("Vào lịch nhóm", { plan_start: at(monday, "02:10"), plan_end: at(monday, "02:20") });
    const before = new Set(state.events.map((e) => e.id));
    const st = await userA1("workspace.google.update", { tasks_auto: true, tasks_auto_calendar_id: "team", tasks_auto_visibility: "default" });
    expect(st).toMatchObject({ tasks_auto: true, tasks_auto_calendar_id: "team", tasks_auto_visibility: "default" });
    await drain();
    expect(evOf(m.id)).toMatchObject({ cal: "team", visibility: "default" });
    const made = state.events.filter((e) => !before.has(e.id)) as Fev[];
    expect(made.length).toBeGreaterThan(0);
    expect(made.every((e) => e.cal === "team" && e.visibility === "default")).toBe(true);
    expect((await tie(m.id))!.calendar_id).toBe("team");
    await userA1("workspace.google.update", { tasks_auto: false, auto_off: "remove" });
    await drain();
  });

  it("a revoked link writes nothing and leaves no event retrying; disconnecting turns the switch off", async () => {
    await userA1("workspace.google.update", { tasks_auto: true });
    await drain();
    await db().execute(sql`UPDATE ws_google_links SET status = 'revoked' /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`);
    const m = await mk("Khi bị thu hồi", { plan_start: at(monday, "23:00"), plan_end: at(monday, "23:30") });
    await drain();
    expect(evOf(m.id)).toBeUndefined();
    expect((await db().execute(sql`SELECT 1 FROM outbox /*scope:system*/ WHERE status IN ('pending', 'dead') AND event LIKE 'ws.task.%'`)).rows).toHaveLength(0);
    await db().execute(sql`UPDATE ws_google_links SET status = 'ok' /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`);
    await userA1("workspace.google.disconnect");
    expect(await userA1("workspace.google.status")).toMatchObject({ linked: false, tasks_auto: false });
    expect((await db().execute(sql`SELECT 1 FROM ws_task_gcal_skip /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`)).rows).toHaveLength(0);
    await connect(userA1, org.userA1.id, { calendar: true, drive: true });
  });
});

describe("Drive", () => {
  const FILE = "1AbCdEfGhIjKlMnOp";
  it("reads ids and kinds from links and mime types", () => {
    expect(driveIdOf(`https://drive.google.com/file/d/${FILE}/view?usp=sharing`)).toBe(FILE);
    expect(driveIdOf(`https://docs.google.com/spreadsheets/d/${FILE}/edit#gid=0`)).toBe(FILE);
    expect(driveIdOf(`https://drive.google.com/open?id=${FILE}`)).toBe(FILE);
    expect(driveIdOf("https://example.com/file/d/1AbCdEfGhIjKlMnOp")).toBeNull();
    expect(driveKindOf("application/vnd.google-apps.spreadsheet")).toBe("sheets");
    expect(driveKindOf("application/pdf")).toBe("pdf");
    expect(driveKindOf("application/zip")).toBe("file");
  });

  it("gives a short-lived token only to the person, and only with Drive linked", async () => {
    expect((await fails(userA2("workspace.google.drive.token"))).details.reason).toBe("google_drive_not_linked");
    expect(await userA1("workspace.google.drive.token")).toMatchObject({ access_token: "access-1", client_id: "cid.apps.example", api_key: "api-key", app_id: "1234567890" });
    expect((await fails(as(off, org.userA1.id)("workspace.google.drive.token"))).details.reason).toBe("google_not_configured");
  });

  it("a pasted link becomes the file name; with no permission, no link, or Google down it stays a plain link and never fails", async () => {
    const url = `https://docs.google.com/document/d/${FILE}/edit`;
    state.files[FILE] = { id: FILE, name: "Báo giá Alpha", mimeType: "application/vnd.google-apps.document", iconLink: null };
    expect(await userA1("workspace.google.drive.resolve", { url })).toMatchObject({ resolved: true, name: "Báo giá Alpha", icon: "docs", drive_file_id: FILE });
    expect(await userA1("workspace.google.drive.resolve", { url: `https://drive.google.com/file/d/NoAccessFile12345/view` })).toMatchObject({ resolved: false, name: null });
    state.driveDown = true;
    expect(await userA1("workspace.google.drive.resolve", { url })).toMatchObject({ resolved: false, url });
    state.driveDown = false;
    expect(await userA2("workspace.google.drive.resolve", { url })).toMatchObject({ resolved: false });
  });

  it("a link goes into the Documents of a list and onto a task with its name and icon", async () => {
    const L = await makeList(t, { ownerId: org.userA1.id, treeId: org.mgrA.id, members: [{ userId: org.userA1.id, role: "manager" }] });
    const url = `https://docs.google.com/spreadsheets/d/${FILE}/edit`;
    state.files[FILE] = { id: FILE, name: "Bảng giá", mimeType: "application/vnd.google-apps.spreadsheet", iconLink: null };
    const named = await userA1("workspace.doc.link.create", { list_id: L, url });
    expect(named).toMatchObject({ name: "Bảng giá", kind: "drive", drive_icon: "sheets", drive_file_id: FILE });
    const picked = await userA1("workspace.doc.link.create", { list_id: L, url, name: "Tên do tôi đặt", drive_file_id: FILE, drive_mime: "application/pdf" });
    expect(picked).toMatchObject({ name: "Tên do tôi đặt", drive_icon: "pdf" });
    delete state.files[FILE];
    expect((await userA1("workspace.doc.link.create", { list_id: L, url })).name).toBe("Link Google Drive");
    expect((await fails(userA1("workspace.doc.link.create", { list_id: L, url: "https://example.com/x", name: "x" }))).details.reason).toBe("not_drive_link");

    const task = await userA1("workspace.task.create", { name: "Việc có link", assignee_id: org.userA1.id, list_id: L });
    const a = await userA1("workspace.task.drive.add", { id: task.id, url, name: "Bảng giá Q1", drive_file_id: FILE, drive_mime: "application/vnd.google-apps.spreadsheet" });
    expect(a).toMatchObject({ name: "Bảng giá Q1", region: "description", drive_icon: "sheets" });
    const docs = await userA1("workspace.doc.list", { list_id: L, task_id: task.id });
    expect(docs.items.map((d: { name: string; source: string }) => [d.name, d.source])).toEqual([["Bảng giá Q1", "task"]]);
    expect((await fails(userA2("workspace.task.drive.remove", { id: task.id, doc_id: a.doc_id }))).code).toBe("not_found");
    await userA1("workspace.task.drive.remove", { id: task.id, doc_id: a.doc_id });
    expect((await userA1("workspace.doc.list", { list_id: L, task_id: task.id })).items).toHaveLength(0);
    expect((await userA1("workspace.task.get", { id: task.id })).drive).toEqual([]);
  });

  it("task.get returns the Drive links of a task with no list too, by the right to see the task; a link hidden from a person is left out", async () => {
    const url = `https://docs.google.com/spreadsheets/d/${FILE}/edit`;
    const solo = await userA1("workspace.task.create", { name: "Việc không list", assignee_id: org.userA1.id });
    expect(solo.list_id ?? null).toBeNull();
    const a = await userA1("workspace.task.drive.add", { id: solo.id, url, name: "Bảng riêng", drive_file_id: FILE, drive_mime: "application/vnd.google-apps.spreadsheet", region: "result" });
    expect((await userA1("workspace.task.get", { id: solo.id })).drive).toEqual([expect.objectContaining({ doc_id: a.doc_id, name: "Bảng riêng", url, region: "result", drive_icon: "sheets" })]);
    // someone who cannot see the task reads nothing
    expect((await fails(userA2("workspace.task.get", { id: solo.id }))).code).toBe("not_found");
    // a task of a list: the link is hidden from a member by a document right
    const L = await makeList(t, { ownerId: org.userA1.id, treeId: org.mgrA.id, members: [{ userId: org.userA1.id, role: "manager" }, { userId: org.userA2.id, role: "member" }] });
    const task = await userA1("workspace.task.create", { name: "Việc có list và link", assignee_id: org.userA1.id, list_id: L });
    const b = await userA1("workspace.task.drive.add", { id: task.id, url, name: "Link kín", drive_file_id: FILE });
    expect((await userA2("workspace.task.get", { id: task.id })).drive.map((d: { doc_id: string }) => d.doc_id)).toEqual([b.doc_id]);
    await userA1("workspace.doc.perms.set", { id: b.doc_id, hidden: [org.userA2.id] });
    expect((await userA2("workspace.task.get", { id: task.id })).drive).toEqual([]);
    expect((await userA1("workspace.task.get", { id: task.id })).drive).toHaveLength(1);
  });
});
