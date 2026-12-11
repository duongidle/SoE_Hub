import { describe, expect, it } from "vitest";
import { checklistCount, noteTitle, stepFont } from "../src/pages/workhub/sticky/sticky-model";

describe("Sticky note model", () => {
  it("steps the font size inside the list", () => {
    expect(stepFont(14, 1)).toBe(16);
    expect(stepFont(14, -1)).toBe(12);
    expect(stepFont(12, -1)).toBe(12);
    expect(stepFont(24, 1)).toBe(24);
    expect(stepFont(15, 1)).toBe(18);
  });
  it("names a note by its task, its first line or a word", () => {
    expect(noteTitle({ task: { state: "ok", id: "t", name: "Báo giá", status: "todo", description_excerpt: "", checklist: [], can_tick: true }, content: "" })).toBe("Báo giá");
    expect(noteTitle({ task: { state: "unavailable" }, content: "" })).toBe("Việc không còn xem được");
    expect(noteTitle({ task: null, content: "\n  Gọi khách\nchi tiết" })).toBe("Gọi khách");
    expect(noteTitle({ task: null, content: "" })).toBe("Note trống");
    expect(noteTitle({ task: null, content: "a".repeat(60) })).toBe("a".repeat(40) + "…");
  });
  it("counts ticks", () => {
    expect(checklistCount([{ index: 0, text: "a", checked: true }, { index: 1, text: "b", checked: false }])).toBe("1/2");
  });
});
