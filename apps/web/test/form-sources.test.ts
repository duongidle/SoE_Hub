import { describe, expect, it } from "vitest";
import { type Block, canPick, type FormConfig, flat, type Question, type ResultBlock, type SourceDef } from "../src/pages/form/model";
import {
  addFieldToResult, applyPick, appendResult, autofillFits, choiceFits, clearAutofill, dropField, IDLE, lookupOnly, lookupReducer, missingRequired, newFieldKey, paramSignature,
  pickGone, pruneFieldRefs, removeSource, setAutofill, setChoiceFrom, usage, type LookupResult,
} from "../src/pages/form/source-model";

const q = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input: "text", label: id, ...extra }) as unknown as Block;
const src = (id = "s1"): SourceDef => ({ id, name: "Khách hàng", kind: "datahub", table_id: "t", params: [{ question_id: "nganh", column_id: "nganh", op: "eq", required: true }], fields: [{ key: "ten", label: "Tên", column_id: "ten" }, { key: "hang", label: "Hạng", column_id: "hang" }, { key: "dt", label: "Doanh thu", column_id: "dt" }] });
const cfg = (blocks: Block[], sources: SourceDef[] = [src()]): FormConfig => ({ title: "t", description: "", appearance: {}, blocks, sources });
const res = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: "result", source_id: "s1", fields: [{ key: "ten" }], ...extra }) as unknown as Block;
const ids = (c: FormConfig) => flat(c.blocks).map((f) => f.block.id);

describe("dropping a field", () => {
  it("makes a block of results with that field at the place, also at the end of the form and into a column", () => {
    const c = cfg([q("a"), q("b")]);
    expect(ids(dropField(c, "s1", "ten", { kind: "before", id: "b" })!.cfg).filter((x) => x !== "a" && x !== "b")).toHaveLength(1);
    const end = dropField(c, "s1", "ten", { kind: "after", id: "b" })!;
    expect(end.cfg.blocks.at(-1)!.id).toBe(end.id);
    const side = dropField(c, "s1", "ten", { kind: "right", id: "a" })!;
    expect(side.cfg.blocks[0]!.type).toBe("row");
    const made = flat(side.cfg.blocks).find((f) => f.block.id === side.id)!.block as ResultBlock;
    expect(made.fields).toEqual([{ key: "ten" }]);
    expect(made.source_id).toBe("s1");
  });
  it("refuses a place a block of results may not take (into a group's row column list is fine, a page break neighbour is fine, onto itself is not)", () => {
    expect(dropField(cfg([q("a")]), "s1", "ten", { kind: "into", id: "a" })).toBeNull();
  });
  it("adds a field once to a block of the same source", () => {
    const c = cfg([res("r1")]);
    const a = addFieldToResult(c, "r1", "hang");
    expect((a.blocks[0] as ResultBlock).fields).toEqual([{ key: "ten" }, { key: "hang" }]);
    expect(addFieldToResult(a, "r1", "hang")).toEqual(a);
  });
  it("appends after the chosen block, or at the end", () => {
    const c = cfg([q("a"), q("b")]);
    expect(appendResult(c, "s1", ["ten"], "a").cfg.blocks.map((b) => b.id)[1]).toMatch(/^r/);
    expect(appendResult(c, "s1", ["ten"]).cfg.blocks.at(-1)!.type).toBe("result");
  });
});

describe("what a field may be used for", () => {
  it("offers choices only to a single choice question and autofill by the kind of the answer", () => {
    const sel = q("a", { input: "single_select" }) as unknown as Question;
    expect(choiceFits(sel, "text")).toBe(true);
    expect(choiceFits(sel, "multi_select")).toBe(false);
    expect(choiceFits(q("t") as unknown as Question, "text")).toBe(false);
    expect(autofillFits(q("t") as unknown as Question, "currency")).toBe(true);
    expect(autofillFits(q("n", { input: "number" }) as unknown as Question, "text")).toBe(false);
    expect(autofillFits(q("n", { input: "number" }) as unknown as Question, "currency")).toBe(true);
    expect(autofillFits(q("d", { input: "date" }) as unknown as Question, "datetime")).toBe(true);
    expect(autofillFits(sel, "text")).toBe(false);
  });
  it("sets and clears a choice list and an autofill; autofill makes the results of its source choosable", () => {
    let c = cfg([q("a", { input: "single_select", options: [{ id: "o1", label: "x" }], column_id: "col" }), q("b"), res("r1")]);
    c = setChoiceFrom(c, "a", "s1", "hang");
    const a = c.blocks[0] as unknown as Question;
    expect(a.options_from).toEqual({ source_id: "s1", key: "hang" });
    expect(a.options).toBeUndefined();
    expect(a.column_id).toBeUndefined();
    c = setAutofill(c, "b", "s1", "ten", true);
    expect((c.blocks[1] as unknown as Question).autofill).toEqual({ source_id: "s1", key: "ten", locked: true });
    expect(canPick(c, "s1")).toBe(true);
    expect(canPick(c, "other")).toBe(false);
    expect(canPick(clearAutofill(c, "b"), "s1")).toBe(false);
    expect((clearAutofill(c, "b").blocks[1] as unknown as Question).autofill).toBeUndefined();
  });
});

describe("removing a source and a field", () => {
  const c = cfg([q("a", { input: "single_select", options_from: { source_id: "s1", key: "hang" } }), q("b", { autofill: { source_id: "s1", key: "ten" } }), res("r1"), res("r2"), q("c")]);
  it("counts what hangs on it", () => { expect(usage(c, "s1")).toEqual({ blocks: 2, questions: 2 }); expect(usage(c, "none")).toEqual({ blocks: 0, questions: 0 }); });
  it("drops the blocks, gives the choice question its own choices back, stops the autofill", () => {
    const out = removeSource(c, "s1");
    expect(out.sources).toBeUndefined();
    expect(out.blocks.map((b) => b.id)).toEqual(["a", "b", "c"]);
    const a = out.blocks[0] as unknown as Question;
    expect(a.options_from).toBeUndefined();
    expect(a.options?.length).toBe(2);
    expect((out.blocks[1] as unknown as Question).autofill).toBeUndefined();
  });
  it("a field that is gone from the source is gone from what points at it", () => {
    const cut = { ...c, sources: [{ ...src(), fields: src().fields.filter((f) => f.key === "ten") }] };
    const out = pruneFieldRefs({ ...cut, blocks: [...cut.blocks, res("r3", { fields: [{ key: "ten" }, { key: "hang" }], title_key: "hang", variants: { key: "hang", items: [] }, detail_keys: ["ten", "hang"] })] }, "s1");
    const r3 = out.blocks.at(-1) as ResultBlock;
    expect(r3.fields).toEqual([{ key: "ten" }]);
    expect(r3.title_key).toBeUndefined();
    expect(r3.variants).toBeUndefined();
    expect(r3.detail_keys).toEqual(["ten"]);
    expect((out.blocks[0] as unknown as Question).options_from).toBeUndefined();
    expect((out.blocks[1] as unknown as Question).autofill).toEqual({ source_id: "s1", key: "ten" });
  });
  it("keys of fields are plain, unique words", () => {
    expect(newFieldKey({ fields: [] }, "Tên công ty")).toBe("ten_cong_ty");
    expect(newFieldKey({ fields: [{ key: "ten" }] }, "Tên")).toBe("ten_2");
    expect(newFieldKey({ fields: [] }, "???")).toBe("truong");
  });
});

describe("choosing a result fills the questions", () => {
  const form = cfg([q("a", { autofill: { source_id: "s1", key: "ten", locked: false } }), q("n", { input: "number", autofill: { source_id: "s1", key: "dt", locked: true } }), q("z", { autofill: { source_id: "s2", key: "ten" } })]);
  const one = { id: "1", values: { ten: "Lana", dt: "1200000" } };
  const two = { id: "2", values: { ten: "Mira", dt: 50 } };
  it("fills, by the kind of the answer", () => {
    const out = applyPick(form, "s1", one, {}, new Set());
    expect(out).toEqual({ a: "Lana", n: 1200000 });
  });
  it("a second result changes what was filled, but not what the person typed (a locked one always follows)", () => {
    const first = applyPick(form, "s1", one, {}, new Set());
    const typed = { ...first, a: "Lana (đã sửa)" };
    expect(applyPick(form, "s1", two, typed, new Set(["a"]))).toEqual({ a: "Lana (đã sửa)", n: 50 });
    expect(applyPick(form, "s1", two, first, new Set())).toEqual({ a: "Mira", n: 50 });
  });
  it("letting go clears what was filled and not typed; another source is not touched", () => {
    const first = { ...applyPick(form, "s1", one, {}, new Set()), z: "keep" };
    expect(applyPick(form, "s1", null, first, new Set())).toEqual({ z: "keep" });
    expect(applyPick(form, "s1", null, { ...first, a: "tay" }, new Set(["a"]))).toEqual({ a: "tay", z: "keep" });
  });
});

describe("a lookup never lets an old answer cover a new one", () => {
  const ok = (names: string[], next: string | null = null): LookupResult => ({ status: "ok", items: names.map((n) => ({ id: n, values: { ten: n } })), fields: [{ key: "ten", label: "Tên", type: "text" }], total: names.length, next_cursor: next, missing: [], message: null });
  it("an answer of an older request is dropped", () => {
    let s = lookupReducer(IDLE, { type: "start", seq: 1, sig: "a", append: false });
    s = lookupReducer(s, { type: "start", seq: 2, sig: "b", append: false });
    s = lookupReducer(s, { type: "result", seq: 2, result: ok(["new"]), append: false });
    const late = lookupReducer(s, { type: "result", seq: 1, result: ok(["old"]), append: false });
    expect(late.items.map((i) => i.id)).toEqual(["new"]);
    expect(lookupReducer(s, { type: "fail", seq: 1, message: "x", limited: false })).toBe(s);
  });
  it("loading, results, more results, error, the limit", () => {
    let s = lookupReducer(IDLE, { type: "start", seq: 1, sig: "a", append: false });
    expect(s.status).toBe("loading");
    s = lookupReducer(s, { type: "result", seq: 1, result: ok(["a", "b"], "2"), append: false });
    expect(s.status).toBe("ok");
    expect(s.next).toBe("2");
    s = lookupReducer(s, { type: "start", seq: 2, sig: "a", append: true });
    expect(s.status).toBe("ok");
    expect(s.more).toBe(true);
    s = lookupReducer(s, { type: "result", seq: 2, result: ok(["b", "c"]), append: true });
    expect(s.items.map((i) => i.id)).toEqual(["a", "b", "c"]);
    s = lookupReducer(s, { type: "start", seq: 3, sig: "x", append: false });
    expect(lookupReducer(s, { type: "fail", seq: 3, message: "nhiều quá", limited: true }).status).toBe("limited");
    expect(lookupReducer(s, { type: "result", seq: 3, result: { ...ok([]), status: "error", message: "lỗi" }, append: false })).toMatchObject({ status: "error", message: "lỗi", items: [] });
    expect(lookupReducer(s, { type: "result", seq: 3, result: { ...ok([]), status: "incomplete" }, append: false }).status).toBe("idle");
  });
  it("the same parameters give the same signature; a required parameter that is empty blocks", () => {
    const s = src();
    const vis = new Set(["nganh"]);
    expect(paramSignature(s, { nganh: "a", other: 1 }, vis)).toBe(paramSignature(s, { nganh: "a", other: 2 }, vis));
    expect(paramSignature(s, { nganh: "a" }, vis)).not.toBe(paramSignature(s, { nganh: "b" }, vis));
    expect(missingRequired(s, {}, vis)).toBe(true);
    expect(missingRequired(s, { nganh: "a" }, vis)).toBe(false);
    expect(missingRequired(s, { nganh: "a" }, new Set())).toBe(true);
  });
  it("the choice goes when the whole list no longer holds it", () => {
    const s = lookupReducer(lookupReducer(IDLE, { type: "start", seq: 1, sig: "a", append: false }), { type: "result", seq: 1, result: ok(["a"]), append: false });
    expect(pickGone(s, "a")).toBe(false);
    expect(pickGone(s, "zzz")).toBe(true);
    expect(pickGone({ ...s, next: "5" }, "zzz")).toBe(false);
    expect(pickGone(IDLE, "a")).toBe(false);
  });
});

describe("a form that only looks things up", () => {
  it("has a block of results and no question that is saved", () => {
    expect(lookupOnly(cfg([q("a", { param_only: true }), res("r")]))).toBe(true);
    expect(lookupOnly(cfg([q("a"), res("r")]))).toBe(false);
    expect(lookupOnly(cfg([q("a", { param_only: true })]))).toBe(false);
  });
});
