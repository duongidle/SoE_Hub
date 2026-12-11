/** Summary (module 10 mục 9.7): which period the controls ask for. The numbers and the text to copy come from the server. */
export type Range = "day" | "week" | "month" | "custom";
export const RANGE_LABEL: Record<Range, string> = { day: "Ngày", week: "Tuần", month: "Tháng", custom: "Tuỳ chọn" };

const D = 86400_000;
const parse = (s: string): Date => new Date(s + "T00:00:00Z");
const fmt = (d: Date): string => d.toISOString().slice(0, 10);

/** The date to ask for after one step back (-1) or forward (+1): a day, a week or a month; any date inside the period names the period. */
export function shiftDate(range: Range, date: string, dir: 1 | -1): string {
  if (range === "day") return fmt(new Date(parse(date).getTime() + dir * D));
  if (range === "week") return fmt(new Date(parse(date).getTime() + dir * 7 * D));
  if (range === "month") {
    const d = parse(date);
    return fmt(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + dir, 1)));
  }
  return date;
}

/** "11/12" or "08/12 – 14/12". */
export function periodText(from: string, to: string): string {
  const dm = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
  const y = to.slice(0, 4);
  return from === to ? `${dm(to)}/${y}` : `${dm(from)}${from.slice(0, 4) === y ? "" : `/${from.slice(0, 4)}`} – ${dm(to)}/${y}`;
}

/** The share of the biggest number, for a bar (0 to 100). */
export const barPct = (n: number, max: number): number => (max <= 0 ? 0 : Math.max(2, Math.min(100, Math.round((n / max) * 100))));

/** Estimate against real time, as a short sentence: "ước 2 giờ 00 phút, làm 2 giờ 30 phút (+25%)". Null when nothing to compare. */
export function estimateRatio(estimateMin: number, actualMin: number): number | null {
  return estimateMin > 0 ? Math.round(((actualMin - estimateMin) / estimateMin) * 100) : null;
}
