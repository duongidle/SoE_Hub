import { describe, expect, it } from "vitest";
import type { Flow } from "@soe/shared";
import { liveIssues } from "../src/pages/automation/live-issues";

const flow = (config: Record<string, unknown>) => ({ nodes: [{ id: "n1", type: "logic.loop", config }], edges: [] }) as unknown as Flow;
const issues = [{ node_id: "n1", path: "source", code: "config_invalid", message: "Required" }, { node_id: "n1", path: "rules.0.left", code: "config_invalid", message: "x" }];

describe("liveIssues", () => {
  it("keeps the complaint while the field is as it was checked", () => {
    expect(liveIssues(issues, flow({}), flow({}))).toHaveLength(2);
  });
  it("drops the complaint of a plain field once the field changed since the check", () => {
    const out = liveIssues(issues, flow({}), flow({ source: "count" }));
    expect(out.map((i) => i.path)).toEqual(["rules.0.left"]);
  });
  it("keeps nested paths (judged by their own card) and issues of nodes it cannot compare", () => {
    expect(liveIssues([{ node_id: "gone", path: "source" }], flow({}), flow({ source: "x" }))).toHaveLength(1);
  });
});
