import { describe, expect, it } from "vitest";
import { moveItem } from "../src/pages/onboarding/plan-board-move";
import type { Stage } from "../src/pages/onboarding/common";

const mk = (k: string) => ({ _k: k, name: k, kind: "other", weekday: 1, repeat: "once" });
const stages = (): Stage[] => [{ name: "S1", weeks: [{ name: "w1", is_break: false, items: [mk("a"), mk("b"), mk("c")] }, { name: "w2", is_break: false, items: [mk("d")] }] }];
const names = (s: Stage[]) => s[0]!.weeks.map((w) => w.items.map((x) => x._k).join(""));

describe("moveItem", () => {
  it("moves down inside a week (arrayMove)", () => expect(names(moveItem(stages(), "a", 0, 0, 2))).toEqual(["bca", "d"]));
  it("moves up inside a week", () => expect(names(moveItem(stages(), "c", 0, 0, 0))).toEqual(["cab", "d"]));
  it("moves to another week at a place", () => expect(names(moveItem(stages(), "b", 0, 1, 0))).toEqual(["ac", "bd"]));
  it("drops at the end of a week", () => expect(names(moveItem(stages(), "a", 0, 1, 1))).toEqual(["bc", "da"]));
  it("an unknown card or week changes nothing", () => { const s = stages(); expect(moveItem(s, "zz", 0, 1, 0)).toBe(s); expect(moveItem(s, "a", 0, 5, 0)).toBe(s); });
});
