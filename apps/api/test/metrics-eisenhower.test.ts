/* eslint-disable @typescript-eslint/no-explicit-any */
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, fails, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/**
 * Ma trận Eisenhower (design module3 7.1). The four numbers add up to the rows read (a blank cell is "not met", never a lost row); the numbers are the
 * owner's; the first rows of each cell are the READER's: their rows, only columns they can read, nothing for a Guest or for someone with no right on
 * the table. Invented data.
 */
let t: TestApp;
let org: Org;
let owner: ReturnType<typeof as>;
let dhId: string;
let tableId: string;
let dashId: string;
let chartId: string;

const roleOf = (key: keyof Org) => as(t, (org[key] as { id: string }).id);
const vnToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const day = (n: number) => new Date(Date.parse(vnToday() + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const cellOf = (v: any, k: string) => v.cells.find((c: any) => c.key === k);
const names = (v: any, k: string) => (cellOf(v, k).items ?? []).map((i: any) => i.name);
const sumCells = (v: any) => v.cells.reduce((s: number, c: any) => s + c.count, 0);

const eis = (extra: Record<string, unknown> = {}) => ({
  important: { field: "Giá trị", op: "gte", value: 200 },
  urgent: { kind: "date", field: "Hạn", days: 2 },
  name_field: "Tên",
  total_field: "Giá trị",
  ...extra,
});
const chartOf = (tbl: string, e: Record<string, unknown> = eis()) => ({ type: "eisenhower", title: "Ưu tiên", series: [{ metric: { name: "Số dòng", source: tbl, measure: { agg: "count" } } }], eisenhower: e });

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  await unlimit(t, org.userA1.id);
  owner = as(t, org.userA1.id);
  const x = await makeTable(owner, {
    name: "Việc cần xếp",
    columns: [{ name: "Tên", type: "text" }, { name: "Hạng", type: "single_select", config: { options: [{ name: "VIP" }, { name: "Thường" }] } }, { name: "Giá trị", type: "number" }, { name: "Hạn", type: "date" }, { name: "Mật", type: "text" }],
  });
  dhId = x.dhId;
  tableId = x.tableId;
  const rows: [string, string, number | null, string | null][] = [
    ["A", "VIP", 300, day(1)],
    ["B", "VIP", 250, day(10)],
    ["C", "Thường", 50, day(-3)], // overdue: urgent
    ["D", "Thường", 10, day(20)],
    ["E", "VIP", 400, null], // no date: not urgent
    ["F", "Thường", null, day(0)], // no value: not important
    ["G", "Thường", 200, day(2)], // the last day: urgent
    ["H", "Thường", 50, day(3)], // one day later: not urgent
  ];
  await owner("datahub.row.batch", { table_id: tableId, ops: rows.map(([Tên, Hạng, v, h]) => ({ op: "create", data: { Tên, Hạng, ...(v !== null ? { "Giá trị": v } : {}), ...(h ? { Hạn: h } : {}), Mật: `bí mật ${Tên}` } })) });
  dashId = (await owner("metrics.dashboard.create", { datahub_id: dhId, name: "Ma trận" })).id;
  chartId = (await owner("metrics.chart.create", { dashboard_id: dashId, chart: chartOf(tableId) })).id;
}, 60_000);
afterAll(async () => {
  await t.close();
});

describe("the numbers", () => {
  it("every row falls in exactly one cell; a blank condition is 'not met'; the day N is urgent, N+1 is not, overdue is urgent", async () => {
    const v = (await owner("metrics.chart.data", { chart_id: chartId })).view;
    expect(v.kind).toBe("eisenhower");
    expect(cellOf(v, "q1").count).toBe(2); // A (tomorrow), G (day 2)
    expect(cellOf(v, "q2").count).toBe(2); // B (far), E (no date)
    expect(cellOf(v, "q3").count).toBe(2); // C (overdue), F (no value, today)
    expect(cellOf(v, "q4").count).toBe(2); // D, H (day 3)
    expect(sumCells(v)).toBe(8);
    expect(v.rows).toBe(8);
    expect(v.missing).toBe(2); // E has no date, F has no value
    expect(v.dated).toBe(true);
    expect(v.has_total).toBe(true);
    expect(cellOf(v, "q1").total).toBe(500);
    expect(cellOf(v, "q2").total).toBe(650);
    expect(cellOf(v, "q3").total).toBe(50);
    expect(cellOf(v, "q4").total).toBe(60);
  });

  it("the first rows of a cell: the earliest day first, no date last; names and days come from the rows", async () => {
    const v = (await owner("metrics.chart.data", { chart_id: chartId })).view;
    expect(names(v, "q1")).toEqual(["A", "G"]);
    expect(names(v, "q2")).toEqual(["B", "E"]);
    expect(names(v, "q3")).toEqual(["C", "F"]);
    expect(cellOf(v, "q1").items[0].date).toBe(day(1));
    expect(cellOf(v, "q2").items[1].date).toBeNull();
  });

  it("the dashboard filter applies and the four cells still add up to the rows left", async () => {
    const v = (await owner("metrics.chart.data", { chart_id: chartId, filters: { conditions: [{ field: "Hạng", op: "eq", value: "VIP" }] } })).view;
    expect(sumCells(v)).toBe(3); // A, B, E
    expect(names(v, "q1")).toEqual(["A"]);
    expect(cellOf(v, "q4").count).toBe(0);
  });

  it("'Gấp theo điều kiện' and a condition that asks for blank on purpose (not counted as missing)", async () => {
    const draft = chartOf(tableId, eis({ important: { field: "Hạng", op: "eq", value: "VIP" }, urgent: { kind: "filter", filter: { field: "Hạn", op: "is_empty" } }, total_field: undefined }));
    const v = (await owner("metrics.chart.data", { chart: draft, datahub_id: dhId })).view;
    expect(cellOf(v, "q1").count).toBe(1); // E: VIP, no date
    expect(cellOf(v, "q2").count).toBe(2); // A, B
    expect(cellOf(v, "q3").count).toBe(0); // nobody is both not VIP and without a date
    expect(cellOf(v, "q4").count).toBe(5);
    expect(sumCells(v)).toBe(8);
    expect(v.missing).toBe(0);
    expect(v.dated).toBe(false);
    expect(cellOf(v, "q1").total).toBeNull();
  });

  it("refuses a chart that is not complete or names a column that does not exist", async () => {
    await fails(owner("metrics.chart.create", { dashboard_id: dashId, chart: { ...chartOf(tableId), eisenhower: undefined } }));
    expect((await fails(owner("metrics.chart.create", { dashboard_id: dashId, chart: chartOf(tableId, eis({ urgent: { kind: "date", field: "Không có", days: 2 } })) }))).details.reason).toBe("unknown_column");
    expect((await fails(owner("metrics.chart.create", { dashboard_id: dashId, chart: chartOf(tableId, eis({ urgent: { kind: "date", field: "Tên", days: 2 } })) }))).details.reason).toBe("bad_eisenhower");
    expect((await fails(owner("metrics.chart.create", { dashboard_id: dashId, chart: chartOf(tableId, eis({ total_field: "Tên" })) }))).details.reason).toBe("bad_eisenhower");
  });

  it("the rows behind a number: the cell, in the same order; CSV works", async () => {
    const r = await owner("metrics.chart.rows", { chart_id: chartId, group: JSON.stringify(["q1"]) });
    expect([r.total_visible, r.total_owner]).toEqual([2, 2]);
    expect(r.items.map((x: any) => x.data[r.columns.find((c: any) => c.name === "Tên").key])).toEqual(["A", "G"]);
    const csv = await owner("metrics.chart.csv", { chart_id: chartId, group: JSON.stringify(["q3"]) });
    expect(csv.rows).toBe(2);
    await fails(owner("metrics.chart.rows", { chart_id: chartId, group: JSON.stringify(["q9"]) }));
  });
});

describe("who sees which rows of a cell", () => {
  it("a person it was shared with and who has no right on the table: the numbers, never a row, and the chart JSON holds no condition", async () => {
    await owner("metrics.dashboard.share.set", { dashboard_id: dashId, grantee_id: org.userA2.id });
    const c = roleOf("userA2");
    const d = await c("metrics.chart.data", { chart_id: chartId });
    expect(d.view.cells.map((x: any) => x.count)).toEqual([2, 2, 2, 2]);
    expect(d.view.cells.map((x: any) => x.items)).toEqual([null, null, null, null]);
    expect(d.view.list_reason).toBe("no_access");
    expect(d.can_view_rows).toBe(false);
    const v = await c("metrics.dashboard.view", { dashboard_id: dashId });
    const json = JSON.stringify(v.charts[0].chart);
    expect(json).not.toContain("Giá trị");
    expect(json).not.toContain("Hạn");
    expect(json).not.toContain("eisenhower\":{");
    expect((await fails(c("metrics.chart.rows", { chart_id: chartId, group: JSON.stringify(["q1"]) }))).details.reason).toBe("no_source_access");
  });

  it("with the right on the table they get the rows; after the owner's answer was cached for the owner, nobody else gets the owner's list", async () => {
    await owner("metrics.chart.data", { chart_id: chartId }); // warm: the owner's answers
    await owner("datahub.share.set", { datahub_id: dhId, grantee_id: org.userA2.id, permission: "view" });
    const v = (await roleOf("userA2")("metrics.chart.data", { chart_id: chartId })).view;
    expect(names(v, "q1")).toEqual(["A", "G"]);
    // an unrelated person still gets nothing, whatever was cached
    await expect(roleOf("userB1")("metrics.chart.data", { chart_id: chartId })).rejects.toBeTruthy();
  });

  it("a column the reader cannot read is never shown: not as a name, not as a day", async () => {
    // "Mật" and "Hạn" are made visible to a role nobody in the test holds (the owner of the datahub still reads them).
    await t.c.db.db.execute(sql`/*scope:system*/ UPDATE dh_columns SET layer = 'role', layer_roles = ARRAY['khong_ai_co'] WHERE table_id = ${tableId}::uuid AND name = 'Mật'`);
    const hiddenName = await owner("metrics.chart.create", { dashboard_id: dashId, chart: chartOf(tableId, eis({ name_field: "Mật" })) });
    const own = (await owner("metrics.chart.data", { chart_id: hiddenName.id })).view;
    expect(names(own, "q1")).toEqual(["bí mật A", "bí mật G"]); // the owner reads it
    const c = roleOf("userA2");
    const v = (await c("metrics.chart.data", { chart_id: hiddenName.id })).view;
    expect(v.cells.map((x: any) => x.count)).toEqual([2, 2, 2, 2]); // the numbers stay
    expect(v.cells.map((x: any) => x.items)).toEqual([null, null, null, null]);
    expect(v.list_reason).toBe("no_column");
    expect(JSON.stringify(v)).not.toContain("bí mật");
    // the same for a hidden date
    await t.c.db.db.execute(sql`/*scope:system*/ UPDATE dh_columns SET layer = 'role', layer_roles = ARRAY['khong_ai_co'] WHERE table_id = ${tableId}::uuid AND name = 'Hạn'`);
    const v2 = (await c("metrics.chart.data", { chart_id: chartId })).view;
    expect(v2.cells.map((x: any) => x.items)).toEqual([null, null, null, null]);
    expect(v2.list_reason).toBe("no_column");
    expect((await fails(c("metrics.chart.rows", { chart_id: chartId, group: JSON.stringify(["q1"]) }))).code).toBe("forbidden");
    await t.c.db.db.execute(sql`/*scope:system*/ UPDATE dh_columns SET layer = NULL, layer_roles = NULL WHERE table_id = ${tableId}::uuid`);
  });
});

describe("a Guest", () => {
  it("with a grant sees the numbers of the matrix and no row", async () => {
    const mgr = roleOf("mgrA");
    const guest = roleOf("guestData");
    const grant = await mgr("guest.grant.create", { guest_user_id: org.guestData.id, data_type: "dashboard", channels: ["web"] });
    const cur = await owner("metrics.dashboard.get", { dashboard_id: dashId });
    await owner("metrics.dashboard.update", { dashboard_id: dashId, version: cur.version, guest_visible: true });
    const d = await guest("metrics.chart.data", { chart_id: chartId });
    expect(d.view.cells.map((x: any) => x.count)).toEqual([2, 2, 2, 2]);
    expect(d.view.cells.map((x: any) => x.items)).toEqual([null, null, null, null]);
    expect(d.view.list_reason).toBe("guest");
    await mgr("guest.grant.revoke", { id: grant.id, version: grant.version });
  });
});

describe("a reader who sees only part of the rows (split lock)", () => {
  it("the numbers are the owner's; the list holds only the rows the reader sees; as_viewer counts their rows", async () => {
    const x = await makeTable(owner, { name: "Chia theo người", columns: [{ name: "Tên", type: "text" }, { name: "Phụ trách", type: "user" }, { name: "Giá trị", type: "number" }, { name: "Hạn", type: "date" }] });
    await owner("datahub.share.set", { datahub_id: x.dhId, grantee_id: org.userA2.id, permission: "view" });
    await owner("datahub.table.share_options.set", { table_id: x.tableId, key_split: true, key_columns: ["Phụ trách"] });
    const mine: [string, string][] = [["của A1 một", org.userA1.id], ["của A1 hai", org.userA1.id], ["của A2 một", org.userA2.id]];
    await owner("datahub.row.batch", { table_id: x.tableId, ops: mine.map(([Tên, who]) => ({ op: "create", data: { Tên, "Phụ trách": who, "Giá trị": 500, Hạn: day(1) } })) });
    const d2 = (await owner("metrics.dashboard.create", { datahub_id: x.dhId, name: "Chia" })).id;
    const c2 = (await owner("metrics.chart.create", { dashboard_id: d2, chart: chartOf(x.tableId) })).id;
    await owner("metrics.dashboard.share.set", { dashboard_id: d2, grantee_id: org.userA2.id });
    const ownerView = (await owner("metrics.chart.data", { chart_id: c2 })).view;
    expect(cellOf(ownerView, "q1").count).toBe(3);
    const v = (await roleOf("userA2")("metrics.chart.data", { chart_id: c2 })).view;
    expect(cellOf(v, "q1").count).toBe(3); // the number is the owner's
    expect(names(v, "q1")).toEqual(["của A2 một"]); // the rows are theirs
    const rows = await roleOf("userA2")("metrics.chart.rows", { chart_id: c2, group: JSON.stringify(["q1"]) });
    expect([rows.total_visible, rows.total_owner]).toEqual([1, 3]);
    expect(rows.note).toBe("Bạn thấy 1/3 dòng tạo nên con số này.");
    // as_viewer: the numbers are theirs too
    await t.c.db.db.execute(sql`/*scope:system*/ UPDATE mt_dashboards SET config = config || '{"as_viewer": true}'::jsonb WHERE id = ${d2}::uuid`);
    const av = (await roleOf("userA2")("metrics.chart.data", { chart_id: c2 })).view;
    expect(cellOf(av, "q1").count).toBe(1);
    expect(names(av, "q1")).toEqual(["của A2 một"]);
  });
});

describe("tasks of Workhub as the source", () => {
  it("counts and lists the public tasks the reader sees; a private task never appears", async () => {
    const mk = (w: "userA1" | "userA2" | "mgrA", o: Record<string, unknown>) => roleOf(w)("workspace.task.create", { name: `Việc EI ${Math.random().toString(36).slice(2, 8)}`, ...o });
    const pub = await mk("userA1", { assignee_id: org.userA2.id, priority: "high", due_date: day(1) });
    const priv = await mk("userA1", { assignee_id: org.userA1.id, priority: "high", due_date: day(0) });
    expect(priv.is_private).toBe(true);
    const lowLate = await mk("userA1", { assignee_id: org.userA2.id, priority: "low", due_date: day(30) });
    const chart = {
      type: "eisenhower",
      series: [{ metric: { name: "Việc", source: "workhub:tasks", measure: { agg: "count" }, filter: { field: "Trạng thái", op: "in", value: ["Cần làm", "Đang làm"] } } }],
      eisenhower: { important: { field: "Ưu tiên", op: "eq", value: "Cao" }, urgent: { kind: "date", field: "Thời hạn", days: 2 } },
    };
    const hub = (await makeTable(owner, { columns: [{ name: "Mã", type: "text" }] })).dhId;
    const dash = (await owner("metrics.dashboard.create", { datahub_id: hub, name: "Việc" })).id;
    const cid = (await owner("metrics.chart.create", { dashboard_id: dash, chart })).id;
    await owner("metrics.dashboard.share.set", { dashboard_id: dash, grantee_id: org.mgrA.id });
    await owner("metrics.dashboard.share.set", { dashboard_id: dash, grantee_id: org.mgrB.id });
    const ids = (v: any, k: string) => (cellOf(v, k).items ?? []).map((i: any) => i.id);
    const owned = await owner("metrics.chart.data", { chart_id: cid });
    expect(ids(owned.view, "q1")).toContain(pub.id);
    expect(ids(owned.view, "q1")).not.toContain(priv.id);
    expect(ids(owned.view, "q4")).toContain(lowLate.id);
    expect(owned.view.workhub).toBe(true);
    expect(cellOf(owned.view, "q1").items.find((i: any) => i.id === pub.id).name).toBe(pub.name);
    expect(sumCells(owned.view)).toBe(owned.view.rows);
    // the Manager of the tree sees it as well; another tree sees neither the task nor the private one; the private task is in nobody's list
    const mgr = (await roleOf("mgrA")("metrics.chart.data", { chart_id: cid })).view;
    expect(ids(mgr, "q1")).toContain(pub.id);
    expect(JSON.stringify(mgr)).not.toContain(priv.id);
    const other = (await roleOf("mgrB")("metrics.chart.data", { chart_id: cid })).view;
    expect(JSON.stringify(other)).not.toContain(pub.id);
    expect(JSON.stringify(other)).not.toContain(priv.id);
  });
});
