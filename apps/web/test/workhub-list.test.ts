import { describe, expect, it } from "vitest";
import { applyOrder, decideCalendarDrop, decideStatusDrop, durationOf, minuteOf, moveInto, vnInstant } from "../src/pages/workhub/list-views/drag-rules";
import { dayBlocks, gridDays, monthGrid, parseDropId, rangeOf, slotId, stepAnchor, trayOf, weekStart } from "../src/pages/calendar/calendar-model";
import type { Task } from "../src/pages/workhub/types";

const t = (o: Partial<Task>): Task => ({ id: "t", name: "T", kind: "task", status: "todo", list_id: "l", section_id: null, parent_id: null, row_table_id: null, row_id: null, is_private: false, human_only: false, assigner_id: "giver", assignee_id: "me", priority: null, due_date: null, due_at: null, plan_start: null, plan_end: null, estimate_min: null, due_change_count: 0, completed_at: null, cancel_reason: null, approval: null, current_approver_id: null, recurrence_id: null, version: 1, created_at: "", updated_at: "", ...o });

describe("Lịch: time and dates (Vietnam)", () => {
  it("builds an instant and reads the minute back", () => {
    expect(vnInstant("2026-12-09", 540)).toBe("2026-12-09T09:00:00+07:00");
    expect(vnInstant("2026-12-09", 1500)).toBe("2026-12-10T01:00:00+07:00");
    expect(minuteOf("2026-12-09T02:30:00Z")).toBe(9 * 60 + 30);
  });
  it("takes the length of a plan, else the estimate, else one hour", () => {
    expect(durationOf({ plan_start: "2026-12-09T02:00:00Z", plan_end: "2026-12-09T03:30:00Z", estimate_min: 30 })).toBe(90);
    expect(durationOf({ plan_start: null, plan_end: null, estimate_min: 45 })).toBe(45);
    expect(durationOf({ plan_start: null, plan_end: null, estimate_min: null })).toBe(60);
  });
  it("lists the days of a week from Monday and of a month in whole weeks", () => {
    expect(weekStart("2026-12-09")).toBe("2026-12-07");
    expect(gridDays("week", "2026-12-09", 5)).toHaveLength(7);
    expect(gridDays("days", "2026-12-09", 5)).toEqual(["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
    expect(gridDays("days", "2026-12-09", 99)).toHaveLength(14);
    const m = monthGrid("2026-12-09");
    expect(m[0]![0]).toBe("2026-11-30");
    expect(m[m.length - 1]![6]).toBe("2027-01-03");
    expect(rangeOf("month", "2026-12-09", 5)).toEqual({ from: "2026-11-30", to: "2027-01-03" });
  });
  it("steps a month over a year end", () => {
    expect(stepAnchor("month", "2026-12-15", 5, 1)).toBe("2027-01-01");
    expect(stepAnchor("week", "2026-12-09", 5, -1)).toBe("2026-12-02");
  });
  it("puts overlapping plans side by side and leaves the others full width", () => {
    const a = t({ id: "a", plan_start: "2026-12-09T02:00:00Z", plan_end: "2026-12-09T03:00:00Z" }); // 09:00-10:00
    const b = t({ id: "b", plan_start: "2026-12-09T02:30:00Z", plan_end: "2026-12-09T03:30:00Z" }); // 09:30-10:30
    const c = t({ id: "c", plan_start: "2026-12-09T05:00:00Z", plan_end: "2026-12-09T06:00:00Z" }); // 12:00
    const blocks = dayBlocks([c, b, a], "2026-12-09");
    const by = Object.fromEntries(blocks.map((x) => [x.task.id, x]));
    expect([by.a!.col, by.a!.cols, by.b!.col, by.b!.cols]).toEqual([0, 2, 1, 2]);
    expect([by.c!.col, by.c!.cols]).toEqual([0, 1]);
    expect(dayBlocks([a], "2026-12-10")).toEqual([]);
  });
  it("the tray: open tasks to do with no Lịch làm, deadline or not; late first, then the nearest deadline, then none; same deadline by priority; review and closed ones out", () => {
    const rows = [
      t({ id: "none" }), t({ id: "far", due_date: "2026-12-30" }), t({ id: "late", due_date: "2026-12-01" }), t({ id: "near-low", due_date: "2026-12-10", priority: "low" }), t({ id: "near-high", due_date: "2026-12-10", priority: "high" }),
      t({ id: "planned", plan_start: "2026-12-09T02:00:00Z" }), t({ id: "done", status: "done" }), t({ id: "review", status: "review", due_date: "2026-12-05" }), t({ id: "none-high", priority: "high" }),
    ];
    expect(trayOf(rows).map((x) => x.id)).toEqual(["late", "near-high", "near-low", "far", "none-high", "none"]);
  });
  it("round-trips drop ids", () => {
    expect(parseDropId(slotId("2026-12-09", 570))).toEqual({ day: "2026-12-09", minute: 570 });
    expect(parseDropId("day|2026-12-09")).toEqual({ day: "2026-12-09", minute: null });
    expect(parseDropId("zzz")).toBeNull();
  });
});

describe("Lịch: a drop is Lịch làm or Xin dời hạn", () => {
  const due = t({ due_date: "2026-12-10" });
  it("before or on the deadline only sets Lịch làm", () => {
    expect(decideCalendarDrop(due, "2026-12-09", 600, "me")).toEqual({ kind: "plan", plan_start: "2026-12-09T10:00:00+07:00", plan_end: "2026-12-09T11:00:00+07:00" });
    expect(decideCalendarDrop(due, "2026-12-10", null, "me")).toMatchObject({ kind: "plan", plan_start: "2026-12-10T09:00:00+07:00" });
  });
  it("after the deadline the receiver asks, the giver moves it, others are refused", () => {
    expect(decideCalendarDrop(due, "2026-12-12", 600, "me")).toEqual({ kind: "request_due", date: "2026-12-12" });
    expect(decideCalendarDrop(due, "2026-12-12", 600, "giver")).toMatchObject({ kind: "set_due", due_date: "2026-12-12", plan_start: "2026-12-12T10:00:00+07:00" });
    expect(decideCalendarDrop(due, "2026-12-12", null, "giver")).toMatchObject({ kind: "set_due", plan_start: null, plan_end: null });
    expect(decideCalendarDrop(due, "2026-12-12", 600, "other").kind).toBe("deny");
  });
  it("a task without a deadline can go to any day", () => {
    expect(decideCalendarDrop(t({}), "2027-03-01", 480, "me").kind).toBe("plan");
  });
  it("a closed task is refused and a meeting needs an hour and never asks for a new deadline", () => {
    expect(decideCalendarDrop(t({ status: "done" }), "2026-12-09", 600, "me").kind).toBe("deny");
    expect(decideCalendarDrop(t({ kind: "meeting", due_date: "2026-12-10" }), "2026-12-09", null, "me").kind).toBe("deny");
    expect(decideCalendarDrop(t({ kind: "meeting", due_date: "2026-12-10" }), "2026-12-15", 600, "me").kind).toBe("plan");
  });
  it("dropping where it already is changes nothing", () => {
    expect(decideCalendarDrop(t({ plan_start: "2026-12-09T03:00:00Z", plan_end: "2026-12-09T04:00:00Z" }), "2026-12-09", 600, "me")).toEqual({ kind: "none" });
  });
});

describe("Kanban: status columns follow the flow", () => {
  it("moves between Cần làm and Đang làm", () => {
    expect(decideStatusDrop(t({ status: "todo" }), "doing", "me")).toEqual({ kind: "status", status: "doing" });
    expect(decideStatusDrop(t({ status: "doing" }), "doing", "me")).toEqual({ kind: "none" });
  });
  it("only the receiver reports done, and the server decides review or done", () => {
    expect(decideStatusDrop(t({ status: "doing" }), "done", "me")).toEqual({ kind: "complete" });
    expect(decideStatusDrop(t({ status: "doing" }), "review", "me")).toEqual({ kind: "complete" });
    expect(decideStatusDrop(t({ status: "doing" }), "done", "giver").kind).toBe("deny");
  });
  it("a task waiting for approval does not move by dragging", () => {
    expect(decideStatusDrop(t({ status: "review" }), "doing", "me").kind).toBe("deny");
    expect(decideStatusDrop(t({ status: "review" }), "done", "me").kind).toBe("deny");
  });
  it("a closed task comes back through reopen", () => {
    expect(decideStatusDrop(t({ status: "done" }), "doing", "giver")).toEqual({ kind: "reopen" });
    expect(decideStatusDrop(t({ status: "cancelled" }), "todo", "giver")).toEqual({ kind: "reopen", then: "todo" });
    expect(decideStatusDrop(t({ status: "done" }), "review", "me").kind).toBe("deny");
  });
});

describe("Danh sách: order by hand", () => {
  const rows = ["a", "b", "c", "d"].map((id) => ({ id }));
  it("puts named ids first and keeps the rest in server order", () => {
    expect(applyOrder(rows, ["c", "a"]).map((r) => r.id)).toEqual(["c", "a", "b", "d"]);
    expect(applyOrder(rows, []).map((r) => r.id)).toEqual(["a", "b", "c", "d"]);
    expect(applyOrder(rows, ["x", "d"]).map((r) => r.id)).toEqual(["d", "a", "b", "c"]);
  });
  it("moves an id before another, to the end, or in from another group", () => {
    expect(moveInto(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(moveInto(["a", "b", "c"], "a", null)).toEqual(["b", "c", "a"]);
    expect(moveInto(["a", "b"], "z", "b")).toEqual(["a", "z", "b"]);
  });
});
