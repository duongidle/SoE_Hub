import { Search } from "lucide-react";
import type { ReactNode } from "react";
import { searchHotkeyProps } from "@/lib/search-hotkey";
import { cn } from "@/lib/utils";

/** The filter bar of a list page (module 12 V1): one row of controls straight on the workspace, no card; it wraps below the breakpoint. */
export function FilterCard({ children, className, testid }: { children: ReactNode; className?: string; testid?: string }) {
  return (
    <section className={cn("flex flex-wrap items-center gap-3 lg:flex-nowrap", className)} data-testid={testid}>
      {children}
    </section>
  );
}

/** The thin vertical line between the groups of a FilterCard (only when the row does not wrap). */
export function FilterDivider() {
  return <span className="hidden h-6 w-px shrink-0 bg-border lg:block" aria-hidden />;
}

/** The search box of a FilterCard: 240px, white with a thin border, a magnifier; the "/" key jumps to it. */
export function FilterSearch({ value, onChange, placeholder, label, testid, className }: { value: string; onChange: (v: string) => void; placeholder: string; label: string; testid?: string; className?: string }) {
  return (
    <label className={cn("relative block w-full min-w-0 sm:flex-1 lg:w-60 lg:flex-none", className)}>
      <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
      <input
        {...searchHotkeyProps}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        data-testid={testid}
        className="min-h-11 w-full rounded-[11px] border border-border bg-card pl-9 pr-3 text-[13px] placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/10 sm:min-h-[38px]"
      />
    </label>
  );
}

/** The empty space that pushes the view switch to the right end of a FilterCard. */
export function FilterSpacer() {
  return <span className="hidden flex-1 lg:block" aria-hidden />;
}
