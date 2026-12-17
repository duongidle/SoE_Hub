import type { Flow } from "@soe/shared";
import { describe, expect, it } from "vitest";
import type { AutoSummary, Catalog } from "@/pages/automation/api";
import { describeNode, plain, stepName, type Lookups } from "@/pages/automation/describe";
import { healthOf } from "@/pages/automation/list";
import { storyBrief } from "@/pages/automation/story";

const catalog = { groups: [], limits: { max_nodes: 50 }, operations: [], nodes: [
  { type: "trigger.row.created", group: "trigger", label: "Dòng mới", description: "", handles: [], on_error: false, retryable: false, config_schema: null, output_fields: [] },
  { type: "logic.if", group: "logic", label: "Nếu", description: "", handles: [true, false], on_error: false, retryable: false, config_schema: null, output_fields: [] },
  { type: "logic.condition", group: "logic", label: "Điều kiện", description: "", handles: ["true", "false"], on_error: false, retryable: false, config_schema: null, output_fields: [] },
  { type: "logic.loop", group: "logic", label: "Lặp", description: "", handles: ["body", "done"], on_error: false, retryable: false, config_schema: null, output_fields: [] },
  { type: "notify.send", group: "notify", label: "Gửi thông báo", description: "", handles: [], on_error: true, retryable: true, config_schema: null, output_fields: [] },
] } as unknown as Catalog;
const name = (id: unknown) => (id ? `Bảng ${String(id)}` : "…");
const lk: Lookups = { catalog, table: name, column: (_t, k) => k, list: name, form: name, template: name, connection: name, person: name };
const n = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, label: "", config }) as Flow["nodes"][number];

const cond = (id: string, left: string, op: string, right: string) => n(id, "logic.condition", { condition: { mode: "rules", match: "all", rules: [{ left, op, right }] } });
const e = (source: string, target: string, handle: "true" | "false" | null = null) => ({ source, target, handle });

describe("the Deals table of a tree reads as deals", () => {
  const deals: Lookups = { ...lk, dealTree: (id) => (id === "D" ? "Mai Hà" : null) };
  const t1 = n("t1", "trigger.row.created", { table_id: "D" });
  it("says the table and the tree in a card, and \"deal mới\" in a chip", () => {
    expect(plain(describeNode(t1, { nodes: [t1], edges: [] } as unknown as Flow, deals))).toBe("Khi có dòng mới ở bảng Bảng D của cây Mai Hà");
    expect(plain(describeNode(t1, { nodes: [t1], edges: [] } as unknown as Flow, deals, { brief: true }))).toBe("Khi có deal mới");
    expect(stepName(t1, catalog, deals)).toBe("Có deal mới");
  });
  it("leaves any other table alone", () => {
    const o = n("t1", "trigger.row.created", { table_id: "X" });
    expect(plain(describeNode(o, { nodes: [o], edges: [] } as unknown as Flow, deals, { brief: true }))).toBe("Khi có dòng mới ở Bảng X");
    expect(stepName(o, catalog, deals)).toBe("Dòng mới");
  });
});

describe("storyBrief: what the flow does, in one short paragraph", () => {
  it("is empty without a trigger, and follows a straight flow in order", () => {
    expect(storyBrief({ nodes: [], edges: [] } as unknown as Flow, catalog, lk)).toEqual([]);
    const flow = { nodes: [n("t1", "trigger.row.created", { table_id: "Khách" }), n("n1", "notify.send"), n("n2", "notify.send")], edges: [e("t1", "n1"), e("n1", "n2")] } as unknown as Flow;
    expect(plain(storyBrief(flow, catalog, lk)).startsWith("Khi có dòng mới ở Bảng Khách: gửi thông báo cho")).toBe(true);
    expect(plain(storyBrief(flow, catalog, lk))).toContain(", rồi gửi thông báo cho");
  });
  it("puts no full stop after a part that is not filled in", () => {
    const flow = { nodes: [n("t1", "trigger.row.created", { table_id: "Khách" }), cond("c", "500", "gte", "500000000"), n("a", "notify.send"), n("b", "notify.send")], edges: [e("t1", "c"), e("c", "a", "true"), e("c", "b", "false")] } as unknown as Flow;
    const text = plain(storyBrief(flow, catalog, lk));
    expect(text).not.toContain("….");
    expect(text).toContain("gửi thông báo cho … Nếu không");
    expect(text.endsWith("…")).toBe(true);
  });
  it("says a condition as nếu … thì …, with the value as people say it", () => {
    const flow = { nodes: [n("t1", "trigger.row.created", { table_id: "Khách" }), cond("c", "500", "gte", "500000000"), n("a", "notify.send"), n("b", "notify.send")], edges: [e("t1", "c"), e("c", "a", "true"), e("c", "b", "false")] } as unknown as Flow;
    const text = plain(storyBrief(flow, catalog, lk));
    expect(text).toContain("nếu 500 từ 500 triệu thì gửi thông báo");
    expect(text).toContain("Nếu không, gửi thông báo");
  });
  it("folds a ladder of conditions and branches that do the same into one sentence", () => {
    const flow = {
      nodes: [n("t1", "trigger.row.created", { table_id: "Khách" }), cond("c1", "1", "eq", "0"), n("a", "notify.send", { recipients: [{ kind: "manager" }] }), cond("c2", "1", "eq", "1"), n("b", "notify.send", { recipients: [{ kind: "manager" }] }), n("z", "notify.send", { recipients: [{ kind: "leader" }] })],
      edges: [e("t1", "c1"), e("c1", "a", "true"), e("c1", "c2", "false"), e("c2", "b", "true"), e("c2", "z", "false")],
    } as unknown as Flow;
    const text = plain(storyBrief(flow, catalog, lk));
    expect(text).toContain("nếu một trong 2 điều kiện đúng thì gửi thông báo cho Manager");
    expect(text).toContain("Nếu không điều kiện nào đúng, gửi thông báo cho Leader");
    expect((text.match(/Manager/g) ?? []).length).toBe(1);
  });
  it("says a loop with its branches", () => {
    const flow = { nodes: [n("t1", "trigger.row.created", { table_id: "Khách" }), n("lp", "logic.loop", { source: "count", count: 3 }), n("b", "notify.send")], edges: [e("t1", "lp"), { source: "lp", target: "b", handle: "body" }] } as unknown as Flow;
    expect(plain(storyBrief(flow, catalog, lk))).toContain("lặp 3 lần. Với mỗi phần tử: Gửi thông báo");
  });
});

describe("healthOf: one short sentence per automation, from the server's numbers", () => {
  const base = { status: "active", paused_reason: null, updated_at: "2026-12-16T05:00:00Z", fail_streak: 0, failed_24h: 0, last_run_at: null } as unknown as AutoSummary;
  it("picks the most pressing state first", () => {
    expect(healthOf({ ...base, status: "paused", paused_reason: "Quá trần mỗi giờ", fail_streak: 3 }).tone).toBe("warn");
    expect(healthOf({ ...base, status: "paused" })).toEqual({ text: "Đang tạm dừng", tone: "muted" });
    expect(healthOf({ ...base, fail_streak: 1, failed_24h: 1 })).toEqual({ text: "Lượt gần nhất bị lỗi", tone: "bad" });
    expect(healthOf({ ...base, fail_streak: 3, failed_24h: 3 })).toEqual({ text: "3 lượt gần nhất bị lỗi", tone: "bad" });
    expect(healthOf({ ...base, failed_24h: 2, last_run_at: "2026-12-16T05:00:00Z" })).toEqual({ text: "2 lỗi trong 24 giờ", tone: "bad" });
    expect(healthOf({ ...base, last_run_at: "2026-12-16T05:00:00Z" }).tone).toBe("ok");
    expect(healthOf(base)).toEqual({ text: "Chưa chạy lần nào", tone: "muted" });
  });
});

describe("a condition nobody filled in", () => {
  const empty = n("k", "logic.condition", { condition: { mode: "rules", match: "all", rules: [{ left: "", op: "eq", right: "" }] } });
  const flow = { nodes: [empty], edges: [] } as unknown as Flow;
  it("says so once, never (trống) = (trống)", () => {
    expect(plain(describeNode(empty, flow, lk, { card: true }))).toBe("Chưa chọn điều kiện");
    expect(plain(describeNode(empty, flow, lk, { brief: true }))).toBe("(điều kiện chưa điền)");
    expect(plain(describeNode(empty, flow, lk))).toBe("Nếu (điều kiện chưa điền)");
  });
  it("skips a half-empty rule and keeps the filled ones", () => {
    const two = n("k", "logic.condition", { condition: { mode: "rules", match: "all", rules: [{ left: "", op: "eq", right: "" }, { left: "Giá trị", op: "gte", right: "500000000" }] } });
    expect(plain(describeNode(two, flow, lk, { card: true }))).toBe("Giá trị ≥ 500 triệu");
  });
});
