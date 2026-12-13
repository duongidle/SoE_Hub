import { describe, expect, it } from "vitest";
import { forecastParts, overdueDots, snapOf, type DealFact } from "../src/modules/deal/forecast";

const deal = (over: Partial<DealFact> = {}): DealFact => ({
  id: "d", name: "x", type: "POD bán mới", meaning: "won", expectedClose: null, start: null, closing: null, revenue: 0,
  openDots: [], hasSchedule: true, lead: null, level: null, perf: null, people: [], ...over,
});
const Q4 = { from: "2026-10-01", to: "2026-12-31" };
const TODAY = "2026-11-19";

describe("forecast: overdue instalments of earlier periods (module4 11, 13/12/2026)", () => {
  const facts = [
    deal({ id: "a", openDots: [{ amount: 100, due: "2026-08-15" }, { amount: 10, due: "2026-11-30" }, { amount: 1, due: "2027-02-01" }] }),
    deal({ id: "b", meaning: "open", openDots: [{ amount: 1000, due: "2026-09-30" }] }),
    deal({ id: "c", meaning: "lost", openDots: [{ amount: 99999, due: "2026-08-01" }] }),
    deal({ id: "d", type: "PS không kèm POD", openDots: [{ amount: 7, due: null }] }),
  ];
  const sum = (p: ReturnType<typeof forecastParts>, k: "signed" | "overdue") => p.reduce((s, x) => s + x[k], 0);

  it("the current period carries the overdue money on its own line, in the month of today", () => {
    const p = forecastParts(facts, Q4.from, Q4.to, TODAY);
    expect(sum(p, "signed")).toBe(100 + 10 + 1000);
    expect(sum(p, "overdue")).toBe(1100);
    expect(p.find((x) => x.type === "POD bán mới" && x.month === "2026-11")).toMatchObject({ signed: 1110, overdue: 1100, overdue_since: "2026-08-15" });
    expect(p.find((x) => x.type === "PS không kèm POD")).toBeUndefined(); // no due date: never counted
  });
  it("a past period keeps the old rule (only due inside it), a future period carries none", () => {
    const past = forecastParts(facts, "2026-07-01", "2026-09-30", TODAY);
    expect(sum(past, "signed")).toBe(100 + 1000);
    expect(sum(past, "overdue")).toBe(0);
    const future = forecastParts(facts, "2027-01-01", "2027-03-31", TODAY);
    expect(sum(future, "signed")).toBe(1);
    expect(sum(future, "overdue")).toBe(0);
  });
  it("the first and last day of the period count as current", () => {
    expect(sum(forecastParts(facts, Q4.from, Q4.to, "2026-10-01"), "overdue")).toBe(1100);
    expect(sum(forecastParts(facts, Q4.from, Q4.to, "2026-12-31"), "overdue")).toBe(1100);
    expect(sum(forecastParts(facts, Q4.from, Q4.to, "2027-01-01"), "overdue")).toBe(0);
    expect(sum(forecastParts(facts, Q4.from, Q4.to, "2026-09-30"), "overdue")).toBe(0);
  });
  it("overdueDots: only instalments due before the range, only when the range holds today", () => {
    expect(overdueDots(facts[0]!, Q4.from, Q4.to, TODAY)).toEqual([{ amount: 100, due: "2026-08-15" }]);
    expect(overdueDots(facts[0]!, Q4.from, Q4.to, "2027-05-01")).toEqual([]);
  });
  it("the quarter snapshot reads the same rule: a deal with a schedule is worth its overdue plus its in-quarter instalments", () => {
    expect(snapOf(facts[0]!, { start: Q4.from, end: Q4.to }, TODAY).value).toBe(110);
    expect(snapOf(facts[0]!, { start: Q4.from, end: Q4.to }, TODAY).signed_in_quarter).toBe(110);
    expect(snapOf(facts[0]!, { start: "2026-07-01", end: "2026-09-30" }, TODAY).value).toBe(100); // not the quarter of today
  });
});
