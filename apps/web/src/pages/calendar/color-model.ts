/** The colours of the Lịch (design module10 8.3, 10U-F, Dương 18/12/2026): solid blocks in the modern palette of Google Calendar, never pale, white or grey. Pure. */

export interface PaletteColor { name: string; hex: string }
/** The modern palette of Google Calendar (Graphite is left out: Blueberry takes its place). */
export const PALETTE: PaletteColor[] = [
  { name: "Tomato", hex: "#D50000" }, { name: "Flamingo", hex: "#E67C73" }, { name: "Tangerine", hex: "#F4511E" }, { name: "Banana", hex: "#F6BF26" }, { name: "Sage", hex: "#33B679" },
  { name: "Basil", hex: "#0B8043" }, { name: "Peacock", hex: "#039BE5" }, { name: "Blueberry", hex: "#3F51B5" }, { name: "Lavender", hex: "#7986CB" }, { name: "Grape", hex: "#8E24AA" },
];
const BLUEBERRY = "#3F51B5";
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
  const c = hsl(rgb);
  if (c.s < 0.15) return BLUEBERRY;
  let best = PALETTE[7]!.hex;
  let bestD = Infinity;
  for (const p of PALETTE) {
    if (p.name === "Lavender") continue; // too pale to be picked by guess: only when Google names it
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
/** White text on a solid block, like Google. Only a colour white cannot be read on (Banana) takes dark text. */
export const MIN_WHITE_CONTRAST = 2.5;
export const textOn = (hex: string): string => (contrast(hex, WHITE) >= MIN_WHITE_CONTRAST ? WHITE : DARK_TEXT);
/** The same colour, darker (for the stripes of an invitation not answered yet). */
export const darker = (c: string): string => `color-mix(in srgb, ${c} 86%, #000)`;

interface CalLike { id: string; primary: boolean; owned?: boolean; color: string | null }
/** The one colour of "Lịch của tôi" (10U-G, Dương 18/12): the colour of my primary calendar, or the indigo of the app when it is not known. My events, my other calendars, my tasks and the ticks of that group all use it. */
export const mineColor = (cals: readonly CalLike[]): string => { const p = cals.find((c) => c.primary); return p?.color ? modernColor(p.color) : APP_INDIGO; };
/** The colour of every calendar: the ones I own share `mineColor`; the others (subscribed) keep their own. */
export const colorsOf = (cals: readonly CalLike[]): Map<string, string> => { const mine = mineColor(cals); return new Map(cals.map((c) => [c.id, c.owned === false ? modernColor(c.color) : mine])); };
/** Solid block style for a colour. */
export const solid = (c: string): { backgroundColor: string; color: string } => ({ backgroundColor: c, color: textOn(c) });
