import type { Flow } from "@soe/shared";
import { describe, expect, it } from "vitest";
import type { Catalog, TestResult } from "@/pages/automation/api";
import { plain } from "@/pages/automation/describe";
import { storyParagraph, type StoryLine } from "@/pages/automation/story";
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

describe("storyParagraph: the story as one paragraph", () => {
  const L = (key: string, depth: number, node: string | null, branch: string | null, s: string): StoryLine => ({ key, depth, node, branch, segs: s ? [{ k: "t", s }] : [] });
  it("joins steps with ', rồi' and gives each branch its heading", () => {
    const lines = [L("t", 0, "t", null, "Khi có deal mới"), L("a", 0, "a", null, "Gửi thông báo"), L("b", 0, "b", null, "Tạo việc"), L("c:true", 1, null, "Nếu đúng", ""), L("d", 2, "d", null, "Báo Manager"), L("c:false", 1, null, "Nếu không", "không làm gì")];
    expect(plain(storyParagraph(lines))).toBe("Khi có deal mới. Gửi thông báo, rồi tạo việc. Nếu đúng: báo Manager. Nếu không: không làm gì.");
  });
});
