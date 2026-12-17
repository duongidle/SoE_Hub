import type { Flow } from "@soe/shared";
import { describe, expect, it } from "vitest";
import type { Catalog } from "@/pages/automation/api";
import { boxOf, cardHeight, END_H, foldScope, FRAME_PAD, FRAME_TOP, layoutFlow, loopFrames, NODE_H, ROW_GAP, TAIL, TAIL_GAP } from "@/pages/automation/model";

const def = (type: string, group: string, handles: unknown[] = []) => ({ type, group, label: type, description: "", handles, on_error: true, retryable: false, config_schema: null, output_fields: [] });
const catalog = { groups: [], limits: { max_nodes: 50 }, operations: [], nodes: [def("trigger.manual", "trigger"), def("logic.loop", "logic", ["body", "done"]), def("logic.condition", "logic", ["true", "false"]), def("notify.send", "notify")] } as unknown as Catalog;
const n = (id: string, type = "notify.send") => ({ id, type, label: "", config: {} }) as Flow["nodes"][number];
const e = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });
const lay = (flow: Flow, folded: ReadonlySet<string> = new Set(), heights?: ReadonlyMap<string, number>) => layoutFlow(flow, catalog, folded, heights);
const frames = (flow: Flow, folded: ReadonlySet<string> = new Set(), heights?: ReadonlyMap<string, number>) => loopFrames(flow, lay(flow, folded, heights).placed);
// t -> L (body: a -> b, done: z)
const simple = { nodes: [n("t", "trigger.manual"), n("L", "logic.loop"), n("a"), n("b"), n("z")], edges: [e("t", "L"), e("L", "a", "body"), e("a", "b"), e("L", "z", "done")] } as unknown as Flow;

describe("cardHeight", () => {
  it('grows with the rows shown (at most three) and the +N line', () => {
    expect(cardHeight(0, false)).toBe(NODE_H);
    expect(cardHeight(1, false)).toBeGreaterThan(cardHeight(0, false));
    expect(cardHeight(3, false)).toBeGreaterThan(cardHeight(2, false));
    expect(cardHeight(9, false)).toBe(cardHeight(3, false));
    expect(cardHeight(3, true)).toBeGreaterThan(cardHeight(3, false));
  });
});

describe("layoutFlow with cards of different heights", () => {
  it("puts the next step under a card at its own height plus the gap", () => {
    const flow = { nodes: [n("t", "trigger.manual"), n("a"), n("b")], edges: [e("t", "a"), e("a", "b")] } as unknown as Flow;
    const h = new Map([["t", cardHeight(1, false)], ["a", cardHeight(3, true)]]);
    const { placed } = lay(flow, new Set(), h);
    const at = (id: string) => placed.find((p) => p.id === id)!;
    expect(at("a").y).toBe(at("t").y + cardHeight(1, false) + ROW_GAP);
    expect(at("b").y).toBe(at("a").y + cardHeight(3, true) + ROW_GAP);
    expect(at("a").h).toBe(cardHeight(3, true));
    expect(at("b").h).toBe(NODE_H);
  });
  it("puts the branches of a condition side by side, each child under the tallest parent bottom", () => {
    const flow = { nodes: [n("t", "trigger.manual"), n("k", "logic.condition"), n("x"), n("y")], edges: [e("t", "k"), e("k", "x", "true"), e("k", "y", "false")] } as unknown as Flow;
    const h = new Map([["k", cardHeight(2, false)]]);
    const { placed } = lay(flow, new Set(), h);
    const k = placed.find((p) => p.id === "k")!;
    expect(placed.find((p) => p.id === "x")!.y).toBe(k.y + cardHeight(2, false) + ROW_GAP);
    expect(placed.find((p) => p.id === "x")!.x).toBeLessThan(placed.find((p) => p.id === "y")!.x);
  });
});

describe("loop layout and frames", () => {
  it("has no frame when there is no loop", () => {
    const flow = { nodes: [n("t", "trigger.manual"), n("a")], edges: [e("t", "a")] } as unknown as Flow;
    expect(frames(flow)).toEqual([]);
  });
  it("stacks the body under the loop card, in one column, and what follows under the frame, on the same axis", () => {
    const { placed } = lay(simple);
    const at = (id: string) => placed.find((p) => p.id === id)!;
    expect(at("a").x).toBe(at("L").x);
    expect(at("b").x).toBe(at("L").x);
    expect(at("z").x).toBe(at("L").x);
    expect(at("a").y).toBe(at("L").y + NODE_H + ROW_GAP);
    const [f] = frames(simple);
    expect(f!.loop).toBe("L");
    // the frame holds the loop card and the body, with room above the card for the tag, and ends under the dot that closes the body
    const tail = placed.find((p) => p.kind === "end" && p.parent === "b")!;
    expect(tail.tail).toBe(true);
    expect(f!.y).toBe(at("L").y - FRAME_TOP);
    expect(f!.y + f!.h).toBe(tail.y);
    expect(tail.y).toBe(at("b").y + NODE_H + TAIL_GAP);
    // the step after the loop starts under the frame, a gap lower
    expect(at("z").y).toBe(f!.y + f!.h + ROW_GAP);
    expect(f!.y + f!.h).toBeLessThan(at("z").y);
    const body = ["a", "b"].map(at);
    for (const p of body) expect(p.y).toBeGreaterThan(f!.y);
  });
  it('closes the end of the flow with a pill after the frame, and the end of a body with a dot', () => {
    const flow = { nodes: [n("t", "trigger.manual"), n("L", "logic.loop")], edges: [e("t", "L")] } as unknown as Flow;
    const { placed } = lay(flow);
    const body = placed.find((p) => p.id === "end:L:body")!;
    const done = placed.find((p) => p.id === "end:L:done")!;
    expect(body.tail).toBe(true);
    expect(boxOf(body)).toEqual({ w: TAIL, h: TAIL });
    expect(done.tail).toBeUndefined();
    expect(boxOf(done).h).toBe(END_H);
    const [f] = frames(flow);
    expect(f!.y + f!.h).toBe(body.y);
    expect(done.y).toBe(f!.y + f!.h + ROW_GAP);
  });
  it("nests: the frame of the outer loop holds the frame of the inner one, indented", () => {
    // t -> A (body: B (body: x, done: y), done: z)
    const flow = { nodes: [n("t", "trigger.manual"), n("A", "logic.loop"), n("B", "logic.loop"), n("x"), n("y"), n("z")], edges: [e("t", "A"), e("A", "B", "body"), e("B", "x", "body"), e("B", "y", "done"), e("A", "z", "done")] } as unknown as Flow;
    const fs = frames(flow);
    const outer = fs.find((f) => f.loop === "A")!;
    const inner = fs.find((f) => f.loop === "B")!;
    expect(outer.x).toBeLessThan(inner.x);
    expect(outer.x + outer.w).toBeGreaterThan(inner.x + inner.w);
    expect(outer.y).toBeLessThan(inner.y);
    expect(outer.y + outer.h).toBeGreaterThan(inner.y + inner.h);
    const { placed } = lay(flow);
    // y (after the inner loop) is inside the outer frame; z (after the outer loop) is below it
    const y = placed.find((p) => p.id === "y")!;
    expect(y.y).toBeGreaterThan(inner.y + inner.h);
    expect(y.y).toBeLessThan(outer.y + outer.h);
    expect(placed.find((p) => p.id === "z")!.y).toBeGreaterThan(outer.y + outer.h);
  });
  it("keeps frames and positions right when the cards have different heights", () => {
    const h = new Map([["L", cardHeight(3, true)], ["a", cardHeight(2, false)], ["b", cardHeight(1, false)], ["z", cardHeight(3, false)]]);
    const { placed } = lay(simple, new Set(), h);
    const at = (id: string) => placed.find((p) => p.id === id)!;
    expect(at("a").y).toBe(at("L").y + cardHeight(3, true) + ROW_GAP);
    expect(at("b").y).toBe(at("a").y + cardHeight(2, false) + ROW_GAP);
    const [f] = loopFrames(simple, placed);
    expect(f!.y + f!.h).toBeGreaterThan(at("b").y + cardHeight(1, false));
    expect(at("z").y).toBe(f!.y + f!.h + ROW_GAP);
  });
  it("a folded loop keeps its frame around the card alone; the steps after it stay", () => {
    const { placed } = lay(simple, new Set(["L"]));
    expect(placed.some((p) => p.id === "a" || p.id === "b")).toBe(false);
    expect(placed.some((p) => p.kind === "fold")).toBe(false);
    const [f] = loopFrames(simple, placed);
    const L = placed.find((p) => p.id === "L")!;
    expect(f!.y + f!.h).toBe(L.y + NODE_H + FRAME_PAD);
    expect(placed.find((p) => p.id === "z")!.y).toBe(f!.y + f!.h + ROW_GAP);
    expect([...foldScope(simple, "L")].sort()).toEqual(["a", "b"]);
  });
  it("a condition inside a body keeps its two columns inside the frame", () => {
    const flow = { nodes: [n("t", "trigger.manual"), n("L", "logic.loop"), n("k", "logic.condition"), n("x"), n("y")], edges: [e("t", "L"), e("L", "k", "body"), e("k", "x", "true"), e("k", "y", "false")] } as unknown as Flow;
    const { placed } = lay(flow);
    const [f] = loopFrames(flow, placed);
    for (const id of ["x", "y"]) {
      const p = placed.find((q) => q.id === id)!;
      expect(p.x).toBeGreaterThanOrEqual(f!.x);
      expect(p.x + boxOf(p).w).toBeLessThanOrEqual(f!.x + f!.w);
    }
    expect(foldScope(flow, "k").has("x")).toBe(true);
  });
});

