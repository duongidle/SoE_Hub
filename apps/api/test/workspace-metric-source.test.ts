import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { seedOrg, type Org } from "./fixtures";
import { as, drainOutbox, fails, makeTable, unlimit } from "./dh-helpers";
import { invalidateMetricCache, metricCacheSubscriber } from "../src/modules/metrics";
import { WORKHUB_TABLE_ID } from "../src/modules/workspace/metric-source";
import { makeApp, type TestApp } from "./helpers";
import { makeList } from "./workspace-helpers";

/**
 * Stage 10O-A: the tasks of Workhub as a source of the metric engine (design module10 5.5, `workhub:tasks`). Who counts which task (the same visibility function as every read of
 * tasks), a private task never enters, the columns of 5.5, the cache is cleared when a task changes. Invented data only.
 * Tree A: MgrA > LeaderA > UserA1, MgrA > UserA2. Tree B: MgrB > LeaderB > UserB1.
 */
let t: TestApp;
let org: Org;
let dhId: string;
type Who = "mgrA" | "mgrB" | "leaderA" | "leaderB" | "userA1" | "userA2" | "userB1" | "admin";
const call = (w: Who) => as(t, org[w].id);
/* eslint-disable @typescript-eslint/no-explicit-any */
beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  await unlimit(t, org.userA1.id);
  dhId = (await makeTable(as(t, org.userA1.id), { columns: [{ name: "Mã", type: "text" }] })).dhId;
}, 60_000);
afterAll(async () => {
  await t.close();
});

let seq = 0;
const uniq = (s: string) => `${s} #${Date.now().toString(36)}${++seq}`;
const mk = (w: Who, o: Record<string, unknown> = {}): Promise<any> => call(w)("workspace.task.create", { name: uniq("Việc thử"), ...o });
const metric = (extra: Record<string, unknown> = {}, measure: Record<string, unknown> = { agg: "count" }) => ({ name: "Việc", source: "workhub:tasks", measure, ...extra });
const run = (w: Who, m: Record<string, unknown>, more: Record<string, unknown> = {}): Promise<any> => call(w)("metrics.query", { datahub_id: dhId, metric: m, ...more });
/** The worker clears the answers through a Postgres channel the API listens to; a test has no listener, so it clears them by hand after delivering the events. */
const settle = async (): Promise<void> => {
  await drainOutbox(t);
  invalidateMetricCache({ tables: [WORKHUB_TABLE_ID] });
};
const all = (...pairs: [string, unknown][]) => ({ and: pairs.map(([field, value]) => ({ field, op: "eq", value })) });
const count = async (w: Who, extra: Record<string, unknown> = {}): Promise<number> => (await run(w, metric(extra))).rows[0]?.value ?? 0;

describe("who counts which task", () => {
  it("counts public tasks by the visibility rules; a person does not count what they do not see; a private task never enters", async () => {
    const before = { a1: await count("userA1"), a2: await count("userA2"), m: await count("mgrA"), l: await count("leaderA"), lb: await count("leaderB"), b1: await count("userB1"), mb: await count("mgrB") };
    await mk("userA1", { assignee_id: org.userA2.id, due_date: "2026-12-30", priority: "high" });
    await mk("userA1", { assignee_id: org.userA2.id });
    const priv = await mk("userA1", { assignee_id: org.userA1.id });
    expect(priv.is_private).toBe(true);
    await settle();
    expect(await count("userA1")).toBe(before.a1 + 2);
    expect(await count("userA2")).toBe(before.a2 + 2);
    expect(await count("mgrA")).toBe(before.m + 2); // the Manager sees the tree
    expect(await count("leaderA")).toBe(before.l + 2); // the giver is in the Leader's team
    expect(await count("leaderB")).toBe(before.lb); // another tree sees nothing of it
    expect(await count("userB1")).toBe(before.b1);
    expect(await count("mgrB")).toBe(before.mb);
    // The number of a person is the same for everyone who sees that person.
    const per = (r: any) => Object.fromEntries(r.rows.map((x: any) => [x.groups[0].value, x.value]));
    const byUser = (w: Who) => run(w, metric({ group_by: ["Người nhận"] }));
    expect(per(await byUser("userA2"))[org.userA2.id]).toBe(per(await byUser("mgrA"))[org.userA2.id]);
    expect(per(await byUser("userB1"))[org.userA2.id]).toBeUndefined();
  });

  it("a person with no Workhub rights counts nothing; a source with a join is refused; no datahub is needed", async () => {
    expect(await count("admin")).toBe(0);
    expect((await call("userA1")("metrics.query", { metric: metric() })).rows[0].value).toBeGreaterThanOrEqual(0);
    expect((await fails(run("userA1", { name: "x", source: { table: "workhub:tasks", joins: [{ table: "Khác", on: [{ left: "Loại", right: "Mã" }] }] }, measure: { agg: "count" } }))).details.reason).toBe("workhub_no_join");
  });

  it("list members see the tasks of the list while the list lets them; the answer follows a change of the list", async () => {
    const list = await makeList(t, { ownerId: org.mgrB.id, treeId: org.mgrB.id, members: [{ userId: org.mgrB.id, role: "manager" }, { userId: org.userB1.id, role: "member" }, { userId: org.leaderB.id, role: "follower" }] });
    const b1 = await count("userB1");
    const lb = await count("leaderB");
    await call("mgrB")("workspace.task.create", { name: uniq("Trong list"), list_id: list, assignee_id: org.mgrB.id, due_date: "2026-12-30", priority: "low" });
    await settle();
    expect(await count("userB1")).toBe(b1 + 1); // a member sees the list's tasks (the switch "see others" is on)
    expect(await count("leaderB")).toBe(lb + 1); // a follower sees the list's tasks while "see others" is on for followers
    await call("mgrB")("workspace.list.permission.set", { id: list, role: "member", permission: "see_others", allowed: false });
    await settle();
    expect(await count("userB1")).toBe(b1); // off for members: the member no longer counts it
    expect(await count("leaderB")).toBe(lb + 1); // the switch of the follower is separate
  });
});

describe("the columns of design 5.5", () => {
  it("reads type, status, overdue, due changes, hours of a meeting, the guest, the estimate, the shared tag and the Focus hours", async () => {
    const tag = await call("mgrA")("workspace.tag.create", { scope: "shared", name: uniq("khach") });
    const name = uniq("Việc cột");
    const x = await mk("mgrA", { name, assignee_id: org.userA1.id, due_date: "2000-01-02", priority: "high", estimate_min: 90 });
    await call("mgrA")("workspace.task.tag.add", { id: x.id, tag_id: tag.id });
    const start = new Date(Date.now() + 86400_000);
    await mk("mgrA", { kind: "meeting", name: uniq("Họp khách"), assignee_id: org.userA1.id, plan_start: start.toISOString(), plan_end: new Date(start.getTime() + 90 * 60_000).toISOString(), meeting: { guest: "Khách thử" } });
    await mk("mgrA", { kind: "meeting", name: uniq("Họp nội bộ"), assignee_id: org.userA1.id, plan_start: start.toISOString(), plan_end: new Date(start.getTime() + 60 * 60_000).toISOString() });
    // Focus: an ended session of 1 hour, written straight (the session commands need a running clock).
    await t.c.db.db.execute(sql`INSERT INTO ws_focus_sessions (id, user_id, task_id, kind, state, started_at, ended_at, active_sec, created_by, updated_by) VALUES (gen_random_uuid(), ${org.mgrA.id}::uuid, ${x.id}::uuid, 'manual', 'ended', now() - interval '2 hours', now() - interval '1 hour', 3600, ${org.mgrA.id}::uuid, ${org.mgrA.id}::uuid)`);
    await settle();
    const one = async (agg: string, field: string | undefined, filter: unknown): Promise<number> => (await run("mgrA", metric({ filter }, field ? { agg, field } : { agg }))).rows[0].value;
    const flt = (...p: [string, unknown][]) => all(...p);
    expect(await one("count", undefined, flt(["Quá hạn", true], ["Loại", "Việc"]))).toBeGreaterThanOrEqual(1);
    expect(await one("sum", "Giờ ước lượng", flt(["Loại", "Việc"], ["Quá hạn", true]))).toBeGreaterThanOrEqual(1.5);
    expect(await one("sum", "Giờ Focus", flt(["Loại", "Việc"], ["Quá hạn", true]))).toBeGreaterThanOrEqual(1);
    expect(await one("sum", "Giờ họp", flt(["Loại", "Họp"]))).toBeGreaterThanOrEqual(2.5);
    expect(await one("count", undefined, flt(["Loại", "Họp"], ["Khách họp", "Khách thử"]))).toBe(1);
    // The shared tag (a many-valued column read by a sub-select): the tagged task is found, an untagged one is not.
    expect(await one("count", undefined, { field: "Tag chung", op: "is_not_empty" })).toBeGreaterThanOrEqual(1);
    expect(await one("count", undefined, { and: [{ field: "Tag chung", op: "is_empty" }, { field: "Loại", op: "eq", value: "Họp" }] })).toBeGreaterThanOrEqual(2);
    const byStatus = await run("mgrA", metric({ group_by: ["Trạng thái"] }));
    expect(byStatus.rows.map((r: any) => r.groups[0].label)).toContain("Cần làm");
    const byDay = await run("mgrA", metric({ filter: { field: "Loại", op: "eq", value: "Họp" }, time: { field: "Giờ bắt đầu", bucket: "day", range: { kind: "preset", preset: "last_n_days", n: 60 } } }));
    expect(byDay.rows.length).toBeGreaterThanOrEqual(0);
  });
});

describe("dashboards", () => {
  it("a chart of the source runs on a dashboard (numbers of the owner), grouped by person, with an 'in' filter on options", async () => {
    await mk("userA1", { assignee_id: org.userA2.id, due_date: "2000-01-02", priority: "high" });
    await settle();
    const owner = call("userA1");
    const d = await owner("metrics.dashboard.create", { datahub_id: dhId, name: uniq("Việc") });
    const c = await owner("metrics.chart.create", { dashboard_id: d.id, chart: { type: "bar", title: "Quá hạn theo người", series: [{ metric: { name: "Quá hạn", source: "workhub:tasks", measure: { agg: "count" } }, filter: { op: "eq", field: "Quá hạn", value: true }, group_by: [{ field: "Người nhận" }] }], layout: { x: 0, y: 0, w: 6, h: 5 } } });
    const k = await owner("metrics.chart.create", { dashboard_id: d.id, chart: { type: "kpi", title: "Đang mở", series: [{ metric: { name: "Mở", source: "workhub:tasks", measure: { agg: "count" } }, filter: { op: "in", field: "Trạng thái", value: ["Cần làm", "Đang làm", "Chờ duyệt"] } }], layout: { x: 6, y: 0, w: 3, h: 3 } } });
    const bar = await owner("metrics.chart.data", { chart_id: c.id });
    expect(bar.series[0].rows.map((r: any) => r.groups[0].value)).toContain(org.userA2.id);
    const kpi = await owner("metrics.chart.data", { chart_id: k.id });
    expect(kpi.series[0].rows[0].value).toBeGreaterThanOrEqual(1);
    // no "Xem các dòng" is offered for the tasks (the chart data says so; the screens only read it)
    expect(kpi.can_view_rows).toBe(false);
    expect(bar.can_view_rows).toBe(false);
    // the rows behind a number are Datahub rows: for the tasks the answer says where to look instead of failing
    expect((await fails(owner("metrics.chart.rows", { chart_id: k.id }))).details.reason).toBe("no_rows_for_workhub");
  });
});

describe("the cache", () => {
  it("clears the answer when a task changes, so the next call counts it", async () => {
    const first = await count("userA2");
    expect(await count("userA2")).toBe(first); // cached
    await mk("userA1", { assignee_id: org.userA2.id });
    await settle();
    expect(await count("userA2")).toBe(first + 1);
  });

  it("the worker subscriber tells every API process to drop the tasks table when a task or a list changes, and says nothing to open dashboards", async () => {
    for (const event of ["ws.task.created", "ws.task.status_changed", "ws.list.changed"]) {
      expect(metricCacheSubscriber.match(event)).toBe(true);
      const sent: unknown[][] = [];
      const fake = { execute: async (q: never) => { sent.push(new PgDialect().sqlToQuery(q).params); return { rows: [] }; } };
      await metricCacheSubscriber.handle({ id: "e", event, payload: {}, createdAt: new Date() } as never, fake as never);
      expect(sent).toHaveLength(1); // one clearing message, no signal for dashboards (that one needs a datahub)
      expect(JSON.parse(sent[0]![1] as string)).toEqual({ tables: [WORKHUB_TABLE_ID] });
    }
  });
});

describe("the columns for the chart builder", () => {
  it("lists the columns of the source with their kinds and options, for a person who reads tasks", async () => {
    const r: any = await call("userA1")("workspace.metric_source.get", {});
    expect(r.source).toBe("workhub:tasks");
    const by = (n: string) => r.columns.find((c: any) => c.name === n);
    expect(by("Trạng thái")).toMatchObject({ kind: "enum" });
    expect(by("Trạng thái").options.map((o: any) => o.name)).toContain("Xong");
    expect(by("Thời hạn").kind).toBe("date");
    expect(by("Giờ Focus").kind).toBe("number");
  });
});
