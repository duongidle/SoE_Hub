import { Search } from "lucide-react";
import type { ReactNode } from "react";
import { searchHotkeyProps } from "@/lib/search-hotkey";
import { cn } from "@/lib/utils";

/** The filter bar of a list page (module 12 mockup): one white card, one row of 38px controls; it wraps below the breakpoint. */
export function FilterCard({ children, className, testid }: { children: ReactNode; className?: string; testid?: string }) {
  return (
    <section className={cn("flex flex-wrap items-center gap-3 rounded-card border border-border bg-card px-4 py-3 shadow-card lg:flex-nowrap", className)} data-testid={testid}>
      {children}
    </section>
  );
}

/** The thin vertical line between the groups of a FilterCard (only when the row does not wrap). */
export function FilterDivider() {
  return <span className="hidden h-6 w-px shrink-0 bg-border lg:block" aria-hidden />;
}

/** The search box of a FilterCard: grey, no border, a magnifier; the "/" key jumps to it. */
export function FilterSearch({ value, onChange, placeholder, label, testid, className }: { value: string; onChange: (v: string) => void; placeholder: string; label: string; testid?: string; className?: string }) {
  return (
    <label className={cn("relative block w-full min-w-0 sm:flex-1 lg:w-72 lg:flex-none", className)}>
      <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
      <input
        {...searchHotkeyProps}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        data-testid={testid}
        className="min-h-11 w-full rounded-[11px] border border-transparent bg-muted pl-9 pr-3 text-[13px] placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/10 sm:min-h-[38px]"
      />
    </label>
  );
}
