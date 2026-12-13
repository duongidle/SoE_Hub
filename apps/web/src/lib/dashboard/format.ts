import { formatCurrency, formatNumber } from "@soe/shared";
import type { FormatName } from "./types";

/** "1,2 tỷ", "350 tr", "12,5 nghìn". Below a thousand the whole number. Used for axes and cards that ask for it; the tooltip always shows the exact number. */
export function formatCompact(v: number | null | undefined, o: { money?: boolean } = {}): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  const digits = (x: number, d: number) => {
    const r = Math.round(x * 10 ** d) / 10 ** d;
    return formatNumber(r, { decimals: Number.isInteger(r) ? 0 : d });
  };
  // `money`: the KPI cards of the dashboards ("15,14 tỷ ₫", "530,9 tr ₫"); below one million the whole amount, as everywhere else.
  const unit = o.money ? " ₫" : "";
  if (a >= 1e9) return `${sign}${digits(a / 1e9, o.money ? 2 : 1)} tỷ${unit}`;
  if (a >= 1e6) return `${sign}${digits(a / 1e6, 1)} tr${unit}`;
  return o.money ? formatCurrency(v) : formatNumber(rounded(v, 2));
}

/** Display rounding of the dashboards (the engine keeps the exact value): `rounded(4.0555555556, 2)` is 4.06. */
const rounded = (n: number, decimals: number): number => (Number.isInteger(n) ? n : Number(n.toFixed(decimals)));

/** One value as the screens show it. `format` is the chart's choice, else the metric's own, else a plain number. */
export function formatValue(v: number | string | null | undefined, format: FormatName | null | undefined): string {
  if (v === null || v === undefined || v === "") return "—";
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return String(v);
  switch (format) {
    case "money":
      return formatCurrency(n);
    case "percent":
      return `${formatNumber(rounded(Number((n * 100).toPrecision(12)), 1))}%`;
    case "days":
      return `${formatNumber(rounded(n, 2))} ngày`;
    case "compact":
      return formatCompact(n);
    default:
      return formatNumber(rounded(n, 2));
  }
}
