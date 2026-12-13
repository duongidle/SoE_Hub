import type { DashboardFull } from "./types";

/** What the common time range of a dashboard filters (V1.2-U11): the line under the time picker and a tooltip per chart. Read from `time_columns` of the dashboard. */
export function timeNotes(d: Pick<DashboardFull, "time_columns">): { note: string | null; hint: (chartId: string) => string | undefined } {
  const rows = d.time_columns;
  if (!rows) return { note: null, hint: () => undefined };
  const cols: string[] = [];
  let none = 0;
  for (const r of rows) {
    if (r.ignored) continue;
    if (r.columns.length === 0) none += 1;
    for (const c of r.columns) if (!cols.includes(c)) cols.push(c);
  }
  const lines = [
    ...(cols.length ? [`Lọc theo ngày: ${cols.join(", ")}`] : []),
    ...(none > 0 ? [`${none} biểu đồ không lọc theo thời gian`] : []),
  ];
  const byId = new Map(rows.map((r) => [r.chart_id, r]));
  return {
    note: lines.length ? lines.join("\n") : null,
    hint: (id) => {
      const r = byId.get(id);
      if (!r) return undefined;
      if (r.ignored) return "Bỏ qua bộ lọc chung";
      return r.columns.length ? `Lọc thời gian theo ngày: ${r.columns.join(", ")}` : "Không lọc theo thời gian";
    },
  };
}
