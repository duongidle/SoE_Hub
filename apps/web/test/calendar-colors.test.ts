import { describe, expect, it } from "vitest";
import { APP_INDIGO, blockStyle, colorsOf, contrast, DARK_TEXT, EVENT_COLOR_IDS, freeColor, inkHex, isOutlined, mineColor, modernColor, OLD_CALENDAR_COLORS, PALETTE, textOn, themeCard, WHITE } from "../src/pages/calendar/color-model";

const lower = PALETTE.map((p) => p.hex.toLowerCase());

describe("calendar colours", () => {
  it("maps the pale calendar colours of Google to a dark palette colour", () => {
    expect(modernColor("#9fe1e7")).toBe("#039BE5");
    expect(modernColor("#a4bdfc")).toBe("#4285F4"); // a pale blue: the nearest of the 24 by hue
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
      expect(contrast(text, c)).toBeGreaterThanOrEqual(1.69);
    }
    expect(textOn("#F6BF26")).toBe(DARK_TEXT);
    expect(contrast(DARK_TEXT, "#F6BF26")).toBeGreaterThanOrEqual(4.5);
  });

  it("everything of mine is ONE colour: my primary calendar (10U-G); the indigo of the app when it is not known; subscribed calendars keep their own", () => {
    const cals = [
      { id: "me@x.vn", primary: true, owned: true, color: "#9fe1e7" },
      { id: "team@x.vn", primary: false, owned: true, color: "#0b8043" },
      { id: "colleague@x.vn", primary: false, owned: false, color: "#8e24aa" },
    ];
    const m = mineColor(cals);
    expect(m).toBe("#039BE5");
    const by = colorsOf(cals);
    expect(by.get("me@x.vn")).toBe(m);
    expect(by.get("team@x.vn")).toBe(m);
    expect(by.get("colleague@x.vn")).toBe("#8E24AA");
    expect(mineColor([])).toBe(APP_INDIGO);
    expect(mineColor([{ id: "a", primary: true, owned: true, color: null }])).toBe(APP_INDIGO);
    expect(modernColor(APP_INDIGO)).toBe(APP_INDIGO);
    expect(contrast(WHITE, APP_INDIGO)).toBeGreaterThanOrEqual(4.5);
    expect(colorsOf([{ id: "g", primary: true, color: "#9e9e9e" }]).get("g")).toBe("#3F51B5");
  });

  it("the palette has the 24 colours of Google, all different (10U-H)", () => {
    expect(PALETTE).toHaveLength(24);
    expect(new Set(lower).size).toBe(24);
  });
  it("the 24 colours of the old calendar API each map to a palette colour, and to 24 different ones", () => {
    const old = Object.entries(OLD_CALENDAR_COLORS);
    expect(old).toHaveLength(24);
    for (const [raw, modern] of old) expect(modernColor(raw)).toBe(modern);
    expect(new Set(old.map(([, m]) => m)).size).toBe(24);
    for (const [, m] of old) expect(lower).toContain(m.toLowerCase());
  });
  it("two calendars with two different colours in Google come out as two different colours", () => {
    const raws = Object.keys(OLD_CALENDAR_COLORS);
    const out = new Set(raws.map((r) => modernColor(r)));
    expect(out.size).toBe(raws.length);
    expect(modernColor("#fad165")).not.toBe(modernColor("#fbe983"));
    expect(modernColor("#9fe1e7")).not.toBe(modernColor("#9fc6e7"));
  });
  it("a person looked up takes the first colour that nobody uses", () => {
    const taken = [modernColor("#9fe1e7"), "#8E24AA"];
    const first = freeColor(taken);
    expect(taken).not.toContain(first);
    const second = freeColor([...taken, first]);
    expect(second).not.toBe(first);
    expect(taken).not.toContain(second);
    const all = PALETTE.map((p) => p.hex);
    expect(freeColor(all)).toBeTruthy();
    const seen = new Set<string>();
    const used: string[] = [];
    for (let i = 0; i < 24; i++) { const c = freeColor(used); expect(seen.has(c)).toBe(false); seen.add(c); used.push(c); }
  });
  it("an invitation not accepted is an outline block: card behind, frame and text in the colour; accepted or no guests is solid", () => {
    for (const r of ["needsAction", "tentative", "declined"] as const) {
      expect(isOutlined(r)).toBe(true);
      const s = blockStyle("#039BE5", r);
      expect(s.backgroundColor).toBe("var(--card)");
      expect(s.boxShadow).toContain("inset 0 0 0 1.5px #039BE5");
    }
    for (const r of ["accepted", null, undefined] as const) {
      expect(isOutlined(r)).toBe(false);
      expect(blockStyle("#039BE5", r).backgroundColor).toBe("#039BE5");
    }
  });
  it("the text of an outline block reaches a contrast of 4.5 on the card, in the light and in the dark theme, for every colour of the palette", () => {
    for (const { hex } of PALETTE) {
      for (const theme of [0, 1] as const) expect(contrast(inkHex(hex, theme), themeCard(theme)), `${hex} theme ${theme}`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("greys of Google (old #c2c2c2, #cabdbf and the modern Graphite, Birch) become two deep colours, never grey", () => {
    expect(modernColor("#c2c2c2")).toBe("#283593");
    expect(modernColor("#616161")).toBe("#283593");
    expect(modernColor("#cabdbf")).toBe("#00695C");
    expect(modernColor("#a79b8e")).toBe("#00695C");
    expect(lower).not.toContain("#616161");
    expect(lower).not.toContain("#a79b8e");
  });
  it("text is white on all 24 colours except Banana, Citron and Avocado (dark text)", () => {
    const dark = ["Banana", "Citron", "Avocado"];
    expect(PALETTE).toHaveLength(24);
    for (const { name, hex } of PALETTE) expect([name, textOn(hex)], name).toEqual([name, dark.includes(name) ? DARK_TEXT : WHITE]);
    expect(textOn("#B39DDB")).toBe(WHITE); // Wisteria
    expect(textOn("#F09300")).toBe(WHITE); // Mango
    for (const n of dark) { const hex = PALETTE.find((p) => p.name === n)!.hex; expect(contrast(DARK_TEXT, hex)).toBeGreaterThanOrEqual(4.5); }
  });
});
