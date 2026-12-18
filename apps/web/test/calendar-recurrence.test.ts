import { describe, expect, it } from "vitest";
import { buildRule, describeRecurrence, describeRule, parseRecurrence, presetOf, presetOptions, presetRule, recurrenceLines } from "../src/pages/calendar/recurrence-model";

// 2026-12-18 is a Friday, the third Friday of December; 2026-12-25 is the last (fourth) Friday.
const FRI = "2026-12-18";
const LAST_FRI = "2026-12-25";

describe("Lặp lại: menu", () => {
  it("lists the entries of Google for the day", () => {
    const labels = presetOptions(FRI).map((o) => o.label);
    expect(labels).toEqual(["Không lặp lại", "Hằng ngày", "Hằng tuần vào thứ Sáu", "Hằng tháng vào ngày 18", "Hằng tháng vào thứ Sáu thứ ba", "Hằng năm vào ngày 18 tháng 12", "Mọi ngày trong tuần (T2 đến T6)", "Tuỳ chỉnh…"]);
  });
  it("offers 'cuối cùng' only in the last week of the month", () => {
    const v = presetOptions(LAST_FRI).map((o) => o.value);
    expect(v).toContain("monthly_last");
    expect(presetOptions(FRI).map((o) => o.value)).not.toContain("monthly_last");
    // The fifth weekday has no ordinal entry, only the last one.
    expect(presetOptions("2026-10-30").map((o) => o.value)).toEqual(expect.arrayContaining(["monthly_last"]));
    expect(presetOptions("2026-10-30").map((o) => o.value)).not.toContain("monthly_nth");
  });
});

describe("Lặp lại: dựng và đọc RRULE", () => {
  it("builds the presets", () => {
    const b = (p: Parameters<typeof presetRule>[0], d = FRI) => buildRule(presetRule(p, d), false);
    expect(b("daily")).toBe("RRULE:FREQ=DAILY");
    expect(b("weekly")).toBe("RRULE:FREQ=WEEKLY;BYDAY=FR");
    expect(b("monthly_day")).toBe("RRULE:FREQ=MONTHLY;BYMONTHDAY=18");
    expect(b("monthly_nth")).toBe("RRULE:FREQ=MONTHLY;BYDAY=3FR");
    expect(b("monthly_last", LAST_FRI)).toBe("RRULE:FREQ=MONTHLY;BYDAY=-1FR");
    expect(b("yearly")).toBe("RRULE:FREQ=YEARLY");
    expect(b("weekdays")).toBe("RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
  });
  it("writes the end: a date for an all-day event, the end of the Vietnam day as an instant for a timed one", () => {
    const r = { ...presetRule("daily", FRI), interval: 2, end: { kind: "until" as const, date: "2026-12-31" } };
    expect(buildRule(r, true)).toBe("RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261231");
    expect(buildRule(r, false)).toBe("RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261231T165959Z");
    expect(buildRule({ ...r, end: { kind: "count", count: 5 } }, false)).toBe("RRULE:FREQ=DAILY;INTERVAL=2;COUNT=5");
  });
  it("reads back what it builds", () => {
    for (const p of ["daily", "weekly", "monthly_day", "monthly_nth", "yearly", "weekdays"] as const) {
      const line = buildRule(presetRule(p, FRI), false);
      const parsed = parseRecurrence([line], FRI);
      expect(parsed.rule).not.toBeNull();
      expect(buildRule(parsed.rule!, false)).toBe(line);
      expect(presetOf(parsed.rule, FRI, false)).toBe(p);
    }
    const until = parseRecurrence(["RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20261230T165959Z"], FRI).rule!;
    expect(until.end).toEqual({ kind: "until", date: "2026-12-30" });
    expect(presetOf(until, FRI)).toBe("custom");
    expect(parseRecurrence(["RRULE:FREQ=MONTHLY"], FRI).rule!.monthly).toEqual({ kind: "day", day: 18 });
    expect(parseRecurrence(["RRULE:FREQ=WEEKLY"], FRI).rule!.byDay).toEqual([5]);
  });
  it("keeps EXDATE lines and flags a rule the menu cannot show", () => {
    const p = parseRecurrence(["RRULE:FREQ=DAILY", "EXDATE:20261220"], FRI);
    expect(recurrenceLines(p.rule, p.rest, true)).toEqual(["RRULE:FREQ=DAILY", "EXDATE:20261220"]);
    const x = parseRecurrence(["RRULE:FREQ=MONTHLY;BYSETPOS=2;BYDAY=MO,TU"], FRI);
    expect(x.rule).toBeNull();
    expect(x.exotic).toBe(true);
    expect(parseRecurrence([], FRI)).toEqual({ rule: null, exotic: false, rest: [] });
  });
});

describe("Lặp lại: câu mô tả", () => {
  it("says it like Google", () => {
    expect(describeRule(parseRecurrence(["RRULE:FREQ=WEEKLY;BYDAY=MO,WE"], FRI).rule!)).toBe("Hằng tuần vào thứ Hai, thứ Tư");
    expect(describeRule(parseRecurrence(["RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;UNTIL=20261231"], FRI).rule!)).toBe("Mỗi 2 tuần vào thứ Ba, đến 31 thg 12, 2026");
    expect(describeRule(parseRecurrence(["RRULE:FREQ=DAILY;COUNT=10"], FRI).rule!)).toBe("Hằng ngày, 10 lần");
    expect(describeRule(parseRecurrence(["RRULE:FREQ=MONTHLY;BYDAY=-1FR"], FRI).rule!)).toBe("Hằng tháng vào thứ Sáu cuối cùng");
    expect(describeRule(parseRecurrence(["RRULE:FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=5"], FRI).rule!)).toBe("Mỗi 3 tháng vào ngày 5");
    expect(describeRule(parseRecurrence(["RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"], FRI).rule!)).toBe("Mọi ngày trong tuần (T2 đến T6)");
    expect(describeRecurrence([], FRI)).toBe("");
    expect(describeRecurrence(["RRULE:FREQ=MONTHLY;BYSETPOS=2;BYDAY=MO,TU"], FRI)).toBe("Lặp lại tuỳ chỉnh");
  });
});
