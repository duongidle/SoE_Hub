import type { Flow } from "@soe/shared";
import { describe, expect, it } from "vitest";
import type { Catalog } from "@/pages/automation/api";
import { END_H, FRAME_PAD, FRAME_TOP, layoutFlow, loopFrames, NODE_W } from "@/pages/automation/model";

const def = (type: string, group: string, handles: unknown[] = []) => ({ type, group, label: type, description: "", handles, on_error: true, retryable: false, config_schema: null, output_fields: [] });
const catalog = { groups: [], limits: { max_nodes: 50 }, operations: [], nodes: [def("trigger.manual", "trigger"), def("logic.loop", "logic", ["body", "done"]), def("logic.condition", "logic", ["true", "false"]), def("notify.send", "notify")] } as unknown as Catalog;
const n = (id: string, type = "notify.send") => ({ id, type, label: "", config: {} }) as Flow["nodes"][number];
const e = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });
const frames = (flow: Flow, folded: ReadonlySet<string> = new Set()) => loopFrames(flow, layoutFlow(flow, catalog, folded).placed);

describe("loopFrames", () => {
  it("has no frame when there is no loop", () => {
    const flow = { nodes: [n("t", "trigger.manual"), n("a")], edges: [e("t", "a")] } as unknown as Flow;
    expect(frames(flow)).toEqual([]);
  });
  it("wraps the steps of the body and not the step after the loop", () => {
    // t -> L (body: a -> b, done: z)
    const flow = { nodes: [n("t", "trigger.manual"), n("L", "logic.loop"), n("a"), n("b"), n("z")], edges: [e("t", "L"), e("L", "a", "body"), e("a", "b"), e("L", "z", "done")] } as unknown as Flow;
    const { placed } = layoutFlow(flow, catalog);
    const [f] = frames(flow);
    const at = (id: string) => placed.find((p) => p.id === id)!;
    expect(f!.loop).toBe("L");
    expect(f!.x).toBe(at("a").x - FRAME_PAD);
    expect(f!.y).toBe(at("a").y - FRAME_TOP);
    expect(f!.w).toBe(NODE_W + 2 * FRAME_PAD);
    // down to the end marker under b
    const end = placed.find((p) => p.kind === "end" && p.parent === "b")!;
    expect(f!.y + f!.h).toBe(end.y + END_H + FRAME_PAD);
    expect(at("z").x).toBeGreaterThanOrEqual(f!.x + f!.w);
  });
  it("frames an empty body around its end marker", () => {
    const flow = { nodes: [n("t", "trigger.manual"), n("L", "logic.loop")], edges: [e("t", "L")] } as unknown as Flow;
    const { placed } = layoutFlow(flow, catalog);
    const end = placed.find((p) => p.id === "end:L:body")!;
    const [f] = frames(flow);
    expect(f!.x).toBe(end.x - FRAME_PAD);
    expect(f!.h).toBe(END_H + FRAME_TOP + FRAME_PAD);
  });
  it("nests: the frame of the outer loop holds the frame of the inner one", () => {
    // t -> A (body: B (body: x)) ; B is a loop inside the body of A
    const flow = { nodes: [n("t", "trigger.manual"), n("A", "logic.loop"), n("B", "logic.loop"), n("x")], edges: [e("t", "A"), e("A", "B", "body"), e("B", "x", "body")] } as unknown as Flow;
    const fs = frames(flow);
    const outer = fs.find((f) => f.loop === "A")!;
    const inner = fs.find((f) => f.loop === "B")!;
    expect(outer.x).toBeLessThan(inner.x);
    expect(outer.y + outer.h).toBeGreaterThan(inner.y + inner.h);
    expect(outer.x + outer.w).toBeGreaterThan(inner.x + inner.w);
  });
  it("draws no frame for a folded loop, and a frame around a fold pill inside a body", () => {
    const flow = { nodes: [n("t", "trigger.manual"), n("L", "logic.loop"), n("k", "logic.condition"), n("x"), n("y")], edges: [e("t", "L"), e("L", "k", "body"), e("k", "x", "true"), e("k", "y", "false")] } as unknown as Flow;
    expect(frames(flow, new Set(["L"]))).toEqual([]);
    const f = frames(flow, new Set(["k"]));
    expect(f).toHaveLength(1);
    const { placed } = layoutFlow(flow, catalog, new Set(["k"]));
    const pill = placed.find((p) => p.kind === "fold")!;
    expect(f[0]!.y + f[0]!.h).toBe(pill.y + END_H + FRAME_PAD);
  });
});
