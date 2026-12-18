import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, type Actor } from "@soe/shared";
import { newId, wsTasks, type Db, type Executor } from "@soe/db";
import { AccessContext, PrincipalLoader, systemScope } from "../../../auth/access";
import type { Config } from "../../../config";
import type { Subscriber } from "../../../core/outbox-dispatcher";
import { notify, NOTIFICATION_TYPES, stableId } from "../../notification";
import { taskLink } from "../notify";
import { emitGcalAutoOff, emitGcalAutoRequested } from "../events";
import { isOpen, loadTask, MEETING_DEFAULT_MIN, OPEN_STATUSES, requireMember, updateTask, UpdateInput, vnDate, type Ctx, type TaskRow } from "../tasks";
import { viewerOf } from "../visibility";
import { googleApi, googleConfigured, type GoogleEvent, type WrittenEvent } from "./client";
import { accessTokenFor, getLink, hasCalendarWrite, writeState } from "./link";

/**
 * Tasks written into the person's own Google Calendar and kept in step both ways (design module10 8.2, 10T, Dương 12/12). One row of `ws_task_gcal` per (task, person).
 * - Workhub to Google: `createGcalSubscriber` listens to the task events and patches or deletes the events of everybody who tied the task (a failure is retried by the outbox).
 * - Google to Workhub: `reconcileUser` runs inside the calendar sync; it knows the events SoE made by the private extended property `soe_task`. A later edit wins (the `updated`
 *   time of Google against `updated_at` of the task). The hours go to the task by the ordinary `updateTask`, as that person, so their rights apply.
 * Events of SoE never enter the cache `ws_calendar_events` (no [M] block, no second deduction of the capacity).
 */
export const VISIBILITIES = ["private", "default"] as const;
export type GcalVisibility = (typeof VISIBILITIES)[number];
/** A task with only a deadline time or a planned start without an end gets a short event. */
export const GCAL_DEFAULT_MIN = 30;
const MIN = 60_000;

export interface GcalRow {
  id: string;
  task_id: string;
  user_id: string;
  calendar_id: string;
  event_id: string;
  etag: string | null;
  remote_updated: Date | null;
  visibility: GcalVisibility;
  summary: string;
  starts_at: Date;
  ends_at: Date;
  last_sync_at: Date | null;
  last_error: string | null;
  /** Written by the automatic sync (10V), not by hand. */
  auto: boolean;
}
const COLS = sql`id, task_id, user_id, calendar_id, event_id, etag, remote_updated, visibility, summary, starts_at, ends_at, last_sync_at, last_error, auto`;
const toRow = (r: Record<string, unknown>): GcalRow => ({ ...(r as unknown as GcalRow), remote_updated: r.remote_updated ? new Date(r.remote_updated as string) : null, starts_at: new Date(r.starts_at as string), ends_at: new Date(r.ends_at as string), last_sync_at: r.last_sync_at ? new Date(r.last_sync_at as string) : null });

export async function getGcal(db: Executor, taskId: string, userId: string): Promise<GcalRow | null> {
  const r = await db.execute(sql`SELECT ${COLS} FROM ws_task_gcal /*scope:system*/ WHERE task_id = ${taskId}::uuid AND user_id = ${userId}::uuid`);
  return r.rows[0] ? toRow(r.rows[0]) : null;
}
const gcalOfUser = async (db: Executor, userId: string): Promise<GcalRow[]> => (await db.execute(sql`SELECT ${COLS} FROM ws_task_gcal /*scope:system*/ WHERE user_id = ${userId}::uuid`)).rows.map(toRow);
const gcalOfTask = async (db: Executor, taskId: string): Promise<GcalRow[]> => (await db.execute(sql`SELECT ${COLS} FROM ws_task_gcal /*scope:system*/ WHERE task_id = ${taskId}::uuid`)).rows.map(toRow);
const dropRow = (db: Executor, id: string) => db.execute(sql`DELETE FROM ws_task_gcal /*scope:system*/ WHERE id = ${id}::uuid`);
/** The mark "do not write this task again by itself" (10V, Dương 18/12): the person took it off by hand, or deleted its event in Google. A manual write removes it. */
const markSkipped = (db: Executor, taskId: string, userId: string) => db.execute(sql`INSERT INTO ws_task_gcal_skip (task_id, user_id) /*scope:system*/ VALUES (${taskId}::uuid, ${userId}::uuid) ON CONFLICT DO NOTHING`);
const isSkipped = async (db: Executor, taskId: string, userId: string): Promise<boolean> => (await db.execute(sql`SELECT 1 FROM ws_task_gcal_skip /*scope:system*/ WHERE task_id = ${taskId}::uuid AND user_id = ${userId}::uuid`)).rows.length > 0;
/** The event is gone from Google (deleted there): the tie ends and the task is not written again by itself. */
const dropGone = async (db: Executor, link: GcalRow) => {
  await dropRow(db, link.id);
  await markSkipped(db, link.task_id, link.user_id);
};

/** The hours an event of this task has, and which fields they come from (`plan`: Lịch làm or the meeting hours; `due`: the deadline time). Null: the task has no hours to show. */
export interface TaskTimes { start: Date; end: Date; basis: "plan" | "due" }
export function timesOf(t: Pick<TaskRow, "kind" | "planStart" | "planEnd" | "dueAt" | "estimateMin">): TaskTimes | null {
  if (t.planStart) {
    const dflt = t.kind === "meeting" ? (t.estimateMin && t.estimateMin > 0 ? t.estimateMin : MEETING_DEFAULT_MIN) : t.estimateMin && t.estimateMin > 0 ? t.estimateMin : GCAL_DEFAULT_MIN;
    return { start: t.planStart, end: t.planEnd && t.planEnd > t.planStart ? t.planEnd : new Date(t.planStart.getTime() + dflt * MIN), basis: "plan" };
  }
  if (t.dueAt) return { start: t.dueAt, end: new Date(t.dueAt.getTime() + GCAL_DEFAULT_MIN * MIN), basis: "due" };
  return null;
}

const WORKER: Actor = { userId: "00000000-0000-0000-0000-000000000000", via: "worker", connectionId: null, automationId: null, sessionId: null, scopes: [], ip: null, userAgent: "soe-gcal" };
const actAs = (db: Executor, userId: string): Ctx => {
  const actor: Actor = { ...WORKER, userId };
  return { db, actor, requestId: newId(), audit: () => undefined, access: new AccessContext(actor, db, new PrincipalLoader(db)) } as unknown as Ctx;
};
const hhmm = (d: Date): string => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(11, 16);
const iso = (s: string | null | undefined): Date | null => (s ? new Date(s) : null);
const visOf = (v: string | null | undefined): GcalVisibility => (v === "private" || v === "confidential" ? "private" : "default");
const errText = (e: unknown): string => (e instanceof Error ? e.message : "Lỗi không rõ").slice(0, 300);
const isRevoked = (e: unknown): boolean => e instanceof AppError && (e.details as { reason?: string } | undefined)?.reason === "google_revoked";

const GcalState = z.object({
  linked: z.boolean(),
  visibility: z.enum(VISIBILITIES).nullable(),
  calendar_id: z.string().nullable(),
  last_error: z.string().nullable(),
  last_sync_at: z.string().nullable(),
  /** Whether the person can write this task into their calendar now; when not, why. */
  can_write: z.boolean(),
  blocked: z.enum(["not_linked", "needs_reconsent", "revoked", "no_time", "closed"]).nullable(),
});
export const GcalOut = GcalState;
type GcalOutT = z.infer<typeof GcalState>;

async function stateOf(db: Executor, t: TaskRow, userId: string): Promise<GcalOutT> {
  const g = await getGcal(db, t.id, userId);
  const l = await getLink(db, userId);
  const st = l ? writeState(l) : null;
  const blocked: GcalOutT["blocked"] = !l || (!hasCalendarWrite(l.scopes) && st !== "needs_reconsent") ? "not_linked" : st === "needs_reconsent" ? "needs_reconsent" : st === "revoked" ? "revoked" : !isOpen(t.status) ? "closed" : !timesOf(t) ? "no_time" : null;
  return { linked: !!g, visibility: g?.visibility ?? null, calendar_id: g?.calendar_id ?? null, last_error: g?.last_error ?? null, last_sync_at: g?.last_sync_at ? g.last_sync_at.toISOString() : null, can_write: blocked === null, blocked };
}

async function requireWrite(db: Executor, userId: string): Promise<void> {
  const l = await getLink(db, userId);
  if (!l) throw new AppError("conflict", "Bạn chưa nối tài khoản Google.", { reason: "google_not_linked" });
  if (l.status !== "ok") throw new AppError("conflict", "Quyền Google đã bị thu hồi. Nối lại tài khoản Google trong Cài đặt.", { reason: "google_revoked" });
  if (!hasCalendarWrite(l.scopes)) throw new AppError("conflict", "Nối lại để ghi việc vào lịch.", { reason: "google_needs_reconsent" });
}

const bodyOf = (cfg: Config, t: TaskRow, userId: string, times: TaskTimes, visibility: GcalVisibility) => ({
  summary: t.name.slice(0, 300), start: times.start, end: times.end, visibility, soeTaskId: t.id, soeUserId: userId,
  description: `Việc trong SoE Hub: ${cfg.PUBLIC_URL}${taskLink(t.id)}`,
});

// ---- the commands (the person's own calendar) -------------------------------------------------------------------------------------------------

export async function getTaskGcal(ctx: Ctx, i: { id: string }): Promise<GcalOutT> {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  return stateOf(ctx.db, t, ctx.actor.userId);
}

/** Writes the task into the caller's Google Calendar (idempotent: a second call changes the display, or the calendar, and never makes a second event). */
export async function writeTaskGcal(ctx: Ctx, cfg: Config, i: { id: string; visibility: GcalVisibility; calendar_id?: string }): Promise<GcalOutT> {
  const v = await viewerOf(ctx);
  requireMember(v);
  const t = await loadTask(ctx, v, i.id);
  const me = ctx.actor.userId;
  await ctx.db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${"gcal:" + t.id + ":" + me}, 0))`);
  if (!isOpen(t.status)) throw new AppError("conflict", "Việc đã đóng: không ghi vào lịch được.", { reason: "task_closed" });
  const times = timesOf(t);
  if (!times) throw new AppError("validation_error", "Việc chưa có giờ (Lịch làm hoặc giờ hạn) nên chưa ghi vào lịch được.", { reason: "gcal_task_no_time" });
  await requireWrite(ctx.db, me);
  await ctx.db.execute(sql`DELETE FROM ws_task_gcal_skip /*scope:system*/ WHERE task_id = ${t.id}::uuid AND user_id = ${me}::uuid`);
  const api = googleApi(cfg);
  const token = await accessTokenFor(ctx.db, cfg, me);
  const old = await getGcal(ctx.db, t.id, me);
  const cal = i.calendar_id ?? old?.calendar_id ?? (await api.listCalendars(token)).find((c) => c.primary)?.id;
  if (!cal) throw new AppError("conflict", "Không tìm thấy lịch chính của bạn trên Google.", { reason: "google_calendar_not_found" });
  if (old && old.calendar_id === cal) {
    if (old.visibility !== i.visibility) {
      const w = await api.patchEvent(token, cal, old.event_id, { visibility: i.visibility });
      if (!w) await dropRow(ctx.db, old.id);
      else await ctx.db.execute(sql`UPDATE ws_task_gcal SET visibility = ${i.visibility}, etag = ${w.etag}, remote_updated = ${w.updated}::timestamptz, last_sync_at = now(), last_error = NULL, updated_at = now() /*scope:system*/ WHERE id = ${old.id}::uuid`);
      if (!w) return writeNew(ctx, cfg, t, times, cal, i.visibility, token);
    }
    await ctx.db.execute(sql`UPDATE ws_task_gcal SET auto = false /*scope:system*/ WHERE id = ${old.id}::uuid AND auto`);
    ctx.audit({ type: "ws_task", id: t.id, details: { action: "gcal_write", visibility: i.visibility } });
    return stateOf(ctx.db, t, me);
  }
  if (old) {
    await api.deleteEvent(token, old.calendar_id, old.event_id);
    await dropRow(ctx.db, old.id);
  }
  return writeNew(ctx, cfg, t, times, cal, i.visibility, token);
}

async function writeNew(ctx: Ctx, cfg: Config, t: TaskRow, times: TaskTimes, cal: string, visibility: GcalVisibility, token: string): Promise<GcalOutT> {
  const me = ctx.actor.userId;
  const w = await googleApi(cfg).createEvent(token, cal, bodyOf(cfg, t, me, times, visibility));
  await ctx.db.execute(sql`INSERT INTO ws_task_gcal (id, task_id, user_id, calendar_id, event_id, etag, remote_updated, visibility, summary, starts_at, ends_at, last_sync_at) /*scope:system*/
    VALUES (${newId()}::uuid, ${t.id}::uuid, ${me}::uuid, ${cal}, ${w.id}, ${w.etag}, ${w.updated}::timestamptz, ${visibility}, ${t.name.slice(0, 300)}, ${times.start.toISOString()}::timestamptz, ${times.end.toISOString()}::timestamptz, now())
    ON CONFLICT (task_id, user_id) DO UPDATE SET calendar_id = EXCLUDED.calendar_id, event_id = EXCLUDED.event_id, etag = EXCLUDED.etag, remote_updated = EXCLUDED.remote_updated, visibility = EXCLUDED.visibility,
      summary = EXCLUDED.summary, starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at, auto = false, last_sync_at = now(), last_error = NULL, updated_at = now()`);
  ctx.audit({ type: "ws_task", id: t.id, details: { action: "gcal_write", visibility } });
  return stateOf(ctx.db, t, me);
}

/** Changes how others see the event: `private` (only "Bận") or `default`. */
export async function setGcalVisibility(ctx: Ctx, cfg: Config, i: { id: string; visibility: GcalVisibility }): Promise<GcalOutT> {
  const me = ctx.actor.userId;
  const g = await getGcal(ctx.db, i.id, me);
  if (!g) throw new AppError("conflict", "Việc này chưa được ghi vào Google Calendar của bạn.", { reason: "gcal_not_linked" });
  if (g.visibility !== i.visibility) {
    const w = await googleApi(cfg).patchEvent(await accessTokenFor(ctx.db, cfg, me), g.calendar_id, g.event_id, { visibility: i.visibility });
    if (!w) {
      await dropGone(ctx.db, g);
      throw new AppError("conflict", "Sự kiện đã bị xoá trên Google nên việc không còn nối với lịch.", { reason: "gcal_event_gone" });
    }
    await ctx.db.execute(sql`UPDATE ws_task_gcal SET visibility = ${i.visibility}, etag = ${w.etag}, remote_updated = ${w.updated}::timestamptz, last_sync_at = now(), last_error = NULL, updated_at = now() /*scope:system*/ WHERE id = ${g.id}::uuid`);
    ctx.audit({ type: "ws_task", id: i.id, details: { action: "gcal_visibility", visibility: i.visibility } });
  }
  return stateOfById(ctx, i.id);
}

/** "Gỡ khỏi Google Calendar": deletes the event and the tie. Idempotent. */
export async function removeTaskGcal(ctx: Ctx, cfg: Config, i: { id: string }): Promise<GcalOutT> {
  const me = ctx.actor.userId;
  const g = await getGcal(ctx.db, i.id, me);
  if (g) {
    await googleApi(cfg).deleteEvent(await accessTokenFor(ctx.db, cfg, me), g.calendar_id, g.event_id);
    await dropRow(ctx.db, g.id);
    await markSkipped(ctx.db, i.id, me); // the automatic sync does not write it back
    ctx.audit({ type: "ws_task", id: i.id, details: { action: "gcal_remove" } });
  }
  return stateOfById(ctx, i.id);
}

async function stateOfById(ctx: Ctx, taskId: string): Promise<GcalOutT> {
  const [t] = await ctx.db.select().from(wsTasks).where(and(systemScope(), eq(wsTasks.id, taskId))).limit(1);
  if (!t) throw new AppError("not_found", "Không tìm thấy việc này.");
  return stateOf(ctx.db, t, ctx.actor.userId);
}

// ---- Workhub to Google ------------------------------------------------------------------------------------------------------------------------

/** Tells the person their Google grant is gone and keeps the reason on each of their ties (once a day at most). */
async function reportRevoked(db: Executor, userId: string, now = new Date()): Promise<void> {
  await db.execute(sql`UPDATE ws_task_gcal SET last_error = 'Quyền Google đã bị thu hồi: nối lại để việc cập nhật được lên lịch.', updated_at = now() /*scope:system*/ WHERE user_id = ${userId}::uuid`);
  await notify.send(db as unknown as Db, {
    type: NOTIFICATION_TYPES.workspaceGoogleRevoked,
    recipients: [userId],
    sourceEventId: stableId("workspace.google.revoked", userId, vnDate(now)),
    render: () => ({ title: "Cần nối lại Google Calendar", body: "Google đã thu hồi quyền của SoE Hub nên các việc đã ghi vào lịch không cập nhật được nữa. Vào Cài đặt để nối lại.", link: "/cai-dat", data: {} }),
  });
}

/** The person moved a task's hours on Google without the right to change them: told once per task per day (the hours on Google are put back). */
async function reportTimeRefused(db: Executor, userId: string, t: TaskRow | null, now: Date): Promise<void> {
  if (!t) return;
  await notify.send(db as unknown as Db, {
    type: NOTIFICATION_TYPES.workspaceGoogleTimeRefused,
    recipients: [userId],
    sourceEventId: stableId("workspace.google.time_refused", userId, t.id, vnDate(now)),
    render: () => ({ title: "Không đổi được giờ việc", body: `Không đổi được giờ việc "${t.name}" vì bạn không có quyền sửa; lịch Google đã đặt lại.`, link: taskLink(t.id), data: { task_id: t.id } }),
  });
}

async function setError(db: Executor, id: string, e: unknown): Promise<void> {
  await db.execute(sql`UPDATE ws_task_gcal SET last_error = ${errText(e)}, updated_at = now() /*scope:system*/ WHERE id = ${id}::uuid`);
}

async function loadTaskRow(db: Executor, id: string): Promise<TaskRow | null> {
  const [t] = await db.select().from(wsTasks).where(and(systemScope(), eq(wsTasks.id, id))).limit(1);
  return t ?? null;
}

/** Why the event must go: the task is cancelled, deleted, has no hours any more, or the person does not see it any more. Null: keep it. */
async function dropReason(db: Executor, link: GcalRow, t: TaskRow | null): Promise<string | null> {
  if (!t || t.deletedAt) return "deleted";
  if (t.status === "cancelled" || t.status === "wont_do") return "closed";
  if (link.auto) {
    // An automatic event follows the rules of the automatic write: still mine, still with a Lịch làm, and the switch still on.
    const l = await getLink(db, link.user_id);
    if (!l || !l.tasks_auto) return "auto_off";
    if (t.assigneeId !== link.user_id) return "not_mine";
    if (!t.planStart) return "no_plan";
  }
  if (!timesOf(t)) return "no_time";
  const gctx = actAs(db, link.user_id);
  try {
    await loadTask(gctx, await viewerOf(gctx), t.id);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") return "not_visible";
    if (e instanceof AppError && e.code === "forbidden") return "not_visible";
    throw e;
  }
  return null;
}

/** Brings the event of one tie to the task (patch, or delete when the task is gone). Skips when Google already holds what the task says. */
export async function pushLink(db: Executor, cfg: Config, link: GcalRow, opts: { keepError?: boolean } = {}): Promise<void> {
  const t = await loadTaskRow(db, link.task_id);
  const api = googleApi(cfg);
  if (await dropReason(db, link, t)) {
    await api.deleteEvent(await accessTokenFor(db, cfg, link.user_id), link.calendar_id, link.event_id);
    await dropRow(db, link.id);
    return;
  }
  const times = timesOf(t!)!;
  const summary = t!.name.slice(0, 300);
  if (summary === link.summary && times.start.getTime() === link.starts_at.getTime() && times.end.getTime() === link.ends_at.getTime()) return;
  const w = await api.patchEvent(await accessTokenFor(db, cfg, link.user_id), link.calendar_id, link.event_id, { summary, start: times.start, end: times.end });
  if (!w) {
    await dropGone(db, link); // somebody deleted the event in Google: the tie ends
    return;
  }
  await db.execute(sql`UPDATE ws_task_gcal SET summary = ${summary}, starts_at = ${times.start.toISOString()}::timestamptz, ends_at = ${times.end.toISOString()}::timestamptz, etag = ${w.etag},
    remote_updated = ${w.updated}::timestamptz, last_sync_at = now(), last_error = ${opts.keepError ? link.last_error : null}, updated_at = now() /*scope:system*/ WHERE id = ${link.id}::uuid`);
}

/** One tie, with its failure kept on the row. A revoked grant is told to the person and ends here (retrying cannot help); any other error is rethrown. */
async function guarded(db: Executor, link: GcalRow, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    if (isRevoked(e)) return reportRevoked(db, link.user_id);
    await setError(db, link.id, e);
    throw e;
  }
}

/** Every person who tied this task gets the new name, hours or end. The first error is thrown after the others were tried, so the outbox retries the event. */
export async function pushTask(db: Executor, cfg: Config, taskId: string): Promise<void> {
  const links = await gcalOfTask(db, taskId);
  let first: unknown = null;
  for (const l of links) {
    try {
      await guarded(db, l, () => pushLink(db, cfg, l));
    } catch (e) {
      first ??= e;
    }
  }
  if (first) throw first;
}

// ---- the automatic write (10V, Dương 18/12) ---------------------------------------------------------------------------------------------------

/** One batch of the first write after the switch is turned on, and the pause between two events (Google limits the rate). */
export const AUTO_BATCH = 20;
const AUTO_PACE_MS = 120;
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const B32 = "0123456789abcdefghijklmnopqrstuv";
/** The id Google gets for the automatic event of (task, person): the same every time, so two workers that run together cannot make two events (the second create gets a 409). */
export function stableEventId(taskId: string, userId: string): string {
  const bytes = createHash("sha256").update(`soe-gcal:${taskId}:${userId}`).digest();
  let bits = 0;
  let acc = 0;
  let out = "";
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5 && out.length < 26) {
      out += B32[(acc >> (bits - 5)) & 31];
      bits -= 5;
    }
    acc &= 0xff;
  }
  return out;
}
const workerCtx = (db: Executor, userId: string) => ({ db, actor: { ...WORKER, userId }, requestId: null });
/** Transient: Google or the network failed (429, 5xx, no answer); the outbox tries the event again. The rest is the person's to fix and is not retried. */
const isTransient = (e: unknown): boolean => {
  if (!(e instanceof AppError)) return true;
  const d = e.details as { reason?: string; status?: number } | undefined;
  return d?.reason === "google_error" && (d.status === 429 || (d.status ?? 0) >= 500);
};

/** The link when the switch is on and Workhub may write to the calendar; else null (nothing to do). */
async function autoLink(db: Executor, userId: string) {
  const l = await getLink(db, userId);
  return l && l.status === "ok" && l.tasks_auto && hasCalendarWrite(l.scopes) ? l : null;
}
const autoCalendar = async (cfg: Config, l: { tasks_auto_calendar: string | null }, token: string): Promise<string | null> =>
  l.tasks_auto_calendar ?? (await googleApi(cfg).listCalendars(token)).find((c) => c.primary)?.id ?? null;

/** The tasks the automatic write takes: open, mine, with a Lịch làm, not from a Google event. Hours-only deadlines are never written by themselves. */
const autoEligible = (t: TaskRow | null, userId: string): t is TaskRow => !!t && !t.deletedAt && t.assigneeId === userId && isOpen(t.status) && !!t.planStart && t.sourceModule !== "google_calendar";

/**
 * Writes the task into the person's calendar when the switch is on and it qualifies; does nothing when it is already tied, was taken off by hand (skip mark), or does not qualify.
 * Idempotent and safe to run twice together (advisory lock, fixed event id, unique tie). Returns whether an event was made.
 */
export async function ensureAuto(db: Db, cfg: Config, userId: string, taskId: string, pre?: { token: string; cal: string | null }): Promise<boolean> {
  const link = await autoLink(db, userId);
  if (!link) return false;
  const t = await loadTaskRow(db, taskId);
  if (!autoEligible(t, userId)) return false;
  if ((await getGcal(db, taskId, userId)) || (await isSkipped(db, taskId, userId))) return false;
  const gctx = actAs(db, userId);
  try {
    await loadTask(gctx, await viewerOf(gctx), taskId);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) return false;
    throw e;
  }
  const times = timesOf(t)!;
  const token = pre?.token ?? (await accessTokenFor(db, cfg, userId));
  const cal = pre ? pre.cal : await autoCalendar(cfg, link, token);
  if (!cal) throw new AppError("conflict", "Không tìm thấy lịch chính của bạn trên Google.", { reason: "google_calendar_not_found" });
  const api = googleApi(cfg);
  return db.transaction(async (tx) => {
    const x = tx as unknown as Executor;
    await x.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${"gcal:" + taskId + ":" + userId}, 0))`);
    if ((await getGcal(x, taskId, userId)) || (await isSkipped(x, taskId, userId))) return false;
    const body = bodyOf(cfg, t, userId, times, link.tasks_auto_visibility);
    const id = stableEventId(taskId, userId);
    let w: WrittenEvent | null;
    try {
      w = await api.createEvent(token, cal, { ...body, id });
    } catch (e) {
      if (!(e instanceof AppError && (e.details as { reason?: string } | undefined)?.reason === "google_event_exists")) throw e;
      // The id is taken: an event of ours left by a crash (take it over and put the task's hours on it), or a deleted one Google still remembers (make a new one with a free id).
      const cur = await api.getEvent(token, cal, id);
      w = cur && cur.soeTaskId === taskId ? await api.patchEvent(token, cal, id, { summary: body.summary, start: times.start, end: times.end, visibility: body.visibility }) : null;
      if (w) w = { ...w, id };
      else w = await api.createEvent(token, cal, body);
    }
    await x.execute(sql`INSERT INTO ws_task_gcal (id, task_id, user_id, calendar_id, event_id, etag, remote_updated, visibility, summary, starts_at, ends_at, last_sync_at, auto) /*scope:system*/
      VALUES (${newId()}::uuid, ${taskId}::uuid, ${userId}::uuid, ${cal}, ${w.id}, ${w.etag}, ${w.updated}::timestamptz, ${body.visibility}, ${body.summary}, ${times.start.toISOString()}::timestamptz, ${times.end.toISOString()}::timestamptz, now(), true)
      ON CONFLICT (task_id, user_id) DO NOTHING`);
    return true;
  });
}

/** `ensureAuto` for one task event: a revoked grant is told once and ends here; a refusal of the calendar is kept on the link; only a Google or network failure is rethrown (the outbox retries). */
async function ensureQuiet(db: Db, cfg: Config, userId: string, taskId: string, pre?: { token: string; cal: string | null }): Promise<"ok" | "revoked"> {
  try {
    await ensureAuto(db, cfg, userId, taskId, pre);
    return "ok";
  } catch (e) {
    if (isRevoked(e)) {
      await reportRevoked(db, userId);
      return "revoked";
    }
    if (isTransient(e)) throw e;
    await db.execute(sql`UPDATE ws_google_links SET last_error = ${errText(e)}, updated_at = now() /*scope:system*/ WHERE user_id = ${userId}::uuid`);
    return "ok";
  }
}

/** A batch of the first write after the switch went on: the next qualifying tasks after `after`, ended today or later. The next batch is its own event. */
export async function autoBatch(db: Db, cfg: Config, userId: string, after: string | null, now = new Date()): Promise<number> {
  const link = await autoLink(db, userId);
  if (!link) return 0;
  const open = `{${OPEN_STATUSES.join(",")}}`;
  const today = new Date(`${vnDate(now)}T00:00:00+07:00`).toISOString();
  const rows = (await db.execute(sql`SELECT t.id FROM ws_tasks t /*scope:system*/
    WHERE t.assignee_id = ${userId}::uuid AND t.deleted_at IS NULL AND t.status = ANY(${open}::text[]) AND t.plan_start IS NOT NULL AND COALESCE(t.plan_end, t.plan_start) >= ${today}::timestamptz
      AND COALESCE(t.source_module, '') <> 'google_calendar'
      AND NOT EXISTS (SELECT 1 FROM ws_task_gcal g WHERE g.task_id = t.id AND g.user_id = ${userId}::uuid)
      AND NOT EXISTS (SELECT 1 FROM ws_task_gcal_skip s WHERE s.task_id = t.id AND s.user_id = ${userId}::uuid)
      AND (${after}::uuid IS NULL OR t.id > ${after}::uuid)
    ORDER BY t.id LIMIT ${AUTO_BATCH}`)).rows as { id: string }[];
  if (rows.length === 0) return 0;
  let pre: { token: string; cal: string | null };
  try {
    const token = await accessTokenFor(db, cfg, userId);
    pre = { token, cal: await autoCalendar(cfg, link, token) };
  } catch (e) {
    if (isRevoked(e)) {
      await reportRevoked(db, userId);
      return 0;
    }
    throw e;
  }
  for (const r of rows) {
    if ((await ensureQuiet(db, cfg, userId, r.id, pre)) === "revoked") return 0;
    await pause(AUTO_PACE_MS);
  }
  if (rows.length === AUTO_BATCH) await emitGcalAutoRequested(workerCtx(db, userId), userId, rows[rows.length - 1]!.id);
  return rows.length;
}

/** "Gỡ các việc đã tự ghi": deletes a batch of the events the automatic write made (never the ones written by hand), then asks for the next batch. */
export async function autoOff(db: Db, cfg: Config, userId: string): Promise<number> {
  const l = await getLink(db, userId);
  if (!l || l.tasks_auto) return 0; // gone, or switched on again meanwhile: nothing to remove
  const rows = (await db.execute(sql`SELECT ${COLS} FROM ws_task_gcal /*scope:system*/ WHERE user_id = ${userId}::uuid AND auto ORDER BY id LIMIT ${AUTO_BATCH}`)).rows.map(toRow);
  if (rows.length === 0) return 0;
  let token: string;
  try {
    token = await accessTokenFor(db, cfg, userId);
  } catch (e) {
    if (isRevoked(e)) {
      await reportRevoked(db, userId);
      return 0;
    }
    throw e;
  }
  for (const r of rows) {
    await googleApi(cfg).deleteEvent(token, r.calendar_id, r.event_id);
    await dropRow(db, r.id);
    await pause(AUTO_PACE_MS);
  }
  if (rows.length === AUTO_BATCH) await emitGcalAutoOff(workerCtx(db, userId), userId);
  return rows.length;
}

export function createGcalSubscriber(cfg: Config): Subscriber {
  return {
    name: "workspace.gcal",
    match: (e) => e === "ws.task.created" || e === "ws.task.updated" || e === "ws.task.status_changed" || e === "ws.gcal.auto_requested" || e === "ws.gcal.auto_off",
    async handle(ev, db) {
      if (!googleConfigured(cfg)) return;
      const p = ev.payload as { task_id?: string; user_id?: string; after?: string | null };
      if (ev.event === "ws.gcal.auto_requested") return void (await autoBatch(db, cfg, p.user_id!, p.after ?? null));
      if (ev.event === "ws.gcal.auto_off") return void (await autoOff(db, cfg, p.user_id!));
      let first: unknown = null;
      if (ev.event !== "ws.task.created") {
        try {
          await pushTask(db, cfg, p.task_id!);
        } catch (e) {
          first = e;
        }
      }
      try {
        const t = await loadTaskRow(db, p.task_id!);
        if (t?.assigneeId) await ensureQuiet(db, cfg, t.assigneeId, t.id);
      } catch (e) {
        first ??= e;
      }
      if (first) throw first;
    },
  };
}

/**
 * The Meet link Google made for an event goes into the "Link họp" of the open Họp tasks of this person that came from it (made from the event, or written to the calendar), only while that field is EMPTY:
 * a hand-typed link is never touched, and a link the person deleted after it was filled is not put back (the history of the field tells). One query; goes through `updateTask` as that person, so
 * a person without the right to edit is skipped. Independent of whether the hours changed. The link lives on the task only.
 */
export async function fillMeetLinks(db: Executor, userId: string, listed: Map<string, GoogleEvent[]>): Promise<void> {
  const byEvent = new Map<string, string>();
  for (const list of listed.values()) for (const e of list) if (e.meetLink) byEvent.set(e.id, e.meetLink);
  if (byEvent.size === 0) return;
  const ids = [...byEvent.keys()];
  const arr = `{${ids.map((x) => `"${x.replace(/["\\]/g, "")}"`).join(",")}}`;
  const r = await db.execute(sql`SELECT t.id, t.version, t.meeting, x.event_id FROM ws_tasks t /*scope:system*/
    JOIN (SELECT event_id, event_id AS ref FROM ws_calendar_events WHERE user_id = ${userId}::uuid AND event_id = ANY(${arr}::text[])
          UNION SELECT event_id, id::text FROM ws_calendar_events WHERE user_id = ${userId}::uuid AND event_id = ANY(${arr}::text[])
          UNION SELECT unnest(${arr}::text[]), unnest(${arr}::text[])) x ON t.source_ref = x.ref
    WHERE t.source_module = 'google_calendar' AND t.created_by = ${userId}::uuid AND t.kind = 'meeting' AND t.deleted_at IS NULL AND t.status IN ('todo', 'doing', 'review')
      AND COALESCE(t.meeting->>'link', '') = ''
      AND NOT EXISTS (SELECT 1 FROM ws_task_history h WHERE h.task_id = t.id AND h.field = 'meeting' AND COALESCE(h.old_value->>'link', '') <> '' AND COALESCE(h.new_value->>'link', '') = '')
    UNION
    SELECT t.id, t.version, t.meeting, g.event_id FROM ws_task_gcal g JOIN ws_tasks t ON t.id = g.task_id /*scope:system*/
    WHERE g.user_id = ${userId}::uuid AND g.event_id = ANY(${arr}::text[]) AND t.kind = 'meeting' AND t.deleted_at IS NULL AND t.status IN ('todo', 'doing', 'review')
      AND COALESCE(t.meeting->>'link', '') = ''
      AND NOT EXISTS (SELECT 1 FROM ws_task_history h WHERE h.task_id = t.id AND h.field = 'meeting' AND COALESCE(h.old_value->>'link', '') <> '' AND COALESCE(h.new_value->>'link', '') = '')`);
  for (const row of r.rows as { id: string; version: number; meeting: Record<string, unknown> | null; event_id: string }[]) {
    const link = byEvent.get(row.event_id);
    if (!link) continue;
    try {
      await db.transaction(async (tx) => {
        const gctx = actAs(tx as unknown as Executor, userId);
        await updateTask(gctx, UpdateInput.parse({ id: row.id, version: row.version, meeting: { ...(row.meeting ?? {}), link } }));
      });
    } catch {
      // no right to edit, version moved or the task closed meanwhile: skipped, the next sync looks again
    }
  }
}

// ---- Google to Workhub ------------------------------------------------------------------------------------------------------------------------

/** The hours of a Google edit go to the task as that person (the usual rights). Throws when the person cannot change them. */
async function applyRemote(db: Executor, link: GcalRow, rs: Date, re: Date): Promise<void> {
  await db.transaction(async (tx) => {
    const ex = tx as unknown as Executor;
    const gctx = actAs(ex, link.user_id);
    const cur = await loadTask(gctx, await viewerOf(gctx), link.task_id);
    if (!isOpen(cur.status)) throw new AppError("validation_error", "Việc đã đóng: không đổi giờ được.", { reason: "task_closed" });
    const basis = timesOf(cur)?.basis ?? "plan";
    const input = basis === "plan" ? { plan_start: rs.toISOString(), plan_end: re.toISOString() } : { due_date: vnDate(rs), due_time: hhmm(rs) };
    await updateTask(gctx, UpdateInput.parse({ id: cur.id, version: cur.version, ...input }));
  });
}

/**
 * Compares the events SoE made with their ties, after the sync listed the calendars. `listed`: calendar id to the events Google returned for the window.
 * A tie whose event is not listed is looked up one by one (Google may have moved it out of the window); only a missing one ends the tie.
 */
export async function reconcileUser(db: Executor, cfg: Config, userId: string, listed: Map<string, GoogleEvent[]>, token: string, now = new Date()): Promise<void> {
  const api = googleApi(cfg);
  for (const link of await gcalOfUser(db, userId)) {
    try {
      let remote: GoogleEvent | null | undefined = listed.get(link.calendar_id)?.find((e) => e.id === link.event_id);
      if (!remote) remote = await api.getEvent(token, link.calendar_id, link.event_id);
      if (!remote || remote.status === "cancelled") {
        await dropGone(db, link); // deleted in Google: the tie ends, the task stays as it is and is not written again by itself
        continue;
      }
      await reconcileOne(db, cfg, link, remote, now);
    } catch (e) {
      if (isRevoked(e)) {
        await reportRevoked(db, userId, now);
        return;
      }
      await setError(db, link.id, e); // kept on the tie; the next sync tries again
    }
  }
}

async function reconcileOne(db: Executor, cfg: Config, link: GcalRow, remote: GoogleEvent, now: Date): Promise<void> {
  const ru = iso(remote.updated);
  const seen = ru !== null && link.remote_updated !== null && ru.getTime() <= link.remote_updated.getTime();
  const vis = visOf(remote.visibility);
  if (seen) return;
  const rs = new Date(remote.allDay ? NaN : remote.start);
  const re = new Date(remote.allDay ? NaN : remote.end);
  const timed = !remote.allDay && !Number.isNaN(rs.getTime()) && re > rs;
  const changed = !timed || rs.getTime() !== link.starts_at.getTime() || re.getTime() !== link.ends_at.getTime();
  const setSeen = (f: { rs?: Date; re?: Date; error?: string | null }) => db.execute(sql`UPDATE ws_task_gcal SET etag = ${remote.etag ?? null}, remote_updated = ${ru ? ru.toISOString() : null}::timestamptz, visibility = ${vis},
    starts_at = COALESCE(${f.rs ? f.rs.toISOString() : null}::timestamptz, starts_at), ends_at = COALESCE(${f.re ? f.re.toISOString() : null}::timestamptz, ends_at), last_sync_at = ${now.toISOString()}::timestamptz,
    last_error = ${f.error ?? null}, updated_at = now() /*scope:system*/ WHERE id = ${link.id}::uuid`);
  if (!changed) return void (await setSeen({}));
  const t = await loadTaskRow(db, link.task_id);
  const taskLater = !!t && !!ru && t.updatedAt.getTime() > ru.getTime();
  // Google holds the hours it holds NOW; `pushLink` then compares the task with that and puts the task's hours back when the task wins or the edit is refused.
  const asRemote: GcalRow = { ...link, starts_at: timed ? rs : link.starts_at, ends_at: timed ? re : link.ends_at, remote_updated: ru ?? link.remote_updated, visibility: vis };
  if (timed && !taskLater) {
    try {
      await applyRemote(db, link, rs, re);
      await setSeen({ rs, re });
      return;
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      void e;
      await reportTimeRefused(db, link.user_id, t, now);
      await setSeen({ rs, re, error: "Bạn không đổi được giờ của việc này nên giờ trên Google đã được đặt lại theo Workhub." });
      asRemote.last_error = "Bạn không đổi được giờ của việc này nên giờ trên Google đã được đặt lại theo Workhub.";
    }
  } else if (!timed) {
    await setSeen({ error: "Sự kiện cả ngày không dùng làm giờ của việc nên giờ trên Google đã được đặt lại theo Workhub." });
  } else {
    await setSeen({ rs, re });
  }
  await pushLink(db, cfg, asRemote, { keepError: true });
}
