import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { claimRun, executeRun, processQueuedRuns, resumeStaleRuns, startAutomationLoop, type RunnerDeps } from "../src/modules/automation";
import { as, drainOutbox, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** 13G: fair turns between automations, the HTTP lanes, and a run left in the middle of an HTTP step (design module13 8.2, 13G). Invented data only. */
let t: TestApp;
let org: Org;
let userA1: ReturnType<typeof as>;
let deps: RunnerDeps;
let server: Server;
let base: string;
const held: ServerResponse[] = [];
let okCalls = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, label: id, config });
const edge = (source: string, target: string) => ({ source, target, handle: null });
const setVar = (name: string) => node(name, "logic.set_variable", { variables: [{ name: "x", value: { mode: "fixed", value: "{t1.row_id}" } }] });

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  userA1 = as(t, org.userA1.id);
  await unlimit(t, org.userA1.id, { tables: 50, columns: 200 });
  deps = { db: t.c.db.db, executor: t.c.executor, registry: t.c.registry, logger: t.c.logger, retryBaseMs: 1, authSecret: t.c.config.AUTH_SECRET, allowLocalHttp: true };
  const admin = as(t, org.admin.id);
  const cur = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === "automation.max_personal");
  await admin("system.setting.set", { key: "automation.max_personal", value: 200, ...(cur ? { version: cur.version } : {}) });
  // Files share the test database: runs other files left waiting must not be taken by these tests.
  await t.c.db.db.execute(sql`UPDATE automation_runs SET status = 'cancelled' WHERE /*scope:system*/ status IN ('queued', 'waiting', 'running')`);
  server = createServer((req, res) => {
    if (req.url?.startsWith("/hang")) return void held.push(res); // no answer until the test lets go
    okCalls++;
    res.writeHead(200, { "content-type": "application/json" }).end("{\"ok\":true}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  for (const r of held) r.end();
  await new Promise((r) => server.close(r));
  await t.close();
});

async function publishOn(flow: (tableId: string) => unknown) {
  const m = await makeTable(userA1, { columns: [{ name: "Tên", type: "text" }] });
  const a = await userA1("automation.automation.create", { kind: "personal", name: `Q ${randomUUID().slice(0, 6)}`, flow: flow(m.tableId) });
  await userA1("automation.automation.publish", { id: a.id, etag: a.draft_etag });
  return { id: a.id as string, m };
}
const addRow = (m: { tableId: string; cols: Record<string, { key: string }> }) => userA1("datahub.row.create", { table_id: m.tableId, data: { [m.cols["Tên"]!.key]: "Công ty Thử" } });
const statusOf = async (autoId: string) => Object.fromEntries(((await t.c.db.db.execute(sql`SELECT status, count(*)::int AS n FROM automation_runs WHERE /*scope:system*/ automation_id = ${autoId}::uuid GROUP BY status`)).rows as { status: string; n: number }[]).map((r) => [r.status, r.n]));

describe("fair turns", () => {
  it("an automation with 2000 runs waiting does not keep another one behind it", async () => {
    const A = await publishOn((tid) => ({ nodes: [node("t1", "trigger.row.created", { table_id: tid }), setVar("n1")], edges: [edge("t1", "n1")] }));
    const B = await publishOn((tid) => ({ nodes: [node("t1", "trigger.row.created", { table_id: tid }), setVar("n1")], edges: [edge("t1", "n1")] }));
    await addRow(A.m);
    await drainOutbox(t);
    await sleep(20);
    await addRow(B.m);
    await drainOutbox(t);
    // 2000 more runs of A, all older than the run of B (different records: no run waits for another).
    await t.c.db.db.execute(sql`INSERT INTO automation_runs (id, automation_id, version_id, trigger_key, trigger, status, record_key, created_at)
      SELECT gen_random_uuid(), automation_id, version_id, gen_random_uuid()::text, trigger, 'queued', gen_random_uuid()::text, now() - interval '1 hour' + g * interval '1 millisecond'
      FROM automation_runs, generate_series(1, 2000) g WHERE /*scope:system*/ automation_id = ${A.id}::uuid`);
    const round = new Set<string>();
    const order: string[] = [];
    for (let i = 0; i < 4; i++) order.push((await claimRun(t.c.db.db, "internal", round))!.automationId);
    expect(order.indexOf(B.id)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(B.id)).toBeLessThanOrEqual(1);
    // Without a round the old order stays: oldest first (A's runs come before B's).
    const plain = (await claimRun(t.c.db.db))!;
    expect(plain.automationId).toBe(A.id);
    await t.c.db.db.execute(sql`UPDATE automation_runs SET status = 'cancelled' WHERE /*scope:system*/ automation_id = ANY(${`{${A.id},${B.id}}`}::uuid[]) AND status IN ('queued', 'running')`);
  });
});

describe("HTTP lanes", () => {
  it("a hung endpoint holds the two HTTP lanes only: internal runs go on, and no database connection is held while waiting", async () => {
    const H = await publishOn((tid) => ({ nodes: [node("t1", "trigger.row.created", { table_id: tid }), node("h1", "http.request", { method: "GET", url: `${base}/hang` }), setVar("n2")], edges: [edge("t1", "h1"), edge("h1", "n2")] }));
    const I = await publishOn((tid) => ({ nodes: [node("t1", "trigger.row.created", { table_id: tid }), setVar("n1")], edges: [edge("t1", "n1")] }));
    for (let i = 0; i < 4; i++) await addRow(H.m);
    for (let i = 0; i < 6; i++) await addRow(I.m);
    await drainOutbox(t);
    const loop = startAutomationLoop(deps, 20, async () => ({ internal: 2, http: 2 }));
    try {
      for (let i = 0; i < 100 && ((await statusOf(I.id)).succeeded ?? 0) < 6; i++) await sleep(50);
      expect((await statusOf(I.id)).succeeded).toBe(6);
      // two HTTP calls are hanging, two runs wait for a lane (queued in the HTTP queue), none finished
      for (let i = 0; i < 60 && held.length < 2; i++) await sleep(50);
      expect(held.length).toBe(2);
      const h = await statusOf(H.id);
      expect(h.running).toBe(2);
      expect(h.queued).toBe(2);
      expect(h.succeeded ?? 0).toBe(0);
      const pool = t.c.db.pool;
      const busy: number[] = [];
      for (let i = 0; i < 30; i++) {
        busy.push(pool.totalCount - pool.idleCount);
        await sleep(15);
      }
      expect(Math.min(...busy)).toBe(0);
      // let the endpoint answer: everything ends, nothing is lost
      while (held.length) held.pop()!.end("{}");
      for (let i = 0; i < 200 && ((await statusOf(H.id)).succeeded ?? 0) < 4; i++) {
        while (held.length) held.pop()!.end("{}");
        await sleep(50);
      }
      expect((await statusOf(H.id)).succeeded).toBe(4);
    } finally {
      while (held.length) held.pop()!.end("{}");
      await loop.stop();
    }
  });

  it("a run left in the middle of an HTTP step is taken up again; the steps done before it are not repeated", async () => {
    const R = await publishOn((tid) => ({ nodes: [node("t1", "trigger.row.created", { table_id: tid }), setVar("n1"), node("h1", "http.request", { method: "GET", url: `${base}/ok` }), setVar("n2")], edges: [edge("t1", "n1"), edge("n1", "h1"), edge("h1", "n2")] }));
    await addRow(R.m);
    await drainOutbox(t);
    const first = (await claimRun(t.c.db.db))!;
    await executeRun(deps, first);
    // The first lane stopped before the HTTP step and put the run in the HTTP queue.
    expect(await claimRun(t.c.db.db)).toBeNull();
    const second = (await claimRun(t.c.db.db, "http"))!;
    expect(second.id).toBe(first.id);
    expect(second.state.lane).toBe("http");
    // The worker dies here (before the call): no heartbeat for an hour.
    await t.c.db.db.execute(sql`UPDATE automation_runs SET heartbeat_at = now() - interval '1 hour' WHERE /*scope:system*/ id = ${first.id}::uuid`);
    expect(await resumeStaleRuns(t.c.db.db)).toBeGreaterThanOrEqual(1);
    const before = okCalls;
    expect(await processQueuedRuns(deps)).toBe(1);
    expect(okCalls - before).toBe(1);
    expect(await statusOf(R.id)).toEqual({ succeeded: 1 });
    const steps = (await t.c.db.db.execute(sql`SELECT node_id, count(*)::int AS n FROM automation_run_steps WHERE /*scope:system*/ run_id = ${first.id}::uuid GROUP BY node_id`)).rows as { node_id: string; n: number }[];
    expect(Object.fromEntries(steps.map((s) => [s.node_id, s.n]))).toEqual({ t1: 1, n1: 1, h1: 1, n2: 1 });
  });
});
