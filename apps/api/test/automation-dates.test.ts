import { describe, expect, it } from "vitest";
import { dayOf, parseWhen } from "../src/modules/automation/steps";
import { evaluateCondition } from "../src/modules/automation/expressions";

const cmp = (left: string, op: "gt" | "gte" | "lt" | "lte", right: string) =>
  (evaluateCondition({ mode: "rules", match: "all", rules: [{ left, op, right }] }, {}) as { value: boolean }).value;

describe("dates people type in an automation", () => {
  it("reads dd/mm/yyyy, yyyy-mm-dd and timestamps as a day", () => {
    expect(dayOf("31/12/2026")).toBe("2026-12-31");
    expect(dayOf("2026-12-31")).toBe("2026-12-31");
    expect(dayOf("1/2/2027")).toBe("2027-02-01");
    expect(dayOf("2026-12-31T20:00:00Z")).toBe("2027-01-01");
    expect(dayOf("")).toBeNull();
    expect(() => dayOf("31/02/2026")).toThrow(/không phải ngày/);
    expect(() => dayOf("không phải ngày")).toThrow(/không phải ngày/);
  });
  it("reads a delay target typed as a local date or date-time", () => {
    expect(parseWhen("31/12/2026").toISOString()).toBe("2026-12-30T17:00:00.000Z");
    expect(parseWhen("31/12/2026 08:30").toISOString()).toBe("2026-12-31T01:30:00.000Z");
    expect(parseWhen("2026-12-31").toISOString()).toBe("2026-12-30T17:00:00.000Z");
    expect(() => parseWhen("hôm nay")).toThrow(/không phải ngày giờ/);
  });
  it("compares dates by time, not by text", () => {
    expect(cmp("31/12/2026", "gt", "01/01/2027")).toBe(false);
    expect(cmp("01/01/2027", "gt", "31/12/2026")).toBe(true);
    expect(cmp("2026-12-31", "lt", "01/01/2027")).toBe(true);
    expect(cmp("2026-12-31T09:00:00Z", "gte", "31/12/2026")).toBe(true);
    expect(cmp("b", "gt", "a")).toBe(true);
    expect(cmp("10", "gt", "9")).toBe(true);
  });
});
