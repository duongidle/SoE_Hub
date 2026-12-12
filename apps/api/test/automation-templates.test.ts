import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { processQueuedRuns, runDateOffsetTick, ensureTreeSamples, type RunnerDeps } from "../src/modules/automation";
import { runDueRules } from "../src/modules/deal/due";
import { BUILTIN_DEFAULT_SET, ensureTreeTemplates } from "../src/modules/deal";
import { workerEmit } from "../src/modules/datahub/template-sync";
import { as, drainOutbox, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/* eslint-disable @typescript-eslint/no-explicit-any */
/** 13B-2: the sample automations of a tree, the switch-over from the two due-date rules and the personal template library (design module13 9). Invented data only. */
let t: TestApp;
let org: Org;
type Who = ReturnType<typeof as>;
let userA1: Who, mgrA: Who, mgrB: Who, admin: Who;
let deps: RunnerDeps;
const tablesA: Record<string, string> = {};

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.mgrA, org.mgrB]) await unlimit(t, p.id);
  userA1 = as(t, org.userA1.id);
  mgrA = as(t, org.mgrA.id);
  mgrB = as(t, org.mgrB.id);
  admin = as(t, org.admin.id);
  deps = { db: t.c.db.db, executor: t.c.executor, registry: t.c.registry, logger: t.c.logger, retryBaseMs: 1 };
  const cur = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === "automation.max_personal");
  await admin("system.setting.set", { key: "automation.max_personal", value: 200, ...(cur ? { version: cur.version } : {}) });
  for (const m of [org.mgrA.id, org.mgrB.id]) await ensureTreeTemplates(t.c.db.db, workerEmit(t.c.db.db), m);
  await drainOutbox(t);
  const list = await mgrA("datahub.template.list");
  for (const d of BUILTIN_DEFAULT_SET) tablesA[d.name] = list.find((x: { name: string }) => x.name === d.name).master_table_id;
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
const treeAutos = async (who: Who) => ((await who("automation.automation.list", { scope: "tree", limit: 100 })).items as any[]);
/** The reminders a person got about a deal (by the name of the company in the title). */
async function reminders(who: Who, company: string): Promise<string[]> {
  return ((await who("notification.list", { limit: 200 })).items as { title: string }[]).map((n) => n.title).filter((x) => x.includes(company));
}
async function newDeal(who: Who, code: string, company: string, expected: string, mgrUserEmail: string) {
  const r = await who("deal.upsert", { source: "bpm", external_id: code, data: { "Tên công ty": company, "Loại deal": "POD bán mới", "Start date": "2027-04-01", "Ngày dự kiến chốt": expected }, participants: [{ email: mgrUserEmail, role: "Leading", com_pct: 0.1, revenue_pct: 1 }] });
  await drainOutbox(t); // the people's roles are computed per person after the write
  return r.deal_id as string;
}

describe("the sample automations of a tree", () => {
  it("makes eight once, two running and six drafts, each tied to the tree; a person with no tree gets none", async () => {
    expect(await ensureTreeSamples(t.c.db.db, org.mgrA.id)).toBe(8);
    expect(await ensureTreeSamples(t.c.db.db, org.mgrA.id)).toBe(0);
    expect(await ensureTreeSamples(t.c.db.db, org.userA1.id)).toBe(0);
    const list = await treeAutos(mgrA);
    expect(list.map((x) => x.name).sort()).toEqual(
      ["Nhắc chốt kỳ", "Nhắc ngày dự kiến chốt", "Nhắc đợt thanh toán", "Deal mới chưa chia com sau 1 ngày: nhắc Manager", 'Deal Won: áp mẫu "Bàn giao sau Won"', "Deal đóng: đóng việc đang mở, báo Leader", "Trạng thái deal đổi: gọi địa chỉ ngoài", "Tiền về từ webhook: ghép và xác nhận"].sort(),
    );
    expect(list.filter((x) => x.status === "active").map((x) => x.name).sort()).toEqual(["Nhắc ngày dự kiến chốt", "Nhắc đợt thanh toán"]);
    expect(list.every((x) => x.kind === "tree" && x.tree_manager_id === org.mgrA.id)).toBe(true);
    // the running ones pass the same check a published automation passes
    for (const a of list.filter((x) => x.status === "active")) expect((await mgrA("automation.automation.publish_check", { id: a.id })).ok).toBe(true);
  });

  it("the drafts pass publish_check once their blanks are filled (a table, a list, a URL, a template)", async () => {
    const list = await treeAutos(mgrA);
    const fill: Record<string, (flow: any) => void> = {
      "Deal mới chưa chia com sau 1 ngày: nhắc Manager": (f) => {
        f.nodes[0].config.condition = { mode: "rules", match: "all", rules: [{ left: "{t1.row.x}", op: "empty" }] };
      },
      'Deal Won: áp mẫu "Bàn giao sau Won"': (f) => {
        f.nodes[1].config.template_id = "0198f2f0-0000-7000-8000-000000000001";
      },
      "Trạng thái deal đổi: gọi địa chỉ ngoài": (f) => {
        f.nodes[1].config.url = "https://example.com/hook";
      },
      "Tiền về từ webhook: ghép và xác nhận": (f) => {
        f.nodes.find((n: any) => n.id === "k1").config.list_id = "0198f2f0-0000-7000-8000-000000000002";
      },
    };
    for (const a of list.filter((x) => x.status === "draft")) {
      const d = await mgrA("automation.automation.get", { id: a.id });
      const flow = JSON.parse(JSON.stringify(d.draft));
      const before = (await mgrA("automation.automation.publish_check", { id: a.id })).issues;
      if (fill[a.name]) {
        expect(before.length).toBeGreaterThan(0); // the blank is named, the person is told what to fill
        fill[a.name]!(flow);
        await mgrA("automation.draft.save", { id: a.id, etag: d.draft_etag, flow });
      }
      const after = await mgrA("automation.automation.publish_check", { id: a.id });
      expect({ name: a.name, issues: after.issues }).toEqual({ name: a.name, issues: [] });
    }
  });
});

describe("the due-date reminders move to the samples with no double send and no loss", () => {
  it("a tree whose rules ran today: the sample waits for the next days; the old rule stays quiet from then on", async () => {
    const company = "Công ty Chuyển Một";
    await newDeal(mgrB, "SW-1", company, "2027-05-20", org.userA1.email).catch(() => null);
    // mgrB's tree has no tables of the Deals kind for userA1? the deal is made by mgrA's tree instead (userA1 is in mgrA's team)
    const d = await newDeal(mgrA, "SW-1", company, "2027-05-20", org.userA1.email);
    expect(d).toBeTruthy();
    // 17/05 09:00: three days before 20/05. The old rule runs, then the sample appears (a tree made by a Manager who is already running reminders).
    await t.c.db.db.execute(sql`DELETE FROM system_settings WHERE key IN ('deal.due_rules.last_run:' || ${org.mgrA.id}, 'automation.tree_samples:' || ${org.mgrA.id})`);
    const oldSamples = await treeAutos(mgrA);
    for (const a of oldSamples) await t.c.db.db.execute(sql`UPDATE automations SET /*scope:system*/ deleted_at = now() WHERE id = ${a.id}::uuid`);
    expect(await runDueRules(t.c.db.db, at("2027-05-17", "09:00"))).toBeGreaterThan(0);
    await drainOutbox(t);
    expect(await reminders(userA1, company)).toHaveLength(1);
    expect(await ensureTreeSamples(t.c.db.db, org.mgrA.id, at("2027-05-17", "09:30"))).toBe(8);
    // the same day: the old rule is switched off, the sample does not send the moment the old rule already sent
    expect(await runDueRules(t.c.db.db, at("2027-05-17", "10:00"))).toBe(0);
    expect(await runDateOffsetTick(t.c.db.db, at("2027-05-17", "10:00"))).toBe(0);
    // 21/05 (one day after): the old rule must not send; the sample does, once, even when the tick runs twice
    expect(await runDueRules(t.c.db.db, at("2027-05-21", "09:00"))).toBe(0);
    expect(await runDateOffsetTick(t.c.db.db, at("2027-05-21", "08:40"))).toBeGreaterThan(0);
    expect(await runDateOffsetTick(t.c.db.db, at("2027-05-21", "08:45"))).toBe(0);
    await settle();
    const got = await reminders(userA1, company);
    expect(got).toHaveLength(2);
    expect(got[0]).toContain("dự kiến chốt");
  });

  it("a sample made before the old rule ran that day picks the day up itself; a deleted sample gives the rule back", async () => {
    const company = "Công ty Chuyển Hai";
    await newDeal(mgrA, "SW-2", company, "2027-06-20", org.userA1.email);
    // the last run of the old rule was 14/06; the sample appears 17/06 at 10:00 (the old job never ran on 15, 16, 17)
    await t.c.db.db.execute(sql`UPDATE system_settings SET value = '"2027-06-14"'::jsonb WHERE key = 'deal.due_rules.last_run:' || ${org.mgrA.id}`);
    await t.c.db.db.execute(sql`DELETE FROM system_settings WHERE key = 'automation.tree_samples:' || ${org.mgrA.id}`);
    for (const a of await treeAutos(mgrA)) await t.c.db.db.execute(sql`UPDATE automations SET /*scope:system*/ deleted_at = now() WHERE id = ${a.id}::uuid`);
    expect(await ensureTreeSamples(t.c.db.db, org.mgrA.id, at("2027-06-17", "10:00"))).toBe(8);
    expect(await runDateOffsetTick(t.c.db.db, at("2027-06-17", "10:00"))).toBeGreaterThan(0); // the 08:30 moment of 17/06: nothing is lost
    await settle();
    expect(await reminders(userA1, company)).toHaveLength(1);
    // the Manager deletes the sample: the old rule is back
    const sample = (await treeAutos(mgrA)).find((x) => x.name === "Nhắc ngày dự kiến chốt");
    await mgrA("automation.automation.delete", { id: sample.id, version: sample.version });
    expect(await runDueRules(t.c.db.db, at("2027-06-21", "09:00"))).toBeGreaterThan(0);
    await drainOutbox(t);
    expect(await reminders(userA1, company).then((x) => x.length)).toBe(2);
  });
});

describe("what the two samples send, and to whom", () => {
  it("a closed deal gets no reminder; an unpaid instalment reminds its Leading, a paid one does not", async () => {
    const lost = await newDeal(mgrA, "SW-3", "Công ty Đã Thua", "2027-08-20", org.userA1.email);
    const v = (await mgrA("datahub.row.get", { table_id: tablesA["Deals"]!, row_id: lost })).version;
    await mgrA("datahub.row.update", { table_id: tablesA["Deals"]!, row_id: lost, version: v, data: { Status: "Lost" } });
    await newDeal(mgrA, "SW-4", "Công ty Còn Mở", "2027-08-20", org.userA1.email);
    const open = await newDeal(mgrA, "SW-5", "Công ty Thu Tiền", "2027-12-20", org.userA1.email);
    const sched = await mgrA("payment.schedule", { deal_id: open, payments: [{ amount: 10_000_000, due: "2027-07-20" }, { amount: 20_000_000, due: "2027-07-20" }] });
    await mgrA("payment.confirm", { received_on: "2027-07-10", receipt: { amount: 10_000_000 }, allocations: [{ payment_id: sched.payments[0].id, amount: 10_000_000 }] });
    await drainOutbox(t);
    // the tree's samples: the expected-close one was deleted by the earlier test; make the rules' samples again for this check
    const have = (await treeAutos(mgrA)).map((x) => x.name);
    if (!have.includes("Nhắc ngày dự kiến chốt")) {
      await t.c.db.db.execute(sql`DELETE FROM system_settings WHERE key = 'automation.tree_samples:' || ${org.mgrA.id}`);
      for (const a of await treeAutos(mgrA)) await t.c.db.db.execute(sql`UPDATE automations SET /*scope:system*/ deleted_at = now() WHERE id = ${a.id}::uuid`);
      expect(await ensureTreeSamples(t.c.db.db, org.mgrA.id, at("2027-07-01", "09:00"))).toBe(8);
    }
    expect(await runDateOffsetTick(t.c.db.db, at("2027-08-17", "08:40"))).toBeGreaterThan(0);
    expect(await runDateOffsetTick(t.c.db.db, at("2027-07-17", "08:40"))).toBeGreaterThan(0);
    await settle();
    expect(await reminders(userA1, "Công ty Đã Thua")).toHaveLength(0);
    expect(await reminders(userA1, "Công ty Còn Mở")).toHaveLength(1);
    const pay = await reminders(userA1, "Công ty Thu Tiền");
    expect(pay).toHaveLength(1); // only the instalment still unpaid
    expect(pay[0]).toContain("Đợt thanh toán");
  });
});

describe("the template library of personal automations", () => {
  it("lists four templates and makes a draft of one, with the blanks named by publish_check", async () => {
    const list = (await userA1("automation.template.list")).items as any[];
    expect(list.map((x) => x.key).sort()).toEqual(["apps_script_row", "date_reminder", "form_to_task", "row_created_notify"]);
    for (const x of list) {
      const made = await userA1("automation.template.create", { key: x.key });
      expect(made).toMatchObject({ kind: "personal", status: "draft", owner_user_id: org.userA1.id });
      expect(made.node_count).toBe(x.node_count);
      const check = await userA1("automation.automation.publish_check", { id: made.id });
      expect(check.ok).toBe(false); // a table, a form, a list: the person fills them
      expect(check.issues.length).toBeGreaterThan(0);
    }
    expect((await fails(mgrB("automation.template.create", { key: "nope" }))).code).toBe("validation_error");
    expect((await userA1("automation.template.create", { key: "form_to_task", name: "Phiếu thành việc" })).name).toBe("Phiếu thành việc");
  });
});
