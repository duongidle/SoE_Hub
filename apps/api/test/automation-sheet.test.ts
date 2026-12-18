import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { allNodeDefs } from "../src/modules/automation/node-catalog";
import { googleApi, setGoogleApi } from "../src/modules/workspace/google/client";
import { saveLink, scopesFor } from "../src/modules/workspace/google/link";
import { as, fails } from "./dh-helpers";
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
