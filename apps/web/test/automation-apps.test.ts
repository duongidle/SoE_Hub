import { describe, expect, it } from "vitest";
import type { Catalog } from "@/pages/automation/api";
import { appsOf, searchApps } from "@/pages/automation/apps";

const node = (type: string, group: string, label: string, description = "Mô tả. Câu hai.") => ({ type, group, label, description, handles: [], on_error: false, retryable: false, config_schema: null, output_fields: [] });
const op = (name: string, label: string, app: string, app_label: string) => ({ name, summary: label + ". Thêm.", kind: "write", label, group: app, group_label: app_label, app, app_label });
const catalog = {
  groups: [{ key: "trigger", label: "Khi nào chạy" }, { key: "logic", label: "Điều kiện và lặp" }, { key: "workhub", label: "Workhub" }, { key: "operation", label: "Thao tác khác" }, { key: "code", label: "Mã JavaScript" }],
  limits: { max_nodes: 50 },
  nodes: [node("trigger.manual", "trigger", "Bấm nút"), node("logic.condition", "logic", "Điều kiện"), node("task.create", "workhub", "Tạo việc"), node("operation.call", "operation", "Gọi thao tác"), node("code.js", "code", "Chạy JavaScript")],
  operations: [op("workspace.task.create", "Tạo việc", "workhub", "Workhub"), op("workspace.task.comment", "Bình luận việc", "workhub", "Workhub"), op("knowledge.article.list", "Xem bài", "knowledge", "Knowledge")],
} as unknown as Catalog;

describe("appsOf: the apps of the step picker", () => {
  const r = appsOf(catalog);
  it("keeps the conditions and loops apart, drops the triggers and the old 'Thao tác khác' group", () => {
    expect(r.logic?.items.map((i) => i.type)).toEqual(["logic.condition"]);
    const keys = r.apps.map((a) => a.key);
    expect(keys).not.toContain("trigger");
    expect(keys).not.toContain("operation");
    expect(keys).not.toContain("logic");
  });
  it("puts an operation in the app of its menu, with the step kinds of that app, and once when a step kind has its name", () => {
    const w = r.apps.find((a) => a.key === "workhub")!;
    expect(w.items.map((i) => i.label)).toEqual(["Tạo việc", "Bình luận việc"]);
    expect(w.items[1]).toMatchObject({ type: "operation.call", operation: "workspace.task.comment", appLabel: "Workhub" });
  });
  it("makes an app of a menu that has no step kind, and lists no empty app", () => {
    const k = r.apps.find((a) => a.key === "knowledge")!;
    expect(k.label).toBe("Knowledge");
    expect(k.items).toHaveLength(1);
    expect(r.apps.every((a) => a.items.length > 0)).toBe(true);
  });
  it("orders the apps: the known ones first, then the others by name", () => {
    expect(r.apps.map((a) => a.key)).toEqual(["workhub", "code", "knowledge"]);
  });
  it("leaves out the kind being changed", () => {
    expect(appsOf(catalog, "code.js" as never).apps.some((a) => a.key === "code")).toBe(false);
  });
});

describe("searchApps", () => {
  const all = (() => { const r = appsOf(catalog); return [r.logic!, ...r.apps]; })();
  it("looks across every app, with accents folded, and tells the app of each hit", () => {
    expect(searchApps(all, "binh luan").map((i) => i.label)).toEqual(["Bình luận việc"]);
    expect(searchApps(all, "knowledge")[0]?.appLabel).toBe("Knowledge");
    expect(searchApps(all, "  ")).toEqual([]);
  });
});
