import { describe, expect, it } from "vitest";
import { buildWeeks, flatten, type PlanFull } from "../src/pages/onboarding/common";

const week = (name: string, items: string[]) => ({ name, goal: null, is_break: false, items: items.map((n) => ({ id: n, name: n, kind: "on_job", weekday: 1, repeat: "none", occurrences: [{ id: "o" + n, on_date: "2026-12-14", due_at: null, done_at: null }] })) });
// Weeks carry no week_no (older data): the week of a task is still its number in the whole plan, never its place inside its stage.
const plan = { start_date: "2026-11-30", stages: [{ name: "A", weeks: [week("T1", ["a1"]), week("T2", ["a2"])] }, { name: "B", weeks: [week("T3", ["b3"]), week("T4", ["b4"])] }] } as unknown as PlanFull;

describe("onboarding flatten", () => {
  it("numbers weeks across stages, like buildWeeks", () => {
    const flat = flatten(plan);
    expect(flat.map((f) => [f.item.name, f.week])).toEqual([["a1", 1], ["a2", 2], ["b3", 3], ["b4", 4]]);
    expect(buildWeeks(plan, "2026-12-14").map((w) => w.no)).toEqual([1, 2, 3, 4]);
  });
});
