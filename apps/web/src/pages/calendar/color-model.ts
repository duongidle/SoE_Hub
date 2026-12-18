/** The colours of the Lịch (design module10 8.3, 10U-F, Dương 18/12/2026): solid blocks in the modern palette of Google Calendar, never pale, white or grey. Pure. */

export interface PaletteColor { name: string; hex: string }
/** The modern palette of Google Calendar (Graphite is left out: Blueberry takes its place). */
export const PALETTE: PaletteColor[] = [
  { name: "Tomato", hex: "#D50000" }, { name: "Flamingo", hex: "#E67C73" }, { name: "Tangerine", hex: "#F4511E" }, { name: "Banana", hex: "#F6BF26" }, { name: "Sage", hex: "#33B679" },
  { name: "Basil", hex: "#0B8043" }, { name: "Peacock", hex: "#039BE5" }, { name: "Blueberry", hex: "#3F51B5" }, { name: "Lavender", hex: "#7986CB" }, { name: "Grape", hex: "#8E24AA" },
  // The rest of the 24 colours a calendar can have in Google today.
  { name: "Beetroot", hex: "#AD1457" }, { name: "Raspberry", hex: "#D81B60" }, { name: "Pumpkin", hex: "#EF6C00" }, { name: "Mango", hex: "#F09300" }, { name: "Citron", hex: "#E4C441" },
  { name: "Avocado", hex: "#C0CA33" }, { name: "Pistachio", hex: "#7CB342" }, { name: "Eucalyptus", hex: "#009688" }, { name: "Cobalt", hex: "#4285F4" }, { name: "Wisteria", hex: "#B39DDB" },
  { name: "Amethyst", hex: "#9E69AF" }, { name: "Cocoa", hex: "#795548" }, { name: "Navy", hex: "#283593" }, { name: "Teal", hex: "#00695C" },
];
/** The 24 colours of the old calendar colour API of Google ("1".."24" -> hex), each mapped to the colour Google shows for it today. All 24 map to 24 different colours. */
export const OLD_CALENDAR_COLORS: Record<string, string> = {
  "#ac725e": "#795548", "#d06b64": "#E67C73", "#f83a22": "#D50000", "#fa573c": "#F4511E", "#ff7537": "#EF6C00", "#ffad46": "#F09300",
  "#42d692": "#33B679", "#16a765": "#0B8043", "#7bd148": "#7CB342", "#b3dc6c": "#C0CA33", "#fbe983": "#E4C441", "#fad165": "#F6BF26",
  "#92e1c0": "#009688", "#9fe1e7": "#039BE5", "#9fc6e7": "#4285F4", "#4986e7": "#3F51B5", "#9a9cff": "#7986CB", "#b99aff": "#B39DDB",
  "#c2c2c2": "#283593", "#cabdbf": "#00695C", "#cca6ac": "#AD1457", "#f691b2": "#D81B60", "#cd74e6": "#9E69AF", "#a47ae2": "#8E24AA",
};
const BLUEBERRY = "#3F51B5";
const PALE_NAMES = new Set(["Lavender", "Wisteria", "Cocoa"]);
/** Greys Google may send as they are (Graphite, Birch): never shown grey, they become two deep colours (Dương 18/12). */
const GREY_TO_DEEP: Record<string, string> = { "#616161": "#283593", "#a79b8e": "#00695C" };
/** The indigo of the app: the colour of everything of mine while Google does not say which one my own calendar has. */
export const APP_INDIGO = "#4F46E5";

/** `colorId` 1-11 of an event in Google. 8 was Graphite: it is Blueberry now. */
export const EVENT_COLOR_IDS: Record<string, string> = { "1": "#7986CB", "2": "#33B679", "3": "#8E24AA", "4": "#E67C73", "5": "#F6BF26", "6": "#F4511E", "7": "#039BE5", "8": BLUEBERRY, "9": BLUEBERRY, "10": "#0B8043", "11": "#D50000" };

const parse = (hex: string): [number, number, number] | null => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim()) ?? /^#?([0-9a-f]{3})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? m[1]!.split("").map((c) => c + c).join("") : m[1]!;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};
/** Hue (0-360), saturation and lightness (0-1) of a colour. */
export function hsl(rgb: [number, number, number]): { h: number; s: number; l: number } {
  const [r, g, b] = rgb.map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s, l };
}

/**
 * Any colour Google sends (the old pale calendar colours such as "#9fe1e7", or a modern one) as a colour of the modern palette: the same hex when it is in the palette,
 * else the nearest by hue (a pale colour leans to the lighter ones). A colour with no hue (white, grey) or one that cannot be read is Blueberry.
 */
export function modernColor(raw: string | null | undefined): string {
  const rgb = raw ? parse(raw) : null;
  if (!rgb) return BLUEBERRY;
  const hex = `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
  if (hex === APP_INDIGO || PALETTE.some((p) => p.hex === hex)) return hex;
  const old = OLD_CALENDAR_COLORS[hex.toLowerCase()] ?? GREY_TO_DEEP[hex.toLowerCase()];
  if (old) return old;
  const c = hsl(rgb);
  if (c.s < 0.15) return BLUEBERRY;
  let best = PALETTE[7]!.hex;
  let bestD = Infinity;
  for (const p of PALETTE) {
    if (PALE_NAMES.has(p.name)) continue; // too pale or too grey to be picked by guess: only when Google names it exactly
    const q = hsl(parse(p.hex)!);
    const dh = Math.min(Math.abs(c.h - q.h), 360 - Math.abs(c.h - q.h)) / 180;
    const d = dh + 0.4 * Math.abs(c.l - q.l);
    if (d < bestD) { bestD = d; best = p.hex; }
  }
  return best;
}

/** The colour of an event: its own `colorId` when it has one, else the colour of its calendar. */
export const eventColor = (colorId: string | null | undefined, calendarColor: string | null | undefined): string => (colorId && EVENT_COLOR_IDS[colorId]) || modernColor(calendarColor);

const channel = (v: number): number => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
export function luminance(hex: string): number {
  const [r, g, b] = parse(hex) ?? [0, 0, 0];
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
export const contrast = (a: string, b: string): number => { const x = luminance(a); const y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

export const WHITE = "#FFFFFF";
export const DARK_TEXT = "#1F1F1F";
/** White text on a solid block, like Google (Dương 18/12): white on every palette colour except the yellow-green group (Banana, Citron, Avocado, contrast with white 1.8 or less), which takes dark text. The threshold splits exactly those two groups (the next colour, Mango, is 2.37). Everything that paints a calendar colour goes through `textOn`. */
export const MIN_WHITE_CONTRAST = 2.2;
export const textOn = (hex: string): string => (contrast(hex, WHITE) >= MIN_WHITE_CONTRAST ? WHITE : DARK_TEXT);

interface CalLike { id: string; primary: boolean; owned?: boolean; color: string | null }
/** The one colour of "Lịch của tôi" (10U-G, Dương 18/12): the colour of my primary calendar, or the indigo of the app when it is not known. My events, my other calendars, my tasks and the ticks of that group all use it. */
export const mineColor = (cals: readonly CalLike[]): string => { const p = cals.find((c) => c.primary); return p?.color ? modernColor(p.color) : APP_INDIGO; };
/** The colour of every calendar: the ones I own share `mineColor`; the others (subscribed) keep their own. */
export const colorsOf = (cals: readonly CalLike[]): Map<string, string> => { const mine = mineColor(cals); return new Map(cals.map((c) => [c.id, c.owned === false ? modernColor(c.color) : mine])); };
/** Solid block style for a colour. */
export const solid = (c: string): { backgroundColor: string; color: string } => ({ backgroundColor: c, color: textOn(c) });

// ---- the block of an event whose invitation is not accepted (10U-H): outline, not solid ----------------------------------------------------------------------------------------
const mixRgb = (a: [number, number, number], b: [number, number, number], pb: number): [number, number, number] => [0, 1, 2].map((i) => Math.round(a[i]! * (1 - pb) + b[i]! * pb)) as [number, number, number];
const toHex = (rgb: [number, number, number]): string => `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
/** The foreground and the card of the light and the dark theme (index.css), for the contrast of the ink. */
const THEMES: { fg: [number, number, number]; card: string }[] = [{ fg: [0x1e, 0x1b, 0x3a], card: "#ffffff" }, { fg: [0xe6, 0xe8, 0xf2], card: "#1a1d2b" }];
export const INK_CONTRAST = 4.5;
/** How much of the foreground colour (0-1, steps of 5%) the colour must take to read on the card in both themes. */
export function inkShare(color: string): number {
  const rgb = parse(color) ?? [0, 0, 0];
  for (let p = 0; p <= 100; p += 5) {
    if (THEMES.every((t) => contrast(toHex(mixRgb(rgb, t.fg, p / 100)), t.card) >= INK_CONTRAST)) return p / 100;
  }
  return 1;
}
/** The colour of text (and icons) on the card for a calendar colour: the colour itself, deepened toward the foreground just enough to reach a contrast of 4.5 (yellow, pink and the like need more). Works in light and dark. */
export const inkOn = (color: string): string => { const p = Math.round(inkShare(color) * 100); return p === 0 ? color : `color-mix(in srgb, ${color} ${100 - p}%, var(--foreground))`; };
/** The same ink as a hex in the given theme (for tests): the mix of the colour with the foreground of that theme. */
export const inkHex = (color: string, theme: 0 | 1): string => toHex(mixRgb(parse(color) ?? [0, 0, 0], THEMES[theme]!.fg, inkShare(color)));
export const themeCard = (theme: 0 | 1): string => THEMES[theme]!.card;
/** Outline block: the card behind, the frame and the text in the colour of the calendar. */
export const outlined = (c: string): { backgroundColor: string; color: string; boxShadow: string } => ({ backgroundColor: "var(--card)", color: inkOn(c), boxShadow: `inset 0 0 0 1.5px ${c}, 0 0 0 1px var(--card)` });
/** A thin ring of the card colour around a solid block, so blocks stacked over each other stay apart. */
export const SEPARATOR_SHADOW = "0 0 0 1px var(--card)";
export type Answer = "needsAction" | "declined" | "tentative" | "accepted" | null | undefined;
/** Answered yes, or no guests at all (null): a solid block. Not answered, maybe, declined: an outline block. */
export const isOutlined = (r: Answer): boolean => r === "needsAction" || r === "tentative" || r === "declined";
/** The style of a block of an event by my answer (or the answer of the owner of that calendar). */
export const blockStyle = (c: string, r: Answer): { backgroundColor: string; color: string; boxShadow: string } => (isOutlined(r) ? outlined(c) : { ...solid(c), boxShadow: SEPARATOR_SHADOW });
export const maybeMark = (r: Answer): string => (r === "tentative" ? "? " : "");

/** The first colour of the palette that nobody uses yet (the vivid colours first); when all 24 are used, the first of the palette again. */
const PICK_ORDER = ["Grape", "Tangerine", "Basil", "Flamingo", "Peacock", "Tomato", "Sage", "Lavender", "Banana", "Blueberry", "Raspberry", "Pumpkin", "Eucalyptus", "Cobalt", "Beetroot", "Mango", "Pistachio", "Amethyst", "Citron", "Avocado", "Cocoa", "Wisteria", "Navy", "Teal"];
export function freeColor(taken: Iterable<string>): string {
  const used = new Set([...taken].map((c) => c.toUpperCase()));
  const hex = PICK_ORDER.map((n) => PALETTE.find((p) => p.name === n)!.hex);
  return hex.find((h) => !used.has(h.toUpperCase())) ?? hex[used.size % hex.length]!;
}
