import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { processQueuedRuns, type RunnerDeps } from "../src/modules/automation";
import { as, drainOutbox, fails, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** 13B-1: Delay (a run that waits and goes on), Loop, and the Workhub steps made fuller (design module13 6.1, 6.3, 8.2). Invented data only. */
let t: TestApp;
let org: Org;
type Who = ReturnType<typeof as>;
let userA1: Who, mgrA: Who;
let deps: RunnerDeps;
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  userA1 = as(t, org.userA1.id);
  mgrA = as(t, org.mgrA.id);
  await unlimit(t, org.userA1.id);
  await unlimit(t, org.mgrA.id);
  deps = { db: t.c.db.db, executor: t.c.executor, registry: t.c.registry, logger: t.c.logger, retryBaseMs: 1 };
  const admin = as(t, org.admin.id);
  const cur = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === "automation.max_personal");
  await admin("system.setting.set", { key: "automation.max_personal", value: 200, ...(cur ? { version: cur.version } : {}) });
});
afterAll(async () => {
  await t.close();
});

const node = (id: string, type: string, config: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id, type, label: id, config, ...extra });
const edge = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });
const fixed = (value: unknown) => ({ mode: "fixed", value });
const col = (m: { cols: Record<string, { key: string }> }, name: string) => m.cols[name]!.key;

async function publish(who: Who, flow: unknown) {
  const a = await who("automation.automation.create", { kind: "personal", name: `F ${Math.random().toString(36).slice(2, 8)}`, flow });
  await who("automation.automation.publish", { id: a.id, etag: a.draft_etag });
  return a as Any;
}
async function settle(): Promise<void> {
  await drainOutbox(t);
  await processQueuedRuns(deps);
  await drainOutbox(t);
  await processQueuedRuns(deps);
}
const runsOf = async (who: Who, id: string) => ((await who("automation.run.list", { automation_id: id, limit: 50 })).items as Any[]).reverse();
const detail = (who: Who, id: string) => who("automation.run.get", { id }) as Promise<Any>;
const runRow = async (id: string) => ((await t.c.db.db.execute(sql`SELECT status, available_at, state FROM automation_runs WHERE /*scope:system*/ id = ${id}::uuid`)).rows as Any[])[0];
/** Time passes: the run that waits is due now. */
const dueNow = (id: string) => t.c.db.db.execute(sql`UPDATE automation_runs SET available_at = now() - interval '1 second' WHERE /*scope:system*/ id = ${id}::uuid`);
const rowCount = async (who: Who, tableId: string) => ((await who("datahub.row.list", { table_id: tableId, limit: 200 })).items as Any[]).length;

describe("Trì hoãn", () => {
  it("leaves the run waiting, keeps the steps above, goes on when the time comes and does not repeat what was done", async () => {
    const m = await makeTable(userA1, { columns: [{ name: "Tên", type: "text" }] });
    const out = await makeTable(userA1, { columns: [{ name: "Ghi", type: "text" }] });
    const a = await publish(userA1, {
      nodes: [
        node("t1", "trigger.row.created", { table_id: m.tableId }),
        node("c1", "data.row.create", { table_id: out.tableId, values: { [col(out, "Ghi")]: fixed("trước") } }),
        node("d1", "logic.delay", { mode: "duration", amount: 2, unit: "hour" }),
        node("c2", "data.row.create", { table_id: out.tableId, values: { [col(out, "Ghi")]: fixed("sau {c1.row_id}") } }),
      ],
      edges: [edge("t1", "c1"), edge("c1", "d1"), edge("d1", "c2")],
    });
    const row = await userA1("datahub.row.create", { table_id: m.tableId, data: { [col(m, "Tên")]: "A" } });
    void row;
    await settle();
    let [run] = await runsOf(userA1, a.id);
    expect(run.status).toBe("waiting");
    const waiting = await runRow(run.id);
    const dueIn = new Date(waiting.available_at).getTime() - Date.now();
    expect(dueIn).toBeGreaterThan(2 * 3600_000 - 60_000);
    expect(dueIn).toBeLessThan(2 * 3600_000 + 60_000);
    expect(await rowCount(userA1, out.tableId)).toBe(1);
    // not due: the queue leaves it alone
    expect(await processQueuedRuns(deps)).toBe(0);
    expect((await runRow(run.id)).status).toBe("waiting");
    // time passes
    await dueNow(run.id);
    expect(await processQueuedRuns(deps)).toBe(1);
    [run] = await runsOf(userA1, a.id);
    expect(run.status).toBe("succeeded");
    expect(await rowCount(userA1, out.tableId)).toBe(2);
    const d = await detail(userA1, run.id);
    expect(d.steps.map((s: Any) => [s.node_id, s.status])).toEqual([["t1", "succeeded"], ["c1", "succeeded"], ["d1", "succeeded"], ["c2", "succeeded"]]);
    expect(d.steps.find((s: Any) => s.node_id === "d1").output.waited_ms).toBe(2 * 3600_000);
    // the variable of a step before the wait is still there after it
    const rows = (await userA1("datahub.row.list", { table_id: out.tableId, limit: 10 })).items as Any[];
    const first = rows.find((r) => r.data[col(out, "Ghi")] === "trước")!;
    expect(rows.some((r) => r.data[col(out, "Ghi")] === `sau ${first.id}`)).toBe(true);
  });

  it("a flow published again while the run waits: the run goes on with the version it started with", async () => {
    const m = await makeTable(userA1, { columns: [{ name: "Tên", type: "text" }] });
    const out = await makeTable(userA1, { columns: [{ name: "Ghi", type: "text" }] });
    const flow = (text: string) => ({
      nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("d1", "logic.delay", { mode: "duration", amount: 1, unit: "day" }), node("c2", "data.row.create", { table_id: out.tableId, values: { [col(out, "Ghi")]: fixed(text) } })],
      edges: [edge("t1", "d1"), edge("d1", "c2")],
    });
    const a = await publish(userA1, flow("bản cũ"));
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await settle();
    const [run] = await runsOf(userA1, a.id);
    expect(run.status).toBe("waiting");
    const cur = await userA1("automation.automation.get", { id: a.id });
    const saved = await userA1("automation.draft.save", { id: a.id, etag: cur.draft_etag, flow: flow("bản mới") });
    await userA1("automation.automation.publish", { id: a.id, etag: saved.etag });
    await dueNow(run.id);
    await processQueuedRuns(deps);
    expect((await runsOf(userA1, a.id))[0].status).toBe("succeeded");
    const rows = (await userA1("datahub.row.list", { table_id: out.tableId, limit: 10 })).items as Any[];
    expect(rows.map((r) => r.data[col(out, "Ghi")])).toEqual(["bản cũ"]);
    // a row made after the publish runs the new version
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await settle();
    const second = (await runsOf(userA1, a.id))[1];
    expect(second.version).toBe(2);
  });

  it("'until' a date: in the past it does not wait; the total of one run is at most 30 days", async () => {
    const m = await makeTable(userA1, { columns: [{ name: "Tên", type: "text" }] });
    const past = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("d1", "logic.delay", { mode: "until", until: "2020-01-01" }), node("s1", "logic.set_variable", { variables: [{ name: "x", value: fixed(1) }] })], edges: [edge("t1", "d1"), edge("d1", "s1")] });
    const long = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("d1", "logic.delay", { mode: "duration", amount: 20, unit: "day" }), node("d2", "logic.delay", { mode: "duration", amount: 11, unit: "day" })], edges: [edge("t1", "d1"), edge("d1", "d2")] });
    const month = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("d1", "logic.delay", { mode: "duration", amount: 2, unit: "month" })], edges: [edge("t1", "d1")] });
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await settle();
    expect((await runsOf(userA1, past.id))[0].status).toBe("succeeded");
    const [l] = await runsOf(userA1, long.id);
    expect(l.status).toBe("waiting");
    await dueNow(l.id);
    await processQueuedRuns(deps);
    const l2 = (await runsOf(userA1, long.id))[0];
    expect(l2.status).toBe("failed");
    expect((await detail(userA1, l2.id)).steps.find((s: Any) => s.node_id === "d2").error.code).toBe("delay_too_long");
    expect((await detail(userA1, (await runsOf(userA1, month.id))[0].id)).status).toBe("failed");
  });

  it("a run that waits can be cancelled; a paused automation does not go on after the wait", async () => {
    const m = await makeTable(userA1, { columns: [{ name: "Tên", type: "text" }] });
    const a = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("d1", "logic.delay", { mode: "duration", amount: 1, unit: "hour" }), node("s1", "logic.set_variable", { variables: [{ name: "x", value: fixed(1) }] })], edges: [edge("t1", "d1"), edge("d1", "s1")] });
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await settle();
    const runs = await runsOf(userA1, a.id);
    expect(runs.map((r) => r.status)).toEqual(["waiting", "waiting"]);
    await userA1("automation.run.cancel", { id: runs[0].id });
    await userA1("automation.automation.set_status", { id: a.id, status: "paused" });
    await dueNow(runs[0].id);
    await dueNow(runs[1].id);
    await processQueuedRuns(deps);
    expect((await runsOf(userA1, a.id)).map((r) => r.status)).toEqual(["cancelled", "cancelled"]);
  });
});

describe("Lặp", () => {
  it("walks the body once per element with {loop.item}, then 'Xong'; each step is stored with its iteration", async () => {
    const src = await makeTable(userA1, { columns: [{ name: "Tên", type: "text" }] });
    const out = await makeTable(userA1, { columns: [{ name: "Ghi", type: "text" }] });
    const trg = await makeTable(userA1, { columns: [{ name: "Kích", type: "text" }] });
    for (const n of ["Một", "Hai", "Ba"]) await userA1("datahub.row.create", { table_id: src.tableId, data: { [col(src, "Tên")]: n } });
    const a = await publish(userA1, {
      nodes: [
        node("t1", "trigger.row.created", { table_id: trg.tableId }),
        node("f1", "data.row.find_many", { table_id: src.tableId, limit: 50 }),
        node("lp", "logic.loop", { source: "list", list: "{f1.rows}" }),
        node("c1", "data.row.create", { table_id: out.tableId, values: { [col(out, "Ghi")]: fixed("{lp.index}/{lp.total}: {lp.item.row.${K}}") } }),
        node("s1", "logic.set_variable", { variables: [{ name: "fin", value: fixed("xong {lp.total}") }] }),
      ].map((n) => JSON.parse(JSON.stringify(n).replace("${K}", col(src, "Tên")))),
      edges: [edge("t1", "f1"), edge("f1", "lp"), edge("lp", "c1", "body"), edge("lp", "s1", "done")],
    });
    await userA1("datahub.row.create", { table_id: trg.tableId, data: {} });
    await settle();
    const [run] = await runsOf(userA1, a.id);
    expect(run.status).toBe("succeeded");
    const rows = ((await userA1("datahub.row.list", { table_id: out.tableId, limit: 20 })).items as Any[]).map((r) => r.data[col(out, "Ghi")]).sort();
    expect(rows).toEqual(["0/3: Một", "1/3: Hai", "2/3: Ba"].sort());
    const d = await detail(userA1, run.id);
    const body = d.steps.filter((s: Any) => s.node_id === "c1");
    expect(body).toHaveLength(3);
    expect(body.map((s: Any) => s.iteration).sort()).toEqual([1, 2, 3]);
    expect(d.steps.find((s: Any) => s.node_id === "s1").output).toEqual({ fin: "xong 3" });
    // "Xong" comes after the last element
    const order = d.steps.map((s: Any) => s.node_id);
    expect(order.lastIndexOf("c1")).toBeLessThan(order.indexOf("s1"));
  });

  it("an empty list goes straight to 'Xong'; a number of times works; more than 500 fails; something that is not a list fails", async () => {
    const trg = await makeTable(userA1, { columns: [{ name: "Kích", type: "text" }] });
    const empty = await makeTable(userA1, { columns: [{ name: "Tên", type: "text" }] });
    const mk = (loop: Record<string, unknown>) => publish(userA1, {
      nodes: [node("t1", "trigger.row.created", { table_id: trg.tableId }), node("f1", "data.row.find_many", { table_id: empty.tableId, limit: 5 }), node("lp", "logic.loop", loop), node("b1", "logic.set_variable", { variables: [{ name: "i", value: fixed("{lp.index}") }] }), node("d1", "logic.set_variable", { variables: [{ name: "done", value: fixed("{lp.total}") }] })],
      edges: [edge("t1", "f1"), edge("f1", "lp"), edge("lp", "b1", "body"), edge("lp", "d1", "done")],
    });
    const none = await mk({ source: "list", list: "{f1.rows}" });
    const five = await mk({ source: "count", count: 5 });
    const big = await mk({ source: "count", count: 500 });
    const bad = await mk({ source: "list", list: "{f1.count}" });
    await userA1("datahub.row.create", { table_id: trg.tableId, data: {} });
    await settle();
    const dNone = await detail(userA1, (await runsOf(userA1, none.id))[0].id);
    expect(dNone.status).toBe("succeeded");
    expect(dNone.steps.some((s: Any) => s.node_id === "b1")).toBe(false);
    expect(dNone.steps.find((s: Any) => s.node_id === "d1").output).toEqual({ done: 0 });
    const dFive = await detail(userA1, (await runsOf(userA1, five.id))[0].id);
    expect(dFive.steps.filter((s: Any) => s.node_id === "b1").map((s: Any) => s.output.i)).toEqual([0, 1, 2, 3, 4]);
    expect((await detail(userA1, (await runsOf(userA1, big.id))[0].id)).status).toBe("succeeded");
    const dBad = await detail(userA1, (await runsOf(userA1, bad.id))[0].id);
    expect(dBad.status).toBe("failed");
    expect(dBad.steps.find((s: Any) => s.node_id === "lp").error.code).toBe("invalid_list");
    // 501 is refused by the config itself
    const e = await fails(userA1("automation.automation.create", { kind: "personal", name: "501", flow: { nodes: [node("t1", "trigger.manual"), node("lp", "logic.loop", { source: "count", count: 501 })], edges: [edge("t1", "lp")] } }).then((x: Any) => userA1("automation.automation.publish", { id: x.id, etag: x.draft_etag })));
    expect(e.code).toBe("validation_error");
  });

  it("a list of more than 500 elements fails the loop step", async () => {
    const trg = await makeTable(userA1, { columns: [{ name: "Kích", type: "text" }] });
    const a = await publish(userA1, {
      nodes: [node("t1", "trigger.row.created", { table_id: trg.tableId }), node("j1", "code.js", { code: "return Array.from({ length: 501 }, (_, i) => i);", inputs: [] }), node("lp", "logic.loop", { source: "list", list: "{j1.result}" })],
      edges: [edge("t1", "j1"), edge("j1", "lp")],
    });
    await userA1("datahub.row.create", { table_id: trg.tableId, data: {} });
    await settle();
    const d = await detail(userA1, (await runsOf(userA1, a.id))[0].id);
    expect(d.steps.find((s: Any) => s.node_id === "lp").error.code).toBe("too_many_items");
  });

  it("a loop inside a loop numbers the iterations apart", async () => {
    const trg = await makeTable(userA1, { columns: [{ name: "Kích", type: "text" }] });
    const a = await publish(userA1, {
      nodes: [node("t1", "trigger.row.created", { table_id: trg.tableId }), node("o", "logic.loop", { source: "count", count: 2 }), node("i", "logic.loop", { source: "count", count: 3 }), node("s", "logic.set_variable", { variables: [{ name: "p", value: fixed("{o.index}-{i.index}") }] })],
      edges: [edge("t1", "o"), edge("o", "i", "body"), edge("i", "s", "body")],
    });
    await userA1("datahub.row.create", { table_id: trg.tableId, data: {} });
    await settle();
    const d = await detail(userA1, (await runsOf(userA1, a.id))[0].id);
    expect(d.status).toBe("succeeded");
    const inner = d.steps.filter((s: Any) => s.node_id === "s");
    expect(inner.map((s: Any) => s.output.p)).toEqual(["0-0", "0-1", "0-2", "1-0", "1-1", "1-2"]);
    expect(new Set(inner.map((s: Any) => s.iteration)).size).toBe(6);
  });

  it("a delay inside a loop: the run waits at each element and in the end nothing is done twice", async () => {
    const trg = await makeTable(userA1, { columns: [{ name: "Kích", type: "text" }] });
    const out = await makeTable(userA1, { columns: [{ name: "Ghi", type: "text" }] });
    const a = await publish(userA1, {
      nodes: [node("t1", "trigger.row.created", { table_id: trg.tableId }), node("lp", "logic.loop", { source: "count", count: 3 }), node("d1", "logic.delay", { mode: "duration", amount: 5, unit: "minute" }), node("c1", "data.row.create", { table_id: out.tableId, values: { [col(out, "Ghi")]: fixed("lần {lp.index}") } })],
      edges: [edge("t1", "lp"), edge("lp", "d1", "body"), edge("d1", "c1")],
    });
    await userA1("datahub.row.create", { table_id: trg.tableId, data: {} });
    await settle();
    for (let round = 0; round < 3; round++) {
      const [r] = await runsOf(userA1, a.id);
      expect(r.status).toBe("waiting");
      expect(await rowCount(userA1, out.tableId)).toBe(round);
      await dueNow(r.id);
      await processQueuedRuns(deps);
    }
    const [r] = await runsOf(userA1, a.id);
    expect(r.status).toBe("succeeded");
    const rows = ((await userA1("datahub.row.list", { table_id: out.tableId, limit: 20 })).items as Any[]).map((x) => x.data[col(out, "Ghi")]).sort();
    expect(rows).toEqual(["lần 0", "lần 1", "lần 2"]);
    const d = await detail(userA1, r.id);
    expect(d.steps.filter((s: Any) => s.node_id === "d1")).toHaveLength(3);
  });
});

describe("Workhub steps", () => {
  it("'Tạo việc' writes the description; 'Đổi trạng thái' knows every state the commands have", async () => {
    const trg = await makeTable(userA1, { columns: [{ name: "Kích", type: "text" }] });
    const list = await userA1("workspace.list.create", { name: `List ${Math.random().toString(36).slice(2, 8)}`, kind: "personal" });
    const a = await publish(userA1, {
      nodes: [node("t1", "trigger.row.created", { table_id: trg.tableId }), node("k1", "task.create", { title: "Việc có mô tả", description: "Gọi khách lúc {t1.row_id}", list_id: list.id, assignee_id: org.userA1.id })],
      edges: [edge("t1", "k1")],
    });
    const row = await userA1("datahub.row.create", { table_id: trg.tableId, data: {} });
    await settle();
    const d = await detail(userA1, (await runsOf(userA1, a.id))[0].id);
    expect(d.status).toBe("succeeded");
    const taskId = d.steps.find((s: Any) => s.node_id === "k1").output.task_id as string;
    const got = (await userA1("workspace.task.get", { id: taskId })) as Any;
    expect(JSON.stringify(got)).toContain(`Gọi khách lúc ${row.id}`);

    const mk = async (status: string) => {
      const task = (await userA1("workspace.task.create", { name: `Việc ${status}`, assignee_id: org.userA1.id })) as Any;
      return { task, status };
    };
    const cases = await Promise.all(["doing", "done", "cancelled", "wont_do"].map(mk));
    // one table for each automation: a row made for one must not fire the others (they would change the same tasks again)
    for (const c of cases) {
      const own = await makeTable(userA1, { columns: [{ name: "Kích", type: "text" }] });
      const f = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: own.tableId }), node("s1", "task.set_status", { task_id: c.task.id, status: c.status, ...(c.status === "cancelled" ? { reason: "Khách huỷ" } : {}) })], edges: [edge("t1", "s1")] });
      await userA1("datahub.row.create", { table_id: own.tableId, data: {} });
      await settle();
      expect((await detail(userA1, (await runsOf(userA1, f.id))[0].id)).status, c.status).toBe("succeeded");
      const now = (await userA1("workspace.task.get", { id: c.task.id })) as Any;
      expect(now.status ?? now.task?.status, c.status).toBe(c.status === "cancelled" ? "cancelled" : c.status === "wont_do" ? "wont_do" : c.status);
    }
    // reopen brings the done one back; a name that does not exist fails with the list of the ones that do
    const done = cases.find((c) => c.status === "done")!;
    const tbRe = await makeTable(userA1, { columns: [{ name: "Kích", type: "text" }] });
    const tbBad = await makeTable(userA1, { columns: [{ name: "Kích", type: "text" }] });
    const reA = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: tbRe.tableId }), node("s1", "task.set_status", { task_id: done.task.id, status: "reopen" })], edges: [edge("t1", "s1")] });
    const bad = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: tbBad.tableId }), node("s1", "task.set_status", { task_id: done.task.id, status: "xyz" })], edges: [edge("t1", "s1")] });
    await userA1("datahub.row.create", { table_id: tbRe.tableId, data: {} });
    await userA1("datahub.row.create", { table_id: tbBad.tableId, data: {} });
    await settle();
    const reRun = (await runsOf(userA1, reA.id))[0];
    expect(reRun?.status, JSON.stringify(reRun && (await detail(userA1, reRun.id)).steps)).toBe("succeeded");
    expect(((await userA1("workspace.task.get", { id: done.task.id })) as Any).status).toBe("doing");
    const dBad = await detail(userA1, (await runsOf(userA1, bad.id))[0].id);
    expect(dBad.steps.find((s: Any) => s.node_id === "s1").error.message).toContain("wont_do");
  });

  it("'Áp mẫu' hands the tasks nobody was given to the chosen person and tells them once", async () => {
    const dt = await makeTable(mgrA, { columns: [{ name: "Tên", type: "text" }] });
    const src = await mgrA("workspace.list.create", { name: `Mẫu ${Math.random().toString(36).slice(2, 8)}`, kind: "personal" });
    await mgrA("workspace.task.create", { name: "Gốc", list_id: src.id, assignee_id: org.mgrA.id, due_date: "2099-01-10" });
    const tpl = (await mgrA("workspace.template.save", { list_id: src.id, name: `Bàn giao ${Math.random().toString(36).slice(2, 8)}` })) as Any;
    await mgrA("workspace.template.update", { id: tpl.id, tasks: [{ name: "Gửi hợp đồng", assignee: null, due_offset: 1 }, { name: "Gọi lại", assignee: null, due_offset: 2 }] });
    const a = await publish(mgrA, {
      nodes: [node("t1", "trigger.row.created", { table_id: dt.tableId }), node("k1", "task.apply_template", { template_id: tpl.id, row_table_id: dt.tableId, row_id: "{t1.row_id}", assignee_id: org.userA1.id })],
      edges: [edge("t1", "k1")],
    });
    const row = await mgrA("datahub.row.create", { table_id: dt.tableId, data: {} });
    await settle();
    const d = await detail(mgrA, (await runsOf(mgrA, a.id))[0].id);
    expect(d.status).toBe("succeeded");
    const mine = ((await userA1("workspace.task.list", { assignee_id: org.userA1.id, limit: 100 })) as Any).items.map((x: Any) => x.name);
    expect(mine).toEqual(expect.arrayContaining(["Gửi hợp đồng", "Gọi lại"]));
    const note = ((await userA1("notification.list", { limit: 100 })) as Any).items.filter((n: Any) => n.type === "automation.message" && n.title === "Bạn có 2 việc mới");
    expect(note).toHaveLength(1);
    void row;
  });
});
