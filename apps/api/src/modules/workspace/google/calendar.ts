import { sql } from "drizzle-orm";
import { newId, type Db, type Executor } from "@soe/db";
import type { Logger } from "pino";
import type { Config } from "../../../config";
import { googleApi, googleConfigured, type GoogleEvent } from "./client";
import { accessTokenFor, getLink } from "./link";
import { reconcileUser } from "./task-calendar";

/**
 * Google Calendar cache (design module10 8.2): only hours, title and busy flag are kept in `ws_calendar_events` (no description, no attendees). The window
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

export interface SyncResult { events: number; calendars: number }

export async function syncUser(db: Executor, cfg: Config, userId: string, now = new Date()): Promise<SyncResult> {
  const link = await getLink(db, userId);
  if (!link || link.status !== "ok") return { events: 0, calendars: 0 };
  // The calendars read for the capacity (only when the calendar is on), and the ones holding events SoE wrote (those are read for the ties even when it is off).
  const tied = (await db.execute(sql`SELECT DISTINCT calendar_id FROM ws_task_gcal /*scope:system*/ WHERE user_id = ${userId}::uuid`)).rows.map((r) => (r as { calendar_id: string }).calendar_id);
  if (!link.calendar_on && tied.length === 0) return { events: 0, calendars: 0 };
  const token = await accessTokenFor(db, cfg, userId, now.getTime());
  const api = googleApi(cfg);
  const read = !link.calendar_on ? [] : link.calendar_ids.length > 0 ? link.calendar_ids : (await api.listCalendars(token)).filter((c) => c.primary).map((c) => c.id);
  const all = [...new Set([...read, ...tied])];
  const min = new Date(now.getTime() - BACK_DAYS * DAY);
  const max = new Date(now.getTime() + AHEAD_DAYS * DAY);
  const listed = new Map<string, GoogleEvent[]>();
  let total = 0;
  for (const cal of all) {
    const list = (await api.listEvents(token, cal, min, max)).filter((e) => e.status !== "cancelled");
    listed.set(cal, list);
    if (!read.includes(cal)) continue;
    const keep: string[] = [];
    // An event SoE wrote is a task already (its hours are in the Workload by the task): it is not a [M] block and not cached, so the capacity is not cut twice.
    for (const e of list.filter((x) => !x.soeTaskId)) {
      const b = eventBounds(e);
      if (!(b.end > b.start)) continue;
      keep.push(e.id);
      await db.execute(sql`INSERT INTO ws_calendar_events (id, user_id, calendar_id, event_id, title, starts_at, ends_at, all_day, busy) /*scope:system*/
        VALUES (${newId()}::uuid, ${userId}::uuid, ${cal}, ${e.id}, ${(e.summary ?? "(Không có tiêu đề)").slice(0, 300)}, ${b.start.toISOString()}::timestamptz, ${b.end.toISOString()}::timestamptz, ${e.allDay}, ${e.busy})
        ON CONFLICT (user_id, calendar_id, event_id) DO UPDATE SET title = EXCLUDED.title, starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at, all_day = EXCLUDED.all_day, busy = EXCLUDED.busy, updated_at = now()`);
    }
    total += keep.length;
    await db.execute(sql`DELETE FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${userId}::uuid AND calendar_id = ${cal} AND starts_at < ${max.toISOString()}::timestamptz AND ends_at > ${min.toISOString()}::timestamptz
      AND NOT (event_id = ANY(${`{${keep.map((k) => `"${k.replace(/["\\]/g, "")}"`).join(",")}}`}::text[]))`);
  }
  await db.execute(sql`DELETE FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${userId}::uuid AND NOT (calendar_id = ANY(${`{${read.map((c) => `"${c.replace(/["\\]/g, "")}"`).join(",")}}`}::text[]))`);
  await reconcileUser(db, cfg, userId, listed, token, now);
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
