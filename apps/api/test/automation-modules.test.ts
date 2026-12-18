import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { processQueuedRuns, runDateOffsetTick, type RunnerDeps } from "../src/modules/automation";
import { fillToken, resetSpamState } from "../src/modules/form";
import { as, drainOutbox, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/* eslint-disable @typescript-eslint/no-explicit-any */
/** 13B-2: the triggers of Form, Workhub and "Trước hoặc sau ngày đã chọn" (design module13 5). Invented data only. */
let t: TestApp;
let org: Org;
type Who = ReturnType<typeof as>;
let userA1: Who, userA2: Who, admin: Who;
let deps: RunnerDeps;

const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, label: id, config });
const edge = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });
const fixed = (value: unknown) => ({ mode: "fixed", value });

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2]) await unlimit(t, p.id);
  userA1 = as(t, org.userA1.id);
  userA2 = as(t, org.userA2.id);
  admin = as(t, org.admin.id);
  deps = { db: t.c.db.db, executor: t.c.executor, registry: t.c.registry, logger: t.c.logger, retryBaseMs: 1 };
  const cur = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === "automation.max_personal");
  await admin("system.setting.set", { key: "automation.max_personal", value: 200, ...(cur ? { version: cur.version } : {}) });
}, 120_000);
afterAll(async () => {
  await t.close();
});

async function settle(): Promise<void> {
  await drainOutbox(t);
  await processQueuedRuns(deps);
  await drainOutbox(t);
  await processQueuedRuns(deps);
}
async function publish(who: Who, flow: unknown) {
  const a = await who("automation.automation.create", { kind: "personal", name: `M ${Math.random().toString(36).slice(2, 8)}`, flow });
  await who("automation.automation.publish", { id: a.id, etag: a.draft_etag });
  return a as any;
}
const runsOf = async (who: Who, id: string) => ((await who("automation.run.list", { automation_id: id, limit: 50, include_no_match: "true" })).items as any[]).reverse();
const detail = (who: Who, id: string) => who("automation.run.get", { id }) as Promise<any>;
const outOf = async (who: Who, runId: string, nodeId: string) => (await detail(who, runId)).steps.find((s: any) => s.node_id === nodeId).output;

/** A log table and a flow "trigger → write one line into the log" (the line is the text template). */
async function logged(who: Who, trigger: [string, Record<string, unknown>], line: string) {
  const log = await makeTable(who, { columns: [{ name: "Ghi", type: "text" }] });
  const ghi = log.cols["Ghi"]!.key;
  const a = await publish(who, { nodes: [node("t1", trigger[0], trigger[1]), node("c1", "data.row.create", { table_id: log.tableId, values: { [ghi]: fixed(line) } })], edges: [edge("t1", "c1")] });
  const lines = async () => ((await who("datahub.row.list", { table_id: log.tableId, limit: 100 })).items as any[]).map((r) => r.data[ghi] as string);
  return { a, lines, log };
}

describe("trigger.form.submitted", () => {
  const q = (id: string, input: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input, label: `Câu ${id}`, ...extra });
  async function publishedForm(access?: string) {
    const dh = await userA1("datahub.datahub.create", { name: `DH ${randomUUID().slice(0, 8)}` });
    const f = await userA1("form.form.create", { name: `Form ${randomUUID().slice(0, 6)}`, datahub_id: dh.id });
    await userA1("form.form.save_draft", { form_id: f.id, config: { schema: "soe-form/1", title: "F", description: "", appearance: {}, blocks: [q("n", "number", { label: "Tuổi" }), q("t", "text", { label: "Tên" })] } });
    await userA1("form.question.create_columns", { form_id: f.id });
    await userA1("form.form.publish", { form_id: f.id });
    if (access) await userA1("form.form.update", { form_id: f.id, access });
    return f as any;
  }
  const submitPublic = (code: string, answers: Record<string, unknown>) =>
    t.c.executor.execute("form.public.submit", { code, answers, attempt_id: randomUUID(), fill_token: fillToken(t.c.config.AUTH_SECRET, code, Date.now() - 10_000) }, { actor: null, requestId: randomUUID(), client: { via: "web", ip: "10.0.0.7", userAgent: "vitest" } }).then((r) => r.result as any);

  it("starts for an internal submit and for a public one (no submitter), once per response, and carries the answers", async () => {
    resetSpamState();
    const f = await publishedForm();
    const x = await logged(userA1, ["trigger.form.submitted", { form_id: f.id }], "phiếu {t1.response_id} {t1.table_id}");
    const att = randomUUID();
    const r1 = await userA2("form.response.submit", { code: f.code, answers: { n: 30, t: "An" }, attempt_id: att });
    await userA2("form.response.submit", { code: f.code, answers: { n: 30, t: "An" }, attempt_id: att }); // the same attempt: a replay, no second event
    await settle();
    let runs = await runsOf(userA1, x.a.id);
    expect(runs.map((r) => r.status)).toEqual(["succeeded"]);
    const out = await outOf(userA1, runs[0].id, "t1");
    expect(out).toMatchObject({ form_id: f.id, submitter_id: org.userA2.id, table_id: f.table_id });
    expect(Object.values(out.answers)).toContain("An");
    expect((await x.lines())[0]).toBe(`phiếu ${out.response_id} ${f.table_id}`);
    expect(r1).toBeTruthy();
    // a public form: the same trigger, the submitter empty
    const pub = await publishedForm("public");
    const y = await logged(userA1, ["trigger.form.submitted", { form_id: pub.id }], "công khai {t1.response_id}");
    await submitPublic(pub.code, { n: 41, t: "Bình" });
    await settle();
    runs = await runsOf(userA1, y.a.id);
    expect(runs.map((r) => r.status)).toEqual(["succeeded"]);
    expect((await outOf(userA1, runs[0].id, "t1")).submitter_id ?? null).toBeNull();
    // another form does not start the first automation
    expect(await runsOf(userA1, x.a.id)).toHaveLength(1);
  });
});

describe("trigger.task.*", () => {
  it("starts on created, on a change of status and on a decision; a private task is skipped", async () => {
    const created = await logged(userA1, ["trigger.task.created", {}], "mới {t1.title} {t1.status}");
    const changed = await logged(userA1, ["trigger.task.status_changed", { to_status: "review" }], "đổi {t1.title} {t1.previous_status}");
    const decided = await logged(userA1, ["trigger.task.decided", { decision: "approved" }], "duyệt {t1.title} {t1.decision}");
    const x = await userA1("workspace.task.create", { name: "Soạn báo giá M", assignee_id: org.userA2.id });
    await settle();
    expect(await created.lines()).toEqual(["mới Soạn báo giá M todo"]);
    await userA2("workspace.task.complete", { id: x.id });
    await settle();
    expect((await changed.lines()).some((l) => l.startsWith("đổi Soạn báo giá M"))).toBe(true);
    expect(await decided.lines()).toEqual([]);
    await userA1("workspace.task.approval.decide", { id: x.id, decision: "approve" });
    await settle();
    expect(await decided.lines()).toEqual(["duyệt Soạn báo giá M approved"]);
    // a task of its owner alone is private: no automation hears of it
    const own = await userA1("workspace.task.create", { name: "Việc riêng M", assignee_id: org.userA1.id });
    const is_private = ((await t.c.db.db.execute(sql`SELECT is_private FROM ws_tasks WHERE /*scope:system*/ id = ${own.id}::uuid`)).rows[0] as { is_private: boolean }).is_private;
    await settle();
    const names = await created.lines();
    expect(names.some((l) => l.includes("Việc riêng M"))).toBe(!is_private);
    expect(is_private).toBe(true);
  });
});

describe("trigger.date_offset", () => {
  it("fires once at the moment, not twice for a repeated tick, catches up within 24 hours and no further", async () => {
    const tb = await makeTable(userA1, { columns: [{ name: "Tên", type: "text" }, { name: "Hạn", type: "date" }] });
    const hanKey = tb.cols["Hạn"]!.key;
    const log = await makeTable(userA1, { columns: [{ name: "Ghi", type: "text" }] });
    const ghi = log.cols["Ghi"]!.key;
    const a = await publish(userA1, {
      nodes: [node("t1", "trigger.date_offset", { table_id: tb.tableId, column: "Hạn", direction: "before", amount: 1, unit: "day", at_time: "08:00" }), node("c1", "data.row.create", { table_id: log.tableId, values: { [ghi]: fixed(`tới mốc {t1.row.${tb.cols["Tên"]!.key}} {t1.due_at}`) } })],
      edges: [edge("t1", "c1")],
    });
    const lines = async () => ((await userA1("datahub.row.list", { table_id: log.tableId, limit: 100 })).items as any[]).map((r) => r.data[ghi] as string);
    await userA1("datahub.row.create", { table_id: tb.tableId, data: { [tb.cols["Tên"]!.key]: "Mốc A", [hanKey]: "2027-03-20" } });
    await userA1("datahub.row.create", { table_id: tb.tableId, data: { [tb.cols["Tên"]!.key]: "Mốc B", [hanKey]: "2027-03-25" } });
    const moment = Date.parse("2027-03-19T01:00:00Z"); // 08:00 in Vietnam, one day before 2027-03-20
    expect(await runDateOffsetTick(t.c.db.db, new Date(moment - 60_000))).toBe(0); // not yet
    expect(await runDateOffsetTick(t.c.db.db, new Date(moment + 60_000))).toBe(1);
    expect(await runDateOffsetTick(t.c.db.db, new Date(moment + 120_000))).toBe(0); // the same moment: no second run
    await settle();
    expect(await lines()).toHaveLength(1);
    expect((await lines())[0]).toContain("Mốc A");
    // the job was down 20 hours: the catch-up still fires B's moment (2027-03-24 08:00), 30 hours late it does not
    const b = Date.parse("2027-03-24T01:00:00Z");
    expect(await runDateOffsetTick(t.c.db.db, new Date(b + 30 * 3600_000))).toBe(0);
    expect(await runDateOffsetTick(t.c.db.db, new Date(b + 20 * 3600_000))).toBe(1);
    await settle();
    expect(await lines()).toHaveLength(2);
    expect((await runsOf(userA1, a.id)).map((r) => r.status)).toEqual(["succeeded", "succeeded"]);
    // a date moved later is a new moment: it fires again
    const rowB = ((await userA1("datahub.row.list", { table_id: tb.tableId, limit: 10 })).items as any[]).find((r) => r.data[tb.cols["Tên"]!.key] === "Mốc B");
    await userA1("datahub.row.update", { table_id: tb.tableId, row_id: rowB.id, version: rowB.version, data: { [hanKey]: "2027-03-26" } });
    expect(await runDateOffsetTick(t.c.db.db, new Date(Date.parse("2027-03-25T01:00:00Z") + 60_000))).toBe(1);
  });
});
