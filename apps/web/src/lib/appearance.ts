import { ACCENT_IDS, BACKDROP_IDS, DEFAULT_THEME, PAGE_IDS, ThemePrefSchema, type AccentId, type BackdropId, type PageId, type ThemePref } from "@soe/shared";
import { useSyncExternalStore } from "react";
import { clearTokenCache } from "./theme";

/**
 * Personal appearance (12H-47). The ONE place that lists the choices and their colors. The server stores only the codes
 * (`packages/shared/src/appearance.ts`); this file maps a code to CSS variables on <html>. Colors are literal values, never computed at run time.
 *
 * To add an accent: add its code in shared, then its row in ACCENTS (a type check forces it) and check `test/appearance.test.ts` (contrast).
 * To add a backdrop picture: add the code in shared, drop `<code>.webp` + `<code>-sm.webp` in `public/themes/` (script `scripts/gen-theme-images.mjs`), add its row in BACKDROPS.
 * Dark mode (12H-47B): every accent and page tone has a `dark` slot (primary is light there, text on it is `--primary-foreground` of the dark set in index.css); `applyTheme` puts data-theme="dark" on <html>.
 */
export interface AccentTokens {
  primary: string;
  hover: string;
  soft: string;
  border: string;
  ring: string;
  /** Selected cell / row of a grid. */
  selected: string;
  /** The "calculating" mark. */
  calc: string;
  /** The two soft glows of the Classic backdrop. */
  glow1: string;
  glow2: string;
  /** Foot of the first series' bars in charts (the top is `calc`). */
  barFoot: string;
}
export interface AccentDef {
  label: string;
  light: AccentTokens;
  dark: AccentTokens;
}

/** Classic purple = the look before 12H-47. White text on `primary` and `primary` on white or on `soft` are all >= 4.5 (checked by test). */
export const ACCENTS: Record<AccentId, AccentDef> = {
  classic: { label: "Tím (Classic)", light: { primary: "#4f46e5", hover: "#4338ca", soft: "#eef0ff", border: "#c7d2fe", ring: "#4f46e5", selected: "#e4e7ff", calc: "#6366f1", glow1: "rgba(165, 180, 252, 0.3)", glow2: "rgba(167, 243, 208, 0.24)", barFoot: "#a5b4fc" }, dark: { primary: "#818cf8", hover: "#a5b4fc", soft: "#262a44", border: "#414779", ring: "#818cf8", selected: "#33385c", calc: "#6366f1", glow1: "rgba(165,180,252, 0.14)", glow2: "rgba(167,243,208, 0.09)", barFoot: "#454c81" } },
  blue: { label: "Xanh dương", light: { primary: "#1d4ed8", hover: "#1e40af", soft: "#edf1fc", border: "#c0cdf4", ring: "#1d4ed8", selected: "#e4eafa", calc: "#4a71e0", glow1: "rgba(147, 197, 253, 0.3)", glow2: "rgba(165, 243, 252, 0.24)", barFoot: "#93c5fd" }, dark: { primary: "#60a5fa", hover: "#93c5fd", soft: "#222d44", border: "#35517a", ring: "#60a5fa", selected: "#2b3e5d", calc: "#3b82f6", glow1: "rgba(147,197,253, 0.14)", glow2: "rgba(165,243,252, 0.09)", barFoot: "#375682" } },
  teal: { label: "Xanh ngọc", light: { primary: "#0f766e", hover: "#115e59", soft: "#ecf4f3", border: "#bcd9d6", ring: "#0f766e", selected: "#e2efee", calc: "#3f918b", glow1: "rgba(94, 234, 212, 0.3)", glow2: "rgba(186, 230, 253, 0.24)", barFoot: "#5eead4" }, dark: { primary: "#2dd4bf", hover: "#5eead4", soft: "#1c333d", border: "#216363", ring: "#2dd4bf", selected: "#1f494f", calc: "#14b8a6", glow1: "rgba(94,234,212, 0.14)", glow2: "rgba(186,230,253, 0.09)", barFoot: "#226a69" } },
  green: { label: "Xanh lá", light: { primary: "#15803d", hover: "#166534", soft: "#ecf5ef", border: "#bddbc9", ring: "#15803d", selected: "#e3f0e8", calc: "#449964", glow1: "rgba(134, 239, 172, 0.3)", glow2: "rgba(253, 230, 138, 0.24)", barFoot: "#86efac" }, dark: { primary: "#4ade80", hover: "#86efac", soft: "#203435", border: "#2c664b", ring: "#4ade80", selected: "#264b3f", calc: "#22c55e", glow1: "rgba(134,239,172, 0.14)", glow2: "rgba(253,230,138, 0.09)", barFoot: "#2e6e4f" } },
  orange: { label: "Cam", light: { primary: "#c2410c", hover: "#9a3412", soft: "#faf0ec", border: "#eecabb", ring: "#c2410c", selected: "#f8e8e2", calc: "#ce673d", glow1: "rgba(253, 186, 116, 0.3)", glow2: "rgba(253, 230, 138, 0.24)", barFoot: "#fdba74" }, dark: { primary: "#fb923c", hover: "#fdba74", soft: "#352b2d", border: "#704931", ring: "#fb923c", selected: "#50392f", calc: "#f97316", glow1: "rgba(253,186,116, 0.14)", glow2: "rgba(253,230,138, 0.09)", barFoot: "#794e32" } },
  pink: { label: "Hồng", light: { primary: "#be185d", hover: "#9d174d", soft: "#faedf2", border: "#edbed2", ring: "#be185d", selected: "#f7e3ec", calc: "#cb467d", glow1: "rgba(249, 168, 212, 0.3)", glow2: "rgba(221, 214, 254, 0.24)", barFoot: "#f9a8d4" }, dark: { primary: "#f472b6", hover: "#f9a8d4", soft: "#34273c", border: "#6d3d60", ring: "#f472b6", selected: "#4e314c", calc: "#ec4899", glow1: "rgba(249,168,212, 0.14)", glow2: "rgba(221,214,254, 0.09)", barFoot: "#764165" } },
  maroon: { label: "Đỏ đô", light: { primary: "#9f1239", hover: "#881337", soft: "#f7ecef", border: "#e4bdc8", ring: "#9f1239", selected: "#f3e3e7", calc: "#b24161", glow1: "rgba(253, 164, 175, 0.3)", glow2: "rgba(254, 215, 170, 0.24)", barFoot: "#fda4af" }, dark: { primary: "#fb7185", hover: "#fda4af", soft: "#352736", border: "#703d4d", ring: "#fb7185", selected: "#503141", calc: "#f43f5e", glow1: "rgba(253,164,175, 0.14)", glow2: "rgba(254,215,170, 0.09)", barFoot: "#794051" } },
  slate: { label: "Xám than", light: { primary: "#334155", hover: "#1e293b", soft: "#eff0f1", border: "#c6cacf", ring: "#334155", selected: "#e7e8eb", calc: "#5c6777", glow1: "rgba(203, 213, 225, 0.3)", glow2: "rgba(226, 232, 240, 0.24)", barFoot: "#cbd5e1" }, dark: { primary: "#94a3b8", hover: "#cbd5e1", soft: "#292d3c", border: "#485061", ring: "#94a3b8", selected: "#373d4d", calc: "#64748b", glow1: "rgba(203,213,225, 0.14)", glow2: "rgba(226,232,240, 0.09)", barFoot: "#4d5566" } },
};

export type BackdropGroup = "classic" | "solid" | "gradient" | "image";
export interface BackdropDef {
  label: string;
  group: BackdropGroup;
  /** Value of --app-bg (the body background); Classic sets nothing: index.css has it. */
  css: string | null;
  /** Preview in the picker (a CSS background value). */
  swatch: string;
  /** Pictures: the file stem in /themes/. */
  image?: string;
}
const gradient = (a: string, b: string, c: string) => `linear-gradient(135deg, ${a}, ${b} 55%, ${c})`;
const img = (label: string, code: string): BackdropDef => ({ label, group: "image", css: `url(/themes/${code}.webp) center / cover no-repeat`, swatch: `url(/themes/${code}-sm.webp) center / cover no-repeat`, image: code });
const solid = (label: string, c: string): BackdropDef => ({ label, group: "solid", css: c, swatch: c });
const grad = (label: string, a: string, b: string, c: string): BackdropDef => ({ label, group: "gradient", css: gradient(a, b, c), swatch: gradient(a, b, c) });
export const BACKDROPS: Record<BackdropId, BackdropDef> = {
  classic: { label: "Classic", group: "classic", css: null, swatch: "radial-gradient(circle at 12% 8%, rgba(165, 180, 252, 0.55), transparent 50%), radial-gradient(circle at 88% 12%, rgba(167, 243, 208, 0.5), transparent 50%), #f4f5fa" },
  "solid-mist": solid("Sương", "#e6e9f2"),
  "solid-cream": solid("Kem", "#efe9dc"),
  "solid-mint": solid("Bạc hà", "#d9eee4"),
  "solid-blush": solid("Hồng phấn", "#f3dfe6"),
  "solid-sky": solid("Trời", "#d8e6f5"),
  "solid-charcoal": solid("Than", "#2f3340"),
  "grad-dawn": grad("Rạng đông", "#fde2e4", "#e9d5ff", "#c7d2fe"),
  "grad-ocean": grad("Đại dương", "#cdeffd", "#a5d8f0", "#8fd0cc"),
  "grad-meadow": grad("Đồng cỏ", "#e0f3d6", "#c4e8d8", "#bfe3ee"),
  "grad-dusk": grad("Chạng vạng", "#fcd5c0", "#f5b5c8", "#b8a9e8"),
  "img-binh-minh": img("Bình minh", "img-binh-minh"),
  "img-bien": img("Biển", "img-bien"),
  "img-rung": img("Rừng", "img-rung"),
  "img-hoang-hon": img("Hoàng hôn", "img-hoang-hon"),
  "img-suong-mai": img("Sương mai", "img-suong-mai"),
  "img-dem": img("Đêm", "img-dem"),
  "img-oai-huong": img("Oải hương", "img-oai-huong"),
  "img-sa-mac": img("Sa mạc", "img-sa-mac"),
};

export interface PageDef {
  label: string;
  /** Value of --workspace (the area behind the cards); Classic sets nothing. */
  light: string | null;
  dark: string;
}
export const PAGES: Record<PageId, PageDef> = {
  classic: { label: "Classic", light: null, dark: "#11131c" },
  grey: { label: "Xám", light: "#f5f6f8", dark: "#14161d" },
  cream: { label: "Kem", light: "#faf8f3", dark: "#17150f" },
  sky: { label: "Trời", light: "#f3f7fc", dark: "#0f1520" },
  mint: { label: "Bạc hà", light: "#f3f9f6", dark: "#0e1915" },
  lilac: { label: "Tím nhạt", light: "#f7f5fd", dark: "#141222" },
};

export const MODE_LABELS = { light: "Sáng", dark: "Tối", system: "Theo hệ thống" } as const;

/** Every variable this file may set on <html>: they are all removed before a new set is written, so Classic = nothing set. */
const VAR_KEYS = ["--primary", "--primary-hover", "--primary-soft", "--primary-border", "--ring", "--selected", "--calc", "--glow-1", "--glow-2", "--bar-foot", "--app-bg", "--workspace"] as const;

/** Dark: a picture, colour or gradient backdrop gets a dark veil on top, so the area around the frame is not glaring. */
const DARK_VEIL = "linear-gradient(rgba(8, 10, 18, 0.55), rgba(8, 10, 18, 0.55))";

/** The variables of a theme for one mode (light Classic leaves them out: the defaults in index.css apply; dark Classic sets its dark accent and tone). */
export function themeVars(t: ThemePref, dark: boolean): Record<string, string> {
  const a = ACCENTS[t.accent];
  const k = dark ? a.dark : a.light;
  const v: Record<string, string> = {};
  if (t.accent !== "classic" || dark) Object.assign(v, { "--primary": k.primary, "--primary-hover": k.hover, "--primary-soft": k.soft, "--primary-border": k.border, "--ring": k.ring, "--selected": k.selected, "--calc": k.calc, "--glow-1": k.glow1, "--glow-2": k.glow2, "--bar-foot": k.barFoot });
  const b = BACKDROPS[t.backdrop];
  if (b.css) v["--app-bg"] = dark ? `${DARK_VEIL}, ${b.css}` : b.css;
  const p = PAGES[t.page];
  const w = dark ? p.dark : p.light;
  if (w) v["--workspace"] = w;
  return v;
}

export const STORAGE_KEY = "soe.theme";
const listeners = new Set<() => void>();
let version = 0;
/** Run after the variables changed (the charts refresh the colors they cannot read from CSS). */
export function onThemeApplied(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

const prefersDark = () => typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
export const isDark = (mode: ThemePref["mode"]) => mode === "dark" || (mode === "system" && prefersDark());

/** What the page currently looks like in tokens: the mode and every variable this file sets. */
const signature = (root: HTMLElement) => [root.getAttribute("data-theme") ?? "", ...VAR_KEYS.map((k) => root.style.getPropertyValue(k))].join("|");

/**
 * Tell the canvases (grid, charts) only when the tokens really changed. Applying the same theme again (the saved theme arriving after the page
 * opened, a remount) must not redraw the grid: it would close a cell editor that is open.
 */
function announce(before: string, root: HTMLElement) {
  if (signature(root) === before) return;
  version++;
  clearTokenCache();
  listeners.forEach((fn) => fn());
}

function clear(root: HTMLElement) {
  for (const k of VAR_KEYS) root.style.removeProperty(k);
  root.removeAttribute("data-theme");
}

/** Put a theme on <html> and keep a copy for the script in index.html (which applies it before React starts, so nothing flashes). */
export function applyTheme(t: ThemePref) {
  const root = document.documentElement;
  const dark = isDark(t.mode);
  const before = signature(root);
  clear(root);
  for (const [k, v] of Object.entries(themeVars(t, dark))) root.style.setProperty(k, v);
  if (dark) root.setAttribute("data-theme", "dark");
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ t, light: themeVars(t, false), dark: themeVars(t, true) })); } catch { /* storage full or blocked: only the first paint may flash */ }
  announce(before, root);
}

/** Back to Classic light on <html> (public pages, signed out). The saved copy stays: it belongs to the browser's last person. */
export function resetTheme() {
  const root = document.documentElement;
  const before = signature(root);
  clear(root);
  announce(before, root);
}

/** Reads a saved value; anything outside the lists (a code removed later) gives Classic for that part. */
export function normalizeTheme(raw: unknown): ThemePref {
  const ok = ThemePrefSchema.safeParse(raw);
  if (ok.success) return ok.data;
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const pick = <T extends string>(list: readonly T[], v: unknown, d: T): T => (list as readonly unknown[]).includes(v) ? (v as T) : d;
  return { mode: pick(["light", "dark", "system"] as const, o.mode, DEFAULT_THEME.mode), accent: pick(ACCENT_IDS, o.accent, "classic"), backdrop: pick(BACKDROP_IDS, o.backdrop, "classic"), page: pick(PAGE_IDS, o.page, "classic") };
}

/** Changes every time the theme is applied: a canvas drawing (grid, charts) that read colors from tokens includes it in what it depends on. */
export function useThemeVersion(): number {
  return useSyncExternalStore(onThemeApplied, () => version);
}
