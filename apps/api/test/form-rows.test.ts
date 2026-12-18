import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, drainOutbox, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { checkGame, conditionalIds, flatten, FormConfigSchema, publicConfig, visibleBlocks, type FormConfig } from "../src/modules/form/config";
import { parseFormJson } from "../src/modules/form/io";
import { resetSpamState } from "../src/modules/form";

const q = (id: string, input = "text", extra: Record<string, unknown> = {}) => ({ id, type: "question", input, label: `Câu ${id}`, ...extra });
const row = (id: string, cols: unknown[][], extra: Record<string, unknown> = {}) => ({ id, type: "row", columns: cols.map((blocks, i) => ({ id: `${id}c${i + 1}`, blocks })), ...extra });
const cfgOf = (blocks: unknown[], extra: Record<string, unknown> = {}) => ({ schema: "soe-form/1", title: "Form", description: "", appearance: {}, blocks, ...extra });
const parse = (blocks: unknown[]) => FormConfigSchema.safeParse(cfgOf(blocks));
const msgs = (blocks: unknown[]) => {
  const r = parse(blocks);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};

describe("form rows: configuration", () => {
  it("accepts a row of two or three columns, a ratio on two, and a row inside a group", () => {
    expect(parse([row("r", [[q("a")], [q("b")]])]).success).toBe(true);
    expect(parse([row("r", [[q("a")], [q("b")]], { ratio: "2-1" })]).success).toBe(true);
    expect(parse([row("r", [[q("a")], [q("b")], [q("c"), { id: "h", type: "heading", text: "x" }]])]).success).toBe(true);
    expect(parse([{ id: "g", type: "group", title: "Nhóm", blocks: [row("r", [[q("a")], [q("b")]])] }]).success).toBe(true);
  });

  it("refuses a row in a row, a group or page break in a column, one or four columns, an empty column, with a sentence and the place", () => {
    expect(msgs([row("r", [[q("a")], [row("in", [[q("b")], [q("c")]])]])])).toEqual(["blocks.0.columns.1.blocks.0.type: Không đặt hàng trong một cột (hàng không lồng nhau)."]);
    expect(msgs([row("r", [[q("a")], [{ id: "g", type: "group", blocks: [] }]])])).toEqual(["blocks.0.columns.1.blocks.0.type: Không đặt nhóm trong một cột."]);
    expect(msgs([row("r", [[q("a")], [{ id: "p", type: "page_break" }]])])).toEqual(["blocks.0.columns.1.blocks.0.type: Không đặt ngắt trang trong một cột."]);
    expect(msgs([row("r", [[q("a")]])])).toEqual(["blocks.0.columns: Hàng cần 2 hoặc 3 cột."]);
    expect(msgs([row("r", [[q("a")], [q("b")], [q("c")], [q("d")]])])).toEqual(["blocks.0.columns: Hàng tối đa 3 cột."]);
    expect(msgs([row("r", [[q("a")], []])])).toEqual(["blocks.0.columns.1.blocks: Cột không được để trống."]);
    expect(msgs([row("r", [[q("a")], [q("b")], [q("c")]], { ratio: "1-2" })])).toEqual(["blocks.0.ratio: Tỉ lệ cột chỉ dùng cho hàng hai cột."]);
    expect(msgs([row("r", [[q("a")], [q("b")]], { ratio: "3-1" })])[0]).toMatch(/^blocks\.0\.ratio: /);
    // a bad question inside a column names the field
    expect(msgs([row("r", [[q("a")], [q("b", "nope")]])])[0]).toMatch(/^blocks\.0\.columns\.1\.blocks\.0\.input: /);
  });

  it("refuses a column id used twice or equal to a block id; JSON import reports it and duplicate block ids inside columns", () => {
    expect(msgs([row("r", [[q("a")], [q("b")]]), row("s", [[q("c")], [q("d")]], {}), ])).toEqual([]);
    const dup = [row("r", [[q("a")], [q("b")]]), { ...row("s", [[q("c")], [q("d")]]), columns: [{ id: "rc1", blocks: [q("c")] }, { id: "sc2", blocks: [q("d")] }] }];
    expect(msgs(dup)).toEqual(["blocks.1.columns.0.id: Mã cột \"rc1\" bị trùng."]);
    expect(msgs([q("rc2"), row("r", [[q("a")], [q("b")]])])).toEqual(["blocks.1.columns.1.id: Mã cột \"rc2\" bị trùng."]);
    expect(() => parseFormJson(cfgOf([q("a"), row("r", [[q("b")], [q("a")]])]))).toThrow(/bị trùng/);
    try {
      parseFormJson(cfgOf([row("r", [[q("a")]])]));
    } catch (e) {
      expect((e as { details: { issues: { path: string; message: string }[] } }).details.issues).toEqual([{ path: "blocks[0].columns", message: "Hàng cần 2 hoặc 3 cột." }]);
    }
  });

  it("reads columns left to right, each top to bottom, rows inside groups included", () => {
    const cfg = FormConfigSchema.parse(cfgOf([q("a"), row("r", [[q("b"), q("c")], [q("d")], [q("e")]]), { id: "g", type: "group", blocks: [q("f"), row("r2", [[q("x")], [q("h")]])] }, q("i")]));
    expect(flatten(cfg.blocks).map((f) => f.block.id)).toEqual(["a", "r", "b", "c", "d", "e", "g", "f", "r2", "x", "h", "i"]);
  });
});

describe("form rows: visibility and public copy", () => {
  const cfg = (): FormConfig =>
    FormConfigSchema.parse(
      cfgOf([
        q("k", "single_select", { options: [{ id: "o1", label: "Có" }, { id: "o2", label: "Không" }] }),
        row("r", [[q("a", "text", { show_if: { field: "k", op: "eq", value: "o1" } }), q("a2")], [q("b", "text", { show_if: { field: "later", op: "is_not_empty" } }), q("c")]]),
        q("later"),
      ]),
    );

  it("a question in a column follows its own condition; a condition on a question that comes later in reading order never holds", () => {
    const hidden = visibleBlocks(cfg(), { k: "o2", later: "x" }).visible;
    expect([...hidden].sort()).toEqual(["a2", "c", "k", "later", "r"]);
    const shown = visibleBlocks(cfg(), { k: "Có" }).visible;
    expect(shown.has("a")).toBe(true);
    expect(shown.has("b")).toBe(false);
    expect([...conditionalIds(cfg())].sort()).toEqual(["a", "b"]);
  });

  it("the public copy drops answers and column keys inside columns, prunes empty columns and unwraps a row left with one column", () => {
    const c = FormConfigSchema.parse(cfgOf([row("r", [[q("a", "single_select", { options: [{ id: "x", label: "X" }], answer: "x", points: 3, column_id: "col1" })], [q("b", "text", { column_id: "col2" })]], { ratio: "1-2" }), row("s", [[q("c", "text", { column_id: "col3" })], [q("d")], [q("e")]])]));
    const pub = publicConfig(c, new Set(["b"])) as { blocks: { id: string; type: string; columns?: { id: string; blocks: Record<string, unknown>[] }[] }[] };
    const json = JSON.stringify(pub);
    for (const bad of ["column_id", '"answer"', '"points"']) expect(json).not.toContain(bad);
    // row r lost its column of b: only a is left, so the plain question takes the row's place; row s keeps three columns
    expect(pub.blocks.map((b) => b.id)).toEqual(["a", "s"]);
    const off = publicConfig(c, new Set(["d"])) as { blocks: { id: string; columns?: unknown[]; ratio?: string }[] };
    expect(off.blocks[1]!.columns).toHaveLength(2);
    expect(off.blocks[1]!.ratio).toBeUndefined();
    const keep = publicConfig(c, new Set()) as { blocks: { id: string; ratio?: string }[] };
    expect(keep.blocks[0]!.ratio).toBe("1-2");
  });

  it("a game has no row: checkGame says so", () => {
    const c = FormConfigSchema.parse(cfgOf([q("a", "text", { answer: ["x"], points_mode: 100 }), row("r", [[q("b")], [q("c")]])]));
    expect(checkGame(c).map((i) => i.code)).toContain("game_flat");
  });
});

describe("form rows: fill, quiz, JSON", () => {
  let t: TestApp;
  let org: Org;
  let a: ReturnType<typeof as>;
  let u: ReturnType<typeof as>;
  beforeAll(async () => {
    t = await makeApp();
    org = await seedOrg(t);
    await unlimit(t, org.userA1.id);
    await unlimit(t, org.userA2.id);
    a = as(t, org.userA1.id, "web");
    u = as(t, org.userA2.id, "web");
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(() => resetSpamState());

  async function build(blocks: unknown[], extra: Record<string, unknown> = {}) {
    const dh = await a("datahub.datahub.create", { name: `DH ${randomUUID().slice(0, 8)}` });
    const f = await a("form.form.create", { name: `Form ${randomUUID().slice(0, 6)}`, datahub_id: dh.id });
    await a("form.form.save_draft", { form_id: f.id, config: cfgOf(blocks, extra) });
    await a("form.question.create_columns", { form_id: f.id });
    await a("form.form.publish", { form_id: f.id });
    return { id: f.id as string, code: f.code as string, tableId: f.table_id as string, dh: dh.id as string };
  }
  const colKey = async (tableId: string, name: string) => ((await a("datahub.table.get", { table_id: tableId })).columns as { key: string; name: string }[]).find((c) => c.name === name)!.key;

  it("saves a row, ignores a hidden question in a column, counts a required question in a column, and the public get shows the row without secrets", async () => {
    const x = await build([
      q("k", "single_select", { options: [{ label: "Có" }, { label: "Không" }], required: true }),
      row("r", [[q("n", "text", { required: true }), q("m", "text")], [q("v", "text", { show_if: { field: "k", op: "eq", value: "Có" }, required: true })]]),
    ]);
    const bad = await fails(u("form.response.submit", { code: x.code, answers: { k: "Không" }, attempt_id: randomUUID() }));
    expect(bad.details.issues).toEqual([{ question_id: "n", message: "Câu này bắt buộc." }]);
    const bad2 = await fails(u("form.response.submit", { code: x.code, answers: { k: "Có", n: "Tên" }, attempt_id: randomUUID() }));
    expect(bad2.details.issues).toEqual([{ question_id: "v", message: "Câu này bắt buộc." }]);
    const ok = await u("form.response.submit", { code: x.code, answers: { k: "Không", n: "Tên", v: "bỏ" }, attempt_id: randomUUID() });
    await drainOutbox(t);
    const list = (await a("datahub.row.list", { table_id: x.tableId })).items as { id: string; data: Record<string, unknown> }[];
    const r = list.find((z) => z.id === ok.row_id)!;
    expect(r.data[await colKey(x.tableId, "Câu n")]).toBe("Tên");
    expect(r.data[await colKey(x.tableId, "Câu v")]).toBeUndefined();
    const got = await u("form.fill.get", { code: x.code });
    const rowOut = got.config.blocks[1] as { type: string; columns: { blocks: { id: string }[] }[] };
    expect(rowOut.type).toBe("row");
    expect(rowOut.columns.map((c) => c.blocks.map((b) => b.id))).toEqual([["n", "m"], ["v"]]);
    expect(JSON.stringify(got.config)).not.toContain("column_id");
  });

  it("grades a quiz whose questions sit in columns, and keeps the response order left column then right", async () => {
    const x = await build(
      [row("r", [[q("s", "single_select", { options: [{ label: "A" }, { label: "B" }], answer: "A", points: 2 })], [q("t", "text", { answer: ["đúng"], points: 3 })]])],
      { quiz: { enabled: true, scale: "raw", show: "score", max_attempts: 2 } },
    );
    const res = await u("form.response.submit", { code: x.code, answers: { s: "A", t: "Đúng" }, attempt_id: randomUUID() });
    expect(res.quiz).toMatchObject({ score: 5, max: 5 });
    const sum = await a("form.response.summary", { form_id: x.id });
    expect((sum.questions as { question_id: string }[]).map((z) => z.question_id)).toEqual(["s", "t"]);
  });

  it("JSON export then import gives the same blocks, ids and ratio; clone keeps the rows", async () => {
    const blocks = [q("a"), row("r", [[q("b"), { id: "tx", type: "text", text: "xin chào" }], [q("c")]], { ratio: "1-2" }), { id: "g", type: "group", title: "Nhóm", blocks: [row("r2", [[q("d")], [q("e")], [q("f")]])] }];
    const x = await build(blocks);
    const exp = await a("form.form.export", { form_id: x.id });
    const stripName = (b: unknown): unknown => JSON.parse(JSON.stringify(b, (k, v) => (k === "column_name" || k === "column_id" ? undefined : v)));
    const shape = (cfg: { blocks: unknown[] }) => stripName(cfg.blocks);
    expect(shape(exp.json)).toEqual(shape(cfgOf(blocks) as { blocks: unknown[] }));
    const imp = await a("form.form.import", { datahub_id: x.dh, json: exp.json, name: "Nhập lại" });
    const got = (await a("form.form.get", { form_id: imp.form_id })).draft;
    expect(stripName(got.blocks)).toEqual(shape(cfgOf(blocks) as { blocks: unknown[] }));
    const cl = await a("form.form.clone", { form_id: x.id, name: "Bản sao" });
    const cd = (await a("form.form.get", { form_id: cl.form_id })).draft;
    expect(flatten(cd.blocks).map((f) => f.block.id)).toEqual(flatten(FormConfigSchema.parse(cfgOf(blocks)).blocks).map((f) => f.block.id));
    const bad = await fails(a("form.form.save_json", { form_id: x.id, json: cfgOf([row("r", [[q("a")]])]) }));
    expect(bad.code).toBe("validation_error");
    expect(bad.details.issues[0].path).toBe("blocks[0].columns");
  });
});
