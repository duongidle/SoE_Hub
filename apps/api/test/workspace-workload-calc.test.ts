import { describe, expect, it } from "vitest";
import { addDays, blockMinutesOnDay, dayCapacity, defaultMinutes, isoDow, median, nameEstimateMin, overMin, placeTasks, remainingMin, stripEstimate, suggestMoves } from "../src/modules/workspace/workload-calc";
import { WORKLOAD_SETTINGS } from "../src/modules/workspace/workload-settings";
import { isQuietNow, DEFAULT_QUIET } from "../src/modules/notification/quiet-hours";

/** Stage 10N-A: the arithmetic of Workload (design module10 8.1) and the quiet hours (design module6 5.2). Pure: no database. Invented data only. */
const D = WORKLOAD_SETTINGS;
const lunch = D.lunch.default;
const shift = D.defaultShift.default; // 08:30-18:00
const base = { shift, lunch, params: { capacity_hours: 8 }, workDays: [1, 2, 3, 4, 5], holidays: [] as string[] };
const MON = "2026-12-14"; // a Monday
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`);
const early = at(addDays(MON, -3), "10:00"); // the Friday before: every day of the test is in the future

describe("dayCapacity", () => {
  it("a shift of 9.5 hours minus 1.5 hours of lunch is the 8 hours of capacity, for each of the three shifts", () => {
    for (const s of D.shifts.default) expect(dayCapacity({ ...base, shift: s, date: MON, now: early, meetings: [] })).toMatchObject({ working: true, window_min: 480, capacity_min: 480 });
  });
  it("caps at the capacity setting and not on a day off or a holiday or a weekend", () => {
    expect(dayCapacity({ ...base, params: { capacity_hours: 6 }, date: MON, now: early, meetings: [] }).capacity_min).toBe(360);
    expect(dayCapacity({ ...base, date: addDays(MON, 5), now: early, meetings: [] })).toMatchObject({ working: false, capacity_min: 0 });
    expect(dayCapacity({ ...base, holidays: [MON], date: MON, now: early, meetings: [] })).toMatchObject({ working: false, capacity_min: 0 });
    expect(dayCapacity({ ...base, workDays: [1, 2, 3, 4, 5, 6], date: addDays(MON, 5), now: early, meetings: [] }).capacity_min).toBe(480);
  });
  it("elapsed_min: today the part of the capacity already gone, 0 on any other day (the chart draws it as \"Đã qua\")", () => {
    expect(dayCapacity({ ...base, date: MON, now: at(MON, "10:30"), meetings: [] })).toMatchObject({ capacity_min: 360, elapsed_min: 120 });
    expect(dayCapacity({ ...base, date: MON, now: at(MON, "12:30"), meetings: [] }).elapsed_min).toBe(210);
    expect(dayCapacity({ ...base, date: MON, now: at(MON, "19:00"), meetings: [] }).elapsed_min).toBe(480);
    expect(dayCapacity({ ...base, date: MON, now: early, meetings: [] }).elapsed_min).toBe(0);
  });
  it("available_min = min(hours of the shift still to come, capacity hours); the cases A-G of the 18/12 review: meetings never change it, over/free keep their own rules", () => {
    const FRI = "2026-12-18";
    const mk = (date: string, now: Date, ms: [string, string][], planned: number, cap = 8) => {
      const c = dayCapacity({ ...base, params: { capacity_hours: cap }, date, now, meetings: ms.map(([a, b]) => ({ start: at(date, a), end: at(date, b) })) });
      return { ...c, over: overMin(planned, c.capacity_min, 15), free: Math.max(0, c.capacity_min - planned) };
    };
    const now = at(FRI, "15:00");
    // A: 15:00, meeting 16-17, 120 of work: the day has 180, nothing over, nothing free
    expect(mk(FRI, now, [["16:00", "17:00"]], 120)).toMatchObject({ available_min: 180, meeting_min: 60, capacity_min: 120, elapsed_min: 300, over: 0, free: 0 });
    // B: 130 of work: the 15-minute margin keeps "over" at 0 (the chart may rise 10 minutes over the line and still say "Vừa đủ")
    expect(mk(FRI, now, [["16:00", "17:00"]], 130)).toMatchObject({ available_min: 180, over: 0, free: 0 });
    // C: a meeting already over does not count; D: one in progress counts from now
    expect(mk(FRI, now, [["09:00", "10:00"]], 60)).toMatchObject({ available_min: 180, meeting_min: 0, free: 120 });
    expect(mk(FRI, now, [["14:00", "16:00"]], 60)).toMatchObject({ available_min: 180, meeting_min: 60, free: 60 });
    // E: capacity hours 6, a meeting of the whole shift: the day has 360, the meeting stays 480 (not cut), "over" is the work that has no room
    expect(mk("2026-12-21", now, [["08:30", "18:00"]], 60, 6)).toMatchObject({ available_min: 360, meeting_min: 480, capacity_min: 0, over: 60 });
    // F: another day: 8h, G: after the shift: 0 hours; a day off: 0
    expect(mk("2026-12-21", now, [["10:00", "11:00"]], 180)).toMatchObject({ available_min: 480, capacity_min: 420, free: 240 });
    expect(mk(FRI, at(FRI, "18:30"), [], 0)).toMatchObject({ available_min: 0, elapsed_min: 480 });
    expect(dayCapacity({ ...base, date: addDays(MON, 5), now: early, meetings: [] }).available_min).toBe(0);
  });
  it("the column adds up: the hours gone + the meetings + what is left to plan = the capacity of the day, at any hour of today", () => {
    for (const s of D.shifts.default) {
      for (const hhmm of ["08:00", "09:10", "11:59", "12:30", "13:45", "17:20", "18:30"]) {
        const meetings = [{ start: at(MON, "14:00"), end: at(MON, "15:00") }, { start: at(MON, "07:00"), end: at(MON, "07:45") }]; // the second is before the shift
        const cap = dayCapacity({ ...base, shift: s, date: MON, now: at(MON, hhmm), meetings });
        if (cap.window_min > 0) expect(cap.elapsed_min + cap.meeting_min + cap.capacity_min).toBe(480);
        else expect(cap.elapsed_min).toBe(480);
      }
    }
  });
  it("today only counts the hours still to come (lunch is not counted, after the shift nothing is left)", () => {
    expect(dayCapacity({ ...base, date: MON, now: at(MON, "10:30"), meetings: [] }).capacity_min).toBe(480 - 120);
    expect(dayCapacity({ ...base, date: MON, now: at(MON, "12:30"), meetings: [] }).capacity_min).toBe(270); // 13:30-18:00
    expect(dayCapacity({ ...base, date: MON, now: at(MON, "17:00"), meetings: [] }).capacity_min).toBe(60);
    expect(dayCapacity({ ...base, date: MON, now: at(MON, "19:00"), meetings: [] }).capacity_min).toBe(0);
    expect(dayCapacity({ ...base, date: MON, now: at(addDays(MON, 1), "09:00"), meetings: [] }).working).toBe(false); // a past day
  });
  it("meetings come off the capacity; two at the same time count once; lunch and hours outside the shift do not count", () => {
    const m = (a: string, b: string) => ({ start: at(MON, a), end: at(MON, b) });
    expect(dayCapacity({ ...base, date: MON, now: early, meetings: [m("14:00", "15:30")] })).toMatchObject({ meeting_min: 90, capacity_min: 390 });
    expect(dayCapacity({ ...base, date: MON, now: early, meetings: [m("14:00", "15:00"), m("14:30", "16:00")] }).meeting_min).toBe(120);
    expect(dayCapacity({ ...base, date: MON, now: early, meetings: [m("11:00", "14:00")] }).meeting_min).toBe(60 + 30); // 11-12 and 13:30-14
    expect(dayCapacity({ ...base, date: MON, now: early, meetings: [m("19:00", "20:00"), m("12:00", "13:30")] }).meeting_min).toBe(0);
  });
  it("overload is past the capacity by MORE than the margin (0.25 hour)", () => {
    expect(overMin(495, 480, 15)).toBe(0);
    expect(overMin(496, 480, 15)).toBe(16);
  });
});

describe("the hours of a task", () => {
  it("tier 1: the hours typed at the end of the name", () => {
    expect(nameEstimateMin("Báo giá 1h30")).toBe(90);
    expect(nameEstimateMin("Gọi khách ~45p")).toBe(45);
    expect(nameEstimateMin("Soạn hợp đồng 30 phút")).toBe(30);
    expect(nameEstimateMin("Viết bài ~2h")).toBe(120);
    expect(nameEstimateMin("Họp lúc 15h")).toBeNull(); // a time, not hours
    expect(nameEstimateMin("Việc 15h30")).toBeNull();
    expect(stripEstimate("Báo giá  1h30")).toBe("bao gia");
  });
  it("tier 3: a row with words or a tag wins in table order; then the row of meetings; then the list; then 'Việc khác'", () => {
    const r = D.hours.default;
    const t = { kind: "task" as const, name: "Chuẩn bị tài liệu", tags: [] as string[], listDefault: null as number | null };
    expect(defaultMinutes(r, t)).toMatchObject({ minutes: 30, rule: "Việc khác" });
    expect(defaultMinutes(r, { ...t, listDefault: 45 })).toMatchObject({ minutes: 45, rule: "list" });
    expect(defaultMinutes(r, { ...t, name: "SETUP máy chủ", listDefault: 45 })).toMatchObject({ minutes: 420 }); // a word beats the list
    expect(defaultMinutes(r, { ...t, name: "Dựng môi trường", tags: ["setup"], listDefault: 45 })).toMatchObject({ minutes: 420 }); // a tag too
    expect(defaultMinutes(r, { ...t, kind: "meeting", name: "Họp khách", listDefault: 45 })).toMatchObject({ minutes: 120 }); // a meeting ignores the list
    expect(defaultMinutes(r, { ...t, kind: "meeting", name: "Catch up đầu tuần" })).toMatchObject({ minutes: 30 });
    expect(defaultMinutes(r, { ...t, kind: "meeting", name: "Họp", tags: ["catchup"] })).toMatchObject({ minutes: 30 });
    // the first row that fits wins when two fit
    const two = [{ name: "a", kind: "any" as const, keywords: ["gấp"], tags: [], minutes: 10 }, { name: "b", kind: "any" as const, keywords: ["gap"], tags: [], minutes: 20 }, ...r];
    expect(defaultMinutes(two, { ...t, name: "Việc GẤP" }).minutes).toBe(10);
  });
  it("only what is left is planned: the Focus done comes off; past the hours and still open it is 15 minutes", () => {
    expect(remainingMin(60, 20 * 60, 15)).toBe(40);
    expect(remainingMin(30, 45 * 60, 15)).toBe(15);
    expect(remainingMin(30, 30 * 60, 15)).toBe(15);
  });
  it("median", () => {
    expect(median([5400, 3600, 7200])).toBe(5400);
    expect(median([60, 120])).toBe(90);
    expect(median([])).toBeNull();
  });
});

describe("placing the tasks and the suggestions", () => {
  const days = Array.from({ length: 7 }, (_, k) => addDays(MON, k)); // Mon..Sun
  const working = (d: string) => isoDow(d) <= 5;
  it("a big task is spread BACK from its deadline over working days, at most 4 hours a day; a weekend deadline starts on Friday", () => {
    const s = placeTasks([{ id: "a", due: addDays(MON, 4), minutes: 600, block: null }], days, working, 240, lunch);
    expect(s.map((x) => [x.date, x.minutes])).toEqual([[addDays(MON, 4), 240], [addDays(MON, 3), 240], [addDays(MON, 2), 120]]);
    const w = placeTasks([{ id: "b", due: addDays(MON, 6), minutes: 100, block: null }], days, working, 240, lunch);
    expect(w).toEqual([{ taskId: "b", date: addDays(MON, 4), minutes: 100, fixed: false }]);
  });
  it("an overdue task, or hours that would fall before the range, go to the first working day of the range", () => {
    expect(placeTasks([{ id: "a", due: addDays(MON, -10), minutes: 50, block: null }], days, working, 240, lunch)).toEqual([{ taskId: "a", date: MON, minutes: 50, fixed: false }]);
    const s = placeTasks([{ id: "a", due: MON, minutes: 500, block: null }], days, working, 240, lunch);
    expect(s.map((x) => [x.date, x.minutes])).toEqual([[MON, 240], [MON, 260]]);
  });
  it("a task with a block of 'Lịch làm' is counted in that block (lunch out), never spread", () => {
    const block = { start: at(MON, "11:00"), end: at(MON, "14:00") };
    expect(blockMinutesOnDay(block, MON, lunch)).toBe(90);
    expect(placeTasks([{ id: "p", due: addDays(MON, 4), minutes: 999, block }], days, working, 240, lunch)).toEqual([{ taskId: "p", date: MON, minutes: 90, fixed: true }]);
  });
  it("suggestions: the biggest piece first, to the EARLIEST day with room, never after the deadline; none when no day has room", () => {
    const load = [{ date: "d1", capacity_min: 480, planned_min: 100 }, { date: "d2", capacity_min: 480, planned_min: 480 }, { date: "d3", capacity_min: 480, planned_min: 700 }];
    const segs = [
      { taskId: "big", date: "d3", minutes: 240, fixed: false, due: "d3", movable: true },
      { taskId: "small", date: "d3", minutes: 100, fixed: false, due: "d3", movable: true },
      { taskId: "fixed", date: "d3", minutes: 360, fixed: true, due: "d3", movable: true },
    ];
    // 700 - 480 = 220 over: "big" (240) moves to d1 and that is enough
    expect(suggestMoves(load, segs, 15)).toEqual([{ task_id: "big", from_date: "d3", to_date: "d1", minutes: 240 }]);
    // a deadline before any day with room: no place
    const late = [{ taskId: "x", date: "d3", minutes: 240, fixed: false, due: "d0", movable: true }];
    expect(suggestMoves(load, late, 15)).toEqual([{ task_id: "x", from_date: "d3", to_date: null, minutes: 240 }]);
  });
});

describe("quiet hours", () => {
  const at2 = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+07:00`);
  const WED = "2026-12-16";
  it("the default is 21:00-07:30 and all of Sunday (crossing midnight)", () => {
    expect(isQuietNow(DEFAULT_QUIET, at2(WED, "10:00"))).toBe(false);
    expect(isQuietNow(DEFAULT_QUIET, at2(WED, "21:00"))).toBe(true);
    expect(isQuietNow(DEFAULT_QUIET, at2(WED, "23:59"))).toBe(true);
    expect(isQuietNow(DEFAULT_QUIET, at2("2026-12-17", "07:29"))).toBe(true);
    expect(isQuietNow(DEFAULT_QUIET, at2("2026-12-17", "07:30"))).toBe(false);
    expect(isQuietNow(DEFAULT_QUIET, at2("2026-12-20", "12:00"))).toBe(true); // Sunday
  });
  it("own hours, own days off, and off", () => {
    const mine = { enabled: true, from: "12:00", to: "13:30", days: [6] };
    expect(isQuietNow(mine, at2(WED, "12:30"))).toBe(true);
    expect(isQuietNow(mine, at2(WED, "22:00"))).toBe(false);
    expect(isQuietNow(mine, at2("2026-12-19", "09:00"))).toBe(true); // Saturday, a whole day
    expect(isQuietNow({ ...mine, enabled: false }, at2(WED, "12:30"))).toBe(false);
    expect(isQuietNow({ enabled: true, from: "08:00", to: "08:00", days: [] }, at2(WED, "08:00"))).toBe(false);
  });
});
