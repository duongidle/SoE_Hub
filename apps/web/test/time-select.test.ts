import { describe, expect, it } from "vitest";
import { timeOptions } from "../src/components/ui/time-select";

describe("timeOptions (TimeSelect)", () => {
  it("every 15 minutes from 00:00 to 23:45, 24h HH:mm", () => {
    const o = timeOptions();
    expect(o).toHaveLength(96);
    expect(o.slice(0, 3)).toEqual(["00:00", "00:15", "00:30"]);
    expect(o).toContain("13:45");
    expect(o.at(-1)).toBe("23:45");
    expect(o.every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))).toBe(true);
  });
  it("another step", () => {
    expect(timeOptions(60)).toHaveLength(24);
    expect(timeOptions(30).slice(0, 3)).toEqual(["00:00", "00:30", "01:00"]);
  });
  it("a saved time off the step is kept, in its place", () => {
    const o = timeOptions(15, "07:20");
    expect(o).toHaveLength(97);
    expect(o.slice(o.indexOf("07:15"), o.indexOf("07:15") + 3)).toEqual(["07:15", "07:20", "07:30"]);
    expect(timeOptions(15, "23:59").at(-1)).toBe("23:59");
    expect(timeOptions(15, "00:05").slice(0, 2)).toEqual(["00:00", "00:05"]);
  });
  it("a time on the step, an empty or an invalid value adds nothing", () => {
    for (const v of ["07:30", "", "7:30", "24:00", "ab:cd", undefined]) expect(timeOptions(15, v)).toHaveLength(96);
  });
  it("a bad step falls back to 15", () => {
    expect(timeOptions(0)).toHaveLength(96);
    expect(timeOptions(-5)).toHaveLength(96);
    expect(timeOptions(7.5)).toHaveLength(96);
  });
});
