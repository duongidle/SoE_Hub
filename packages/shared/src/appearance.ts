import { z } from "zod";

/**
 * Personal appearance (12H-47): the codes a person may choose. The server accepts only these codes; the web app maps each code to
 * its colors (`apps/web/src/lib/appearance.ts`). Adding a choice = add the code here and its tokens there (a type check forces both).
 */
export const THEME_MODES = ["light", "dark", "system"] as const;
export const ACCENT_IDS = ["classic", "blue", "teal", "green", "orange", "pink", "maroon", "slate"] as const;
export const BACKDROP_IDS = [
  "classic",
  "solid-mist", "solid-cream", "solid-mint", "solid-blush", "solid-sky", "solid-charcoal",
  "grad-dawn", "grad-ocean", "grad-meadow", "grad-dusk",
  "img-binh-minh", "img-bien", "img-rung", "img-hoang-hon", "img-suong-mai", "img-dem", "img-oai-huong", "img-sa-mac",
] as const;
export const PAGE_IDS = ["classic", "grey", "cream", "sky", "mint", "lilac"] as const;

export type ThemeMode = (typeof THEME_MODES)[number];
export type AccentId = (typeof ACCENT_IDS)[number];
export type BackdropId = (typeof BACKDROP_IDS)[number];
export type PageId = (typeof PAGE_IDS)[number];

/** The value of the `theme` preference: codes only, never color values. */
export const ThemePrefSchema = z.object({
  mode: z.enum(THEME_MODES),
  accent: z.enum(ACCENT_IDS),
  backdrop: z.enum(BACKDROP_IDS),
  page: z.enum(PAGE_IDS),
}).strict();
export type ThemePref = z.infer<typeof ThemePrefSchema>;

/** "Classic" = the look the app had before 12H-47. */
export const DEFAULT_THEME: ThemePref = { mode: "light", accent: "classic", backdrop: "classic", page: "classic" };
