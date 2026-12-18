import { sql } from "drizzle-orm";
import { AppError } from "@soe/shared";
import type { Executor } from "@soe/db";
import { decrypt, encrypt } from "../../../auth/crypto";
import type { Config } from "../../../config";
import { assertGoogleConfigured, googleApi, GoogleRevokedError, SCOPES } from "./client";

/** A person's Google link (design module10 8.2, 3.10). The refresh token is stored encrypted (AES-GCM with the secret of Module 0), never returned to the web. */
export interface LinkRow {
  user_id: string;
  email: string | null;
  scopes: string[];
  calendar_on: boolean;
  drive_on: boolean;
  /** "Đồng bộ Workhub vào Google Calendar" (10V). */
  tasks_auto: boolean;
  /** The calendar of the automatic events; null = the primary calendar. */
  tasks_auto_calendar: string | null;
  tasks_auto_visibility: "private" | "default";
  calendar_ids: string[];
  status: "ok" | "revoked";
  last_error: string | null;
  last_sync_at: Date | null;
}

export async function getLink(db: Executor, userId: string): Promise<LinkRow | null> {
  const r = await db.execute(sql`SELECT user_id, email, scopes, calendar_on, drive_on, tasks_auto, tasks_auto_calendar, tasks_auto_visibility, calendar_ids, status, last_error, last_sync_at FROM ws_google_links /*scope:system*/ WHERE user_id = ${userId}::uuid`);
  return (r.rows[0] as LinkRow | undefined) ?? null;
}

/** Scopes the person asked for when connecting. */
export function scopesFor(o: { calendar: boolean; drive: boolean }): string[] {
  return [...SCOPES.identity, ...(o.calendar ? [SCOPES.calendar, SCOPES.calendarList, SCOPES.directoryRead, SCOPES.calendarFreebusy] : []), ...(o.drive ? [SCOPES.driveFile, SCOPES.driveMeta] : [])];
}
/** Either calendar scope lets the sync read events. */
export const hasCalendarScope = (scopes: string[]): boolean => scopes.includes(SCOPES.calendar) || scopes.includes(SCOPES.calendarReadonly);
/** Only `calendar.events` lets Workhub write a task into the calendar. */
export const hasCalendarWrite = (scopes: string[]): boolean => scopes.includes(SCOPES.calendar);
/** The grants the Lịch menu needs beside the calendar itself: calendar list, people search and free/busy (10U, design 8.3). `calendar.readonly` of an old link already covers the calendar list. */
export const hasMenuScopes = (scopes: string[]): boolean => scopes.includes(SCOPES.calendar) && (scopes.includes(SCOPES.calendarList) || scopes.includes(SCOPES.calendarReadonly)) && scopes.includes(SCOPES.directoryRead) && scopes.includes(SCOPES.calendarFreebusy);
/** `needs_reconsent`: the person linked the calendar with the old read-only grant, so writing needs one more consent (design 8.2). */
export type LinkState = "ok" | "revoked" | "needs_reconsent";
/** The state for writing a TASK into the calendar (10T): only `calendar.events` counts, so the two grants of the Lịch menu never block it. */
export function writeState(l: Pick<LinkRow, "status" | "scopes">): LinkState {
  if (l.status !== "ok") return "revoked";
  return l.scopes.includes(SCOPES.calendarReadonly) && !l.scopes.includes(SCOPES.calendar) ? "needs_reconsent" : "ok";
}
/**
 * The state of the link as the web shows it (10U): `needs_reconsent` also when the calendar is linked but a grant of the Lịch menu is missing
 * (reading still works with the old grants; the `calendar.*` writes ask to connect again).
 */
export function linkState(l: Pick<LinkRow, "status" | "scopes">): LinkState {
  const w = writeState(l);
  if (w !== "ok") return w;
  return hasCalendarScope(l.scopes) && !hasMenuScopes(l.scopes) ? "needs_reconsent" : "ok";
}
export const hasDriveScope = (scopes: string[]): boolean => scopes.includes(SCOPES.driveFile);

export async function saveLink(db: Executor, cfg: Config, o: { userId: string; email: string | null; scopes: string[]; refreshToken: string | null; calendar: boolean; drive: boolean }): Promise<void> {
  const prev = (await db.execute(sql`SELECT refresh_token_enc FROM ws_google_links /*scope:system*/ WHERE user_id = ${o.userId}::uuid`)).rows[0] as { refresh_token_enc: string } | undefined;
  const enc = o.refreshToken ? encrypt(cfg.AUTH_SECRET, o.refreshToken) : prev?.refresh_token_enc;
  if (!enc) throw new AppError("conflict", "Google không trả về quyền truy cập lâu dài. Thử nối lại.", { reason: "google_no_refresh_token" });
  const scopes = `{${o.scopes.map((s) => `"${s}"`).join(",")}}`;
  await db.execute(sql`INSERT INTO ws_google_links (user_id, email, scopes, calendar_on, drive_on, refresh_token_enc, status, last_error) /*scope:system*/
    VALUES (${o.userId}::uuid, ${o.email}, ${scopes}::text[], ${o.calendar}, ${o.drive}, ${enc}, 'ok', NULL)
    ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email, scopes = EXCLUDED.scopes, calendar_on = EXCLUDED.calendar_on, drive_on = EXCLUDED.drive_on,
      refresh_token_enc = EXCLUDED.refresh_token_enc, status = 'ok', last_error = NULL, updated_at = now()`);
}

const cache = new Map<string, { token: string; exp: number }>();

/** A short-lived access token of this person (refreshed from the stored token; kept in memory until a minute before it ends). */
export async function accessTokenFor(db: Executor, cfg: Config, userId: string, now = Date.now()): Promise<string> {
  assertGoogleConfigured(cfg);
  const hit = cache.get(userId);
  if (hit && hit.exp > now + 60_000) return hit.token;
  const r = (await db.execute(sql`SELECT refresh_token_enc, status FROM ws_google_links /*scope:system*/ WHERE user_id = ${userId}::uuid`)).rows[0] as { refresh_token_enc: string; status: string } | undefined;
  if (!r) throw new AppError("conflict", "Bạn chưa nối tài khoản Google.", { reason: "google_not_linked" });
  if (r.status !== "ok") throw new AppError("conflict", "Quyền Google đã bị thu hồi. Nối lại tài khoản Google trong Cài đặt.", { reason: "google_revoked" });
  try {
    const t = await googleApi(cfg).refresh(decrypt(cfg.AUTH_SECRET, r.refresh_token_enc));
    cache.set(userId, { token: t.accessToken, exp: now + t.expiresIn * 1000 });
    return t.accessToken;
  } catch (e) {
    if (e instanceof GoogleRevokedError) {
      cache.delete(userId);
      await db.execute(sql`UPDATE ws_google_links SET status = 'revoked', last_error = 'Google từ chối quyền đã cấp.', updated_at = now() /*scope:system*/ WHERE user_id = ${userId}::uuid`);
      throw new AppError("conflict", "Quyền Google đã bị thu hồi. Nối lại tài khoản Google trong Cài đặt.", { reason: "google_revoked" });
    }
    throw e;
  }
}

/** Disconnect: the token and the cached events are deleted (design 8.2); Google is told to revoke the grant (best effort). */
export async function disconnect(db: Executor, cfg: Config, userId: string): Promise<boolean> {
  const r = (await db.execute(sql`SELECT refresh_token_enc FROM ws_google_links /*scope:system*/ WHERE user_id = ${userId}::uuid`)).rows[0] as { refresh_token_enc: string } | undefined;
  if (!r) return false;
  cache.delete(userId);
  await db.execute(sql`DELETE FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${userId}::uuid`);
  // The events SoE wrote stay in the person's Google (the token is going away, so they cannot be removed); only the ties are dropped.
  await db.execute(sql`DELETE FROM ws_task_gcal /*scope:system*/ WHERE user_id = ${userId}::uuid`);
  await db.execute(sql`DELETE FROM ws_task_gcal_skip /*scope:system*/ WHERE user_id = ${userId}::uuid`);
  await db.execute(sql`DELETE FROM ws_google_links /*scope:system*/ WHERE user_id = ${userId}::uuid`);
  try {
    await googleApi(cfg).revoke(decrypt(cfg.AUTH_SECRET, r.refresh_token_enc));
  } catch {
    // the local data is already gone; Google forgets the grant when the person removes the app in their account
  }
  return true;
}
