import { describe, expect, it } from "vitest";
import { sentenceOf, sentenceText } from "../src/pages/automation/sentence-forms";

const text = (type: string, v: Record<string, unknown>) => {
  const s = sentenceOf(type, v)!;
  return sentenceText(s.lines, v, () => "Ngày dự kiến chốt");
};

describe("sentenceOf", () => {
  it("date offset: one sentence from the saved values", () => {
    expect(text("trigger.date_offset", { amount: 3, unit: "day", direction: "before", column: "d", at_time: "08:30" })).toBe("Chạy 3 ngày trước Ngày dự kiến chốt lúc 08:30");
    expect(text("trigger.date_offset", { direction: "after" })).toBe("Chạy … … sau … lúc …");
  });
  it("delay: a duration or a moment, nothing else before a choice", () => {
    expect(text("logic.delay", { mode: "duration", amount: 2, unit: "hour" })).toBe("Một khoảng. Chờ 2 giờ");
    expect(text("logic.delay", { mode: "until", until: "{a.b}" })).toBe("Tới một giờ. Chờ tới Ngày dự kiến chốt");
    expect(sentenceOf("logic.delay", {})!.lines).toHaveLength(1);
  });
  it("loop: by list or by count", () => {
    expect(text("logic.loop", { source: "count", count: 3 })).toBe("Số lần. Lặp 3 lần");
    expect(text("logic.loop", { source: "list", list: "{a.b}" })).toBe("Danh sách. Lặp qua Ngày dự kiến chốt");
  });
  it("schedule: the boxes follow the frequency", () => {
    expect(text("trigger.schedule", { frequency: "weekly", weekday: 5, time: "14:00" })).toBe("Mỗi tuần vào Thứ sáu lúc 14:00");
    expect(text("trigger.schedule", { frequency: "monthly", day_of_month: 3, time: "09:00" })).toBe("Mỗi tháng vào ngày 3 lúc 09:00");
    expect(text("trigger.schedule", { frequency: "hourly", minute: 15 })).toBe("Mỗi giờ vào phút 15");
    expect(text("trigger.schedule", {})).toBe("Mỗi …");
  });
  it("a type without a sentence has none", () => {
    expect(sentenceOf("http.request", {})).toBeNull();
  });
});
