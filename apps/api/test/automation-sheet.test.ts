import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { processQueuedRuns, type RunnerDeps } from "../src/modules/automation";
import { sourceToken } from "../src/modules/automation/sheet";
import { runSheetTick, POLL_MS, RECHECK_MS } from "../src/modules/automation/sheet-trigger";
import { allNodeDefs } from "../src/modules/automation/node-catalog";
import { googleApi, setGoogleApi } from "../src/modules/workspace/google/client";
import { saveLink, scopesFor } from "../src/modules/workspace/google/link";
import { as, drainOutbox, fails } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { makeFakeSheets } from "./sheet-fake";

/** 13K-S1: triggers by app, Google Sheet sources, the three Sheet steps and the "new row" trigger (all on a fake Google; invented data only). */
let t: TestApp;
let org: Org;
type Who = ReturnType<typeof as>;
let userA1: Who, userA2: Who, mgrA: Who, mgrB: Who, leaderA: Who, admin: Who;
const fake = makeFakeSheets();
const GOOGLE = { GOOGLE_CLIENT_ID: "cid.apps.example", GOOGLE_CLIENT_SECRET: "csecret", GOOGLE_API_KEY: "api-key", GOOGLE_APP_ID: "1234567890" };
const rt = (userId: string) => "rt-" + userId;
/** Links Google (Drive on) for a person without the browser round trip. */
const link = (userId: string) => saveLink(t.c.db.db, t.c.config, { userId, email: userId.slice(0, 8) + "@example.com", scopes: scopesFor({ calendar: false, drive: true }), refreshToken: rt(userId), calendar: false, drive: true });
const fid = () => "file" + randomUUID().replace(/-/g, "").slice(0, 16);
const HEAD = ["Email", "Tên", "Số tiền", "Ngày"];
const rowsOf = (...data: unknown[][]) => [HEAD, ...data] as never;
const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, label: id, config });
const edge = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });
const fixed = (value: unknown, as?: string) => ({ mode: "fixed", value, ...(as ? { as } : {}) });

beforeAll(async () => {
  t = await makeApp(GOOGLE);
  org = await seedOrg(t);
  setGoogleApi(fake.api);
  userA1 = as(t, org.userA1.id);
  userA2 = as(t, org.userA2.id);
  mgrA = as(t, org.mgrA.id);
  mgrB = as(t, org.mgrB.id);
  leaderA = as(t, org.leaderA.id);
  admin = as(t, org.admin.id);
  for (const p of [org.userA1, org.userA2, org.mgrA, org.mgrB, org.leaderA, org.admin]) await link(p.id);
  const cur = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === "automation.max_personal");
  await admin("system.setting.set", { key: "automation.max_personal", value: 200, ...(cur ? { version: cur.version } : {}) });
});
afterAll(async () => {
  setGoogleApi(null);
  await t.close();
});

describe("13K-S1 (a) triggers by app", () => {
  it("every trigger names its app in the node catalog; the catalog lists the apps in order", async () => {
    const c = (await userA1("automation.node_catalog.list", {})) as { apps: { key: string; label: string }[]; nodes: { type: string; app: string | null; app_label: string | null }[] };
    expect(c.apps.map((a) => a.key)).toEqual(["datahub", "google_sheet", "deal", "workhub", "form", "other"]);
    const triggers = c.nodes.filter((n) => n.type.startsWith("trigger."));
    expect(triggers.every((n) => n.app && n.app_label)).toBe(true);
    const by = (type: string) => c.nodes.find((n) => n.type === type)!;
    expect(by("trigger.row.created").app).toBe("datahub");
    expect(by("trigger.date_offset").app).toBe("datahub");
    expect(by("trigger.deal.status_changed").app).toBe("deal");
    expect(by("trigger.form.submitted").app).toBe("form");
    expect(by("trigger.task.created").app).toBe("workhub");
    expect(["trigger.schedule", "trigger.webhook", "trigger.manual"].map((x) => by(x).app)).toEqual(["other", "other", "other"]);
    expect(by("trigger.row.created").app_label).toBe("Datahub");
  });
  it("a step of no app has none; the names of the old node types did not change", () => {
    const defs = allNodeDefs();
    expect(defs.find((d) => d.type === "notify.send")!.app).toBeNull();
    for (const type of ["trigger.row.created", "trigger.row.updated", "trigger.row.changed", "trigger.row.deleted", "trigger.date_offset", "trigger.schedule", "trigger.webhook", "trigger.manual"]) expect(defs.some((d) => d.type === type)).toBe(true);
  });
});

describe("13K-S1 (b) sources", () => {
  it("a person picks a file: the name comes from Google, the picker from the session, no token comes back", async () => {
    const id = fid();
    fake.add(id, "Khách hàng tiềm năng", [{ sheetId: 0, title: "Tháng 12", rows: rowsOf() }], [rt(org.userA1.id)]);
    const s = await userA1("automation.sheet_source.create", { kind: "personal", file_id: id, picked_by: org.userA2.id });
    expect(s).toMatchObject({ kind: "personal", name: "Khách hàng tiềm năng", file_id: id, picked_by: org.userA1.id, picked_by_me: true, owner_user_id: org.userA1.id });
    expect(JSON.stringify(s)).not.toMatch(/token|secret|rt-/i);
    // the same file again is the same source
    expect((await userA1("automation.sheet_source.create", { kind: "personal", file_id: id })).id).toBe(s.id);
    const list = await userA1("automation.sheet_source.list", {});
    expect(list.items.map((x: { id: string }) => x.id)).toContain(s.id);
    expect((await userA2("automation.sheet_source.list", {})).items.map((x: { id: string }) => x.id)).not.toContain(s.id);
  });
  it("a file the person cannot open, or a person without Google, cannot become a source", async () => {
    const id = fid();
    fake.add(id, "Của người khác", [{ sheetId: 0, title: "T", rows: rowsOf() }], [rt(org.userA2.id)]);
    expect((await fails(userA1("automation.sheet_source.create", { kind: "personal", file_id: id }))).details.reason).toBe("sheet_not_accessible");
    const nolink = as(t, org.userB1.id);
    expect((await fails(nolink("automation.sheet_source.create", { kind: "personal", file_id: id }))).details.reason).toBe("google_not_linked");
    expect((await fails(userA1("automation.sheet_source.create", { kind: "personal", file_id: "x" }))).code).toBe("validation_error");
  });
  it("tabs and columns only for a person who may use the source; a repeated header is reported", async () => {
    const id = fid();
    fake.add(id, "Bảng", [{ sheetId: 7, title: "Dữ liệu", rows: [["Email", "Tên", "", "Tên", "Số tiền"], ["a@x.vn", "An"]] }, { sheetId: 9, title: "Phụ", rows: [] }], [rt(org.userA1.id)]);
    const s = await userA1("automation.sheet_source.create", { kind: "personal", file_id: id });
    const tabs = await userA1("automation.sheet_source.tabs", { id: s.id });
    expect(tabs).toMatchObject({ name: "Bảng", tabs: [{ sheet_id: 7, title: "Dữ liệu" }, { sheet_id: 9, title: "Phụ" }] });
    const cols = await userA1("automation.sheet_source.columns", { id: s.id, sheet_id: 7 });
    expect(cols.columns.map((c: { name: string; letter: string }) => [c.name, c.letter])).toEqual([["Email", "A"], ["Tên", "B"], ["Số tiền", "E"]]);
    expect(cols.duplicates).toEqual(["Tên"]);
    expect((await fails(userA1("automation.sheet_source.columns", { id: s.id, sheet_id: 99 }))).details.reason).toBe("sheet_range");
    for (const other of [userA2, mgrA, admin, leaderA]) {
      expect((await fails(other("automation.sheet_source.tabs", { id: s.id }))).code).toBe("not_found");
      expect((await fails(other("automation.sheet_source.columns", { id: s.id, sheet_id: 7 }))).code).toBe("not_found");
    }
  });
  it("a tree source is the Manager's (or Admin's); a Leader cannot pick one", async () => {
    const id = fid();
    fake.add(id, "Cây A", [{ sheetId: 0, title: "T", rows: rowsOf() }], [rt(org.mgrA.id), rt(org.admin.id), rt(org.leaderA.id)]);
    expect((await fails(leaderA("automation.sheet_source.create", { kind: "tree", file_id: id }))).code).toBe("forbidden");
    expect((await fails(mgrB("automation.sheet_source.create", { kind: "tree", file_id: id, tree_manager_id: org.mgrA.id }))).code).toBe("forbidden");
    const s = await mgrA("automation.sheet_source.create", { kind: "tree", file_id: id });
    expect(s).toMatchObject({ kind: "tree", tree_manager_id: org.mgrA.id, picked_by: org.mgrA.id });
    expect((await admin("automation.sheet_source.list", {})).items.map((x: { id: string }) => x.id)).toContain(s.id);
    expect((await mgrB("automation.sheet_source.list", {})).items.map((x: { id: string }) => x.id)).not.toContain(s.id);
    expect((await fails(mgrB("automation.sheet_source.tabs", { id: s.id }))).code).toBe("not_found");
    const viaAdmin = await admin("automation.sheet_source.create", { kind: "tree", file_id: id, tree_manager_id: org.mgrA.id });
    expect(viaAdmin).toMatchObject({ tree_manager_id: org.mgrA.id, picked_by: org.admin.id });
    expect(viaAdmin.id).not.toBe(s.id);
  });
  it("deleting a source takes it off the list", async () => {
    const id = fid();
    fake.add(id, "Xoá", [{ sheetId: 0, title: "T", rows: rowsOf() }], [rt(org.userA1.id)]);
    const s = await userA1("automation.sheet_source.create", { kind: "personal", file_id: id });
    expect((await fails(userA2("automation.sheet_source.delete", { id: s.id, version: s.version }))).code).toBe("not_found");
    await userA1("automation.sheet_source.delete", { id: s.id, version: s.version });
    expect((await userA1("automation.sheet_source.list", {})).items.map((x: { id: string }) => x.id)).not.toContain(s.id);
  });
  it("on the test instance the two write calls are blocked, the reads go through", async () => {
    const cfg = { ...t.c.config, APP_ENV: "test" as const };
    const api = googleApi(cfg);
    await expect(api.sheetAppend("tok", "f", "'T'!A1", [["x"]])).rejects.toMatchObject({ details: { reason: "outbound_blocked" } });
    await expect(api.sheetWrite("tok", "f", [{ range: "'T'!A1", values: [["x"]] }])).rejects.toMatchObject({ details: { reason: "outbound_blocked" } });
    expect(await api.sheetMeta("tok:none", "none")).toBeNull();
  });
});

describe("13K-S1 (b) a source only works in the scope it belongs to", () => {
  let mineA1 = "";
  let treeA = "";
  const sheetStep = (source_id: string) => ({ nodes: [node("t1", "trigger.manual", {}), node("s1", "sheet.row.create", { source_id, sheet_id: 0, values: { Email: fixed("a@x.vn") } })], edges: [edge("t1", "s1")] });
  beforeAll(async () => {
    const f1 = fid();
    const f2 = fid();
    fake.add(f1, "Của A1", [{ sheetId: 0, title: "T", rows: rowsOf() }], [rt(org.userA1.id)]);
    fake.add(f2, "Của cây A", [{ sheetId: 0, title: "T", rows: rowsOf() }], [rt(org.mgrA.id)]);
    mineA1 = (await userA1("automation.sheet_source.create", { kind: "personal", file_id: f1 })).id;
    treeA = (await mgrA("automation.sheet_source.create", { kind: "tree", file_id: f2 })).id;
  });
  it("saving: another person's source, a tree source in a personal flow and a made-up id are refused; the owner's own is saved", async () => {
    const a = await userA2("automation.automation.create", { kind: "personal", name: "Của A2" });
    expect((await fails(userA2("automation.draft.save", { id: a.id, etag: a.draft_etag, flow: sheetStep(mineA1) }))).details.reason).toBe("sheet_source_forbidden");
    expect((await fails(userA2("automation.draft.save", { id: a.id, etag: a.draft_etag, flow: sheetStep(treeA) }))).details.reason).toBe("sheet_source_forbidden");
    expect((await fails(userA2("automation.draft.save", { id: a.id, etag: a.draft_etag, flow: sheetStep(randomUUID()) }))).details.reason).toBe("sheet_source_forbidden");
    expect((await fails(userA2("automation.draft.save", { id: a.id, etag: a.draft_etag, flow: sheetStep("not-a-uuid") }))).details.reason).toBe("sheet_source_forbidden");
    expect((await fails(userA2("automation.automation.create", { kind: "personal", name: "Chép mã", flow: sheetStep(mineA1) }))).details.reason).toBe("sheet_source_forbidden");
    const own = await userA1("automation.automation.create", { kind: "personal", name: "Của A1", flow: sheetStep(mineA1) });
    expect(own.id).toBeTruthy();
    // a tree flow takes the source of its own tree only
    expect((await fails(mgrA("automation.automation.create", { kind: "tree", name: "Cây dùng nguồn cá nhân", flow: sheetStep(mineA1) }))).details.reason).toBe("sheet_source_forbidden");
    expect((await fails(mgrB("automation.automation.create", { kind: "tree", name: "Cây B dùng nguồn cây A", flow: sheetStep(treeA) }))).details.reason).toBe("sheet_source_forbidden");
    expect((await mgrA("automation.automation.create", { kind: "tree", name: "Cây A", flow: sheetStep(treeA) })).id).toBeTruthy();
    expect((await fails(userA1("automation.automation.create", { kind: "personal", name: "Cá nhân dùng nguồn cây", flow: sheetStep(treeA) }))).details.reason).toBe("sheet_source_forbidden");
  });
  it("JSON export and import leave the file out: whoever imports picks their own", async () => {
    const own = await userA1("automation.automation.create", { kind: "personal", name: "Xuất", flow: sheetStep(mineA1) });
    const doc = await userA1("automation.automation.export", { id: own.id });
    const step = doc.flow.nodes.find((n: { id: string }) => n.id === "s1");
    expect(step.config.source_id).toBeUndefined();
    expect(JSON.stringify(doc)).not.toContain(mineA1);
    const imported = await userA2("automation.automation.import", { kind: "personal", document: doc });
    expect(JSON.stringify(imported.draft)).not.toContain(mineA1);
    // pasting the id back into the imported draft is the same refusal as before
    expect((await fails(userA2("automation.draft.save", { id: imported.id, etag: imported.draft_etag, flow: sheetStep(mineA1) }))).details.reason).toBe("sheet_source_forbidden");
    // a copy of one's own automation keeps the source (the same owner)
    const copy = await userA1("automation.automation.duplicate", { id: own.id });
    expect(JSON.stringify(copy.draft)).toContain(mineA1);
  });
  it("publishing: a deleted source, a missing column, a repeated header and a deleted tab are each told, nothing is published", async () => {
    const f = fid();
    const file = fake.add(f, "Kiểm", [{ sheetId: 3, title: "Số liệu", rows: [["Email", "Tên", "Tên"]] }], [rt(org.userA1.id)]);
    const src = await userA1("automation.sheet_source.create", { kind: "personal", file_id: f });
    const flow = (sheet_id: number, cols: Record<string, unknown>) => ({ nodes: [node("t1", "trigger.manual", {}), node("s1", "sheet.row.create", { source_id: src.id, sheet_id, values: cols })], edges: [edge("t1", "s1")] });
    const a = await userA1("automation.automation.create", { kind: "personal", name: "Kiểm", flow: flow(3, { Email: fixed("a"), "Không có": fixed("b") }) });
    const check = async () => (await userA1("automation.automation.publish_check", { id: a.id })).issues.map((i: { code: string; path: string }) => `${i.code}:${i.path}`).sort();
    expect(await check()).toEqual(["sheet_column_duplicate:sheet_id", "sheet_column_missing:values.Không có"]);
    file.tabs.length = 0;
    expect(await check()).toEqual(["sheet_range:sheet_id"]);
    file.tabs.push({ sheetId: 3, title: "Số liệu", rows: [["Email", "Không có"]] });
    expect(await check()).toEqual([]);
    const fresh = await userA1("automation.automation.get", { id: a.id });
    await userA1("automation.automation.publish", { id: a.id, etag: fresh.draft_etag });
    await userA1("automation.sheet_source.delete", { id: src.id, version: src.version });
    expect((await fails(userA1("automation.automation.publish", { id: a.id, etag: fresh.draft_etag }))).details.issues.map((i: { code: string }) => i.code)).toEqual(["sheet_source_gone"]);
  });
});

// ---- (c) the three steps ---------------------------------------------------------------------------------------------------------------------

describe("13K-S1 (c) steps", () => {
  let deps: RunnerDeps;
  let src = "";
  let fileId = "";
  const tab = () => fake.tab(fileId, 5);
  const sheet = (n: number, step: Record<string, unknown>) => ({ nodes: [node("t1", "trigger.manual", {}), node("s1", `sheet.row.${n === 0 ? "find_one" : n === 1 ? "create" : "update"}`, { source_id: src, sheet_id: 5, ...step })], edges: [edge("t1", "s1")] });
  async function runOnce(flow: unknown, who: Who = userA1, opts: { retry?: boolean } = {}) {
    const a = await who("automation.automation.create", { kind: "personal", name: "S " + randomUUID().slice(0, 6), flow });
    await who("automation.automation.publish", { id: a.id, etag: a.draft_etag });
    await who("automation.automation.run_manual", { id: a.id });
    for (let i = 0; i < 6; i++) {
      await drainOutbox(t);
      if ((await processQueuedRuns(deps)) === 0) break;
    }
    const runs = (await who("automation.run.list", { automation_id: a.id, limit: 20 })).items as { id: string; status: string }[];
    const run = await who("automation.run.get", { id: runs[0]!.id });
    void opts;
    return { id: a.id as string, run, step: run.steps.find((s: { node_id: string }) => s.node_id === "s1") as { status: string; output: Record<string, unknown>; error: { code: string; message: string } | null; input: Record<string, unknown> } };
  }
  /** A trial run of the flow (nothing is published, nothing queued): the result of step s1. */
  async function trial(flow: unknown, who: Who = userA1, force = false) {
    const a = await who("automation.automation.create", { kind: "personal", name: "Thử " + randomUUID().slice(0, 6), flow: force ? undefined : flow });
    if (force) await t.c.db.db.execute(sql`UPDATE automations SET draft = ${JSON.stringify(flow)}::jsonb WHERE /*scope:system*/ id = ${a.id}::uuid`);
    const r = await who("automation.draft.test", { id: a.id });
    return r.steps.find((s: { node_id: string }) => s.node_id === "s1") as { status: string; output: Record<string, unknown>; error: { code: string; message: string } | null };
  }
  beforeAll(async () => {
    deps = { db: t.c.db.db, executor: t.c.executor, registry: t.c.registry, logger: t.c.logger, retryBaseMs: 1 };
    fileId = fid();
    fake.add(fileId, "Bán hàng", [{ sheetId: 5, title: "Đơn hàng", rows: [HEAD, ["an@x.vn", "An", 1500000, "18/12/2026"], ["binh@x.vn", "Bình", "0901234567", "19/12/2026"], ["an@x.vn", "An (2)", 20, "20/12/2026"]] }], [rt(org.userA1.id)]);
    src = (await userA1("automation.sheet_source.create", { kind: "personal", file_id: fileId })).id;
  });

  it("finds the first matching row with its typed cells; a miss is not an error; a phone number keeps its zero", async () => {
    const hit = await runOnce(sheet(0, { column: "Email", value: "binh@x.vn" }));
    expect(hit.step.status).toBe("succeeded");
    expect(hit.step.output).toMatchObject({ found: true, count: 1, row_number: 3, row: { Email: "binh@x.vn", Tên: "Bình", "Số tiền": "0901234567", Ngày: "19/12/2026" } });
    const two = await runOnce(sheet(0, { column: "Email", value: "AN@x.vn" }));
    expect(two.step.output).toMatchObject({ found: true, count: 2, row_number: 2, row: { "Số tiền": 1500000 } });
    expect(typeof (two.step.output.row as Record<string, unknown>)["Số tiền"]).toBe("number");
    const miss = await runOnce(sheet(0, { column: "Email", value: "khong@x.vn" }));
    expect(miss.run.status).toBe("succeeded");
    expect(miss.step.output).toMatchObject({ found: false, count: 0, row_number: null, row: null });
    const num = await runOnce(sheet(0, { column: "Số tiền", value: "1,500,000" }));
    expect(num.step.output).toMatchObject({ found: true, row_number: 2 });
    const phone = await runOnce(sheet(0, { column: "Số tiền", value: "901234567" }));
    expect(phone.step.output).toMatchObject({ found: false });
  });
  it("reads one column to find, then one row: never the whole sheet", async () => {
    fake.calls.length = 0;
    await runOnce(sheet(0, { column: "Tên", value: "An (2)" }));
    expect(fake.calls.filter((c) => c.startsWith("read")).slice(-3)).toEqual(["read 'Đơn hàng'!1:1", "read 'Đơn hàng'!B2:B20002", "read 'Đơn hàng'!A4:D4"]);
  });
  it("a missing column and an empty value are step errors with a clear code", async () => {
    expect((await trial(sheet(0, { column: "Không có", value: "x" }))).error?.code).toBe("sheet_column_missing");
    expect((await trial(sheet(0, { column: "Email", value: "{t1.row_id}" }))).error?.code).toBe("missing_value");
    expect((await trial(sheet(1, { values: { "Không có": fixed("x") } }))).error?.code).toBe("sheet_column_missing");
    expect((await trial(sheet(2, { column: "Email", value: "x@y.vn", values: { "Cột lạ": fixed("x") } }))).error?.code).toBe("sheet_column_missing");
  });
  it("adds a row at the end by column name; text stays text (zero, equals sign, date-like), numbers and dates keep their kind; the date is Vietnam time", async () => {
    const r = await runOnce(sheet(1, { values: { Email: fixed("=cmd|calc"), Tên: fixed("0901234567"), "Số tiền": fixed("2,500,000", "number"), Ngày: fixed("2026-12-31T20:30:00Z", "date") } }));
    expect(r.step.status).toBe("succeeded");
    expect(r.step.output).toMatchObject({ row_number: 5, row: { Email: "=cmd|calc", Tên: "0901234567", "Số tiền": 2500000, Ngày: "2026-12-31" } });
    expect(tab().rows[4]).toEqual(["=cmd|calc", "0901234567", 2500000, "31/12/2026"]);
    const dt = await runOnce(sheet(1, { values: { Ngày: fixed("2026-12-31T20:30:00Z", "datetime"), Email: fixed("true"), Tên: fixed(12) } }));
    expect(dt.step.output.row_number).toBe(6);
    expect(tab().rows[5]).toEqual(["true", 12, "", "01/01/2027 03:30:00"]);
    const bad = await runOnce(sheet(1, { values: { "Số tiền": fixed("abc", "number") } }));
    expect(bad.step.error?.code).toBe("invalid_value");
  });
  it("updates only the chosen columns of the one matching row; no match and several matches are errors and change nothing", async () => {
    const before = JSON.stringify(tab().rows);
    const ok = await runOnce(sheet(2, { column: "Email", value: "binh@x.vn", values: { Tên: fixed("Bình (sửa)"), "Số tiền": fixed("300", "number") } }));
    expect(ok.step.output).toMatchObject({ row_number: 3, row: { Email: "binh@x.vn", Tên: "Bình (sửa)", "Số tiền": 300 } });
    expect(tab().rows[2]).toEqual(["binh@x.vn", "Bình (sửa)", 300, "19/12/2026"]);
    const afterOk = JSON.stringify(tab().rows);
    expect(afterOk).not.toBe(before);
    const none = await runOnce(sheet(2, { column: "Email", value: "khong@x.vn", values: { Tên: fixed("x") } }));
    expect(none.step.error?.code).toBe("sheet_not_found");
    const many = await runOnce(sheet(2, { column: "Email", value: "an@x.vn", values: { Tên: fixed("x") } }));
    expect(many.step.error).toMatchObject({ code: "sheet_ambiguous" });
    expect(JSON.stringify(tab().rows)).toBe(afterOk);
  });
  it("adds in a loop and from two runs at once: no row is overwritten", async () => {
    const start = tab().rows.length;
    const loop = { nodes: [node("t1", "trigger.manual", {}), node("l1", "logic.loop", { source: "count", count: 5 }), node("s1", "sheet.row.create", { source_id: src, sheet_id: 5, values: { Tên: { mode: "formula", formula: "[l1.index]", as: "number" } } })], edges: [edge("t1", "l1"), edge("l1", "s1", "body")] };
    const a = await userA1("automation.automation.create", { kind: "personal", name: "Lặp", flow: loop });
    await userA1("automation.automation.publish", { id: a.id, etag: a.draft_etag });
    await Promise.all([userA1("automation.automation.run_manual", { id: a.id }), userA1("automation.automation.run_manual", { id: a.id })]);
    for (let i = 0; i < 6; i++) {
      await drainOutbox(t);
      if ((await processQueuedRuns(deps)) === 0) break;
    }
    const added = tab().rows.slice(start).map((r) => r[1]);
    expect(added.length).toBe(10);
    expect(added.filter((x) => x === 0).length).toBe(2);
  });
  it("the log of a run hides what looks like a secret in a cell, as for the HTTP step", async () => {
    const f = fid();
    fake.add(f, "Mật", [{ sheetId: 5, title: "T", rows: [["Email", "Password"]] }], [rt(org.userA1.id)]);
    const s = (await userA1("automation.sheet_source.create", { kind: "personal", file_id: f })).id;
    const r = await runOnce({ nodes: [node("t1", "trigger.manual", {}), node("s1", "sheet.row.create", { source_id: s, sheet_id: 5, values: { Email: fixed("a@x.vn"), Password: fixed("hunter2") } })], edges: [edge("t1", "s1")] });
    expect(JSON.stringify(r.step)).not.toContain("hunter2");
    expect((r.step.output.row as Record<string, unknown>).Password).toBe("***");
    expect(fake.files.get(f)!.tabs[0]!.rows[1]).toEqual(["a@x.vn", "hunter2"]);
  });
  it("a trial run reads for real and writes nothing", async () => {
    const a = await userA1("automation.automation.create", { kind: "personal", name: "Thử", flow: sheet(1, { values: { Email: fixed("thu@x.vn") } }) });
    const rows = tab().rows.length;
    const r = await userA1("automation.draft.test", { id: a.id });
    expect(r.status).toBe("succeeded");
    expect(r.steps.find((s: { node_id: string }) => s.node_id === "s1").output).toMatchObject({ sample: true, row_number: null, row: { Email: "thu@x.vn" } });
    expect(tab().rows.length).toBe(rows);
    const u = await userA1("automation.automation.create", { kind: "personal", name: "Thử sửa", flow: sheet(2, { column: "Email", value: "binh@x.vn", values: { Tên: fixed("không ghi") } }) });
    const before = JSON.stringify(tab().rows);
    const ru = await userA1("automation.draft.test", { id: u.id });
    expect(ru.steps.find((s: { node_id: string }) => s.node_id === "s1").output).toMatchObject({ sample: true, row_number: 3, row: { Tên: "không ghi" } });
    expect(JSON.stringify(tab().rows)).toBe(before);
  });
  it("a write that may have reached Google is not tried again even when the step says retry; a clear refusal of Google is", async () => {
    const flow = (retry: boolean) => ({ nodes: [{ ...node("t1", "trigger.manual", {}) }, { ...node("s1", "sheet.row.create", { source_id: src, sheet_id: 5, values: { Email: fixed("lap@x.vn") } }), ...(retry ? { on_error: { mode: "retry", retries: 3 } } : {}) }], edges: [edge("t1", "s1")] });
    const writes = () => fake.calls.filter((c) => c.startsWith("append")).length;
    let n = writes();
    fake.hooks.failNext.push({ method: "sheetAppend", error: new (await import("@soe/shared")).AppError("internal_error", "không rõ", { reason: "sheet_write_unknown", status: 502 }) });
    const lost = await runOnce(flow(true));
    expect(lost.step.error?.code).toBe("sheet_write_unknown");
    expect(writes() - n).toBe(1);
    n = writes();
    fake.hooks.failNext.push({ method: "sheetAppend", error: new (await import("@soe/shared")).AppError("internal_error", "quá nhịp", { reason: "sheet_busy", status: 429 }) });
    const busy = await runOnce(flow(true));
    expect(busy.step.status).toBe("succeeded");
    expect(writes() - n).toBe(2);
  });
  it("a source that is not the automation's, a deleted tab and a person whose Google was revoked each fail with their own code", async () => {
    // another person's source in the draft of A2 (put there by hand in the database, what a transfer of owner would leave)
    expect((await trial(sheet(0, { column: "Email", value: "x" }), userA2, true)).error?.code).toBe("sheet_source_forbidden");
    // a deleted source
    const gone = await userA1("automation.sheet_source.create", { kind: "personal", file_id: fid().padEnd(12, "x") }).catch(() => null);
    expect(gone).toBeNull();
    const f2 = fid();
    const file = fake.add(f2, "Mất tab", [{ sheetId: 5, title: "T", rows: rowsOf(["a@x.vn"]) }], [rt(org.userA1.id)]);
    const s2 = await userA1("automation.sheet_source.create", { kind: "personal", file_id: f2 });
    const flow = { nodes: [node("t1", "trigger.manual", {}), node("s1", "sheet.row.find_one", { source_id: s2.id, sheet_id: 5, column: "Email", value: "a@x.vn" })], edges: [edge("t1", "s1")] };
    expect((await trial(flow)).status).toBe("succeeded");
    file.tabs.length = 0;
    expect((await trial(flow)).error?.code).toBe("sheet_range");
    file.tabs.push({ sheetId: 5, title: "T", rows: rowsOf(["a@x.vn"]) });
    await userA1("automation.sheet_source.delete", { id: s2.id, version: s2.version });
    expect((await trial(flow)).error?.code).toBe("sheet_source_gone");
  });
  it("the Google of the person who picked the file is revoked or turned off: the step says which", async () => {
    const f3 = fid();
    fake.add(f3, "Quyền", [{ sheetId: 5, title: "T", rows: rowsOf(["a@x.vn"]) }], [rt(org.userA1.id)]);
    const s3 = await userA1("automation.sheet_source.create", { kind: "personal", file_id: f3 });
    const flow = { nodes: [node("t1", "trigger.manual", {}), node("s1", "sheet.row.find_one", { source_id: s3.id, sheet_id: 5, column: "Email", value: "a@x.vn" })], edges: [edge("t1", "s1")] };
    const set = (sqlText: string) => t.c.db.db.execute(sql.raw(`UPDATE ws_google_links SET ${sqlText} /*scope:system*/ WHERE user_id = '${org.userA1.id}'::uuid`));
    await set("status = 'revoked'");
    expect((await trial(flow)).error?.code).toBe("google_revoked");
    await set("status = 'ok', drive_on = false");
    expect((await trial(flow)).error?.code).toBe("google_drive_off");
    await set("drive_on = true");
    expect((await trial(flow)).status).toBe("succeeded");
    // the person who picked the file was locked out: nothing runs with their Google any more
    await t.c.db.db.execute(sql`UPDATE users SET status = 'locked' WHERE /*scope:system*/ id = ${org.userB1.id}::uuid`);
    await expect(sourceToken(t.c.db.db, t.c.config, { pickedBy: org.userB1.id })).rejects.toMatchObject({ details: { reason: "sheet_owner_inactive" } });
  });
});

// ---- (d) the trigger "Có dòng mới" -----------------------------------------------------------------------------------------------------------

describe("13K-S1 (d) trigger: new rows", () => {
  let deps: RunnerDeps;
  const T0 = new Date("2026-12-18T10:00:00+07:00").getTime();
  const MIN = 60_000;
  const tick = (min: number) => runSheetTick(t.c.db.db, t.c.config, new Date(T0 + min * MIN));
  const q = async (text: string) => (await t.c.db.db.execute(sql.raw(text))).rows as Record<string, unknown>[];
  async function setup(rows: unknown[][], who = org.userA1, name = "Dòng mới") {
    const file = fid();
    fake.add(file, name, [{ sheetId: 2, title: "Khách", rows: [HEAD, ...rows] as never }], [rt(who.id)]);
    const w = as(t, who.id);
    const src = (await w("automation.sheet_source.create", { kind: "personal", file_id: file })).id;
    const flow = { nodes: [node("t1", "trigger.sheet.row_added", { source_id: src, sheet_id: 2 })], edges: [] };
    const a = await w("automation.automation.create", { kind: "personal", name: "Có dòng mới " + randomUUID().slice(0, 4), flow });
    await w("automation.automation.publish", { id: a.id, etag: a.draft_etag });
    return { file, src, id: a.id as string, who: w, tab: fake.tab(file, 2) };
  }
  const cursor = async (id: string) => (await q(`SELECT cursor, epoch, status, error_code, jsonb_array_length(pending) AS pending FROM automation_sheet_cursors /*scope:system*/ WHERE automation_id = '${id}'`))[0] as { cursor: number; epoch: string; status: string; error_code: string | null; pending: number } | undefined;
  const runs = async (id: string) => (await q(`SELECT trigger_key, status, trigger FROM automation_runs /*scope:system*/ WHERE automation_id = '${id}' ORDER BY created_at, trigger_key`)) as { trigger_key: string; status: string; trigger: { data?: { row_number?: number; row?: Record<string, unknown> } } }[];
  const process = async () => {
    for (let i = 0; i < 6; i++) {
      await drainOutbox(t);
      if ((await processQueuedRuns(deps)) === 0) break;
    }
  };
  beforeAll(() => {
    deps = { db: t.c.db.db, executor: t.c.executor, registry: t.c.registry, logger: t.c.logger, retryBaseMs: 1 };
  });

  it("takes the mark at the end of the sheet on the first look: the rows there run nothing", async () => {
    const s = await setup([["a@x.vn", "An", 100, "01/12/2026"], ["b@x.vn", "Bình", 200, "02/12/2026"]]);
    expect(await tick(0)).toBe(0);
    expect(await cursor(s.id)).toMatchObject({ cursor: 3, status: "ok" });
    expect(await tick(6)).toBe(0);
    expect(await runs(s.id)).toEqual([]);
  });
  it("a new row at the end runs after a second look a minute later, with its columns typed; a run is made once", async () => {
    const s = await setup([["a@x.vn", "An", 100, "01/12/2026"]]);
    await tick(0);
    s.tab.rows.push(["c@x.vn", "Chi", 300, "03/12/2026"]);
    expect(await tick(6)).toBe(0); // first look: seen, not run
    expect(await cursor(s.id)).toMatchObject({ cursor: 2, pending: 1 });
    expect(await tick(6 + RECHECK_MS / MIN - 0.5)).toBe(0); // not time yet (the leases of the mark are not due)
    expect(await tick(7)).toBe(1);
    expect(await tick(7)).toBe(0);
    expect(await tick(13)).toBe(0);
    const r = await runs(s.id);
    expect(r).toHaveLength(1);
    expect(r[0]!.trigger.data).toMatchObject({ row_number: 3, row: { Email: "c@x.vn", Tên: "Chi", "Số tiền": 300, Ngày: "03/12/2026" } });
    expect(await cursor(s.id)).toMatchObject({ cursor: 3, pending: 0 });
    await process();
    const run = await s.who("automation.run.list", { automation_id: s.id, limit: 5 });
    expect(run.items[0]).toMatchObject({ status: "succeeded", event_text: "Dòng 3 mới ở Google Sheet" });
  });
  it("two workers asking at the same moment make one run per row", async () => {
    const s = await setup([["a@x.vn", "An", 1, "x"]]);
    await tick(0);
    s.tab.rows.push(["d@x.vn", "D", 4, "x"], ["e@x.vn", "E", 5, "x"]);
    await tick(6);
    const made = await Promise.all([tick(7), tick(7), tick(7)]);
    expect(made.reduce((a, b) => a + b, 0)).toBe(2);
    expect((await runs(s.id)).map((r) => r.trigger.data!.row_number)).toEqual([3, 4]);
  });
  it("a row still being typed waits: it runs when it is the same at two looks", async () => {
    const s = await setup([["a@x.vn", "An", 1, "x"]]);
    await tick(0);
    s.tab.rows.push(["g@x.vn"]);
    await tick(6);
    s.tab.rows[2] = ["g@x.vn", "Giang"]; // the person typed on
    expect(await tick(7)).toBe(0);
    expect(await cursor(s.id)).toMatchObject({ cursor: 2, pending: 1 });
    expect(await tick(8)).toBe(0); // the next look is the normal one, later
    expect(await tick(12)).toBe(1);
    expect((await runs(s.id))[0]!.trigger.data!.row).toMatchObject({ Email: "g@x.vn", Tên: "Giang" });
  });
  it("a blank row between rows is skipped, rows after it still run", async () => {
    const s = await setup([["a@x.vn", "An", 1, "x"]]);
    await tick(0);
    s.tab.rows.push([], ["h@x.vn", "H", 8, "x"]);
    await tick(6);
    expect(await tick(7)).toBe(1);
    expect((await runs(s.id)).map((r) => r.trigger.data!.row_number)).toEqual([4]);
  });
  it("rows removed above the mark lower it; nothing old runs again; a new row after that does run", async () => {
    const s = await setup([["a@x.vn", "A", 1, "x"], ["b@x.vn", "B", 2, "x"], ["c@x.vn", "C", 3, "x"]]);
    await tick(0);
    const epoch = (await cursor(s.id))!.epoch;
    s.tab.rows.splice(1, 2); // two rows deleted above the last one
    expect(await tick(6)).toBe(0);
    expect(await cursor(s.id)).toMatchObject({ cursor: 2 });
    expect((await cursor(s.id))!.epoch).not.toBe(epoch);
    s.tab.rows.push(["n@x.vn", "N", 9, "x"]);
    await tick(7);
    expect(await tick(8)).toBe(1);
    expect((await runs(s.id)).map((r) => r.trigger.data!.row_number)).toEqual([3]);
    // the whole data deleted: the mark goes back to row 1
    s.tab.rows.splice(1);
    expect(await tick(20)).toBe(0);
    expect(await cursor(s.id)).toMatchObject({ cursor: 1 });
    s.tab.rows.push(["z@x.vn", "Z", 1, "x"]);
    await tick(26);
    expect(await tick(27)).toBe(1);
    expect((await runs(s.id)).map((r) => r.trigger.data!.row_number)).toEqual([3, 2]);
  });
  it("editing the last row that was handled does not run anything again", async () => {
    const s = await setup([["a@x.vn", "A", 1, "x"], ["b@x.vn", "B", 2, "x"]]);
    await tick(0);
    s.tab.rows[2] = ["b@x.vn", "B sửa", 2, "x"];
    expect(await tick(6)).toBe(0);
    expect(await cursor(s.id)).toMatchObject({ cursor: 3 });
    expect(await runs(s.id)).toEqual([]);
  });
  it("row 1 changed (a column added): the mark is taken again, the rows there run nothing", async () => {
    const s = await setup([["a@x.vn", "A", 1, "x"]]);
    await tick(0);
    s.tab.rows[0] = [...HEAD, "Ghi chú"];
    s.tab.rows.push(["m@x.vn", "M", 2, "x", "mới"]);
    expect(await tick(6)).toBe(0);
    expect(await cursor(s.id)).toMatchObject({ cursor: 3, pending: 0 });
    expect(await runs(s.id)).toEqual([]);
    s.tab.rows.push(["p@x.vn", "P", 3, "x", "ghi chú"]);
    await tick(12);
    expect(await tick(13)).toBe(1);
    expect((await runs(s.id))[0]!.trigger.data!.row).toMatchObject({ "Ghi chú": "ghi chú" });
  });
  it("a new row after more than 140 blank rows is still seen (the first read is not all there is)", async () => {
    const s = await setup([["a@x.vn", "An", 100, "01/12/2026"]]);
    await tick(0);
    for (let i = 0; i < 200; i++) s.tab.rows.push([]);
    s.tab.rows.push(["z@x.vn", "Zoe", 9, "09/12/2026"]);
    expect(await tick(6)).toBe(0);
    expect(await cursor(s.id)).toMatchObject({ pending: 1 });
    expect(await tick(7)).toBe(1);
    expect((await runs(s.id))[0]!.trigger.data).toMatchObject({ row_number: 203, row: { Email: "z@x.vn" } });
  });
  it("an empty sheet waits for a header; at most 100 rows a poll, the rest on the next look", async () => {
    const empty = fid();
    fake.add(empty, "Trống", [{ sheetId: 2, title: "Khách", rows: [] }], [rt(org.userA1.id)]);
    const src = (await userA1("automation.sheet_source.create", { kind: "personal", file_id: empty })).id;
    const a = await userA1("automation.automation.create", { kind: "personal", name: "Trống", flow: { nodes: [node("t1", "trigger.sheet.row_added", { source_id: src, sheet_id: 2 })], edges: [] } });
    await userA1("automation.automation.publish", { id: a.id, etag: a.draft_etag });
    expect(await tick(0)).toBe(0);
    expect(await cursor(a.id)).toMatchObject({ cursor: 0, status: "ok" });
    const tb = fake.tab(empty, 2);
    tb.rows.push(HEAD);
    await tick(6);
    expect(await cursor(a.id)).toMatchObject({ cursor: 1 });
    for (let i = 0; i < 150; i++) tb.rows.push([`r${i}@x.vn`, "N", i, "x"]);
    await tick(12);
    expect(await tick(13)).toBe(100);
    expect(await tick(14)).toBe(0); // the last 50: first look
    expect(await cursor(a.id)).toMatchObject({ cursor: 101, pending: 50 });
    expect(await tick(15)).toBe(50);
    expect(await cursor(a.id)).toMatchObject({ cursor: 151 });
  });
  it("switching off and on, or publishing again, takes the mark again: rows added meanwhile do not run", async () => {
    const s = await setup([["a@x.vn", "A", 1, "x"]]);
    await tick(0);
    await s.who("automation.automation.set_status", { id: s.id, status: "paused" });
    expect(await cursor(s.id)).toBeUndefined();
    s.tab.rows.push(["p@x.vn", "P", 1, "x"]);
    await s.who("automation.automation.set_status", { id: s.id, status: "active" });
    await tick(6);
    expect(await cursor(s.id)).toMatchObject({ cursor: 3 });
    s.tab.rows.push(["q@x.vn", "Q", 1, "x"]);
    const a = await s.who("automation.automation.get", { id: s.id });
    await s.who("automation.automation.publish", { id: s.id, etag: a.draft_etag });
    expect(await cursor(s.id)).toBeUndefined();
    await tick(12);
    expect(await cursor(s.id)).toMatchObject({ cursor: 4 });
    expect(await runs(s.id)).toEqual([]);
  });
  it("a deleted tab stops the trigger and says so once; when the tab is back it goes on by itself", async () => {
    const s = await setup([["a@x.vn", "A", 1, "x"]]);
    await tick(0);
    const saved = [...s.tab.rows];
    fake.files.get(s.file)!.tabs.length = 0;
    await tick(6);
    expect(await cursor(s.id)).toMatchObject({ status: "error", error_code: "sheet_range" });
    const failed = (await runs(s.id)).filter((r) => r.status === "failed");
    expect(failed).toHaveLength(1);
    await tick(20); // not asked again before half an hour
    await tick(40);
    expect((await runs(s.id)).filter((r) => r.status === "failed")).toHaveLength(1);
    const attention = await s.who("automation.attention.list", {});
    expect(JSON.stringify(attention)).toContain("sheet_range");
    fake.files.get(s.file)!.tabs.push({ sheetId: 2, title: "Khách", rows: [...saved, ["new@x.vn", "N", 1, "x"]] as never });
    await tick(80);
    expect(await cursor(s.id)).toMatchObject({ status: "ok", error_code: null });
    expect(await tick(81)).toBe(1);
  });
  it("the person who picked the file lost Google: the trigger stops with that reason", async () => {
    const s = await setup([["a@x.vn", "A", 1, "x"]], org.mgrB, "Của B");
    await tick(0);
    await t.c.db.db.execute(sql`UPDATE ws_google_links SET status = 'revoked' /*scope:system*/ WHERE user_id = ${org.mgrB.id}::uuid`);
    await tick(6);
    expect(await cursor(s.id)).toMatchObject({ status: "error", error_code: "google_revoked" });
    await t.c.db.db.execute(sql`UPDATE ws_google_links SET status = 'ok' /*scope:system*/ WHERE user_id = ${org.mgrB.id}::uuid`);
  });
  it("a passing Google error (too fast, no network) is asked again at the next poll, no stop, no notice", async () => {
    const s = await setup([["a@x.vn", "A", 1, "x"]]);
    await tick(0);
    fake.hooks.failNext.push({ method: "sheetRead", error: new (await import("@soe/shared")).AppError("internal_error", "quá nhịp", { reason: "sheet_busy", status: 429 }) });
    expect(await tick(6)).toBe(0);
    expect(await cursor(s.id)).toMatchObject({ status: "ok" });
    expect((await runs(s.id)).filter((r) => r.status === "failed")).toHaveLength(0);
  });
  it("reads the tail only, and automations on the same file and mark share one read", async () => {
    const s = await setup([["a@x.vn", "A", 1, "x"], ["b@x.vn", "B", 2, "x"], ["c@x.vn", "C", 3, "x"]]);
    // a second automation on the same file and tab, same person
    const flow2 = { nodes: [node("t1", "trigger.sheet.row_added", { source_id: s.src, sheet_id: 2 })], edges: [] };
    const b = await s.who("automation.automation.create", { kind: "personal", name: "Hai", flow: flow2 });
    await s.who("automation.automation.publish", { id: b.id, etag: b.draft_etag });
    await tick(0);
    await tick(6);
    fake.calls.length = 0;
    await tick(12);
    const reads = fake.calls.filter((c) => c.startsWith("read ") && c.includes("Khách"));
    expect(reads.some((c) => /!A1:.*20002/.test(c))).toBe(false);
    // the header of this tab is read once for the two automations (other tests' automations may be asked in the same tick: a different mark, a different range)
    expect(reads.filter((c) => c.includes("!A4:D145"))).toHaveLength(1);
    expect(fake.calls.filter((c) => c === `meta ${s.file}`)).toHaveLength(1);
  });
  it("a trial run takes the last row of the sheet as the sample; an empty sheet has nothing to try with", async () => {
    const s = await setup([["a@x.vn", "A", 1, "x"], ["z@x.vn", "Z", 26, "y"]]);
    const flow = (await s.who("automation.automation.get", { id: s.id })).draft;
    const a = await s.who("automation.automation.create", { kind: "personal", name: "Thử", flow });
    const r = await s.who("automation.draft.test", { id: a.id });
    expect(r.steps[0].output).toMatchObject({ row_number: 3, row: { Email: "z@x.vn", "Số tiền": 26 } });
    s.tab.rows.splice(1);
    const r2 = await s.who("automation.draft.test", { id: a.id });
    expect(r2.status).toBe("skipped");
  });
  it("a source taken away from the automation stops the trigger; a made-up value of POLL_MS is the five minutes of the design", async () => {
    expect(POLL_MS).toBe(5 * MIN);
    const s = await setup([["a@x.vn", "A", 1, "x"]]);
    await tick(0);
    const src = await s.who("automation.sheet_source.list", {});
    const mine = src.items.find((x: { id: string }) => x.id === s.src);
    await s.who("automation.sheet_source.delete", { id: s.src, version: mine.version });
    await tick(6);
    expect(await cursor(s.id)).toMatchObject({ status: "error", error_code: "sheet_source_gone" });
  });
});
