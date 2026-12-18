import { addDays, estimateText, isoWeekday, weekdayName } from "../model";

/** Pure rules of the Workload screens (design 8.1). The numbers (capacity, overload, hours of each task) are counted by the server; here they are only shown. */

export interface WTask { id: string; name: string | null; minutes: number; source: "estimate" | "name" | "focus" | "default" | "plan"; estimated: boolean; priority: string | null; due_date: string | null; private: boolean }
export interface WMeeting { id: string | null; name: string | null; start: string; end: string; source?: "task" | "google" }
export interface WDay {
  date: string; working: boolean; capacity_min: number; /** All the meetings inside the shift, the ones already over today too (a declined one is not counted). */ meeting_min: number; planned_min: number; private_min: number; free_min: number; fill_pct: number; overloaded: boolean; over_min: number;
  tasks: WTask[]; meetings: WMeeting[];
}
export interface WSuggestion { task_id: string; name: string | null; from_date: string; to_date: string; minutes: number; plan_start: string; plan_end: string }
export interface WStuck { date: string; over_min: number; reason: "meetings" | "partial" | "none"; meeting_min: number }
export interface WorkloadData {
  person_id: string; /** My own Google Calendar is linked (null when somebody else is read). */ calendar_linked?: boolean | null; from: string; to: string; shift: { start: string; end: string; is_default: boolean }; days: WDay[];
  unscheduled: number; no_estimate: number; overdue: number; overloaded_days: number; total_planned_min: number; total_capacity_min: number; truncated: boolean; suggestions: WSuggestion[]; stuck: WStuck[];
}
export interface HoursRule { name: string; kind: "meeting" | "task" | "any"; keywords: string[]; tags: string[]; minutes: number }
export interface Range { start: string; end: string }
export interface WorkloadConfig {
  params: { capacity_hours: number; overrun_min: number; per_task_day_min: number; name_similarity_pct: number };
  shifts: Range[]; default_shift: Range; lunch: Range; work_days: number[]; holidays: string[]; hours: HoursRule[]; my_shift: Range & { is_default: boolean };
}
export interface StaffWorkloadRow {
  id: string; full_name: string; shift: Range & { is_default: boolean }; planned_min: number; capacity_min: number; private_min: number; overloaded_days: number; no_estimate: number; unscheduled: number; overdue: number; truncated: boolean;
  /** Each day of the range, counted by the server (same numbers as the Workload of the person). */
  days: StaffDay[];
}
export interface StaffDay { date: string; planned_minutes: number; capacity_minutes: number; overloaded: boolean }
export interface StaffWorkload { from: string; to: string; total: number; page: number; page_size: number; people: StaffWorkloadRow[] }

/** "1h30", "45p", "0" (a day with nothing planned). */
export const hoursText = (min: number): string => (min > 0 ? estimateText(min) : "0");

/** "6h/8h": tasks + meetings over the capacity. */
export const fillText = (d: Pick<WDay, "planned_min" | "capacity_min"> & { meeting_min?: number }): string => `${hoursText(d.planned_min + (d.meeting_min ?? 0))}/${hoursText(d.capacity_min)}`;

export type DayTone = "off" | "over" | "busy" | "ok";
/** The colour class of a day: not a working day, overloaded, nearly full (90% and up), or with room. */
export function dayTone(d: Pick<WDay, "working" | "overloaded" | "fill_pct">): DayTone {
  if (!d.working) return "off";
  if (d.overloaded) return "over";
  return d.fill_pct >= 90 ? "busy" : "ok";
}

export type HeatTone = "off" | "ok" | "busy" | "over";
/** A cell of the staff heat map: nothing to plan (not a working day), up to 80% of the capacity, up to 100%, over (the server's own overloaded flag also counts). */
export function heatTone(d: Pick<StaffDay, "planned_minutes" | "capacity_minutes" | "overloaded">): HeatTone {
  if (d.capacity_minutes <= 0 && d.planned_minutes <= 0) return "off";
  if (d.overloaded || d.planned_minutes > d.capacity_minutes) return "over";
  return d.planned_minutes > d.capacity_minutes * 0.8 ? "busy" : "ok";
}

/** "+1h30" over the capacity (nothing when the day is not overloaded). */
/** The small line under a day (Dương 18/12), always there: "Vượt 1h30" (red), "Đủ 8h", or "Còn 3h"; the numbers are the server's (`over_min`, `free_min`), `capMin` is the capacity of the settings. */
export const dayNote = (d: Pick<WDay, "overloaded" | "over_min" | "free_min">, capMin: number): { text: string; over: boolean } =>
  d.overloaded ? { text: `Vượt ${hoursText(d.over_min)}`, over: true } : d.free_min > 0 ? { text: `Còn ${hoursText(d.free_min)}`, over: false } : { text: `Đủ ${hoursText(capMin)}`, over: false };

export const overText = (d: Pick<WDay, "overloaded" | "over_min">): string => (d.overloaded ? `Vượt ${hoursText(d.over_min)}` : "");

/** "Th 2", "CN" and "09/12". */
export const dayLabel = (date: string): { weekday: string; dm: string } => ({ weekday: weekdayName(isoWeekday(date)), dm: `${date.slice(8, 10)}/${date.slice(5, 7)}` });

export const SOURCE_LABEL: Record<WTask["source"], string> = { estimate: "Bạn nhập", name: "Giờ ghi trong tên", focus: "Trung vị giờ Focus", default: "Chưa có giờ dự kiến (tính tạm)", plan: "Theo Lịch làm" };

const toMin = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The shift and lunch block of a day as minutes from midnight. */
export const shiftMinutes = (s: Range): { start: number; end: number } => ({ start: toMin(s.start), end: toMin(s.end) });

/** A minute of the day (0 to 1439) that falls inside the lunch block. */
export const inLunch = (minute: number, lunch: Range): boolean => minute >= toMin(lunch.start) && minute < toMin(lunch.end);

/** "T6 18/12" */
const dayShort = (d: string): string => { const l = dayLabel(d); return `${l.weekday} ${l.dm}`; };
/** The line of one suggested move: "1h · T6 18/12 → T2 21/12, 09:00-10:00" (the time is the one the server chose on a free slot). */
export const suggestionText = (s: WSuggestion): string => `${hoursText(s.minutes)} · ${dayShort(s.from_date)} → ${dayShort(s.to_date)}, ${s.plan_start.slice(11, 16)}-${s.plan_end.slice(11, 16)}`;
/** The suggestion is still the same in a fresh read (same task, same days, same hour): only then is it written. */
export const stillSuggested = (fresh: WorkloadData, s: WSuggestion): boolean => fresh.suggestions.some((x) => x.task_id === s.task_id && x.to_date === s.to_date && x.plan_start === s.plan_start && x.plan_end === s.plan_end);
/** One line for an over day that cannot be moved all the way (never one per task). */
export function stuckText(s: WStuck): string {
  if (s.reason === "meetings") return `${dayShort(s.date)}: riêng họp đã ${hoursText(s.meeting_min)}`;
  if (s.reason === "partial") return `${dayShort(s.date)}: dời xong vẫn vượt ${hoursText(s.over_min)}`;
  return `${dayShort(s.date)} vượt ${hoursText(s.over_min)}, không có việc nào dời được mà vẫn kịp hạn`;
}

/** Hours of the private tasks of a day, as the one line a Leader sees ("Việc riêng: 2h"). Nothing when none. */
export const privateText = (min: number): string => (min > 0 ? `Việc riêng: ${hoursText(min)}` : "");

export const WORKLOAD_DAYS = 14;
/** The 14 dates from `from` (what the strip shows while the data loads). */
export const stripDates = (from: string, n = WORKLOAD_DAYS): string[] => Array.from({ length: n }, (_, i) => addDays(from, i));
