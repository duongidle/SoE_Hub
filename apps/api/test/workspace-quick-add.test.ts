import { describe, expect, it } from "vitest";
import { parseQuickAdd } from "../src/modules/workspace/quick-add";
import { firstOnOrAfter, nextOccurrence, RecurrenceRule, type RecurrenceRuleT } from "../src/modules/workspace/recurrence-rule";

/** Stage 10B1: the quick-add recogniser and the recurrence arithmetic (pure). "Now" is Wednesday 2026-12-09 09:00 Vietnam time. */
const NOW = new Date("2026-12-09T02:00:00Z");
const p = (s: string, o: { keepDateText?: boolean } = {}) => parseQuickAdd(s, NOW, o);

describe("quick add: dates and times", () => {
  it.each([
    ["Gửi báo giá hnay", "2026-12-09"],
    ["Gửi báo giá hôm nay", "2026-12-09"],
    ["Gửi báo giá td", "2026-12-09"],
    ["Gửi báo giá mai", "2026-12-10"],
    ["Gửi báo giá ngày mai", "2026-12-10"],
    ["Gửi báo giá tomorrow", "2026-12-10"],
    ["Gửi báo giá ngày kia", "2026-12-11"],
    ["Gửi báo giá t6", "2026-12-11"],
    ["Gửi báo giá thứ sáu", "2026-12-11"],
    ["Gửi báo giá cn", "2026-12-13"],
    ["Gửi báo giá t4", "2026-12-16"],
    ["Gửi báo giá friday", "2026-12-11"],
    ["Gửi báo giá next mon", "2026-12-14"],
    ["Gửi báo giá tuần sau", "2026-12-14"],
    ["Gửi báo giá next week", "2026-12-14"],
    ["Gửi báo giá t6 tuần sau", "2026-12-18"],
    ["Gửi báo giá 3 ngày nữa", "2026-12-12"],
    ["Gửi báo giá in 3 days", "2026-12-12"],
    ["Gửi báo giá 25/12", "2026-12-25"],
    ["Gửi báo giá 25/11", "2027-11-25"],
    ["Gửi báo giá 25/11/2026", "2026-11-25"],
    ["Gửi báo giá 5/1/27", "2027-01-05"],
  ])("%s -> %s", (text, date) => {
    const r = p(text);
    expect(r.due_date).toBe(date);
    expect(r.name).toBe("Gửi báo giá");
    expect(r.due_time).toBeNull();
  });

  it("an impossible date is left in the name", () => {
    const r = p("Việc 31/02");
    expect(r.due_date).toBeNull();
    expect(r.name).toBe("Việc 31/02");
  });

  it("times: with a date, alone (today, or tomorrow when passed), am/pm, 24-hour", () => {
    expect(p("Gọi khách mai 15h")).toMatchObject({ due_date: "2026-12-10", due_time: "15:00", name: "Gọi khách" });
    expect(p("Gọi khách mai 15h30")).toMatchObject({ due_date: "2026-12-10", due_time: "15:30" });
    expect(p("Gọi khách 3pm")).toMatchObject({ due_date: "2026-12-09", due_time: "15:00" });
    expect(p("Gọi khách 8h")).toMatchObject({ due_date: "2026-12-10", due_time: "08:00" });
    expect(p("Gọi khách 21:45")).toMatchObject({ due_date: "2026-12-09", due_time: "21:45" });
    expect(p("tmr 9am Gọi khách")).toMatchObject({ due_date: "2026-12-10", due_time: "09:00", name: "Gọi khách" });
    expect(p("Gọi khách 12am").due_time).toBe("00:00");
  });

  it("a time range sets the planned time (Lịch làm) and leaves the deadline time empty", () => {
    const r = p("Họp nhóm td 3pm-5pm");
    expect(r).toMatchObject({ due_date: "2026-12-09", due_time: null, plan_start: "2026-12-09T15:00:00+07:00", plan_end: "2026-12-09T17:00:00+07:00", name: "Họp nhóm" });
    expect(p("Họp nhóm mai 15h-17h30")).toMatchObject({ plan_start: "2026-12-10T15:00:00+07:00", plan_end: "2026-12-10T17:30:00+07:00" });
  });

  it("only the first date phrase counts; the rest stays in the name", () => {
    expect(p("Gặp mai rồi nộp t6")).toMatchObject({ due_date: "2026-12-10", name: "Gặp rồi nộp t6" });
  });

  it("the user may keep the date text in the name", () => {
    expect(p("Gửi báo giá mai 15h", { keepDateText: true })).toMatchObject({ due_date: "2026-12-10", due_time: "15:00", name: "Gửi báo giá mai 15h" });
  });

  it("only a date: empty name", () => {
    expect(p("mai").name).toBe("");
  });
});

describe("quick add: estimate, priority, marks", () => {
  it("estimates: 30p, 30m, 30 phút, 1h30 (and 15h30 is a time)", () => {
    expect(p("Soạn 30p").estimate_min).toBe(30);
    expect(p("Soạn 45m").estimate_min).toBe(45);
    expect(p("Soạn 90 phút").estimate_min).toBe(90);
    expect(p("Soạn 1h30")).toMatchObject({ estimate_min: 90, due_time: null, due_date: null, name: "Soạn" });
    expect(p("Soạn 7p").estimate_min).toBe(10);
    expect(p("Soạn mai 15h30")).toMatchObject({ estimate_min: null, due_time: "15:30" });
  });

  it("priority: !cao !tb !thấp !1 !2 !3 and English; only the first", () => {
    expect(p("A !cao").priority).toBe("high");
    expect(p("A !tb").priority).toBe("medium");
    expect(p("A !thấp").priority).toBe("low");
    expect(p("A !1").priority).toBe("high");
    expect(p("A !3").priority).toBe("low");
    expect(p("A !high").priority).toBe("high");
    expect(p("A !cao !thấp")).toMatchObject({ priority: "high", name: "A !thấp" });
  });

  it("tags: #tag, #[có dấu cách], #\"có dấu cách\", several; a hash inside a word is not a tag", () => {
    expect(p("A #khách #[khách hàng] #\"kỳ 1\"")).toMatchObject({ tags: ["khách", "khách hàng", "kỳ 1"], name: "A" });
    expect(p("Học C# cơ bản").tags).toEqual([]);
  });

  it("@person, ~list, $deal: the first of each, as queries", () => {
    expect(p("Gửi @linh ~Demo HRM $abc")).toMatchObject({ assignee_query: "linh", list_query: "Demo", deal_query: "abc" });
    expect(p("Gửi @[Nguyễn Văn A]").assignee_query).toBe("Nguyễn Văn A");
    expect(p("Gửi ~").list_query).toBe("");
    expect(p("Gửi @a @b")).toMatchObject({ assignee_query: "a", name: "Gửi @b" });
    expect(p("Gửi").list_query).toBeNull();
  });

  it("a long mixed sentence", () => {
    const r = p("Gửi báo giá cho khách mai 15h-16h !cao @linh #khách 30p");
    expect(r).toMatchObject({ name: "Gửi báo giá cho khách", due_date: "2026-12-10", plan_start: "2026-12-10T15:00:00+07:00", priority: "high", assignee_query: "linh", tags: ["khách"], estimate_min: 30 });
  });
});

describe("quick add: recurrence", () => {
  it.each([
    ["Báo cáo hằng ngày", { freq: "day", interval: 1 }, "2026-12-09"],
    ["Báo cáo mỗi 3 ngày", { freq: "day", interval: 3 }, "2026-12-09"],
    ["Báo cáo every day", { freq: "day", interval: 1 }, "2026-12-09"],
    ["Báo cáo mỗi ngày làm việc", { freq: "weekday", interval: 1 }, "2026-12-09"],
    ["Báo cáo weekdays", { freq: "weekday", interval: 1 }, "2026-12-09"],
    ["Báo cáo mỗi 2 tuần", { freq: "week", interval: 2 }, "2026-12-09"],
    ["Báo cáo mỗi t2", { freq: "week", interval: 1, weekdays: [1] }, "2026-12-14"],
    ["Báo cáo mỗi t2 và t4", { freq: "week", interval: 1, weekdays: [1, 3] }, "2026-12-09"],
    ["Báo cáo every mon", { freq: "week", interval: 1, weekdays: [1] }, "2026-12-14"],
    ["Báo cáo ngày 5 hằng tháng", { freq: "month", interval: 1, month_mode: "day", month_day: 5 }, "2027-01-05"],
    ["Báo cáo thứ 2 đầu tiên của tháng", { freq: "month", interval: 1, month_mode: "nth_weekday", nth: 1, weekday: 1 }, "2027-01-04"],
    ["Báo cáo hằng tháng", { freq: "month", interval: 1, month_mode: "day", month_day: 9 }, "2026-12-09"],
    ["Báo cáo hằng năm", { freq: "year", interval: 1 }, "2026-12-09"],
  ])("%s", (text, rule, due) => {
    const r = p(text);
    expect(r.name).toBe("Báo cáo");
    expect(r.recurrence).toEqual({ rule, anchor: "due" });
    expect(r.due_date).toBe(due);
  });

  it("a recurrence with its own date keeps the date", () => {
    expect(p("Báo cáo hằng tuần từ 20/12")).toMatchObject({ due_date: "2026-12-20", recurrence: { rule: { freq: "week" } } });
  });
});

describe("recurrence rule arithmetic", () => {
  const rule = (o: Partial<RecurrenceRuleT> & { freq: RecurrenceRuleT["freq"] }) => RecurrenceRule.parse({ interval: 1, ...o });
  it("day, weekday, week, month, year", () => {
    expect(nextOccurrence(rule({ freq: "day", interval: 3 }), "2026-12-09")).toBe("2026-12-12");
    expect(nextOccurrence(rule({ freq: "weekday" }), "2026-12-11")).toBe("2026-12-14");
    expect(nextOccurrence(rule({ freq: "weekday" }), "2026-12-09")).toBe("2026-12-10");
    expect(nextOccurrence(rule({ freq: "week", weekdays: [1, 3] }), "2026-12-07")).toBe("2026-12-09");
    expect(nextOccurrence(rule({ freq: "week", weekdays: [1, 3] }), "2026-12-09")).toBe("2026-12-14");
    expect(nextOccurrence(rule({ freq: "week", weekdays: [1, 3], interval: 2 }), "2026-12-09")).toBe("2026-12-21");
    expect(nextOccurrence(rule({ freq: "week" }), "2026-12-09")).toBe("2026-12-16");
    expect(nextOccurrence(rule({ freq: "month", month_mode: "day", month_day: 31 }), "2026-01-31")).toBe("2026-02-28");
    expect(nextOccurrence(rule({ freq: "month", month_mode: "day", month_day: 31 }), "2026-02-28")).toBe("2026-03-31");
    expect(nextOccurrence(rule({ freq: "month", month_mode: "day", month_day: 5 }), "2026-12-03")).toBe("2026-12-05");
    expect(nextOccurrence(rule({ freq: "month", month_mode: "day", month_day: 5 }), "2026-12-05")).toBe("2027-01-05");
    expect(nextOccurrence(rule({ freq: "month", month_mode: "day", month_day: 5, interval: 2 }), "2026-12-05")).toBe("2027-02-05");
    expect(nextOccurrence(rule({ freq: "month", month_mode: "last_day" }), "2026-12-09")).toBe("2026-12-31");
    expect(nextOccurrence(rule({ freq: "month", month_mode: "nth_weekday", nth: 1, weekday: 1 }), "2026-12-09")).toBe("2027-01-04");
    expect(nextOccurrence(rule({ freq: "month", month_mode: "nth_weekday", nth: -1, weekday: 5 }), "2026-12-09")).toBe("2026-12-25");
    expect(nextOccurrence(rule({ freq: "year" }), "2028-02-29")).toBe("2029-02-28");
  });
  it("firstOnOrAfter includes the day itself", () => {
    expect(firstOnOrAfter(rule({ freq: "week", weekdays: [3] }), "2026-12-09")).toBe("2026-12-09");
    expect(firstOnOrAfter(rule({ freq: "weekday" }), "2026-12-12")).toBe("2026-12-14");
  });
  it("rejects a rule that does not fit its frequency", () => {
    expect(RecurrenceRule.safeParse({ freq: "day", weekdays: [1] }).success).toBe(false);
    expect(RecurrenceRule.safeParse({ freq: "month", month_mode: "nth_weekday" }).success).toBe(false);
    expect(RecurrenceRule.safeParse({ freq: "month", month_mode: "nth_weekday", nth: 5, weekday: 1 }).success).toBe(false);
  });
});
