import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, makeTable, unlimit } from "../dh-helpers";
import { seedOrg, type Org } from "../fixtures";
import { makeApp, type TestApp } from "../helpers";

/**
 * 13E load test of the automation queue (design module13 8.2). Not a unit test: it starts the real worker as a second process (outbox dispatcher,
 * matcher, runner) on the test database, and this process plays the API (commands through the executor), the way production splits them.
 *
 *   TEST_DB_NAME=soe_hub_test_auto pnpm exec vitest run -c vitest.load.config.ts
 *
 * 13G adds scenarios (b) one automation with 5000 runs queued against five others, and (c) a hung outside endpoint (LOAD_SCENARIOS, default "a,b,c"), and can
 * simulate a small machine: LOAD_CPULIMIT_API / LOAD_CPULIMIT_WORKER (percent of one core, needs `cpulimit`) limit this process and the worker (Postgres is limited by
 * whoever started it; see `design/module13-quyet-dinh-khi-code.md` 13G for the whole recipe). TEST_ADMIN_URL points the test database at another Postgres.
 *
 * LOAD_ROWS (5000), LOAD_AUTOS (10), LOAD_TRICKLE (60), LOAD_CAP (hourly cap of each automation, default 1000), LOAD_OUT (a file for the numbers as JSON). Invented data only.
 *
 * What it measures: (1) event -> run start (p50, p95) with a slow trickle of single-row edits and with a burst of ROWS edits in batches of 500;
 * (2) time to drain the queue after the burst; (3) the latency of one person's row reads and writes meanwhile, against the same burst
 * without any automation; (4) no run is lost: every row change makes one run of each automation (the matching one succeeds, the others "no match").
 */
const ROWS = Number(process.env.LOAD_ROWS ?? 5000);
const AUTOS = Number(process.env.LOAD_AUTOS ?? 10);
const TRICKLE = Number(process.env.LOAD_TRICKLE ?? 60);
const CAP = process.env.LOAD_CAP ? Number(process.env.LOAD_CAP) : undefined; // hourly_cap of each automation (unset: the default, 1000)
const SCEN = new Set((process.env.LOAD_SCENARIOS ?? "a,b,c").split(","));
const HANG_MS = Number(process.env.LOAD_HANG_MS ?? 10_000);
const NOTE_ROWS = 50;
const BATCH = 500;

let t: TestApp;
let org: Org;
let worker: ChildProcess | null = null;
const limiters: ChildProcess[] = [];
let hangServer: Server | null = null;
let hangUrl = "";
let storageDir = "";
const repoRoot = path.resolve(__dirname, "../../../..");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (xs: number[], p: number): number => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
};
const stats = (xs: number[]) => ({ n: xs.length, p50: round(pct(xs, 50)), p95: round(pct(xs, 95)), max: round(pct(xs, 100)) });
const round = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, label: id, config });

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  await unlimit(t, org.userA1.id, { tables: 50, columns: 200 });
  const admin = as(t, org.admin.id);
  const cur = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === "automation.max_personal");
  await admin("system.setting.set", { key: "automation.max_personal", value: 200, ...(cur ? { version: cur.version } : {}) });
  storageDir = mkdtempSync(path.join(tmpdir(), "soe-load-storage-"));
  worker = spawn("pnpm", ["--filter", "@soe/api", "exec", "tsx", "src/worker.ts"], {
    cwd: repoRoot,
    detached: true,
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(VITEST|TEST_|NODE_OPTIONS|NODE_ENV)/.test(k))), NODE_ENV: "development", DATABASE_URL: process.env.TEST_DATABASE_URL, AUTOMATION_LOAD_ALLOW_LOCAL_HTTP: "1", LOG_LEVEL: "info", STORAGE_LOCAL_DIR: storageDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  worker.on("exit", (code, sig) => (log += `[worker exit ${code} ${sig}]`));
  worker.stdout!.on("data", (d) => (log += d));
  worker.stderr!.on("data", (d) => (log += d));
  const t0 = Date.now();
  while (!log.includes("worker started")) {
    if (Date.now() - t0 > 60_000) throw new Error("worker did not start:\n" + log.slice(-2000));
    await sleep(300);
  }
  // A small machine: cap the CPU of this process (the API's part) and of the worker with its children.
  const cap = (pid: number | undefined, pct: string | undefined, children: boolean) => {
    if (!pid || !pct) return;
    limiters.push(spawn("cpulimit", ["-l", pct, ...(children ? ["-i"] : []), "-p", String(pid)], { stdio: "ignore", detached: true }));
  };
  cap(process.pid, process.env.LOAD_CPULIMIT_API, true);
  cap(worker.pid, process.env.LOAD_CPULIMIT_WORKER, true);
  // The outside endpoint of scenario (c): answers after HANG_MS.
  hangServer = createServer((_req, res) => void setTimeout(() => res.writeHead(200, { "content-type": "application/json" }).end("{\"ok\":true}"), HANG_MS));
  await new Promise<void>((r) => hangServer!.listen(0, "127.0.0.1", r));
  hangUrl = `http://127.0.0.1:${(hangServer.address() as AddressInfo).port}/hang`;
});
afterAll(async () => {
  for (const l of limiters) if (l.pid) try { process.kill(l.pid, "SIGKILL"); } catch { /* gone */ }
  await new Promise((r) => (hangServer ? hangServer.close(r) : r(null)));
  if (worker?.pid) {
    try {
      process.kill(-worker.pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
  await sleep(1500);
  await t?.close();
  if (storageDir) rmSync(storageDir, { recursive: true, force: true });
});

describe("automation queue under load", () => {
  it.skipIf(!SCEN.has("a"))(`${AUTOS} automations on one table, ${ROWS} rows changed in batches`, async () => {
    const userA1 = as(t, org.userA1.id);
    const db = t.c.db.db;
    const m = await makeTable(userA1, { columns: [{ name: "Trạng thái", type: "text" }, { name: "Ghi chú", type: "text" }] });
    const st = m.cols["Trạng thái"]!.key;
    const note = m.cols["Ghi chú"]!.key;
    const tableId = m.tableId;

    // ---- data: ROWS rows to change in bulk + NOTE_ROWS rows the "user" reads and writes ----
    const ids: string[] = [];
    const cur: string[] = [];
    for (let i = 0; i < ROWS; i += BATCH) {
      const n = Math.min(BATCH, ROWS - i);
      const r = await userA1("datahub.row.batch", { table_id: tableId, ops: Array.from({ length: n }, () => ({ op: "create", data: { [st]: "init", [note]: "" } })) });
      for (const x of r.results) { ids.push(x.id); cur.push("init"); }
    }
    const noteIds: string[] = [];
    const noteCur: string[] = [];
    {
      const r = await userA1("datahub.row.batch", { table_id: tableId, ops: Array.from({ length: NOTE_ROWS }, () => ({ op: "create", data: { [st]: "keep", [note]: "" } })) });
      for (const x of r.results) { noteIds.push(x.id); noteCur.push(""); }
    }
    await settleOutbox();

    // ---- helpers ----
    async function settleOutbox(): Promise<void> {
      for (let i = 0; i < 600; i++) {
        const r = (await db.execute(sql`SELECT (SELECT count(*) FROM outbox WHERE status = 'pending')::int AS ob, (SELECT count(*) FROM automation_runs WHERE /*scope:system*/ status IN ('queued','running'))::int AS q`)).rows[0] as { ob: number; q: number };
        if (r.ob === 0 && r.q === 0) return;
        await sleep(500);
      }
      throw new Error("the queue did not settle");
    }
    async function drainWithProgress(label: string): Promise<number> {
      const t0 = performance.now();
      let last = 0;
      for (;;) {
        const r = (await db.execute(sql`SELECT (SELECT count(*) FROM outbox WHERE status = 'pending')::int AS ob, (SELECT count(*) FROM automation_runs WHERE /*scope:system*/ status IN ('queued','running'))::int AS q, (SELECT count(*) FROM automation_runs WHERE /*scope:system*/ status IN ('succeeded','failed','skipped'))::int AS done`)).rows[0] as { ob: number; q: number; done: number };
        if (r.ob === 0 && r.q === 0) return (performance.now() - t0) / 1000;
        if (performance.now() - last > 20_000) {
          last = performance.now();
          console.warn(`[${label}] ${Math.round((performance.now() - t0) / 1000)}s: outbox pending ${r.ob}, runs queued/running ${r.q}, finished ${r.done}`);
        }
        if (performance.now() - t0 > 40 * 60_000) throw new Error(`${label}: the queue did not drain in 40 minutes`);
        await sleep(500);
      }
    }
    /** One person reading and writing rows until stopped (a read of 50 rows, then a write of one note, every 100 ms). */
    function userLoop(): { stop: () => Promise<{ read: number[]; write: number[] }> } {
      const lat = { read: [] as number[], write: [] as number[] };
      let stop = false;
      let k = 0;
      const p = (async () => {
        while (!stop) {
          const a = performance.now();
          await userA1("datahub.row.list", { table_id: tableId, limit: 50 });
          lat.read.push(performance.now() - a);
          const idx = k++ % NOTE_ROWS;
          const next = `n${k}`;
          const b = performance.now();
          await userA1("datahub.row.update", { table_id: tableId, row_id: noteIds[idx], data: { [note]: next }, base: { [note]: noteCur[idx] } });
          noteCur[idx] = next;
          lat.write.push(performance.now() - b);
          await sleep(100);
        }
      })();
      return { stop: async () => { stop = true; await p; return lat; } };
    }
    async function bulk(statusOf: (i: number) => string): Promise<{ batchMs: number[]; totalS: number }> {
      const batchMs: number[] = [];
      const t0 = performance.now();
      for (let i = 0; i < ids.length; i += BATCH) {
        const sl = ids.slice(i, i + BATCH);
        const ops = sl.map((id, j) => ({ op: "update", id, data: { [st]: statusOf(i + j) }, base: { [st]: cur[i + j] } }));
        const a = performance.now();
        await userA1("datahub.row.batch", { table_id: tableId, ops });
        batchMs.push(performance.now() - a);
        for (let j = 0; j < sl.length; j++) cur[i + j] = statusOf(i + j);
      }
      return { batchMs, totalS: (performance.now() - t0) / 1000 };
    }
    /** event -> run start of the runs made after `since` (seconds), by the status the run ended in. */
    async function startLatency(since: Date, autoIds: string[]): Promise<{ all: number[]; matched: number[]; byStatus: Record<string, number>; nulls: number }> {
      const r = await db.execute(sql`SELECT r.status, extract(epoch FROM (r.started_at - o.created_at))::float8 AS lat
        FROM automation_runs r JOIN outbox o ON o.id = split_part(r.trigger_key, ':', 1)::uuid
        WHERE /*scope:system*/ r.created_at >= ${since.toISOString()}::timestamptz AND r.automation_id = ANY(${`{${autoIds.join(",")}}`}::uuid[])`);
      const rows = r.rows as { status: string; lat: number | null }[];
      const byStatus: Record<string, number> = {};
      for (const x of rows) byStatus[x.status] = (byStatus[x.status] ?? 0) + 1;
      return { all: rows.filter((x) => x.lat !== null).map((x) => x.lat!), matched: rows.filter((x) => x.status === "succeeded" && x.lat !== null).map((x) => x.lat!), byStatus, nulls: rows.filter((x) => x.lat === null).length };
    }

    const out: Record<string, unknown> = { rows: ROWS, automations: AUTOS, hourly_cap: CAP ?? "default (1000)" };

    // ---- idle user, no automation, no load ----
    {
      const u = userLoop();
      await sleep(10_000);
      const lat = await u.stop();
      out.user_idle = { read: stats(lat.read), write: stats(lat.write) };
    }

    // ---- A: the burst with NO automation published (the other subscribers of the outbox still run) ----
    {
      const u = userLoop();
      const b = await bulk((i) => `S${i % 10}`);
      const drain = await drainWithProgress("A");
      const lat = await u.stop();
      out.burst_without_automation = { bulk_s: round(b.totalS), batch_ms: stats(b.batchMs), drain_s: round(drain), user_read: stats(lat.read), user_write: stats(lat.write) };
    }

    // ---- publish AUTOS automations: automation k runs when the new status is S<k> (one trigger watching the column "Trạng thái") ----
    const autoIds: string[] = [];
    for (let k = 0; k < AUTOS; k++) {
      const a = await userA1("automation.automation.create", {
        kind: "personal",
        name: `Tải ${k}`,
        ...(CAP ? { settings: { hourly_cap: CAP } } : {}),
        flow: {
          nodes: [
            node("t1", "trigger.row.updated", { table_id: tableId, columns: [st], condition: { mode: "rules", match: "all", rules: [{ left: `{t1.changes.${st}.new}`, op: "eq", right: `S${k % 10}` }] } }),
            node("n1", "logic.set_variable", { variables: [{ name: "x", value: { mode: "fixed", value: "{t1.row_id}" } }] }),
          ],
          edges: [{ source: "t1", target: "n1", handle: null }],
        },
      });
      await userA1("automation.automation.publish", { id: a.id, etag: a.draft_etag });
      autoIds.push(a.id);
    }
    await settleOutbox();
    await sleep(3000); // the worker rebuilds its trigger index at the next event after a publish

    // ---- trickle: single-row edits, 5 a second, the queue empty between them: what a person feels ----
    {
      const since = new Date();
      const u = userLoop();
      for (let i = 0; i < TRICKLE; i++) {
        const row = i;
        const next = `S${(cur[row]!.replace("S", "") === "" ? 0 : Number(cur[row]!.replace("S", "")) + 1) % 10}`;
        await userA1("datahub.row.update", { table_id: tableId, row_id: ids[row], data: { [st]: next }, base: { [st]: cur[row] } });
        cur[row] = next;
        await sleep(200);
      }
      await settleOutbox();
      const lat = await u.stop();
      const sl = await startLatency(since, autoIds);
      out.trickle = { events: TRICKLE, runs_by_status: sl.byStatus, event_to_start_s_all_runs: stats(sl.all), event_to_start_s_matching_runs: stats(sl.matched), runs_without_start_time: sl.nulls, user_read: stats(lat.read), user_write: stats(lat.write) };
    }

    // ---- B: the same burst with the automations published ----
    {
      const since = new Date();
      const u = userLoop();
      const b = await bulk((i) => `S${(i + 2) % 10}`);
      const afterBulk = performance.now();
      const drain = await drainWithProgress("B");
      void afterBulk;
      const lat = await u.stop();
      const sl = await startLatency(since, autoIds);
      const total = (await db.execute(sql`SELECT count(*)::int AS n FROM automation_runs WHERE /*scope:system*/ created_at >= ${since.toISOString()}::timestamptz AND automation_id = ANY(${`{${autoIds.join(",")}}`}::uuid[])`)).rows[0] as { n: number };
      const finishedAt = (await db.execute(sql`SELECT extract(epoch FROM (max(finished_at) - min(created_at)))::float8 AS s FROM automation_runs WHERE /*scope:system*/ created_at >= ${since.toISOString()}::timestamptz AND automation_id = ANY(${`{${autoIds.join(",")}}`}::uuid[])`)).rows[0] as { s: number };
      out.burst_with_automations = {
        bulk_s: round(b.totalS),
        batch_ms: stats(b.batchMs),
        drain_after_bulk_s: round(drain),
        first_run_to_last_finish_s: round(finishedAt.s),
        runs_total: total.n,
        runs_by_status: sl.byStatus,
        runs_per_second: round(total.n / Math.max(1, finishedAt.s)),
        event_to_start_s_all_runs: stats(sl.all),
        event_to_start_s_matching_runs: stats(sl.matched),
        user_read: stats(lat.read),
        user_write: stats(lat.write),
      };
      // No run is lost, none is made for a row that cannot match (13F-A: the matcher filters first): each changed row made ONE run, of the automation whose status it got.
      expect(total.n).toBe(ROWS);
      expect(sl.byStatus["succeeded"]).toBe(ROWS);
      expect(sl.byStatus["skipped"] ?? 0).toBe(0);
      expect(sl.byStatus["failed"] ?? 0).toBe(0);
      // With the default cap of 1000 an hour (500 runs each) no automation pauses itself.
      const paused = (await db.execute(sql`SELECT count(*)::int AS n FROM automations WHERE /*scope:system*/ id = ANY(${`{${autoIds.join(",")}}`}::uuid[]) AND status <> 'active'`)).rows[0] as { n: number };
      out.paused_automations = paused.n;
      expect(paused.n).toBe(0);
    }

    const dead = (await db.execute(sql`SELECT count(*)::int AS n FROM outbox WHERE status = 'dead'`)).rows[0] as { n: number };
    out.dead_outbox_events = dead.n;
    console.warn("LOAD RESULT " + JSON.stringify(out, null, 2));
    if (process.env.LOAD_OUT) writeFileSync(process.env.LOAD_OUT, JSON.stringify(out, null, 2));
    expect(dead.n).toBe(0);
  });

  // ---- helpers of scenarios (b) and (c) ----
  async function bigTable(rows: number) {
    const who = as(t, org.userA1.id);
    const m = await makeTable(who, { columns: [{ name: "Trạng thái", type: "text" }, { name: "Ghi chú", type: "text" }] });
    const st = m.cols["Trạng thái"]!.key;
    const ids: string[] = [];
    for (let i = 0; i < rows; i += BATCH) {
      const n = Math.min(BATCH, rows - i);
      const r = await who("datahub.row.batch", { table_id: m.tableId, ops: Array.from({ length: n }, () => ({ op: "create", data: { [st]: "init", [m.cols["Ghi chú"]!.key]: "" } })) });
      for (const x of r.results) ids.push(x.id);
    }
    return { tableId: m.tableId, st, note: m.cols["Ghi chú"]!.key, ids };
  }
  async function publishFlow(name: string, tableId: string, st: string, extra: { type: string; config: Record<string, unknown> } | null): Promise<string> {
    const who = as(t, org.userA1.id);
    const step = extra ?? { type: "logic.set_variable", config: { variables: [{ name: "x", value: { mode: "fixed", value: "{t1.row_id}" } }] } };
    const a = await who("automation.automation.create", {
      kind: "personal",
      name,
      settings: { hourly_cap: 100000 },
      flow: { nodes: [node("t1", "trigger.row.updated", { table_id: tableId, columns: [st] }), node("n1", step.type, step.config)], edges: [{ source: "t1", target: "n1", handle: null }] },
    });
    await who("automation.automation.publish", { id: a.id, etag: a.draft_etag });
    return a.id as string;
  }
  const noteCur = new Map<string, string[]>();
  /** One person reading and writing until stopped (as in scenario a). */
  function person(tableId: string, noteIds: string[], note: string) {
    const who = as(t, org.userA1.id);
    const lat = { read: [] as number[], write: [] as number[] };
    const cur = (noteCur.get(tableId) ?? noteCur.set(tableId, noteIds.map(() => "")).get(tableId)!);
    let stop = false;
    let k = 0;
    const p = (async () => {
      while (!stop) {
        const a = performance.now();
        await who("datahub.row.list", { table_id: tableId, limit: 50 });
        lat.read.push(performance.now() - a);
        const idx = k++ % noteIds.length;
        const next = `n${k}`;
        const b = performance.now();
        await who("datahub.row.update", { table_id: tableId, row_id: noteIds[idx], data: { [note]: next }, base: { [note]: cur[idx] } });
        cur[idx] = next;
        lat.write.push(performance.now() - b);
        await sleep(100);
      }
    })();
    return { stop: async () => { stop = true; await p; return lat; } };
  }
  const startOf = async (since: Date, autoIds: string[]) => {
    const r = await t.c.db.db.execute(sql`SELECT r.automation_id, r.status, extract(epoch FROM (r.started_at - o.created_at))::float8 AS lat, extract(epoch FROM (r.started_at - r.created_at))::float8 AS wait
      FROM automation_runs r JOIN outbox o ON o.id = split_part(r.trigger_key, ':', 1)::uuid
      WHERE /*scope:system*/ r.created_at >= ${since.toISOString()}::timestamptz AND r.automation_id = ANY(${`{${autoIds.join(",")}}`}::uuid[])`);
    return r.rows as { automation_id: string; status: string; lat: number | null; wait: number | null }[];
  };
  const countRuns = async (autoId: string) => Object.fromEntries(((await t.c.db.db.execute(sql`SELECT status, count(*)::int AS n FROM automation_runs WHERE /*scope:system*/ automation_id = ${autoId}::uuid GROUP BY status`)).rows as { status: string; n: number }[]).map((x) => [x.status, x.n]));
  const ratio = (a: number | null, b: number | null) => (a && b ? round(a / b) : null);

  it.skipIf(!SCEN.has("b"))("(b) one automation with 5000 runs queued, five others with one run a second", async () => {
    const who = as(t, org.userA1.id);
    const big = await bigTable(ROWS);
    const small = await bigTable(NOTE_ROWS); // the person's table
    const A = await publishFlow("Dồn", big.tableId, big.st, null);
    const others: { id: string; tableId: string; st: string; row: string }[] = [];
    for (let k = 0; k < 5; k++) {
      const s = await bigTable(1);
      others.push({ id: await publishFlow(`Lẻ ${k}`, s.tableId, s.st, null), tableId: s.tableId, st: s.st, row: s.ids[0]! });
    }
    await sleep(3000);
    const out: Record<string, unknown> = { scenario: "b", rows: ROWS };
    {
      const u = person(small.tableId, small.ids, small.note);
      await sleep(10_000);
      const lat = await u.stop();
      out.user_idle = { read: stats(lat.read), write: stats(lat.write) };
    }
    const since = new Date();
    const u = person(small.tableId, small.ids, small.note);
    // the burst: every row of the big table changes
    const cur = new Map<string, string>(big.ids.map((i) => [i, "init"]));
    const t0 = performance.now();
    for (let i = 0; i < big.ids.length; i += BATCH) {
      await who("datahub.row.batch", { table_id: big.tableId, ops: big.ids.slice(i, i + BATCH).map((id) => ({ op: "update", id, data: { [big.st]: "GO" }, base: { [big.st]: cur.get(id) } })) });
    }
    out.bulk_s = round((performance.now() - t0) / 1000);
    // the five others: one edit a second each, for 40 seconds, while the big one is being worked through
    const state = others.map(() => "init");
    let backlog = 0;
    for (let sec = 0; sec < 40; sec++) {
      const s0 = performance.now();
      await Promise.all(others.map(async (o, k) => {
        const next = `v${sec}`;
        await who("datahub.row.update", { table_id: o.tableId, row_id: o.row, data: { [o.st]: next }, base: { [o.st]: state[k] } });
        state[k] = next;
      }));
      if (sec === 5) backlog = ((await countRuns(A)).queued ?? 0) + ((await countRuns(A)).running ?? 0);
      await sleep(Math.max(0, 1000 - (performance.now() - s0)));
    }
    out.big_backlog_at_5s = backlog;
    for (let i = 0; i < 1200; i++) {
      const r = (await t.c.db.db.execute(sql`SELECT (SELECT count(*) FROM outbox WHERE status = 'pending')::int AS ob, (SELECT count(*) FROM automation_runs WHERE /*scope:system*/ status IN ('queued','running'))::int AS q`)).rows[0] as { ob: number; q: number };
      if (r.ob === 0 && r.q === 0) break;
      await sleep(500);
    }
    out.total_s = round((performance.now() - t0) / 1000);
    const lat = await u.stop();
    const rows = await startOf(since, others.map((o) => o.id));
    out.others_event_to_start_s = { ...stats(rows.filter((x) => x.lat !== null).map((x) => x.lat!)), runs: rows.length, status: Object.fromEntries([...new Set(rows.map((x) => x.status))].map((s) => [s, rows.filter((x) => x.status === s).length])) };
    out.others_queue_wait_s = stats(rows.filter((x) => x.wait !== null).map((x) => x.wait!));
    out.big_runs = await countRuns(A);
    out.user_loaded = { read: stats(lat.read), write: stats(lat.write) };
    const idle = out.user_idle as { read: { p95: number | null }; write: { p95: number | null } };
    out.user_slowdown_p95 = { read: ratio(stats(lat.read).p95, idle.read.p95), write: ratio(stats(lat.write).p95, idle.write.p95) };
    {
      const u2 = person(small.tableId, small.ids, small.note);
      await sleep(10_000);
      const l2 = await u2.stop();
      out.user_idle_after = { read: stats(l2.read), write: stats(l2.write) };
    }
    console.warn("LOAD RESULT b " + JSON.stringify(out, null, 2));
    if (process.env.LOAD_OUT) writeFileSync(process.env.LOAD_OUT.replace(/\.json$/, "") + "-b.json", JSON.stringify(out, null, 2));
    expect((out.big_runs as Record<string, number>).succeeded).toBe(ROWS);
    expect(rows.length).toBe(5 * 40);
    expect(rows.every((x) => x.status === "succeeded")).toBe(true);
    expect((out.others_event_to_start_s as { p95: number }).p95).toBeLessThan(2);
  });

  it.skipIf(!SCEN.has("c"))("(c) a hung outside endpoint, one automation calling it all the time, three internal ones", async () => {
    const who = as(t, org.userA1.id);
    const small = await bigTable(NOTE_ROWS);
    const tables = [] as { tableId: string; st: string; row: string }[];
    const http = await bigTable(1);
    const H = await publishFlow("Gọi ngoài", http.tableId, http.st, { type: "http.request", config: { method: "GET", url: hangUrl } });
    const internal: string[] = [];
    for (let k = 0; k < 3; k++) {
      const s = await bigTable(1);
      tables.push({ tableId: s.tableId, st: s.st, row: s.ids[0]! });
      internal.push(await publishFlow(`Nội bộ ${k}`, s.tableId, s.st, null));
    }
    await sleep(3000);
    const out: Record<string, unknown> = { scenario: "c", hang_ms: HANG_MS };
    {
      const u = person(small.tableId, small.ids, small.note);
      await sleep(10_000);
      const lat = await u.stop();
      out.user_idle = { read: stats(lat.read), write: stats(lat.write) };
    }
    const since = new Date();
    const u = person(small.tableId, small.ids, small.note);
    const SECS = 30;
    const hs = { v: "init" };
    const state = tables.map(() => "init");
    for (let sec = 0; sec < SECS; sec++) {
      const s0 = performance.now();
      const next = `v${sec}`;
      await who("datahub.row.update", { table_id: http.tableId, row_id: http.ids[0], data: { [http.st]: next }, base: { [http.st]: hs.v } });
      hs.v = next;
      await Promise.all(tables.map(async (o, k) => {
        await who("datahub.row.update", { table_id: o.tableId, row_id: o.row, data: { [o.st]: next }, base: { [o.st]: state[k] } });
        state[k] = next;
      }));
      await sleep(Math.max(0, 1000 - (performance.now() - s0)));
    }
    const lat = await u.stop();
    out.user_loaded = { read: stats(lat.read), write: stats(lat.write) };
    const idle = out.user_idle as { read: { p95: number | null }; write: { p95: number | null } };
    out.user_slowdown_p95 = { read: ratio(stats(lat.read).p95, idle.read.p95), write: ratio(stats(lat.write).p95, idle.write.p95) };
    const rows = await startOf(since, internal);
    out.internal_event_to_start_s = { ...stats(rows.filter((x) => x.lat !== null).map((x) => x.lat!)), runs: rows.length, status: Object.fromEntries([...new Set(rows.map((x) => x.status))].map((s) => [s, rows.filter((x) => x.status === s).length])) };
    out.internal_queue_wait_s = stats(rows.filter((x) => x.wait !== null).map((x) => x.wait!));
    // the calls to the hung endpoint go on being worked through, two at a time; wait for them all to end (they stop at the 10 s limit of the call)
    const t1 = performance.now();
    let hRuns: Record<string, number> = {};
    for (let i = 0; i < 1500; i++) {
      hRuns = await countRuns(H);
      if (!(hRuns.queued ?? 0) && !(hRuns.running ?? 0)) break;
      await sleep(500);
    }
    out.http_runs = hRuns;
    out.http_drain_s = round((performance.now() - t1) / 1000);
    {
      const u2 = person(small.tableId, small.ids, small.note);
      await sleep(10_000);
      const l2 = await u2.stop();
      out.user_idle_after = { read: stats(l2.read), write: stats(l2.write) };
    }
    console.warn("LOAD RESULT c " + JSON.stringify(out, null, 2));
    if (process.env.LOAD_OUT) writeFileSync(process.env.LOAD_OUT.replace(/\.json$/, "") + "-c.json", JSON.stringify(out, null, 2));
    expect(rows.length).toBe(3 * SECS);
    expect(rows.every((x) => x.status === "succeeded")).toBe(true);
    expect(Object.values(hRuns).reduce((a, b) => a + b, 0)).toBe(SECS);
    expect((out.internal_event_to_start_s as { p95: number }).p95).toBeLessThan(1);
  });
});
