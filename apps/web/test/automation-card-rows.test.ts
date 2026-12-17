import type { Flow, FlowNode } from "@soe/shared";
import { describe, expect, it } from "vitest";
import { cardRows, describeNode, namedValue, plain, type Lookups } from "@/pages/automation/describe";

const lk = { catalog: undefined, table: () => "Deals", column: (_t: unknown, k: string) => (k === "c_1" ? "Vốn" : k), list: () => "Việc tuần", form: () => "Form A", template: () => "Mẫu A", connection: () => "", person: () => "Hà Tăng" } as unknown as Lookups;
const node = (id: string, type: string, config: Record<string, unknown>): FlowNode => ({ id, type, label: "", config }) as unknown as FlowNode;
const flow = { nodes: [node("w", "trigger.webhook", {}), node("a", "task.create", {})], edges: [] } as unknown as Flow;
const rows = (n: FlowNode) => cardRows(n, flow, lk).map((r) => [r.label, plain(r.segs)]);

describe("cardRows", () => {
  it("has no rows for a step with nothing set", () => {
    expect(rows(node("a", "task.create", {}))).toEqual([]);
    expect(rows(node("a", "notify.send", { recipients: [] }))).toEqual([]);
  });
  it("lists what is set, with names instead of codes", () => {
    expect(rows(node("a", "data.row.update", { table_id: "x", values: { c_1: 5 } }))).toEqual([["Bảng", "Deals"], ["Ghi vào cột", "Vốn"]]);
    expect(rows(node("a", "task.create", { title: "Gọi khách", assignee_id: "0194f1c2-aaaa-7bbb-8ccc-0123456789ab", list_id: "l" }))).toEqual([["Tiêu đề", "Gọi khách"], ["Giao cho", "Hà Tăng"], ["List", "Việc tuần"]]);
  });
  it("shows a variable as a chip 'Step › Field' and a date as dd/mm/yyyy, never ISO", () => {
    const r = cardRows(node("a", "task.create", { title: "{w.amount}", due_at: { mode: "fixed", value: "2026-12-31" } }), flow, lk);
    expect(r[0]!.segs.some((s) => s.k === "chip")).toBe(true);
    const due = r.find((x) => x.label === "Hạn");
    expect(plain(due!.segs)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
  it("prints the words of a fixed value, never its code (13K-E)", () => {
    expect(rows(node("a", "task.set_status", { task_id: "{w.x}", status: "cancelled" }))).toContainEqual(["Trạng thái", "Huỷ"]);
    expect(rows(node("a", "trigger.task.status_changed", { to_status: "doing" }))).toContainEqual(["Chuyển sang", "Đang làm"]);
    expect(plain(describeNode(node("a", "task.set_status", { task_id: "{w.x}", status: "done" }), flow, lk))).toContain("Xong");
  });
  it("names an operation and a status in the settings of the tab Kiểm tra (13K-E)", () => {
    const cat = { operations: [{ name: "workspace.row.tasks", label: "Việc gắn một dòng dữ liệu", group_label: "Workhub" }] } as unknown as Lookups["catalog"];
    const k = { ...lk, catalog: cat } as Lookups;
    expect(namedValue("operation.call", "operation", "workspace.row.tasks", k)).toBe("Việc gắn một dòng dữ liệu");
    expect(namedValue("operation.call", "status", "open", k)).toBe("Đang mở");
    expect(namedValue("task.set_status", "status", "cancelled", k)).toBe("Huỷ");
    expect(namedValue("operation.call", "status", "weird", k)).toBeNull();
    expect(namedValue("task.create", "title", "open", k)).toBeNull();
  });
  it("loop: how many times, or what it goes over", () => {
    expect(rows(node("a", "logic.loop", { source: "count", count: 3 }))).toEqual([["Số lần", "3"]]);
  });
});
