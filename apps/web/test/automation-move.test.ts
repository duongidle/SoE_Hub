import type { Flow } from "@soe/shared";
import { describe, expect, it } from "vitest";
import type { Catalog } from "@/pages/automation/api";
import { insertFromPalette, kidsOf, moveNode, validSlots } from "@/pages/automation/model";

const def = (type: string, group: string, handles: unknown[] = []) => ({ type, group, label: type, description: "", handles, on_error: true, retryable: false, config_schema: null, output_fields: [] });
const catalog = { groups: [], limits: { max_nodes: 50 }, operations: [], nodes: [def("trigger.deal.status_changed", "trigger"), def("logic.condition", "logic", ["true", "false"]), def("logic.loop", "logic", ["body", "done"]), def("notify.send", "notify")] } as unknown as Catalog;
const n = (id: string, type = "notify.send", config: Record<string, unknown> = {}) => ({ id, type, label: "", config }) as Flow["nodes"][number];
const e = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });
const F = (nodes: Flow["nodes"], edges: Flow["edges"]) => ({ nodes, edges }) as unknown as Flow;
const next = (f: Flow, p: string, slot = "") => kidsOf(f).get(p)?.get(slot) ?? null;
const ok = (r: ReturnType<typeof moveNode>): Flow => {
  if (!r.ok) throw new Error(r.reason);
  return r.flow;
};

// t1 -> a -> b -> c
const chain = F([n("t1", "trigger.deal.status_changed"), n("a"), n("b"), n("c")], [e("t1", "a"), e("a", "b"), e("b", "c")]);
// t1 -> k (condition) true: x -> y, false: z ; k -> after is not allowed so a step "w" follows t1 above k
const branchy = F([n("t1", "trigger.deal.status_changed"), n("k", "logic.condition"), n("x"), n("y"), n("z"), n("e")], [e("t1", "k"), e("k", "x", "true"), e("x", "y"), e("k", "z", "false")]);

describe("moveNode: a plain step", () => {
  it("moves one step down the chain; the step under it takes its place", () => {
    const f = ok(moveNode(chain, catalog, "a", { parent: "c", slot: "" }));
    expect([next(f, "t1"), next(f, "b"), next(f, "c")]).toEqual(["b", "c", "a"]);
    expect(next(f, "a")).toBeNull();
    expect(f.nodes).toHaveLength(4);
  });
  it("moves a step up; what hung there goes under the moved step", () => {
    const f = ok(moveNode(chain, catalog, "c", { parent: "t1", slot: "" }));
    expect([next(f, "t1"), next(f, "c"), next(f, "a"), next(f, "b")]).toEqual(["c", "a", "b", null]);
  });
  it("moves a step into a branch of a condition; what hung there goes under it", () => {
    const f = F([n("t1", "trigger.deal.status_changed"), n("a"), n("k", "logic.condition"), n("x"), n("z")], [e("t1", "a"), e("a", "k"), e("k", "x", "true"), e("k", "z", "false")]);
    const g = ok(moveNode(f, catalog, "a", { parent: "k", slot: "true" }));
    expect([next(g, "t1"), next(g, "k", "true"), next(g, "a"), next(g, "k", "false")]).toEqual(["k", "a", "x", "z"]);
  });
  it("moves a step out of a branch", () => {
    const g = ok(moveNode(branchy, catalog, "y", { parent: "z", slot: "" }));
    expect(next(g, "z")).toBe("y");
    expect(next(g, "x")).toBeNull();
  });
  it("refuses the place the step already is", () => {
    expect(moveNode(chain, catalog, "b", { parent: "a", slot: "" }).ok).toBe(false);
    expect(moveNode(chain, catalog, "b", { parent: "b", slot: "" }).ok).toBe(false);
  });
  it("never moves the trigger", () => expect(moveNode(chain, catalog, "t1", { parent: "c", slot: "" }).ok).toBe(false));
});

describe("moveNode: a step with branches goes with everything under it", () => {
  // t1 -> l (loop): body -> k (condition: true -> x -> y, false -> z), done empty
  const loop = F([n("t1", "trigger.deal.status_changed"), n("l", "logic.loop"), n("k", "logic.condition"), n("x"), n("y"), n("z")], [e("t1", "l"), e("l", "k", "body"), e("k", "x", "true"), e("x", "y"), e("k", "z", "false")]);
  it("moves the condition with both branches to the other branch of the loop", () => {
    const g = ok(moveNode(loop, catalog, "k", { parent: "l", slot: "done" }));
    expect(next(g, "l", "done")).toBe("k");
    expect(next(g, "l", "body")).toBeNull();
    expect([next(g, "k", "true"), next(g, "x"), next(g, "k", "false")]).toEqual(["x", "y", "z"]);
    expect(g.nodes).toHaveLength(6);
  });
  it("refuses a slot inside its own branches", () => {
    const r = moveNode(loop, catalog, "k", { parent: "x", slot: "" });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toMatch(/chính bước này/);
    expect(moveNode(loop, catalog, "l", { parent: "z", slot: "" }).ok).toBe(false);
  });
  it("hangs what was on the target slot under the last free branch of the moved step", () => {
    // move the loop (body empty) onto the slot t1 -> a: a goes under the loop's last free branch (done)
    const f = F([n("t1", "trigger.deal.status_changed"), n("a"), n("l", "logic.loop"), n("m")], [e("t1", "a"), e("a", "m"), e("m", "l")]);
    const g = ok(moveNode(f, catalog, "l", { parent: "t1", slot: "" }));
    expect([next(g, "t1"), next(g, "l", "done"), next(g, "l", "body")]).toEqual(["l", "a", null]);
    expect(next(g, "m")).toBeNull();
  });
  it("says no when the moved step has no free branch for what was there", () => {
    // the condition k has both branches full; dropping it on t1 -> l would leave l nowhere to go
    const r = moveNode(loop, catalog, "k", { parent: "t1", slot: "" });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toMatch(/đủ nhánh/);
  });
});

describe("moveNode: variables", () => {
  const uses = F([n("t1", "trigger.deal.status_changed"), n("a"), n("b", "notify.send", { title: "Deal {a.row_title}" }), n("c")], [e("t1", "a"), e("a", "b"), e("b", "c")]);
  it("refuses to put a step above the one whose data it uses, and says which", () => {
    const r = moveNode(uses, catalog, "b", { parent: "t1", slot: "" }, (id) => ({ a: "Bước A", b: "Bước B" })[id] ?? id);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toBe('"Bước B" dùng dữ liệu của "Bước A", nên bước đó phải đứng trước.');
  });
  it("refuses to push a step below one that uses its data", () => {
    expect(moveNode(uses, catalog, "a", { parent: "c", slot: "" }).ok).toBe(false);
  });
  it("sees a formula reference too", () => {
    const f = F([n("t1", "trigger.deal.status_changed"), n("a"), n("b", "logic.condition", { condition: { mode: "formula", formula: "=[a.count] > 1" } })], [e("t1", "a"), e("a", "b")]);
    expect(moveNode(f, catalog, "b", { parent: "t1", slot: "" }).ok).toBe(false);
  });
  it("lets a move that keeps every reference above its user", () => {
    expect(moveNode(uses, catalog, "c", { parent: "t1", slot: "" }).ok).toBe(true);
    expect(moveNode(uses, catalog, "b", { parent: "c", slot: "" }).ok).toBe(true);
  });
  it("lights only the slots that are allowed", () => {
    const s = validSlots(uses, catalog, "b");
    const by = Object.fromEntries(s.map((x) => [x.id, x.ok]));
    expect(by["t1:"]).toBe(false);
    expect(by["c:"]).toBe(true);
    expect(by["a:"]).toBe(false); // where it is
    expect(s.find((x) => x.id === "t1:")?.reason).toMatch(/dùng dữ liệu/);
  });
});

describe("undo and the tray", () => {
  it("the flow before a move is not touched (undo is putting it back)", () => {
    const before = JSON.stringify(chain);
    ok(moveNode(chain, catalog, "a", { parent: "c", slot: "" }));
    expect(JSON.stringify(chain)).toBe(before);
  });
  it("inserts a new step from the tray like the plus button", () => {
    const r = insertFromPalette(chain, catalog, "notify.send", { parent: "a", slot: "" });
    expect(next(r.flow, "a")).toBe(r.id);
    expect(next(r.flow, r.id)).toBe("b");
    expect(r.flow.nodes).toHaveLength(5);
  });
});
