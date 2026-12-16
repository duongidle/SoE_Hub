import * as P from "@radix-ui/react-popover";
import type * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Radix gives the focus back to the trigger a moment after a panel closes (a timer). If the person has already put the focus somewhere
 * else by then (opened another panel, clicked a field), taking it back would close that other panel ("focus outside") or pull the cursor
 * out of the field: leave it where it is. Focus still on nothing (`body`) is the normal case and is given back.
 */
export function keepFocusIfMoved(e: Event) {
  const a = document.activeElement;
  if (a && a !== document.body) e.preventDefault();
}

/**
 * A panel that opens under a button, in a portal (never cut by a scroll box). Esc and a click outside close it; focus moves into
 * it and comes back to the button. `modal` traps focus in the panel and shuts the page behind it (needed when it opens from inside a dialog, whose own focus trap would otherwise pull focus back out). It never grows past the window: taller content scrolls inside.
 */
export function Popover({ trigger, children, label, align = "start", width = "w-[22rem]", open, onOpenChange, className, fixedSide, modal, onOpenAutoFocus, side, sideOffset = 4 }: { /** Which side of the trigger it opens on (default: Radix picks below); `sideOffset` is the gap in px. */ side?: "top" | "right" | "bottom" | "left"; sideOffset?: number; onOpenAutoFocus?: (e: Event) => void; modal?: boolean; fixedSide?: boolean; trigger: React.ReactNode; children: React.ReactNode; label: string; align?: "start" | "center" | "end"; width?: string; open?: boolean; onOpenChange?: (open: boolean) => void; className?: string }) {
  return (
    <P.Root open={open} onOpenChange={onOpenChange} modal={modal}>
      <P.Trigger asChild>{trigger}</P.Trigger>
      <P.Portal>
        <P.Content
          aria-label={label}
          onOpenAutoFocus={onOpenAutoFocus}
          onCloseAutoFocus={keepFocusIfMoved}
          align={align}
          side={side}
          sideOffset={sideOffset}
          collisionPadding={8}
          // `fixedSide`: stay on the same side when the content grows (a panel that flips above and below as it grows never settles).
          avoidCollisions={!fixedSide}
          // Opened from inside a dialog, the modal dialog turns pointer events off for everything outside it; the panel must still be clickable.
          style={{ pointerEvents: "auto" }}
          className={cn("contain-scroll-y z-[60] max-h-[min(80dvh,var(--radix-popover-content-available-height))] max-w-[calc(100vw-1rem)] overflow-y-auto fade-up rounded-pop bg-card p-3 text-[13px] outline-none shadow-pop", width, className)}
        >
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

/** A popover whose anchor is a point on the screen (for a menu opened from a spot of the canvas). */
export function PointPopover({ at, label, children, onClose, className }: { at: { x: number; y: number } | null; label: string; children: React.ReactNode; onClose: () => void; className?: string }) {
  return (
    <P.Root open={!!at} onOpenChange={(o) => !o && onClose()}>
      <P.Anchor asChild>
        <span aria-hidden className="pointer-events-none fixed h-px w-px" style={{ left: at?.x ?? 0, top: at?.y ?? 0 }} />
      </P.Anchor>
      <P.Portal>
        <P.Content aria-label={label} align="start" sideOffset={4} collisionPadding={8} className={cn("contain-scroll-y z-[60] max-h-[min(80dvh,var(--radix-popover-content-available-height))] min-w-52 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-pop bg-card p-1.5 text-[13px] outline-none fade-up shadow-pop", className)}>
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
