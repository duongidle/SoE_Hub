import { describe, expect, it } from "vitest";
import { contrast, DARK_TEXT, EVENT_COLOR_IDS, modernColor, PALETTE, textOn, WHITE } from "../src/pages/calendar/color-model";

const lower = PALETTE.map((p) => p.hex.toLowerCase());

describe("calendar colours", () => {
  it("maps the pale calendar colours of Google to a dark palette colour", () => {
    expect(modernColor("#9fe1e7")).toBe("#039BE5");
    expect(modernColor("#a4bdfc")).toBe("#3F51B5");
    expect(modernColor("#4285f4")).not.toBe("#7986CB");
  });
  it("never gives white, grey or an unreadable colour", () => {
    for (const raw of ["#ffffff", "#cccccc", "#616161", "", null, undefined, "nonsense", "#000"]) {
      const c = modernColor(raw as string | null);
      expect(lower).toContain(c.toLowerCase());
    }
  });
  it("maps colorId 1 to 11 to the palette", () => {
    for (let i = 1; i <= 11; i++) expect(lower).toContain(EVENT_COLOR_IDS[String(i)]!.toLowerCase());
  });
  it("keeps readable text on every palette colour", () => {
    for (const { hex: c } of PALETTE) {
      const text = textOn(c);
      expect([WHITE, DARK_TEXT]).toContain(text);
      expect(contrast(text, c)).toBeGreaterThanOrEqual(2.5);
    }
    expect(textOn("#F6BF26")).toBe(DARK_TEXT);
    expect(contrast(DARK_TEXT, "#F6BF26")).toBeGreaterThanOrEqual(4.5);
  });
});
