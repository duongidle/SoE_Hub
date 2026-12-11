import { describe, expect, it } from "vitest";
import { barPct, estimateRatio, periodText, shiftDate } from "../src/pages/workhub/summary-model";

describe("Summary period controls", () => {
  it("steps a day, a week and a month", () => {
    expect(shiftDate("day", "2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDate("week", "2026-12-11", -1)).toBe("2026-12-04");
    expect(shiftDate("month", "2026-12-11", 1)).toBe("2027-01-01");
    expect(shiftDate("month", "2026-01-31", -1)).toBe("2025-12-01");
    expect(shiftDate("custom", "2026-12-11", 1)).toBe("2026-12-11");
  });
  it("writes a period", () => {
    expect(periodText("2026-12-08", "2026-12-14")).toBe("08/12 – 14/12/2026");
    expect(periodText("2026-12-11", "2026-12-11")).toBe("11/12/2026");
    expect(periodText("2026-12-28", "2027-01-03")).toBe("28/12/2026 – 03/01/2027");
  });
  it("bars and estimate gaps", () => {
    expect(barPct(50, 100)).toBe(50);
    expect(barPct(0, 100)).toBe(2);
    expect(barPct(5, 0)).toBe(0);
    expect(estimateRatio(120, 150)).toBe(25);
    expect(estimateRatio(120, 60)).toBe(-50);
    expect(estimateRatio(0, 60)).toBeNull();
  });
});
