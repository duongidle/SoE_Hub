import * as React from "react";
import { BoldReserve } from "@/components/ui/bold-reserve";
import { cn } from "@/lib/utils";

interface Item<T extends string> { value: T; label: React.ReactNode; count?: number | string; testid?: string }
interface Box { x: number; w: number }

/**
 * The tabs of the top bar (V1.2-U15, the underline of the original mockups ThanhToan / KhuonChungV2): 13px text, 22px between tabs, the open tab
 * 600 in the main text colour and a 2px accent line right under its text (as wide as the tab, no rounding, inside the bar, above its bottom border);
 * the other tabs 400 muted. ONE line slides to the new tab (translateX + width, 160ms, ease-out); with "reduce motion" it jumps.
 * A count is a small grey number with no background. A tab keeps its `role="tab"`, `aria-selected` and `data-testid`.
 */
export function SlideTabs<T extends string>({ items, value, onChange, label, className }: { items: Item<T>[]; value: T; onChange: (v: T) => void; label: string; className?: string }) {
  const wrap = React.useRef<HTMLDivElement>(null);
  const btns = React.useRef(new Map<string, HTMLButtonElement>());
  const [sel, setSel] = React.useState<Box | null>(null);
  const [ready, setReady] = React.useState(false);

  const measure = React.useCallback(() => {
    const b = btns.current.get(value);
    const n = b ? { x: b.offsetLeft, w: b.offsetWidth } : null;
    setSel((p) => (n && p && p.x === n.x && p.w === n.w ? p : n));
  }, [value]);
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

  return (
    <div role="tablist" aria-label={label} className={cn("no-scrollbar flex h-full shrink-0 items-stretch overflow-x-auto overflow-y-hidden", className)}>
      <div ref={wrap} className="relative flex items-stretch gap-[22px]">
        <span aria-hidden data-testid="tab-pill" className={cn("pointer-events-none absolute bottom-0 left-0 h-0.5 bg-primary", ready && "transition-[transform,width] duration-[160ms] ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:!transition-none")}
          style={sel ? { width: sel.w, transform: `translateX(${sel.x}px)` } : { width: 0, opacity: 0 }} />
        {items.map((it) => {
          const on = it.value === value;
          return (
            <button key={it.value} ref={(el) => { if (el) btns.current.set(it.value, el); else btns.current.delete(it.value); }} type="button" role="tab" aria-selected={on} data-testid={it.testid} onClick={() => onChange(it.value)}
              className={cn("inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap px-0 text-[13px] outline-none transition-colors focus-visible:ring-1 focus-visible:ring-primary", on ? "font-semibold text-foreground" : "text-muted-foreground hover:text-foreground")}>
              <BoldReserve on={on}>{it.label}</BoldReserve>
              {it.count != null && <span className="text-[11px] font-normal tabular-nums text-faint">{it.count}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
