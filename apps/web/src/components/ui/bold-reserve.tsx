import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A label that does not change its width when it turns bold (V1.2-U14/U15): an invisible copy in the heavy weight sits in the same grid cell,
 * so the tabs and steps around it do not shift when the open one changes. The copy is hidden from screen readers and from clicks.
 */
export function BoldReserve({ children, on, boldClass = "font-semibold", className }: { children: ReactNode; on: boolean; boldClass?: string; className?: string }) {
  return (
    <span className={cn("inline-grid", className)}>
      <span aria-hidden className={cn("invisible col-start-1 row-start-1 select-none", boldClass)}>{children}</span>
      <span className={cn("col-start-1 row-start-1", on && boldClass)}>{children}</span>
    </span>
  );
}
