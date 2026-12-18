import { addDays, isOpenStatus, vnDateOf, vnTime } from "../model";
import type { Task } from "../types";

/**
 * What a drop does (design 3.4, 3.6, 9.4). Every drop is another way to call the same write the detail pane calls: the server checks the
 * right again, so these rules only choose WHICH write, and say why a drop cannot be taken when the answer is already known.
 */

type Dragged = Pick<Task, "status" | "kind" | "due_date" | "due_at" | "plan_start" | "plan_end" | "estimate_min" | "assigner_id" | "assignee_id">;

// ---- calendar ------------------------------------------------------------------------------------------------------------------------------

export type CalendarDrop =
  | { kind: "none" }
  | { kind: "deny"; reason: string }
  /** Sets Lịch làm only; the deadline stays. */
  | { kind: "plan"; plan_start: string; plan_end: string }
  /** The giver drags beyond the deadline: the deadline moves with the plan. */
  | { kind: "set_due"; due_date: string; plan_start: string | null; plan_end: string | null }
  /** The receiver drags beyond the deadline: open the "Xin dời hạn" box with this date. */
  | { kind: "request_due"; date: string };

const DAY = 1440;
const pad = (n: number): string => String(n).padStart(2, "0");

/** "2026-12-09" + minutes from midnight (may pass 1440) to an ISO instant in Vietnam time. */
export function vnInstant(day: string, minute: number): string {
  const d = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) + Math.floor(minute / DAY) * 86_400_000);
  const m = ((minute % DAY) + DAY) % DAY;
  return `${d.toISOString().slice(0, 10)}T${pad(Math.floor(m / 60))}:${pad(m % 60)}:00+07:00`;
}

/** Minutes from midnight (Vietnam) of an ISO instant. */
export function minuteOf(iso: string): number {
  const t = vnTime(iso);
  return Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
}

/** Length of the planned slot: its own length, else the estimate, else one hour (at least 15 minutes). */
export function durationOf(t: Pick<Task, "plan_start" | "plan_end" | "estimate_min">): number {
  if (t.plan_start && t.plan_end) {
    const min = Math.round((new Date(t.plan_end).getTime() - new Date(t.plan_start).getTime()) / 60_000);
    if (min >= 15) return min;
  }
  return Math.max(15, t.estimate_min ?? 60);
}

/** Smallest length a block on the calendar can be stretched down to, and the step of the edge. */
export const RESIZE_STEP = 15;

/**
 * The bottom edge of a planned block dragged to `endMinute` of `day` (design 9.4: it changes Lịch làm). The start stays; the length is at least 15 minutes
 * and ends within the day. Lengthening a task that is planned past its deadline follows the same rule as a drop there (the giver moves the deadline, the
 * receiver asks, others are refused); shortening only changes the plan.
 */
export function decideResize(t: Dragged, day: string, endMinute: number, me: string): CalendarDrop {
  if (!isOpenStatus(t.status)) return { kind: "deny", reason: "Việc đã đóng, không đổi lịch." };
  if (!t.plan_start) return { kind: "deny", reason: "Việc chưa có Lịch làm." };
  const start = minuteOf(t.plan_start);
  const end = Math.min(DAY, Math.max(start + RESIZE_STEP, snap(endMinute, RESIZE_STEP)));
  const current = Math.min(DAY, start + durationOf(t));
  if (end === current) return { kind: "none" };
  const plan_end = vnInstant(day, end);
  // A list row may carry the time as "2026-12-11 09:00:00+07": the write wants a proper ISO instant.
  const plan_start = new Date(t.plan_start).toISOString();
  if (end > current && t.kind !== "meeting" && t.due_date && day > t.due_date) {
    if (t.assigner_id === me) return { kind: "set_due", due_date: day, plan_start, plan_end };
    if (t.assignee_id === me) return { kind: "request_due", date: day };
    return { kind: "deny", reason: "Chỉ người giao đổi được thời hạn, người nhận xin dời hạn." };
  }
  return { kind: "plan", plan_start, plan_end };
}

/** The hour a task dropped on a whole day (no hour) starts at. */
export const DAY_DROP_START = 9 * 60;

/** Snaps minutes to the grid step. */
export const snap = (m: number, step = 30): number => Math.round(m / step) * step;

/**
 * A task dropped on `day` at `minute` (null = the day as a whole: a month cell or the strip of the day).
 *  - closed: refused. A meeting only moves its time.
 *  - a day after the deadline: the giver moves the deadline, the receiver asks (never a silent change), anybody else is refused.
 *  - otherwise only Lịch làm changes.
 */
export function decideCalendarDrop(t: Dragged, day: string, minute: number | null, me: string, keepDue = false): CalendarDrop {
  // `keepDue`: dragged from the tray of the calendar: it only sets Lịch làm, the deadline stays (Dương 18/12)
  if (!isOpenStatus(t.status)) return { kind: "deny", reason: "Việc đã đóng, không đổi lịch." };
  const dur = durationOf(t);
  if (t.kind === "meeting" && minute === null) return { kind: "deny", reason: "Họp cần giờ cụ thể: thả vào khung giờ." };
  const start = minute ?? DAY_DROP_START;
  const plan_start = vnInstant(day, start);
  const plan_end = vnInstant(day, start + dur);
  if (t.plan_start && vnDateOf(t.plan_start) === day && minute !== null && minuteOf(t.plan_start) === minute) return { kind: "none" };
  if (!keepDue && t.kind !== "meeting" && t.due_date && day > t.due_date) {
    if (t.assigner_id === me) return { kind: "set_due", due_date: day, plan_start: minute === null ? null : plan_start, plan_end: minute === null ? null : plan_end };
    if (t.assignee_id === me) return { kind: "request_due", date: day };
    return { kind: "deny", reason: "Chỉ người giao đổi được thời hạn, người nhận xin dời hạn." };
  }
  return { kind: "plan", plan_start, plan_end };
}

// ---- Kanban status -------------------------------------------------------------------------------------------------------------------------

export type StatusColumn = "todo" | "doing" | "review" | "done";
export const STATUS_COLUMNS: StatusColumn[] = ["todo", "doing", "review", "done"];

export type StatusDrop =
  | { kind: "none" }
  | { kind: "deny"; reason: string }
  | { kind: "status"; status: "todo" | "doing" }
  /** "Báo xong": the server moves the task to Chờ duyệt or Xong by the approval setting. */
  | { kind: "complete" }
  /** Done, cancelled, wont-do task back to work (the server puts it at Đang làm); then Cần làm when that was the column. */
  | { kind: "reopen"; then?: "todo" };

/** The column a status sits in (cancelled and won't-do have no column of their own). */
export const columnOf = (status: string): StatusColumn | "closed" => (status === "todo" || status === "doing" || status === "review" || status === "done" ? status : "closed");

/** A task dropped on a status column. Only the legal flow (design 3.4) is taken; the rest says why. */
export function decideStatusDrop(t: Pick<Task, "status" | "assignee_id">, target: StatusColumn, me: string): StatusDrop {
  const from = columnOf(t.status);
  if (from === target) return { kind: "none" };
  if (target === "todo" || target === "doing") {
    if (from === "todo" || from === "doing") return { kind: "status", status: target };
    if (from === "review") return { kind: "deny", reason: "Việc đang chờ duyệt: người duyệt bấm Duyệt hoặc Trả lại trong chi tiết việc." };
    return { kind: "reopen", then: target === "todo" ? "todo" : undefined };
  }
  // target is "review" or "done": the receiver reports it done, the server decides which of the two
  if (from === "review") return { kind: "deny", reason: "Việc đang chờ duyệt: người duyệt bấm Duyệt trong chi tiết việc." };
  if (from === "done" || from === "closed") return { kind: "deny", reason: "Việc đã đóng. Kéo về Cần làm hoặc Đang làm để mở lại." };
  if (t.assignee_id !== me) return { kind: "deny", reason: "Chỉ người nhận đánh dấu xong." };
  return { kind: "complete" };
}

// ---- order of a list -----------------------------------------------------------------------------------------------------------------------

/** Puts the rows in the order the person set by hand (ids first, in that order); rows not named keep the order the server gave, after the named ones. */
export function applyOrder<T extends { id: string }>(rows: T[], order: readonly string[]): T[] {
  if (order.length === 0) return rows;
  const at = new Map(order.map((id, i) => [id, i] as const));
  const named = rows.filter((r) => at.has(r.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!);
  return [...named, ...rows.filter((r) => !at.has(r.id))];
}

/** The ids of a group after `id` is dropped at the place of `overId` (the end when `overId` is null); `id` may come from another group. */
export function moveInto(ids: readonly string[], id: string, overId: string | null): string[] {
  const rest = ids.filter((x) => x !== id);
  const at = overId === null ? rest.length : rest.indexOf(overId);
  rest.splice(at < 0 ? rest.length : at, 0, id);
  return rest;
}

// ---- Gantt bars (design 3.6, 9.2, 9.4) -----------------------------------------------------------------------------------------------------

/** A bar as whole days plus the minute of the day at both ends, so moving by days keeps the hours. */
export interface BarSpan { startDay: string; startMin: number; endDay: string; endMin: number }

/** Start and end of a plain bar (no Lịch làm yet): the working day. */
export const BAR_DEFAULT_START = 9 * 60;
export const BAR_DEFAULT_END = 17 * 60;

/**
 * The span of a bar. A planned bar is its Lịch làm. A bar from the creation to the deadline (not planned) becomes the working hours of its first and
 * last day, so dragging it writes a tidy Lịch làm and never one that starts at the minute the task was created.
 */
export function spanOf(t: { bar_start: string; bar_end: string | null; planned: boolean }): BarSpan {
  const startDay = vnDateOf(t.bar_start);
  if (t.planned && t.bar_end) return { startDay, startMin: minuteOf(t.bar_start), endDay: vnDateOf(t.bar_end), endMin: minuteOf(t.bar_end) };
  // The end of a deadline bar is the midnight after the due day: the last day is the day before it.
  let endDay = t.bar_end ? vnDateOf(new Date(new Date(t.bar_end).getTime() - 60_000).toISOString()) : startDay;
  if (endDay < startDay) endDay = startDay;
  return { startDay, startMin: BAR_DEFAULT_START, endDay, endMin: BAR_DEFAULT_END };
}

export type BarMode = "move" | "start" | "end";

/** The bar after a drag of `days` whole days: the body moves both ends, an edge moves one end (never past the other). */
export function shiftSpan(s: BarSpan, mode: BarMode, days: number): BarSpan {
  if (mode === "move") return { ...s, startDay: addDays(s.startDay, days), endDay: addDays(s.endDay, days) };
  if (mode === "start") {
    let d = addDays(s.startDay, days);
    if (d > s.endDay) d = s.endDay;
    return { ...s, startDay: d };
  }
  let d = addDays(s.endDay, days);
  if (d < s.startDay) d = s.startDay;
  return { ...s, endDay: d };
}

/** On one day the end must stay after the start (an edge dragged to the other end of a one-day bar keeps at least 30 minutes). */
export function fixSpan(s: BarSpan): BarSpan {
  if (s.startDay === s.endDay && s.endMin <= s.startMin) return { ...s, endMin: Math.min(DAY, s.startMin + 30) };
  return s;
}

export const sameSpan = (a: BarSpan, b: BarSpan): boolean => a.startDay === b.startDay && a.startMin === b.startMin && a.endDay === b.endDay && a.endMin === b.endMin;

export type BarDrop =
  | { kind: "none" }
  | { kind: "deny"; reason: string }
  | { kind: "plan"; plan_start: string; plan_end: string }
  | { kind: "set_due"; due_date: string; plan_start: string; plan_end: string }
  | { kind: "request_due"; date: string };

/**
 * A Gantt bar dragged or stretched to `span`. Closed: refused. The end past the deadline: the giver moves the deadline with it, the receiver gets the
 * "Xin dời hạn" box with that day (nothing is written until the giver agrees), anyone else is refused. Otherwise only Lịch làm changes.
 */
export function decideBarDrop(t: Dragged, from: BarSpan, to: BarSpan, me: string): BarDrop {
  if (!isOpenStatus(t.status)) return { kind: "deny", reason: "Việc đã đóng, không đổi lịch." };
  const span = fixSpan(to);
  if (sameSpan(from, span)) return { kind: "none" };
  const plan_start = vnInstant(span.startDay, span.startMin);
  const plan_end = vnInstant(span.endDay, span.endMin);
  if (t.kind !== "meeting" && t.due_date && span.endDay > t.due_date) {
    if (t.assigner_id === me) return { kind: "set_due", due_date: span.endDay, plan_start, plan_end };
    if (t.assignee_id === me) return { kind: "request_due", date: span.endDay };
    return { kind: "deny", reason: "Chỉ người giao đổi được thời hạn, người nhận xin dời hạn." };
  }
  return { kind: "plan", plan_start, plan_end };
}

/** Whole days a pointer moved on the time line (`px` pixels at `pxPerDay`). */
export const daysMoved = (px: number, pxPerDay: number): number => Math.round(px / pxPerDay);

/** A deadline cell edited in the Bảng: the giver writes it, the receiver of a task that has one asks, others try (the server decides). */
export type DueEdit = { kind: "none" } | { kind: "set"; due_date: string | null } | { kind: "request_due"; date: string };
export function decideDueEdit(t: Pick<Task, "status" | "due_date" | "assigner_id" | "assignee_id">, date: string | null, me: string): DueEdit {
  if ((t.due_date ?? null) === date) return { kind: "none" };
  if (t.assigner_id !== me && t.assignee_id === me && t.due_date && date) return { kind: "request_due", date };
  return { kind: "set", due_date: date };
}

// ---- Ma trận Eisenhower (design 9.2, 9.4) ----------------------------------------------------------------------------------------------------

export type MatrixCellId = "q1" | "q2" | "q3" | "q4";
export const MATRIX_CELLS: MatrixCellId[] = ["q1", "q2", "q3", "q4"];
export const MATRIX_LABEL: Record<MatrixCellId, string> = { q1: "Gấp và quan trọng", q2: "Quan trọng, chưa gấp", q3: "Gấp, chưa quan trọng", q4: "Không gấp, không quan trọng" };
export const axesOf = (c: MatrixCellId): { important: boolean; urgent: boolean } => ({ important: c === "q1" || c === "q2", urgent: c === "q1" || c === "q3" });

export type MatrixDrop =
  | { kind: "none" }
  | { kind: "deny"; reason: string }
  /**
   * `priority` and `due_date` go in one update; `urgent` is the person's own cell (workspace.task.matrix.set); `clear` drops the own cell first
   * (the giver moves the real deadline, so a cell set by hand must not hide the change).
   */
  | { kind: "write"; priority?: "high" | "medium"; due_date?: string; urgent?: boolean; clear?: boolean };

/**
 * A card dropped on another cell. Important = priority high: dragging along that axis sets High, or Medium when it leaves the top row. Urgent = a deadline within
 * `urgentDays` days: the giver moves the deadline to the last urgent day (or the first day after it); anyone else only places the card in their own view.
 */
export function decideMatrixDrop(t: Pick<Task, "status" | "assigner_id"> & { can_priority?: boolean }, cur: { cell: MatrixCellId; overridden: boolean }, target: MatrixCellId, me: string, today: string, urgentDays: number): MatrixDrop {
  if (!isOpenStatus(t.status)) return { kind: "deny", reason: "Việc đã đóng, không đổi ô." };
  if (cur.cell === target) return { kind: "none" };
  const a = axesOf(cur.cell);
  const b = axesOf(target);
  const out: Extract<MatrixDrop, { kind: "write" }> = { kind: "write" };
  // Only a person who may change the priority crosses the Quan trọng axis (the server's rule, sent with each card): refused here, before any command.
  if (a.important !== b.important && t.can_priority === false) return { kind: "deny", reason: "Bạn không đổi được ưu tiên của việc này, nên không kéo sang hàng khác của trục Quan trọng." };
  if (a.important !== b.important) out.priority = b.important ? "high" : "medium";
  if (a.urgent !== b.urgent) {
    if (t.assigner_id === me) {
      out.due_date = addDays(today, b.urgent ? urgentDays : urgentDays + 1);
      if (cur.overridden) out.clear = true;
    } else out.urgent = b.urgent;
  }
  return out;
}
