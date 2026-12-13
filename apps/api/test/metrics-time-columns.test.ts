import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** V1.2-U11: `time_columns` of a dashboard: which date column the common time range filters each chart by. */
let t: TestApp;
let org: Org;
let owner: ReturnType<typeof as>;
let dashId: string;
const ids: Record<string, string> = {};

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  await unlimit(t, org.userA1.id);
  owner = as(t, org.userA1.id);
  const x = await makeTable(owner, { name: "Hạn ngày", columns: [{ name: "Số tiền", type: "number" }, { name: "Ngày ký", type: "date" }, { name: "Ngày thu", type: "date" }] });
  const metric = async (name: string, def: Record<string, unknown>) => (await owner("metrics.metric.create", { datahub_id: x.dhId, metric: { name, ...def } })).id as string;
  const ky = await metric("Tiền ký", { source: x.tableId, measure: { agg: "sum", field: "Số tiền" }, time: { field: "Ngày ký" } });
  const thu = await metric("Tiền thu", { source: x.tableId, measure: { agg: "sum", field: "Số tiền" }, time: { field: "Ngày thu" } });
  const nodate = await metric("Tiền tất cả", { source: x.tableId, measure: { agg: "sum", field: "Số tiền" } });
  await metric("Tỉ lệ", { formula: "=[Tiền thu] / [Tiền ký]" });
  dashId = (await owner("metrics.dashboard.create", { datahub_id: x.dhId, name: "Hạn" })).id;
  const chart = async (key: string, c: Record<string, unknown>) => { ids[key] = (await owner("metrics.chart.create", { dashboard_id: dashId, chart: c })).id; };
  await chart("saved", { type: "kpi", title: "Ký", series: [{ metric_id: ky }] });
  await chart("override", { type: "kpi", title: "Ký theo ngày thu", series: [{ metric_id: ky, time: { field: "Ngày thu" } }] });
  await chart("none", { type: "kpi", title: "Tất cả", series: [{ metric_id: nodate }] });
  await chart("ignored", { type: "kpi", title: "Bỏ qua", series: [{ metric_id: thu }], options: { ignore_filters: true } });
  await chart("derived", { type: "kpi", title: "Tỉ lệ", series: [{ metric: { name: "Tỉ lệ", formula: "=[Tiền thu] / [Tiền ký]" } }] });
  await chart("note", { type: "note", title: "Ghi chú", text: "x", series: [] });
}, 60_000);
afterAll(async () => {
  await t.close();
});

describe("time_columns of a dashboard", () => {
  it("lists the date column each chart is filtered by, in view and get", async () => {
    for (const cmd of ["metrics.dashboard.view", "metrics.dashboard.get"] as const) {
      const d = await owner(cmd, { dashboard_id: dashId });
      const by = Object.fromEntries((d.time_columns as { chart_id: string; columns: string[]; ignored: boolean }[]).map((r) => [r.chart_id, r]));
      expect(by[ids.saved!]).toEqual({ chart_id: ids.saved, columns: ["Ngày ký"], ignored: false });
      expect(by[ids.override!]!.columns).toEqual(["Ngày thu"]);
      expect(by[ids.none!]).toEqual({ chart_id: ids.none, columns: [], ignored: false });
      expect(by[ids.ignored!]).toEqual({ chart_id: ids.ignored, columns: [], ignored: true });
      expect([...by[ids.derived!]!.columns].sort()).toEqual(["Ngày ký", "Ngày thu"]);
      expect(by[ids.note!]).toBeUndefined();
    }
  });
});
