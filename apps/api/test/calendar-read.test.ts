import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { AppError } from "@soe/shared";
import { as, drainOutbox, fails, unlimit } from "./dh-helpers";
import { activeToken, seedOrg, type Org } from "./fixtures";
import { devHeaders, makeApp, type TestApp } from "./helpers";
import { setGoogleApi, type FreeBusyResult, type GoogleApi, type GoogleEvent, type PeerEvent } from "../src/modules/workspace/google/client";
import { forgetCalendars, forgetNames, settleNames } from "../src/modules/workspace/google/calendar-read";

/** 10U-A2: reading the calendar (calendar.event.list), the background read, people search and other people's calendars. Fake Google, invented data only. */
let t: TestApp;
let org: Org;
type Call = ReturnType<typeof as>;
let a1: Call, a2: Call, guest: Call;
const ME = "a1@example.com";
const OTHER = "side@example.com";

const day = (n: number) => new Date(Date.now() + 7 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const dt = (date: string, hhmm: string) => new Date(date + "T" + hhmm + ":00+07:00").toISOString();

const store = new Map<string, GoogleEvent & { cal: string }>();
const put = (id: string, date: string, o: Partial<GoogleEvent> = {}, cal = ME) => void store.set(cal + "|" + id, { id, status: "confirmed", summary: "Họp " + id, start: dt(date, "09:00"), end: dt(date, "10:00"), allDay: false, busy: true, cal, ...o });
const calls = { listEvents: [] as { cal: string; min: number; max: number }[], listCalendars: 0 };
const subscribed: { id: string; summary: string; primary: boolean; owned: boolean; color: string | null }[] = [];
const peers = new Map<string, PeerEvent[] | null>();
const busy = new Map<string, FreeBusyResult>();
const dir = { mode: "ok" as "ok" | "unavailable" | "broken", people: [{ email: "dung@example.com", name: "Dũng Trần", photo: null }, { email: "dung@example.com", name: "Dũng Trần (bản sao)", photo: null }] };
const state = { requestedScopes: [] as string[] };
const unused = () => Promise.reject(new Error("not used"));
const ms = (s: string) => Date.parse(s.length === 10 ? s + "T00:00:00Z" : s);

const fake: GoogleApi = {
  authUrl: ({ state: s, scopes }) => {
    state.requestedScopes = scopes;
    return "https://accounts.example/auth?state=" + s;
  },
  exchangeCode: async (code) => ({ accessToken: "at-" + code, refreshToken: "rt-1", scope: state.requestedScopes.join(" "), email: ME, expiresIn: 3600 }),
  refresh: async () => ({ accessToken: "access-1", expiresIn: 3600 }),
  revoke: async () => undefined,
  listCalendars: async () => {
    calls.listCalendars++;
    return [{ id: ME, summary: "Lịch chính", primary: true, owned: true, color: "#9fe1e7" }, { id: "team@example.com", summary: "Team", primary: false, owned: true, color: "#fad165" }, ...subscribed];
  },
  listEvents: async (_t, cal, min, max) => {
    calls.listEvents.push({ cal, min: min.getTime(), max: max.getTime() });
    return [...store.values()].filter((e) => e.cal === cal && ms(e.start) < max.getTime() && ms(e.end) > min.getTime());
  },
  getEvent: async () => null,
  createEvent: unused, patchEvent: async () => null, deleteEvent: async () => undefined, driveFile: async () => null,
  getEventDetail: async () => null,
  insertEvent: async (_t, cal, w) => {
    const date = (w.start as { date?: string; dateTime?: string }).date ?? (w.start as { dateTime: string }).dateTime.slice(0, 10);
    put("made", date, { summary: w.summary ?? null }, cal);
    return { id: "made", status: "confirmed", summary: w.summary ?? null, description: null, location: null, start: w.start!, end: w.end!, allDay: false, attendees: [], guestsCanModify: false, guestsCanInviteOthers: true, guestsCanSeeOtherGuests: true, meetLink: null, reminders: { useDefault: true, overrides: [] }, recurrence: [], recurringEventId: null, originalStart: null, colorId: null, busy: true, visibility: null, organizer: null, canEdit: true, etag: null, updated: null, htmlLink: null, soeTaskId: null };
  },
  modifyEvent: async () => null, removeEvent: async () => undefined, respondEvent: async () => null, listInstances: async () => [],
  searchDirectory: async (_t, q) => {
    if (dir.mode === "unavailable") throw new AppError("conflict", "Google không cho tìm trong danh bạ công ty.", { reason: "google_directory_unavailable" });
    if (dir.mode === "broken") throw new AppError("internal_error", "Google trả lỗi 500.", { reason: "google_error", status: 500 });
    return dir.people.filter((p) => (p.name ?? "").toLowerCase().startsWith(q.toLowerCase()) || p.email.startsWith(q.toLowerCase()));
  },
  listPeerEvents: async (_t, email) => peers.get(email) ?? null,
  freeBusy: async (_t, emails) => emails.map((e) => busy.get(e) ?? { email: e, ok: false, busy: [] }),
  sheetMeta: async () => null,
  sheetRead: async () => [],
  sheetAppend: async () => ({ updatedRange: "" }),
  sheetWrite: async () => {},
};

const link = async (who: Call, userId: string) => {
  const { url } = await who("workspace.google.connect", { calendar: true, drive: false });
  const r = await t.app.inject({ method: "GET", url: "/api/google/link/callback?code=abc&state=" + encodeURIComponent(new URL(url).searchParams.get("state")!), headers: devHeaders(userId) });
  return r.headers.location as string;
};
const count = async (q: ReturnType<typeof sql>): Promise<number> => Number(((await t.c.db.db.execute(q)).rows[0] as { n: number }).n);
const signals = async (): Promise<number> => {
  await drainOutbox(t);
  return count(sql`SELECT count(*)::int AS n FROM outbox /*scope:system*/ WHERE event = 'ws.calendar.changed' AND payload->>'user_id' = ${org.userA1.id}`);
};
const requests = (): Promise<number> => count(sql`SELECT count(*)::int AS n FROM outbox /*scope:system*/ WHERE event = 'ws.calendar.sync_requested' AND aggregate_id = ${org.userA1.id}`);
const cacheRows = (): Promise<number> => count(sql`SELECT count(*)::int AS n FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`);
const ageRequests = () => t.c.db.db.execute(sql`UPDATE outbox SET created_at = now() - interval '2 minutes' /*scope:system*/ WHERE event = 'ws.calendar.sync_requested'`);
const makeStale = () => t.c.db.db.execute(sql`UPDATE ws_google_links SET last_sync_at = now() - interval '5 minutes' /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`);
const range = (a: number, b: number) => ({ from: day(a), to: day(b) });

beforeAll(async () => {
  t = await makeApp({ GOOGLE_CLIENT_ID: "cid.apps.example", GOOGLE_CLIENT_SECRET: "csecret" });
  org = await seedOrg(t);
  setGoogleApi(fake);
  a1 = as(t, org.userA1.id);
  a2 = as(t, org.userA2.id);
  guest = as(t, org.guestData.id);
  for (const p of [org.userA1, org.userA2]) await unlimit(t, p.id);
});
afterAll(async () => {
  await a1("workspace.google.disconnect");
  setGoogleApi(null);
  await t.close();
});

describe("rights and the link", () => {
  it("a Guest is refused; without a link the list says linked false and the others say google_not_linked", async () => {
    expect((await fails(guest("calendar.event.list", range(0, 6)))).code).toBe("forbidden");
    expect((await fails(guest("calendar.people.search", { q: "a" }))).code).toBe("forbidden");
    expect(await a2("calendar.event.list", range(0, 6))).toMatchObject({ linked: false, state: null, items: [], syncing: false });
    expect((await fails(a2("calendar.people.search", { q: "a" }))).details.reason).toBe("google_not_linked");
    expect((await fails(a2("calendar.people.events", { emails: OTHER, ...range(0, 6) }))).details.reason).toBe("google_not_linked");
    expect((await fails(a2("calendar.sync"))).details.reason).toBe("google_not_linked");
  });
  it("a range that ends before it starts, or is longer than 100 days, is refused", async () => {
    expect(await link(a1, org.userA1.id)).toContain("google=ok");
    expect((await fails(a1("calendar.event.list", { from: day(5), to: day(1) }))).details.reason).toBe("calendar_range_order");
    expect((await fails(a1("calendar.event.list", range(0, 120)))).details.reason).toBe("calendar_range_too_long");
  });
});

describe("calendar.event.list", () => {
  it("answers from the cache (no read of the events from Google), with the calendars and their colours", async () => {
    store.clear();
    put("e1", day(2));
    put("e2", day(3), { allDay: true, start: day(3), end: day(4), summary: "Nghỉ" });
    put("t1", day(2), { soeTaskId: "x" });
    await a1("calendar.sync");
    forgetCalendars();
    calls.listEvents.length = 0;
    const r = await a1("calendar.event.list", range(0, 6));
    expect(calls.listEvents).toHaveLength(0);
    expect(r).toMatchObject({ linked: true, state: "ok", calendars_loaded: true, syncing: false });
    expect(r.items.map((x: { event_id: string }) => x.event_id)).toEqual(["e1", "e2"]);
    expect(r.items.every((x: { source: string; id: string | null }) => x.source === "cache" && !!x.id)).toBe(true);
    expect(r.items[1]).toMatchObject({ title: "Nghỉ", all_day: true });
    expect(r.calendars).toEqual([{ id: ME, summary: "Lịch chính", primary: true, owned: true, color: "#9fe1e7", selected: true }, { id: "team@example.com", summary: "Team", primary: false, owned: true, color: "#fad165", selected: false }]);
  });
  it("the list of calendars is kept for a few minutes; calendar_ids narrows the answer", async () => {
    const before = calls.listCalendars;
    await a1("calendar.event.list", range(0, 6));
    expect(calls.listCalendars).toBe(before);
    expect((await a1("calendar.event.list", { ...range(0, 6), calendar_ids: "team@example.com" })).items).toEqual([]);
    expect((await a1("calendar.event.list", { ...range(0, 6), calendar_ids: ME })).items).toHaveLength(2);
  });
  it("the part outside the cache window is read straight from Google and not kept", async () => {
    put("far", day(90));
    put("past", day(-30));
    const n = await cacheRows();
    calls.listEvents.length = 0;
    const r = await a1("calendar.event.list", range(55, 95));
    expect(r.items.filter((x: { source: string }) => x.source === "google").map((x: { event_id: string }) => x.event_id)).toEqual(["far"]);
    expect(calls.listEvents).toHaveLength(1);
    expect(calls.listEvents[0]!.min).toBeGreaterThanOrEqual(Date.now() + 59 * 86400_000);
    const back = await a1("calendar.event.list", range(-40, -20));
    expect(back.items.map((x: { event_id: string }) => x.event_id)).toEqual(["past"]);
    expect(await cacheRows()).toBe(n);
  });
  it("the old workspace.google.event.list reads the same cache and keeps its shape", async () => {
    const old = await a1("workspace.google.event.list", range(0, 6));
    expect(old.items.map((x: { title: string }) => x.title)).toEqual(["Họp e1", "Nghỉ"]);
    expect(Object.keys(old.items[0]).sort()).toEqual(["all_day", "busy", "calendar_id", "end", "id", "start", "title"]);
  });
});

describe("the background read", () => {
  it("a cache older than a minute asks the worker once; the worker reads again and signals only when something changed", async () => {
    await makeStale();
    const r0 = await requests();
    const s0 = await signals();
    expect((await a1("calendar.event.list", range(0, 6))).syncing).toBe(true);
    expect((await a1("calendar.event.list", range(0, 6))).syncing).toBe(true);
    expect(await requests()).toBe(r0 + 1);
    put("e3", day(4));
    await drainOutbox(t);
    expect(await signals()).toBe(s0 + 1);
    const fresh = await a1("calendar.event.list", range(0, 6));
    expect(fresh.syncing).toBe(false);
    expect(fresh.items.map((x: { event_id: string }) => x.event_id)).toEqual(["e1", "e2", "e3"]);
  });
  it("a read that finds nothing new sends no signal; calendar.sync reads at once", async () => {
    const s0 = await signals();
    await a1("calendar.sync");
    expect(await signals()).toBe(s0);
    store.delete(ME + "|e3");
    expect(await a1("calendar.sync")).toMatchObject({ calendars: 1 });
    expect(await signals()).toBe(s0 + 1);
  });
  it("an unchanged read writes no event row; only the rows that differ are written (10U-D)", async () => {
    const stamp = async (): Promise<Map<string, string>> => new Map(((await t.c.db.db.execute(sql`SELECT event_id, xmin::text AS x FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`)).rows as { event_id: string; x: string }[]).map((r) => [r.event_id, r.x]));
    await a1("calendar.sync");
    const before = await stamp();
    expect(before.size).toBeGreaterThan(1);
    const s0 = await signals();
    await a1("calendar.sync");
    await a1("calendar.sync");
    expect(await stamp()).toEqual(before);
    expect(await signals()).toBe(s0);
    put("e2", day(2), { summary: "Họp e2 đổi tên" });
    await a1("calendar.sync");
    const after = await stamp();
    const moved = [...after].filter(([k, v]) => before.get(k) !== v).map(([k]) => k);
    expect(moved).toEqual(["e2"]);
    expect(await signals()).toBe(s0 + 1);
    store.set(ME + "|e2", { ...store.get(ME + "|e2")!, summary: "Họp e2" });
    await a1("calendar.sync");
    expect((await stamp()).size).toBe(before.size);
  });
  it("calendar.sync.request asks the worker only when the last read is older than 25 seconds", async () => {
    expect((await fails(guest("calendar.sync.request"))).code).toBe("forbidden");
    await a1("calendar.sync");
    await ageRequests();
    const r0 = await requests();
    expect(await a1("calendar.sync.request")).toEqual({ requested: false });
    expect(await requests()).toBe(r0);
    await makeStale();
    expect(await a1("calendar.sync.request")).toEqual({ requested: true });
    expect(await a1("calendar.sync.request")).toEqual({ requested: true });
    expect(await requests()).toBe(r0 + 1);
    await drainOutbox(t);
    expect(await a1("calendar.sync.request")).toEqual({ requested: false });
    expect(await a2("calendar.sync.request")).toEqual({ requested: false });
  });
  it("a failing read is kept on the link and asked again only after a minute", async () => {
    await makeStale();
    await ageRequests();
    const real = fake.listEvents;
    fake.listEvents = async () => Promise.reject(new Error("Google chậm"));
    const r0 = await requests();
    await a1("calendar.event.list", range(0, 6));
    await drainOutbox(t);
    expect((await a1("workspace.google.status")).last_error).toContain("Google chậm");
    await a1("calendar.event.list", range(0, 6));
    expect(await requests()).toBe(r0 + 1);
    fake.listEvents = real;
    await a1("calendar.sync");
  });
});

describe("people search", () => {
  it("looks in the Google directory, once per email", async () => {
    dir.mode = "ok";
    const r = await a1("calendar.people.search", { q: "dũng" });
    expect(r.source).toBe("google");
    expect(r.items).toEqual([{ email: "dung@example.com", name: "Dũng Trần", photo: null, source: "google" }]);
  });
  it("falls back to the accounts of SoE when Google refuses the directory; another error of Google is not hidden", async () => {
    dir.mode = "unavailable";
    const r = await a1("calendar.people.search", { q: org.userA2.name.slice(0, 5) });
    expect(r.source).toBe("soe");
    expect(r.items.map((x: { email: string }) => x.email)).toContain(org.userA2.email);
    expect(r.items.every((x: { source: string }) => x.source === "soe")).toBe(true);
    dir.mode = "broken";
    expect((await fails(a1("calendar.people.search", { q: "dũng" }))).details.reason).toBe("google_error");
    dir.mode = "ok";
  });
});

describe("other people's calendars", () => {
  it("three levels: details, busy blocks only, nothing", async () => {
    peers.set("full@example.com", [
      { id: "p1", status: "confirmed", summary: "Họp khách", start: dt(day(2), "14:00"), end: dt(day(2), "15:00"), allDay: false, busy: true, visibility: "default" },
      { id: "p2", status: "confirmed", summary: null, start: day(3), end: day(4), allDay: true, busy: true, visibility: "private" },
    ]);
    busy.set("slot@example.com", { email: "slot@example.com", ok: true, busy: [{ start: dt(day(2), "09:00"), end: dt(day(2), "10:00") }] });
    const r = await a1("calendar.people.events", { emails: "Full@example.com, slot@example.com,nobody@example.com,full@example.com", ...range(0, 6) });
    expect(r.people.map((p: { email: string; access: string }) => [p.email, p.access])).toEqual([["full@example.com", "details"], ["slot@example.com", "busy"], ["nobody@example.com", "none"]]);
    expect(r.people[0].items).toEqual([
      { id: "p1", title: "Họp khách", start: dt(day(2), "14:00"), end: dt(day(2), "15:00"), all_day: false, busy: true, visibility: "default", response_status: null },
      { id: "p2", title: null, start: dt(day(3), "00:00"), end: dt(day(4), "00:00"), all_day: true, busy: true, visibility: "private", response_status: null },
    ]);
    expect(r.people[1].items).toEqual([{ id: null, title: null, start: dt(day(2), "09:00"), end: dt(day(2), "10:00"), all_day: false, busy: true, visibility: null, response_status: null }]);
    expect(r.people[2]).toMatchObject({ items: [], error: null });
  });
  it("busy blocks are asked once for all refused calendars; too many people or a bad email are refused", async () => {
    let n = 0;
    const real = fake.freeBusy;
    fake.freeBusy = async (...a) => (n++, real(...a));
    expect((await a1("calendar.people.events", { emails: "slot@example.com,nobody@example.com", ...range(0, 6) })).people.map((p: { access: string }) => p.access)).toEqual(["busy", "none"]);
    expect(n).toBe(1);
    fake.freeBusy = real;
    const many = Array.from({ length: 11 }, (_, i) => "p" + i + "@example.com").join(",");
    expect((await fails(a1("calendar.people.events", { emails: many, ...range(0, 6) }))).details.reason).toBe("calendar_too_many_people");
    expect((await fails(a1("calendar.people.events", { emails: "not-an-email", ...range(0, 6) }))).details.reason).toBe("calendar_bad_email");
  });
  it("the people laid over are remembered per person (home.prefs calendar.overlay)", async () => {
    expect((await a1("home.prefs.get", { key: "calendar.overlay" })).value).toEqual([]);
    await a1("home.prefs.set", { key: "calendar.overlay", value: [{ email: "full@example.com", name: "Phạm Full" }] });
    expect((await a1("home.prefs.get", { key: "calendar.overlay" })).value).toEqual([{ email: "full@example.com", name: "Phạm Full" }]);
    expect((await a2("home.prefs.get", { key: "calendar.overlay" })).value).toEqual([]);
    expect((await fails(a1("home.prefs.set", { key: "calendar.overlay", value: [{ email: "nope" }] }))).details.reason).toBe("pref_invalid");
  });
  it("the tab of the quick box and the Google tick are remembered per person (calendar.quick)", async () => {
    expect((await a1("home.prefs.get", { key: "calendar.quick" })).value).toEqual({ tab: "event", gcal: true });
    await a1("home.prefs.set", { key: "calendar.quick", value: { tab: "task", gcal: false } });
    expect((await a1("home.prefs.get", { key: "calendar.quick" })).value).toEqual({ tab: "task", gcal: false });
    expect((await a2("home.prefs.get", { key: "calendar.quick" })).value).toEqual({ tab: "event", gcal: true });
    expect((await fails(a1("home.prefs.set", { key: "calendar.quick", value: { tab: "x", gcal: true } }))).details.reason).toBe("pref_invalid");
  });
});

describe("the MCP tool calendar", () => {
  async function rpc(token: string, method: string, params: Record<string, unknown> = {}) {
    return (await t.app.inject({ method: "POST", url: "/mcp", headers: { authorization: "Bearer " + token }, payload: { jsonrpc: "2.0", id: 1, method, params } })).json();
  }
  async function connect(menus: Record<string, "read" | "write" | "full">) {
    const tk = await activeToken(t, org.userA1.id, [], { menus, name: "claude-test" });
    return {
      tool: async (args: Record<string, unknown>) => (await rpc(tk.token, "tools/call", { name: "calendar", arguments: args })).result as { isError?: boolean; structuredContent: any; content: { text: string }[] }, // eslint-disable-line @typescript-eslint/no-explicit-any
      list: async () => ((await rpc(tk.token, "tools/list")).result.tools as { name: string }[]).map((x) => x.name),
    };
  }
  it("is listed only with the Lịch menu, and the selective tools stay within 30", async () => {
    expect(await (await connect({ workspace: "write" })).list()).not.toContain("calendar");
    const all = await (await connect({ deal: "write", datahub: "write", form: "write", knowledge: "write", aihub: "write", workspace: "write", calendar: "write", notify: "write", feedback: "write" })).list();
    expect(all).toContain("calendar");
    // The cap of Module 5 4.1 counts the selective tools; the four generic ones (soe_*) are not among them.
    expect(all.filter((n) => !n.startsWith("soe_")).length).toBeLessThanOrEqual(30);
  });
  it("read level lists (own events, and other people's when emails are given) and is refused when it saves; write level saves", async () => {
    const read = await connect({ calendar: "read" });
    const l = (await read.tool({ from: day(0), to: day(6), emails: ["full@example.com"] })).structuredContent;
    expect(l.columns).toEqual(["calendar_id", "event_id", "title", "start", "end", "all_day", "busy"]);
    expect(l.rows.map((r: string[]) => r[1])).toEqual(["e1", "e2"]);
    expect(l.people[0]).toMatchObject({ email: "full@example.com", access: "details" });
    const denied = await read.tool({ action: "save", summary: "Thử", start: day(5), end: day(6) });
    expect(denied.isError).toBe(true);
    const write = await connect({ calendar: "write" });
    const saved = await write.tool({ action: "save", calendar_id: ME, summary: "Họp AI tạo", start: day(5), end: day(6) });
    expect(saved.isError).toBeFalsy();
    expect(saved.structuredContent).toMatchObject({ id: "made", summary: "Họp AI tạo" });
  });
});

describe("calendars I only subscribed to (10U-G)", () => {
  const COL = "colleague@example.com";
  const HOL = "en.vietnamese#holiday@group.v.calendar.google.com";
  const setIds = (ids: string[]) => t.c.db.db.execute(sql`UPDATE ws_google_links SET calendar_ids = ${"{" + ids.map((i) => '"' + i + '"').join(",") + "}"}::text[] /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`);
  const rowsOf = (cal: string) => count(sql`SELECT count(*)::int AS n FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid AND calendar_id = ${cal}`);
  const realList = fake.listCalendars;
  const subscribe = () => { subscribed.length = 0; subscribed.push({ id: COL, summary: COL, primary: false, owned: false, color: "#7986cb" }, { id: HOL, summary: "Ngày lễ ở Việt Nam", primary: false, owned: false, color: "#0b8043" }); forgetCalendars(); };

  it("a subscribed calendar already in calendar_ids leaves the cache after the next read, and my own stays (the capacity no longer loses a colleague's meetings)", async () => {
    store.clear();
    subscribe();
    put("mine", day(2));
    put("theirs", day(2), { summary: "Họp của đồng nghiệp" }, COL);
    await setIds([ME, COL]);
    await t.c.db.db.execute(sql`INSERT INTO ws_calendar_events (id, user_id, calendar_id, event_id, title, starts_at, ends_at, all_day, busy) /*scope:system*/ VALUES (gen_random_uuid(), ${org.userA1.id}::uuid, ${COL}, 'theirs', 'Họp của đồng nghiệp', now(), now() + interval '1 hour', false, true)`);
    expect(await rowsOf(COL)).toBe(1);
    await a1("calendar.sync");
    expect(await rowsOf(COL)).toBe(0);
    expect(await rowsOf(ME)).toBe(1);
    const r = await a1("calendar.event.list", range(0, 6));
    expect(r.items.map((x: { event_id: string }) => x.event_id)).toEqual(["mine"]);
    expect(r.calendars.filter((c: { selected: boolean }) => c.selected).map((c: { id: string }) => c.id)).toEqual([ME]);
    expect(r.calendars.find((c: { id: string }) => c.id === COL)).toMatchObject({ owned: false, selected: false });
  });

  it("when Google cannot list the calendars the cache stays as it was", async () => {
    await t.c.db.db.execute(sql`INSERT INTO ws_calendar_events (id, user_id, calendar_id, event_id, title, starts_at, ends_at, all_day, busy) /*scope:system*/ VALUES (gen_random_uuid(), ${org.userA1.id}::uuid, ${COL}, 'old', 'Cũ', now(), now() + interval '1 hour', false, true)`);
    const before = await cacheRows();
    fake.listCalendars = async () => Promise.reject(new AppError("internal_error", "Mạng lỗi", { reason: "google_error" }));
    await a1("calendar.sync").catch(() => undefined);
    fake.listCalendars = realList;
    expect(await cacheRows()).toBe(before);
    expect(await rowsOf(COL)).toBe(1);
    await a1("calendar.sync");
    expect(await rowsOf(COL)).toBe(0);
  });

  it("calendar_ids refuses a calendar I do not own; ticking a subscribed one saves nothing there", async () => {
    await setIds([ME]);
    expect((await fails(a1("workspace.google.update", { calendar_ids: [ME, COL] }))).details.reason).toBe("google_calendar_not_owned");
    expect((await a1("workspace.google.status")).calendar_ids).toEqual([ME]);
    expect((await a1("workspace.google.calendars")).items.map((c: { id: string; owned: boolean }) => [c.id, c.owned])).toEqual([[ME, true], ["team@example.com", true], [COL, false], [HOL, false]]);
    await a1("home.prefs.set", { key: "calendar.overlay", value: [{ email: COL, name: null }, { email: HOL, name: "Ngày lễ ở Việt Nam" }] });
    expect((await a1("workspace.google.status")).calendar_ids).toEqual([ME]);
  });

  it("the holiday calendar is read live through the overlay path", async () => {
    peers.set(HOL, [{ id: "h1", status: "confirmed", summary: "Quốc khánh", start: day(2), end: day(3), allDay: true, busy: false, visibility: "default" }]);
    const r = await a1("calendar.people.events", { emails: HOL + "," + COL, ...range(0, 6) });
    expect(r.people[0]).toMatchObject({ email: HOL, access: "details" });
    expect(r.people[0].items[0]).toMatchObject({ title: "Quốc khánh", all_day: true });
    expect(await rowsOf(HOL)).toBe(0);
  });

  it("a calendar named by an email gets the name from the directory in the background; a name the person gave stays; my own shows my name", async () => {
    forgetNames();
    forgetCalendars();
    dir.people.push({ email: COL, name: "Hạnh Thử", photo: null });
    const first = await a1("calendar.event.list", range(0, 6));
    expect(first.calendars.find((c: { id: string }) => c.id === COL).summary).toBe(COL);
    await settleNames();
    const second = await a1("calendar.event.list", range(0, 6));
    expect(second.calendars.find((c: { id: string }) => c.id === COL).summary).toBe("Hạnh Thử");
    expect(second.calendars.find((c: { id: string }) => c.id === HOL).summary).toBe("Ngày lễ ở Việt Nam");
    // my primary calendar is named by the linked Google account, not by the SoE account: another email, another name; no name in the directory keeps the email
    subscribed.push({ id: "other.google@example.com", summary: "other.google@example.com", primary: true, owned: true, color: null });
    forgetCalendars();
    forgetNames();
    dir.people.push({ email: "other.google@example.com", name: "Tài Khoản Google", photo: null });
    await a1("calendar.event.list", range(0, 6));
    await settleNames();
    const third = await a1("calendar.event.list", range(0, 6));
    expect(third.calendars.find((c: { id: string }) => c.id === "other.google@example.com").summary).toBe("Tài Khoản Google");
    expect(third.calendars.find((c: { id: string }) => c.id === ME).summary).toBe("Lịch chính");
    dir.people.pop();
    subscribed.pop();
    forgetCalendars();
    forgetNames();
    // a miss is not asked again at once
    let asked = 0;
    const realDir = fake.searchDirectory;
    fake.searchDirectory = async (...a) => (asked++, realDir(...a));
    forgetNames();
    dir.people.pop();
    await a1("calendar.event.list", range(0, 6));
    await settleNames();
    await a1("calendar.event.list", range(0, 6));
    await settleNames();
    fake.searchDirectory = realDir;
    expect(asked).toBe(1);
    subscribed.length = 0;
    forgetCalendars();
    peers.delete(HOL);
    await a1("home.prefs.set", { key: "calendar.overlay", value: [] });
  });
});

describe("colour of an event and answer of another calendar (10U-H)", () => {
  it("colorId is cached, returned by calendar.event.list, and a change of it alone is written", async () => {
    subscribed.length = 0;
    forgetCalendars();
    await t.c.db.db.execute(sql`UPDATE ws_google_links SET calendar_ids = '{}'::text[] /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`);
    store.clear();
    put("col1", day(2), { colorId: "11" });
    put("col2", day(2), { colorId: null });
    await a1("calendar.sync");
    let r = await a1("calendar.event.list", range(0, 6));
    expect(r.items.map((x: { event_id: string; color_id: string | null }) => [x.event_id, x.color_id])).toEqual([["col1", "11"], ["col2", null]]);
    const stamp = async (): Promise<Map<string, string>> => new Map(((await t.c.db.db.execute(sql`SELECT event_id, xmin::text AS x FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`)).rows as { event_id: string; x: string }[]).map((x) => [x.event_id, x.x]));
    const before = await stamp();
    put("col1", day(2), { colorId: "5" });
    await a1("calendar.sync");
    const after = await stamp();
    expect([...after].filter(([k, v]) => before.get(k) !== v).map(([k]) => k)).toEqual(["col1"]);
    r = await a1("calendar.event.list", range(0, 6));
    expect(r.items[0].color_id).toBe("5");
  });
  it("another calendar answers with the response of its owner and never the guests", async () => {
    peers.set("owner@example.com", [{ id: "q1", status: "confirmed", summary: "Họp", start: dt(day(2), "14:00"), end: dt(day(2), "15:00"), allDay: false, busy: true, visibility: "default", responseStatus: "needsAction" }]);
    const r = await a1("calendar.people.events", { emails: "owner@example.com", ...range(0, 6) });
    expect(r.people[0].items[0]).toMatchObject({ title: "Họp", response_status: "needsAction" });
    expect(Object.keys(r.people[0].items[0]).sort()).toEqual(["all_day", "busy", "end", "id", "response_status", "start", "title", "visibility"]);
    peers.delete("owner@example.com");
  });
});
