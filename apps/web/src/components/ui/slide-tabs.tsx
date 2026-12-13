import * as React from "react";
import { cn } from "@/lib/utils";

interface Item<T extends string> { value: T; label: React.ReactNode; count?: number | string; testid?: string }
interface Box { x: number; w: number }

/**
 * The tabs of the top bar (V1.2-U12, grey sliding pill like Vercel): ONE grey pill sits under the open tab and slides to the new one
 * (translateX + width, 160ms, ease-out); a paler pill follows the pointer. No line, border or shadow. A tab keeps its
 * `role="tab"`, `aria-selected` and `data-testid`. With "reduce motion" the pill jumps.
 */
export function SlideTabs<T extends string>({ items, value, onChange, label, className }: { items: Item<T>[]; value: T; onChange: (v: T) => void; label: string; className?: string }) {
  const wrap = React.useRef<HTMLDivElement>(null);
  const btns = React.useRef(new Map<string, HTMLButtonElement>());
  const [sel, setSel] = React.useState<Box | null>(null);
  const [hov, setHov] = React.useState<{ value: string; box: Box; slid: boolean } | null>(null);
  const [ready, setReady] = React.useState(false);

  const boxOf = React.useCallback((v: string): Box | null => {
    const b = btns.current.get(v);
    return b ? { x: b.offsetLeft, w: b.offsetWidth } : null;
  }, []);
  const measure = React.useCallback(() => {
    setSel((p) => {
      const n = boxOf(value);
      return n && p && p.x === n.x && p.w === n.w ? p : n;
    });
    setHov((h) => {
      if (!h) return h;
      const n = boxOf(h.value);
      return n ? { ...h, box: n } : null;
    });
  }, [boxOf, value]);

  React.useEffect(() => {
    const id = requestAnimationFrame(() => setReady(true)); // the first position is not animated
    return () => cancelAnimationFrame(id);
  }, []);
  React.useEffect(() => {
    const ro = new ResizeObserver(measure);
    if (wrap.current) ro.observe(wrap.current);
    btns.current.forEach((b) => ro.observe(b));
    return () => ro.disconnect();
  }, [measure, items]);
  // The open tab comes into view when the strip scrolls sideways (a phone shows two or three tabs).
  React.useEffect(() => {
    btns.current.get(value)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [value]);

  const slide = "transition-[transform,width,opacity] duration-[160ms] ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:!transition-none";
  const showHover = hov && hov.value !== value;
  return (
    <div role="tablist" aria-label={label} className={cn("no-scrollbar flex shrink-0 items-center overflow-x-auto overflow-y-hidden", className)} onMouseLeave={() => setHov(null)}>
      <div ref={wrap} className="relative flex items-center gap-1">
        <span aria-hidden data-testid="tab-hover-pill" className={cn("pointer-events-none absolute left-0 top-1/2 h-8 rounded-lg bg-muted/60", showHover ? "opacity-100" : "opacity-0", hov?.slid && ready ? slide : "transition-opacity duration-150 motion-reduce:!transition-none")}
          style={hov ? { width: hov.box.w, transform: `translateX(${hov.box.x}px) translateY(-50%)` } : { width: 0 }} />
        <span aria-hidden data-testid="tab-pill" className={cn("pointer-events-none absolute left-0 top-1/2 h-8 rounded-lg bg-muted", ready ? slide : "")}
          style={sel ? { width: sel.w, transform: `translateX(${sel.x}px) translateY(-50%)` } : { width: 0, opacity: 0 }} />
        {items.map((it) => {
          const on = it.value === value;
          return (
            <button key={it.value} ref={(el) => { if (el) btns.current.set(it.value, el); else btns.current.delete(it.value); }} type="button" role="tab" aria-selected={on} data-testid={it.testid} onClick={() => onChange(it.value)}
              onMouseEnter={() => { const box = boxOf(it.value); if (box) setHov((h) => ({ value: it.value, box, slid: h !== null })); }}
              className={cn("relative z-10 inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[13px] outline-none transition-colors focus-visible:ring-1 focus-visible:ring-primary", on ? "font-semibold text-foreground" : "font-medium text-muted-foreground hover:text-foreground")}>
              {it.label}
              {it.count != null && <span className={cn("rounded-full px-1.5 text-xs font-normal tabular-nums", on ? "bg-foreground/10 text-foreground" : "bg-muted text-muted-foreground")}>{it.count}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
