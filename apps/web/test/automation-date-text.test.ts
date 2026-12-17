import { describe, expect, it } from "vitest";
import { dateKindOf, dateKindOfColumn } from "../src/pages/automation/value-box";
import { compileFormula } from "@soe/formula";
import { fixedToFormula, formulaToFixed, pickerValue, shownDate } from "../src/pages/automation/date-text";

describe("date fields of a step", () => {
  it("shows a picked day as dd/mm/yyyy and leaves other text alone", () => {
    expect(shownDate("2026-12-31")).toBe("31/12/2026");
    expect(shownDate("2026-12-31T08:30")).toBe("31/12/2026 08:30");
    expect(shownDate("31/12/2026")).toBe("31/12/2026");
    expect(shownDate("{n1.row.han}")).toBe("{n1.row.han}");
  });
  it("gives the calendar what is stored or typed, empty for a variable or half-typed text", () => {
    expect(pickerValue("date", "31/12/2026")).toBe("2026-12-31");
    expect(pickerValue("date", "2026-12-31")).toBe("2026-12-31");
    expect(pickerValue("date", "{n1.row.han}")).toBe("");
    expect(pickerValue("date", "31/12/20")).toBe("");
    expect(pickerValue("datetime", "31/12/2026 08:30")).toBe("2026-12-31T08:30");
    expect(pickerValue("datetime", "2026-12-31T08:30")).toBe("2026-12-31T08:30");
    expect(pickerValue("datetime", "31/12/2026")).toBe("2026-12-31T00:00");
  });
  it("knows which fields are dates", () => {
    expect(dateKindOf("task.create", "due_at")).toBe("date");
    expect(dateKindOf("payment.confirm", "received_on")).toBe("date");
    expect(dateKindOf("logic.delay", "until")).toBe("datetime");
    expect(dateKindOf("x", "y", "date-time")).toBe("datetime");
    expect(dateKindOf("task.create", "title")).toBeUndefined();
    expect(dateKindOfColumn("date")).toBe("date");
    expect(dateKindOfColumn("datetime")).toBe("datetime");
    expect(dateKindOfColumn("text")).toBeUndefined();
  });
});

describe("fixed value to formula (the fx switch)", () => {
  it("turns a day into DATE(), a typed or picked one alike", () => {
    expect(fixedToFormula("2026-12-31", "date")).toBe("DATE(2026, 12, 31)");
    expect(fixedToFormula("31/12/2026", "date")).toBe("DATE(2026, 12, 31)");
    expect(fixedToFormula("05/01/2027", "datetime")).toBe("DATE(2027, 1, 5)");
  });
  it("keeps a date-time with a time as quoted text, empty as empty, a number as a number", () => {
    expect(fixedToFormula("31/12/2026 08:30", "datetime")).toBe('"2026-12-31T08:30"');
    expect(fixedToFormula("", "date")).toBe("");
    expect(fixedToFormula("  ")).toBe("");
    expect(fixedToFormula("1500")).toBe("1500");
    expect(fixedToFormula("012")).toBe('"012"');
  });
  it("quotes a text and turns its variables into references", () => {
    expect(fixedToFormula("Xử lý đi")).toBe('"Xử lý đi"');
    expect(fixedToFormula('Nói "a"')).toBe('"Nói ""a"""');
    expect(fixedToFormula("{n1.row.c_ten}")).toBe("[n1.row.c_ten]");
    expect(fixedToFormula("Công ty {n1.row.c_ten} mới")).toBe('"Công ty " & [n1.row.c_ten] & " mới"');
  });
  it("makes formulas the formula language accepts, and goes back", () => {
    const cases: [string, "date" | "datetime" | undefined][] = [["2026-12-31", "date"], ["31/12/2026 08:30", "datetime"], ["abc", undefined], ["1500", undefined], ["{n1.x}", undefined], ["a {n1.x} b", undefined]];
    for (const [v, k] of cases) expect(compileFormula(fixedToFormula(v, k)).ok).toBe(true);
    expect(formulaToFixed("DATE(2026, 12, 31)")).toBe("2026-12-31");
    expect(formulaToFixed('"Xử lý ""đi"""')).toBe('Xử lý "đi"');
    expect(formulaToFixed("[n1.row.c_ten]")).toBe("{n1.row.c_ten}");
    expect(formulaToFixed("TODAY() + 3")).toBe("TODAY() + 3");
  });
});
