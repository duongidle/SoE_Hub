import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "@/lib/utils";

/** Colors by meaning: ok = done, info = in progress, warn = waiting / due soon, bad = overdue / error, ai = special group / AI. */
const badgeVariants = cva("inline-flex items-center gap-[5px] rounded-full px-2 py-0.5 text-[11px] font-medium leading-[1.5]", {
  variants: {
    tone: {
      ok: "bg-ok-bg text-ok",
      info: "bg-info-bg text-info",
      warn: "bg-warn-bg text-warn",
      bad: "bg-bad-bg text-bad",
      ai: "bg-ai-bg text-ai",
      primary: "bg-primary-soft text-primary",
      muted: "bg-muted text-muted-foreground",
    },
  },
  defaultVariants: { tone: "muted" },
});

export function Badge({ className, tone, ...props }: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
