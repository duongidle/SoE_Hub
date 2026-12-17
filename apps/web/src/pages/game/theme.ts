// The ready-made looks of SoE Play (design module14, "nhạc và theme"). The host screen, the phone, the stage of the editor and the cover of a game card
// take their colours from these variables; the six answer tiles keep their own colours and shapes (players tell the answers apart by them).
// Every value is checked in test/game-theme.test.ts: white text on the three stops of the background, and the ink on white.
import type { CSSProperties } from "react";

export const THEME_IDS = ["soe", "ocean", "forest", "sunset", "night", "red", "tet"] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export interface Theme {
  id: ThemeId;
  label: string;
  /** Outside of the stage (the room around a 16:9 screen). */
  bg: string;
  /** The three stops of the gradient, dark to light. White text sits on all of them. */
  stops: [string, string, string];
  /** Top of a podium block. */
  hi: string;
  /** Text and icons on white (buttons, the question card). */
  ink: string;
  ink2: string;
  /** A very light wash of the theme (a selected option). */
  wash: string;
  /** Drawn pieces in the corners (`ThemeDecor`); only the Tết look has them. */
  decor?: "tet";
}

export const THEMES: Record<ThemeId, Theme> = {
  soe: { id: "soe", label: "Tím SoE Play", bg: "#1b0b4a", stops: ["#3b1a8c", "#5b21b6", "#6d28d9"], hi: "#8b5cf6", ink: "#5b21b6", ink2: "#4c1d95", wash: "#f5f3ff" },
  ocean: { id: "ocean", label: "Xanh biển", bg: "#082f49", stops: ["#0c4a6e", "#075985", "#0369a1"], hi: "#38bdf8", ink: "#075985", ink2: "#0c4a6e", wash: "#f0f9ff" },
  forest: { id: "forest", label: "Xanh lá", bg: "#052e16", stops: ["#14532d", "#166534", "#15803d"], hi: "#4ade80", ink: "#166534", ink2: "#14532d", wash: "#f0fdf4" },
  sunset: { id: "sunset", label: "Cam", bg: "#431407", stops: ["#7c2d12", "#9a3412", "#c2410c"], hi: "#fb923c", ink: "#9a3412", ink2: "#7c2d12", wash: "#fff7ed" },
  night: { id: "night", label: "Tối", bg: "#020617", stops: ["#0f172a", "#1e293b", "#334155"], hi: "#64748b", ink: "#1e293b", ink2: "#0f172a", wash: "#f1f5f9" },
  red: { id: "red", label: "Đỏ", bg: "#2a0505", stops: ["#7f1d1d", "#991b1b", "#b91c1c"], hi: "#fbbf24", ink: "#991b1b", ink2: "#7f1d1d", wash: "#fef2f2" },
  tet: { id: "tet", label: "Tết", bg: "#3b0a06", stops: ["#7a1410", "#a02015", "#c0431a"], hi: "#fcd34d", ink: "#9b1c14", ink2: "#7a1410", wash: "#fff7e6", decor: "tet" },
};

/** An id the server did not send (or an old room) reads as the default look. */
export const themeOf = (id: string | null | undefined): Theme => THEMES[(THEME_IDS as readonly string[]).includes(id ?? "") ? (id as ThemeId) : "soe"];

/** The CSS variables of a theme, set on the root element of a screen (`style`). */
export function themeVars(id: string | null | undefined): CSSProperties {
  const t = themeOf(id);
  return { "--gt-bg": t.bg, "--gt-1": t.stops[0], "--gt-2": t.stops[1], "--gt-3": t.stops[2], "--gt-hi": t.hi, "--gt-ink": t.ink, "--gt-ink2": t.ink2, "--gt-wash": t.wash } as CSSProperties;
}

/** The gradient as a CSS value, for a swatch that does not sit inside a themed root. */
export const themeGradient = (id: string | null | undefined): string => {
  const [a, b, c] = themeOf(id).stops;
  return `linear-gradient(140deg, ${a} 0%, ${b} 55%, ${c} 100%)`;
};

/** WCAG contrast ratio of two #rrggbb colours (a test uses it). */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
    return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
