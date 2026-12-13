import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, drainOutbox, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { BUILTIN_DEFAULT_SET, ensureTreeTemplates } from "../src/modules/deal";
import { workerEmit } from "../src/modules/datahub/template-sync";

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

describe("time field by role (metrics of the Deal tables)", () => {
  it("shows the name of the column that holds the role, never the code", async () => {
    await unlimit(t, org.mgrA.id);
    const mgr = as(t, org.mgrA.id);
    await ensureTreeTemplates(t.c.db.db, workerEmit(t.c.db.db), org.mgrA.id);
    await drainOutbox(t);
    const list = await mgr("datahub.template.list");
    const dealsTable = list.find((x: { name: string }) => x.name === BUILTIN_DEFAULT_SET.find((d) => d.name === "Deals")!.name).master_table_id as string;
    const dhId = (await mgr("datahub.table.get", { table_id: dealsTable })).datahub_id as string;
    const metric = async (name: string, field: string) => (await mgr("metrics.metric.create", { datahub_id: dhId, metric: { name, source: dealsTable, measure: { agg: "count" }, time: { field } } })).id as string;
    const dash = (await mgr("metrics.dashboard.create", { datahub_id: dhId, name: "Deals vai trò" })).id as string;
    const byRole = await metric("Theo vai trò", "role:ngay_bat_dau");
    const byName = await metric("Theo tên cột", "Ngày dự kiến chốt");
    const c1 = (await mgr("metrics.chart.create", { dashboard_id: dash, chart: { type: "kpi", title: "A", series: [{ metric_id: byRole }] } })).id as string;
    const c2 = (await mgr("metrics.chart.create", { dashboard_id: dash, chart: { type: "kpi", title: "B", series: [{ metric_id: byName }] } })).id as string;
    const d = await mgr("metrics.dashboard.view", { dashboard_id: dash });
    const by = Object.fromEntries((d.time_columns as { chart_id: string; columns: string[] }[]).map((r) => [r.chart_id, r.columns]));
    expect(by[c1]).toEqual(["Start date"]);
    expect(by[c2]).toEqual(["Ngày dự kiến chốt"]);
    expect(JSON.stringify(d.time_columns)).not.toContain("role:");
  });
});
