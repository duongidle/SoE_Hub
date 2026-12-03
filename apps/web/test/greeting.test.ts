import { describe, expect, it } from "vitest";
import { BY_SLOT, BY_WEEKDAY, GENERAL, greetingFor, greetingPool, slotFor } from "../src/lib/greeting";

// Giờ VN = UTC+7. 2026-12-07 là Thứ Hai.
const vn = (date: string, h: number, m = 0) => new Date(`${date}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+07:00`);
const all = new Set([...Object.values(BY_SLOT).flat(), ...Object.values(BY_WEEKDAY).flat(), ...GENERAL].map((x) => x.text + x.mark));

describe("greeting", () => {
  it("khung giờ ở biên", () => {
    const s = (h: number, m = 0) => slotFor(vn("2026-12-08", h, m));
    expect([s(0), s(4, 59), s(5), s(10, 59), s(11), s(12, 59), s(13), s(17, 59), s(18), s(23, 59)]).toEqual([
      "khuya", "khuya", "sang", "sang", "trua", "trua", "chieu", "chieu", "toi", "toi",
    ]);
  });
  it("khuya chỉ có câu khuya", () => {
    expect(greetingPool(vn("2026-12-07", 2))).toEqual(BY_SLOT.khuya);
  });
  it("có câu của thứ và câu chung trong kho", () => {
    for (const [date, wd] of [["2026-12-07", 1], ["2026-12-11", 5], ["2026-12-12", 6], ["2026-12-13", 0]] as const) {
      const pool = greetingPool(vn(date, 9));
      for (const x of BY_WEEKDAY[wd]!) expect(pool).toContain(x);
      for (const x of GENERAL) expect(pool).toContain(x);
    }
    expect(greetingPool(vn("2026-12-08", 9))).not.toContain(BY_WEEKDAY[1]![0]);
  });
  it("cùng user, ngày, khung thì cùng câu", () => {
    expect(greetingFor(vn("2026-12-08", 8), "u1")).toEqual(greetingFor(vn("2026-12-08", 10, 30), "u1"));
  });
  it("câu luôn nằm trong danh sách", () => {
    for (let h = 0; h < 24; h++) for (const u of ["a", "b", "c", "d"]) {
      const r = greetingFor(vn("2026-12-09", h), u);
      expect(all.has(r.text + r.mark)).toBe(true);
    }
  });
});
