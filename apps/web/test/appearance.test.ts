import { describe, expect, it } from "vitest";
import { ACCENT_IDS, BACKDROP_IDS, PAGE_IDS, DEFAULT_THEME } from "@soe/shared";
import { ACCENTS, BACKDROPS, PAGES, normalizeTheme, themeVars } from "../src/lib/appearance";

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (h: string) => {
  const [r, g, b] = rgb(h).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

describe("appearance tables (12H-47)", () => {
  it("every code has a row, and the rows have no extras", () => {
    expect(Object.keys(ACCENTS).sort()).toEqual([...ACCENT_IDS].sort());
    expect(Object.keys(BACKDROPS).sort()).toEqual([...BACKDROP_IDS].sort());
    expect(Object.keys(PAGES).sort()).toEqual([...PAGE_IDS].sort());
    expect(ACCENT_IDS.length).toBe(8);
    expect(BACKDROP_IDS.filter((b) => b.startsWith("solid-")).length).toBe(6);
    expect(BACKDROP_IDS.filter((b) => b.startsWith("grad-")).length).toBe(4);
    expect(BACKDROP_IDS.filter((b) => b.startsWith("img-")).length).toBe(8);
    expect(PAGE_IDS.length).toBe(6);
  });

  // AA for normal text is 4.5. All accents are used for small text (links, chips, active menu), so no accent is allowed the 3.0 of large text.
  it.each(ACCENT_IDS)("accent %s: white text on the button, accent text on white and on its soft fill are >= 4.5", (id) => {
    const t = ACCENTS[id].light;
    expect(contrast("#ffffff", t.primary)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.primary, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.primary, t.soft)).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", t.hover)).toBeGreaterThanOrEqual(4.5);
  });

  it("Classic sets no variable (the defaults of index.css apply); a choice sets only its own", () => {
    expect(themeVars(DEFAULT_THEME, false)).toEqual({});
    const v = themeVars({ mode: "light", accent: "teal", backdrop: "img-bien", page: "cream" }, false);
    expect(v["--primary"]).toBe(ACCENTS.teal.light.primary);
    expect(v["--app-bg"]).toContain("/themes/img-bien.webp");
    expect(v["--workspace"]).toBe(PAGES.cream.light);
    expect(themeVars({ ...DEFAULT_THEME, page: "sky" }, false)).toEqual({ "--workspace": PAGES.sky.light });
  });

  it("an unknown saved code falls back to Classic for that part only", () => {
    expect(normalizeTheme({ mode: "dark", accent: "gone", backdrop: "img-dem", page: "x" })).toEqual({ mode: "dark", accent: "classic", backdrop: "img-dem", page: "classic" });
    expect(normalizeTheme(null)).toEqual(DEFAULT_THEME);
  });
});
