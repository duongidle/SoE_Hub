import { z } from "zod";

/**
 * The recurrence rule of a task (design module10 3.7) and the date arithmetic that goes with it. Pure: no database, no clock. Dates are
 * `YYYY-MM-DD` strings of the Vietnam calendar; weekdays are 1 = Monday ... 7 = Sunday.
 *
 * "Working day" (`weekday`) means Monday to Friday here. The public holidays of the tree (design 8.1) arrive with Workload (wave 2).
 */
export const FREQS = ["day", "week", "month", "year", "weekday"] as const;
export const MONTH_MODES = ["day", "nth_weekday", "last_day"] as const;

export const RecurrenceRule = z
  .object({
    freq: z.enum(FREQS),
    /** Every N days / weeks / months / years. Ignored by `weekday`. */
    interval: z.number().int().min(1).max(365).default(1),
    /** `week`: the days of the week (several allowed). Empty: the weekday of the base date. */
    weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
    /** `month`: how the day is chosen. Default `day`. */
    month_mode: z.enum(MONTH_MODES).optional(),
    /** `month` + `day`: the day number (1-31, cut to the month's length). Filled from the due date when missing. */
    month_day: z.number().int().min(1).max(31).optional(),
    /** `month` + `nth_weekday`: the 1st to 4th, or -1 for the last, `weekday` of the month. */
    nth: z.number().int().refine((n) => (n >= 1 && n <= 4) || n === -1, "nth là 1 đến 4 hoặc -1 (cuối cùng).").optional(),
    weekday: z.number().int().min(1).max(7).optional(),
  })
  .superRefine((r, ctx) => {
    if (r.freq !== "week" && r.weekdays) ctx.addIssue({ code: "custom", message: "Chỉ chu kỳ tuần mới chọn thứ.", path: ["weekdays"] });
    if (r.freq !== "month" && (r.month_mode || r.month_day || r.nth || r.weekday)) ctx.addIssue({ code: "custom", message: "Chỉ chu kỳ tháng mới có cách chọn ngày.", path: ["month_mode"] });
    if (r.freq === "month" && r.month_mode === "nth_weekday" && (r.nth === undefined || r.weekday === undefined)) ctx.addIssue({ code: "custom", message: "Cần nth và weekday cho \"thứ X thứ N\".", path: ["nth"] });
    if (r.freq === "month" && r.month_mode === "day" && r.nth !== undefined) ctx.addIssue({ code: "custom", message: "nth chỉ dùng với \"thứ X thứ N\".", path: ["nth"] });
  });
export type RecurrenceRuleT = z.infer<typeof RecurrenceRule>;

// ---- dates --------------------------------------------------------------------------------------------------------------------------------------

const utc = (s: string): Date => new Date(`${s}T00:00:00Z`);
export const dateStr = (d: Date): string => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number): string => dateStr(new Date(utc(s).getTime() + n * 86400_000));
export const daysBetween = (a: string, b: string): number => Math.round((utc(b).getTime() - utc(a).getTime()) / 86400_000);
/** 1 = Monday ... 7 = Sunday. */
export const isoWeekday = (s: string): number => ((utc(s).getUTCDay() + 6) % 7) + 1;
const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
const ymd = (s: string): { y: number; m: number; d: number } => ({ y: Number(s.slice(0, 4)), m: Number(s.slice(5, 7)), d: Number(s.slice(8, 10)) });
const mk = (y: number, m: number, d: number): string => `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
/** Month `m` (1-12) moved by `n` months. */
const shiftMonth = (y: number, m: number, n: number): { y: number; m: number } => {
  const idx = y * 12 + (m - 1) + n;
  return { y: Math.floor(idx / 12), m: (idx % 12) + 1 };
};

/** The day of month `y-m` the rule names (the base date supplies the day when the rule names none). */
function monthDate(rule: RecurrenceRuleT, y: number, m: number, baseDay: number): string {
  const mode = rule.month_mode ?? "day";
  const last = daysInMonth(y, m);
  if (mode === "last_day") return mk(y, m, last);
  if (mode === "day") return mk(y, m, Math.min(rule.month_day ?? baseDay, last));
  const wd = rule.weekday!;
  if (rule.nth === -1) {
    for (let d = last; d >= 1; d--) if (isoWeekday(mk(y, m, d)) === wd) return mk(y, m, d);
  }
  const first = isoWeekday(mk(y, m, 1));
  const d = 1 + ((wd - first + 7) % 7) + 7 * ((rule.nth ?? 1) - 1);
  return mk(y, m, Math.min(d, last));
}

const isWeekday = (s: string): boolean => isoWeekday(s) <= 5;

/** The first date strictly after `base` that the rule gives. */
export function nextOccurrence(rule: RecurrenceRuleT, base: string): string {
  const n = rule.interval ?? 1;
  switch (rule.freq) {
    case "day":
      return addDays(base, n);
    case "weekday": {
      let d = addDays(base, 1);
      while (!isWeekday(d)) d = addDays(d, 1);
      return d;
    }
    case "week": {
      if (!rule.weekdays) return addDays(base, 7 * n);
      const set = [...new Set(rule.weekdays)].sort((a, b) => a - b);
      const wd = isoWeekday(base);
      const later = set.find((w) => w > wd);
      if (later !== undefined) return addDays(base, later - wd);
      const monday = addDays(base, -(wd - 1));
      return addDays(monday, 7 * n + (set[0]! - 1));
    }
    case "month": {
      const { y, m, d } = ymd(base);
      // Every month: the named day may still be ahead in the same month. Every N months (N > 1): always N months on.
      if (n === 1) {
        const same = monthDate(rule, y, m, d);
        if (same > base) return same;
      }
      const t = shiftMonth(y, m, n);
      return monthDate(rule, t.y, t.m, d);
    }
    case "year": {
      const { y, m, d } = ymd(base);
      return mk(y + n, m, Math.min(d, daysInMonth(y + n, m)));
    }
  }
}

/** The first date on or after `from` that the rule gives (for "mỗi t2" typed with no date: the first Monday from today). */
export function firstOnOrAfter(rule: RecurrenceRuleT, from: string): string {
  switch (rule.freq) {
    case "day":
    case "year":
      return from;
    case "weekday": {
      let d = from;
      while (!isWeekday(d)) d = addDays(d, 1);
      return d;
    }
    case "week": {
      if (!rule.weekdays) return from;
      for (let i = 0; i < 7; i++) if (rule.weekdays.includes(isoWeekday(addDays(from, i)))) return addDays(from, i);
      return from;
    }
    case "month": {
      const { y, m, d } = ymd(from);
      const same = monthDate(rule, y, m, d);
      if (same >= from) return same;
      const t = shiftMonth(y, m, 1);
      return monthDate(rule, t.y, t.m, d);
    }
  }
}

/** A rule with the day of month filled from the base date when the rule names none, so that "31st" stays the 31st (cut to short months) instead of drifting to 28. */
export function pinRule(rule: RecurrenceRuleT, baseDate: string | null): RecurrenceRuleT {
  if (rule.freq === "month" && (rule.month_mode ?? "day") === "day" && rule.month_day === undefined && baseDate) return { ...rule, month_mode: "day", month_day: ymd(baseDate).d };
  return rule;
}

export const RecurrenceInput = z
  .object({
    rule: RecurrenceRule,
    /** `due`: a fixed schedule from the deadline (a late task keeps the schedule). `completion`: count from the day it was done. */
    anchor: z.enum(["due", "completion"]).default("due"),
    end_kind: z.enum(["never", "until", "count"]).default("never"),
    until_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày dạng YYYY-MM-DD.").nullish(),
    max_count: z.number().int().min(1).max(1000).nullish(),
  })
  .superRefine((r, ctx) => {
    if (r.end_kind === "until" && !r.until_date) ctx.addIssue({ code: "custom", message: "Cần ngày kết thúc.", path: ["until_date"] });
    if (r.end_kind === "count" && !r.max_count) ctx.addIssue({ code: "custom", message: "Cần số lần.", path: ["max_count"] });
  });
export type RecurrenceInputT = z.infer<typeof RecurrenceInput>;

