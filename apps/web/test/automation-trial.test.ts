import type { Flow } from "@soe/shared";
import { describe, expect, it } from "vitest";
import type { Catalog, TestResult } from "@/pages/automation/api";
import { plannedRows, sampleText, trialOf, valueAt } from "@/pages/automation/trial";

const def = (type: string, group: string, handles: unknown[] = []) => ({ type, group, label: type, description: "", handles, on_error: true, retryable: false, config_schema: null, output_fields: [] });
const catalog = { groups: [], limits: { max_nodes: 50 }, operations: [], nodes: [def("trigger.deal.status_changed", "trigger"), def("logic.condition", "logic", ["true", "false"]), def("workhub.task.create", "workhub"), def("notify.send", "notify")] } as unknown as Catalog;
const n = (id: string, type: string) => ({ id, type, label: "", config: {} }) as Flow["nodes"][number];
const flow = {
  nodes: [n("t1", "trigger.deal.status_changed"), n("c1", "logic.condition"), n("a", "workhub.task.create"), n("b", "notify.send"), n("z", "notify.send")],
  edges: [{ source: "t1", target: "c1", handle: null }, { source: "c1", target: "a", handle: "true" }, { source: "c1", target: "b", handle: "false" }, { source: "a", target: "z", handle: null }],
} as unknown as Flow;
const step = (node_id: string, status: string, output: unknown = null, error: unknown = null) => ({ node_id, type: "x", label: "", iteration: 0, status, input: null, output, error, attempts: 1, started_at: "", finished_at: "", hint: null });

describe("trialOf: what a trial run did to each step", () => {
  const result = { status: "failed", reason: null, rolled_back: true, steps: [step("t1", "succeeded", { row_title: "ACME" }), step("c1", "succeeded", { result: true }), step("a", "failed", null, { code: "missing_value", message: "Giao cho đang trống" })] } as TestResult;
  const t = trialOf(flow, catalog, result);
  it("marks ran, failed and not-run steps with a line each", () => {
    expect(t.nodes.get("t1")).toEqual({ state: "ok", line: "Deal ACME" });
    expect(t.nodes.get("c1")?.state).toBe("ok");
    expect(t.nodes.get("a")).toEqual({ state: "failed", line: "Lỗi: Giao cho đang trống" });
    expect(t.nodes.get("b")).toEqual({ state: "off", line: "Không đi nhánh này" });
    expect(t.nodes.get("z")).toEqual({ state: "off", line: "Không chạy vì bước 2 lỗi" });
  });
  it("walks the steps that ran and says which step the run stopped at", () => {
    expect([...t.walked].sort()).toEqual(["a", "c1", "t1"]);
    expect(t.failedNumber).toBe(2);
  });
  it("is empty without a result", () => expect(trialOf(flow, catalog, null).nodes.size).toBe(0));
  it("says what a condition compared, with the numbers as people say them", () => {
    const rule = (left: unknown, op = "gte") => ({ condition: { mode: "rules", match: "all", rules: [{ left, op, right: "500000000" }] } });
    const run = (input: unknown, result: boolean) => trialOf(flow, catalog, { status: "succeeded", reason: null, rolled_back: true, steps: [step("t1", "succeeded"), { ...step("c1", "succeeded", { result }), input }] } as TestResult).nodes.get("c1")?.line;
    expect(run(rule("820000000"), true)).toBe("Đúng: 820 triệu ≥ 500 triệu");
    expect(run(rule(300000000), false)).toBe("Không đúng: 300 triệu, cần ≥ 500 triệu");
    expect(run({ condition: { mode: "formula", formula: "1" } }, true)).toBe("Đúng, đi nhánh Nếu đúng");
  });
});

describe("sample values", () => {
  it("reads a path of an output and prints it for people", () => {
    expect(valueAt({ row: { gia: 820000000 } }, "row.gia")).toBe(820000000);
    expect(sampleText(820000000)).toBe((820000000).toLocaleString("vi-VN"));
    expect(sampleText("")).toBeNull();
    expect(sampleText(null)).toBeNull();
  });
  it("lists what a step meant to do and leaves the empty ones null", () => {
    expect(plannedRows({ title: "Gọi khách", assignee_id: "", due: { days: 1 } })).toEqual([{ label: "title", value: "Gọi khách" }, { label: "assignee_id", value: null }, { label: "due.days", value: "1" }]);
  });
});
