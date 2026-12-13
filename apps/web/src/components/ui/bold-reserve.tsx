import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A label that does not change its width when it turns bold (V1.2-U14/U15). The room of the heavy weight is drawn by CSS
 * (`::after` with the text from `data-label`, invisible and zero high), so the DOM holds ONE text node: screen readers and
 * `getByText` see the label once. Only a plain string can be copied by CSS; any other label is drawn as is (no reserve).
 */
export function BoldReserve({ children, on, boldClass = "font-semibold", className }: { children: ReactNode; on: boolean; boldClass?: string; className?: string }) {
  if (typeof children !== "string") return <span className={cn(on && boldClass, className)}>{children}</span>;
  return (
    <span data-label={children} className={cn("inline-flex flex-col items-center after:invisible after:block after:h-0 after:select-none after:overflow-hidden after:content-[attr(data-label)]", on ? boldClass : "", "after:font-semibold", className)}>
      {children}
    </span>
  );
}
