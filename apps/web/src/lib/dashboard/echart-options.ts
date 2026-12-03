import { token, FONT_STACK } from "@/lib/theme";
import { onThemeApplied } from "@/lib/appearance";
import { formatPercent } from "@soe/shared";
import { toShares, type Cartesian, type Slices } from "./chart-data";
import { formatCompact, formatValue } from "./format";
import type { ChartDef, FormatName, PickInfo } from "./types";

/** ECharts options for the cartesian and pie charts. Pure apart from reading the design tokens; the numbers are the server's. */

/** Categorical palette: distinguishable by lightness as well as hue (not a red/green pair), readable on the card background. */
export const PALETTE = ["#4f46e5", "#10b981", "#f59e0b", "#0ea5e9", "#8b5cf6", "#f43f5e", "#14b8a6", "#94a3b8"];

/** ECharts cannot read CSS variables: a token as "#rrggbb". */
function tokenHex(name: string): string {
  const m = /(\d+)\D+(\d+)\D+(\d+)/.exec(token(name));
  return m ? `#${[m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, "0")).join("")}` : "#4f46e5";
}
/** The first color follows the person's accent (12H-47); it is read again whenever the theme changes. */
function syncPalette() {
  if (typeof document !== "undefined") PALETTE[0] = tokenHex("--primary");
}
syncPalette();
onThemeApplied(syncPalette);

/**
 * Fill of a bar: the first series is a gradient of the accent (top `--calc` to foot `--bar-foot`; the latest period of a time series is the deeper
 * `--primary` to `--calc`), the others a gradient of their own palette colour. Horizontal bars run from the foot at the left to the tip at the right.
 */
export function barFill(i: number, color: string, horizontal: boolean, strong = false) {
  const top = strong ? tokenHex("--primary") : i === 0 ? tokenHex("--calc") : color;
  const foot = strong ? tokenHex("--calc") : i === 0 ? tokenHex("--bar-foot") : `${color}80`;
  return horizontal
    ? { type: "linear", x: 0, y: 0, x2: 1, y2: 0, colorStops: [{ offset: 0, color: foot }, { offset: 1, color: top }] }
    : { type: "linear", x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: top }, { offset: 1, color: foot }] };
}

const MONTH_LABEL = /^(\d{4})-(\d{2})$/;
/** A month group ("2024-08") on an axis: "T8", and "T1/25" for the first tick and every January. Display only; the group label stays the server's. */
export function monthTick(label: string, index: number): string {
  const m = MONTH_LABEL.exec(label);
  if (!m) return label;
  const n = Number(m[2]);
  return index === 0 || n === 1 ? `T${n}/${m[1]!.slice(2)}` : `T${n}`;
}
/** The same month in a tooltip: "Tháng 8/2024". */
export function monthFull(label: string): string {
  const m = MONTH_LABEL.exec(label);
  return m ? `Tháng ${Number(m[2])}/${m[1]}` : label;
}

export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const axisFormat = (fmt: FormatName | null): FormatName => (fmt === "percent" || fmt === "days" ? fmt : "compact");

/**
 * A column of a value so small that it is under one pixel high cannot be clicked, so cross filtering would skip it. Giving the series a
 * minimum bar size keeps every column a target. A zero stays flat (no bar is drawn for a real zero), so a series with a zero keeps its
 * natural size. Only the picture changes: the value and the tooltip are the server's.
 */
function hitArea(values: (number | null)[]): Record<string, unknown> {
  return values.some((v) => v === 0) ? {} : { barMinHeight: 4, barMinWidth: 4 };
}

/** Tooltip of every chart: a white card with a thin border, 10px corners and a soft shadow (12H-20, after the dashboard mockup). */
export const tooltipBox = () => ({
  backgroundColor: token("--card"),
  borderColor: token("--border-soft"),
  borderWidth: 1,
  padding: [8, 12],
  textStyle: { color: token("--foreground"), fontSize: 12, fontFamily: FONT_STACK },
  extraCssText: "border-radius:10px;box-shadow:var(--shadow-md);",
});

/** Read at each use (a getter), so a theme change shows in the next draw. */
export const GRID_LINE = { get color() { return token("--border-soft"); }, type: "dashed" as const };
export const axisText = () => token("--axis-text");

/** Entrance of every chart: 550ms cubicOut, nothing else moves. Off when the person asks for less motion. */
export const ANIM = (() => {
  const calm = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return calm ? { animation: false } : { animation: true, animationDuration: 550, animationEasing: "cubicOut", animationDurationUpdate: 250, animationEasingUpdate: "cubicOut" };
})();

function base() {
  const text = token("--foreground");
  const muted = token("--muted-foreground");
  const line = token("--border");
  return { text, muted, line, textStyle: { fontFamily: FONT_STACK, color: text } };
}

export interface CartesianArgs {
  chart: ChartDef;
  data: Cartesian;
  format: FormatName | null;
  /** Per series (same order as `data.series`): draw the earlier period / the target too. */
  compare: boolean[];
  /** Per series and category: where a click lands (for cross filtering). */
  picks?: (PickInfo | undefined)[][];
  /** Cohort charts of deals: the last day of the last mature month (from `deal.cycle`); the categories after it are drawn pale and called "tạm tính". */
  matureThrough?: string | null;
}

/** Which categories start after the cut-off: the date of each group comes from the server (the group value), nothing is computed from the numbers. */
export function immatureCategories(picks: CartesianArgs["picks"], count: number, through: string | null | undefined): boolean[] {
  if (!through) return [];
  return Array.from({ length: count }, (_, k) => {
    const v = picks?.[0]?.[k]?.groups?.[0]?.value;
    return typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) && v.slice(0, 10) > through;
  });
}

export function cartesianOption({ chart, data, format, compare, picks, matureThrough }: CartesianArgs): Record<string, unknown> {
  const t = base();
  const o = chart.options ?? {};
  const horizontal = chart.type === "bar";
  const percent = o.stack === "percent";
  const stackName = o.stack === "stack" || percent ? "total" : undefined;
  const shares = percent ? toShares(data) : null;
  const rightAxis = chart.type === "combo" && data.series.some((s) => s.axis === "right");
  const showLegend = o.legend ?? (data.series.length > 1 || compare.some(Boolean));

  // Few categories on a single series: the value is written on the mark (end of the bar, above the point).
  // (Columns and lines carry no numbers by default: the value shows on hover; a line ends with its last value instead.)
  const labelled = o.labels ?? (horizontal && data.series.length === 1 && !compare.some(Boolean) && data.categories.length <= 12 && !stackName);
  const hollow = !showLegend;
  const pale = immatureCategories(picks, data.categories.length, matureThrough);
  // One series of columns over time: the latest period strong, the earlier ones pale, the hovered one strong (mockup T1-T12).
  const overTime = (k: number) => typeof picks?.[0]?.[k]?.groups?.[0]?.value === "string" && /^\d{4}-\d{2}/.test(picks![0]![k]!.groups![0]!.value as string);
  const latestStrong = !horizontal && !stackName && data.series.length === 1 && !compare.some(Boolean) && data.categories.length > 1 && data.categories.every((_, k) => overTime(k));
  const firstPale = pale.indexOf(true);
  const series: Record<string, unknown>[] = [];
  const colors: string[] = [];
  let endLabels = false;
  data.series.forEach((s, i) => {
    const color = PALETTE[i % PALETTE.length]!;
    const lastK = data.categories.length - 1;
    const isLine = chart.type === "line" || chart.type === "area" || (chart.type === "combo" && s.kind === "line");
    const real = (k: number) => s.data[k];
    const values = shares ? shares[i]! : s.data;
    colors.push(color);
    const lastIdx = values.reduce<number>((m, v, k) => (v === null ? m : k), -1);
    const withEnd = isLine && chart.type !== "combo" && lastIdx >= 0 && data.categories.length > 1;
    if (withEnd) endLabels = true;
    series.push({
      name: s.name,
      type: isLine ? "line" : "bar",
      ...(chart.type === "combo" ? { yAxisIndex: s.axis === "right" ? 1 : 0 } : {}),
      ...(stackName ? { stack: stackName } : {}),
      ...(isLine
        ? {
            smooth: o.smooth === false || data.categories.length > 24 ? false : 0.3,
            smoothMonotone: "x",
            symbol: "circle",
            symbolSize: 8,
            showSymbol: false,
            ...(chart.type === "area" || chart.type === "line" || hollow ? { areaStyle: { color: { type: "linear", x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: `${color}38` }, { offset: 1, color: `${color}00` }] } } } : {}),
            ...(withEnd ? { markPoint: { silent: true, symbol: "circle", symbolSize: 7, label: { show: false }, itemStyle: { color, borderColor: token("--card"), borderWidth: 2 }, data: [{ coord: [data.categories[lastIdx], values[lastIdx]] }] }, endLabel: { show: true, color, fontWeight: 600, fontSize: 11, formatter: () => formatValue(real(lastIdx) ?? null, format === "percent" ? "percent" : "compact") } } : {}),
          }
        : { barMaxWidth: horizontal ? 22 : 28, ...hitArea(values) }),
      data: values.map((v, k) => (v === null ? null : { value: v, real: real(k), pick: picks?.[i]?.[k], ...(latestStrong && !pale[k] && k === lastK ? { itemStyle: { color: barFill(i, color, false, true), borderRadius: [6, 6, 0, 0] } } : {}), ...(pale[k] ? { itemStyle: { color: isLine ? color : barFill(i, color, horizontal), opacity: 0.35, ...(isLine ? {} : { borderRadius: horizontal ? [0, 6, 6, 0] : [6, 6, 0, 0] }) } } : {}) })),
      ...(i === 0 && firstPale >= 0 && !horizontal
        ? { markArea: { silent: true, itemStyle: { color: t.muted, opacity: 0.12 }, label: { show: true, position: "insideTop", color: t.muted, fontSize: 11 }, data: [[{ name: "Tạm tính, chưa chín", xAxis: data.categories[firstPale] }, { xAxis: data.categories[data.categories.length - 1] }]] } }
        : {}),
      itemStyle: isLine ? { color: hollow ? token("--card") : color, borderColor: color, borderWidth: hollow ? 2.5 : 0 } : { color: barFill(i, color, horizontal), borderRadius: horizontal ? [0, 6, 6, 0] : [6, 6, 0, 0] },
      lineStyle: { color, width: data.categories.length > 24 ? 1.75 : 2.5 },
      label: { show: !!labelled, position: horizontal ? "right" : stackName ? "inside" : "top", color: stackName ? t.text : t.muted, fontWeight: 600, fontSize: 11, formatter: (p: { data?: { real?: number | null } }) => formatValue(p.data?.real ?? null, format === "percent" ? "percent" : "compact") },
      emphasis: { focus: "series" },
    });
    if (compare[i]) {
      series.push({
        name: `${s.name} (kỳ trước)`,
        type: isLine ? "line" : "bar",
        ...(chart.type === "combo" ? { yAxisIndex: s.axis === "right" ? 1 : 0 } : {}),
        data: s.rows.map((r) => (r && typeof r.previous === "number" ? { value: r.previous, real: r.previous } : null)),
        itemStyle: { color, opacity: 0.45 },
        lineStyle: { color, width: 2, type: "dashed", opacity: 0.7 },
        ...(isLine ? { symbolSize: 4 } : { barMaxWidth: 40 }),
      });
    }
    if (s.rows.some((r) => r && typeof r.target === "number")) {
      series.push({
        name: `${s.name} (mục tiêu)`,
        type: "line",
        ...(chart.type === "combo" ? { yAxisIndex: s.axis === "right" ? 1 : 0 } : {}),
        data: s.rows.map((r) => (r && typeof r.target === "number" ? { value: r.target, real: r.target } : null)),
        itemStyle: { color: t.text },
        lineStyle: { color: t.text, width: 1.5, type: "dotted" },
        symbol: "none",
      });
    }
  });

  const valueAxis = (right: boolean) => ({
    type: o.log && !percent ? "log" : "value",
    ...(percent ? { max: 100 } : {}),
    position: right ? "right" : "left",
    ...(format === "percent" || percent ? {} : { splitNumber: 4 }),
    splitLine: { show: !right, lineStyle: GRID_LINE },
    axisLabel: { color: axisText(), fontSize: 11, formatter: (v: number) => (percent ? `${formatValue(v, "number")}%` : formatValue(v, axisFormat(format))) },
    axisLine: { show: false },
    ...(right ? { alignTicks: true } : {}),
  });
  const categoryAxis = {
    type: "category",
    data: data.categories,
    axisLabel: { color: horizontal ? t.text : axisText(), fontSize: 11, hideOverlap: true, margin: 10, ...(horizontal ? {} : { interval: "auto", formatter: (v: string, idx: number) => monthTick(String(v), idx) }) },
    axisLine: { show: false },
    axisTick: { show: false },
    ...(horizontal ? { inverse: true } : {}),
  };

  return {
    textStyle: t.textStyle,
    color: colors.length ? [...new Set([...colors, ...PALETTE])] : PALETTE,
    ...ANIM,
    grid: { left: 8, right: rightAxis ? 8 : horizontal && labelled ? 56 : endLabels ? 52 : 24, top: showLegend ? 36 : labelled && !horizontal ? 28 : 8, bottom: 4, containLabel: true },
    legend: { show: showLegend, top: 0, type: "scroll", textStyle: { color: t.muted, fontSize: 12 }, icon: "circle", itemWidth: 8, itemHeight: 8, itemGap: 16 },
    tooltip: {
      ...tooltipBox(),
      trigger: "axis",
      confine: true,
      axisPointer: { type: horizontal ? "shadow" : "line", ...(horizontal ? { shadowStyle: { color: `${tokenHex("--primary")}0d` } } : { lineStyle: { color: token("--axis-line"), type: "dashed" } }) },
      formatter: (params: unknown) => {
        const list = (Array.isArray(params) ? params : [params]) as { axisValueLabel?: string; dataIndex?: number; marker?: string; seriesName?: string; data?: { real?: number | null } | null }[];
        const tentative = pale[list[0]?.dataIndex ?? -1] ? " (tạm tính, chưa chín)" : "";
        const head = `<div style="font-weight:600;margin-bottom:4px">${escapeHtml((horizontal ? String(list[0]?.axisValueLabel ?? "") : monthFull(String(list[0]?.axisValueLabel ?? ""))) + tentative)}</div>`;
        return head + list.map((p) => `<div>${p.marker ?? ""} ${escapeHtml(String(p.seriesName ?? ""))}: <b>${escapeHtml(formatValue(p.data?.real ?? null, format === "compact" ? "number" : format))}</b></div>`).join("");
      },
    },
    ...(horizontal ? { xAxis: valueAxis(false), yAxis: categoryAxis } : { xAxis: categoryAxis, yAxis: rightAxis ? [valueAxis(false), valueAxis(true)] : valueAxis(false) }),
    series,
  };
}

export interface PieArgs {
  chart: ChartDef;
  slices: Slices;
  format: FormatName | null;
  picks?: (PickInfo | undefined)[];
}

export function pieOption({ chart, slices, format, picks }: PieArgs): Record<string, unknown> {
  const t = base();
  const donut = chart.type === "donut";
  const o = chart.options ?? {};
  const legend = o.legend ?? true;
  const total = slices.slices.reduce((s, x) => s + (typeof x.value === "number" && x.value > 0 ? x.value : 0), 0);
  const share = (name: string) => {
    const v = slices.slices.find((s) => s.name === name)?.value;
    return total > 0 && typeof v === "number" ? formatPercent(Math.max(0, v) / total, { decimals: 0 }) : "";
  };
  const pie = {
    type: "pie",
    radius: donut ? ["60%", "80%"] : ["0%", "80%"],
    center: ["50%", "50%"],
    data: slices.slices.map((s, i) => ({ name: s.name, value: s.value, pick: picks?.[i] })),
    itemStyle: { borderColor: token("--card"), borderWidth: 2, borderRadius: donut ? 4 : 0 },
    emphasis: { scaleSize: 4 },
    label: { show: !!o.labels, color: t.text, formatter: (p: { name?: string; value?: number }) => `${p.name ?? ""}: ${formatValue(p.value ?? null, format === "percent" ? "percent" : "compact")}` },
    labelLine: { show: !!o.labels },
  };
  // The total in the middle of a donut (the sum of the server's slice values; nothing else is computed).
  const centre = (left: string) => (donut && legend && total > 0 ? { text: "Tổng", subtext: formatValue(total, format === "days" ? "days" : "compact"), left, top: "center", textAlign: "center", itemGap: 8, textStyle: { fontSize: 11, fontWeight: 500, color: axisText(), fontFamily: FONT_STACK }, subtextStyle: { fontSize: 18, fontWeight: 600, color: t.text, fontFamily: FONT_STACK } } : { show: false });
  const rightLegend = {
    show: legend,
    type: "scroll",
    orient: "vertical",
    right: 8,
    top: "middle",
    icon: "circle",
    itemWidth: 8,
    itemHeight: 8,
    itemGap: 10,
    pageIconSize: 10,
    textStyle: { color: t.text, fontSize: 12, rich: { n: { width: 118, color: t.text, fontSize: 12 }, p: { width: 34, align: "right", color: t.text, fontSize: 12, fontWeight: 600 } } },
    formatter: (name: string) => `{n|${name.length > 17 ? `${name.slice(0, 16)}…` : name}}{p|${share(name)}}`,
    tooltip: { show: false },
  };
  return {
    baseOption: {
      textStyle: t.textStyle,
      color: PALETTE,
      ...ANIM,
      title: centre("32%"),
      legend: { ...rightLegend },
      tooltip: {
        ...tooltipBox(),
        trigger: "item",
        confine: true,
        formatter: (p: { marker?: string; name?: string; value?: number; percent?: number }) =>
          `${p.marker ?? ""} ${escapeHtml(String(p.name ?? ""))}: <b>${escapeHtml(formatValue(p.value ?? null, format === "compact" ? "number" : format))}</b> (${escapeHtml(formatPercent((p.percent ?? 0) / 100, { decimals: 1 }))})`,
      },
      series: [{ ...pie, center: [legend ? "32%" : "50%", "50%"] }],
    },
    // A narrow card has no room for a list at the right: the legend goes under the ring.
    media: [
      {
        query: { maxWidth: 360 },
        option: {
          title: centre("50%"),
          legend: { type: "plain", orient: "horizontal", right: "center", top: "auto", bottom: 0, icon: "circle", itemWidth: 8, itemHeight: 8, itemGap: 14, textStyle: { color: t.text, fontSize: 12, rich: { n: { color: t.text, fontSize: 12 }, p: { color: t.text, fontSize: 12, fontWeight: 600 } } }, formatter: (name: string) => `{n|${name}}  {p|${share(name)}}` },
          series: [{ center: ["50%", legend ? "42%" : "50%"], radius: donut ? ["56%", "74%"] : ["0%", "74%"] }],
        },
      },
    ],
  };
}

/** Small trend line of a KPI card: no axes, no legend. */
export function sparklineOption(values: (number | null)[], labels: string[], format: FormatName | null): Record<string, unknown> {
  const color = PALETTE[0]!;
  return {
    ...ANIM,
    grid: { left: 2, right: 2, top: 4, bottom: 2 },
    xAxis: { type: "category", show: false, data: labels, boundaryGap: false },
    yAxis: { type: "value", show: false, scale: true },
    tooltip: { ...tooltipBox(), trigger: "axis", confine: true, formatter: (p: unknown) => {
      const x = (Array.isArray(p) ? p[0] : p) as { axisValueLabel?: string; value?: number | null };
      return `${escapeHtml(String(x.axisValueLabel ?? ""))}: <b>${escapeHtml(formatValue(x.value ?? null, format === "compact" ? "number" : format))}</b>`;
    } },
    series: [{ type: "line", data: values, showSymbol: false, smooth: 0.3, lineStyle: { color, width: 2 }, areaStyle: { color: { type: "linear", x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: `${color}33` }, { offset: 1, color: `${color}00` }] } } }],
  };
}

export { formatCompact };
