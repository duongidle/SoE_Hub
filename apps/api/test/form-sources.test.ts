import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { actorOf, as, drainOutbox, fails, makeTable, unlimit } from "./dh-helpers";
import { activeToken, seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { fillToken, resetSpamState } from "../src/modules/form";
import { LOOKUP } from "../src/modules/form/sources";
import { checkGame, FormConfigSchema, publicConfig } from "../src/modules/form/config";

/* eslint-disable @typescript-eslint/no-explicit-any */
let t: TestApp;
let org: Org;
let a: ReturnType<typeof as>;
let other: ReturnType<typeof as>;
let src: Awaited<ReturnType<typeof makeTable>>;
const K = (name: string) => src.cols[name]!.key;
const run = (s: ReturnType<typeof sql>) => t.c.db.db.execute(s);
beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  await unlimit(t, org.userA1.id);
  await unlimit(t, org.userA2.id);
  a = as(t, org.userA1.id);
  other = as(t, org.userA2.id);
  src = await makeTable(a, {
    columns: [
      { name: "Tên", type: "text" },
      { name: "Ngành", type: "text" },
      { name: "Loại", type: "text" },
      { name: "Số lượng", type: "number" },
      { name: "Ngày", type: "date" },
      { name: "Đang dùng", type: "checkbox" },
      { name: "Vùng", type: "single_select", config: { options: [{ name: "Bắc" }, { name: "Nam" }] } },
      { name: "Bí mật", type: "text" },
      { name: "Phụ trách", type: "user" },
    ],
  });
  await a("datahub.share.set", { datahub_id: src.dhId, grantee_id: org.userA2.id, permission: "edit_data" }); // a person column holds members of the table only
  const rows = [
    ["Alpha", "Vận tải", "A", 10, "2026-01-10", true, "Bắc", "S1", org.userA2.id],
    ["Beta", "Vận tải", "A", 50, "2026-02-10", false, "Nam", "S2", null],
    ["Gamma", "Bán lẻ", "A", 30, "2026-03-10", true, "Bắc", "S3", null],
    ["Delta", "Bán lẻ", "B", 99, "2026-04-10", true, "Nam", "S4", null],
    ["Epsilon", "Vận tải", "A", 70, "2026-05-10", false, "Nam", "S5", null],
  ];
  for (const r of rows) {
    await a("datahub.row.create", { table_id: src.tableId, data: { "Tên": r[0], "Ngành": r[1], "Loại": r[2], "Số lượng": r[3], "Ngày": r[4], "Đang dùng": r[5], "Vùng": r[6], "Bí mật": r[7], ...(r[8] ? { "Phụ trách": r[8] } : {}) } });
  }
});
afterAll(async () => {
  await t.close();
});
beforeEach(() => resetSpamState());

const q = (id: string, input: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input, label: "Câu " + id, ...extra });
const FIELDS = () => [
  { key: "name", label: "Tên", column_id: K("Tên") },
  { key: "qty", label: "Số lượng", column_id: K("Số lượng") },
  { key: "region", label: "Vùng", column_id: K("Vùng") },
  { key: "boss", label: "Phụ trách", column_id: K("Phụ trách") },
  { key: "secret", label: "Bí mật", column_id: K("Bí mật") },
];
const S1 = (extra: Record<string, unknown> = {}) => ({
  id: "s1",
  name: "Khách",
  kind: "datahub",
  table_id: src.tableId,
  limit: 2,
  run: "auto",
  fixed: { field: K("Loại"), op: "eq", value: "A" },
  params: [
    { question_id: "kw", column_id: K("Ngành"), op: "contains" },
    { question_id: "min", column_id: K("Số lượng"), op: "gte" },
  ],
  sort: [{ column_id: K("Số lượng"), dir: "asc" }],
  fields: FIELDS(),
  ...extra,
});
const BLOCKS = () => [
  q("kw", "text", { param_only: true }),
  q("min", "number", { param_only: true }),
  { id: "res", type: "result", source_id: "s1", mode: "repeat", display: "table", fields: [{ key: "name" }, { key: "qty" }, { key: "boss" }] },
  q("who", "single_select", { options_from: { source_id: "s1", key: "name" } }),
  q("vung", "text", { autofill: { source_id: "s1", key: "region", locked: true } }),
  q("free", "text"),
];
const cfgOf = (blocks: unknown[], sources: unknown[], title = "Form nguồn") => ({ schema: "soe-form/1", title, description: "", appearance: {}, blocks, sources });

async function newForm() {
  const dh = await a("datahub.datahub.create", { name: "DH " + randomUUID().slice(0, 8) });
  const f = await a("form.form.create", { name: "Form " + randomUUID().slice(0, 6), datahub_id: dh.id });
  return { id: f.id as string, code: f.code as string, tableId: f.table_id as string };
}
/** An internal form with the default blocks and source, published. */
async function setup(o: { blocks?: unknown[]; sources?: unknown[]; publish?: boolean } = {}) {
  const x = await newForm();
  await a("form.form.save_draft", { form_id: x.id, config: cfgOf(o.blocks ?? BLOCKS(), o.sources ?? [S1()]) });
  await a("form.question.create_columns", { form_id: x.id });
  if (o.publish !== false) await a("form.form.publish", { form_id: x.id });
  return x;
}
/** The exposure box: asks, then confirms with the hash (as the web does). */
async function makePublic(id: string) {
  const err = await fails(a("form.form.update", { form_id: id, access: "public" }));
  expect(err.details.reason).toBe("exposure_confirm");
  await a("form.form.update", { form_id: id, access: "public", confirm_exposure: err.details.hash });
}
const publicCall = (name: string, input: Record<string, unknown>, ip = "10.0.0.1") => t.c.executor.execute(name, input, { actor: null, requestId: randomUUID(), client: { via: "web", ip, userAgent: "vitest" } }).then((r) => r.result as any);
const token = (code: string) => fillToken(t.c.config.AUTH_SECRET, code, Date.now() - 10_000);
const lookup = (code: string, answers: Record<string, unknown> = {}, o: Record<string, unknown> = {}) => a("form.fill.lookup", { code, source_id: "s1", answers, ...o });
const plookup = (code: string, answers: Record<string, unknown> = {}, o: Record<string, unknown> = {}, ip = "10.0.0.1") => publicCall("form.public.lookup", { code, source_id: "s1", answers, fill_token: token(code), ...o }, ip);
/** The same person through an AI connection (it can never confirm the box of a public form). */
async function aiCall(userId: string) {
  const tk = await activeToken(t, userId, [], { menus: { form: "full", datahub: "full" } });
  const actor = { ...actorOf(userId, "mcp"), connectionId: tk.id, connectionKind: "personal" as const, connectionName: "test" };
  return (name: string, input: Record<string, unknown> = {}) => t.c.executor.execute(name, input, { actor, requestId: randomUUID() }).then((r) => r.result as any);
}
const names = (r: any) => (r.items as any[]).map((i) => i.values.name);

let F: Awaited<ReturnType<typeof setup>>; // internal form, default source
let P: Awaited<ReturnType<typeof setup>>; // public form, same source
beforeAll(async () => {
  F = await setup();
  P = await setup();
  await makePublic(P.id);
});

describe("form sources: filtering by question", () => {
  it("fixed conditions always apply; empty params give no condition; pages of the owner's size; the hidden row never shows", async () => {
    const p1 = await lookup(F.code);
    expect(p1).toMatchObject({ status: "ok", total: 4, next_cursor: "2" });
    expect(names(p1)).toEqual(["Alpha", "Gamma"]);
    const p2 = await lookup(F.code, {}, { cursor: "2" });
    expect(names(p2)).toEqual(["Beta", "Epsilon"]);
    expect(p2.next_cursor).toBeNull();
    expect(JSON.stringify([p1, p2])).not.toContain("Delta");
  });

  it("text contains, number gte (a number typed as text counts); a bad number is refused with a plain message", async () => {
    expect(names(await lookup(F.code, { kw: "Vận" }))).toEqual(["Alpha", "Beta"]);
    expect((await lookup(F.code, { kw: "Vận" })).total).toBe(3);
    expect(names(await lookup(F.code, { min: 40 }))).toEqual(["Beta", "Epsilon"]);
    expect(names(await lookup(F.code, { min: "40" }))).toEqual(["Beta", "Epsilon"]);
    const bad = await lookup(F.code, { min: "abc" });
    expect(bad).toMatchObject({ status: "error", items: [], message: "Giá trị tra cứu chưa hợp lệ." });
    expect(JSON.stringify(bad)).not.toContain(K("Số lượng"));
  });

  it("a hidden question counts as empty", async () => {
    const rest = BLOCKS().filter((b: any) => b.id !== "kw" && b.id !== "min");
    const x = await setup({ blocks: [q("min", "number", { param_only: true }), q("kw", "text", { param_only: true, show_if: { field: "min", op: "gt", value: 1000 } }), ...rest], sources: [S1()] });
    expect((await lookup(x.code, { kw: "Bán" })).total).toBe(4);
  });

  it("a required param: nothing runs and the question is named", async () => {
    const x = await setup({ sources: [S1({ params: [{ question_id: "kw", column_id: K("Ngành"), op: "contains", required: true }] })] });
    expect(await lookup(x.code, {})).toMatchObject({ status: "incomplete", missing: ["kw"], items: [] });
    expect((await lookup(x.code, { kw: "Bán" })).status).toBe("ok");
  });

  it("date, checkbox, single select, multi select, number list: each group filters by its own rule (preview of the owner)", async () => {
    const x = await newForm();
    const sc = (id: string, qid: string, col: string, op: string) => ({ id, name: id, kind: "datahub", table_id: src.tableId, limit: 50, run: "auto", fixed: { field: K("Loại"), op: "eq", value: "A" }, params: [{ question_id: qid, column_id: K(col), op }], sort: [{ column_id: K("Số lượng"), dir: "asc" }], fields: [{ key: "name", label: "Tên", column_id: K("Tên") }] });
    const opts = [{ id: "o1", label: "Bắc" }, { id: "o2", label: "Nam" }];
    const blocks = [q("d", "date", { param_only: true }), q("c", "checkbox", { param_only: true }), q("s", "single_select", { param_only: true, options: opts }), q("m", "multi_select", { param_only: true, options: opts }), q("n", "number", { param_only: true }), q("free", "text")];
    await a("form.form.save_draft", { form_id: x.id, config: cfgOf(blocks, [sc("sd", "d", "Ngày", "gte"), sc("sc", "c", "Đang dùng", "eq"), sc("ss", "s", "Vùng", "eq"), sc("sm", "m", "Vùng", "in"), sc("sn", "n", "Số lượng", "in")]) });
    const go = async (id: string, answers: Record<string, unknown>) => (await a("form.source.preview", { form_id: x.id, source_id: id, answers })).items.map((i: any) => i.values.name);
    expect(await go("sd", { d: "2026-03-01" })).toEqual(["Gamma", "Epsilon"]);
    expect(await go("sc", { c: true })).toEqual(["Alpha", "Gamma"]);
    expect(await go("sc", { c: false })).toEqual(["Alpha", "Gamma", "Beta", "Epsilon"]); // an unticked box is no condition
    expect(await go("ss", { s: "o2" })).toEqual(["Beta", "Epsilon"]);
    expect(await go("sm", { m: ["o1", "o2"] })).toEqual(["Alpha", "Gamma", "Beta", "Epsilon"]);
    expect(await go("sm", { m: ["o1"] })).toEqual(["Alpha", "Gamma"]);
    expect(await go("sn", { n: 30 })).toEqual(["Gamma"]);
  });

  it("a question of the wrong kind for the column cannot be published as a param", async () => {
    const x = await setup({ publish: false, sources: [S1({ params: [{ question_id: "kw", column_id: K("Số lượng"), op: "contains" }] })] });
    const err = await fails(a("form.form.publish", { form_id: x.id }));
    expect((err.details.issues as any[]).map((i) => i.code)).toContain("source_param_op");
  });

  it("the page size stays within 500", async () => {
    const x = await newForm();
    const err = await fails(a("form.form.save_draft", { form_id: x.id, config: cfgOf(BLOCKS(), [S1({ limit: 501 })]) }));
    expect(err.code).toBe("validation_error");
  });
});

describe("form sources: what the browser may send", () => {
  it("extra filter, field, limit, table_id are ignored or refused: the result is the one the owner configured", async () => {
    const r = await a("form.fill.lookup", { code: F.code, source_id: "s1", answers: {}, filter: { field: K("Loại"), op: "eq", value: "B" }, field: K("Bí mật"), limit: 500, table_id: randomUUID(), fixed: null, sort: "x" }).catch((e: any) => e);
    if (r instanceof Error || r?.code) expect(["validation_error", "invalid_input"]).toContain(r.code);
    else {
      expect(r.total).toBe(4);
      expect(r.items).toHaveLength(2);
      expect(JSON.stringify(r)).not.toContain("Delta");
      expect(JSON.stringify(r)).not.toContain("S1");
    }
  });

  it("answers carry only the answers of the questions: a key that is not a question changes nothing", async () => {
    expect((await lookup(F.code, { constructor: "x", [K("Loại")]: "B" })).total).toBe(4);
  });

  it("an unknown source id is not_found; a page position that is not a number is refused", async () => {
    expect((await fails(a("form.fill.lookup", { code: F.code, source_id: "nope", answers: {} }))).code).toBe("not_found");
    expect(await lookup(F.code, {}, { cursor: "abc" })).toMatchObject({ status: "error", items: [] });
  });
});

describe("form sources: nothing about the table leaves", () => {
  it("results, the fill page and the public page carry no table id, column id, fixed condition, unused field or person email", async () => {
    const outs = [await lookup(F.code), await plookup(P.code), await a("form.fill.get", { code: F.code }), await publicCall("form.public.get", { code: P.code })];
    const text = JSON.stringify(outs);
    for (const leak of [src.tableId, K("Loại"), K("Bí mật"), K("Tên"), K("Ngành"), K("Số lượng"), '"fixed"', '"table_id"', '"column_id"', "secret", "S1", "S3", "Delta", org.userA2.email, org.userA2.id]) expect(text, String(leak)).not.toContain(String(leak));
    // the person column is shown by name
    expect(JSON.stringify(await lookup(F.code))).toContain(org.userA2.name);
    // the fill page still tells what the page needs: sources by id with fields and params
    const pub = (outs[3] as any).config;
    expect(pub.sources).toEqual([{ id: "s1", name: "Khách", run: "auto", limit: 2, params: [{ question_id: "kw", required: false }, { question_id: "min", required: false }], fields: [{ key: "name", label: "Tên" }, { key: "qty", label: "Số lượng" }, { key: "region", label: "Vùng" }, { key: "boss", label: "Phụ trách" }] }]);
  });

  it("publicConfig keeps only the fields something uses", () => {
    const cfg = FormConfigSchema.parse(cfgOf(BLOCKS(), [S1()]));
    const pub = publicConfig(cfg, new Set()) as any;
    expect(pub.sources[0].fields.map((f: any) => f.key)).toEqual(["name", "qty", "region", "boss"]);
    expect(JSON.stringify(pub)).not.toContain("table_id");
  });
});

describe("form sources: who may change them", () => {
  it("a co-organiser cannot change sources by draft, JSON or discard, but can use the fields that are declared", async () => {
    const x = await setup();
    await a("form.editor.add", { form_id: x.id, user_id: org.userA2.id });
    const cur = (await other("form.form.get", { form_id: x.id })).draft as any;
    const ok = { ...cur, blocks: [...cur.blocks, q("vung2", "text", { autofill: { source_id: "s1", key: "region" } })] };
    await other("form.form.save_draft", { form_id: x.id, config: ok });
    const changed = { ...ok, sources: [{ ...cur.sources[0], fixed: undefined }] };
    expect((await fails(other("form.form.save_draft", { form_id: x.id, config: changed }))).details.reason).toBe("sources_owner_only");
    expect((await fails(other("form.form.save_json", { form_id: x.id, json: { ...changed, schema: "soe-form/1" } }))).details.reason).toMatch(/owner_only/); // a form with a table takes JSON from its owner only
    expect((await fails(other("form.form.save_draft", { form_id: x.id, config: { ...ok, sources: [] } }))).details.reason).toBe("sources_owner_only");
    await a("form.form.save_draft", { form_id: x.id, config: { ...ok, sources: [{ ...cur.sources[0], limit: 3 }] } });
    expect((await fails(other("form.form.discard_draft", { form_id: x.id }))).details.reason).toBe("sources_owner_only");
    expect((await other("form.source.preview", { form_id: x.id, source_id: "s1", answers: {} })).status).toBe("ok");
    expect((await fails(other("form.source.preview", { form_id: x.id, source_id: "s1", answers: {}, source: S1({ limit: 9 }) }))).details.reason).toBe("sources_owner_only");
  });

  it("editor commands list only the owner's tables, with columns, operators and the internal API catalog", async () => {
    expect(JSON.stringify(await a("form.source.tables", {}))).toContain(src.tableId);
    expect(JSON.stringify(await other("form.source.tables", {}))).not.toContain(src.tableId);
    const cols = (await a("form.source.columns", { table_id: src.tableId })).columns as any[];
    const by = (n: string) => cols.find((c) => c.name === n);
    expect(by("Số lượng")).toMatchObject({ usable: true, field_type: "number" });
    expect(by("Số lượng").param_ops.number).toContain("gte");
    expect(by("Tên").param_ops.text).toContain("contains");
    expect(by("Vùng").options.map((o: any) => o.name)).toEqual(["Bắc", "Nam"]);
    expect((await fails(other("form.source.columns", { table_id: src.tableId }))).details.reason).toBe("source_table_forbidden");
    const apis = await a("form.source.internal_apis", {});
    expect(apis.map((x: any) => x.operation)).toEqual(["knowledge.article.search", "knowledge.article.get"]);
    expect(apis[0]).toMatchObject({ enabled: true });
  });

  it("a game never carries sources, a result block or source questions", () => {
    const cfg = FormConfigSchema.parse(cfgOf([q("a", "single_select", { options: [{ id: "x", label: "X" }, { id: "y", label: "Y" }], answer: "x", options_from: { source_id: "s1", key: "name" } }), { id: "res", type: "result", source_id: "s1", mode: "repeat", display: "table", fields: [{ key: "name" }] }], [S1()]));
    expect(checkGame(cfg).map((i) => i.code)).toEqual(expect.arrayContaining(["game_sources", "game_result"]));
  });
});

describe("form sources: only the owner's own tables", () => {
  const draftWith = (tableId: string) => cfgOf(BLOCKS(), [S1({ table_id: tableId })]);
  const forbid = async (p: Promise<unknown>) => expect((await fails(p)).details.reason).toBe("source_table_forbidden");

  it("refuses a Deal table, a shared table, a merged table and another person's table, on save and on publish", async () => {
    const mk = (call: ReturnType<typeof as>) => makeTable(call, { columns: [{ name: "Tên", type: "text" }] });
    const dealLike = await mk(a);
    await run(sql`UPDATE dh_datahubs SET /*scope:system*/ system_key = 'deal' WHERE id = ${dealLike.dhId}::uuid`);
    const merged = await mk(a);
    await run(sql`UPDATE dh_tables SET /*scope:system*/ kind = 'merged' WHERE id = ${merged.tableId}::uuid`);
    const theirs = await mk(other);
    const shared = await mk(other);
    await other("datahub.share.set", { datahub_id: shared.dhId, grantee_id: org.userA1.id, permission: "edit_data" });
    const x = await newForm();
    for (const tb of [dealLike, merged, theirs, shared]) await forbid(a("form.form.save_draft", { form_id: x.id, config: draftWith(tb.tableId) }));
    await run(sql`UPDATE dh_datahubs SET /*scope:system*/ system_key = NULL WHERE id = ${dealLike.dhId}::uuid`);
    const late = await mk(a);
    const y = await newForm();
    await a("form.form.save_draft", { form_id: y.id, config: draftWith(late.tableId) });
    await a("form.question.create_columns", { form_id: y.id });
    await run(sql`UPDATE dh_tables SET /*scope:system*/ kind = 'merged' WHERE id = ${late.tableId}::uuid`);
    const err = await fails(a("form.form.publish", { form_id: y.id }));
    expect((err.details.issues as any[]).map((i) => i.code)).toContain("source_table_forbidden");
  });

  it("a table that stops being fine after publishing stops the source at run time, in plain words", async () => {
    const own = await makeTable(a, { columns: [{ name: "Tên", type: "text" }] });
    await a("datahub.row.create", { table_id: own.tableId, data: { "Tên": "Zeta" } });
    const s = { id: "s1", name: "N", kind: "datahub", table_id: own.tableId, limit: 5, run: "auto", params: [], sort: [], fields: [{ key: "name", label: "Tên", column_id: own.cols["Tên"]!.key }] };
    const blocks = [{ id: "res", type: "result", source_id: "s1", mode: "repeat", display: "list", fields: [{ key: "name" }] }, q("free", "text")];
    const x = await setup({ blocks, sources: [s] });
    expect(names(await lookup(x.code))).toEqual(["Zeta"]);
    const gone = { status: "error", items: [], message: "Nguồn dữ liệu không dùng được. Báo chủ form." };
    await run(sql`UPDATE dh_tables SET /*scope:system*/ kind = 'merged' WHERE id = ${own.tableId}::uuid`);
    expect(await lookup(x.code)).toMatchObject(gone);
    await run(sql`UPDATE dh_tables SET /*scope:system*/ kind = 'normal', deleted_at = now() WHERE id = ${own.tableId}::uuid`);
    const del = await lookup(x.code);
    expect(del).toMatchObject({ status: "error", items: [] });
    expect(JSON.stringify(del)).not.toContain(own.tableId);
    await run(sql`UPDATE dh_tables SET /*scope:system*/ deleted_at = NULL WHERE id = ${own.tableId}::uuid`);
    await run(sql`UPDATE dh_datahubs SET /*scope:system*/ system_key = 'deal' WHERE id = ${own.dhId}::uuid`);
    expect(await lookup(x.code)).toMatchObject(gone);
    await run(sql`UPDATE dh_datahubs SET /*scope:system*/ system_key = NULL WHERE id = ${own.dhId}::uuid`);
    expect(names(await lookup(x.code))).toEqual(["Zeta"]);
  });

  it("a form whose owner changed: the new owner does not own the table, so the source stops", async () => {
    const x = await setup();
    expect((await lookup(x.code)).status).toBe("ok");
    await run(sql`UPDATE forms SET /*scope:system*/ owner_id = ${org.userA2.id}::uuid WHERE id = ${x.id}::uuid`);
    expect(await lookup(x.code)).toMatchObject({ status: "error", items: [] });
    await run(sql`UPDATE forms SET /*scope:system*/ owner_id = ${org.userA1.id}::uuid WHERE id = ${x.id}::uuid`);
    expect((await lookup(x.code)).status).toBe("ok");
  });
});

describe("form sources: the gates of filling", () => {
  it("internal: not in the audience, anonymous and closed are refused", async () => {
    const x = await setup();
    expect((await lookup(x.code)).status).toBe("ok");
    expect((await fails(as(t, org.guestSale.id)("form.fill.lookup", { code: x.code, source_id: "s1", answers: {} }))).details.reason).toBe("not_in_audience");
    await a("form.form.update", { form_id: x.id, access: "selected", audience: { user_ids: [org.userA2.id] } });
    expect((await fails(as(t, org.leaderA.id)("form.fill.lookup", { code: x.code, source_id: "s1", answers: {} }))).details.reason).toBe("not_in_audience");
    expect((await other("form.fill.lookup", { code: x.code, source_id: "s1", answers: {} })).status).toBe("ok");
    expect((await fails(publicCall("form.fill.lookup", { code: x.code, source_id: "s1", answers: {} }))).code).toBe("unauthenticated");
    await run(sql`UPDATE forms SET /*scope:system*/ status = 'closed' WHERE id = ${x.id}::uuid`);
    expect((await fails(other("form.fill.lookup", { code: x.code, source_id: "s1", answers: {} }))).details.reason).toBe("form_closed");
  });

  it("public: closed, paused, link off, a bad token, and an internal form's code are refused", async () => {
    const x = await setup();
    await makePublic(x.id);
    expect((await plookup(x.code)).status).toBe("ok");
    expect((await fails(publicCall("form.public.lookup", { code: x.code, source_id: "s1", answers: {}, fill_token: "1.deadbeef" }))).details.reason).toBe("bad_token");
    expect((await fails(plookup(F.code))).code).toBe("not_found");
    await run(sql`UPDATE forms SET /*scope:system*/ link_enabled = false WHERE id = ${x.id}::uuid`);
    expect((await fails(plookup(x.code))).details.reason).toBe("link_off");
    await run(sql`UPDATE forms SET /*scope:system*/ link_enabled = true, status = 'closed' WHERE id = ${x.id}::uuid`);
    expect((await fails(plookup(x.code))).details.reason).toBe("form_closed");
    await run(sql`UPDATE forms SET /*scope:system*/ status = 'paused' WHERE id = ${x.id}::uuid`);
    expect((await fails(plookup(x.code))).details.reason).toBe("form_paused");
  });

  it("30 lookups a minute for a person or an IP, apart from the submit limit", async () => {
    const x = await setup();
    await makePublic(x.id);
    expect(LOOKUP.perMinute).toBe(30);
    for (let n = 0; n < 30; n++) await plookup(x.code, {}, {}, "10.9.9.9");
    expect(await fails(plookup(x.code, {}, {}, "10.9.9.9"))).toMatchObject({ code: "rate_limited", details: { reason: "ip_rate" } });
    expect((await plookup(x.code, {}, {}, "10.9.9.10")).status).toBe("ok");
    for (let n = 0; n < 30; n++) await lookup(x.code);
    expect((await fails(lookup(x.code))).code).toBe("rate_limited");
  });
});

describe("form sources: the box of what a public form shows", () => {
  it("publish public asks once; a stale hash is no use; a changed column asks again; an AI connection cannot confirm", async () => {
    const x = await setup({ publish: false });
    const err = await fails(a("form.form.update", { form_id: x.id, access: "public" }));
    expect(err.details).toMatchObject({ reason: "exposure_confirm", confirm_on_web: false });
    const item = err.details.exposure[0].items[0];
    expect(item).toMatchObject({ name: "Khách", kind: "datahub", columns: ["Tên", "Số lượng", "Vùng", "Phụ trách"], unfiltered: false });
    expect(item.conditions).toEqual([{ column: "Loại", op: "eq", value: "A" }]);
    const ai = await aiCall(org.userA1.id);
    expect((await fails(ai("form.form.update", { form_id: x.id, access: "public", confirm_exposure: err.details.hash }))).details).toMatchObject({ reason: "exposure_confirm", confirm_on_web: true });
    expect((await fails(a("form.form.update", { form_id: x.id, access: "public", confirm_exposure: "stale" }))).details.reason).toBe("exposure_confirm");
    await a("form.form.update", { form_id: x.id, access: "public", confirm_exposure: err.details.hash });
    await a("form.form.publish", { form_id: x.id });
    await a("form.form.publish", { form_id: x.id });
    const cur = (await a("form.form.get", { form_id: x.id })).draft as any;
    await a("form.form.save_draft", { form_id: x.id, config: { ...cur, sources: [{ ...cur.sources[0], fixed: { field: K("Loại"), op: "in", value: ["A", "B"] } }] } });
    const again = await fails(a("form.form.publish", { form_id: x.id }));
    expect(again.details.reason).toBe("exposure_confirm");
    expect(again.details.hash).not.toBe(err.details.hash);
    expect((await fails(ai("form.form.publish", { form_id: x.id, confirm_exposure: again.details.hash }))).details.confirm_on_web).toBe(true);
    expect((await fails(a("form.form.publish", { form_id: x.id, confirm_exposure: err.details.hash }))).details.reason).toBe("exposure_confirm");
    await a("form.form.publish", { form_id: x.id, confirm_exposure: again.details.hash });
    const plain = await setup({ blocks: [q("free", "text")], sources: [] });
    await a("form.form.update", { form_id: plain.id, access: "public" });
  });

  it("an AI connection may publish an unchanged form whose exposure was confirmed on the web", async () => {
    const x = await setup();
    await makePublic(x.id);
    await (await aiCall(org.userA1.id))("form.form.publish", { form_id: x.id });
  });
});

describe("form sources: the check at submit", () => {
  const submit = (code: string, answers: Record<string, unknown>, picks?: Record<string, string>) => a("form.response.submit", { code, answers, attempt_id: randomUUID(), ...(picks ? { picks } : {}) });
  const idOf = async (code: string, name: string) => ((await lookup(code)).items as any[]).concat((await lookup(code, {}, { cursor: "2" })).items).find((i) => i.values.name === name).id as string;
  const dump = async (tableId: string) => JSON.stringify(await a("datahub.row.list", { table_id: tableId }));

  it("an invented option value is refused; a real one is saved", async () => {
    const x = await setup();
    expect((await fails(submit(x.code, { who: "Không có thật" }))).details.issues[0].question_id).toBe("who");
    expect((await submit(x.code, { who: "Gamma" })).row_id).toBeTruthy();
  });

  it("a locked autofill takes the server's value, whatever the browser sent; no pick clears it", async () => {
    const x = await setup();
    const gamma = await idOf(x.code, "Gamma");
    await submit(x.code, { vung: "Hacker" }, { s1: gamma });
    const one = await dump(x.tableId);
    expect(one).toContain("Bắc");
    expect(one).not.toContain("Hacker");
    await submit(x.code, { vung: "Hacker2" });
    expect(await dump(x.tableId)).not.toContain("Hacker2");
  });

  it("a row id outside the conditions (the hidden row, a made-up id) is refused", async () => {
    const x = await setup();
    const delta = ((await a("datahub.row.list", { table_id: src.tableId })).items as any[]).find((r) => Object.values(r.data).includes("Delta")).id as string;
    for (const pick of [delta, randomUUID(), "not-an-id"]) expect((await fails(submit(x.code, { vung: "x" }, { s1: pick }))).details.issues[0].question_id).toBe("vung");
    const gamma = await idOf(x.code, "Gamma");
    expect((await fails(submit(x.code, { kw: "Vận", vung: "x" }, { s1: gamma }))).details.issues[0].question_id).toBe("vung");
  });

  it("a param_only question is not written and needs no column; the public form checks the same way", async () => {
    const x = await setup();
    await submit(x.code, { kw: "Vận", free: "ghi chú" });
    const d = await dump(x.tableId);
    expect(d).toContain("ghi chú");
    expect(d).not.toContain("Vận");
    expect(((await a("datahub.table.get", { table_id: x.tableId })).columns as any[]).map((c) => c.name)).not.toContain("Câu kw");
    const bad = await fails(publicCall("form.public.submit", { code: P.code, answers: { who: "Không có thật" }, attempt_id: randomUUID(), fill_token: token(P.code) }, "10.5.5.5"));
    expect(bad.details.issues[0].question_id).toBe("who");
    expect((await publicCall("form.public.submit", { code: P.code, answers: { who: "Alpha" }, attempt_id: randomUUID(), fill_token: token(P.code) }, "10.5.5.6")).row_id).toBeTruthy();
  });

  it("the check reads the PUBLISHED version: a draft that drops the source changes nothing until published", async () => {
    const x = await setup();
    const cur = (await a("form.form.get", { form_id: x.id })).draft as any;
    await a("form.form.save_draft", { form_id: x.id, config: { ...cur, sources: [], blocks: cur.blocks.filter((b: any) => b.type !== "result" && !b.options_from && !b.autofill && !b.param_only) } });
    expect((await fails(submit(x.code, { who: "Không có thật" }))).details.issues[0].question_id).toBe("who");
  });
});

describe("form sources: colors of choices", () => {
  it("a choice field says the colors of the choices that are in the results, no others", async () => {
    const x = await setup();
    const r = await lookup(x.code, { kw: "Bán" });
    const region = (r.fields as any[]).find((f) => f.key === "region");
    expect(region.options.map((o: any) => o.name)).toEqual(["Bắc"]);
    expect(typeof region.options[0].color === "string" || region.options[0].color === null).toBe(true);
    expect((r.fields as any[]).find((f) => f.key === "name").options).toBeUndefined();
  });
});

describe("form sources: Knowledge as a source", () => {
  it("only published articles the owner can read; drafts do not show", async () => {
    const mgrA = as(t, org.mgrA.id);
    const PARA = "Quy trình tạo deal mới gồm nhiều bước: kiểm tra khách hàng, nhập thông tin cơ bản, chọn người tham gia và xác nhận tỉ lệ com với quản lý. ";
    const doc = { type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Nội dung" }] }, { type: "paragraph", content: [{ type: "text", text: PARA.repeat(3) }] }] };
    const tag = "zxq" + randomUUID().slice(0, 6);
    const pubTitle = "Bài đã đăng " + tag;
    const published = await a("knowledge.article.save", { title: pubTitle, summary: "Tóm tắt " + tag, body: doc, category: "business", type: "guide", tags: ["deal"] });
    await a("knowledge.article.submit", { id: published.post_id });
    await mgrA("review.decide", { post_id: published.post_id, decision: "approve" });
    await a("knowledge.article.save", { title: "Bài nháp " + tag, summary: "Nháp " + tag, body: doc, category: "business", type: "guide", tags: ["deal"] });
    await other("knowledge.article.save", { title: "Nháp người khác " + tag, summary: "Nháp " + tag, body: doc, category: "business", type: "guide", tags: ["deal"] });
    const sources = [{ id: "s1", name: "Bài viết", kind: "internal", operation: "knowledge.article.search", limit: 20, run: "auto", params: [{ name: "q", question_id: "kw", required: true }], fields: [{ key: "title", label: "Tiêu đề", path: "title" }, { key: "author", label: "Tác giả", path: "author_name" }] }];
    const blocks = [q("kw", "text", { param_only: true }), { id: "res", type: "result", source_id: "s1", mode: "repeat", display: "list", fields: [{ key: "title" }, { key: "author" }] }, q("free", "text")];
    const x = await setup({ blocks, sources });
    expect(await lookup(x.code, {})).toMatchObject({ status: "incomplete", missing: ["kw"] });
    const r = await lookup(x.code, { kw: tag });
    const titles = (r.items as any[]).map((i) => i.values.title).filter((s) => String(s).includes(tag));
    expect(titles).toEqual([pubTitle]);
    expect(JSON.stringify(r)).not.toContain(org.userA1.email);
    // the body is sent only when a field asks for it, cleaned: no script address, no address that is not http(s)
    expect(JSON.stringify(r)).not.toContain("Nội dung");
    const bodyDoc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Đọc kỹ " + tag + ". " + PARA.repeat(3), marks: [{ type: "link", attrs: { href: "javascript:alert(1)", onclick: "x" } }] }] }, { type: "image", attrs: { src: "data:text/html;base64,AAA", alt: "ảnh" } }] };
    const withBody = await a("knowledge.article.save", { title: "Có nội dung " + tag, summary: "S " + tag, body: bodyDoc, category: "business", type: "guide", tags: ["deal"] });
    await a("knowledge.article.submit", { id: withBody.post_id });
    await mgrA("review.decide", { post_id: withBody.post_id, decision: "approve" });
    const sources2 = [{ ...(sources[0] as object), fields: [{ key: "title", label: "Tiêu đề", path: "title" }, { key: "body", label: "Nội dung", path: "body" }] }];
    const y = await setup({ blocks: [q("kw", "text", { param_only: true }), { id: "res", type: "result", source_id: "s1", mode: "repeat", display: "list", fields: [{ key: "title" }], detail_keys: ["title", "body"] }], sources: sources2 });
    const r2 = await lookup(y.code, { kw: tag });
    const hit = (r2.items as any[]).find((i) => i.values.title === "Có nội dung " + tag);
    expect(hit.values.body.type).toBe("doc");
    const text = JSON.stringify(hit.values.body);
    expect(text).toContain("Đọc kỹ");
    expect(text).not.toContain("javascript:");
    expect(text).not.toContain("data:text");
    expect(text).not.toContain("onclick");
    expect((r2.fields as any[]).find((f) => f.key === "body").type).toBe("doc");
  });
});

describe("form sources: import, clone, export", () => {
  it("a source on a table the importer does not own loses the table and is reported; the filler's export has no sources", async () => {
    const x = await setup();
    const ex = (await a("form.form.export", { form_id: x.id })).json as any;
    expect(ex.sources[0].table_id).toBe(src.tableId);
    const mine = await other("datahub.datahub.create", { name: "DH A2 " + randomUUID().slice(0, 6) });
    const imported = await other("form.form.import", { json: ex, datahub_id: mine.id });
    expect(imported.source_issues).toEqual([{ source_id: "s1", name: "Khách", reason: "table_not_owned", message: expect.any(String) }]);
    const draft = (await other("form.form.get", { form_id: imported.form_id })).draft as any;
    expect(draft.sources[0].table_id).toBeNull();
    expect(JSON.stringify(draft)).not.toContain(src.tableId);
    const y = await other("form.form.create", { name: "Của A2", datahub_id: mine.id });
    expect((await other("form.form.save_json", { form_id: y.id, json: ex })).source_issues).toHaveLength(1);
    const err = await fails(other("form.form.publish", { form_id: imported.form_id }));
    expect(JSON.stringify(err.details.issues)).toContain("source_table_missing");
    const cl = await a("form.form.clone", { form_id: x.id });
    expect(cl.source_issues).toEqual([]);
    expect(((await a("form.form.get", { form_id: cl.form_id })).draft as any).sources[0].table_id).toBe(src.tableId);
    const fillerView = (await other("form.form.export", { code: x.code })).json as any;
    expect(fillerView.sources).toBeUndefined();
    expect(JSON.stringify(fillerView)).not.toContain(src.tableId);
  });

  it("transfer: the confirmations are cleared (the new owner confirms again)", async () => {
    const x = await setup();
    await makePublic(x.id);
    expect(((await run(sql`SELECT exposure_acks FROM forms WHERE /*scope:system*/ id = ${x.id}::uuid`)).rows[0] as any).exposure_acks.length).toBe(1);
    const { formTransferHandler } = await import("../src/modules/form/transfer");
    await t.c.db.db.transaction(async (tx: any) => {
      await formTransferHandler.execute(tx, org.userA1.id, org.userA2.id, {} as never, { userId: org.admin.id } as never);
    });
    const after = (await run(sql`SELECT exposure_acks, owner_id FROM forms WHERE /*scope:system*/ id = ${x.id}::uuid`)).rows[0] as any;
    expect(after.exposure_acks).toEqual([]);
    expect(after.owner_id).toBe(org.userA2.id);
    await run(sql`UPDATE forms SET /*scope:system*/ owner_id = ${org.userA1.id}::uuid WHERE id = ${x.id}::uuid`);
  });
});

describe("form sources: holes closed after review", () => {
  it("only the owner confirms the box: a co-organiser with the right hash is told to wait; after the owner confirmed, the co-organiser publishes", async () => {
    const x = await setup({ blocks: [q("free", "text")], sources: [] });
    await a("form.form.update", { form_id: x.id, access: "public" });
    await a("form.editor.add", { form_id: x.id, user_id: org.userA2.id });
    const cur = (await a("form.form.get", { form_id: x.id })).draft as any;
    await a("form.form.save_draft", { form_id: x.id, config: cfgOf([...BLOCKS()], [S1()]) });
    await a("form.question.create_columns", { form_id: x.id });
    const err = await fails(other("form.form.publish", { form_id: x.id }));
    expect(err.details).toMatchObject({ reason: "exposure_confirm", owner_only: true });
    expect(err.message).toBe("Chờ chủ form xác nhận dữ liệu sẽ lộ ra.");
    const again = await fails(other("form.form.publish", { form_id: x.id, confirm_exposure: err.details.hash }));
    expect(again.details.owner_only).toBe(true);
    await a("form.form.publish", { form_id: x.id, confirm_exposure: err.details.hash });
    await other("form.form.publish", { form_id: x.id });
    expect(cur).toBeTruthy();
  });

  it("an AI connection (form menu only) cannot preview, read columns or look up a source", async () => {
    const ai = await aiCall(org.userA1.id);
    const forbidden = async (p: Promise<unknown>) => expect((await fails(p)).code).toBe("ai_not_allowed");
    await forbidden(ai("form.source.preview", { form_id: F.id, source_id: "s1", answers: {}, source: S1() }));
    await forbidden(ai("form.source.columns", { table_id: src.tableId }));
    await forbidden(ai("form.fill.lookup", { code: F.code, source_id: "s1", answers: {} }));
  });

  it("the check at submit counts against 30 a minute, so values cannot be probed in bulk", async () => {
    const x = await setup();
    const go = () => a("form.response.submit", { code: x.code, answers: { who: "Gamma" }, attempt_id: randomUUID() });
    for (let n = 0; n < 30; n++) await go();
    expect((await fails(go())).code).toBe("rate_limited");
  });
});

describe("form sources: speed on a big table", () => {
  it("a source on 10,000 rows, filtered by one question", async () => {
    const big = await makeTable(a, { columns: [{ name: "Tên", type: "text" }, { name: "Mã", type: "text" }] });
    for (let chunk = 0; chunk < 20; chunk++) {
      const ops = Array.from({ length: 500 }, (_, n) => ({ op: "create", data: { "Tên": "Dòng " + (chunk * 500 + n), "Mã": "M" + ((chunk * 500 + n) % 500) } }));
      await a("datahub.row.batch", { table_id: big.tableId, ops });
    }
    await drainOutbox(t);
    const s = { id: "s1", name: "Lớn", kind: "datahub", table_id: big.tableId, limit: 50, run: "auto", params: [{ question_id: "kw", column_id: big.cols["Mã"]!.key, op: "eq", required: true }], sort: [], fields: [{ key: "name", label: "Tên", column_id: big.cols["Tên"]!.key }] };
    const blocks = [q("kw", "text", { param_only: true }), { id: "res", type: "result", source_id: "s1", mode: "repeat", display: "list", fields: [{ key: "name" }] }, q("free", "text")];
    const x = await setup({ blocks, sources: [s] });
    await lookup(x.code, { kw: "M7" });
    const t0 = performance.now();
    const r = await lookup(x.code, { kw: "M7" });
    const ms = Math.round(performance.now() - t0);
    console.warn("[form-sources] 10,000 rows, one question filter: " + ms + " ms, " + r.total + " found");
    expect(r.total).toBe(20);
    expect(ms).toBeLessThan(2000);
  }, 180_000);
});
