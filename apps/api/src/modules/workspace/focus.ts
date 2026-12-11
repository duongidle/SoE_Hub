import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { newId } from "@soe/db";
import { changeStatus, isOpen, loadTask, requireMember, type Ctx } from "./tasks";
import { DateStr } from "./task-consts";
import { taskVisibleSql, viewerOf, type Viewer } from "./visibility";

/**
 * Focus (design module10 9.6, Stage 10M): the clock of one person. A session is PRIVATE data of its person: no command here reads another person's session. What other
 * people see is the TOTAL of ended sessions on a task (`focusTotals`, read by `workspace.task.get`), never the sessions. One running (or paused) session per person.
 * The seconds of focus are fixed once, when the session ends: (end - start) - paused time (`active_sec`); everything that adds time up (task total, Summary, Workload)
 * reads that column.
 */
export const FOCUS_KINDS = ["pomodoro", "stopwatch", "manual"] as const;
export const POMODORO_DEFAULT = { work_min: 25, break_min: 5 } as const;
/** A manual (make-up) session: at most this long, not older than this many days (design is silent: Opus may change). */
export const MANUAL_MAX_MIN = 12 * 60;
export const MANUAL_MAX_DAYS = 60;

const Id = z.uuid();
const Note = z.string().trim().max(500);

export const FocusOut = z.object({
  id: Id,
  task_id: Id.nullable(),
  /** The name of the task when the caller still sees it; null when the task is gone or no longer seen. */
  task_name: z.string().nullable(),
  kind: z.enum(FOCUS_KINDS),
  state: z.enum(["running", "paused", "ended"]),
  started_at: z.string(),
  ended_at: z.string().nullable(),
  paused_at: z.string().nullable(),
  paused_sec: z.number().int(),
  /** Seconds of focus so far: live for a running or paused session (computed by the server), fixed for an ended one. */
  focus_sec: z.number().int(),
  work_min: z.number().int().nullable(),
  break_min: z.number().int().nullable(),
  note: z.string().nullable(),
  /** The server clock when this was read, so the web can count the live seconds without trusting its own clock. */
  server_now: z.string(),
});
type Out = z.infer<typeof FocusOut>;

interface Row {
  id: string; task_id: string | null; task_name: string | null; kind: Out["kind"]; state: Out["state"]; started_at: Date; ended_at: Date | null; paused_at: Date | null;
  paused_sec: number; focus_sec: number; work_min: number | null; break_min: number | null; note: string | null; server_now: Date;
}
/** Seconds of focus of a session row `s`, live for the open ones. */
const FOCUS_SEC = sql.raw(`greatest(0, floor(CASE s.state WHEN 'ended' THEN coalesce(s.active_sec, 0) WHEN 'paused' THEN extract(epoch FROM s.paused_at - s.started_at) - s.paused_sec ELSE extract(epoch FROM now() - s.started_at) - s.paused_sec END))::int`);
const COLS = sql`s.id, s.task_id, s.kind, s.state, s.started_at, s.ended_at, s.paused_at, s.paused_sec, ${FOCUS_SEC} AS focus_sec, s.work_min, s.break_min, s.note, now() AS server_now`;
/** Raw SQL gives timestamps as text or as Date, depending on the driver path: read both. */
const iso = (d: Date | string | null): string | null => (d ? new Date(d).toISOString() : null);
const toOut = (r: Row): Out => ({
  id: r.id, task_id: r.task_id, task_name: r.task_name, kind: r.kind, state: r.state, started_at: iso(r.started_at)!, ended_at: iso(r.ended_at), paused_at: iso(r.paused_at),
  paused_sec: r.paused_sec, focus_sec: r.focus_sec, work_min: r.work_min, break_min: r.break_min, note: r.note, server_now: iso(r.server_now)!,
});
const invalid = (reason: string, message: string, details: Record<string, unknown> = {}): AppError => new AppError("validation_error", message, { reason, ...details });

/** The names of the tasks of some sessions, only the ones the viewer still sees (the shared visibility function, filtered by id). */
async function withNames(ctx: Ctx, v: Viewer, rows: Omit<Row, "task_name">[]): Promise<Row[]> {
  const ids = [...new Set(rows.map((r) => r.task_id).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (ids.length > 0) {
    const r = await ctx.db.execute(sql`SELECT t.id, t.name FROM ws_tasks t WHERE t.id IN (${taskVisibleSql(v, { ids })})`);
    for (const x of r.rows as { id: string; name: string }[]) names.set(x.id, x.name);
  }
  return rows.map((r) => ({ ...r, task_name: r.task_id ? (names.get(r.task_id) ?? null) : null }));
}

const lock = (ctx: Ctx, userId: string) => ctx.db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${"focus:" + userId}, 0))`);

async function current(ctx: Ctx, userId: string): Promise<Omit<Row, "task_name"> | undefined> {
  const r = await ctx.db.execute(sql`SELECT ${COLS} FROM ws_focus_sessions s /*scope:system*/ WHERE s.user_id = ${userId}::uuid AND s.state IN ('running', 'paused') AND s.deleted_at IS NULL`);
  return r.rows[0] as unknown as Omit<Row, "task_name"> | undefined;
}
async function oneOut(ctx: Ctx, v: Viewer, id: string): Promise<Out> {
  const r = await ctx.db.execute(sql`SELECT ${COLS} FROM ws_focus_sessions s /*scope:system*/ WHERE s.id = ${id}::uuid`);
  return toOut((await withNames(ctx, v, r.rows as unknown as Omit<Row, "task_name">[]))[0]!);
}

/** The Pomodoro lengths of a person (`workhub.pomodoro` in their preferences), or the default 25/5. */
export async function pomodoroOf(ctx: Ctx, userId: string): Promise<{ work_min: number; break_min: number }> {
  const r = await ctx.db.execute(sql`SELECT value FROM user_prefs /*scope:system*/ WHERE user_id = ${userId}::uuid AND key = 'workhub.pomodoro'`);
  const v = (r.rows[0] as { value?: { work_min?: number; break_min?: number } } | undefined)?.value;
  return { work_min: v?.work_min ?? POMODORO_DEFAULT.work_min, break_min: v?.break_min ?? POMODORO_DEFAULT.break_min };
}

export const StartInput = z.object({
  task_id: Id.optional(),
  kind: z.enum(["pomodoro", "stopwatch"]).default("pomodoro"),
  work_min: z.number().int().min(1).max(240).optional(),
  break_min: z.number().int().min(0).max(120).optional(),
  note: Note.optional(),
});

export async function startFocus(ctx: Ctx, i: z.output<typeof StartInput>): Promise<Out> {
  const v = await viewerOf(ctx);
  requireMember(v);
  await lock(ctx, v.userId);
  if (await current(ctx, v.userId)) throw new AppError("conflict", "Bạn đang có một phiên Focus chạy. Kết thúc hoặc huỷ phiên đó trước.", { reason: "focus_running" });
  let flipToDoing = false;
  if (i.task_id) {
    const t = await loadTask(ctx, v, i.task_id);
    if (!isOpen(t.status)) throw invalid("task_closed", "Việc đã đóng: mở lại trước khi Focus.");
    // Design 3.4: Focus on a task the person receives turns it to "Đang làm".
    flipToDoing = t.assigneeId === v.userId && t.status === "todo";
  }
  const pomo = i.kind === "pomodoro" ? await pomodoroOf(ctx, v.userId) : null;
  const id = newId();
  try {
    await ctx.db.execute(sql`INSERT INTO ws_focus_sessions (id, created_by, updated_by, user_id, task_id, kind, state, started_at, work_min, break_min, note) /*scope:system*/
      VALUES (${id}::uuid, ${v.userId}::uuid, ${v.userId}::uuid, ${v.userId}::uuid, ${i.task_id ?? null}::uuid, ${i.kind}, 'running', now(), ${pomo ? (i.work_min ?? pomo.work_min) : null}, ${pomo ? (i.break_min ?? pomo.break_min) : null}, ${i.note ?? null})`);
  } catch (e) {
    if (String((e as Error).message ?? e).includes("ws_focus_one_running_uq") || String((e as { cause?: Error }).cause?.message ?? "").includes("ws_focus_one_running_uq")) throw new AppError("conflict", "Bạn đang có một phiên Focus chạy.", { reason: "focus_running" });
    throw e;
  }
  if (flipToDoing) await changeStatus(ctx, { id: i.task_id!, action: "set", status: "doing" });
  return oneOut(ctx, v, id);
}

async function mustCurrent(ctx: Ctx, v: Viewer, states: string[]): Promise<Omit<Row, "task_name">> {
  await lock(ctx, v.userId);
  const cur = await current(ctx, v.userId);
  if (!cur) throw new AppError("not_found", "Bạn không có phiên Focus nào đang chạy.", { reason: "focus_none" });
  if (!states.includes(cur.state)) throw invalid(cur.state === "paused" ? "focus_paused" : "focus_not_paused", cur.state === "paused" ? "Phiên Focus đang tạm dừng." : "Phiên Focus đang chạy.");
  return cur;
}

export async function pauseFocus(ctx: Ctx): Promise<Out> {
  const v = await viewerOf(ctx);
  const cur = await mustCurrent(ctx, v, ["running"]);
  await ctx.db.execute(sql`UPDATE ws_focus_sessions SET state = 'paused', paused_at = now(), updated_at = now(), version = version + 1 /*scope:system*/ WHERE id = ${cur.id}::uuid`);
  return oneOut(ctx, v, cur.id);
}

export async function resumeFocus(ctx: Ctx): Promise<Out> {
  const v = await viewerOf(ctx);
  const cur = await mustCurrent(ctx, v, ["paused"]);
  await ctx.db.execute(sql`UPDATE ws_focus_sessions SET state = 'running', paused_sec = paused_sec + floor(extract(epoch FROM now() - paused_at))::int, paused_at = NULL, updated_at = now(), version = version + 1 /*scope:system*/ WHERE id = ${cur.id}::uuid`);
  return oneOut(ctx, v, cur.id);
}

/** Ends the running or paused session: the time of an open pause counts as paused, then the seconds of focus are fixed. */
export async function endFocus(ctx: Ctx, i: { note?: string | undefined }): Promise<Out> {
  const v = await viewerOf(ctx);
  const cur = await mustCurrent(ctx, v, ["running", "paused"]);
  // A Pomodoro that runs past its work minutes (the page was closed, the laptop slept) is cut: it ends where the work ended, so the Focus hours that feed
  // Workload are right (Opus 11/12). `focus_sec` is the live count (the open pause is not in it); the cut keeps the closed pauses and drops the open one.
  const workSec = cur.kind === "pomodoro" && cur.work_min ? cur.work_min * 60 : null;
  if (workSec !== null && cur.focus_sec > workSec) {
    await ctx.db.execute(sql`UPDATE ws_focus_sessions SET ended_at = started_at + make_interval(secs => ${workSec + cur.paused_sec}), active_sec = ${workSec}, paused_at = NULL, state = 'ended',
        note = coalesce(${i.note ?? null}, note), updated_at = now(), version = version + 1 /*scope:system*/ WHERE id = ${cur.id}::uuid`);
    return oneOut(ctx, v, cur.id);
  }
  await ctx.db.execute(sql`UPDATE ws_focus_sessions SET ended_at = now(), paused_sec = paused_sec + CASE WHEN paused_at IS NULL THEN 0 ELSE floor(extract(epoch FROM now() - paused_at))::int END,
      active_sec = greatest(0, floor(extract(epoch FROM now() - started_at))::int - paused_sec - CASE WHEN paused_at IS NULL THEN 0 ELSE floor(extract(epoch FROM now() - paused_at))::int END),
      paused_at = NULL, state = 'ended', note = coalesce(${i.note ?? null}, note), updated_at = now(), version = version + 1 /*scope:system*/ WHERE id = ${cur.id}::uuid`);
  return oneOut(ctx, v, cur.id);
}

export async function currentFocus(ctx: Ctx): Promise<{ session: Out | null }> {
  const v = await viewerOf(ctx);
  requireMember(v);
  const cur = await current(ctx, v.userId);
  return { session: cur ? toOut((await withNames(ctx, v, [cur]))[0]!) : null };
}

export const ManualInput = z.object({
  task_id: Id.optional(),
  started_at: z.iso.datetime({ offset: true }),
  ended_at: z.iso.datetime({ offset: true }),
  note: Note.optional(),
});

/** A make-up session: the person forgot to start the clock. It may not overlap another session of theirs (ended ones, and the running one up to now). */
export async function addManualFocus(ctx: Ctx, i: z.output<typeof ManualInput>): Promise<Out> {
  const v = await viewerOf(ctx);
  requireMember(v);
  const start = new Date(i.started_at);
  const end = new Date(i.ended_at);
  const [clock] = (await ctx.db.execute(sql`SELECT now() AS n`)).rows as { n: Date }[];
  const now = new Date(clock!.n);
  if (!(end.getTime() > start.getTime())) throw invalid("focus_range", "Giờ kết thúc phải sau giờ bắt đầu.");
  if (end.getTime() > now.getTime()) throw invalid("focus_future", "Phiên bù không được nằm trong tương lai.");
  if ((end.getTime() - start.getTime()) / 60000 > MANUAL_MAX_MIN) throw invalid("focus_too_long", `Một phiên bù tối đa ${MANUAL_MAX_MIN / 60} giờ.`);
  if (now.getTime() - start.getTime() > MANUAL_MAX_DAYS * 86400_000) throw invalid("focus_too_old", `Chỉ bù được các phiên trong ${MANUAL_MAX_DAYS} ngày gần đây.`);
  if (i.task_id) await loadTask(ctx, v, i.task_id);
  await lock(ctx, v.userId);
  const clash = (await ctx.db.execute(sql`SELECT s.id, s.started_at, coalesce(s.ended_at, now()) AS ended_at FROM ws_focus_sessions s /*scope:system*/
    WHERE s.user_id = ${v.userId}::uuid AND s.deleted_at IS NULL AND s.started_at < ${end} AND coalesce(s.ended_at, now()) > ${start} LIMIT 1`)).rows[0] as { id: string; started_at: Date; ended_at: Date } | undefined;
  if (clash) throw new AppError("conflict", "Khoảng giờ này trùng một phiên Focus khác của bạn.", { reason: "focus_overlap", with: clash.id, started_at: iso(clash.started_at), ended_at: iso(clash.ended_at) });
  const id = newId();
  const sec = Math.floor((end.getTime() - start.getTime()) / 1000);
  await ctx.db.execute(sql`INSERT INTO ws_focus_sessions (id, created_by, updated_by, user_id, task_id, kind, state, started_at, ended_at, active_sec, note) /*scope:system*/
    VALUES (${id}::uuid, ${v.userId}::uuid, ${v.userId}::uuid, ${v.userId}::uuid, ${i.task_id ?? null}::uuid, 'manual', 'ended', ${start}, ${end}, ${sec}, ${i.note ?? null})`);
  return oneOut(ctx, v, id);
}

/** Deletes one of the caller's sessions: a running or paused one is cancelled (it counts for nothing), an ended one is removed from the totals. */
export async function deleteFocus(ctx: Ctx, i: { id: string }): Promise<{ id: string }> {
  const v = await viewerOf(ctx);
  requireMember(v);
  await lock(ctx, v.userId);
  const r = await ctx.db.execute(sql`UPDATE ws_focus_sessions SET deleted_at = now(), deleted_by = ${v.userId}::uuid, version = version + 1 /*scope:system*/ WHERE id = ${i.id}::uuid AND user_id = ${v.userId}::uuid AND deleted_at IS NULL RETURNING id`);
  if (r.rows.length === 0) throw new AppError("not_found", "Không tìm thấy phiên Focus này.");
  return { id: i.id };
}

export const FocusListInput = z.object({
  from: DateStr.optional(),
  to: DateStr.optional(),
  task_id: Id.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
const TZ = sql`'Asia/Ho_Chi_Minh'`;
/** The start of a Vietnam day as a timestamp. */
export const dayStart = (d: string) => sql`((${d}::date)::timestamp AT TIME ZONE ${TZ})`;
/** The start of the day AFTER `d` (the open end of a period that includes `d`). */
export const dayAfter = (d: string) => sql`(((${d}::date + 1)::timestamp) AT TIME ZONE ${TZ})`;

/** The caller's own sessions (running, paused and ended), newest first. Nobody else's. */
export async function listFocus(ctx: Ctx, i: z.output<typeof FocusListInput>): Promise<{ items: Out[] }> {
  const v = await viewerOf(ctx);
  requireMember(v);
  const r = await ctx.db.execute(sql`SELECT ${COLS} FROM ws_focus_sessions s /*scope:system*/ WHERE s.user_id = ${v.userId}::uuid AND s.deleted_at IS NULL
    ${i.from ? sql`AND s.started_at >= ${dayStart(i.from)}` : sql``} ${i.to ? sql`AND s.started_at < ${dayAfter(i.to)}` : sql``} ${i.task_id ? sql`AND s.task_id = ${i.task_id}::uuid` : sql``}
    ORDER BY s.started_at DESC, s.id LIMIT ${i.limit}`);
  return { items: (await withNames(ctx, v, r.rows as unknown as Omit<Row, "task_name">[])).map(toOut) };
}

/**
 * The total of ended Focus on tasks, over ALL people: what `workspace.task.get` shows to anyone who sees the task (design 9.6). `mine` is the caller's own part.
 * The caller has already checked that they see the tasks; this never says who focused.
 */
export async function focusTotals(ctx: Pick<Ctx, "db">, userId: string, taskIds: string[]): Promise<Map<string, { total_sec: number; my_sec: number }>> {
  const out = new Map<string, { total_sec: number; my_sec: number }>();
  if (taskIds.length === 0) return out;
  const r = await ctx.db.execute(sql`SELECT s.task_id, sum(s.active_sec)::int AS total_sec, coalesce(sum(s.active_sec) FILTER (WHERE s.user_id = ${userId}::uuid), 0)::int AS my_sec
    FROM ws_focus_sessions s /*scope:system*/ WHERE s.task_id = ANY(${`{${taskIds.join(",")}}`}::uuid[]) AND s.state = 'ended' AND s.deleted_at IS NULL GROUP BY s.task_id`);
  for (const x of r.rows as { task_id: string; total_sec: number; my_sec: number }[]) out.set(x.task_id, { total_sec: x.total_sec, my_sec: x.my_sec });
  return out;
}
