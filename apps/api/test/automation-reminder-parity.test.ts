import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { ensureTreeSamples, processQueuedRuns, runDateOffsetTick, type RunnerDeps } from "../src/modules/automation";
import { runDueRules } from "../src/modules/deal/due";
import { BUILTIN_DEFAULT_SET, ensureTreeTemplates } from "../src/modules/deal";
import { workerEmit } from "../src/modules/datahub/template-sync";
import { as, drainOutbox, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { NOTIFICATION_TYPES } from "../src/modules/notification";

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * 13C-A: the two running sample automations of a tree send the same as the old due rules (recipients, number of notices, text, the "Cần xử lý" button, grouping over 50), and
 * the sample "Deal đóng" runs whole. The old rule is run on the same data for the comparison. Invented data only.
 */
let t: TestApp;
let org: Org;
type Who = ReturnType<typeof as>;
let mgrA: Who, admin: Who;
let deps: RunnerDeps;
const tables: Record<string, string> = {};

/** The same call, but a refusal says why in the test log (the message alone is "Dữ liệu gửi lên không hợp lệ."). */
const said = (who: Who): Who =>
  (async (name: string, input?: Record<string, unknown>) => {
    try {
      return await who(name, input);
    } catch (e: any) {
      console.error("REFUSED", name, JSON.stringify(e.details));
      throw e;
    }
  }) as Who;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.mgrA, org.mgrB]) await unlimit(t, p.id);
  mgrA = said(as(t, org.mgrA.id));
  admin = as(t, org.admin.id);
  deps = { db: t.c.db.db, executor: t.c.executor, registry: t.c.registry, logger: t.c.logger, retryBaseMs: 1 };
  const cur = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === "automation.max_personal");
  await admin("system.setting.set", { key: "automation.max_personal", value: 200, ...(cur ? { version: cur.version } : {}) });
  await ensureTreeTemplates(t.c.db.db, workerEmit(t.c.db.db), org.mgrA.id);
  await drainOutbox(t);
  const list = await mgrA("datahub.template.list");
  for (const d of BUILTIN_DEFAULT_SET) tables[d.name] = list.find((x: { name: string }) => x.name === d.name).master_table_id;
  await mgrA("datahub.row.create", { table_id: tables["Chính sách com"]!, data: { "Hiệu lực từ": "2026-01-01", "Nguồn lead": "ML", Level: "Level 1", Performance: "KPI", "Tỉ lệ": 0.2 } });
  await mgrA("datahub.row.create", { table_id: tables["Tham số com"]!, data: { "Hiệu lực từ": "2026-01-01", "Tên tham số": "Tỉ lệ SoE", "Giá trị": 0.5 } });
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
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+07:00`);
interface Note { user_id: string; title: string; body: string; link: string | null; action_state: string | null; object_type: string | null; object_id: string | null }
/** The notices of a type about companies whose name starts with `prefix`, in a form that does not depend on the type or the ids of the notice. */
async function notes(type: string, prefix: string): Promise<Note[]> {
  const rows = (await t.c.db.db.execute(sql`SELECT /*scope:system*/ user_id, title, body, link, action_state, object_type, object_id FROM notifications WHERE type = ${type} AND (title LIKE ${"%" + prefix + "%"} OR body LIKE ${"%" + prefix + "%"}) ORDER BY user_id, title`)).rows as unknown as Note[];
  return rows;
}
const shape = (n: Note) => ({ user: n.user_id, title: n.title, body: n.body, link: n.link, action: n.action_state, object: n.object_type === "deal_payment" ? n.object_id : null });
async function newDeal(who: Who, code: string, company: string, expected: string | null): Promise<string> {
  const r = await who("deal.upsert", { source: "bpm", external_id: code, data: { "Tên công ty": company, "Loại deal": "POD bán mới", "Start date": "2027-04-01", ...(expected ? { "Ngày dự kiến chốt": expected } : {}) }, participants: [{ email: org.userA1.email, role: "Leading", com_pct: 0.1, revenue_pct: 1 }] });
  await drainOutbox(t); // the roles of the people are computed after the write
  return r.deal_id as string;
}
const treeAutos = async () => ((await mgrA("automation.automation.list", { scope: "tree", limit: 100 })).items as any[]);
/** The sample automation tick of one day, then the old rule on the same day (its marker removed so the old rule runs): both leave notices of their own type. */
async function bothRun(day: string): Promise<void> {
  expect(await runDateOffsetTick(t.c.db.db, at(day, "08:40"))).toBeGreaterThan(0);
  await settle();
  await t.c.db.db.execute(sql`DELETE FROM system_settings WHERE key = 'automation.tree_samples:' || ${org.mgrA.id}`);
  expect(await runDueRules(t.c.db.db, at(day, "09:00"))).toBeGreaterThan(0);
  await drainOutbox(t);
}

describe("the sample reminders are the old reminders", () => {
  it("one instalment and one deal: same people, same number of notices, same text, same button, and the button goes when the money is confirmed", async () => {
    expect(await ensureTreeSamples(t.c.db.db, org.mgrA.id, at("2027-06-01", "09:00"))).toBe(8);
    const company = "Công ty Song Song";
    const deal = await newDeal(mgrA, "PAR-1", company, "2027-07-20");
    const pay = (await mgrA("payment.schedule", { deal_id: deal, payments: [{ amount: 10_000_000, due: "2027-07-20" }] })).payments[0].id as string;
    await drainOutbox(t);
    // 17/07 is three days before both dates; 27/07 is seven days after the instalment (the Leading and the Leader are told)
    for (const day of ["2027-07-17", "2027-07-27"]) await bothRun(day);
    const oldN = (await notes(NOTIFICATION_TYPES.dealDue, company)).map(shape);
    const newN = (await notes(NOTIFICATION_TYPES.automationMessage, company)).map(shape);
    expect(newN.length).toBeGreaterThanOrEqual(3);
    expect(newN).toEqual(oldN);
    // a Leader is among the recipients of the seven-day notice, and the instalment notices carry the button
    expect(newN.some((n) => n.user === org.leaderA.id)).toBe(true);
    expect(newN.filter((n) => n.action === "open").every((n) => n.object === pay)).toBe(true);
    expect(newN.filter((n) => n.action === "open").length).toBeGreaterThanOrEqual(2);
    expect(newN.filter((n) => n.title.startsWith("Deal ")).every((n) => n.action === null)).toBe(true);
    // the money comes: every open button about the instalment is settled, the old one and the new one
    await mgrA("payment.confirm", { received_on: "2027-07-28", receipt: { amount: 10_000_000 }, allocations: [{ payment_id: pay, amount: 10_000_000 }] });
    await drainOutbox(t);
    for (const type of [NOTIFICATION_TYPES.dealDue, NOTIFICATION_TYPES.automationMessage]) {
      const left = (await notes(type, company)).filter((n) => n.action_state === "open");
      expect(left, type).toHaveLength(0);
    }
  });

  it("over 50 rows for one person in a tick: one notice with the count, like the old rule; under 50 they come one each", async () => {
    const prefix = "Công ty Nhiều Đợt";
    const dealA = await newDeal(mgrA, "PAR-2", `${prefix} A`, null);
    const dealB = await newDeal(mgrA, "PAR-3", `${prefix} B`, null);
    const many = (n: number) => Array.from({ length: n }, () => ({ amount: 1_000_000, due: "2027-09-20" }));
    await mgrA("payment.schedule", { deal_id: dealA, payments: many(28) });
    await mgrA("payment.schedule", { deal_id: dealB, payments: many(28) });
    await drainOutbox(t);
    await bothRun("2027-09-17");
    const oldN = (await notes(NOTIFICATION_TYPES.dealDue, "56 đợt thanh toán")).map(shape);
    const newN = (await notes(NOTIFICATION_TYPES.automationMessage, "56 đợt thanh toán")).map(shape);
    expect(oldN).toHaveLength(1);
    expect(oldN[0]!.user).toBe(org.userA1.id);
    expect(oldN[0]!.action).toBeNull();
    expect(newN).toEqual(oldN);
    // no single notice of those instalments was sent by either
    expect(await notes(NOTIFICATION_TYPES.automationMessage, prefix)).toHaveLength(0);
    expect(await notes(NOTIFICATION_TYPES.dealDue, prefix)).toHaveLength(0);
  });
});

describe("the sample \"Deal đóng\" runs whole", () => {
  it("a deal turns Lost: its open tasks are cancelled and the Leader of the Leading is told", async () => {
    const sample = (await treeAutos()).find((x) => x.name === "Deal đóng: đóng việc đang mở, báo Leader");
    expect(sample).toBeTruthy();
    expect((await mgrA("automation.automation.publish_check", { id: sample.id })).ok).toBe(true);
    await mgrA("automation.automation.publish", { id: sample.id, etag: (await mgrA("automation.automation.get", { id: sample.id })).draft_etag });
    const deal = await newDeal(mgrA, "PAR-4", "Công ty Đóng Deal", "2027-12-20");
    const make = (name: string, extra: Record<string, unknown> = {}) => mgrA("workspace.task.create", { name, assignee_id: org.userA1.id, row_table_id: tables["Deals"]!, row_id: deal, ...extra });
    const open1 = await make("Việc mở một");
    const open2 = await make("Việc mở hai");
    await drainOutbox(t);
    const v = (await mgrA("datahub.row.get", { table_id: tables["Deals"]!, row_id: deal })).version;
    await mgrA("datahub.row.update", { table_id: tables["Deals"]!, row_id: deal, version: v, data: { Status: "Lost" } });
    await settle();
    const runs = ((await mgrA("automation.run.list", { automation_id: sample.id, limit: 20 })).items as any[]);
    expect(runs.map((r) => r.status)).toEqual(["succeeded"]);
    for (const task of [open1, open2]) expect((await mgrA("workspace.task.get", { id: task.id })).status).toBe("cancelled");
    const told = await notes(NOTIFICATION_TYPES.automationMessage, "Công ty Đóng Deal");
    expect(told.map((n) => n.user_id)).toEqual([org.leaderA.id]);
    expect(told[0]!.title).toBe('Deal "Công ty Đóng Deal" đã đóng');
  });
});

describe("the reminders of a tree cannot be switched off", () => {
  it("a person who switched automation.message off still gets the reminder of the sample", async () => {
    const userA1 = as(t, org.userA1.id);
    await userA1("notification.settings.set", { disabled_types: [NOTIFICATION_TYPES.automationMessage] });
    try {
      const company = "Công ty Tắt Thông Báo";
      const deal = await newDeal(mgrA, "PAR-5", company, null);
      await mgrA("payment.schedule", { deal_id: deal, payments: [{ amount: 5_000_000, due: "2027-10-20" }] });
      await drainOutbox(t);
      expect(await runDateOffsetTick(t.c.db.db, at("2027-10-17", "08:40"))).toBeGreaterThan(0);
      await settle();
      const got = await notes(NOTIFICATION_TYPES.automationMessage, company);
      expect(got.map((n) => n.user_id)).toEqual([org.userA1.id]);
      // a notice of the same type without the flag is dropped for this person
      const free = await mgrA("automation.automation.create", { kind: "tree", name: "Thông báo thường", flow: { nodes: [{ id: "t1", type: "trigger.manual", label: "t1", config: {} }, { id: "n1", type: "notify.send", label: "n1", config: { recipients: [{ kind: "user", user_id: org.userA1.id }], title: "Thông báo thường Tắt", body: "x" } }], edges: [{ source: "t1", target: "n1", handle: null }] } });
      await mgrA("automation.automation.publish", { id: free.id, etag: free.draft_etag });
      await mgrA("automation.automation.run_manual", { id: free.id, row_ids: [] }).catch(() => null);
      await settle();
      expect(await notes(NOTIFICATION_TYPES.automationMessage, "Thông báo thường Tắt")).toHaveLength(0);
    } finally {
      await userA1("notification.settings.set", { disabled_types: [] });
    }
  });

  it("a personal automation cannot ask for it: publish_check says so, and the runner refuses a flow stored behind the check", async () => {
    const flow = { nodes: [{ id: "t1", type: "trigger.manual", label: "t1", config: {} }, { id: "n1", type: "notify.send", label: "n1", config: { recipients: [{ kind: "user", user_id: org.userA1.id }], title: "Ép", body: "x", mandatory: true } }], edges: [{ source: "t1", target: "n1", handle: null }] };
    const mine = as(t, org.userA1.id);
    const a = await mine("automation.automation.create", { kind: "personal", name: "Cá nhân ép thông báo", flow });
    const check = await mine("automation.automation.publish_check", { id: a.id });
    expect(check.ok).toBe(false);
    expect(check.issues.map((i: any) => i.code)).toContain("mandatory_tree_only");
    // the same flow in a tree is fine
    const tree = await mgrA("automation.automation.create", { kind: "tree", name: "Cây ép thông báo", flow });
    expect((await mgrA("automation.automation.publish_check", { id: tree.id })).ok).toBe(true);
    // behind the check (a trial run does not need the publish): the runner refuses
    const test = await mine("automation.draft.test", { id: a.id });
    expect(test.status).toBe("failed");
    expect(test.steps.find((x: any) => x.node_id === "n1").error.code).toBe("mandatory_tree_only");
  });
});

describe("the list says when each automation last ran and how many runs failed", () => {
  it("last_run_at and failed_24h come with the list, hidden no-match runs left out", async () => {
    const mine = as(t, org.userA1.id);
    const flow = { nodes: [{ id: "t1", type: "trigger.manual", label: "t1", config: {} }], edges: [] };
    const a = await mine("automation.automation.create", { kind: "personal", name: "Có lượt chạy", flow });
    const b = await mine("automation.automation.create", { kind: "personal", name: "Chưa chạy", flow });
    const run = (id: string, key: string, status: string, ago: string, reason: string | null = null) =>
      t.c.db.db.execute(sql`INSERT INTO automation_runs (id, automation_id, trigger_key, status, reason, created_at) VALUES (gen_random_uuid(), ${id}::uuid, ${key}, ${status}, ${reason}, now() - ${ago}::interval)`);
    await run(a.id, "k1", "failed", "1 hour");
    await run(a.id, "k2", "failed", "3 hours");
    await run(a.id, "k3", "failed", "2 days");
    await run(a.id, "k4", "succeeded", "30 minutes");
    await run(a.id, "k5", "skipped", "1 minute", "Không khớp điều kiện của trigger.");
    const items = (await mine("automation.automation.list", { scope: "mine" })).items as any[];
    const ra = items.find((x) => x.id === a.id);
    const rb = items.find((x) => x.id === b.id);
    expect(ra.failed_24h).toBe(2);
    // runs of the last 24 hours: two failed + one succeeded; the 2-day-old one and the hidden no-match one are not counted
    expect(ra.runs_24h).toBe(3);
    // the latest visible run is the succeeded one of 30 minutes ago, not the hidden no-match one of a minute ago
    expect(Date.now() - new Date(ra.last_run_at).getTime()).toBeGreaterThan(29 * 60_000);
    expect(Date.now() - new Date(ra.last_run_at).getTime()).toBeLessThan(40 * 60_000);
    expect(rb).toMatchObject({ last_run_at: null, failed_24h: 0, runs_24h: 0 });
    expect((await mine("automation.automation.get", { id: a.id })).failed_24h).toBe(2);
  });
});
