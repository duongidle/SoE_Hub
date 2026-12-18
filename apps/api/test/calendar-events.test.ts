import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { loadConfig } from "../src/config";
import { as, drainOutbox, fails } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { devHeaders, makeApp, type TestApp } from "./helpers";
import { googleApi, setGoogleApi, SCOPES, type EventDetail, type EventWhen, type EventWrite, type GoogleApi, type GoogleEvent } from "../src/modules/workspace/google/client";
import { cutRecurrence, shiftWhen, tailRecurrence, untilBefore } from "../src/modules/workspace/google/events";

/** 10U-A1: the event commands of the Lịch menu (calendar.event.*). The Google API is a fake with an in-memory calendar: no network. Invented data only. */
let t: TestApp;
let org: Org;
type Call = ReturnType<typeof as>;
let a1: Call, a2: Call, guest: Call;
const ME = "a1@example.com";
const CAL = ME; // the primary calendar id of Google is the email

const day = (n: number) => new Date(Date.now() + 7 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const dt = (date: string, hhmm: string) => new Date(date + "T" + hhmm + ":00+07:00").toISOString();
const msOf = (w: EventWhen) => ("date" in w ? Date.parse(w.date + "T00:00:00Z") : Date.parse(w.dateTime));

type Rec = { cal: string; d: EventDetail };
const store = new Map<string, Rec>();
const log: { op: string; cal: string; id?: string; send?: string; body?: unknown }[] = [];
let seq = 0;
const state = { requestedScopes: [] as string[], granted: null as string[] | null };
const base = (id: string, o: Partial<EventDetail> = {}): EventDetail => ({
  id, status: "confirmed", summary: "Họp " + id, description: null, location: null,
  start: { dateTime: dt(day(10), "09:00") }, end: { dateTime: dt(day(10), "10:00") }, allDay: false, attendees: [], guestsCanModify: false, guestsCanInviteOthers: true, guestsCanSeeOtherGuests: true,
  meetLink: null, reminders: { useDefault: true, overrides: [] }, recurrence: [], recurringEventId: null, originalStart: null, colorId: null, busy: true, visibility: null,
  organizer: { email: ME, name: null, self: true }, canEdit: true, etag: "e", updated: new Date().toISOString(), htmlLink: null, soeTaskId: null, ...o,
});
const put = (d: EventDetail, cal = CAL) => void store.set(cal + "|" + d.id, { cal, d });
const guestOf = (email: string, responseStatus: "needsAction" | "accepted" | "declined" | "tentative" = "needsAction", self = false) => ({ email, name: null, responseStatus, self, organizer: false, optional: false, resource: false });
const cacheRows = async (): Promise<{ event_id: string; title: string }[]> =>
  (await t.c.db.db.execute(sql`SELECT event_id, title FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid ORDER BY event_id`)).rows as { event_id: string; title: string }[];
const signals = async (): Promise<number> => {
  await drainOutbox(t);
  return Number(((await t.c.db.db.execute(sql`SELECT count(*)::int AS n FROM outbox /*scope:system*/ WHERE event = 'ws.calendar.changed' AND payload->>'user_id' = ${org.userA1.id}`)).rows[0] as { n: number }).n);
};
const asEvent = (d: EventDetail): GoogleEvent => ({ id: d.id, status: d.status, summary: d.summary, allDay: d.allDay, busy: d.busy, soeTaskId: d.soeTaskId, start: "date" in d.start ? d.start.date : d.start.dateTime, end: "date" in d.end ? d.end.date : d.end.dateTime, selfResponse: d.attendees.find((a) => a.self)?.responseStatus ?? null });

const fake: GoogleApi = {
  authUrl: ({ state: s, scopes }) => {
    state.requestedScopes = scopes;
    return "https://accounts.example/auth?state=" + s;
  },
  exchangeCode: async (code) => ({ accessToken: "at-" + code, refreshToken: "rt-1", scope: (state.granted ?? state.requestedScopes).join(" "), email: ME, expiresIn: 3600 }),
  refresh: async () => ({ accessToken: "access-1", expiresIn: 3600 }),
  revoke: async () => undefined,
  listCalendars: async () => [{ id: CAL, summary: "Lịch chính", primary: true, owned: true }],
  // singleEvents: a series shows as its instances, not as the master
  listEvents: async (_t, cal) => [...store.values()].filter((r) => r.cal === cal && !(r.d.recurrence.length > 0 && !r.d.recurringEventId)).map((r) => asEvent(r.d)),
  getEvent: async () => null,
  createEvent: async () => Promise.reject(new Error("not used")),
  patchEvent: async () => null,
  deleteEvent: async () => undefined,
  driveFile: async () => null,
  getEventDetail: async (_t, cal, id) => {
    const r = store.get(cal + "|" + id);
    return r ? structuredCloneOf(r.d) : null;
  },
  insertEvent: async (_t, cal, w, send) => {
    const id = "n" + ++seq;
    const d = base(id, {
      summary: w.summary ?? null, description: w.description ?? null, location: w.location ?? null, start: w.start!, end: w.end!, allDay: "date" in w.start!,
      attendees: (w.attendees ?? []).map((a) => guestOf(a.email, a.responseStatus ?? "needsAction")), meetLink: w.meet ? "https://meet.example/" + id : null,
      recurrence: w.recurrence ?? [], reminders: w.reminders ? { useDefault: w.reminders.useDefault, overrides: w.reminders.overrides ?? [] } : { useDefault: true, overrides: [] },
    });
    put(d, cal);
    log.push({ op: "insert", cal, id, send, body: w });
    return structuredCloneOf(d);
  },
  modifyEvent: async (_t, cal, id, w, send) => {
    const r = store.get(cal + "|" + id);
    if (!r) return null;
    const prior = new Map(r.d.attendees.map((a) => [a.email, a.responseStatus]));
    const d = r.d;
    if (w.summary !== undefined) d.summary = w.summary;
    if (w.start) d.start = w.start;
    if (w.end) d.end = w.end;
    if (w.attendees) d.attendees = w.attendees.map((a) => guestOf(a.email, a.responseStatus ?? prior.get(a.email) ?? "needsAction"));
    if (w.meet) d.meetLink = "https://meet.example/" + id;
    if (w.recurrence) d.recurrence = w.recurrence;
    log.push({ op: "modify", cal, id, send, body: w });
    return structuredCloneOf(d);
  },
  removeEvent: async (_t, cal, id, send) => {
    store.delete(cal + "|" + id);
    for (const [k, r] of [...store]) if (r.d.recurringEventId === id) store.delete(k);
    log.push({ op: "remove", cal, id, send });
  },
  respondEvent: async (_t, cal, id, response, send) => {
    const r = store.get(cal + "|" + id);
    const me = r?.d.attendees.find((a) => a.self);
    if (!r || !me) return null;
    me.responseStatus = response;
    log.push({ op: "respond", cal, id, send, body: response });
    return structuredCloneOf(r.d);
  },
  listInstances: async (_t, cal, masterId, before) =>
    [...store.values()].filter((r) => r.cal === cal && r.d.recurringEventId === masterId && (!before || msOf(r.d.originalStart ?? r.d.start) < before.getTime()))
      .map((r) => ({ id: r.d.id, start: r.d.start, originalStart: r.d.originalStart ?? r.d.start })).sort((x, y) => msOf(x.originalStart) - msOf(y.originalStart)),
  searchDirectory: async () => [],
  listPeerEvents: async () => null,
  freeBusy: async () => [],
  sheetMeta: async () => null,
  sheetRead: async () => [],
  sheetAppend: async () => ({ updatedRange: "" }),
  sheetWrite: async () => {},
};
function structuredCloneOf<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

const link = async (who: Call, userId: string) => {
  const { url } = await who("workspace.google.connect", { calendar: true, drive: false });
  const r = await t.app.inject({ method: "GET", url: "/api/google/link/callback?code=abc&state=" + encodeURIComponent(new URL(url).searchParams.get("state")!), headers: devHeaders(userId) });
  return r.headers.location as string;
};
/** A weekly series on Mondays: master M and instances M_1..M_n (one per week, from day 10). */
function series(n: number, o: { count?: number; id?: string } = {}) {
  const id = o.id ?? "M";
  const rule = ["RRULE:FREQ=WEEKLY;BYDAY=MO" + (o.count ? ";COUNT=" + o.count : "")];
  put(base(id, { recurrence: rule, attendees: [guestOf(ME, "accepted", true), guestOf("x@example.com")] }));
  for (let k = 1; k <= n; k++) {
    const date = day(10 + (k - 1) * 7);
    put(base(id + "_" + k, { recurringEventId: id, attendees: [guestOf(ME, "accepted", true), guestOf("x@example.com")], summary: "Họp " + id, originalStart: { dateTime: dt(date, "09:00") }, start: { dateTime: dt(date, "09:00") }, end: { dateTime: dt(date, "10:00") } }));
  }
  return { rule, date: (k: number) => day(10 + (k - 1) * 7) };
}
const reset = () => {
  store.clear();
  log.length = 0;
};

beforeAll(async () => {
  t = await makeApp({ GOOGLE_CLIENT_ID: "cid.apps.example", GOOGLE_CLIENT_SECRET: "csecret" });
  org = await seedOrg(t);
  setGoogleApi(fake);
  a1 = as(t, org.userA1.id);
  a2 = as(t, org.userA2.id);
  guest = as(t, org.guestData.id);
});
afterAll(async () => {
  setGoogleApi(null);
  await t.close();
});

describe("helpers of a series", () => {
  it("UNTIL: one second before a timed instance, the day before an all-day one", () => {
    expect(untilBefore({ dateTime: "2026-12-21T02:00:00.000Z" })).toBe("20261221T015959Z");
    expect(untilBefore({ date: "2026-12-01" })).toBe("20261130");
    expect(untilBefore({ date: "2026-03-01" })).toBe("20260228");
  });
  it("cut replaces COUNT and an older UNTIL and keeps EXDATE; the new series keeps only RRULE with COUNT lowered", () => {
    expect(cutRecurrence(["RRULE:FREQ=WEEKLY;COUNT=10;BYDAY=MO", "EXDATE:20261228T020000Z"], "20261221T015959Z")).toEqual(["RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20261221T015959Z", "EXDATE:20261228T020000Z"]);
    expect(cutRecurrence(["RRULE:FREQ=DAILY;UNTIL=20270101T000000Z"], "20261201")).toEqual(["RRULE:FREQ=DAILY;UNTIL=20261201"]);
    expect(tailRecurrence(["RRULE:FREQ=WEEKLY;COUNT=10", "EXDATE:20261228T020000Z"], 2)).toEqual(["RRULE:FREQ=WEEKLY;COUNT=8"]);
    expect(tailRecurrence(["RRULE:FREQ=WEEKLY;COUNT=2"], 5)).toEqual(["RRULE:FREQ=WEEKLY;COUNT=1"]);
    expect(tailRecurrence(["RRULE:FREQ=WEEKLY"], 5)).toEqual(["RRULE:FREQ=WEEKLY"]);
  });
  it("shift: the time of day of the series follows an instance, the date stays", () => {
    const master: EventWhen = { dateTime: "2026-12-07T02:00:00.000Z", timeZone: "Asia/Ho_Chi_Minh" };
    expect(shiftWhen(master, { dateTime: "2026-12-21T02:00:00.000Z" }, { dateTime: "2026-12-21T03:30:00.000Z" })).toEqual({ dateTime: "2026-12-07T03:30:00.000Z", timeZone: "Asia/Ho_Chi_Minh" });
    expect(shiftWhen({ date: "2026-12-07" }, { date: "2026-12-21" }, { date: "2026-12-22" })).toEqual({ date: "2026-12-08" });
  });
});

describe("rights and the link", () => {
  it("a Guest is refused; a person without a link gets google_not_linked", async () => {
    expect((await fails(guest("calendar.event.get", { calendar_id: CAL, event_id: "x" }))).code).toBe("forbidden");
    expect((await fails(a2("calendar.event.create", { summary: "x", start: { date: day(3) }, end: { date: day(4) } }))).details.reason).toBe("google_not_linked");
  });
  it("connecting asks for the calendar, the directory and free/busy", async () => {
    expect(await link(a1, org.userA1.id)).toContain("google=ok");
    expect(state.requestedScopes).toEqual(expect.arrayContaining([SCOPES.calendar, SCOPES.calendarList, SCOPES.directoryRead, SCOPES.calendarFreebusy]));
    expect(await a1("workspace.google.status")).toMatchObject({ status: "ok", calendar_write: true });
  });
  it("a link made before the new grants: reading works, writing asks to connect again (needs_reconsent), the task write of 10T is not blocked", async () => {
    reset();
    put(base("old1"));
    await t.c.db.db.execute(sql`UPDATE ws_google_links SET scopes = ${`{${SCOPES.calendar}}`}::text[] /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`);
    expect(await a1("workspace.google.status")).toMatchObject({ status: "needs_reconsent", calendar_write: true });
    expect((await a1("calendar.event.get", { calendar_id: CAL, event_id: "old1" })).id).toBe("old1");
    expect((await fails(a1("calendar.event.create", { summary: "x", start: { date: day(3) }, end: { date: day(4) } }))).details.reason).toBe("google_needs_reconsent");
    expect((await fails(a1("calendar.event.delete", { calendar_id: CAL, event_id: "old1" }))).details.reason).toBe("google_needs_reconsent");
    const task = await a1("workspace.task.create", { name: "Họp quyền", kind: "meeting", assignee_id: org.userA1.id, plan_start: dt(day(5), "11:00"), plan_end: dt(day(5), "12:00") });
    expect(await a1("workspace.task.gcal.get", { id: task.id })).toMatchObject({ can_write: true, blocked: null });
    await t.c.db.db.execute(sql`UPDATE ws_google_links SET scopes = ${`{${[SCOPES.calendar, SCOPES.calendarList, SCOPES.directoryRead, SCOPES.calendarFreebusy].join(",")}}`}::text[] /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`);
    expect(await a1("workspace.google.status")).toMatchObject({ status: "ok" });
  });
});

describe("a single event", () => {
  it("create with guests and Meet: Google gets the guests, sendUpdates and the Meet request; the cache and the signal follow at once", async () => {
    reset();
    const before = await signals();
    const out = await a1("calendar.event.create", {
      summary: "Họp khách", description: "Chuẩn bị", location: "Phòng 3", start: { date_time: dt(day(12), "14:00"), time_zone: "Asia/Ho_Chi_Minh" }, end: { date_time: dt(day(12), "15:00"), time_zone: "Asia/Ho_Chi_Minh" },
      attendees: [{ email: "khach@example.com" }, { email: "b@example.com", optional: true }], meet: true, send_updates: "all", reminders: { use_default: false, overrides: [{ method: "popup", minutes: 15 }] },
    });
    expect(out).toMatchObject({ calendar_id: CAL, summary: "Họp khách", all_day: false, meet_link: expect.stringContaining("meet.example"), can_edit: true });
    expect(out.attendees.map((a: { email: string }) => a.email)).toEqual(["khach@example.com", "b@example.com"]);
    const call = log.find((l) => l.op === "insert")!;
    expect(call).toMatchObject({ cal: CAL, send: "all" });
    expect(call.body).toMatchObject({ meet: true, attendees: [{ email: "khach@example.com" }, { email: "b@example.com", optional: true }], reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 15 }] } });
    expect(await cacheRows()).toEqual([{ event_id: out.id, title: "Họp khách" }]);
    expect(await signals()).toBe(before + 1);
    expect((await a1("calendar.event.get", { calendar_id: CAL, event_id: out.id })).location).toBe("Phòng 3");
  });
  it("an all-day event is cached from midnight to midnight; the end must come after the start and be the same kind", async () => {
    const out = await a1("calendar.event.create", { summary: "Nghỉ", start: { date: day(20) }, end: { date: day(21) } });
    expect(out.all_day).toBe(true);
    const row = (await t.c.db.db.execute(sql`SELECT all_day FROM ws_calendar_events /*scope:system*/ WHERE event_id = ${out.id}`)).rows[0] as { all_day: boolean };
    expect(row.all_day).toBe(true);
    expect((await fails(a1("calendar.event.create", { summary: "x", start: { date_time: dt(day(3), "10:00") }, end: { date_time: dt(day(3), "09:00") } }))).details.reason).toBe("calendar_time_order");
    expect((await fails(a1("calendar.event.create", { summary: "x", start: { date: day(3) }, end: { date_time: dt(day(4), "09:00") } }))).details.reason).toBe("calendar_time_kind");
    expect((await fails(a1("calendar.event.create", { summary: "x", start: { date: day(3) } }))).details.reason).toBe("calendar_time_missing");
  });
  it("update: only the fields sent change, the guests keep their answers, the cache follows, a person who may not edit is refused", async () => {
    reset();
    put(base("s1", { attendees: [guestOf(ME, "accepted", true), guestOf("keep@example.com", "declined")] }));
    await a1("calendar.event.update", { calendar_id: CAL, event_id: "s1", summary: "Đổi tên", start: { date_time: dt(day(10), "13:00") }, end: { date_time: dt(day(10), "14:00") }, attendees: [{ email: "keep@example.com" }, { email: "new@example.com" }], send_updates: "externalOnly" });
    const c = log.find((l) => l.op === "modify")!;
    expect(c).toMatchObject({ id: "s1", send: "externalOnly" });
    expect(c.body).toMatchObject({ summary: "Đổi tên", attendees: [{ email: "keep@example.com", responseStatus: "declined" }, { email: "new@example.com" }] });
    expect(c.body as EventWrite).not.toHaveProperty("description");
    expect((await cacheRows()).find((r) => r.event_id === "s1")?.title).toBe("Đổi tên");
    put(base("ro", { canEdit: false, organizer: { email: "boss@example.com", name: null, self: false } }));
    expect((await fails(a1("calendar.event.update", { calendar_id: CAL, event_id: "ro", summary: "x" }))).details.reason).toBe("calendar_event_not_editable");
    expect((await fails(a1("calendar.event.delete", { calendar_id: CAL, event_id: "ro" }))).details.reason).toBe("calendar_event_not_editable");
    expect((await fails(a1("calendar.event.update", { calendar_id: CAL, event_id: "gone", summary: "x" }))).details.reason).toBe("calendar_event_gone");
  });
  it("delete removes it from Google and the cache", async () => {
    await a1("calendar.event.delete", { calendar_id: CAL, event_id: "s1", send_updates: "all" });
    expect(log.find((l) => l.op === "remove")).toMatchObject({ id: "s1", send: "all" });
    expect((await cacheRows()).some((r) => r.event_id === "s1")).toBe(false);
  });
  it("a calendar the person did not choose is not cached, but the signal still goes", async () => {
    reset();
    const before = await signals();
    const setIds = (ids: string) => t.c.db.db.execute(sql`UPDATE ws_google_links SET calendar_ids = ${ids}::text[] /*scope:system*/ WHERE user_id = ${org.userA1.id}::uuid`);
    await setIds("{other@example.com}");
    try {
      const out = await a1("calendar.event.create", { calendar_id: "team@example.com", summary: "Team", start: { date: day(3) }, end: { date: day(4) } });
      expect((await cacheRows()).some((r) => r.event_id === out.id)).toBe(false);
      expect(await signals()).toBe(before + 1);
    } finally {
      await setIds("{}");
    }
  });
});

describe("a series", () => {
  it("this: only that instance is patched; \"this\" with a new rule is refused", async () => {
    reset();
    series(4);
    await a1("calendar.event.update", { calendar_id: CAL, event_id: "M_2", scope: "this", summary: "Chỉ lần này" });
    expect(log.filter((l) => l.op === "modify").map((l) => l.id)).toEqual(["M_2"]);
    expect((await cacheRows()).find((r) => r.event_id === "M_2")?.title).toBe("Chỉ lần này");
    expect((await fails(a1("calendar.event.update", { calendar_id: CAL, event_id: "M_2", scope: "this", recurrence: ["RRULE:FREQ=DAILY"] }))).details.reason).toBe("calendar_scope_recurrence");
  });
  it("all: the series is patched; a new time from an instance moves the time of day of the series, not its date", async () => {
    reset();
    const s = series(3);
    await a1("calendar.event.update", { calendar_id: CAL, event_id: "M_2", scope: "all", summary: "Cả chuỗi", start: { date_time: dt(s.date(2), "10:30") }, end: { date_time: dt(s.date(2), "11:30") } });
    const c = log.filter((l) => l.op === "modify");
    expect(c.map((l) => l.id)).toEqual(["M"]);
    const w = c[0]!.body as EventWrite;
    expect(w.summary).toBe("Cả chuỗi");
    expect(w.start).toMatchObject({ dateTime: dt(s.date(1), "10:30") });
    expect(w.end).toMatchObject({ dateTime: dt(s.date(1), "11:30") });
  });
  it("following (3rd of 5, COUNT=5): a new series from that instance with COUNT=3, the old one ends just before it, guests carry over", async () => {
    reset();
    const s = series(5, { count: 5 });
    const out = await a1("calendar.event.update", { calendar_id: CAL, event_id: "M_3", scope: "following", summary: "Từ đây", send_updates: "all" });
    const ins = log.find((l) => l.op === "insert")!;
    const cut = log.find((l) => l.op === "modify")!;
    expect(log.map((l) => l.op)).toEqual(["insert", "modify"]);
    expect(out.id).toBe(ins.id);
    expect(ins.send).toBe("all");
    expect(ins.body).toMatchObject({ summary: "Từ đây", start: { dateTime: dt(s.date(3), "09:00") }, end: { dateTime: dt(s.date(3), "10:00") }, recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3"], attendees: [{ email: ME }, { email: "x@example.com" }] });
    expect(cut).toMatchObject({ id: "M", send: "none" });
    const until = untilBefore({ dateTime: dt(s.date(3), "09:00") });
    expect((cut.body as EventWrite).recurrence).toEqual(["RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=" + until]);
  });
  it("following from the first instance changes the whole series (no new series); if the cut fails the new series is removed again", async () => {
    reset();
    series(3);
    await a1("calendar.event.update", { calendar_id: CAL, event_id: "M_1", scope: "following", summary: "Từ đầu" });
    expect(log.map((l) => l.op + ":" + l.id)).toEqual(["modify:M"]);
    reset();
    series(3);
    const real = fake.modifyEvent;
    fake.modifyEvent = async () => {
      throw new Error("Google down");
    };
    await expect(a1("calendar.event.update", { calendar_id: CAL, event_id: "M_2", scope: "following", summary: "Lỗi" })).rejects.toBeTruthy();
    fake.modifyEvent = real;
    expect(log.map((l) => l.op)).toEqual(["insert", "remove"]);
    expect([...store.keys()].filter((k) => k.includes("|n"))).toEqual([]);
  });
  it("delete: this, following (cut with UNTIL), the first instance following, and all; the cache is read again each time", async () => {
    reset();
    series(4);
    await a1("calendar.event.delete", { calendar_id: CAL, event_id: "M_2", scope: "this" });
    expect(log.pop()).toMatchObject({ op: "remove", id: "M_2" });
    expect((await cacheRows()).map((r) => r.event_id)).toEqual(["M_1", "M_3", "M_4"]);
  });
  it("delete following and all", async () => {
    reset();
    const s = series(4);
    await a1("calendar.event.delete", { calendar_id: CAL, event_id: "M_3", scope: "following" });
    const cut = log.pop()!;
    expect(cut).toMatchObject({ op: "modify", id: "M" });
    expect((cut.body as EventWrite).recurrence).toEqual(["RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=" + untilBefore({ dateTime: dt(s.date(3), "09:00") })]);
    log.length = 0;
    await a1("calendar.event.delete", { calendar_id: CAL, event_id: "M_1", scope: "following" });
    expect(log).toEqual([{ op: "remove", cal: CAL, id: "M", send: "none" }]);
    expect((await cacheRows()).filter((r) => r.event_id.startsWith("M_"))).toEqual([]);
    reset();
    series(3);
    await a1("calendar.event.delete", { calendar_id: CAL, event_id: "M_2", scope: "all" });
    expect(log).toEqual([{ op: "remove", cal: CAL, id: "M", send: "none" }]);
  });
});

describe("answering an invitation", () => {
  it("accepts one instance or the whole series; a person who is not a guest gets calendar_cannot_respond", async () => {
    reset();
    series(3);
    const one = await a1("calendar.event.respond", { calendar_id: CAL, event_id: "M_2", response: "declined" });
    expect(log.pop()).toMatchObject({ op: "respond", id: "M_2", body: "declined" });
    expect(one.id).toBe("M_2");
    await a1("calendar.event.respond", { calendar_id: CAL, event_id: "M_2", response: "tentative", scope: "all", send_updates: "all" });
    expect(log.pop()).toMatchObject({ op: "respond", id: "M", send: "all", body: "tentative" });
    put(base("solo"));
    expect((await fails(a1("calendar.event.respond", { calendar_id: CAL, event_id: "solo", response: "accepted" }))).details.reason).toBe("calendar_cannot_respond");
  });
  it("my own answer is kept in the cache and listed as response_status; an event I am not a guest of has none", async () => {
    reset();
    put(base("inv", { organizer: { email: "chu@example.com", name: null, self: false }, attendees: [guestOf("chu@example.com", "accepted"), guestOf(ME, "needsAction", true)] }));
    put(base("own"));
    await a1("calendar.sync", {});
    const answers = async () => Object.fromEntries(((await a1("calendar.event.list", { from: day(9), to: day(11) })) as { items: { event_id: string; response_status: string | null }[] }).items.map((i) => [i.event_id, i.response_status]));
    expect(await answers()).toEqual({ inv: "needsAction", own: null });
    await a1("calendar.event.respond", { calendar_id: CAL, event_id: "inv", response: "declined" });
    expect(await answers()).toEqual({ inv: "declined", own: null });
    const row = (await t.c.db.db.execute(sql`SELECT self_response FROM ws_calendar_events /*scope:system*/ WHERE event_id = 'inv' AND user_id = ${org.userA1.id}::uuid`)).rows[0] as { self_response: string };
    expect(row.self_response).toBe("declined");
  });
});

describe("creating a task from an event", () => {
  const out = (r: unknown) => r as { id: string; name: string; kind: string; plan_start: string; plan_end: string; source_ref: string | null };
  it("copies name and hours, is a meeting with guests, idempotent, and calendar.event.get tells the task", async () => {
    reset();
    put(base("solo", { summary: "Soạn kịch bản" }));
    put(base("withg", { summary: "Họp khách", meetLink: "https://meet.google.com/abc-defg-hij", attendees: [guestOf(ME, "accepted", true), guestOf("x@example.com")] }));
    const none = (await a1("calendar.event.get", { calendar_id: CAL, event_id: "solo" })) as { task_id: string | null };
    expect(none.task_id).toBeNull();
    const a = out(await a1("calendar.event.to_task", { calendar_id: CAL, event_id: "solo" }));
    expect(a).toMatchObject({ name: "Soạn kịch bản", kind: "task", plan_start: dt(day(10), "09:00"), plan_end: dt(day(10), "10:00") });
    expect(log.filter((l) => l.op !== "get")).toEqual([]);
    const again = out(await a1("calendar.event.to_task", { calendar_id: CAL, event_id: "solo", name: "Khác" }));
    expect(again.id).toBe(a.id);
    expect(((await a1("calendar.event.get", { calendar_id: CAL, event_id: "solo" })) as { task_id: string }).task_id).toBe(a.id);
    expect(out(await a1("calendar.event.to_task", { calendar_id: CAL, event_id: "withg", name: "Họp (việc)", priority: "high" }))).toMatchObject({ name: "Họp (việc)", kind: "meeting", meeting: { link: "https://meet.google.com/abc-defg-hij" } });
  });
  it("an all-day event becomes 00:00 to 24:00; a Guest is refused", async () => {
    reset();
    put(base("ad", { allDay: true, summary: "Nghỉ", start: { date: day(12) }, end: { date: day(13) } }));
    const r = out(await a1("calendar.event.to_task", { calendar_id: CAL, event_id: "ad" }));
    expect(r.plan_start).toBe(dt(day(12), "00:00"));
    expect(r.plan_end).toBe(dt(day(13), "00:00"));
    await fails(guest("calendar.event.to_task", { calendar_id: CAL, event_id: "ad" }));
  });
});

describe("the test instance", () => {
  it("APP_ENV=test refuses every write of the Lịch menu, reading goes through", async () => {
    const calls: string[] = [];
    const inner = { ...fake, getEventDetail: async () => (calls.push("get"), null) } as GoogleApi;
    setGoogleApi(inner);
    const api = googleApi(loadConfig({ NODE_ENV: "development", DATABASE_URL: "postgres://x", APP_ENV: "test" }));
    await expect(api.insertEvent("t", "c", {}, "none")).rejects.toThrow("Bị chặn ở bản test");
    await expect(api.modifyEvent("t", "c", "e", {}, "none")).rejects.toThrow("Bị chặn ở bản test");
    await expect(api.removeEvent("t", "c", "e", "none")).rejects.toThrow("Bị chặn ở bản test");
    await expect(api.respondEvent("t", "c", "e", "accepted", "none")).rejects.toThrow("Bị chặn ở bản test");
    expect(await api.getEventDetail("t", "c", "e")).toBeNull();
    expect(calls).toEqual(["get"]);
    setGoogleApi(fake);
  });
});
