import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/** The list frame of the onboarding screens: a list never makes the page longer. From lg up the list has a maximum height and scrolls inside; below lg (a phone) there is no scroll inside a scroll: the first few rows, then "Xem tất cả (n)". */
export const PHONE_ROWS = 5;
const WIDE = "(min-width: 1024px)";

export function useWide(): boolean {
  const [wide, setWide] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(WIDE).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const q = window.matchMedia(WIDE);
    const on = () => setWide(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return wide;
}

/** The box with a maximum height (px, or a CSS length). A soft fade at the bottom says there is more; the box takes the keyboard (arrow keys scroll it). Below lg it is only a wrapper. */
export function ScrollFrame({ max = 360, label, className, testid, children }: { max?: number | string; label: string; className?: string; testid?: string; children: React.ReactNode }) {
  const wide = useWide();
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const measure = () => {
    const el = box.current;
    if (!el) return;
    const v = el.scrollHeight - el.scrollTop - el.clientHeight > 4;
    setMore((p) => (p === v ? p : v));
  };
  useEffect(() => {
    if (!wide || !box.current || !inner.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(box.current);
    ro.observe(inner.current);
    return () => ro.disconnect();
  }, [wide]);
  if (!wide) return <div className={className} data-testid={testid}>{children}</div>;
  return (
    <div className={cn("relative", className)} data-testid={testid}>
      <div ref={box} role="region" aria-label={label} tabIndex={0} onScroll={measure} style={{ maxHeight: max }} className="contain-scroll-y overflow-y-auto rounded-md outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
        <div ref={inner}>{children}</div>
      </div>
      {more && <div aria-hidden data-testid="scroll-more" className="pointer-events-none absolute inset-x-0 bottom-0 h-8 rounded-b-md" style={{ background: "linear-gradient(to top, var(--card), transparent)" }} />}
    </div>
  );
}

/** From lg up every row; below lg the first rows and the button that opens the rest on the spot. */
export function useCap<T>(items: T[], rows = PHONE_ROWS): { shown: T[]; button: React.ReactNode } {
  const wide = useWide();
  const [all, setAll] = useState(false);
  if (wide || all || items.length <= rows) return { shown: items, button: null };
  return {
    shown: items.slice(0, rows),
    button: <button type="button" onClick={() => setAll(true)} className="mt-2 h-9 w-full rounded-[10px] bg-workspace text-xs font-semibold text-primary transition-colors hover:bg-primary-soft" data-testid="onb-all">Xem tất cả ({items.length})</button>,
  };
}
