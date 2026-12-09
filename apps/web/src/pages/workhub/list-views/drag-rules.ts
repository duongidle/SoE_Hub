import { isOpenStatus, vnDateOf, vnTime } from "../model";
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
export function decideCalendarDrop(t: Dragged, day: string, minute: number | null, me: string): CalendarDrop {
  if (!isOpenStatus(t.status)) return { kind: "deny", reason: "Việc đã đóng, không đổi lịch." };
  const dur = durationOf(t);
  if (t.kind === "meeting" && minute === null) return { kind: "deny", reason: "Họp cần giờ cụ thể: thả vào khung giờ." };
  const start = minute ?? DAY_DROP_START;
  const plan_start = vnInstant(day, start);
  const plan_end = vnInstant(day, start + dur);
  if (t.plan_start && vnDateOf(t.plan_start) === day && minute !== null && minuteOf(t.plan_start) === minute) return { kind: "none" };
  if (t.kind !== "meeting" && t.due_date && day > t.due_date) {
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
