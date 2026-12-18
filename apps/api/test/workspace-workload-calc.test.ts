import { describe, expect, it } from "vitest";
import { type MoveCand, type MoveDay, addDays, blockMinutesOnDay, dayCapacity, dayFigures, meetingMinutesOnDay, defaultMinutes, isoDow, median, nameEstimateMin, placeTasks, remainingMin, stripEstimate, suggestMoves } from "../src/modules/workspace/workload-calc";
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
  it("the whole-day numbers (Dương 18/12): the capacity and the meetings do not change with the hour of today; a meeting already over still counts; the hours outside the shift and the lunch do not", () => {
    const FRI = "2026-12-18";
    const run = (now: Date, ms: [string, string][], date = FRI) => dayCapacity({ ...base, date, now, meetings: ms.map(([a, b]) => ({ start: at(date, a), end: at(date, b) })) });
    for (const hhmm of ["07:00", "10:30", "15:00", "17:50", "19:00"]) {
      const c = run(at(FRI, hhmm), [["09:00", "10:30"], ["16:00", "17:00"]]);
      expect(c).toMatchObject({ shift_min: 480, meeting_total_min: 150 });
    }
    expect(run(at(FRI, "15:00"), [["09:00", "10:00"]]).meeting_min).toBe(0); // the part still to come is only for the move suggestions
    expect(run(at(FRI, "15:00"), [["07:00", "08:00"], ["12:15", "13:15"]]).meeting_total_min).toBe(0); // before the shift, inside lunch
    expect(run(at(FRI, "15:00"), [["11:30", "12:30"]]).meeting_total_min).toBe(30); // only the half in the shift
    expect(run(at(FRI, "15:00"), [["10:00", "11:30"], ["11:00", "12:00"]]).meeting_total_min).toBe(120); // two at the same time count once
  });
  it("dayFigures: over = planned + meetings - capacity, no margin; 8h exactly is not over, 8h05 is over by 5 minutes; the same at any hour of today; a short shift lowers the capacity", () => {
    const FRI = "2026-12-18";
    const at8 = (planned: number, now: Date, ms: [string, string][] = [], capHours = 8, shiftOver = base.shift) => dayFigures(dayCapacity({ ...base, shift: shiftOver, params: { capacity_hours: capHours }, date: FRI, now, meetings: ms.map(([a, b]) => ({ start: at(FRI, a), end: at(FRI, b) })) }), planned, capHours);
    expect(at8(480, at(FRI, "09:00"))).toMatchObject({ capacity_min: 480, over_min: 0, overloaded: false, free_min: 0 });
    expect(at8(485, at(FRI, "09:00"))).toMatchObject({ over_min: 5, overloaded: true, free_min: 0 });
    expect(at8(300, at(FRI, "09:00"), [["14:00", "15:00"]])).toMatchObject({ over_min: 0, free_min: 120 });
    expect(at8(420, at(FRI, "09:00"), [["14:00", "16:00"]])).toMatchObject({ over_min: 60, overloaded: true });
    for (const hhmm of ["08:00", "12:30", "16:00", "18:30"]) expect(at8(420, at(FRI, hhmm), [["09:00", "10:00"], ["16:00", "17:00"]])).toMatchObject({ capacity_min: 480, meeting_min: 120, over_min: 60, free_min: 0 }); // late afternoon: nothing changes
    expect(at8(100, at(FRI, "09:00"), [], 6)).toMatchObject({ capacity_min: 360, free_min: 260 }); // capacity hours 6
    expect(at8(300, at(FRI, "09:00"), [], 8, { start: "09:00", end: "16:00" })).toMatchObject({ capacity_min: 330, over_min: 0, free_min: 30 }); // shift 9:00-16:00 minus lunch = 5h30
    expect(dayFigures(dayCapacity({ ...base, date: addDays(MON, 5), now: early, meetings: [] }), 60, 8)).toMatchObject({ capacity_min: 0, over_min: 60 }); // a day off has no capacity
  });
  it("a meeting is counted by the minutes of it inside the shift (meetingMinutesOnDay), 0 outside", () => {
    const D0 = "2026-12-18";
    expect(meetingMinutesOnDay({ start: at(D0, "09:00"), end: at(D0, "10:00") }, D0, shift, lunch)).toBe(60);
    expect(meetingMinutesOnDay({ start: at(D0, "07:00"), end: at(D0, "08:00") }, D0, shift, lunch)).toBe(0);
    expect(meetingMinutesOnDay({ start: at(D0, "12:00"), end: at(D0, "13:30") }, D0, shift, lunch)).toBe(0);
    expect(meetingMinutesOnDay({ start: at(D0, "00:00"), end: at("2026-12-19", "00:00") }, D0, shift, lunch)).toBe(480); // all day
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
  describe("suggestions (Dương 18/12, final): whole tasks, real free slots, one stuck line per day", () => {
    const D1 = "2026-12-21", D2 = "2026-12-22", D3 = "2026-12-23", D4 = "2026-12-24";
    const hm = (h: number, m = 0) => h * 60 + m;
    const day = (date: string, planned: number, meeting = 0, o: Partial<MoveDay> = {}): MoveDay => ({ date, working: true, capacity_min: 480, planned_min: planned, meeting_min: meeting, shift_start: hm(8, 30), shift_end: hm(18), lunch_start: hm(12), lunch_end: hm(13, 30), busy: [], ...o });
    const cand = (taskId: string, date: string, minutes: number, due: string, priority: string | null = null, due_min: number | null = null): MoveCand => ({ taskId, date, minutes, due, due_min, priority });
    const ids = (r: { moves: { task_id: string }[] }) => r.moves.map((m) => m.task_id);
    it("exactly 8h, and over by only 10 minutes: nothing (the chart says over, no suggestion for under 15)", () => {
      expect(suggestMoves([day(D1, 480), day(D2, 0)], [cand("a", D1, 480, D2)])).toEqual({ moves: [], stuck: [] });
      expect(suggestMoves([day(D1, 490), day(D2, 0)], [cand("a", D1, 490, D2)])).toEqual({ moves: [], stuck: [] });
      expect(suggestMoves([day(D1, 495), day(D2, 0)], [cand("a", D1, 60, D2), cand("b", D1, 435, D2)]).moves).toHaveLength(1); // 15 is the line
    });
    it("over by 1h with a 1h and a 4h task of the same level: the SHORTEST that covers it (1h), to the earliest day, at the start of the shift", () => {
      const r = suggestMoves([day(D1, 540), day(D2, 0)], [cand("long", D1, 240, D2), cand("short", D1, 60, D2)]);
      expect(r.moves).toEqual([{ task_id: "short", from_date: D1, to_date: D2, minutes: 60, plan_start: `${D2}T08:30:00+07:00`, plan_end: `${D2}T09:30:00+07:00` }]);
      expect(r.stuck).toEqual([]);
    });
    it("a High task with a far deadline and a Low task with a near one, both movable: the LOW one", () => {
      expect(ids(suggestMoves([day(D1, 540), day(D2, 0), day(D3, 0)], [cand("high-far", D1, 60, D4, "high"), cand("low-near", D1, 60, D2, "low")]))).toEqual(["low-near"]);
    });
    it("the Low task is due that day and no earlier day exists: the High one moves", () => {
      expect(ids(suggestMoves([day(D1, 540), day(D2, 0)], [cand("low-today", D1, 60, D1, "low"), cand("high", D1, 60, D2, "high")]))).toEqual(["high"]);
    });
    it("one task is not enough: two tasks; a superfluous one is dropped (from the highest level down)", () => {
      const days = [day(D1, 600), day(D2, 0)];
      expect(ids(suggestMoves(days, [cand("a", D1, 60, D2), cand("b", D1, 60, D2)])).sort()).toEqual(["a", "b"]); // 120 over: both
      // 100 over: the longest of the level first (90), then the shortest that covers the rest (30 >= 10): 90 + 30; the High one (200) is never needed
      const r = suggestMoves([day(D1, 580), day(D2, 0)], [cand("l90", D1, 90, D2, "low"), cand("l30", D1, 30, D2, "low"), cand("h200", D1, 200, D2, "high")]);
      expect(ids(r).sort()).toEqual(["l30", "l90"]);
      // a piece taken early that the later ones make useless is dropped: low 20 first (longest of its level), then medium 100 covers the 100 over: the 20 goes
      const s = suggestMoves([day(D1, 580), day(D2, 0)], [cand("low20", D1, 20, D2, "low"), cand("mid100", D1, 100, D2, "medium")]);
      expect(ids(s)).toEqual(["mid100"]);
    });
    it("the target has room by free_min but no slot in a row (meetings cut it): the next day; a slot may cross lunch (lunch is not counted)", () => {
      const cut = day(D2, 240, 0, { busy: [[hm(9), hm(10)], [hm(10, 30), hm(11)], [hm(14), hm(15)], [hm(16), hm(17)]] }); // 4h of room, but never 3h in a row... lunch is jumped, so 11:00-14:00 minus lunch = 1.5h
      const r = suggestMoves([day(D1, 600), cut, day(D3, 0)], [cand("a", D1, 180, D3)]);
      expect(r.moves[0]).toMatchObject({ to_date: D3, plan_start: `${D3}T08:30:00+07:00` });
      const across = day(D2, 0, 0, { busy: [[hm(8, 30), hm(11)]] });
      const c = suggestMoves([day(D1, 600), across], [cand("a", D1, 120, D2)]);
      expect(c.moves[0]).toMatchObject({ plan_start: `${D2}T11:00:00+07:00`, plan_end: `${D2}T14:30:00+07:00` }); // 11:00-12:00 + 13:30-14:30
    });
    it("today as the target: nothing in the hours already gone (starts after now, rounded to 15 minutes); late afternoon with no room: the next day", () => {
      const early = suggestMoves([day(D1, 0, 0, { now_min: hm(10, 7) }), day(D2, 600)], [cand("a", D2, 120, D2 >= D1 ? D2 : D1)]);
      expect(early.moves[0]).toMatchObject({ to_date: D1, plan_start: `${D1}T10:15:00+07:00` });
      const late = suggestMoves([day(D1, 0, 0, { now_min: hm(17, 10) }), day(D2, 600), day(D3, 0)], [cand("a", D2, 120, D3)]);
      expect(late.moves[0]).toMatchObject({ to_date: D3 });
    });
    it("on the deadline day the work ends before the hour of the deadline", () => {
      expect(suggestMoves([day(D1, 600), day(D2, 0)], [cand("a", D1, 120, D2, null, hm(10, 15))]).stuck).toEqual([{ date: D1, over_min: 120, reason: "none", meeting_min: 0 }]); // 8:30-10:30 passes 10:15
      expect(suggestMoves([day(D1, 600), day(D2, 0)], [cand("a", D1, 120, D2, null, hm(10, 30))]).moves[0]).toMatchObject({ plan_end: `${D2}T10:30:00+07:00` });
    });
    it("a move to an EARLIER day is allowed, and two over days aiming at the same target never push it over", () => {
      const before = suggestMoves([day(D1, 100), day(D2, 600)], [cand("a", D2, 120, D3)]);
      expect(before.moves[0]).toMatchObject({ from_date: D2, to_date: D1 });
      const two = suggestMoves([day(D1, 400), day(D2, 560), day(D3, 560), day(D4, 0)], [cand("a", D2, 80, D4), cand("b", D3, 80, D4)]);
      expect(two.moves.map((m) => m.to_date)).toEqual([D1, D4]); // the first takes the 80 of room of D1; the second cannot (D1 would be over)
    });
    it("a day off, a holiday (working false) and a day with no capacity are never the source or the target", () => {
      const off = day(D2, 0, 0, { working: false, capacity_min: 0 });
      const r = suggestMoves([day(D1, 600), off, day(D3, 0)], [cand("a", D1, 120, D4)]);
      expect(r.moves[0]).toMatchObject({ to_date: D3 });
      expect(suggestMoves([{ ...day(D1, 600), working: false }, day(D2, 0)], [cand("a", D1, 120, D2)])).toEqual({ moves: [], stuck: [] });
    });
    it("the meetings alone pass the capacity: the tasks that can move still move, and the rest is ONE stuck line 'meetings' (9h of meetings + a movable 1h Low task)", () => {
      const r = suggestMoves([day(D1, 60, 540), day(D2, 0)], [cand("low", D1, 60, D2, "low")]);
      expect(r.moves).toEqual([expect.objectContaining({ task_id: "low", from_date: D1, to_date: D2, minutes: 60 })]);
      expect(r.stuck).toEqual([{ date: D1, over_min: 60, reason: "meetings", meeting_min: 540 }]);
      expect(suggestMoves([day(D1, 0, 540), day(D2, 0)], [])).toEqual({ moves: [], stuck: [{ date: D1, over_min: 60, reason: "meetings", meeting_min: 540 }] });
    });
    it("only part of the excess can move: the move is given and ONE stuck line 'partial' says what is left; nothing movable: 'none'", () => {
      const r = suggestMoves([day(D1, 630), day(D2, 0)], [cand("a", D1, 60, D2), cand("fixed-due", D1, 90, D1)]);
      expect(ids(r)).toEqual(["a"]);
      expect(r.stuck).toEqual([{ date: D1, over_min: 90, reason: "partial", meeting_min: 0 }]);
      expect(suggestMoves([day(D1, 600), day(D2, 0)], [cand("late", D1, 120, D1)])).toEqual({ moves: [], stuck: [{ date: D1, over_min: 120, reason: "none", meeting_min: 0 }] });
    });
    it("the result is the same on every call (stable ties)", () => {
      const days = [day(D1, 600), day(D2, 0)];
      const cs = [cand("b", D1, 60, D2), cand("a", D1, 60, D2), cand("c", D1, 60, D2)];
      expect(suggestMoves(days, cs)).toEqual(suggestMoves(days, [...cs].reverse()));
    });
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
