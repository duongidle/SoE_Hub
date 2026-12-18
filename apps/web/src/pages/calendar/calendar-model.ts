import { addDays, daysBetween, isoWeekday, vnDateOf } from "../workhub/model";
import { durationOf, minuteOf, RESIZE_STEP, snap } from "../workhub/list-views/drag-rules";
import { isOpenStatus } from "../workhub/model";
import type { Task } from "../workhub/types";

/** Pure rules of the Lịch view: which days a mode shows, where a task sits in a day, how overlapping tasks share the width. */

export type CalMode = "day" | "days" | "week" | "month";
export const MODE_LABEL: Record<CalMode, string> = { day: "Ngày", days: "N ngày", week: "Tuần", month: "Tháng" };

/** Monday of the week of `d`. */
export const weekStart = (d: string): string => addDays(d, 1 - isoWeekday(d));

/** The days a time grid shows (Ngày, N ngày, Tuần). `n` is the length of "N ngày" (1 to 14). */
export function gridDays(mode: Exclude<CalMode, "month">, anchor: string, n: number): string[] {
  const len = mode === "day" ? 1 : mode === "week" ? 7 : Math.min(14, Math.max(1, n));
  const first = mode === "week" ? weekStart(anchor) : anchor;
  return Array.from({ length: len }, (_, i) => addDays(first, i));
}

/** Month grid: whole weeks (Monday first) that cover the month of `anchor`. */
export function monthGrid(anchor: string): string[][] {
  const first = `${anchor.slice(0, 7)}-01`;
  const start = weekStart(first);
  const next = new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)), 1)).toISOString().slice(0, 10);
  const last = addDays(next, -1);
  const weeks = Math.ceil((daysBetween(start, last) + 1) / 7);
  return Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)));
}

/** Previous or next period: a month for Tháng, a week for Tuần, else as many days as are shown. */
export function stepAnchor(mode: CalMode, anchor: string, n: number, dir: -1 | 1): string {
  if (mode === "month") {
    const y = Number(anchor.slice(0, 4));
    const m = Number(anchor.slice(5, 7)) - 1 + dir;
    return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  }
  const step = mode === "week" ? 7 : mode === "day" ? 1 : Math.min(14, Math.max(1, n));
  return addDays(anchor, dir * step);
}

/** The first and last day a mode needs data for. */
export function rangeOf(mode: CalMode, anchor: string, n: number): { from: string; to: string } {
  if (mode === "month") {
    const g = monthGrid(anchor);
    return { from: g[0]![0]!, to: g[g.length - 1]![6]! };
  }
  const d = gridDays(mode, anchor, n);
  return { from: d[0]!, to: d[d.length - 1]! };
}

export interface Block { task: Task; start: number; end: number; col: number; cols: number }

/** Tasks planned on `day` as blocks of the time grid. A block runs from its start to its end (or its length), never past the end of the day. */
export function dayBlocks(tasks: Task[], day: string): Block[] {
  const raw = tasks
    .filter((t) => t.plan_start && vnDateOf(t.plan_start) === day)
    .map((t) => {
      const start = minuteOf(t.plan_start!);
      return { task: t, start, end: Math.min(1440, start + durationOf(t)), col: 0, cols: 1 };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  // Share the width: tasks that overlap in time go side by side, in the first free column of their cluster.
  let cluster: Block[] = [];
  let clusterEnd = -1;
  const close = () => { const cols = Math.max(1, ...cluster.map((b) => b.col + 1)); for (const b of cluster) b.cols = cols; cluster = []; };
  for (const b of raw) {
    if (cluster.length && b.start >= clusterEnd) { close(); clusterEnd = -1; }
    const taken = new Set(cluster.filter((c) => c.end > b.start).map((c) => c.col));
    let col = 0;
    while (taken.has(col)) col++;
    b.col = col;
    cluster.push(b);
    clusterEnd = Math.max(clusterEnd, b.end);
  }
  close();
  return raw;
}

/** Open tasks with a deadline on `day` and no planned time: the strip at the top of the day. */
export const dueOnly = (tasks: Task[], day: string): Task[] => tasks.filter((t) => isOpenStatus(t.status) && t.due_date === day && !t.plan_start);

/** Tasks that have a day to show on: a plan or a deadline (month cells list these). */
export function onDay(tasks: Task[], day: string): Task[] {
  return tasks.filter((t) => (t.plan_start ? vnDateOf(t.plan_start) === day : t.due_date === day));
}

const RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };
/**
 * The tray (Dương 18/12): every open task I have to do (not "Chờ duyệt": nothing left to do) with no Lịch làm, deadline or not. Late ones first, then the nearest deadline, then those with no deadline;
 * within the same deadline the higher priority first (the order the server sent keeps the rest).
 */
export const trayOf = (tasks: Task[]): Task[] =>
  tasks
    .filter((t) => (t.status === "todo" || t.status === "doing") && !t.plan_start)
    .map((t, i) => ({ t, i }))
    .sort((a, b) => (a.t.due_date ?? "9999-99-99").localeCompare(b.t.due_date ?? "9999-99-99") || (RANK[a.t.priority ?? ""] ?? 3) - (RANK[b.t.priority ?? ""] ?? 3) || a.i - b.i)
    .map((x) => x.t);

/** A drop id: "slot|2026-12-09|540" (a time slot) or "day|2026-12-09" (a whole day). */
export const slotId = (day: string, minute: number): string => `slot|${day}|${minute}`;
export const dayId = (day: string): string => `day|${day}`;
export function parseDropId(id: string): { day: string; minute: number | null } | null {
  const [kind, day, min] = id.split("|");
  if (kind === "slot" && day && min !== undefined) return { day, minute: Number(min) };
  if (kind === "day" && day) return { day, minute: null };
  return null;
}

/** The end of a block (minutes from midnight) after its bottom edge moved `dy` pixels: snapped to the step, at least a step after the start, within the day. */
export const resizedEnd = (start: number, end: number, dy: number, hourPx: number): number => Math.min(1440, Math.max(start + RESIZE_STEP, snap(end + (dy / hourPx) * 60, RESIZE_STEP)));
