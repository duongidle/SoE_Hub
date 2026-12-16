import type { Flow } from "@soe/shared";
import { describe, expect, it } from "vitest";
import type { AutoSummary, Catalog } from "@/pages/automation/api";
import { plain, type Lookups } from "@/pages/automation/describe";
import { healthOf } from "@/pages/automation/list";
import { storyOf } from "@/pages/automation/story";

const catalog = { groups: [], limits: { max_nodes: 50 }, operations: [], nodes: [
  { type: "trigger.row.created", group: "trigger", label: "Dòng mới", description: "", handles: [], on_error: false, retryable: false, config_schema: null, output_fields: [] },
  { type: "logic.if", group: "logic", label: "Nếu", description: "", handles: [true, false], on_error: false, retryable: false, config_schema: null, output_fields: [] },
  { type: "logic.loop", group: "logic", label: "Lặp", description: "", handles: ["body", "done"], on_error: false, retryable: false, config_schema: null, output_fields: [] },
  { type: "notify.send", group: "notify", label: "Gửi thông báo", description: "", handles: [], on_error: true, retryable: true, config_schema: null, output_fields: [] },
] } as unknown as Catalog;
const name = (id: unknown) => (id ? `Bảng ${String(id)}` : "…");
const lk: Lookups = { catalog, table: name, column: (_t, k) => k, list: name, form: name, template: name, connection: name, person: name };
const n = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, label: "", config }) as Flow["nodes"][number];

describe("storyOf: what the flow does, one line per step", () => {
  it("is empty without a trigger, and follows a straight flow in order", () => {
    expect(storyOf({ nodes: [], edges: [] } as unknown as Flow, catalog, lk)).toEqual([]);
    const flow = { nodes: [n("t1", "trigger.row.created", { table_id: "Khách" }), n("n1", "notify.send"), n("n2", "notify.send")], edges: [{ source: "t1", target: "n1", handle: null }, { source: "n1", target: "n2", handle: null }] } as unknown as Flow;
    const lines = storyOf(flow, catalog, lk);
    expect(lines.map((l) => [l.node, l.depth])).toEqual([["t1", 0], ["n1", 0], ["n2", 0]]);
    expect(plain(lines[0]!.segs)).toBe("Khi có dòng mới ở Bảng Khách");
  });
  it("puts each branch on its own line, its steps under it, and says when a branch does nothing", () => {
    const flow = {
      nodes: [n("t1", "trigger.row.created", { table_id: "Khách" }), n("if", "logic.if"), n("a", "notify.send"), n("lp", "logic.loop", { source: "count", count: 3 }), n("b", "notify.send")],
      edges: [{ source: "t1", target: "if", handle: null }, { source: "if", target: "a", handle: true }, { source: "a", target: "lp", handle: null }, { source: "lp", target: "b", handle: "body" }],
    } as unknown as Flow;
    const lines = storyOf(flow, catalog, lk).map((l) => ({ node: l.node, branch: l.branch, depth: l.depth, text: plain(l.segs) }));
    expect(lines).toEqual([
      { node: "t1", branch: null, depth: 0, text: "Khi có dòng mới ở Bảng Khách" },
      { node: "if", branch: null, depth: 0, text: expect.any(String) },
      { node: null, branch: "Nếu đúng", depth: 1, text: "" },
      { node: "a", branch: null, depth: 2, text: expect.any(String) },
      { node: "lp", branch: null, depth: 2, text: "Lặp 3 lần" },
      { node: null, branch: "Với mỗi phần tử", depth: 3, text: "" },
      { node: "b", branch: null, depth: 4, text: expect.any(String) },
      { node: null, branch: "Sau khi lặp xong", depth: 3, text: "không làm gì" },
      { node: null, branch: "Nếu không", depth: 1, text: "không làm gì" },
    ]);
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
