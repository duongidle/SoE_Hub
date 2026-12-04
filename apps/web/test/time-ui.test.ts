import { describe, expect, it } from "vitest";
import { addMonths, betweenOf, monthWeeks, quarterMonths, rangeLabel, sameRange, stepRange, toPeriod } from "../src/lib/datahub/time-ui";

const info = { year: 2026, month: 12, fiscal_year: 2026, fiscal_quarter: 4 };

describe("time picker helpers", () => {
  it("names the range for the button", () => {
    expect(rangeLabel(undefined)).toBe("Mọi thời gian");
    expect(rangeLabel({ kind: "period", unit: "month", year: 2023, index: 8 })).toBe("Tháng 8/2023");
    expect(rangeLabel({ kind: "period", unit: "quarter", year: 2026, index: 3 })).toBe("Quý 3/2026");
    expect(rangeLabel({ kind: "period", unit: "year", year: 2025 })).toBe("Năm 2025");
    expect(rangeLabel({ kind: "preset", preset: "this_month" })).toBe("Tháng này");
    expect(rangeLabel({ kind: "preset", preset: "last_n_days", n: 7 })).toBe("7 ngày qua");
    expect(rangeLabel({ kind: "last_n_months", n: 6 })).toBe("6 tháng gần nhất");
    expect(rangeLabel({ kind: "between", from: "2023-08-01", to: "2023-08-15" })).toBe("01/08–15/08/2023");
    expect(rangeLabel({ kind: "between", from: "2023-08-01", to: "2024-01-15" })).toBe("01/08/2023–15/01/2024");
  });
  it("turns a relative period into a specific one and steps it", () => {
    expect(toPeriod({ kind: "preset", preset: "this_month" }, info)).toEqual({ kind: "period", unit: "month", year: 2026, index: 12 });
    expect(toPeriod({ kind: "preset", preset: "last_quarter" }, info)).toEqual({ kind: "period", unit: "quarter", year: 2026, index: 3 });
    expect(toPeriod({ kind: "preset", preset: "last_year" }, info)).toEqual({ kind: "period", unit: "year", year: 2025 });
    expect(toPeriod({ kind: "preset", preset: "last_n_days", n: 7 }, info)).toBeNull();
    expect(toPeriod({ kind: "last_n_months", n: 6 }, info)).toBeNull();
    expect(stepRange({ kind: "preset", preset: "this_month" }, 1, info)).toEqual({ kind: "period", unit: "month", year: 2027, index: 1 });
    expect(stepRange({ kind: "period", unit: "quarter", year: 2026, index: 1 }, -1, info)).toEqual({ kind: "period", unit: "quarter", year: 2025, index: 4 });
    expect(stepRange(undefined, 1, info)).toBeNull();
  });
  it("compares ranges by meaning", () => {
    expect(sameRange({ kind: "preset", preset: "this_month" }, { kind: "period", unit: "month", year: 2026, index: 12 }, info)).toBe(true);
    expect(sameRange({ kind: "preset", preset: "this_month" }, { kind: "period", unit: "month", year: 2026, index: 11 }, info)).toBe(false);
    expect(sameRange(undefined, undefined)).toBe(true);
    expect(sameRange(undefined, { kind: "preset", preset: "this_year" }, info)).toBe(false);
  });
  it("lays out calendars and quarters", () => {
    expect(quarterMonths(1)).toEqual([1, 2, 3]);
    expect(quarterMonths(4, 4)).toEqual([1, 2, 3]);
    expect(quarterMonths(1, 4)).toEqual([4, 5, 6]);
    const weeks = monthWeeks(2026, 12); // 1 Dec 2026 is a Tuesday
    expect(weeks[0]![0]).toBeNull();
    expect(weeks[0]![1]).toBe("2026-12-01");
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect(addMonths(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(addMonths(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(betweenOf("2026-02-10", "2026-02-01")).toEqual({ kind: "between", from: "2026-02-01", to: "2026-02-10" });
  });
});
