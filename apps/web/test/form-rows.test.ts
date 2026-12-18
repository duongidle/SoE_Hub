import { describe, expect, it } from "vitest";
import { pickerNames } from "../src/pages/form/names";
import { type Block, type FormConfig, cloneBlock, flat, insertAt, joinAboveTarget, leaveRowTarget, normalizeRows, placeBlock, removeBlock, rowColumns, rowTemplate, setRatio, shiftColumnTarget, visibleIds } from "../src/pages/form/model";

const q = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input: "text", label: id, ...extra }) as unknown as Block;
const row = (id: string, cols: Block[][], extra: Record<string, unknown> = {}) => ({ id, type: "row", columns: cols.map((blocks, i) => ({ id: `${id}c${i + 1}`, blocks })), ...extra }) as unknown as Block;
const cfg = (blocks: Block[]): FormConfig => ({ title: "t", description: "", appearance: {}, blocks });
/** The shape of a tree as text: a row is r(col | col), a group g[...]. */
const shape = (blocks: Block[]): string =>
  blocks.map((b) => (b.type === "row" ? `r(${rowColumns(b).map((c) => shape(c.blocks)).join("|")})` : b.type === "group" ? `g[${shape((b as unknown as { blocks: Block[] }).blocks)}]` : b.id)).join(",");
const move = (c: FormConfig, id: string, kind: "before" | "after" | "left" | "right" | "into", to: string) => placeBlock(c, id, { kind, id: to });

describe("rows: normalizing", () => {
  it("drops empty columns, turns a row of one column into plain blocks, keeps the ratio only on two columns", () => {
    expect(shape(normalizeRows([q("a"), row("r", [[q("b")], []])]))).toBe("a,b");
    expect(shape(normalizeRows([row("r", [[], []])]))).toBe("");
    expect(shape(normalizeRows([row("r", [[q("b"), q("c")], [q("d")], []])]))).toBe("r(b,c|d)");
    const three = normalizeRows([row("r", [[q("b")], [q("c")], [q("d")]], { ratio: "1-2" })])[0]!;
    expect(three).not.toHaveProperty("ratio");
    expect(normalizeRows([row("r", [[q("b")], [q("c")]], { ratio: "1-2" })])[0]).toHaveProperty("ratio", "1-2");
    expect(shape(normalizeRows([{ id: "g", type: "group", blocks: [row("r", [[q("b")]]), q("c")] } as unknown as Block]))).toBe("g[b,c]");
  });

  it("removing the last block of a column removes the column, and a row left with one column folds away", () => {
    const c = cfg([row("r", [[q("a")], [q("b"), q("c")]])]);
    expect(shape(removeBlock(c, "a").blocks)).toBe("b,c");
    expect(shape(removeBlock(c, "b").blocks)).toBe("r(a|c)");
    expect(shape(removeBlock(cfg([row("r", [[q("a")], [q("b")], [q("c")]])]), "b").blocks)).toBe("r(a|c)");
  });
});

describe("rows: reading order, conditions", () => {
  it("flat reads the left column top to bottom, then the next, and tells the parent, the group and the column", () => {
    const c = cfg([q("a"), row("r", [[q("b"), q("c")], [q("d")]]), { id: "g", type: "group", blocks: [row("s", [[q("e")], [q("f")]])] } as unknown as Block]);
    const f = flat(c.blocks);
    expect(f.map((x) => x.block.id)).toEqual(["a", "r", "b", "c", "d", "g", "s", "e", "f"]);
    expect(f.find((x) => x.block.id === "d")).toMatchObject({ parent: { id: "r" }, group: null, col: 1, index: 0 });
    expect(f.find((x) => x.block.id === "f")).toMatchObject({ parent: { id: "s" }, group: { id: "g" }, col: 1 });
  });

  it("a question in a column shows by its own condition; a block of a hidden group stays hidden", () => {
    const opt = [{ id: "o1", label: "Có" }, { id: "o2", label: "Không" }];
    const c = cfg([q("k", { input: "single_select", options: opt }), row("r", [[q("a", { show_if: { field: "k", op: "eq", value: "o1" } })], [q("b")]])]);
    expect([...visibleIds(c, { k: "o2" })].sort()).toEqual(["b", "k", "r"]);
    expect(visibleIds(c, { k: "o1" }).has("a")).toBe(true);
  });
});

describe("rows: names", () => {
  it("names the questions of the columns for the Logic pickers, a question without a title gets the one name", () => {
    const c = cfg([row("r", [[q("a", { label: "Tên" }), q("b", { label: "" })], [q("c", { label: "Tên" })]])]);
    const n = pickerNames(c);
    expect(n.get("b")).toBe("(chưa có tiêu đề)");
    expect(n.get("a")).toBe("Tên · Văn bản ngắn");
    expect(n.has("r")).toBe(false);
  });
});

describe("rows: dropping a block", () => {
  const plain = () => cfg([q("a"), q("b"), q("c"), q("d")]);

  it("on the edge of another block makes a row of two; beside a row of two it makes three; a row of three takes no more", () => {
    const one = move(plain(), "c", "right", "a")!;
    expect(shape(one.blocks)).toBe("r(a|c),b,d");
    expect(shape(move(plain(), "c", "left", "a")!.blocks)).toBe("r(c|a),b,d");
    const two = move(one, "d", "right", "c")!;
    expect(shape(two.blocks)).toBe("r(a|c|d),b");
    expect(shape(move(one, "d", "left", "a")!.blocks)).toBe("r(d|a|c),b");
    expect(move(two, "b", "right", "a")).toBeNull();
  });

  it("into a column between its blocks, out of a row, between two columns of a row of two", () => {
    const c = cfg([row("r", [[q("a"), q("b")], [q("c")]]), q("d")]);
    expect(shape(move(c, "d", "after", "a")!.blocks)).toBe("r(a,d,b|c)");
    expect(shape(move(c, "d", "before", "c")!.blocks)).toBe("r(a,b|d,c)");
    expect(shape(move(c, "b", "after", "r")!.blocks)).toBe("r(a|c),b,d");
    expect(shape(move(c, "a", "before", "r")!.blocks)).toBe("a,r(b|c),d");
    // the last block of a column leaves: the column and the row go
    expect(shape(move(c, "c", "after", "d")!.blocks)).toBe("r(a,b),d,c".replace("r(a,b)", "a,b"));
    // between the columns of a row of two: a third column next to the left one
    expect(shape(move(c, "d", "right", "b")!.blocks)).toBe("r(a,b|d|c)");
  });

  it("moves inside the same row: a lone block to the other side keeps a row of two", () => {
    const c = cfg([row("r", [[q("a")], [q("b")]])]);
    expect(shape(move(c, "a", "right", "b")!.blocks)).toBe("r(b|a)");
    expect(move(c, "a", "left", "b")).toBeNull(); // same place
    const three = cfg([row("r", [[q("a")], [q("b")], [q("c")]])]);
    expect(shape(move(three, "a", "right", "c")!.blocks)).toBe("r(b|c|a)");
  });

  it("refuses what cannot be: a group in a column or beside a block, a row in a row, a page break in a column, a block into itself", () => {
    const c = cfg([{ id: "g", type: "group", blocks: [q("x")] } as unknown as Block, { id: "p", type: "page_break" } as Block, row("r", [[q("a")], [q("b")]]), q("d")]);
    expect(move(c, "g", "after", "a")).toBeNull();
    expect(move(c, "g", "right", "d")).toBeNull();
    expect(move(c, "p", "after", "a")).toBeNull();
    expect(move(c, "p", "right", "d")).toBeNull();
    expect(shape(move(c, "r", "after", "x")!.blocks)).toBe("g[x,r(a|b)],p,d"); // a row may go into a group
    expect(move(c, "r", "after", "a")).toBeNull();
    expect(move(c, "r", "right", "d")).toBeNull();
    expect(move(c, "g", "after", "x")).toBeNull();
    expect(move(c, "a", "after", "a")).toBeNull();
    expect(move(c, "r", "after", "b")).toBeNull();
    expect(move(c, "d", "before", "g")?.blocks[0]!.id).toBe("d");
  });

  it("into a group goes at its end; a group takes rows and a block of a row can join a group", () => {
    const c = cfg([{ id: "g", type: "group", blocks: [] } as unknown as Block, row("r", [[q("a")], [q("b")]])]);
    expect(shape(move(c, "a", "into", "g")!.blocks)).toBe("g[a],b");
    expect(move(c, "g", "into", "g")).toBeNull();
    const withRow = cfg([{ id: "g", type: "group", blocks: [q("x")] } as unknown as Block, q("y"), q("z")]);
    expect(shape(move(withRow, "z", "right", "x")!.blocks)).toBe("g[r(x|z)],y");
  });

  it("a drop that changes nothing is not a move", () => {
    expect(move(plain(), "b", "before", "c")).toBeNull();
    expect(move(plain(), "b", "after", "a")).toBeNull();
  });
});

describe("rows: menu moves", () => {
  it("joins the block above, or the row above while it has fewer than three columns", () => {
    const c = cfg([q("a"), q("b"), row("r", [[q("c")], [q("d")]]), q("e")]);
    expect(joinAboveTarget(c, "a")).toBeNull();
    expect(shape(placeBlock(c, "b", joinAboveTarget(c, "b")!)!.blocks)).toBe("r(a|b),r(c|d),e");
    expect(shape(placeBlock(c, "e", joinAboveTarget(c, "e")!)!.blocks)).toBe("a,b,r(c|d|e)");
    expect(joinAboveTarget(c, "c")).toBeNull(); // a block of a column cannot
    const full = cfg([row("r", [[q("c")], [q("d")], [q("x")]]), q("e")]);
    expect(joinAboveTarget(full, "e")).toBeNull();
  });

  it("leaves the row after it, and shifts to the next column at the same height or at its end", () => {
    const c = cfg([row("r", [[q("a"), q("b")], [q("c")]])]);
    expect(shape(placeBlock(c, "b", leaveRowTarget(c, "b")!)!.blocks)).toBe("r(a|c),b");
    expect(leaveRowTarget(c, "x")).toBeNull();
    expect(shape(placeBlock(c, "a", shiftColumnTarget(c, "a", 1)!)!.blocks)).toBe("r(b|a,c)");
    expect(shape(placeBlock(c, "b", shiftColumnTarget(c, "b", 1)!)!.blocks)).toBe("r(a|c,b)");
    expect(shiftColumnTarget(c, "a", -1)).toBeNull();
    expect(shiftColumnTarget(c, "c", 1)).toBeNull();
    expect(shape(placeBlock(c, "c", shiftColumnTarget(c, "c", -1)!)!.blocks)).toBe("c,a,b");
  });
});

describe("rows: ratio, insert, copy", () => {
  it("sets the ratio and drops the key for equal columns; the grid follows", () => {
    const c = cfg([row("r", [[q("a")], [q("b")]])]);
    const one = setRatio(c, "r", "2-1");
    expect(one.blocks[0]).toHaveProperty("ratio", "2-1");
    expect(setRatio(one, "r", "1-1").blocks[0]).not.toHaveProperty("ratio");
    expect(rowTemplate(2, "1-2")).toBe("minmax(0,1fr) minmax(0,2fr)");
    expect(rowTemplate(3, "1-2")).toBe("repeat(3,minmax(0,1fr))");
  });

  it("inserts at an index of a column by the column id", () => {
    const c = cfg([row("r", [[q("a")], [q("b")]])]);
    expect(shape(insertAt(c, q("n"), "rc2", 0).blocks)).toBe("r(a|n,b)");
    expect(shape(insertAt(c, q("n"), "rc1", 5).blocks)).toBe("r(a,n|b)");
  });

  it("a copy of a row has new ids for the row, its columns and its blocks", () => {
    const r = row("r", [[q("a")], [q("b")]]);
    const copy = cloneBlock(r);
    const ids = flat([r, copy]).map((f) => f.block.id).concat(rowColumns(r).concat(rowColumns(copy)).map((c) => c.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(shape([copy])).toBe("r(" + rowColumns(copy).map((c) => c.blocks[0]!.id).join("|") + ")");
  });
});
