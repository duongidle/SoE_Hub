import { describe, expect, it } from "vitest";
import type { Flow } from "@soe/shared";
import { conditionSegs, plain, type Lookups } from "../src/pages/automation/describe";

const flow = { nodes: [{ id: "t1", type: "trigger.row.created", label: "Có deal mới", config: { table_id: "tb" } }], edges: [] } as unknown as Flow;
const lk = { catalog: { groups: [], nodes: [{ type: "trigger.row.created", output_fields: [{ path: "row", label: "Dòng", type: "json", dynamic: { kind: "table_columns", table_id: null } }] }] }, table: () => "Deals", column: (_t: unknown, k: string) => (k === "c_1" ? "Giá trị" : k), list: () => "", form: () => "", template: () => "", connection: () => "", person: (id: unknown) => (id === "u1" ? "Hà Tăng" : "…") } as unknown as Lookups;
const one = (r: Record<string, unknown>, match = "all") => plain(conditionSegs({ mode: "rules", match, rules: [r] }, flow, lk, true, true));

describe("sentence of one rule (collapsed card)", () => {
  it("number", () => expect(one({ left: "{t1.row.c_1}", op: "gte", right: "500000000" })).toBe("Giá trị từ 500 triệu"));
  it("choice", () => expect(one({ left: "{t1.row.c_1}", op: "eq", right: "Won" })).toBe("Giá trị là Won"));
  it("no value needed", () => {
    expect(one({ left: "{t1.row.c_1}", op: "empty" })).toBe("Giá trị trống");
    expect(one({ left: "{t1.row.c_1}", op: "not_empty", right: "bỏ" })).toBe("Giá trị có giá trị");
  });
  it("date text stays as typed", () => expect(one({ left: "{t1.row.c_1}", op: "lt", right: "2026-12-31" })).toBe("Giá trị dưới 2026-12-31"));
});

describe("a field the sender named (webhook body)", () => {
  const hook = { nodes: [{ id: "t1", type: "trigger.webhook", label: "Có deal mới", config: {} }], edges: [] } as unknown as Flow;
  const lkHook = { catalog: { groups: [], nodes: [{ type: "trigger.webhook", output_fields: [{ path: "body", label: "Dữ liệu gửi tới", type: "json" }] }] }, table: () => "", column: (_t: string, k: string) => k } as unknown as Lookups;
  const sentence = (card: boolean) => plain(conditionSegs({ mode: "rules", match: "all", rules: [{ left: "{t1.body.gia_tri}", op: "gte", right: "500000000" }] }, hook, lkHook, true, true, card));
  it("keeps its step, so the key is not taken for a column", () => {
    expect(sentence(false)).toBe("Có deal mới › gia_tri từ 500 triệu");
    expect(sentence(true)).toBe("Có deal mới › gia_tri ≥ 500 triệu");
  });
});
