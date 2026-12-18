import { describe, expect, it } from "vitest";
import { decideResize, vnInstant } from "../src/pages/workhub/list-views/drag-rules";
import { resizedEnd } from "../src/pages/calendar/calendar-model";
import { checkHours, checkRange, checkShifts, isWorkloadKey, moveItem } from "../src/pages/workhub/workload/settings-model";
import { checkQuiet } from "../src/pages/notify/quiet-model";
import { dayLabel, dayTone, heatTone, fillText, hoursText, inLunch, dayNote, overText, privateText, stillSuggested, stripDates, stuckText, suggestionText } from "../src/pages/workhub/workload/workload-model";

const LUNCH = { start: "12:00", end: "13:30" };
const SHIFT = { start: "08:30", end: "18:00" };

describe("workload strip", () => {
  it("shows hours and the tone of a day", () => {
    expect(hoursText(0)).toBe("0");
    expect(hoursText(90)).toBe("1h30");
    expect(hoursText(45)).toBe("45p");
    expect(fillText({ planned_min: 360, capacity_min: 480 })).toBe("6h/8h");
    expect(dayTone({ working: false, overloaded: false, fill_pct: 0 })).toBe("off");
    expect(dayTone({ working: true, overloaded: true, fill_pct: 100 })).toBe("over");
    expect(dayTone({ working: true, overloaded: false, fill_pct: 92 })).toBe("busy");
    expect(dayTone({ working: true, overloaded: false, fill_pct: 40 })).toBe("ok");
    expect(overText({ overloaded: true, over_min: 90 })).toBe("Vượt 1h30");
    expect(dayNote({ overloaded: true, over_min: 90, free_min: 0 }, 480)).toEqual({ text: "Vượt 1h30", over: true });
    expect(dayNote({ overloaded: false, over_min: 0, free_min: 180 }, 480)).toEqual({ text: "Còn 3h", over: false });
    expect(dayNote({ overloaded: false, over_min: 0, free_min: 0 }, 480)).toEqual({ text: "Đủ 8h", over: false });
    expect(overText({ overloaded: false, over_min: 0 })).toBe("");
    expect(privateText(120)).toBe("Việc riêng: 2h");
    expect(privateText(0)).toBe("");
  });
  it("labels days and lists 14 dates", () => {
    expect(dayLabel("2026-12-11")).toEqual({ weekday: expect.any(String), dm: "11/12" });
    const d = stripDates("2026-12-28");
    expect(d).toHaveLength(14);
    expect(d[0]).toBe("2026-12-28");
    expect(d[4]).toBe("2027-01-01");
  });
});

describe("suggested moves", () => {
  it("a suggestion is written only when a fresh read still has the same one (same task, day and hour)", () => {
    const s = { task_id: "t", name: "A", from_date: "2026-12-18", to_date: "2026-12-21", minutes: 60, plan_start: "2026-12-21T09:00:00+07:00", plan_end: "2026-12-21T10:00:00+07:00" };
    const fresh = (x: typeof s[]) => ({ suggestions: x }) as unknown as Parameters<typeof stillSuggested>[0];
    expect(stillSuggested(fresh([s]), s)).toBe(true);
    expect(stillSuggested(fresh([]), s)).toBe(false);
    expect(stillSuggested(fresh([{ ...s, plan_start: "2026-12-21T09:30:00+07:00" }]), s)).toBe(false);
  });
  it("one line per move: hours, the days and the hour the server chose", () => {
    expect(suggestionText({ task_id: "t", name: "A", from_date: "2026-12-18", to_date: "2026-12-21", minutes: 60, plan_start: "2026-12-21T09:00:00+07:00", plan_end: "2026-12-21T10:00:00+07:00" })).toBe("1h · T6 18/12 → T2 21/12, 09:00-10:00");
  });
  it("one line per over day that cannot be moved all the way", () => {
    expect(stuckText({ date: "2026-12-18", over_min: 90, reason: "none", meeting_min: 0 })).toBe("T6 18/12 vượt 1h30, không có việc nào dời được mà vẫn kịp hạn");
    expect(stuckText({ date: "2026-12-18", over_min: 30, reason: "partial", meeting_min: 0 })).toBe("T6 18/12: dời xong vẫn vượt 30p");
    expect(stuckText({ date: "2026-12-18", over_min: 60, reason: "meetings", meeting_min: 540 })).toBe("T6 18/12: riêng họp đã 9h");
  });
});

describe("lunch block", () => {
  it("locks the minutes of lunch only", () => {
    expect(inLunch(11 * 60 + 59, LUNCH)).toBe(false);
    expect(inLunch(12 * 60, LUNCH)).toBe(true);
    expect(inLunch(13 * 60 + 29, LUNCH)).toBe(true);
    expect(inLunch(13 * 60 + 30, LUNCH)).toBe(false);
  });
});

describe("stretching a block", () => {
  const base = { status: "todo", kind: "task" as const, due_date: "2026-12-20", due_at: null, plan_start: "2026-12-14T09:00:00+07:00", plan_end: "2026-12-14T10:00:00+07:00", estimate_min: null, assigner_id: "giver", assignee_id: "me" };
  it("snaps the end to 15 minutes and keeps it after the start", () => {
    expect(resizedEnd(540, 600, 26, 52)).toBe(630); // +30 minutes
    expect(resizedEnd(540, 600, -500, 52)).toBe(555); // never under 15 minutes
    expect(resizedEnd(1380, 1430, 500, 52)).toBe(1440); // never past the day
  });
  it("only changes the plan when the deadline is not passed", () => {
    expect(decideResize(base, "2026-12-14", 11 * 60, "me")).toEqual({ kind: "plan", plan_start: new Date(base.plan_start).toISOString(), plan_end: vnInstant("2026-12-14", 660) });
    // the time of a list row may come as "2026-12-14 09:00:00+07": the write still gets an ISO instant
    expect(decideResize({ ...base, plan_start: "2026-12-14 09:00:00+07" }, "2026-12-14", 11 * 60, "me")).toMatchObject({ kind: "plan", plan_start: "2026-12-14T02:00:00.000Z" });
    expect(decideResize(base, "2026-12-14", 10 * 60, "me")).toEqual({ kind: "none" });
  });
  it("refuses a closed task and one with no plan", () => {
    expect(decideResize({ ...base, status: "done" }, "2026-12-14", 660, "me").kind).toBe("deny");
    expect(decideResize({ ...base, plan_start: null, plan_end: null }, "2026-12-14", 660, "me").kind).toBe("deny");
  });
  it("lengthening a block planned past the deadline follows the deadline rule", () => {
    const late = { ...base, due_date: "2026-12-10" };
    expect(decideResize(late, "2026-12-14", 660, "giver").kind).toBe("set_due");
    expect(decideResize(late, "2026-12-14", 660, "me").kind).toBe("request_due");
    expect(decideResize(late, "2026-12-14", 660, "other").kind).toBe("deny");
    // shortening is only the plan
    expect(decideResize(late, "2026-12-14", 9 * 60 + 30, "me").kind).toBe("plan");
  });
});

describe("settings of the Workload", () => {
  it("recognises the keys and moves rows", () => {
    expect(isWorkloadKey("workload.params")).toBe(true);
    expect(isWorkloadKey("audit.retention_days")).toBe(false);
    expect(moveItem([1, 2, 3], 1, -1)).toEqual([2, 1, 3]);
    expect(moveItem([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
    expect(moveItem([1, 2, 3], 2, 1)).toEqual([1, 2, 3]);
  });
  it("checks ranges, shifts and the table of hours", () => {
    expect(checkRange({ start: "12:00", end: "13:30" }, "Nghỉ trưa")).toBeNull();
    expect(checkRange({ start: "13:30", end: "12:00" }, "Nghỉ trưa")).toContain("sau");
    expect(checkRange({ start: "", end: "12:00" }, "Ca 1")).toContain("Ca 1");
    expect(checkShifts([{ start: "08:00", end: "17:30" }, { start: "08:00", end: "17:30" }])).toContain("giống");
    expect(checkHours([{ name: "", kind: "any", keywords: [], tags: [], minutes: 5 }])).toContain("tên");
    expect(checkHours([{ name: "A", kind: "any", keywords: [], tags: [], minutes: 0 }])).toContain("phút");
    expect(checkHours([{ name: "A", kind: "any", keywords: [], tags: [], minutes: 30 }])).toBeNull();
  });
  it("checks the quiet hours", () => {
    expect(checkQuiet({ enabled: true, from: "21:00", to: "07:30", days: [0] })).toBeNull();
    expect(checkQuiet({ enabled: true, from: "", to: "07:30", days: [] })).not.toBeNull();
  });
});

describe("staff heat map", () => {
  const d = (planned_minutes: number, capacity_minutes: number, overloaded = false) => ({ planned_minutes, capacity_minutes, overloaded });
  it("colours by planned against capacity: up to 80% green, up to 100% yellow, over red, nothing to plan grey", () => {
    expect(heatTone(d(0, 0))).toBe("off");
    expect(heatTone(d(0, 480))).toBe("ok");
    expect(heatTone(d(384, 480))).toBe("ok");
    expect(heatTone(d(385, 480))).toBe("busy");
    expect(heatTone(d(480, 480))).toBe("busy");
    expect(heatTone(d(481, 480))).toBe("over");
    expect(heatTone(d(60, 0))).toBe("over");
    expect(heatTone(d(470, 480, true))).toBe("over");
  });
});
