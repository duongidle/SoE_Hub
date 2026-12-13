import { useQuery } from "@tanstack/react-query";
import { DEFAULT_THEME } from "@soe/shared";
import { isDark, PAGES, useThemeVersion } from "@/lib/appearance";
import { fetchTheme, THEME_KEY } from "@/lib/appearance-sync";
import { DecorArt } from "./decor";

/**
 * The seasonal drawing of the chosen page tone (V1.2-U18), mounted ONCE in the shell as the first child of the workspace area
 * (`relative isolate`): it sits above the workspace color and below every card, never takes a click, is clipped to the area under the top bar.
 * Dark mode: dimmer and less opaque. Still image: no motion to turn off.
 */
export function ThemeDecor() {
  const q = useQuery({ queryKey: THEME_KEY, queryFn: fetchTheme, staleTime: Infinity });
  useThemeVersion();
  const t = q.data ?? DEFAULT_THEME;
  const id = PAGES[t.page].decor;
  if (!id) return null;
  const dark = isDark(t.mode);
  return (
    <div aria-hidden data-testid="theme-decor" data-decor={id} className="pointer-events-none absolute inset-x-0 bottom-0 top-12 -z-10 overflow-hidden" style={{ ["--dw" as string]: "clamp(170px, 22vw, 300px)", ...(dark ? { filter: "brightness(.7) saturate(.8)", opacity: 0.7 } : null) }}>
      <DecorArt id={id} />
    </div>
  );
}
