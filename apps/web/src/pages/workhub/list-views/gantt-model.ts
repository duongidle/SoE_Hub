import { addDays, daysBetween, isoWeekday, vnDateOf } from "../model";
import type { DepKind, DepWarningCode, GanttData, GanttGroup, GanttTask } from "../types";
import { minuteOf, type BarSpan } from "./drag-rules";

/** Pure layout of the Gantt (design 9.2): where a bar, a group bar, a deadline diamond and a dependency line sit. Pixels only come from `pxPerDay`. */

export type Zoom = "day" | "week" | "month";
export const ZOOM_LABEL: Record<Zoom, string> = { day: "Ngày", week: "Tuần", month: "Tháng" };
export const PX_PER_DAY: Record<Zoom, number> = { day: 36, week: 14, month: 4 };
export const ROW_H = 40;
export const MIN_BAR = 6;

/** Days (with the fraction of the day) from the first day of the time line to an instant, in Vietnam time. */
export const dayPos = (iso: string, origin: string): number => daysBetween(origin, vnDateOf(iso)) + minuteOf(iso) / 1440;

/** The x of the start of a day, and of an end of day (the deadline diamond sits at the end of its day, where a deadline bar ends). */
export const dayX = (day: string, origin: string, px: number): number => daysBetween(origin, day) * px;

export interface Box { x: number; w: number }

/** A bar from two instants; no end means a point (drawn as a short mark). */
export function boxOf(startIso: string, endIso: string | null, origin: string, px: number): Box {
  const x = dayPos(startIso, origin) * px;
  if (!endIso) return { x, w: MIN_BAR };
  return { x, w: Math.max(MIN_BAR, dayPos(endIso, origin) * px - x) };
}

/** A span (whole days and minutes of the day) as a box: used while a bar is being dragged. */
export function spanBox(s: BarSpan, origin: string, px: number): Box {
  const x = (daysBetween(origin, s.startDay) + s.startMin / 1440) * px;
  const e = (daysBetween(origin, s.endDay) + s.endMin / 1440) * px;
  return { x, w: Math.max(MIN_BAR, e - x) };
}

export interface Range { origin: string; days: number }

/** The days the time line shows: from the Monday on or before the earliest date (3 days of room) to a week after the latest, at least `minDays`. */
export function rangeOf(data: Pick<GanttData, "tasks" | "groups">, today: string, minDays: number): Range {
  let lo = today;
  let hi = today;
  const see = (iso: string | null) => {
    if (!iso) return;
    const d = vnDateOf(iso);
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  };
  for (const t of data.tasks) { see(t.bar_start); see(t.bar_end); }
  for (const g of data.groups) {
    see(g.bar_start);
    see(g.bar_end);
    if (g.due_date) { if (g.due_date < lo) lo = g.due_date; if (g.due_date > hi) hi = g.due_date; }
  }
  const start = addDays(lo, -3);
  const origin = addDays(start, 1 - isoWeekday(start));
  return { origin, days: Math.max(minDays, daysBetween(origin, hi) + 8) };
}

export type Line =
  | { type: "group"; key: string; group: GanttGroup; count: number; collapsed: boolean }
  | { type: "task"; key: string; task: GanttTask; depth: 0 | 1 };

export const groupKey = (sectionId: string | null): string => sectionId ?? "none";

/**
 * The lines of the chart, top to bottom: a group line, then its tasks (a sub-task right under its parent when both are in the group). `visible`: the ids the
 * filters of the page let through (null = all); a group none of whose tasks is let through is left out while a filter is on. A closed group shows no task lines.
 */
export function buildLines(data: Pick<GanttData, "tasks" | "groups">, collapsed: ReadonlySet<string>, visible: ReadonlySet<string> | null): Line[] {
  const known = new Set(data.groups.map((g) => g.section_id).filter((x): x is string => !!x));
  const tasks = data.tasks.filter((t) => !visible || visible.has(t.id));
  const keyOf = (t: GanttTask) => groupKey(t.section_id && known.has(t.section_id) ? t.section_id : null);
  const byGroup = new Map<string, GanttTask[]>();
  for (const t of tasks) (byGroup.get(keyOf(t)) ?? byGroup.set(keyOf(t), []).get(keyOf(t))!).push(t);
  const out: Line[] = [];
  for (const g of [...data.groups].sort((a, b) => a.position - b.position)) {
    const key = groupKey(g.section_id);
    const mine = (byGroup.get(key) ?? []).sort((a, b) => (a.bar_start < b.bar_start ? -1 : a.bar_start > b.bar_start ? 1 : 0));
    if (visible && mine.length === 0) continue;
    const isClosed = collapsed.has(key);
    out.push({ type: "group", key, group: g, count: mine.length, collapsed: isClosed });
    if (isClosed) continue;
    const ids = new Set(mine.map((t) => t.id));
    const kids = new Map<string, GanttTask[]>();
    for (const t of mine) if (t.parent_id && ids.has(t.parent_id)) (kids.get(t.parent_id) ?? kids.set(t.parent_id, []).get(t.parent_id)!).push(t);
    for (const t of mine) {
      if (t.parent_id && ids.has(t.parent_id)) continue;
      out.push({ type: "task", key: t.id, task: t, depth: 0 });
      for (const c of kids.get(t.id) ?? []) out.push({ type: "task", key: c.id, task: c, depth: 1 });
    }
  }
  return out;
}

export interface Link { before: string; after: string; kind: DepKind; x1: number; y1: number; x2: number; y2: number; warning: boolean; code: DepWarningCode | null }

/** Names of the three kinds of dependency, as the line menu shows them. */
export const DEP_KIND_LABEL: Record<DepKind, string> = { fs: "Kết thúc → Bắt đầu", ss: "Bắt đầu → Bắt đầu", ff: "Kết thúc → Kết thúc" };
export const DEP_KINDS: DepKind[] = ["fs", "ss", "ff"];
/** The warning the server returned, in words (the web never works out whether there is one). */
export const DEP_WARNING_TEXT: Record<DepWarningCode, string> = {
  starts_before_predecessor_ends: "Việc sau bắt đầu trước khi việc trước kết thúc.",
  starts_before_predecessor_starts: "Việc sau bắt đầu trước khi việc trước bắt đầu.",
  ends_before_predecessor_ends: "Việc sau kết thúc trước khi việc trước kết thúc.",
};

/**
 * The elbow line between the two anchors of a dependency. fs: out of the right of the first bar, into the left of the next (steps round when the next one starts before
 * the first ends); ss: out of the left of the first bar, round the left of both, into the left of the next; ff: out of the right, round the right of both, into the right.
 */
export function linkPath(x1: number, y1: number, x2: number, y2: number, kind: DepKind = "fs"): string {
  const r = 10;
  if (kind === "ss") return `M${x1} ${y1} H${Math.min(x1, x2) - r} V${y2} H${x2}`;
  if (kind === "ff") return `M${x1} ${y1} H${Math.max(x1, x2) + r} V${y2} H${x2}`;
  if (x2 - x1 >= 2 * r) return `M${x1} ${y1} H${x1 + r} V${y2} H${x2}`;
  const ym = y1 + (y2 >= y1 ? ROW_H / 2 : -ROW_H / 2);
  return `M${x1} ${y1} H${x1 + r} V${ym} H${x2 - r} V${y2} H${x2}`;
}

/** The arrow head at the end of a line: it points right into the start of the next bar (fs, ss) and left into its end (ff). */
export function arrowPath(x2: number, y2: number, kind: DepKind = "fs"): string {
  return kind === "ff" ? `M${x2} ${y2} l6 -4 v8 z` : `M${x2} ${y2} l-6 -4 v8 z`;
}

/** The dependency lines whose two ends are both on a line of the chart. `bars`: task id -> its box, `rows`: task id -> line index. Anchors follow the kind. */
export function linksOf(deps: GanttData["deps"], bars: ReadonlyMap<string, Box>, rows: ReadonlyMap<string, number>): Link[] {
  const out: Link[] = [];
  for (const d of deps) {
    const a = bars.get(d.before_id);
    const b = bars.get(d.after_id);
    const ra = rows.get(d.before_id);
    const rb = rows.get(d.after_id);
    if (!a || !b || ra === undefined || rb === undefined) continue;
    const kind = d.kind;
    const x1 = kind === "ss" ? a.x : a.x + a.w;
    const x2 = kind === "ff" ? b.x + b.w : b.x;
    out.push({ before: d.before_id, after: d.after_id, kind, x1, y1: ra * ROW_H + ROW_H / 2, x2, y2: rb * ROW_H + ROW_H / 2, warning: !!d.warning, code: d.warning?.code ?? null });
  }
  return out;
}

export interface Months { label: string; short: string; x: number; w: number }
export interface Mark { label: string; x: number; major: boolean }

/** Header of the time line: a band of months, and under it a mark per day (zoom Ngày), per Monday (zoom Tuần) or none (zoom Tháng). */
export function headerOf(range: Range, zoom: Zoom): { months: Months[]; marks: Mark[] } {
  const px = PX_PER_DAY[zoom];
  const months: Months[] = [];
  const marks: Mark[] = [];
  for (let i = 0; i < range.days; i++) {
    const d = addDays(range.origin, i);
    const monday = isoWeekday(d) === 1;
    const last = months[months.length - 1];
    if (!last || last.label !== `Tháng ${Number(d.slice(5, 7))}/${d.slice(0, 4)}`) months.push({ label: `Tháng ${Number(d.slice(5, 7))}/${d.slice(0, 4)}`, short: `T${Number(d.slice(5, 7))}`, x: i * px, w: px });
    else last.w += px;
    if (zoom === "day") marks.push({ label: String(Number(d.slice(8, 10))), x: i * px, major: monday });
    else if (zoom === "week" && monday) marks.push({ label: `${d.slice(8, 10)}/${d.slice(5, 7)}`, x: i * px, major: true });
  }
  return { months, marks };
}
