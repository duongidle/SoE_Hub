import * as React from "react";
import { BoldReserve } from "@/components/ui/bold-reserve";
import { cn } from "@/lib/utils";

export interface StepperItem<T extends string> { value: T; label: React.ReactNode; count?: number | string; testid?: string }

/**
 * The steps of a flow (V1.2-U14), for the filter strip under the top bar: a small number circle and a label per step, joined by a short thin line.
 * The open step has an accent circle and a strong label; the others a grey outline and a grey label that darkens on hover. No tint, no tray.
 * It centres itself in the strip (a fixed frame, the same at every step: it never follows the panel of one step; the bold label keeps its room, so the steps do not shift); on a narrow screen it starts at the left and
 * the strip scrolls sideways. Each step is a `role="tab"` (arrow keys move between them), so the route, testids and roles of the host stay.
 */
export function Stepper<T extends string>({ items, value, onChange, label, className }: { items: StepperItem<T>[]; value: T; onChange: (v: T) => void; label: string; className?: string }) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const move = (n: number, to: number) => {
    const i = (n + to + items.length) % items.length;
    onChange(items[i]!.value);
    refs.current[i]?.focus();
  };
  return (
    <div className={cn("mx-auto shrink-0", className)}>
    <div role="tablist" aria-label={label} className="flex items-center">
      {items.map((it, n) => {
        const on = it.value === value;
        return (
          <React.Fragment key={it.value}>
            {n > 0 && <span aria-hidden className="mx-2 h-px w-6 shrink-0 bg-border sm:w-8" />}
            <button
              ref={(el) => { refs.current[n] = el; }}
              type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} data-testid={it.testid} onClick={() => onChange(it.value)}
              onKeyDown={(e) => { if (e.key === "ArrowRight") { e.preventDefault(); move(n, 1); } else if (e.key === "ArrowLeft") { e.preventDefault(); move(n, -1); } }}
              className={cn("group inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg px-1 text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-primary", on ? "font-semibold text-foreground" : "font-medium text-muted-foreground hover:text-foreground")}>
              <span aria-hidden className={cn("num grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold", on ? "bg-primary text-primary-foreground" : "text-muted-foreground ring-1 ring-inset ring-border group-hover:ring-muted-foreground")}>{n + 1}</span>
              <span className="sr-only">{n + 1}. </span>
              <BoldReserve on={on}>{it.label}</BoldReserve>
              {it.count != null && <span className="rounded-full bg-muted px-1.5 text-xs font-normal tabular-nums text-muted-foreground">{it.count}</span>}
            </button>
          </React.Fragment>
        );
      })}
    </div>
    </div>
  );
}
