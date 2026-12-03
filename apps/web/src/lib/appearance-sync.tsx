import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ThemePref } from "@soe/shared";
import { api } from "@/lib/api";
import { applyTheme, normalizeTheme, resetTheme } from "@/lib/appearance";

export const THEME_KEY = ["theme"] as const;
export const fetchTheme = async () => normalizeTheme((await api<{ value: unknown }>("GET", "/me/prefs/theme")).value);
export const saveTheme = (t: ThemePref) => api("PUT", "/me/prefs/theme", { value: t });

/** Mounted inside the signed-in shell: applies the saved theme, follows the system setting, and leaves Classic behind when it unmounts (sign out). */
export function ThemeSync() {
  const q = useQuery({ queryKey: THEME_KEY, queryFn: fetchTheme, staleTime: Infinity });
  const theme = q.data;
  useEffect(() => { if (theme) applyTheme(theme); }, [theme]);
  useEffect(() => {
    if (theme?.mode !== "system") return;
    const m = matchMedia("(prefers-color-scheme: dark)");
    const on = () => applyTheme(theme);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [theme]);
  useEffect(() => resetTheme, []);
  return null;
}
