import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/** True when the person asked the system for less motion (the layout then jumps and edges do not move). */
const query = (): MediaQueryList | null => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null);
export const reducedMotion = (): boolean => !!query()?.matches;
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    (cb) => { const q = query(); q?.addEventListener("change", cb); return () => q?.removeEventListener("change", cb); },
    reducedMotion,
    () => false,
  );
}

export interface Item { id: string; x: number; y: number }
export type Shown<T extends Item> = T & { alpha: number; exiting: boolean };

/** Duration of a slide (ms) and its curve (ease-out cubic). */
export const SLIDE_MS = 200;
const ease = (t: number): number => 1 - (1 - t) ** 3;

/**
 * The items as they are drawn: when the layout changes, items slide from where they are to their new place, a new item fades in and a removed one fades out.
 * The first render, and a person who asked for less motion, get the layout at once. Only drawing: the layout (the target) is always the one the caller passed.
 */
export function useSlide<T extends Item>(items: T[]): Shown<T>[] {
  const [shown, setShown] = useState<Shown<T>[]>(() => items.map((i) => ({ ...i, alpha: 1, exiting: false })));
  const shownRef = useRef(shown);
  useEffect(() => { shownRef.current = shown; });
  const first = useRef(true);
  const reduced = usePrefersReducedMotion();
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const prev = new Map(shownRef.current.map((s) => [s.id, s]));
    const done = (): void => setShown(items.map((i) => ({ ...i, alpha: 1, exiting: false })));
    const same = items.length === prev.size && items.every((i) => { const p = prev.get(i.id); return p && !p.exiting && p.x === i.x && p.y === i.y; });
    if (same) return;
    if (reduced) { done(); return; }
    const ids = new Set(items.map((i) => i.id));
    const leaving = shownRef.current.filter((s) => !ids.has(s.id));
    const start = performance.now();
    let raf = 0;
    const tick = (now: number): void => {
      const t = Math.min(1, (now - start) / SLIDE_MS);
      const e = ease(t);
      if (t >= 1) { done(); return; }
      setShown([
        ...items.map((i) => {
          const p = prev.get(i.id);
          return p ? { ...i, x: p.x + (i.x - p.x) * e, y: p.y + (i.y - p.y) * e, alpha: p.exiting ? Math.max(p.alpha, e) : 1, exiting: false } : { ...i, alpha: e, exiting: false };
        }),
        ...leaving.map((p) => ({ ...p, alpha: Math.min(p.alpha, 1 - e), exiting: true })),
      ]);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [items, reduced]);
  return shown;
}

const KEY = (k: string): string => `soe.automation.fold.${k}`;
/** The folded steps of one automation: kept on this machine only (not in the flow). Without a key the state lives in memory. */
export function useFolded(storeKey: string | undefined): { folded: Set<string>; toggle: (id: string) => void; open: (ids: string[]) => void } {
  const [folded, setFolded] = useState<Set<string>>(() => {
    if (!storeKey) return new Set();
    try {
      const raw = JSON.parse(localStorage.getItem(KEY(storeKey)) ?? "[]") as unknown;
      return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);
    } catch { return new Set(); }
  });
  const save = (next: Set<string>): Set<string> => {
    if (storeKey) { try { localStorage.setItem(KEY(storeKey), JSON.stringify([...next])); } catch { /* a full or blocked storage only costs the memory of what was folded */ } }
    return next;
  };
  return {
    folded,
    toggle: (id) => setFolded((cur) => { const n = new Set(cur); if (!n.delete(id)) n.add(id); return save(n); }),
    open: (ids) => setFolded((cur) => (ids.some((i) => cur.has(i)) ? save(new Set([...cur].filter((i) => !ids.includes(i)))) : cur)),
  };
}
