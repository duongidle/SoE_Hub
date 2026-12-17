import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { processQueuedRuns, type RunnerDeps } from "../src/modules/automation";
import { nodeDef } from "../src/modules/automation/node-catalog";
import { AUTOMATION_OPERATIONS, isOperationOfferedToAutomation, operationLabel } from "../src/modules/automation/policy";
import { eventSentence } from "../src/modules/automation/run-view";
import { sql } from "drizzle-orm";
import { as, drainOutbox, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** 13F-C: what the server now says in words so the web only prints it (catalog labels, step names, row title, event sentence, steps done, trigger, connection use, grouped attention). Invented data only. */
let t: TestApp;
let org: Org;
type Who = ReturnType<typeof as>;
let userA1: Who, userA2: Who;
let deps: RunnerDeps;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  userA1 = as(t, org.userA1.id);
  userA2 = as(t, org.userA2.id);
  await unlimit(t, org.userA1.id);
  await unlimit(t, org.userA2.id);
  deps = { db: t.c.db.db, executor: t.c.executor, registry: t.c.registry, logger: t.c.logger, retryBaseMs: 1 };
});
afterAll(async () => {
  await t.close();
});

const node = (id: string, type: string, config: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id, type, label: id, config, ...extra });
const edge = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });
const fixed = (value: unknown) => ({ mode: "fixed", value });
async function settle(): Promise<void> {
  for (let i = 0; i < 12; i++) {
    await drainOutbox(t);
    if ((await processQueuedRuns(deps)) === 0) {
      await drainOutbox(t);
      if ((await processQueuedRuns(deps)) === 0) break;
    }
  }
}
const table = (who: Who) => makeTable(who, { columns: [{ name: "Tên", type: "text" }, { name: "Ghi chú", type: "text" }] });
async function publish(who: Who, flow: unknown, name = `A ${randomUUID().slice(0, 6)}`) {
  const a = await who("automation.automation.create", { kind: "personal", name, flow });
  await who("automation.automation.publish", { id: a.id, etag: a.draft_etag });
  return a.id as string;
}
const runsOf = async (who: Who, automation_id: string) => (await who("automation.run.list", { automation_id, limit: 200 })).items as { id: string; status: string; reason: string | null; event_text: string; event_subject: string | null; steps_done: number; steps_total: number }[];

describe("words from the server (13F-C 1)", () => {
  it("the catalog names groups for people and gives every operation a label and a menu name", async () => {
    const c = await userA1("automation.node_catalog.list", {});
    const g = Object.fromEntries((c.groups as { key: string; label: string }[]).map((x) => [x.key, x.label]));
    expect(g.trigger).toBe("Kích hoạt");
    expect(g.logic).toBe("Điều kiện và lặp");
    expect(g.code).toBe("Mã JavaScript");
    const ops = c.operations as { name: string; label: string; group: string; group_label: string }[];
    expect(ops.length).toBeGreaterThan(20);
    expect(ops.length).toBeLessThan(60);
    for (const o of ops) {
      expect(o.label.length).toBeGreaterThan(0);
      expect(o.label.length).toBeLessThanOrEqual(70);
      expect(o.group_label.length).toBeGreaterThan(0);
    }
    expect(ops.find((o) => o.name === "workspace.task.get")!.group_label).toBe("Workspace");
    // 13J-D: the app of an operation is the group of the step kinds when it is the same thing (Workspace = Workhub), else its own menu.
    const apps = ops as unknown as { name: string; app: string; app_label: string }[];
    expect(apps.find((o) => o.name === "workspace.task.get")).toMatchObject({ app: "workhub", app_label: "Workhub" });
    for (const o of apps) { expect(o.app.length).toBeGreaterThan(0); expect(o.app_label.length).toBeGreaterThan(0); }
    expect(new Set(apps.map((o) => o.app))).toContain("knowledge");
  });

  it("a step that calls an operation takes a name of two parts too (review.queue) and refuses a bare word", () => {
    const cfg = nodeDef("operation.call")!.config;
    expect(cfg.safeParse({ operation: "review.queue" }).success).toBe(true);
    expect(cfg.safeParse({ operation: "knowledge.article.save" }).success).toBe(true);
    expect(cfg.safeParse({ operation: "queue" }).success).toBe(false);
  });

  it("13J-E: only the listed operations are offered, labelled by the list; the list names only operations that exist and pass the hard rules", async () => {
    const c = await userA1("automation.node_catalog.list", { operation: "datahub.column.update" });
    const ops = c.operations as { name: string; label: string }[];
    const names = ops.map((o) => o.name);
    expect(names).not.toContain("datahub.column.update");
    expect(names).not.toContain("workspace.list.kind.set");
    expect(names).not.toContain("workspace.task.create"); // the step kind "Tạo việc" does it
    expect(c.operation_detail).toBeNull();
    expect(ops.find((o) => o.name === "workspace.task.get")!.label).toBe(AUTOMATION_OPERATIONS["workspace.task.get"]);
    for (const n of Object.keys(AUTOMATION_OPERATIONS)) {
      expect(t.c.registry.get(n), n).toBeTruthy();
      expect(isOperationOfferedToAutomation(t.c.registry.get(n)).allowed, n).toBe(true);
      expect(names, n).toContain(n);
    }
  });

  it("13J-E: publish check refuses an operation outside the list, and the step refuses it again at run time", async () => {
    const tb = await table(userA1);
    const flow = (operation: string) => ({ nodes: [node("t1", "trigger.row.created", { table_id: tb.tableId }), node("n1", "operation.call", { operation, input: {} })], edges: [edge("t1", "n1")] });
    const aid = await publish(userA1, flow("workspace.task.list"));
    const bad = await userA1("automation.automation.create", { kind: "personal", name: `F ${randomUUID().slice(0, 6)}`, flow: flow("workspace.list.kind.set") });
    const check = await userA1("automation.automation.publish_check", { id: bad.id });
    expect(JSON.stringify(check)).toContain("không còn dùng trong automation");
        // The flow stored before the list (behind the check): the step stops, with the same sentence.
    await t.c.db.db.execute(sql`UPDATE automation_versions SET flow = jsonb_set(flow, '{nodes,1,config,operation}', '"workspace.list.kind.set"') WHERE /*scope:system*/ automation_id = ${aid}::uuid`);
    await userA1("datahub.row.create", { table_id: tb.tableId, data: {} });
    await settle();
    const runs = (await userA1("automation.run.list", { automation_id: aid, limit: 20 })).items as { id: string; status: string }[];
    const d = await userA1("automation.run.get", { id: runs[0]!.id });
    expect(runs[0]!.status).toBe("failed");
    expect(JSON.stringify(d)).toContain("automation_forbidden");
  });

  it("operationLabel takes the first clause of the summary", () => {
    expect(operationLabel("Sửa biểu đồ (gửi lại cả JSON mới và `version` đang thấy). Chỉ chủ datahub.")).toBe("Sửa biểu đồ");
    expect(operationLabel("Danh mục kiểu cột và cấu hình mặc định của từng kiểu.")).toBe("Danh mục kiểu cột và cấu hình mặc định của từng kiểu");
    expect(operationLabel("Nhật ký hệ thống: lọc và phân trang.")).toBe("Nhật ký hệ thống");
    expect(operationLabel("x".repeat(100)).length).toBeLessThanOrEqual(70);
  });
});

describe("check messages in Vietnamese (13F-C)", () => {
  it("a step with nothing filled says so in words, never in zod's English", async () => {
    const a = await userA1("automation.automation.create", { kind: "personal", name: "Chưa điền", flow: { nodes: [node("t1", "trigger.manual", {}), node("n1", "notify.send", {})], edges: [edge("t1", "n1")] } });
    const c = await userA1("automation.automation.publish_check", { id: a.id });
    const msgs = (c.issues as { message: string }[]).map((x) => x.message);
    expect(msgs.length).toBeGreaterThan(0);
    for (const m of msgs) expect(m).not.toMatch(/Invalid|expected|received|Too small/);
    expect(msgs).toContain("Chưa điền");
    const reasons = (c.issues as { reason?: string }[]).map((x) => x.reason);
    expect(reasons).toContain("blank");
  });
});

describe("a run in words (13F-C 2, 3, 6)", () => {
  it("names the failed step by its type when it has no name, the row by its title, and counts the steps", async () => {
    const m = await table(userA1);
    const theirs = await table(userA2);
    const ten = m.cols["Tên"]!.key;
    const ok = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("n1", "logic.set_variable", { variables: [{ name: "x", value: fixed("1") }] })], edges: [edge("t1", "n1")] });
    const bad = await publish(userA1, {
      nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("n9", "data.row.create", { table_id: theirs.tableId, values: { [theirs.cols["Tên"]!.key]: fixed("lén") } }, { label: "" })],
      edges: [edge("t1", "n9")],
    });
    await userA1("datahub.row.create", { table_id: m.tableId, data: { [ten]: "ACME" } });
    await settle();
    const [good] = await runsOf(userA1, ok);
    expect(good!.status).toBe("succeeded");
    expect(good!.event_text).toBe("Dòng ACME được thêm");
    expect(good!.event_subject).toBe("ACME");
    expect(good!.steps_done).toBe(2);
    expect(good!.steps_total).toBe(2);
    const [fail] = await runsOf(userA1, bad);
    expect(fail!.status).toBe("failed");
    expect(fail!.reason).toMatch(/^Bước "Thêm dòng" lỗi/);
    expect(fail!.reason).not.toContain("n9");
    expect(fail!.steps_done).toBe(1);
    expect(fail!.steps_total).toBe(2);
    const d = await userA1("automation.run.get", { id: good!.id });
    expect(d.event_text).toBe("Dòng ACME được thêm");
    const out = d.steps.find((s: { node_id: string }) => s.node_id === "t1").output;
    expect(out.row_title).toBe("ACME");
  });

  it("the sentence of every kind of trigger, with and without a name", () => {
    const at = new Date("2026-12-12T02:12:00Z");
    expect(eventSentence({ kind: "row.created" }, null, at).text).toBe("Có dòng mới");
    expect(eventSentence({ kind: "row.deleted" }, "ACME", at).text).toBe("Dòng ACME bị xoá");
    expect(eventSentence({ kind: "webhook" }, null, at).text).toBe("Webhook lúc 09:12 ngày 12/12");
    expect(eventSentence({ kind: "schedule", scheduled_at: "2026-12-12T08:30" }, null, at).text).toBe("Theo lịch lúc 08:30 ngày 12/12");
    expect(eventSentence({ kind: "manual" }, "ACME", at).text).toBe("Chạy tay trên dòng ACME");
    expect(eventSentence({ kind: "deal.status_changed" }, "ACME", at)).toEqual({ text: "Deal ACME đổi trạng thái", subject: "ACME" });
  });
});

describe("list and connections (13F-C 4, 5)", () => {
  it("a template says which trigger it starts with", async () => {
    const items = (await userA1("automation.template.list", {})).items as { key: string; trigger_type: string | null }[];
    expect(items.find((x) => x.key === "row_created_notify")!.trigger_type).toBe("trigger.row.created");
    for (const x of items) expect(x.trigger_type).toMatch(/^trigger\./);
  });

  it("the summary carries the trigger of the running version, or of the draft before publishing", async () => {
    const m = await table(userA1);
    const draft = await userA1("automation.automation.create", { kind: "personal", name: "Chỉ nháp", flow: { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId })], edges: [] } });
    expect(draft.trigger).toEqual({ id: "t1", type: "trigger.row.created", label: "t1", config: { table_id: m.tableId } });
    const id = await publish(userA1, { nodes: [node("t1", "trigger.row.updated", { table_id: m.tableId }), node("n1", "logic.stop", {})], edges: [edge("t1", "n1")] });
    const row = (await userA1("automation.automation.list", { limit: 100 })).items.find((x: { id: string }) => x.id === id);
    expect(row.trigger.type).toBe("trigger.row.updated");
    expect(row.trigger.config.table_id).toBe(m.tableId);
  });

  it("the summary carries the last runs oldest first, and a failed step carries a fix hint (16/12/2026)", async () => {
    const mine = await table(userA1);
    const theirs = await table(userA2);
    const id = await publish(userA1, {
      nodes: [node("t1", "trigger.row.created", { table_id: mine.tableId }), node("n1", "data.row.create", { table_id: theirs.tableId, values: { [theirs.cols["Tên"]!.key]: fixed("lén") } })],
      edges: [edge("t1", "n1")],
    });
    const summary = async () => (await userA1("automation.automation.list", { limit: 100 })).items.find((x: { id: string }) => x.id === id) as { recent_runs: string[]; fail_streak: number };
    expect((await summary()).recent_runs).toEqual([]);
    for (let i = 0; i < 2; i++) await userA1("datahub.row.create", { table_id: mine.tableId, data: {} });
    await settle();
    expect((await summary()).recent_runs).toEqual(["failed", "failed"]);
    expect((await summary()).fail_streak).toBe(2);
    const [run] = await runsOf(userA1, id);
    const got = await userA1("automation.run.get", { id: run!.id });
    const steps = got.steps as { node_id: string; status: string; hint: { text: string; action: string } | null }[];
    expect(steps.find((s) => s.node_id === "t1")!.hint).toBeNull();
    const bad = steps.find((s) => s.status === "failed")!;
    expect(bad.hint?.text.length).toBeGreaterThan(10);
    expect(bad.hint?.action).toBe("setup"); // another person's table reads as "not found" (design: never tell that it exists)
  });

  it("a connection says how many automations use it and when it was made", async () => {
    const c = await userA1("automation.connection.create", { kind: "personal", name: "Khoá đếm", auth_kind: "bearer", secret: "s" });
    expect(c.used_by).toBe(0);
    expect(typeof c.created_at).toBe("string");
    const m = await table(userA1);
    for (let i = 0; i < 2; i++) {
      await userA1("automation.automation.create", { kind: "personal", name: `Dùng khoá ${i}`, flow: { nodes: [node("t1", "trigger.row.created", { table_id: m.tableId }), node("n1", "http.request", { method: "GET", url: "https://example.com", connection_id: c.id })], edges: [edge("t1", "n1")] } });
    }
    const list = (await userA1("automation.connection.list", {})).items as { id: string; used_by: number }[];
    expect(list.find((x) => x.id === c.id)!.used_by).toBe(2);
  });
});

describe("attention grouped (13F-C 7)", () => {
  it("failures of the same automation, step and error are one group with a count; many commands handle the whole group", async () => {
    const mine = await table(userA1);
    const theirs = await table(userA2);
    const id = await publish(userA1, {
      nodes: [node("t1", "trigger.row.created", { table_id: mine.tableId }), node("n1", "data.row.create", { table_id: theirs.tableId, values: { [theirs.cols["Tên"]!.key]: fixed("lén") } })],
      edges: [edge("t1", "n1")],
    });
    for (let i = 0; i < 3; i++) await userA1("datahub.row.create", { table_id: mine.tableId, data: {} });
    await settle();
    const runs = await runsOf(userA1, id);
    expect(runs.filter((r) => r.status === "failed")).toHaveLength(3);
    const att = await userA1("automation.attention.list", {});
    const mineGroups = (att.groups as { count: number; run_ids: string[]; latest: { id: string; automation_id: string }; step_name: string | null }[]).filter((g) => g.latest.automation_id === id);
    expect(mineGroups).toHaveLength(1);
    expect(mineGroups[0]!.count).toBe(3);
    expect(mineGroups[0]!.run_ids).toHaveLength(3);
    expect(mineGroups[0]!.latest.id).toBe(runs[0]!.id);
    expect(mineGroups[0]!.step_name).toBe("n1");
    expect((mineGroups[0] as unknown as { hint: { action: string } | null }).hint?.action).toBe("setup");

    // Retry the group: a succeeded run in the list is skipped, not an error.
    const okId = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: mine.tableId }), node("n1", "logic.stop", {})], edges: [edge("t1", "n1")] });
    await userA1("datahub.row.create", { table_id: mine.tableId, data: {} });
    await settle();
    const done = (await runsOf(userA1, okId)).find((r) => r.status === "succeeded")!;
    const r = await userA1("automation.run.retry_many", { ids: [...mineGroups[0]!.run_ids, done.id] });
    expect(r).toEqual({ retried: 3, skipped: 1 });

    const d = await userA1("automation.run.dismiss_many", { ids: [...mineGroups[0]!.run_ids, done.id] });
    expect(d).toEqual({ dismissed: 3, skipped: 1 });
    const after = await userA1("automation.attention.list", {});
    expect((after.groups as { run_ids: string[] }[]).flatMap((g) => g.run_ids).filter((x) => mineGroups[0]!.run_ids.includes(x))).toEqual([]);
  });

  it("another person cannot retry or dismiss runs they do not see", async () => {
    const mine = await table(userA1);
    const id = await publish(userA1, { nodes: [node("t1", "trigger.row.created", { table_id: mine.tableId }), node("n1", "logic.stop", {})], edges: [edge("t1", "n1")] });
    await userA1("datahub.row.create", { table_id: mine.tableId, data: {} });
    await settle();
    const [run] = await runsOf(userA1, id);
    expect(await userA2("automation.run.dismiss_many", { ids: [run!.id] })).toEqual({ dismissed: 0, skipped: 1 });
  });
});
