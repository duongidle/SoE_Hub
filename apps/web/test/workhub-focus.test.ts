import { describe, expect, it } from "vitest";
import { breakAfter, breakLeft, clockText, hoursText, liveSec, manualProblem, parseBreak, workLeft, workOver, type FocusSession } from "../src/pages/workhub/focus/focus-model";

const s = (p: Partial<FocusSession> = {}): FocusSession => ({ id: "a", task_id: null, task_name: null, kind: "pomodoro", state: "running", started_at: "", ended_at: null, paused_at: null, paused_sec: 0, focus_sec: 100, work_min: 25, break_min: 5, note: null, server_now: "", ...p });

describe("Focus clock", () => {
  it("counts seconds since the answer only while running", () => {
    expect(liveSec(s(), 10_000, 4_000)).toBe(106);
    expect(liveSec(s({ state: "paused" }), 10_000, 4_000)).toBe(100);
    expect(liveSec(s({ state: "ended" }), 10_000, 4_000)).toBe(100);
    expect(liveSec(s(), 3_000, 4_000)).toBe(100);
  });
  it("Pomodoro counts down and ends at zero; a stopwatch never ends", () => {
    expect(workLeft(s(), 100)).toBe(25 * 60 - 100);
    expect(workOver(s(), 1499)).toBe(false);
    expect(workOver(s(), 1500)).toBe(true);
    expect(workOver(s(), 9999)).toBe(true);
    expect(workLeft(s({ kind: "stopwatch", work_min: null }), 99999)).toBeNull();
    expect(workOver(s({ kind: "stopwatch", work_min: null }), 99999)).toBe(false);
  });
  it("draws the time", () => {
    expect(clockText(1500)).toBe("25:00");
    expect(clockText(249)).toBe("04:09");
    expect(clockText(3723)).toBe("1:02:03");
    expect(clockText(-5)).toBe("00:00");
    expect(hoursText(7500)).toBe("2 giờ 05 phút");
    expect(hoursText(2700)).toBe("45 phút");
    expect(hoursText(20)).toBe("dưới 1 phút");
    expect(hoursText(0)).toBe("0 phút");
  });
  it("the break follows a Pomodoro with a break set, and counts down to the end", () => {
    expect(breakAfter({ task_id: null, task_name: null, work_min: 25, break_min: 0 }, 0)).toBeNull();
    expect(breakAfter({ task_id: null, task_name: null, work_min: null, break_min: null }, 0)).toBeNull();
    const b = breakAfter({ task_id: "t", task_name: "Việc", work_min: 25, break_min: 5 }, 1000)!;
    expect(b.until).toBe(1000 + 300_000);
    expect(breakLeft(b, 1000)).toBe(300);
    expect(breakLeft(b, 301_000)).toBe(0);
    expect(breakLeft(b, 305_000)).toBe(-4);
    expect(parseBreak(JSON.stringify(b))).toEqual(b);
    expect(parseBreak("nope")).toBeNull();
    expect(parseBreak(JSON.stringify({ until: "x" }))).toBeNull();
    expect(parseBreak(null)).toBeNull();
  });
  it("a manual session needs a start before an end", () => {
    expect(manualProblem("", "2027-01-05T10:00")).not.toBeNull();
    expect(manualProblem("2027-01-05T10:00", "2027-01-05T10:00")).not.toBeNull();
    expect(manualProblem("2027-01-05T09:00", "2027-01-05T10:00")).toBeNull();
  });
});
