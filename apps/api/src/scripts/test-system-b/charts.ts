import { log, type Call } from "./common";

/** Mô tả gọn một biểu đồ; đổi thành JSON của metrics.chart.create (mọi số vẫn do engine chỉ số tính). */
export interface MetricSpec { source: string; agg: string; field?: string; label?: string; time?: { field?: string; bucket?: string; range?: unknown } }
export interface ChartSpec {
  type: string; title: string; x: number; y: number; w: number; h: number;
  metric?: MetricSpec; multi?: MetricSpec[];
  filter?: Record<string, unknown>; group?: { field: string; bucket?: string }[];
  fmt?: "number" | "money" | "percent" | "days" | "compact"; spark?: string; stack?: "none" | "stack" | "percent"; limit?: number; order?: "group" | "value_desc" | "value_asc";
  bins?: number; heat?: boolean; gauge?: [number, number]; target?: Record<string, unknown>; text?: string; labels?: boolean;
}

const seriesOf = (m: MetricSpec, c: ChartSpec): Record<string, unknown> => ({
  metric: { name: (m.label ?? c.title).slice(0, 100), source: m.source, measure: { agg: m.agg, ...(m.field ? { field: m.field } : {}) }, ...(m.time ? { time: m.time } : {}) },
  ...(m.label ? { label: m.label } : {}),
  ...(c.filter && m === (c.metric ?? c.multi?.[0]) ? { filter: c.filter } : {}),
  ...(c.group ? { group_by: c.group } : {}),
  ...(c.order ? { order: c.order } : {}), ...(c.limit ? { limit: c.limit } : {}),
  ...(c.target ? { target: c.target } : {}),
});

export function chartJson(c: ChartSpec): Record<string, unknown> {
  const series = c.type === "note" ? [] : (c.multi ?? [c.metric!]).map((m) => seriesOf(m, c));
  const options: Record<string, unknown> = {};
  if (c.fmt) options.format = c.fmt; if (c.spark) options.sparkline = c.spark; if (c.stack) options.stack = c.stack; if (c.bins) options.bins = c.bins; if (c.heat) options.heat = c.heat;
  if (c.gauge) { options.gauge_min = c.gauge[0]; options.gauge_max = c.gauge[1]; } if (c.labels !== undefined) options.labels = c.labels;
  return { type: c.type, title: c.title, series, ...(c.text ? { text: c.text } : {}), ...(Object.keys(options).length ? { options } : {}), layout: { x: c.x, y: c.y, w: c.w, h: c.h } };
}

/** Tạo dashboard và các biểu đồ của nó bằng lệnh của hệ thống; trả về id dashboard. */
export async function dashboard(call: Call, datahubId: string, name: string, charts: ChartSpec[]): Promise<string> {
  const d = await call("metrics.dashboard.create", { datahub_id: datahubId, name });
  for (const c of charts) {
    try { await call("metrics.chart.create", { dashboard_id: d.id, chart: chartJson(c) }); }
    catch (err) { throw new Error("Biểu đồ \"" + c.title + "\" của dashboard " + name + ": " + (err instanceof Error ? err.message : String(err)) + " " + JSON.stringify((err as { details?: unknown }).details ?? "").slice(0, 400)); }
  }
  // mọi biểu đồ phải có số liệu: báo cái nào trống
  const full = await call("metrics.dashboard.get", { dashboard_id: d.id });
  for (const c of full.charts as { id: string; chart?: { title?: string } }[]) {
    const data = await call("metrics.chart.data", { chart_id: c.id });
    const empty = (data.series as { rows: unknown[] }[]).every((s) => s.rows.length === 0) && !data.view;
    if (empty && data.type !== "note") log("CẢNH BÁO: biểu đồ trống: " + name + " / " + (c.chart?.title ?? c.id));
  }
  return d.id as string;
}
