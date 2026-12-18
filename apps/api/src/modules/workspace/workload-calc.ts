import { DEFAULT_TASK_MIN, fold, minOfHhmm, type HoursRuleT, type Shift, type WorkloadParamsT } from "./workload-settings";

/**
 * The arithmetic of Workload (design module10 8.1), pure: no database, no clock. `workload.ts` reads the data and calls these, so every number of Workload
 * has ONE place where it is made. Times are Vietnam time (UTC+7, no daylight saving).
 */
const VN_MS = 7 * 3600_000;
const DAY_MS = 86400_000;

export const vnDate = (d: Date): string => new Date(d.getTime() + VN_MS).toISOString().slice(0, 10);
export const addDays = (date: string, n: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** 1 = Monday ... 7 = Sunday. */
export const isoDow = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
/** Minutes since midnight (Vietnam) of an instant. */
export const vnMinutes = (d: Date): number => Math.floor(((d.getTime() + VN_MS) % DAY_MS) / 60000);
const dayStartMs = (date: string): number => Date.parse(`${date}T00:00:00+07:00`);

// ---- the hours of one task -------------------------------------------------------------------------------------------------------------------

/** The hours typed at the end of a name ("báo giá 1h30", "~45p", "~2h"): tier 1 of design 8.1. Null when there is none. */
export function nameEstimateMin(name: string): number | null {
  const f = fold(name);
  let m = /(?:^|\s)~?\s?(\d{1,3})\s?(?:p|m|min|mins|phut)$/.exec(f);
  if (m) return Number(m[1]);
  m = /(?:^|\s)~?\s?([1-3])h([0-5]\d)$/.exec(f);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = /(?:^|\s)~\s?(\d{1,2})\s?(?:h|gio)$/.exec(f);
  if (m) return Number(m[1]) * 60;
  return null;
}

/** The name as compared for "same kind of task": folded, without the hours at its end. */
export function stripEstimate(name: string): string {
  return fold(name).replace(/\s*~?\s?(?:\d{1,3}\s?(?:p|m|min|mins|phut)|[1-3]h[0-5]\d|\d{1,2}\s?(?:h|gio))$/, "").trim();
}

export interface DefaultInput {
  kind: "task" | "meeting";
  name: string;
  tags: string[];
  /** Default hours of the task's list, in minutes (null = none). */
  listDefault: number | null;
}

/**
 * Tier 3 of design 8.1. The order: a row with words or tags that fit (first in the table wins), then, for a meeting, the row of meetings, then the default
 * of the list, then the first row without words that fits ("Việc khác"). `rule` says what decided it (the name of the row, or `list`).
 */
export function defaultMinutes(rules: HoursRuleT[], t: DefaultInput): { minutes: number; rule: string } {
  const name = fold(t.name);
  const tags = t.tags.map(fold);
  const fits = (r: HoursRuleT): boolean => r.kind === "any" || r.kind === t.kind;
  const plain = (r: HoursRuleT): boolean => r.keywords.length === 0 && r.tags.length === 0;
  for (const r of rules) {
    if (!fits(r) || plain(r)) continue;
    if (r.keywords.some((k) => name.includes(fold(k))) || r.tags.some((g) => tags.includes(fold(g)))) return { minutes: r.minutes, rule: r.name };
  }
  if (t.kind === "meeting") {
    const m = rules.find((r) => r.kind === "meeting" && plain(r));
    if (m) return { minutes: m.minutes, rule: m.name };
  }
  if (t.kind === "task" && t.listDefault != null) return { minutes: t.listDefault, rule: "list" };
  const last = rules.find((r) => fits(r) && plain(r));
  return last ? { minutes: last.minutes, rule: last.name } : { minutes: DEFAULT_TASK_MIN, rule: "Việc khác" };
}

/** What is left to plan of a task: the hours minus the Focus already done; past the hours and still open it counts `overrun` minutes (design 8.1). */
export const remainingMin = (hours: number, focusSec: number, overrun: number): number => {
  const left = hours - Math.floor(focusSec / 60);
  return left > 0 ? left : overrun;
};

// ---- names that are alike ---------------------------------------------------------------------------------------------------------------------

/** The trigrams of a (folded) text, as `pg_trgm` makes them: every word is padded with two spaces before and one after, and the set has no repeats. */
export function trigrams(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.split(/[^\p{L}\p{N}]+/u)) {
    if (!w) continue;
    const p = "  " + w + " ";
    for (let i = 0; i + 3 <= p.length; i++) out.add(p.slice(i, i + 3));
  }
  return out;
}

/** The same measure as `similarity()` of `pg_trgm`: shared trigrams over all trigrams, 0 to 1. */
export function similarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let common = 0;
  for (const g of a) if (b.has(g)) common++;
  return common / (a.size + b.size - common);
}

/**
 * For each target name, the values of the history whose name is alike (similarity at least `min`, 0 to 1). The history is grouped by name first, and an
 * inverted index of trigrams keeps the work to the names that share a trigram; this is the costly part of tier 2 (about 2.5 us per pair in SQL).
 */
export function alikeValues(targets: string[], history: { name: string; value: number }[], min: number): Map<string, number[]> {
  const byName = new Map<string, number[]>();
  for (const h of history) {
    const l = byName.get(h.name);
    if (l) l.push(h.value);
    else byName.set(h.name, [h.value]);
  }
  const names = [...byName.keys()];
  const sets = names.map(trigrams);
  const index = new Map<string, number[]>();
  sets.forEach((s, i) =>
    s.forEach((g) => {
      const l = index.get(g);
      if (l) l.push(i);
      else index.set(g, [i]);
    }),
  );
  const out = new Map<string, number[]>();
  for (const target of new Set(targets)) {
    const a = trigrams(target);
    const common = new Map<number, number>();
    for (const g of a) for (const i of index.get(g) ?? []) common.set(i, (common.get(i) ?? 0) + 1);
    const vals: number[] = [];
    for (const [i, c] of common) if (c / (a.size + sets[i]!.size - c) >= min) vals.push(...byName.get(names[i]!)!);
    if (vals.length) out.set(target, vals);
  }
  return out;
}

export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

// ---- the capacity of one day ------------------------------------------------------------------------------------------------------------------

type Seg = [number, number];
const subtract = (segs: Seg[], cut: Seg): Seg[] =>
  segs.flatMap(([a, b]): Seg[] => {
    const lo = Math.max(a, cut[0]);
    const hi = Math.min(b, cut[1]);
    if (lo >= hi) return [[a, b]];
    const out: Seg[] = [];
    if (a < lo) out.push([a, lo]);
    if (hi < b) out.push([hi, b]);
    return out;
  });
const total = (segs: Seg[]): number => segs.reduce((n, [a, b]) => n + (b - a), 0);
const merge = (segs: Seg[]): Seg[] => {
  const s = [...segs].sort((x, y) => x[0] - y[0]);
  const out: Seg[] = [];
  for (const [a, b] of s) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
};

export interface Block {
  start: Date;
  end: Date;
}

export interface DayCapInput {
  date: string;
  shift: Shift;
  lunch: Shift;
  params: Pick<WorkloadParamsT, "capacity_hours">;
  workDays: number[];
  holidays: string[];
  now: Date;
  meetings: Block[];
}
export interface DayCap {
  working: boolean;
  /** Minutes of the shift of the WHOLE day (lunch out), whatever the hour is now. The day's capacity shown is min(capacity hours, this). */
  shift_min: number;
  /** Minutes of the shift still to come today (lunch out, the hours already gone out); the whole shift on another day. Only the placing and the move suggestions read it. */
  window_min: number;
  /** All the meetings inside the shift of the day, the ones already over today too (two at the same time count once; lunch and the hours outside the shift do not count). */
  meeting_total_min: number;
  /** Minutes taken by meetings in the part of the shift still to come (the move suggestions only). */
  meeting_min: number;
  /** What can still be planned: min(window, capacity) minus the meetings still to come (the move suggestions only). */
  capacity_min: number;
}

/** The capacity of one day: the shift without lunch, only the part not yet gone today, at most `capacity_hours`, minus the meetings (design 8.1). */
export function dayCapacity(i: DayCapInput): DayCap {
  const today = vnDate(i.now);
  const working = i.workDays.includes(isoDow(i.date)) && !i.holidays.includes(i.date) && i.date >= today;
  if (!working) return { working: false, shift_min: 0, window_min: 0, meeting_total_min: 0, meeting_min: 0, capacity_min: 0 };
  const whole: Seg[] = subtract([[minOfHhmm(i.shift.start), minOfHhmm(i.shift.end)]], [minOfHhmm(i.lunch.start), minOfHhmm(i.lunch.end)]);
  let segs = whole;
  if (i.date === today) segs = subtract(segs, [0, Math.ceil((i.now.getTime() + VN_MS) % DAY_MS / 60000)]);
  const window = total(segs);
  const cap = Math.round(i.params.capacity_hours * 60);
  const base = Math.min(window, cap);
  const d0 = dayStartMs(i.date);
  const takenIn = (within: Seg[]): number => {
    const taken: Seg[] = [];
    for (const m of i.meetings) {
      const a = Math.max(0, (m.start.getTime() - d0) / 60000);
      const b = Math.min(1440, (m.end.getTime() - d0) / 60000);
      if (b <= a) continue;
      for (const [s, e] of within) {
        const lo = Math.max(a, s);
        const hi = Math.min(b, e);
        if (hi > lo) taken.push([lo, hi]);
      }
    }
    return Math.round(total(merge(taken)));
  };
  const meeting = takenIn(segs);
  return { working: true, shift_min: total(whole), window_min: window, meeting_total_min: takenIn(whole), meeting_min: meeting, capacity_min: Math.max(0, base - meeting) };
}

/**
 * The numbers of one day that the chart and the staff page show, ONE place (Dương 18/12): the capacity is min(capacity hours, the shift of the day) and is the same at any hour of today; the
 * meetings are all of those inside the shift (the ones already over today too); over = planned + meetings - capacity (no margin); free = the other way round.
 */
export function dayFigures(cap: Pick<DayCap, "working" | "shift_min" | "meeting_total_min">, planned: number, capacityHours: number): { capacity_min: number; meeting_min: number; over_min: number; free_min: number; fill_pct: number; overloaded: boolean } {
  const capacity = cap.working ? Math.min(Math.round(capacityHours * 60), cap.shift_min) : 0;
  const used = planned + cap.meeting_total_min;
  const over = Math.max(0, used - capacity);
  return { capacity_min: capacity, meeting_min: cap.meeting_total_min, over_min: over, free_min: Math.max(0, capacity - used), fill_pct: capacity > 0 ? Math.min(100, Math.round((used / capacity) * 100)) : used > 0 ? 100 : 0, overloaded: over > 0 };
}

/** Minutes of the shift of a day (lunch out) a block of time covers: 0 means the meeting is outside the working hours, so Workload does not count (or list) it. */
export function meetingMinutesOnDay(b: Block, date: string, shift: Shift, lunch: Shift): number {
  const d0 = dayStartMs(date);
  const a = (b.start.getTime() - d0) / 60000;
  const e = (b.end.getTime() - d0) / 60000;
  const segs = subtract([[minOfHhmm(shift.start), minOfHhmm(shift.end)]], [minOfHhmm(lunch.start), minOfHhmm(lunch.end)]);
  return Math.round(total(merge(segs.map(([s, t]): Seg => [Math.max(a, s), Math.min(e, t)]).filter(([s, t]) => t > s))));
}

/** Minutes of a block (a task's "Lịch làm") that fall on one calendar day, without the lunch of that day. */
export function blockMinutesOnDay(b: Block, date: string, lunch: Shift): number {
  const d0 = dayStartMs(date);
  const a = Math.max(0, (b.start.getTime() - d0) / 60000);
  const e = Math.min(1440, (b.end.getTime() - d0) / 60000);
  if (e <= a) return 0;
  return Math.max(0, Math.round(total(subtract([[a, e]], [minOfHhmm(lunch.start), minOfHhmm(lunch.end)]))));
}

// ---- placing the tasks on the days ----------------------------------------------------------------------------------------------------------

export interface PlaceTask {
  id: string;
  /** The deadline day. */
  due: string;
  minutes: number;
  /** A block of "Lịch làm": its minutes fall exactly on its days, they are never spread. */
  block: Block | null;
}
export interface Segment {
  taskId: string;
  date: string;
  minutes: number;
  fixed: boolean;
}

/**
 * Where the hours of the tasks fall (design 8.1): a task with a "Lịch làm" is counted in that block; any other is spread BACK from its deadline over the
 * working days, at most `perTaskDay` minutes a day. Hours that would fall before the first day of the range (an overdue task, or a big task near today)
 * go to the first working day of the range. Days after the range are not returned. `isWorking` says which days take work.
 */
export function placeTasks(tasks: PlaceTask[], days: string[], isWorking: (date: string) => boolean, perTaskDay: number, lunch: Shift): Segment[] {
  const out: Segment[] = [];
  const first = days.find(isWorking) ?? days[0]!;
  const last = days[days.length - 1]!;
  for (const t of tasks) {
    if (t.block) {
      for (const d of days) {
        const m = blockMinutesOnDay(t.block, d, lunch);
        if (m > 0) out.push({ taskId: t.id, date: d, minutes: m, fixed: true });
      }
      continue;
    }
    let rem = t.minutes;
    let d = t.due;
    for (let guard = 0; rem > 0 && guard < 800; guard++) {
      if (d < days[0]!) {
        out.push({ taskId: t.id, date: first, minutes: rem, fixed: false });
        rem = 0;
        break;
      }
      if (d <= last && isWorking(d)) {
        const put = Math.min(rem, perTaskDay);
        out.push({ taskId: t.id, date: d, minutes: put, fixed: false });
        rem -= put;
      } else if (d > last && isWorking(d)) {
        rem -= Math.min(rem, perTaskDay);
      }
      d = addDays(d, -1);
    }
  }
  return out;
}

export interface DayLoad {
  date: string;
  capacity_min: number;
  planned_min: number;
}
/** Overload (design 8.1): planned minutes past the capacity by MORE than the margin. */
export const overMin = (planned: number, capacity: number, margin: number): number => (planned > capacity + margin ? planned - capacity : 0);

export interface MoveSuggestion {
  task_id: string;
  from_date: string;
  /** The earliest day with room, not after the deadline; null when no day before the deadline has room (ask for more time or hand the task over). */
  to_date: string | null;
  minutes: number;
}

/**
 * Suggestions for the overloaded days (design 8.1): from the biggest piece down until the excess is gone, each piece goes to the EARLIEST day of the range that
 * has room and is not after its deadline. Only the "Lịch làm" changes, nothing moves until the person presses. A piece fixed by a block is not moved; a private piece moves only when `movable` says so (the caller sets it when the viewer is the owner: Leader and Manager never move a private task of their staff).
 */
export function suggestMoves(days: DayLoad[], segs: (Segment & { due: string; movable: boolean })[], margin: number): MoveSuggestion[] {
  const used = new Map(days.map((d) => [d.date, d.planned_min]));
  const cap = new Map(days.map((d) => [d.date, d.capacity_min]));
  const out: MoveSuggestion[] = [];
  for (const day of days) {
    if (overMin(used.get(day.date)!, cap.get(day.date)!, margin) === 0) continue;
    const here = segs.filter((s) => s.date === day.date && s.movable && !s.fixed).sort((a, b) => b.minutes - a.minutes || a.taskId.localeCompare(b.taskId));
    for (const s of here) {
      if (used.get(day.date)! <= cap.get(day.date)!) break;
      const target = days.find((e) => e.date !== day.date && e.date <= s.due && (cap.get(e.date) ?? 0) > 0 && (cap.get(e.date)! - used.get(e.date)!) >= s.minutes);
      out.push({ task_id: s.taskId, from_date: day.date, to_date: target?.date ?? null, minutes: s.minutes });
      if (target) {
        used.set(day.date, used.get(day.date)! - s.minutes);
        used.set(target.date, used.get(target.date)! + s.minutes);
      }
    }
  }
  return out;
}
