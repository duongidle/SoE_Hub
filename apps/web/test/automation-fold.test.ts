import type { Flow } from "@soe/shared";
import { describe, expect, it } from "vitest";
import type { Catalog } from "@/pages/automation/api";
import { FOLD_SLOT, layoutFlow, NODE_H, ROW_GAP } from "@/pages/automation/model";

const def = (type: string, group: string, handles: unknown[] = []) => ({ type, group, label: type, description: "", handles, on_error: true, retryable: false, config_schema: null, output_fields: [] });
const catalog = { groups: [], limits: { max_nodes: 50 }, operations: [], nodes: [def("trigger.deal.status_changed", "trigger"), def("logic.condition", "logic", ["true", "false"]), def("notify.send", "notify")] } as unknown as Catalog;
const n = (id: string, type = "notify.send") => ({ id, type, label: "", config: {} }) as Flow["nodes"][number];
const e = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });
// t1 -> k (true: x -> y, false: z) -> and k has no step under it
const flow = { nodes: [n("t1", "trigger.deal.status_changed"), n("k", "logic.condition"), n("x"), n("y"), n("z")], edges: [e("t1", "k"), e("k", "x", "true"), e("x", "y"), e("k", "z", "false")] } as unknown as Flow;

describe("layoutFlow with a folded step", () => {
  it("shows every branch when nothing is folded", () => {
    const { placed } = layoutFlow(flow, catalog);
    expect(placed.filter((p) => p.kind === "step").map((p) => p.id)).toEqual(["t1", "k", "x", "y", "z"]);
    expect(placed.some((p) => p.kind === "fold")).toBe(false);
  });
  it("replaces the branches of a folded step by one pill that counts the hidden steps", () => {
    const { placed, links } = layoutFlow(flow, catalog, new Set(["k"]));
    expect(placed.filter((p) => p.kind === "step").map((p) => p.id)).toEqual(["t1", "k"]);
    const pill = placed.find((p) => p.kind === "fold")!;
    expect(pill.count).toBe(3);
    expect(pill.parent).toBe("k");
    const k = placed.find((p) => p.id === "k")!;
    expect(pill.y).toBe(k.y + NODE_H + ROW_GAP);
    expect(links.find((l) => l.target === pill.id)?.slot).toBe(FOLD_SLOT);
    expect(links.filter((l) => l.source === "k")).toHaveLength(1);
  });
  it("does not change the flow and ignores a step that has nothing under it", () => {
    const before = JSON.stringify(flow);
    const { placed } = layoutFlow(flow, catalog, new Set(["x", "gone"]));
    expect(JSON.stringify(flow)).toBe(before);
    expect(placed.some((p) => p.kind === "fold")).toBe(false);
  });
});
