import { describe, expect, it } from "vitest";
import { addDays, dueBucket, dueText, estimateText, groupByDeal, groupByDue, isOverdue, nameWithout, parseDateInput, recurrenceText, vnToday } from "../src/pages/workhub/model";

// 2026-12-09 10:00 in Vietnam = 03:00 UTC.
const NOW = new Date("2026-12-09T03:00:00Z");

describe("Workhub dates (Vietnam time)", () => {
  it("takes today in Vietnam, not UTC", () => {
    expect(vnToday(new Date("2026-12-09T18:00:00Z"))).toBe("2026-12-10");
    expect(vnToday(NOW)).toBe("2026-12-09");
  });
  it("adds days across a month end", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("words a deadline", () => {
    expect(dueText("2026-12-09", null, "2026-12-09")).toBe("Hôm nay");
    expect(dueText("2026-12-10", "2026-12-10T08:30:00Z", "2026-12-09")).toBe("Ngày mai 15:30");
    expect(dueText("2026-12-08", null, "2026-12-09")).toBe("Hôm qua");
    expect(dueText("2026-12-12", null, "2026-12-09")).toBe("T7");
    expect(dueText("2026-12-25", null, "2026-12-09")).toBe("25/12");
    expect(dueText("2027-01-05", null, "2026-12-09")).toBe("05/01/2027");
    expect(dueText(null, null, "2026-12-09")).toBe("");
  });
  it("is late by the time when there is one, else by the day", () => {
    expect(isOverdue({ due_date: "2026-12-09", due_at: "2026-12-09T02:00:00Z" }, NOW)).toBe(true);
    expect(isOverdue({ due_date: "2026-12-09", due_at: "2026-12-09T09:00:00Z" }, NOW)).toBe(false);
    expect(isOverdue({ due_date: "2026-12-09", due_at: null }, NOW)).toBe(false);
    expect(isOverdue({ due_date: "2026-12-08", due_at: null }, NOW)).toBe(true);
  });
});

describe("grouping by deadline", () => {
  const t = (id: string, due_date: string | null, due_at: string | null = null) => ({ id, due_date, due_at });
  it("buckets and orders the groups, keeping the order of rows", () => {
    const rows = [t("a", "2026-12-01"), t("b", "2026-12-09"), t("c", "2026-12-12"), t("d", "2027-02-01"), t("e", null), t("f", "2026-12-02")];
    const g = groupByDue(rows, NOW);
    expect(g.map((x) => x.key)).toEqual(["overdue", "today", "week", "later", "none"]);
    expect(g[0]!.rows.map((r) => r.id)).toEqual(["a", "f"]);
    expect(g[0]!.tone).toBe("bad");
  });
  it("leaves empty groups out; day 7 is still the week, day 8 is later", () => {
    expect(groupByDue([t("x", "2026-12-16")], NOW).map((g) => g.key)).toEqual(["week"]);
    expect(dueBucket(t("y", "2026-12-17"), NOW)).toBe("later");
    expect(groupByDue([], NOW)).toEqual([]);
  });
});

describe("quick add helpers", () => {
  const text = "Gửi báo giá mai 15h !cao #demo";
  const tokens = [
    { kind: "date" as const, start: 12, end: 15, text: "mai" },
    { kind: "time" as const, start: 16, end: 19, text: "15h" },
    { kind: "priority" as const, start: 20, end: 24, text: "!cao" },
    { kind: "tag" as const, start: 25, end: 30, text: "#demo" },
  ];
  it("takes the recognised phrases out of the name", () => {
    expect(nameWithout(text, tokens, new Set())).toBe("Gửi báo giá");
  });
  it("keeps the text of a dismissed kind in the name", () => {
    expect(nameWithout(text, tokens, new Set(["date", "time"]))).toBe("Gửi báo giá mai 15h");
    expect(nameWithout(text, tokens, new Set(["tag:demo"]))).toBe("Gửi báo giá #demo");
  });
  it("reads a typed date", () => {
    expect(parseDateInput("5/12", "2026-12-09")).toBe("2026-12-05");
    expect(parseDateInput("31/02/2027", "2026-12-09")).toBeNull();
    expect(parseDateInput("2026-12-10", "2026-12-09")).toBe("2026-12-10");
    expect(parseDateInput("mai", "2026-12-09")).toBeNull();
  });
});

describe("texts", () => {
  it("words an estimate", () => {
    expect(estimateText(80)).toBe("1h20");
    expect(estimateText(120)).toBe("2h");
    expect(estimateText(45)).toBe("45p");
    expect(estimateText(null)).toBe("");
  });
  it("words a recurrence", () => {
    expect(recurrenceText({ freq: "day", interval: 1 })).toBe("Hằng ngày");
    expect(recurrenceText({ freq: "week", interval: 2, weekdays: [1, 3] })).toBe("Mỗi 2 tuần vào T2, T4");
    expect(recurrenceText({ freq: "month", interval: 1, month_mode: "day", month_day: 5 })).toBe("Ngày 5 mỗi tháng");
    expect(recurrenceText({ freq: "month", interval: 1, month_mode: "nth_weekday", nth: 1, weekday: 1 })).toBe("T2 đầu tiên mỗi tháng");
    expect(recurrenceText({ freq: "weekday", interval: 1 })).toBe("Mỗi ngày làm việc");
  });
});

describe("grouping by deal", () => {
  const names = new Map([["a", "Công ty Bình"], ["b", "An Phát"]]);
  it("groups by row, deals in name order, tasks in the given order, tasks without a row left out", () => {
    const rows = [{ id: 1, row_id: "a" }, { id: 2, row_id: "b" }, { id: 3, row_id: "a" }, { id: 4, row_id: null }, { id: 5, row_id: "c" }];
    const g = groupByDeal(rows, names);
    expect(g.map((x) => [x.key, x.label, x.rows.map((r) => r.id)])).toEqual([["b", "An Phát", [2]], ["a", "Công ty Bình", [1, 3]], ["c", "Deal", [5]]]);
  });
});
