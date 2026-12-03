import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

  // Dark base tokens are read from index.css [data-theme="dark"] (12H-47B), so the test cannot drift from the file.
  const css = readFileSync(resolve(__dirname, "../src/index.css"), "utf8");
  const dark = css.slice(css.indexOf('[data-theme="dark"]'));
  const tok = (n: string) => new RegExp(`${n}:\\s*(#[0-9a-fA-F]{6})`).exec(dark)![1]!;
  const DARK = { card: tok("--card"), text: tok("--foreground"), muted: tok("--muted-foreground"), onPrimary: tok("--primary-foreground"), background: tok("--background"), workspace: PAGES.classic.dark };
  it("dark base: main and muted text >= 4.5 on the card, the workspace and the page", () => {
    for (const bg of [DARK.card, DARK.workspace, DARK.background]) {
      expect(contrast(DARK.text, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(DARK.muted, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it.each(ACCENT_IDS)("dark accent %s: accent on the dark card and on its soft fill, and the dark text on the button and its hover are >= 4.5", (id) => {
    const t = ACCENTS[id].dark;
    expect(contrast(t.primary, DARK.card)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.primary, t.soft)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(DARK.onPrimary, t.primary)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(DARK.onPrimary, t.hover)).toBeGreaterThanOrEqual(4.5);
  });
  it.each(PAGE_IDS)("dark page tone %s: main text >= 4.5", (id) => {
    expect(contrast(DARK.text, PAGES[id].dark)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(DARK.muted, PAGES[id].dark)).toBeGreaterThanOrEqual(4.5);
  });
  it("dark sets the dark accent even for Classic, and a backdrop gets a veil", () => {
    const v = themeVars({ mode: "dark", accent: "classic", backdrop: "img-bien", page: "classic" }, true);
    expect(v["--primary"]).toBe(ACCENTS.classic.dark.primary);
    expect(v["--workspace"]).toBe(PAGES.classic.dark);
    expect(v["--app-bg"]).toMatch(/^linear-gradient\(rgba/);
    expect(v["--app-bg"]).toContain("/themes/img-bien.webp");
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
