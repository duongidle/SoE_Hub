import { useSyncExternalStore } from "react";

/** A media query as a boolean that follows the window. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => { const m = window.matchMedia(query); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** A phone: under the 640px where the bottom bar, the sheets and the pinned buttons of Workhub replace the desktop ones. */
export const usePhone = (): boolean => useMedia("(max-width: 639px)");

/** The detail of a task is a fixed column from 1280px; narrower it is a drawer (Module 12 V1-B). */
export const DOCK_QUERY = "(min-width: 1280px)";
export const useDocked = (): boolean => useMedia(DOCK_QUERY);
/** The side bar of Workhub is a column from 1024px; narrower it is a strip above the screen. */
export const useWideNav = (): boolean => useMedia("(min-width: 1024px)");
