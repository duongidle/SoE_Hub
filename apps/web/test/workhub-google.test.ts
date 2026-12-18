import { describe, expect, it } from "vitest";
import { googleReturn, isDriveLink, parsePicked } from "../src/lib/google-model";
import { allDayOf as googleAllDay, placeBlocks, timedBlocks as googleDayBlocks } from "../src/pages/calendar/layout";
import { DAILY_CAP_MAX, insertToken, parseCap, questionLabels, unknownTokens } from "../src/pages/form/task-options-model";

const ev = (id: string, start: string, end: string, extra = {}) => ({ id, calendar_id: "c", title: id, start, end, all_day: false, busy: true, ...extra });

describe("Google: links and the Picker", () => {
  it("only a lone link to Drive, Docs, Sheets, Slides or Forms is a Drive link", () => {
    expect(isDriveLink("https://drive.google.com/file/d/ABC/view?usp=sharing")).toBe(true);
    expect(isDriveLink("  https://docs.google.com/document/d/ABC/edit ")).toBe(true);
    expect(isDriveLink("https://example.com/https://drive.google.com/x")).toBe(false);
    expect(isDriveLink("https://drive.google.com.evil.com/x")).toBe(false);
    expect(isDriveLink("xem https://drive.google.com/file/d/ABC")).toBe(false);
    expect(isDriveLink("drive.google.com/file/d/ABC")).toBe(false);
    expect(isDriveLink("javascript:alert(1)")).toBe(false);
    expect(isDriveLink("")).toBe(false);
  });
  it("the page Google sends back says ok or the reason", () => {
    expect(googleReturn("?google=ok")).toEqual({ ok: true, message: "Đã nối tài khoản Google." });
    expect(googleReturn("?google_loi=T%E1%BB%AB%20ch%E1%BB%91i")).toEqual({ ok: false, message: "Từ chối" });
    expect(googleReturn("?google_loi=")?.ok).toBe(false);
    expect(googleReturn("?x=1")).toBeNull();
    expect(googleReturn("")).toBeNull();
  });
  it("the Picker gives files only when the person picked", () => {
    expect(parsePicked({ action: "cancel" })).toBeNull();
    expect(parsePicked({ action: "loaded" })).toBeNull();
    expect(parsePicked(null)).toBeNull();
    expect(parsePicked({ action: "picked", docs: [{ id: "1", name: " A ", url: "https://drive.google.com/file/d/1", mimeType: "application/pdf" }, { id: "2" }] })).toEqual([{ id: "1", name: "A", url: "https://drive.google.com/file/d/1", mime: "application/pdf" }]);
  });
});

describe("Google: meetings on the Lịch", () => {
  it("a timed meeting sits in its minutes of the Vietnam day; overlaps share the lane", () => {
    const b = googleDayBlocks([ev("a", "2026-12-14T02:00:00Z", "2026-12-14T03:00:00Z"), ev("b", "2026-12-14T02:30:00Z", "2026-12-14T04:00:00Z"), ev("c", "2026-12-14T08:00:00Z", "2026-12-14T08:30:00Z")], "2026-12-14");
    expect(b.map((x) => [x.item.id, x.start, x.end, x.col, x.cols])).toEqual([["a", 540, 600, 0, 2], ["b", 570, 660, 1, 2], ["c", 900, 930, 0, 1]]);
  });
  it("a meeting across midnight is cut at the edges of each day", () => {
    const e = ev("n", "2026-12-14T16:00:00Z", "2026-12-14T18:00:00Z");
    expect(googleDayBlocks([e], "2026-12-14").map((x) => [x.start, x.end])).toEqual([[1380, 1440]]);
    expect(googleDayBlocks([e], "2026-12-15").map((x) => [x.start, x.end])).toEqual([[0, 60]]);
    expect(googleDayBlocks([e], "2026-12-16")).toEqual([]);
  });
  it("a whole-day meeting goes to the strip of its day only", () => {
    const e = ev("w", "2026-12-13T17:00:00Z", "2026-12-14T17:00:00Z", { all_day: true });
    expect(googleAllDay([e], "2026-12-14").length).toBe(1);
    expect(googleAllDay([e], "2026-12-13").length).toBe(0);
    expect(googleAllDay([e], "2026-12-15").length).toBe(0);
    expect(googleDayBlocks([e], "2026-12-14")).toEqual([]);
  });
});

describe("Lịch: tasks and Google events share one layout", () => {
  it("blocks that only touch (10:00 end, 10:00 start) keep the whole width; only blocks that overlap share it", () => {
    const apart = placeBlocks([{ item: "task", start: 540, end: 600 }, { item: "event", start: 600, end: 660 }]);
    expect(apart.map((b) => [b.item, b.col, b.cols])).toEqual([["task", 0, 1], ["event", 0, 1]]);
    const overlap = placeBlocks([{ item: "task", start: 540, end: 630 }, { item: "event", start: 600, end: 660 }, { item: "later", start: 700, end: 730 }]);
    expect(overlap.map((b) => [b.item, b.col, b.cols])).toEqual([["task", 0, 2], ["event", 1, 2], ["later", 0, 1]]);
  });
});

describe("Form: một phiếu một việc", () => {
  it("names a template may use are the question labels without braces", () => {
    expect(questionLabels([{ label: "Tên công ty" }, { label: " Email " }, { label: "Có {ngoặc}" }, { label: "" }, { label: "Email" }])).toEqual(["Tên công ty", "Email"]);
  });
  it("a name goes in at the caret, with a space before it when needed", () => {
    expect(insertToken("", "Tên")).toEqual({ text: "{Tên}", caret: 5 });
    expect(insertToken("Báo giá", "Tên")).toEqual({ text: "Báo giá {Tên}", caret: 13 });
    expect(insertToken("Báo giá  cho", "Tên", { start: 8, end: 8 })).toEqual({ text: "Báo giá {Tên} cho", caret: 13 });
    expect(insertToken("ab XYZ cd", "Tên", { start: 3, end: 6 }).text).toBe("ab {Tên} cd");
  });
  it("the daily cap: empty is the default, else a whole number from 1", () => {
    expect(parseCap(" ")).toEqual({ value: null });
    expect(parseCap("20")).toEqual({ value: 20 });
    for (const bad of ["0", "-1", "1.5", "abc", String(DAILY_CAP_MAX + 1)]) expect("problem" in parseCap(bad)).toBe(true);
  });
  it("a name no question has is told", () => {
    expect(unknownTokens("Báo giá {Tên} {tên} {Sai}", ["Tên"])).toEqual(["Sai"]);
    expect(unknownTokens("không có", ["Tên"])).toEqual([]);
  });
});
