import * as P from "@radix-ui/react-popover";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useNarrow } from "./grid";

/** The element a panel sits beside: the first one with this attribute (the temporary block of a new event, or the chip of an open event). */
export const ANCHOR_ATTR = "data-cal-anchor";

/** The nearest ancestor that scrolls vertically (the box of the hours of the grid), or null. */
function scrollBoxOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowY; if (o === "auto" || o === "scroll") return p; }
  return null;
}

/**
 * A small panel beside a block of the grid, like the popup and the card of Google Calendar: it opens to the right of the block, flips to the left when
 * there is no room, and follows the block when the grid scrolls. On a phone it is a sheet at the bottom. Esc and a click outside close it unless
 * `locked` (a dialog opened from the panel is in front of it).
 */
export function AnchoredPanel({ anchor, label, onClose, locked, dim, width = "w-[23rem]", className, children, testid }: { anchor: () => HTMLElement | null; label: string; onClose: () => void; locked?: boolean; /** Hidden behind a dialog opened from it (the dialog is the only thing to look at). */ dim?: boolean; width?: string; className?: string; children: React.ReactNode; testid?: string }) {
  const narrow = useNarrow();
  const box = useRef<HTMLDivElement>(null);
  const anchorRef = useRef(anchor);
  useEffect(() => { anchorRef.current = anchor; });
  // The anchor rect is cut to the visible part of the scroll box the block sits in: a block scrolled out of sight (a new item at 21h-23h while the grid shows the morning) leaves the panel at the edge of the box, in the screen, not below it.
  // `contextElement` makes the panel follow the block when that box scrolls.
  const [virtual] = useState(() => ({ current: {
    get contextElement(): Element | undefined { return anchorRef.current() ?? undefined; },
    getBoundingClientRect: (): DOMRect => {
      const el = anchorRef.current();
      if (!el) return new DOMRect(window.innerWidth / 2, window.innerHeight / 3, 0, 0);
      const r = el.getBoundingClientRect();
      const box = scrollBoxOf(el);
      if (!box) return r;
      const c = box.getBoundingClientRect();
      const top = Math.min(Math.max(r.top, c.top), c.bottom);
      const bottom = Math.max(Math.min(r.bottom, c.bottom), top);
      return new DOMRect(r.x, top, r.width, bottom - top);
    },
  } }));
  // A new item opens its block in view (the grid opens at 7:30; "Tạo" at night, or a click low in the grid, puts the block below the fold).
  useEffect(() => { anchorRef.current()?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, []);
  useEffect(() => {
    if (!narrow) return;
    const on = (e: KeyboardEvent) => { if (e.key === "Escape" && !locked) onClose(); };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, [narrow, locked, onClose]);
  if (narrow) {
    return (
      <div className="fixed inset-0 z-[55]" data-testid={testid}>
        <div aria-hidden className="absolute inset-0 bg-overlay" onClick={() => { if (!locked) onClose(); }} />
        <div role="dialog" aria-label={label} ref={(el) => el?.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true })} className={cn("contain-scroll-y fade-up absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto rounded-t-[20px] bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-dialog", className)}>{children}</div>
      </div>
    );
  }
  return (
    <P.Root open onOpenChange={(o) => { if (!o && !locked) onClose(); }}>
      <P.Anchor virtualRef={virtual} />
      <P.Portal>
        <P.Content ref={box} aria-label={label} data-testid={testid}
          onOpenAutoFocus={(e) => { const el = box.current?.querySelector<HTMLElement>("[data-autofocus]"); if (el) { e.preventDefault(); el.focus(); } }} side="right" align="start" sideOffset={10} collisionPadding={12} avoidCollisions
          onInteractOutside={(e) => { if (locked) e.preventDefault(); }} onEscapeKeyDown={(e) => { if (locked) e.preventDefault(); }}
          style={{ pointerEvents: locked ? "none" : "auto" }}
          className={cn("contain-scroll-y fade-up max-h-[min(86dvh,var(--radix-popover-content-available-height))] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-pop bg-card p-4 text-[13px] shadow-pop outline-none", "z-[60]", dim && "opacity-0", width, className)}>
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
