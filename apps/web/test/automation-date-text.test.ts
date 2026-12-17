import { describe, expect, it } from "vitest";
import { dateKindOf, dateKindOfColumn } from "../src/pages/automation/value-box";
import { pickerValue, shownDate } from "../src/pages/automation/date-text";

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
