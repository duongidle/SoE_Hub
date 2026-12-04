import { formatDate, TIME_PRESET_LABELS, type TimeFilter, type TimeRange, type TimePreset } from "@soe/shared";
import type { TimeRangeInfo } from "./types";

/** Words and small steps for the time filter. The dates themselves always come from the server (`datahub.time_filter.resolve`). */

export const PERIOD_UNIT_LABELS = { month: "Tháng", quarter: "Quý", year: "Năm" } as const;

/** The name of a range as the person chose it ("Tháng này", "Quý 4/2026", "30 ngày qua", "Từ 01/11/2026 đến 15/11/2026"). */
export function rangeName(range: TimeRange, fiscalStartMonth = 1): string {
  if (range.kind === "preset") return range.preset === "last_n_days" ? `${range.n ?? 1} ngày qua` : TIME_PRESET_LABELS[range.preset as TimePreset];
  if (range.kind === "period") {
    if (range.unit === "month") return `Tháng ${range.index ?? 1}/${range.year}`;
    if (range.unit === "quarter") return `Quý ${range.index ?? 1}/${range.year}${fiscalStartMonth !== 1 ? " (năm tài chính)" : ""}`;
    return `Năm ${range.year}${fiscalStartMonth !== 1 ? " (năm tài chính)" : ""}`;
  }
  if (range.from && range.to) return `Từ ${formatDate(range.from)} đến ${formatDate(range.to)}`;
  if (range.from) return `Từ ${formatDate(range.from)}`;
  if (range.to) return `Đến ${formatDate(range.to)}`;
  return "Mọi ngày";
}

/** "01/11/2026 – 30/11/2026" (the days the range covers), or "" when it is open on both sides. */
export function rangeDates(info: Pick<TimeRangeInfo, "from" | "to"> | undefined): string {
  if (!info || (!info.from && !info.to)) return "";
  return `${info.from ? formatDate(info.from) : "…"} – ${info.to ? formatDate(info.to) : "…"}`;
}

/** One period back or forward (`-1` / `1`): a month goes into the next year after December, a quarter after the 4th. */
export function stepPeriod(range: Extract<TimeRange, { kind: "period" }>, by: 1 | -1): Extract<TimeRange, { kind: "period" }> {
  if (range.unit === "year") return { ...range, year: range.year + by };
  const size = range.unit === "month" ? 12 : 4;
  const zero = (range.index ?? 1) - 1 + by;
  const year = range.year + Math.floor(zero / size);
  return { ...range, year, index: ((zero % size) + size) % size + 1 };
}

/** A specific period that holds today, taken from the server's answer (calendar months, fiscal quarters and years). */
export function currentPeriod(unit: "month" | "quarter" | "year", info: Pick<TimeRangeInfo, "year" | "month" | "fiscal_year" | "fiscal_quarter">): Extract<TimeRange, { kind: "period" }> {
  if (unit === "month") return { kind: "period", unit, year: info.year, index: info.month };
  if (unit === "quarter") return { kind: "period", unit, year: info.fiscal_year, index: info.fiscal_quarter };
  return { kind: "period", unit, year: info.fiscal_year };
}

export const sameTimeFilter = (a: TimeFilter | undefined, b: TimeFilter | undefined): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// ------------------------------------------------------------------------------------------------ the shared time-range picker (12H-72)

/** A range the picker holds: a table or Deal range, or the dashboard's "last N months". `undefined` is "Mọi thời gian". */
export type PickerRange = TimeRange | { kind: "last_n_months"; n: number };
export type PeriodRange = Extract<TimeRange, { kind: "period" }>;
type PeriodInfo = Pick<TimeRangeInfo, "year" | "month" | "fiscal_year" | "fiscal_quarter">;

const ymdText = (iso: string): string => iso.split("-").reverse().join("/");

/** The text of the picker button: "Tháng 8/2023", "Quý 3/2026", "01/08–15/08/2023", "6 tháng gần nhất", "Mọi thời gian". */
export function rangeLabel(range: PickerRange | undefined): string {
  if (!range) return "Mọi thời gian";
  if (range.kind === "last_n_months") return `${range.n} tháng gần nhất`;
  if (range.kind === "preset") return rangeName(range);
  if (range.kind === "period") return range.unit === "month" ? `Tháng ${range.index ?? 1}/${range.year}` : range.unit === "quarter" ? `Quý ${range.index ?? 1}/${range.year}` : `Năm ${range.year}`;
  const { from, to } = range;
  if (from && to) return from.slice(0, 4) === to.slice(0, 4) ? `${ymdText(from).slice(0, 5)}–${ymdText(to)}` : `${ymdText(from)}–${ymdText(to)}`;
  if (from) return `Từ ${ymdText(from)}`;
  if (to) return `Đến ${ymdText(to)}`;
  return "Mọi thời gian";
}

/** The specific period a relative month / quarter / year preset stands for today (null for days, between, last_n_months). */
export function toPeriod(range: PickerRange | undefined, info: PeriodInfo): PeriodRange | null {
  if (!range) return null;
  if (range.kind === "period") return range;
  if (range.kind !== "preset") return null;
  switch (range.preset) {
    case "this_month": return currentPeriod("month", info);
    case "last_month": return stepPeriod(currentPeriod("month", info), -1);
    case "this_quarter": return currentPeriod("quarter", info);
    case "last_quarter": return stepPeriod(currentPeriod("quarter", info), -1);
    case "this_year": return currentPeriod("year", info);
    case "last_year": return stepPeriod(currentPeriod("year", info), -1);
    default: return null;
  }
}

/** One period back or forward from a range that has one (a relative month / quarter / year becomes the specific period); null when it has none. */
export function stepRange(range: PickerRange | undefined, by: 1 | -1, info: PeriodInfo): PeriodRange | null {
  const p = toPeriod(range, info);
  return p ? stepPeriod(p, by) : null;
}

/** Whether two ranges mean the same days: equal as written, or the same specific period once relative ones are resolved. */
export function sameRange(a: PickerRange | undefined, b: PickerRange | undefined, info?: PeriodInfo): boolean {
  if (JSON.stringify(a ?? null) === JSON.stringify(b ?? null)) return true;
  if (!info) return false;
  const pa = toPeriod(a, info);
  const pb = toPeriod(b, info);
  return !!pa && !!pb && pa.unit === pb.unit && pa.year === pb.year && (pa.index ?? 1) === (pb.index ?? 1);
}

/** The 3 calendar months (1-12) of a fiscal quarter (1-4). */
export function quarterMonths(index: number, fiscalStartMonth = 1): number[] {
  return [0, 1, 2].map((k) => ((fiscalStartMonth - 1 + (index - 1) * 3 + k) % 12) + 1);
}

const dayMs = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
export const isoDay = (y: number, m0: number, d: number): string => new Date(Date.UTC(y, m0, d)).toISOString().slice(0, 10);

/** The weeks (Monday first) of a month, each of 7 ISO days; days outside the month are null. */
export function monthWeeks(year: number, month: number): (string | null)[][] {
  const lead = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => isoDay(year, month - 1, i + 1))];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}

/** Two days in order as a `between` range (the earlier first). */
export function betweenOf(a: string, b: string): Extract<TimeRange, { kind: "between" }> {
  return dayMs(a) <= dayMs(b) ? { kind: "between", from: a, to: b } : { kind: "between", from: b, to: a };
}

/** The year a month grid shows after `by` months from (year, month). */
export function addMonths(year: number, month: number, by: number): { year: number; month: number } {
  const z = year * 12 + (month - 1) + by;
  return { year: Math.floor(z / 12), month: (z % 12) + 1 };
}
