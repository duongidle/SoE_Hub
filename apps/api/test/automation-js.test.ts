import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeJsPool, processQueuedRuns, startAutomationLoop, type RunnerDeps } from "../src/modules/automation";
import { JsPool } from "../src/modules/automation/js-pool";
import { as, drainOutbox, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** 13B-1: the JavaScript node (design module13 6.5): QuickJS in a pool of threads, a time and memory limit, no way out of the box. Invented data only. */
let t: TestApp;
let org: Org;
type Who = ReturnType<typeof as>;
let userA1: Who;
let deps: RunnerDeps;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  userA1 = as(t, org.userA1.id);
  await unlimit(t, org.userA1.id);
  deps = { db: t.c.db.db, executor: t.c.executor, registry: t.c.registry, logger: t.c.logger, retryBaseMs: 1 };
  const admin = as(t, org.admin.id);
  const cur = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === "automation.max_personal");
  await admin("system.setting.set", { key: "automation.max_personal", value: 200, ...(cur ? { version: cur.version } : {}) });
});
afterAll(async () => {
  await closeJsPool();
  await t.close();
});

const node = (id: string, type: string, config: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id, type, label: id, config, ...extra });
const edge = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });
const js = (code: string, extra: Record<string, unknown> = {}, config: Record<string, unknown> = {}) => node("j1", "code.js", { code, inputs: [], ...config }, extra);

async function runJs(code: string, o: { inputs?: { name: string; value: string }[]; timeout_ms?: number; on_error?: unknown; value?: string } = {}) {
  const m = await makeTable(userA1, { columns: [{ name: "Tên", type: "text" }, { name: "Số", type: "number" }] });
  const a = await userA1("automation.automation.create", {
    kind: "personal", name: `J ${Math.random().toString(36).slice(2, 8)}`,
    flow: { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), js(code, o.on_error ? { on_error: o.on_error } : {}, { inputs: o.inputs ?? [], ...(o.timeout_ms ? { timeout_ms: o.timeout_ms } : {}) }), node("n1", "logic.set_variable", { variables: [{ name: "got", value: { mode: "fixed", value: "{j1.result}" } }] })], edges: [edge("t1", "j1"), edge("j1", "n1")] },
  });
  await userA1("automation.automation.publish", { id: a.id, etag: a.draft_etag });
  await userA1("datahub.row.create", { table_id: m.tableId, data: { [m.cols["Tên"]!.key]: "Công ty Thử", [m.cols["Số"]!.key]: 7 } });
  await drainOutbox(t);
  await processQueuedRuns(deps);
  const [run] = (await userA1("automation.run.list", { automation_id: a.id })).items as { id: string }[];
  const d = (await userA1("automation.run.get", { id: run!.id })) as { status: string; reason: string | null; steps: { node_id: string; status: string; output: any; error: any; attempts: number }[] }; // eslint-disable-line @typescript-eslint/no-explicit-any
  return { d, step: d.steps.find((s) => s.node_id === "j1")!, m };
}

describe("code.js", () => {
  it("gets the chosen variables as input and its result is a variable for the next step", async () => {
    const m = await makeTable(userA1, { columns: [{ name: "Tên", type: "text" }, { name: "Số", type: "number" }] });
    const a = await userA1("automation.automation.create", {
      kind: "personal", name: "JS vào ra",
      flow: { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), js("const n = input.so * 2; return { ten: input.ten.toUpperCase(), n, list: [1, 2, 3].map((x) => x * n) };", {}, { inputs: [{ name: "ten", value: `{t1.row.${m.cols["Tên"]!.key}}` }, { name: "so", value: `{t1.row.${m.cols["Số"]!.key}}` }] }), node("n1", "logic.set_variable", { variables: [{ name: "n", value: { mode: "fixed", value: "{j1.result.n}" } }, { name: "second", value: { mode: "fixed", value: "{j1.result.list[1]}" } }] })], edges: [edge("t1", "j1"), edge("j1", "n1")] },
    });
    await userA1("automation.automation.publish", { id: a.id, etag: a.draft_etag });
    await userA1("datahub.row.create", { table_id: m.tableId, data: { [m.cols["Tên"]!.key]: "công ty x", [m.cols["Số"]!.key]: 21 } });
    await drainOutbox(t);
    await processQueuedRuns(deps);
    const [run] = (await userA1("automation.run.list", { automation_id: a.id })).items as { id: string }[];
    const d = await userA1("automation.run.get", { id: run!.id });
    expect(d.status).toBe("succeeded");
    expect(d.steps.find((s: { node_id: string }) => s.node_id === "j1").output).toEqual({ result: { ten: "CÔNG TY X", n: 42, list: [42, 84, 126] } });
    expect(d.steps.find((s: { node_id: string }) => s.node_id === "n1").output).toEqual({ n: 42, second: 84 });
  });

  it("a function with no return gives null", async () => {
    const r = await runJs("const x = 1;");
    expect(r.step.output).toEqual({ result: null });
  });

  it("cannot reach the process, require, fetch or timers", async () => {
    const r = await runJs("return [typeof process, typeof require, typeof fetch, typeof setTimeout, typeof globalThis.process, typeof module, typeof Buffer, typeof window];");
    expect(r.step.output.result).toEqual(Array(8).fill("undefined"));
    const e = await runJs("return process.env.AUTH_SECRET;");
    expect(e.d.status).toBe("failed");
    expect(e.step.error.code).toBe("js_error");
    expect(e.step.error.message).toMatch(/process/);
    const q = await runJs("return require('fs').readFileSync('/etc/passwd', 'utf8');");
    expect(q.step.error.code).toBe("js_error");
    // the way out through the constructor chain gives nothing of the host either
    const c = await runJs("return (function(){ return typeof this.process + typeof this.require; })();");
    expect(c.step.output.result).toBe("undefinedundefined");
  });

  it("turns a throw, a syntax error, a timeout, memory use and a huge result into a step error", async () => {
    const thrown = await runJs("throw new Error('hỏng rồi');");
    expect(thrown.d.status).toBe("failed");
    expect(thrown.step.error).toMatchObject({ code: "js_error", message: "hỏng rồi" });
    const syntax = await runJs("return (;");
    expect(syntax.step.error.code).toBe("js_error");
    expect(syntax.step.error.message).toMatch(/SyntaxError/);

    const t0 = Date.now();
    const loop = await runJs("while (true) {}", { timeout_ms: 300, on_error: { mode: "retry", retries: 3 } });
    expect(Date.now() - t0).toBeLessThan(4000);
    expect(loop.step.error.code).toBe("js_timeout");
    expect(loop.step.attempts).toBe(1); // a mistake of the code is not tried again

    const mem = await runJs("const a = []; for (;;) a.push(new Array(100000).fill(1));", { timeout_ms: 3000 });
    expect(mem.step.error.code).toBe("js_memory");
    const big = await runJs("return 'x'.repeat(300000);");
    expect(big.step.error.code).toBe("js_output_too_large");
    // "Bỏ qua và đi tiếp": the flow goes on with the error as the output
    const skipped = await runJs("throw new Error('b')", { on_error: { mode: "skip", retries: 3 } });
    expect(skipped.d.status).toBe("succeeded");
  });

  it("is cut at its time to the millisecond, not the time of the queue: 8 at once do not time out wrongly", async () => {
    const pool = new JsPool(2);
    try {
      const t0 = Date.now();
      const heavy = "let s = 0; for (let i = 0; i < 3e6; i++) s += i; return input.i + s;";
      const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => pool.run(heavy, { i }, 3000)));
      expect(rs.map((r) => (r.ok ? JSON.parse(r.json) : r.code))).toEqual(Array.from({ length: 8 }, (_, i) => 4499998500000 + i));
      // a guest that never ends does not hold the others, and its thread comes back
      const [bad, ok1, ok2] = await Promise.all([pool.run("for(;;){}", {}, 200), pool.run("return 1", {}, 3000), pool.run("return 2", {}, 3000)]);
      expect(bad).toMatchObject({ ok: false, code: "js_timeout" });
      expect(ok1).toMatchObject({ ok: true, json: "1" });
      expect(ok2).toMatchObject({ ok: true, json: "2" });
      expect(Date.now() - t0).toBeLessThan(20_000);
      expect(await pool.run("return 3", {}, 3000)).toMatchObject({ ok: true, json: "3" });
    } finally {
      await pool.close();
    }
  });

  it("eight runs of an automation at the same time all finish", async () => {
    const m = await makeTable(userA1, { columns: [{ name: "Số", type: "number" }] });
    const a = await userA1("automation.automation.create", {
      kind: "personal", name: "JS song song",
      flow: { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), js("let s = 0; for (let i = 0; i < 2e6; i++) s += i; return s + input.k;", {}, { inputs: [{ name: "k", value: `{t1.row.${m.cols["Số"]!.key}}` }], timeout_ms: 4000 })], edges: [edge("t1", "j1")] },
    });
    await userA1("automation.automation.publish", { id: a.id, etag: a.draft_etag });
    for (let k = 0; k < 8; k++) await userA1("datahub.row.create", { table_id: m.tableId, data: { [m.cols["Số"]!.key]: k } });
    await drainOutbox(t);
    const loop = startAutomationLoop(deps, 20, async () => 8);
    try {
      let runs: { id: string; status: string }[] = [];
      for (let i = 0; i < 200; i++) {
        runs = (await userA1("automation.run.list", { automation_id: a.id, limit: 50 })).items;
        if (runs.length === 8 && runs.every((r) => r.status === "succeeded" || r.status === "failed")) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(runs).toHaveLength(8);
      expect(runs.map((r) => r.status)).toEqual(Array(8).fill("succeeded"));
    } finally {
      await loop.stop();
    }
  });

  it("a trial run runs the code for real", async () => {
    const m = await makeTable(userA1, { columns: [{ name: "Tên", type: "text" }] });
    const a = await userA1("automation.automation.create", { kind: "personal", name: "Thử JS", flow: { nodes: [node("t1", "trigger.manual", { table_id: m.tableId }), js("return 6 * 7;")], edges: [edge("t1", "j1")] } });
    const row = await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    const out = await userA1("automation.draft.test", { id: a.id, sample: { row_id: row.id } });
    expect(out.steps.find((s: { node_id: string }) => s.node_id === "j1").output).toEqual({ result: 42 });
  });
});
