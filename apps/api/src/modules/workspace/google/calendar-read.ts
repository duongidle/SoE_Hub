import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import type { Executor } from "@soe/db";
import type { Subscriber } from "../../../core/outbox-dispatcher";
import type { Config } from "../../../config";
import { defineCommand, defineQuery } from "../../../core/registry";
import { emitCalendarSyncRequested } from "../events";
import { requireMember, type Ctx } from "../tasks";
import { viewerOf } from "../visibility";
import { AHEAD_DAYS, BACK_DAYS, eventBounds, syncUser } from "./calendar";
import { session } from "./events";
import { googleApi, googleConfigured, SCOPES, type GoogleCalendar, type PeerEvent, type ResponseStatus } from "./client";
import { accessTokenFor, getLink, hasCalendarScope, linkState, type LinkRow } from "./link";

/**
 * Reading the calendar for the Lịch menu and the Lịch of Workhub (design module10 8.3, 10U-A2). One command reads the range for both screens
 * (`calendar.event.list`): the cache `ws_calendar_events` answers at once, the part of the range outside the cache window is read straight from Google
 * (not kept), and a cache older than 25 seconds is read again in the background (the outbox event `ws.calendar.sync_requested`, handled in the worker),
 * which sends `ws.calendar.changed` when something differs. Other people's calendars are read straight from Google and never stored.
 */
const READ = "workspace:task:read" as const;
const DAY = 86400_000;
const VN = "+07:00";
/** The cache is read again in the background when the last sync of the person is older than this (a screen that stays open asks every 30 seconds, so it must be shorter than that; 10U-D). */
export const STALE_MS = 25_000;
const MAX_RANGE_DAYS = 100;
const MAX_PEOPLE = 10;
/** An email, or the id of a calendar subscribed to (a holiday calendar's id is like an email: `en.vietnamese#holiday@group.v.calendar.google.com`). */
const CAL_ID = /^[^\s,@]+@[^\s,@]+$/;
const CALENDARS_TTL_MS = 5 * 60_000;

// ---- shapes ---------------------------------------------------------------------------------------------------------------------------------------
const Day = z.iso.date();
const RangeIn = { from: Day, to: Day };
export const CalendarItem = z.object({
  /** The id of the cache row (the "Gắn vào deal" of the Lịch of Workhub uses it); null for an event read straight from Google. */
  id: z.string().nullable(),
  calendar_id: z.string(),
  event_id: z.string(),
  title: z.string(),
  start: z.string(), end: z.string(), all_day: z.boolean(), busy: z.boolean(),
  source: z.enum(["cache", "google"]),
  /** My own answer when I am a guest of the event (`needsAction`, `accepted`, `declined`, `tentative`); null otherwise. */
  response_status: z.enum(["needsAction", "accepted", "declined", "tentative"]).nullable(),
  /** The colour picked for this event in Google ("1".."11"); null = the colour of its calendar. */
  color_id: z.string().nullable(),
});
const CalendarInfo = z.object({ id: z.string(), summary: z.string(), primary: z.boolean(), /** I own it; false = a calendar I only subscribed to (read live, never ticked here). */ owned: z.boolean(), color: z.string().nullable(), selected: z.boolean() });
const ListOut = z.object({
  /** False: no Google link with the calendar on (the screen shows "Nối Google Calendar"). */
  linked: z.boolean(),
  /** `ok`, `revoked` or `needs_reconsent` (reading still works with the old grants; writing and people search ask to connect again). */
  state: z.enum(["ok", "revoked", "needs_reconsent"]).nullable(),
  calendars: z.array(CalendarInfo),
  /** False: the calendar list could not be read from Google, so `calendars` only holds the ids chosen. */
  calendars_loaded: z.boolean(),
  items: z.array(CalendarItem),
  last_sync_at: z.string().nullable(), last_error: z.string().nullable(),
  /** The cache was older than a minute: it is being read again; a `ws.calendar.changed` signal follows when something differs. */
  syncing: z.boolean(),
});
const PersonItem = z.object({ id: z.string().nullable(), title: z.string().nullable(), start: z.string(), end: z.string(), all_day: z.boolean(), busy: z.boolean(), visibility: z.string().nullable(),
  /** The answer of the owner of that calendar (`needsAction`, `accepted`, `declined`, `tentative`); null when they are not a guest or Google shows only the busy time. Never the guest list. */
  response_status: z.enum(["needsAction", "accepted", "declined", "tentative"]).nullable() });
const PersonOut = z.object({
  email: z.string(),
  /** `details`: the events as the person shares them; `busy`: only busy blocks (free/busy); `none`: the caller may not see this calendar. */
  access: z.enum(["details", "busy", "none"]),
  items: z.array(PersonItem),
  /** Google failed for this person for another reason than a right (the others still answer). */
  error: z.string().nullable(),
});

// ---- range ----------------------------------------------------------------------------------------------------------------------------------------
/** The instants of a range of dates (Vietnam days, both ends included). */
export function rangeOf(from: string, to: string): { min: Date; max: Date } {
  const min = new Date(from + "T00:00:00" + VN);
  const max = new Date(new Date(to + "T00:00:00" + VN).getTime() + DAY);
  if (!(max > min)) throw new AppError("validation_error", "Ngày kết thúc phải sau hoặc bằng ngày bắt đầu.", { reason: "calendar_range_order" });
  if ((max.getTime() - min.getTime()) / DAY > MAX_RANGE_DAYS) throw new AppError("validation_error", "Chỉ đọc tối đa " + MAX_RANGE_DAYS + " ngày một lần.", { reason: "calendar_range_too_long" });
  return { min, max };
}

type CacheRow = { id: string; calendar_id: string; event_id: string; title: string; starts_at: Date; ends_at: Date; all_day: boolean; busy: boolean; self_response: string | null; color_id: string | null };
/** The one place that reads the cache for a range: used by `calendar.event.list` and by the older `workspace.google.event.list`. */
export async function cachedItems(db: Executor, userId: string, min: Date, max: Date, calendarIds?: string[]): Promise<z.infer<typeof CalendarItem>[]> {
  const arr = calendarIds ? "{" + calendarIds.map((c) => '"' + c.replace(/["\\]/g, "") + '"').join(",") + "}" : null;
  const only = arr !== null ? sql` AND calendar_id = ANY(${arr}::text[])` : sql``;
  const r = await db.execute(sql`SELECT id, calendar_id, event_id, title, starts_at, ends_at, all_day, busy, self_response, color_id FROM ws_calendar_events /*scope:system*/
    WHERE user_id = ${userId}::uuid AND starts_at < ${max.toISOString()}::timestamptz AND ends_at > ${min.toISOString()}::timestamptz${only} ORDER BY starts_at, id LIMIT 2000`);
  return (r.rows as unknown as CacheRow[]).map((x) => ({ id: x.id, calendar_id: x.calendar_id, event_id: x.event_id, title: x.title, start: new Date(x.starts_at).toISOString(), end: new Date(x.ends_at).toISOString(), all_day: x.all_day, busy: x.busy, source: "cache" as const, response_status: (x.self_response as ResponseStatus | null) ?? null, color_id: x.color_id ?? null }));
}

// ---- calendars of the person (colour, name): read from Google, kept in memory for a few minutes ----------------------------------------------------
const calendarsMemo = new Map<string, { at: number; list: GoogleCalendar[] }>();
/** Tests only. */
export const forgetCalendars = (): void => calendarsMemo.clear();
async function googleCalendars(cfg: Config, userId: string, token: string, now: number): Promise<GoogleCalendar[]> {
  const hit = calendarsMemo.get(userId);
  if (hit && now - hit.at < CALENDARS_TTL_MS) return hit.list;
  const list = await googleApi(cfg).listCalendars(token);
  calendarsMemo.set(userId, { at: now, list });
  return list;
}
/** The ids of the calendars the person chose, or their primary one when none was chosen (`link.email` is the id of the primary calendar in Google). */
function chosenIds(link: LinkRow, list: GoogleCalendar[]): string[] {
  if (link.calendar_ids.length > 0) return link.calendar_ids;
  const p = list.find((c) => c.primary)?.id ?? link.email;
  return p ? [p] : [];
}

// ---- names of people for calendars that are only an email -----------------------------------------------------------------------------------------
// Google names a calendar by the email when nobody gave it a name of its own: a colleague's, and my own primary one (it follows the Google account that is linked, which may be another email than the SoE account). The name comes from the company directory, once, in the background: the
// calendar read never waits for it and the next read shows it. A miss is kept shorter than a hit, so the directory is not asked at every 30 seconds.
const namesMemo = new Map<string, { at: number; name: string | null }>();
const NAME_TTL_MS = 6 * 3600_000;
const NAME_MISS_TTL_MS = 15 * 60_000;
let pendingNames: Promise<void> = Promise.resolve();
/** Tests only. */
export const forgetNames = (): void => namesMemo.clear();
/** Tests only: resolves when the lookups started so far are done. */
export const settleNames = (): Promise<void> => pendingNames;
const fresh = (email: string, now: number): { name: string | null } | null => { const h = namesMemo.get(email); return h && now - h.at < (h.name ? NAME_TTL_MS : NAME_MISS_TTL_MS) ? h : null; };
async function calendarNames(ctx: Ctx, cfg: Config, me: string, token: string, list: GoogleCalendar[], now: number): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const asked: string[] = [];
  for (const c of list) {
    if (c.summary.toLowerCase() !== c.id.toLowerCase() || !c.id.includes("@")) continue; // a name the person gave it stays
    const email = c.id.toLowerCase();
    const hit = fresh(email, now);
    if (hit?.name) out.set(c.id, hit.name);
    else if (!hit) asked.push(email);
  }
  if (asked.length > 0) {
    const link = await getLink(ctx.db, me);
    if (link?.scopes.includes(SCOPES.directoryRead)) {
      const api = googleApi(cfg);
      pendingNames = pendingNames.then(async () => {
        for (const email of asked) {
          if (fresh(email, Date.now())) continue;
          let name: string | null = null;
          try { name = (await api.searchDirectory(token, email, 5)).find((p) => p.email.toLowerCase() === email)?.name ?? null; } catch { /* kept as a miss */ }
          namesMemo.set(email, { at: Date.now(), name });
        }
      });
    }
  }
  return out;
}

// ---- the background read ----------------------------------------------------------------------------------------------------------------------------
/** Asks the worker for a new read unless one was asked in the last `STALE_MS` (this also keeps a failing read from being asked at every screen open). */
async function requestSync(ctx: Ctx, userId: string): Promise<void> {
  const recent = await ctx.db.execute(sql`SELECT 1 FROM outbox /*scope:system*/ WHERE event = 'ws.calendar.sync_requested' AND aggregate_id = ${userId} AND created_at > now() - make_interval(secs => ${STALE_MS / 1000}) LIMIT 1`);
  if (recent.rows.length === 0) await emitCalendarSyncRequested(ctx, userId);
}

/** The worker side: reads one person's calendars again (a failure is kept on their link, like the job of 15 minutes; it never throws, so the outbox does not retry it). */
export function createCalendarSyncSubscriber(cfg: Config): Subscriber {
  return {
    name: "workspace.calendar_sync",
    match: (e) => e === "ws.calendar.sync_requested",
    async handle(ev, db) {
      if (!googleConfigured(cfg)) return;
      const userId = (ev.payload as { user_id: string }).user_id;
      const link = await getLink(db, userId);
      if (!link || link.status !== "ok" || (link.last_sync_at && Date.now() - new Date(link.last_sync_at).getTime() < 10_000)) return;
      try {
        await syncUser(db, cfg, userId);
      } catch (e) {
        await db.execute(sql`UPDATE ws_google_links SET last_error = ${e instanceof Error ? e.message.slice(0, 300) : "Lỗi không rõ"} /*scope:system*/ WHERE user_id = ${userId}::uuid`);
      }
    },
  };
}

// ---- calendar.event.list ----------------------------------------------------------------------------------------------------------------------------
export async function listCalendar(ctx: Ctx, cfg: Config, i: { from: string; to: string; calendar_ids?: string[] }, now = Date.now()): Promise<z.infer<typeof ListOut>> {
  requireMember(await viewerOf(ctx));
  const me = ctx.actor.userId;
  const { min, max } = rangeOf(i.from, i.to);
  const none = { linked: false, state: null, calendars: [], calendars_loaded: true, items: [], last_sync_at: null, last_error: null, syncing: false };
  const link = googleConfigured(cfg) ? await getLink(ctx.db, me) : null;
  if (!link || !link.calendar_on || !hasCalendarScope(link.scopes)) return none;
  const state = linkState(link);
  const ok = link.status === "ok";
  const base = { linked: true, state, last_sync_at: link.last_sync_at ? new Date(link.last_sync_at).toISOString() : null, last_error: link.last_error };
  // The calendars (names, colours): from Google, or only the chosen ids when Google cannot be asked (the link was revoked) or does not answer.
  let list: GoogleCalendar[] = [];
  let loaded = false;
  let token: string | null = null;
  if (ok) {
    token = await accessTokenFor(ctx.db, cfg, me);
    try {
      list = await googleCalendars(cfg, me, token, now);
      loaded = true;
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
    }
  }
  // The cache and the capacity hold only the calendars I own; the others (subscribed ones) are listed with owned false and are never ticked here (the screen reads them live, like another person's calendar).
  const owned = new Set(loaded ? list.filter((c) => c.owned).map((c) => c.id) : []);
  const chosen = chosenIds(link, list).filter((id) => !loaded || owned.has(id));
  const names = loaded && token ? await calendarNames(ctx, cfg, me, token, list, now) : new Map<string, string>();
  const calendars = (loaded ? list : chosen.map((id) => ({ id, summary: id, primary: false, owned: true, color: null as string | null }))).map((c) => ({ id: c.id, summary: names.get(c.id) ?? c.summary, primary: c.primary, owned: c.owned, color: c.color ?? null, selected: c.owned && chosen.includes(c.id) }));
  const wanted = i.calendar_ids ? chosen.filter((c) => i.calendar_ids!.includes(c)) : chosen;
  const items = await cachedItems(ctx.db, me, min, max, wanted);
  // The part of the range outside the cache window is read from Google for the chosen calendars; it is not stored.
  if (ok && token && wanted.length > 0) {
    const winMin = new Date(now - BACK_DAYS * DAY);
    const winMax = new Date(now + AHEAD_DAYS * DAY);
    const outside: [Date, Date][] = [];
    if (min < winMin) outside.push([min, new Date(Math.min(max.getTime(), winMin.getTime()))]);
    if (max > winMax) outside.push([new Date(Math.max(min.getTime(), winMax.getTime())), max]);
    const api = googleApi(cfg);
    for (const [a, b] of outside) {
      const read = await Promise.all(wanted.map(async (cal) => ({ cal, events: await api.listEvents(token!, cal, a, b) })));
      for (const { cal, events } of read) {
        for (const e of events) {
          if (e.soeTaskId || e.status === "cancelled") continue;
          const t = eventBounds(e);
          if (!(t.end > t.start)) continue;
          items.push({ id: null, calendar_id: cal, event_id: e.id, title: (e.summary ?? "(Không có tiêu đề)").slice(0, 300), start: t.start.toISOString(), end: t.end.toISOString(), all_day: e.allDay, busy: e.busy, source: "google", response_status: e.selfResponse ?? null, color_id: e.colorId ?? null });
        }
      }
    }
    items.sort((x, y) => x.start.localeCompare(y.start) || x.event_id.localeCompare(y.event_id));
  }
  const stale = !link.last_sync_at || now - new Date(link.last_sync_at).getTime() > STALE_MS;
  if (ok && stale) await requestSync(ctx, me);
  return { ...base, calendars, calendars_loaded: loaded, items, syncing: ok && stale };
}

// ---- people ---------------------------------------------------------------------------------------------------------------------------------------------
const PersonHit = z.object({ email: z.string(), name: z.string().nullable(), photo: z.string().nullable(), source: z.enum(["google", "soe"]) });
const likeEscape = (s: string): string => s.replace(/[\\%_]/g, (m) => "\\" + m);

export async function searchPeople(ctx: Ctx, cfg: Config, i: { q: string; limit: number }): Promise<{ source: "google" | "soe"; items: z.infer<typeof PersonHit>[] }> {
  const s = await session(ctx, cfg, false);
  if (s.link.scopes.includes(SCOPES.directoryRead)) {
    try {
      const found = await s.api.searchDirectory(s.token, i.q, i.limit);
      const seen = new Set<string>();
      const items = found.filter((p) => !seen.has(p.email.toLowerCase()) && !!seen.add(p.email.toLowerCase())).slice(0, i.limit).map((p) => ({ email: p.email, name: p.name, photo: p.photo, source: "google" as const }));
      return { source: "google", items };
    } catch (e) {
      // Directory sharing is off or the right is missing: look in the accounts of SoE Hub instead. Anything else is an error of Google.
      if (!(e instanceof AppError) || (e.details as { reason?: string } | undefined)?.reason !== "google_directory_unavailable") throw e;
    }
  }
  const like = "%" + likeEscape(i.q) + "%";
  const r = await ctx.db.execute(sql`SELECT full_name, email FROM users /*scope:system*/ WHERE kind = 'person' AND status = 'active' AND email IS NOT NULL
    AND (soe_unaccent(lower(full_name)) LIKE soe_unaccent(lower(${like})) ESCAPE '\\' OR lower(email) LIKE lower(${like}) ESCAPE '\\') ORDER BY full_name, id LIMIT ${i.limit}`);
  return { source: "soe", items: (r.rows as { full_name: string; email: string }[]).map((u) => ({ email: u.email, name: u.full_name, photo: null, source: "soe" as const })) };
}

const isoOf = (e: Pick<PeerEvent, "start" | "end" | "allDay">): { start: string; end: string } => {
  const b = eventBounds(e);
  return { start: b.start.toISOString(), end: b.end.toISOString() };
};

/** Other people's calendars for a range: the events when Google shows them; else the busy blocks (free/busy); else nothing. Never stored. */
export async function peopleEvents(ctx: Ctx, cfg: Config, i: { emails: string; from: string; to: string }): Promise<{ people: z.infer<typeof PersonOut>[] }> {
  const s = await session(ctx, cfg, false);
  const { min, max } = rangeOf(i.from, i.to);
  const emails = [...new Set(i.emails.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean))];
  if (emails.length === 0) return { people: [] };
  if (emails.length > MAX_PEOPLE) throw new AppError("validation_error", "Chỉ xem được tối đa " + MAX_PEOPLE + " người cùng lúc.", { reason: "calendar_too_many_people" });
  for (const e of emails) if (!CAL_ID.test(e)) throw new AppError("validation_error", "Email không hợp lệ: " + e, { reason: "calendar_bad_email" });
  const out = new Map<string, z.infer<typeof PersonOut>>();
  const denied: string[] = [];
  await Promise.all(emails.map(async (email) => {
    try {
      const list = await s.api.listPeerEvents(s.token, email, min, max);
      if (list === null) return void denied.push(email);
      out.set(email, { email, access: "details", error: null, items: list.filter((e) => e.status !== "cancelled").map((e) => ({ id: e.id, title: e.summary, ...isoOf(e), all_day: e.allDay, busy: e.busy, visibility: e.visibility, response_status: e.responseStatus ?? null })) });
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      out.set(email, { email, access: "none", items: [], error: e.message });
    }
  }));
  // Calendars Google would not show: ask once for the busy blocks of all of them.
  if (denied.length > 0) {
    let blocks = new Map<string, { start: string; end: string }[]>();
    let err: string | null = null;
    if (s.link.scopes.includes(SCOPES.calendarFreebusy)) {
      try {
        blocks = new Map((await s.api.freeBusy(s.token, denied, min, max)).filter((b) => b.ok).map((b) => [b.email.toLowerCase(), b.busy]));
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        err = e.message;
      }
    }
    for (const email of denied) {
      const b = blocks.get(email);
      out.set(email, b ? { email, access: "busy", error: null, items: b.map((x) => ({ id: null, title: null, start: new Date(x.start).toISOString(), end: new Date(x.end).toISOString(), all_day: false, busy: true, visibility: null, response_status: null })) } : { email, access: "none", items: [], error: err });
    }
  }
  return { people: emails.map((e) => out.get(e)!) };
}

export function calendarReadOperations(cfg: Config) {
  return [
    defineQuery({
      name: "calendar.event.list",
      summary: "Sự kiện Google Calendar của tôi trong khoảng ngày (menu Lịch và Lịch của Workhub dùng chung): giờ, tên, bận/rảnh, lịch; kèm danh sách lịch có màu và trạng thái đồng bộ.",
      description: "`from`, `to` là ngày (giờ Việt Nam, gồm cả hai đầu), tối đa 100 ngày. Trả từ bộ đệm (lùi 7, tới 60 ngày) nên nhanh; phần ngoài cửa sổ đọc thẳng từ Google (`source: google`, không lưu). `calendar_ids` (ngăn cách bằng dấu phẩy) bỏ trống thì mọi lịch đã chọn. Bộ đệm cũ hơn 25 giây thì đọc lại ở nền (`syncing: true`), xong thấy khác thì có tín hiệu ws.calendar.changed. Chưa nối Google thì `linked: false`. Chi tiết một sự kiện: calendar.event.get.",
      permission: READ,
      aiAllowed: true,
      input: z.object({ ...RangeIn, calendar_ids: z.preprocess((v) => (typeof v === "string" ? v.split(",").map((x) => x.trim()).filter(Boolean) : v), z.array(z.string().max(300)).max(30)).optional() }),
      output: ListOut,
      http: { method: "GET", path: "/calendar/events" },
      handler: (ctx, i) => listCalendar(ctx, cfg, i),
    }),
    defineCommand({
      name: "calendar.sync",
      summary: "Làm mới lịch Google của tôi ngay (nút Làm mới của menu Lịch): đọc lại các lịch đã chọn, xong thấy khác thì phát ws.calendar.changed.",
      description: "Chưa nối Google: google_not_linked. Quyền bị thu hồi: google_revoked.",
      permission: READ,
      aiAllowed: false,
      audit: "none",
      input: z.object({}),
      output: z.object({ events: z.number().int(), calendars: z.number().int() }),
      http: { method: "POST", path: "/calendar/sync" },
      handler: async (ctx) => {
        await session(ctx, cfg, false);
        return syncUser(ctx.db, cfg, ctx.actor.userId);
      },
    }),
    defineCommand({
      name: "calendar.sync.request",
      summary: "Nhờ đọc lại lịch Google của tôi ở nền nếu lần đọc trước đã cũ (mở màn Workload dùng): không chờ, xong thấy khác thì phát ws.calendar.changed.",
      description: "Cùng ngưỡng chống trùng với calendar.event.list (cũ hơn 25 giây và chưa có yêu cầu nào trong 25 giây). Chưa nối Google, chưa bật Calendar hoặc quyền bị thu hồi thì `requested: false`, không lỗi.",
      permission: READ,
      aiAllowed: false,
      audit: "none",
      input: z.object({}),
      output: z.object({ requested: z.boolean() }),
      http: { method: "POST", path: "/calendar/sync/request" },
      handler: async (ctx) => {
        requireMember(await viewerOf(ctx));
        const link = googleConfigured(cfg) ? await getLink(ctx.db, ctx.actor.userId) : null;
        if (!link || !link.calendar_on || link.status !== "ok" || !hasCalendarScope(link.scopes)) return { requested: false };
        const stale = !link.last_sync_at || Date.now() - new Date(link.last_sync_at).getTime() > STALE_MS;
        if (stale) await requestSync(ctx, ctx.actor.userId);
        return { requested: stale };
      },
    }),
    defineQuery({
      name: "calendar.people.search",
      summary: "Tìm người để mời hoặc xem lịch: gõ tên hoặc email, tìm trong danh bạ Google của công ty (gợi ý khi gõ).",
      description: "`q` là phần đầu của tên hoặc email. Google không cho tìm danh bạ (thiếu quyền hoặc công ty tắt chia sẻ danh bạ) thì tìm trong tài khoản SoE Hub (tên hoặc email chứa `q`); `source` cho biết nguồn (`google` hoặc `soe`). Không lưu kết quả. Người ngoài công ty: gõ đủ email.",
      permission: READ,
      aiAllowed: true,
      input: z.object({ q: z.string().trim().min(1).max(100), limit: z.coerce.number().int().min(1).max(20).default(10) }),
      output: z.object({ source: z.enum(["google", "soe"]), items: z.array(PersonHit) }),
      http: { method: "GET", path: "/calendar/people" },
      handler: (ctx, i) => searchPeople(ctx, cfg, i),
    }),
    defineQuery({
      name: "calendar.people.events",
      summary: "Xem lịch của người khác (chồng lên lịch của mình): sự kiện nếu họ chia sẻ chi tiết, không thì chỉ các khối bận (free/busy), không được thì không có gì.",
      description: "`emails` là các email (hoặc mã lịch đã đăng ký, ví dụ lịch ngày lễ) ngăn cách bằng dấu phẩy (tối đa 10), `from`/`to` là ngày (tối đa 100 ngày). Mỗi người trả `access`: `details` (tên và giờ sự kiện, tên trống khi họ để riêng tư), `busy` (chỉ khối bận, không tên) hoặc `none` (không xem được). Đọc thẳng từ Google, không lưu. Danh sách người đang chồng của mình lưu bằng home.prefs.set khoá `calendar.overlay`.",
      permission: READ,
      aiAllowed: true,
      input: z.object({ emails: z.string().trim().min(1).max(2000), ...RangeIn }),
      output: z.object({ people: z.array(PersonOut) }),
      http: { method: "GET", path: "/calendar/people/events" },
      handler: (ctx, i) => peopleEvents(ctx, cfg, i),
    }),
  ];
}
