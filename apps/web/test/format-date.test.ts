import { describe, expect, it } from "vitest";
import { formatAbsolute, formatWhen } from "../src/lib/format-date";

const now = new Date("2026-12-12T05:00:00Z"); // 12:00 in Vietnam

describe("formatWhen", () => {
  it("relative within a day", () => {
    expect(formatWhen("2026-12-12T04:59:40Z", now)).toBe("Vừa xong");
    expect(formatWhen("2026-12-12T04:35:00Z", now)).toBe("25 phút trước");
    expect(formatWhen("2026-12-12T03:00:00Z", now)).toBe("2 giờ trước");
  });
  it("yesterday and days, then absolute after 7 days", () => {
    expect(formatWhen("2026-12-11T02:30:00Z", now)).toBe("Hôm qua 09:30");
    expect(formatWhen("2026-12-09T02:30:00Z", now)).toBe("3 ngày trước");
    expect(formatWhen("2026-11-30T01:30:00Z", now)).toBe("30/11/2026 08:30");
  });
  it("future and empty values show absolute or a dash", () => {
    expect(formatWhen("2026-12-13T05:00:00Z", now)).toBe("13/12/2026 12:00");
    expect(formatWhen(null, now)).toBe("—");
    expect(formatAbsolute("x")).toBe("—");
  });
});
