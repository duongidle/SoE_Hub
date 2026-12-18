import { sql } from "drizzle-orm";
import { newId, type Db, type Executor } from "@soe/db";
import type { Logger } from "pino";
import type { Config } from "../../../config";
import { googleApi, googleConfigured, type GoogleEvent } from "./client";
import { accessTokenFor, getLink } from "./link";
import { emitCalendarChanged } from "../events";
import { fillMeetLinks, reconcileUser } from "./task-calendar";

/**
 * Google Calendar cache (design module10 8.2): only hours, title, busy flag and my own answer (`self_response`) are kept in `ws_calendar_events` (no description, no attendees). The window
 * is a week back and `AHEAD_DAYS` ahead; an event Google no longer lists in the window (cancelled, moved out, calendar unchecked) is deleted here.
 */
export const BACK_DAYS = 7;
export const AHEAD_DAYS = 60;
const DAY = 86400_000;
const VN = "+07:00";

/** The instants of an event: an all-day one runs from midnight to midnight of Vietnam (the end date of Google is exclusive). */
export function eventBounds(e: Pick<GoogleEvent, "start" | "end" | "allDay">): { start: Date; end: Date } {
  if (e.allDay) return { start: new Date(`${e.start}T00:00:00${VN}`), end: new Date(`${e.end}T00:00:00${VN}`) };
  return { start: new Date(e.start), end: new Date(e.end) };
}

/** Puts one event into the cache (not the ones SoE wrote for a task: those are tasks already, 10T). Returns false when it was not kept. */
export async function cacheEvent(db: Executor, userId: string, cal: string, e: GoogleEvent): Promise<boolean> {
  if (e.soeTaskId || e.status === "cancelled") return false;
  const b = eventBounds(e);
  if (!(b.end > b.start)) return false;
  await db.execute(sql`INSERT INTO ws_calendar_events (id, user_id, calendar_id, event_id, title, starts_at, ends_at, all_day, busy, self_response, color_id) /*scope:system*/
    VALUES (${newId()}::uuid, ${userId}::uuid, ${cal}, ${e.id}, ${(e.summary ?? "(Không có tiêu đề)").slice(0, 300)}, ${b.start.toISOString()}::timestamptz, ${b.end.toISOString()}::timestamptz, ${e.allDay}, ${e.busy}, ${e.selfResponse ?? null}, ${e.colorId ?? null})
    ON CONFLICT (user_id, calendar_id, event_id) DO UPDATE SET title = EXCLUDED.title, starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at, all_day = EXCLUDED.all_day, busy = EXCLUDED.busy, self_response = EXCLUDED.self_response, color_id = EXCLUDED.color_id, updated_at = now()`);
  return true;
}
export async function uncacheEvent(db: Executor, userId: string, cal: string, eventId: string): Promise<void> {
  await db.execute(sql`DELETE FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${userId}::uuid AND calendar_id = ${cal} AND event_id = ${eventId}`);
}
/** The cache of one calendar made equal to a list read from Google for the window: only what differs is written (insert, update, delete); an unchanged read writes no row. Returns how many were kept; `stats.written` counts the rows written. */
export async function cacheCalendar(db: Executor, userId: string, cal: string, list: GoogleEvent[], min: Date, max: Date, stats?: { written: number }): Promise<number> {
  // An event SoE wrote is a task already (its hours are in the Workload by the task): it is not a [M] block and not cached, so the capacity is not cut twice.
  const want = new Map<string, { title: string; start: Date; end: Date; allDay: boolean; busy: boolean; resp: string | null; color: string | null; e: GoogleEvent }>();
  for (const e of list) {
    if (e.soeTaskId || e.status === "cancelled") continue;
    const b = eventBounds(e);
    if (!(b.end > b.start)) continue;
    want.set(e.id, { title: (e.summary ?? "(Không có tiêu đề)").slice(0, 300), start: b.start, end: b.end, allDay: e.allDay, busy: e.busy, resp: e.selfResponse ?? null, color: e.colorId ?? null, e });
  }
  const ids = [...want.keys()];
  const have = await db.execute(sql`SELECT event_id, title, starts_at, ends_at, all_day, busy, self_response, color_id FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${userId}::uuid AND calendar_id = ${cal}
    AND ((starts_at < ${max.toISOString()}::timestamptz AND ends_at > ${min.toISOString()}::timestamptz) OR event_id = ANY(${pgArray(ids)}::text[]))`);
  const rows = new Map((have.rows as { event_id: string; title: string; starts_at: Date | string; ends_at: Date | string; all_day: boolean; busy: boolean; self_response: string | null; color_id: string | null }[]).map((r) => [r.event_id, r]));
  let written = 0;
  for (const [id, w] of want) {
    const r = rows.get(id);
    const same = !!r && r.title === w.title && new Date(r.starts_at).getTime() === w.start.getTime() && new Date(r.ends_at).getTime() === w.end.getTime() && r.all_day === w.allDay && r.busy === w.busy && (r.self_response ?? null) === w.resp && (r.color_id ?? null) === w.color;
    if (same) continue;
    await cacheEvent(db, userId, cal, w.e);
    written++;
  }
  const gone = [...rows.keys()].filter((k) => !want.has(k));
  if (gone.length > 0) {
    await db.execute(sql`DELETE FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${userId}::uuid AND calendar_id = ${cal} AND event_id = ANY(${pgArray(gone)}::text[])`);
    written += gone.length;
  }
  if (stats) stats.written += written;
  return want.size;
}
const pgArray = (xs: string[]): string => `{${xs.map((k) => `"${k.replace(/["\\]/g, "")}"`).join(",")}}`;
/** The calendars whose events the cache keeps for this person: the chosen ones, or the primary when none was chosen (`null` = the primary is not known without asking Google). */
export function cachesCalendar(link: { calendar_on: boolean; calendar_ids: string[]; email: string | null }, cal: string): boolean | null {
  if (!link.calendar_on) return false;
  if (link.calendar_ids.length > 0) return link.calendar_ids.includes(cal);
  if (cal === "primary") return true;
  return link.email ? cal.toLowerCase() === link.email.toLowerCase() : null;
}
/** After a write to a series (or when it is not known if the calendar is cached): read that one calendar again for the window and make the cache equal to it. */
export async function resyncCalendar(db: Executor, cfg: Config, userId: string, cal: string, token: string, now = new Date()): Promise<void> {
  const min = new Date(now.getTime() - BACK_DAYS * DAY);
  const max = new Date(now.getTime() + AHEAD_DAYS * DAY);
  const list = (await googleApi(cfg).listEvents(token, cal, min, max)).filter((e) => e.status !== "cancelled");
  await cacheCalendar(db, userId, cal, list, min, max);
}

export interface SyncResult { events: number; calendars: number }

/** A short fingerprint of the cached events of one person: two equal fingerprints mean the sync changed nothing the screens show. */
async function cacheDigest(db: Executor, userId: string): Promise<string> {
  const r = await db.execute(sql`SELECT coalesce(md5(string_agg(calendar_id || '|' || event_id || '|' || title || '|' || starts_at::text || '|' || ends_at::text || '|' || all_day::text || '|' || busy::text || '|' || coalesce(self_response, '') || '|' || coalesce(color_id, ''), ',' ORDER BY calendar_id, event_id)), '') AS d
    FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${userId}::uuid`);
  return (r.rows[0] as { d: string }).d;
}
const WORKER = { via: "worker" as const, connectionId: null, automationId: null, sessionId: null, scopes: [] as string[], ip: null, userAgent: "soe-calendar-sync" };

/** Reads the calendars again, and tells the person's screens (`ws.calendar.changed`) when the cache is not the same as before. */
export async function syncUser(db: Executor, cfg: Config, userId: string, now = new Date(), stats?: { written: number }): Promise<SyncResult> {
  const before = await cacheDigest(db, userId);
  const r = await syncUserCalendars(db, cfg, userId, now, stats);
  if ((await cacheDigest(db, userId)) !== before) await emitCalendarChanged({ db, actor: { ...WORKER, userId }, requestId: null }, userId);
  return r;
}

async function syncUserCalendars(db: Executor, cfg: Config, userId: string, now: Date, stats?: { written: number }): Promise<SyncResult> {
  const link = await getLink(db, userId);
  if (!link || link.status !== "ok") return { events: 0, calendars: 0 };
  // The calendars read for the capacity (only when the calendar is on), and the ones holding events SoE wrote (those are read for the ties even when it is off).
  const tied = (await db.execute(sql`SELECT DISTINCT calendar_id FROM ws_task_gcal /*scope:system*/ WHERE user_id = ${userId}::uuid`)).rows.map((r) => (r as { calendar_id: string }).calendar_id);
  if (!link.calendar_on && tied.length === 0) return { events: 0, calendars: 0 };
  const token = await accessTokenFor(db, cfg, userId, now.getTime());
  const api = googleApi(cfg);
  // Only the calendars the person owns are cached (the ones subscribed to are read live, never stored: a colleague's meetings must not cut my capacity). When Google cannot list the calendars this throws before anything is written or deleted, so the cache stays as it was.
  const mine = !link.calendar_on ? [] : (await api.listCalendars(token)).filter((c) => c.owned);
  const read = !link.calendar_on ? [] : link.calendar_ids.length > 0 ? link.calendar_ids.filter((id) => mine.some((c) => c.id === id)) : mine.filter((c) => c.primary).map((c) => c.id);
  const all = [...new Set([...read, ...tied])];
  const min = new Date(now.getTime() - BACK_DAYS * DAY);
  const max = new Date(now.getTime() + AHEAD_DAYS * DAY);
  const listed = new Map<string, GoogleEvent[]>();
  let total = 0;
  for (const cal of all) {
    const list = (await api.listEvents(token, cal, min, max)).filter((e) => e.status !== "cancelled");
    listed.set(cal, list);
    if (!read.includes(cal)) continue;
    total += await cacheCalendar(db, userId, cal, list, min, max, stats);
  }
  await db.execute(sql`DELETE FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${userId}::uuid AND NOT (calendar_id = ANY(${`{${read.map((c) => `"${c.replace(/["\\]/g, "")}"`).join(",")}}`}::text[]))`);
  await reconcileUser(db, cfg, userId, listed, token, now);
  await fillMeetLinks(db, userId, listed);
  await db.execute(sql`UPDATE ws_google_links SET last_sync_at = now(), last_error = NULL /*scope:system*/ WHERE user_id = ${userId}::uuid`);
  return { events: total, calendars: read.length };
}

/** The job: every person with the calendar on. One person failing never stops the others; the error is kept on their link. */
export async function syncAllCalendars(db: Db, cfg: Config, logger: Logger, now = new Date()): Promise<number> {
  if (!googleConfigured(cfg)) return 0;
  const r = await db.execute(sql`SELECT user_id FROM ws_google_links /*scope:system*/ WHERE status = 'ok' AND (calendar_on OR EXISTS (SELECT 1 FROM ws_task_gcal g WHERE g.user_id = ws_google_links.user_id))`);
  let n = 0;
  for (const x of r.rows as { user_id: string }[]) {
    try {
      await syncUser(db, cfg, x.user_id, now);
      n++;
    } catch (e) {
      logger.warn({ err: e, user_id: x.user_id }, "google calendar sync failed");
      await db.execute(sql`UPDATE ws_google_links SET last_error = ${e instanceof Error ? e.message.slice(0, 300) : "Lỗi không rõ"} /*scope:system*/ WHERE user_id = ${x.user_id}::uuid`);
    }
  }
  return n;
}
