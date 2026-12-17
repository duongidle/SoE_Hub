import { describe, expect, it } from "vitest";
import { checkFlow } from "../src/modules/automation/publish-check";
import { viIssue } from "../src/modules/automation/node-catalog";

const env = { operation: () => undefined };
const TABLE = "11111111-1111-4111-8111-111111111111";
const flow = (trigger: Record<string, unknown>, extra: { nodes?: unknown[]; edges?: unknown[] } = {}) => ({
  nodes: [{ id: "t1", type: "trigger.date_offset", label: "", config: trigger }, ...(extra.nodes ?? [])],
  edges: extra.edges ?? [],
});

describe("13K-L: the date trigger's condition is optional", () => {
  const base = { table_id: TABLE, column: "c_1", direction: "before", amount: 3, unit: "day" };
  it("a trigger with no condition has no issue about a condition", () => {
    const issues = checkFlow(flow(base), env as never, "personal");
    expect(issues.filter((i) => i.path.startsWith("condition"))).toEqual([]);
  });
  it("neither does one whose condition is left empty by the page", () => {
    const issues = checkFlow(flow({ ...base, condition: { mode: "rules", match: "all", rules: [] } }), env as never, "personal");
    expect(issues.filter((i) => i.path.startsWith("condition"))).toEqual([]);
  });
});

describe("13K-L: the words of an edge problem", () => {
  it("never print a branch code", () => {
    const f = { nodes: [{ id: "t1", type: "trigger.manual", label: "", config: {} }, { id: "l1", type: "logic.loop", label: "", config: {} }, { id: "n1", type: "notify.send", label: "", config: {} }], edges: [{ source: "t1", target: "l1", handle: null }, { source: "l1", target: "n1", handle: null }] };
    const msgs = checkFlow(f, env as never, "personal").filter((i) => i.code === "edge_handle").map((i) => i.message);
    expect(msgs).toEqual(["Đường nối ra khỏi bước này chưa thuộc nhánh nào."]);
  });
  it("a zod problem carries a reason and a short noun phrase", () => {
    expect(viIssue({ code: "invalid_type", message: "Invalid input: expected string, received undefined" })).toBe("Chưa điền");
    expect(viIssue({ code: "invalid_type", message: "Invalid input: expected number, received string" })).toBe("Sai kiểu giá trị");
  });
});
