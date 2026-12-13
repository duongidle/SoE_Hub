import type * as React from "react";
import { cn } from "@/lib/utils";

/** The one look of a left navigation column: a full-height strip against the left edge of the content area, white, with a soft right border. Pages put it flush (cancel the page padding) and keep their own item style. */
export const SIDE_PANEL_CLASS = "w-[228px] shrink-0 overflow-y-auto border-r border-border-soft bg-card px-2.5 py-3";

export function SidePanel({ className, ...props }: React.ComponentProps<"aside">) {
  return <aside className={cn("flex flex-col gap-1", SIDE_PANEL_CLASS, className)} {...props} />;
}
