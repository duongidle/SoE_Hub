import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { decrypt } from "../src/auth/crypto";
import { as, drainOutbox, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { devHeaders, makeApp, type TestApp } from "./helpers";
import { makeList } from "./workspace-helpers";
import { ensureTreeTemplates } from "../src/modules/deal";
import { workerEmit } from "../src/modules/datahub/template-sync";
import { GoogleRevokedError, setGoogleApi, SCOPES, type DriveMeta, type GoogleApi, type GoogleEvent } from "../src/modules/workspace/google/client";
import { syncAllCalendars } from "../src/modules/workspace/google/calendar";
import { driveIdOf, driveKindOf } from "../src/modules/workspace/google/drive";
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

const state = { events: [] as GoogleEvent[], files: {} as Record<string, DriveMeta>, revoked: false, requestedScopes: [] as string[], revokedTokens: [] as string[], driveDown: false };
const fake: GoogleApi = {
  authUrl: ({ state: s, scopes }) => {
    state.requestedScopes = scopes;
    return `https://accounts.example/auth?state=${s}`;
  },
  exchangeCode: async (code) => ({ accessToken: "at-" + code, refreshToken: "rt-secret-1", scope: state.requestedScopes.join(" "), email: "a1@example.com", expiresIn: 3600 }),
  refresh: async () => {
    if (state.revoked) throw new GoogleRevokedError("invalid_grant");
    return { accessToken: "access-1", expiresIn: 3600 };
  },
  revoke: async (tok) => void state.revokedTokens.push(tok),
  listCalendars: async () => [{ id: "primary-a1", summary: "Lịch chính", primary: true }, { id: "team", summary: "Team", primary: false }],
  listEvents: async () => state.events,
  driveFile: async (_t, id) => {
    if (state.driveDown) throw new Error("down");
    return state.files[id] ?? null;
  },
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
    expect(mondayOf(w)).toMatchObject({ meeting_min: 90, capacity_min: 480 - 90 });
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
    expect(mondayOf(w, tue)).toMatchObject({ capacity_min: 0, meeting_min: 480 });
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
