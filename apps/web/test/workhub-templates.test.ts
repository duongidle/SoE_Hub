import { describe, expect, it } from "vitest";
import { addChild, blankTask, childAfterParent, offsetText, planLines, removeChild, removeTask, setChild, setTask, taskCount } from "../src/pages/workhub/template-model";
import type { TemplateDetail } from "../src/pages/workhub/types";

const payload = (tasks: ReturnType<typeof blankTask>[]): TemplateDetail["payload"] => ({ v: 1, list: {}, sections: [{ name: "Chuẩn bị" }], fields: [], matrix: [], tasks });

describe("template model", () => {
  it("writes the relative deadline", () => {
    expect([offsetText(null), offsetText(0), offsetText(3), offsetText(-2)]).toEqual(["Không có hạn", "Ngày 0", "Ngày 0 + 3", "Ngày 0 − 2"]);
  });
  it("previews the tasks on day 0, a sub-task after its parent, with the group name and receiver role", () => {
    const a = { ...blankTask("Gọi khách"), due_offset: 2, assignee: "leading" as const, section: 0, children: [{ ...blankTask("Chuẩn bị kịch bản"), due_offset: 1, assignee: "applier" as const }] };
    const lines = planLines(payload([a, blankTask("Gửi báo giá")]), "2026-12-30");
    expect(lines.map((l) => [l.name, l.child, l.due, l.assignee, l.section])).toEqual([
      ["Gọi khách", false, "2027-01-01", "leading", "Chuẩn bị"],
      ["Chuẩn bị kịch bản", true, "2026-12-31", "applier", null],
      ["Gửi báo giá", false, null, null, null],
    ]);
    expect(taskCount([a, blankTask("x")])).toBe(3);
  });
  it("edits without touching the original and finds a sub-task due after its parent", () => {
    const base = [{ ...blankTask("A"), due_offset: 2, children: [] }];
    const t1 = addChild(base, 0, "con");
    expect(base[0]!.children).toHaveLength(0);
    expect(childAfterParent(t1)).toBeNull();
    const t2 = setChild(t1, 0, 0, { due_offset: 5 });
    expect(childAfterParent(t2)).toEqual({ task: 0, child: 0 });
    expect(removeChild(t2, 0, 0)[0]!.children).toHaveLength(0);
    expect(setTask(t2, 0, { due_offset: 7 })[0]!.due_offset).toBe(7);
    expect(removeTask(t2, 0)).toEqual([]);
  });
});
