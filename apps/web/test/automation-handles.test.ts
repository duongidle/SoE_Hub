import type { Flow } from "@soe/shared";
import { describe, expect, it } from "vitest";
import type { Catalog } from "@/pages/automation/api";
import { allSlots, changeType, insertFromPalette, moveNode, removeNode, slotsOf } from "@/pages/automation/model";

const def = (type: string, group: string, handles: unknown[] = []) => ({ type, group, label: type, description: "", handles, on_error: true, retryable: false, config_schema: null, output_fields: [] });
const catalog = { groups: [], limits: { max_nodes: 50 }, operations: [], nodes: [def("trigger.manual", "trigger"), def("logic.condition", "logic", ["true", "false"]), def("logic.loop", "logic", ["body", "done"]), def("notify.send", "notify")] } as unknown as Catalog;
const TYPES = ["logic.loop", "logic.condition", "notify.send"] as const;

/** Every edge must leave its step by a branch the step has (what the publish check asks), whatever editing produced the flow. */
const badEdges = (f: Flow) => f.edges.filter((e) => { const src = f.nodes.find((n) => n.id === e.source); return !src || !slotsOf(catalog, src.type).includes(e.handle ?? ""); });

describe("editing never leaves an edge on a branch its step does not have (13K-L)", () => {
  it("random inserts, moves, removals and type changes keep every handle valid", () => {
    let seed = 12345;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let round = 0; round < 60; round++) {
      let flow: Flow = { nodes: [{ id: "t1", type: "trigger.manual", label: "", config: {} }], edges: [] } as unknown as Flow;
      for (let step = 0; step < 25; step++) {
        const op = rnd(4);
        const slots = allSlots(flow, catalog);
        const movable = flow.nodes.filter((n) => n.id !== "t1");
        if (op === 0 || movable.length < 2) {
          flow = insertFromPalette(flow, catalog, TYPES[rnd(3)]!, slots[rnd(slots.length)]!).flow;
        } else if (op === 1) {
          const r = moveNode(flow, catalog, movable[rnd(movable.length)]!.id, slots[rnd(slots.length)]!);
          if (r.ok) flow = r.flow;
        } else if (op === 2) {
          flow = removeNode(flow, movable[rnd(movable.length)]!.id, rnd(2) === 0);
        } else {
          flow = changeType(flow, catalog, movable[rnd(movable.length)]!.id, TYPES[rnd(3)]!);
        }
        expect(badEdges(flow)).toEqual([]);
      }
    }
  });
});
