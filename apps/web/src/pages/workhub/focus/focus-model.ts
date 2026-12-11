/** Focus (module 10 mục 9.6): the arithmetic of the clock. The server keeps the sessions and counts the seconds of work; this file only turns them into what is drawn. */

export type FocusKind = "pomodoro" | "stopwatch";
export type FocusState = "running" | "paused" | "ended";

export interface FocusSession {
  id: string;
  task_id: string | null;
  task_name: string | null;
  kind: FocusKind;
  state: FocusState;
  started_at: string;
  ended_at: string | null;
  paused_at: string | null;
  paused_sec: number;
  /** Seconds of work, as of `server_now` (live for a session that is not over). */
  focus_sec: number;
  work_min: number | null;
  break_min: number | null;
  note: string | null;
  server_now: string;
}

export interface Pomodoro { work_min: number; break_min: number }
export const DEFAULT_POMODORO: Pomodoro = { work_min: 25, break_min: 5 };

/** Seconds of work now: what the server counted when it answered, plus the time since then while the session runs (a paused or ended one does not move). */
export function liveSec(s: Pick<FocusSession, "state" | "focus_sec">, nowMs: number, fetchedMs: number): number {
  if (s.state !== "running") return s.focus_sec;
  return s.focus_sec + Math.max(0, Math.floor((nowMs - fetchedMs) / 1000));
}

/** Pomodoro: seconds of the work phase still to go (0 once it is over); a stopwatch has none. */
export function workLeft(s: Pick<FocusSession, "kind" | "work_min">, live: number): number | null {
  if (s.kind !== "pomodoro" || !s.work_min) return null;
  return Math.max(0, s.work_min * 60 - live);
}

/** The work phase of a Pomodoro is over: the page ends the session, and the break begins. */
export const workOver = (s: Pick<FocusSession, "kind" | "work_min">, live: number): boolean => workLeft(s, live) === 0;

const two = (n: number): string => String(n).padStart(2, "0");
/** 25:00, 04:09, 1:02:03. */
export function clockText(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${two(m)}:${two(s % 60)}` : `${two(m)}:${two(s % 60)}`;
}

/** "2 giờ 05 phút", "45 phút", "dưới 1 phút". */
export function hoursText(sec: number): string {
  const m = Math.floor(Math.max(0, sec) / 60);
  if (m < 1) return sec > 0 ? "dưới 1 phút" : "0 phút";
  const h = Math.floor(m / 60);
  return h > 0 ? `${h} giờ ${two(m % 60)} phút` : `${m} phút`;
}

/** The break after a work phase: only the page counts it (the server keeps work, not rest). Kept in the browser so a reload does not lose it. */
export interface Break { until: number; task_id: string | null; task_name: string | null; work_min: number; break_min: number }
export const BREAK_KEY = "ws.focus.break";

export function parseBreak(raw: string | null): Break | null {
  if (!raw) return null;
  try {
    const b = JSON.parse(raw) as Partial<Break>;
    if (typeof b.until !== "number" || typeof b.work_min !== "number" || typeof b.break_min !== "number") return null;
    return { until: b.until, task_id: typeof b.task_id === "string" ? b.task_id : null, task_name: typeof b.task_name === "string" ? b.task_name : null, work_min: b.work_min, break_min: b.break_min };
  } catch { return null; }
}

/** Seconds of rest left (can be negative once the rest is over, until the person acts). */
export const breakLeft = (b: Pick<Break, "until">, nowMs: number): number => Math.ceil((b.until - nowMs) / 1000);

/** The break that follows a Pomodoro that has just ended, or null when the person set no break. */
export function breakAfter(s: Pick<FocusSession, "task_id" | "task_name" | "work_min" | "break_min">, nowMs: number): Break | null {
  if (!s.work_min || !s.break_min) return null;
  return { until: nowMs + s.break_min * 60_000, task_id: s.task_id, task_name: s.task_name, work_min: s.work_min, break_min: s.break_min };
}

/** A `datetime-local` value in Vietnam time as the instant the server takes. */
export const localToInstant = (v: string): string => `${v}:00+07:00`;

/** What is wrong with a manual session before the server is asked (the server checks the limits and overlaps). */
export function manualProblem(start: string, end: string): string | null {
  if (!start || !end) return "Chọn giờ bắt đầu và giờ kết thúc.";
  if (end <= start) return "Giờ kết thúc phải sau giờ bắt đầu.";
  return null;
}

export const SESSION_LABEL: Record<FocusKind, string> = { pomodoro: "Pomodoro", stopwatch: "Bấm giờ xuôi" };
