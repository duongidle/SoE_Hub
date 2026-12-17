import { Search } from "lucide-react";
import * as React from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePageChrome } from "@/lib/page-chrome";
import { searchHotkeyProps } from "@/lib/search-hotkey";
import { cn } from "@/lib/utils";

/** True inside the filter strip: Segmented draws itself in the Base style there, FilterSearch/FilterDivider fit the strip. */
export const FilterStripContext = React.createContext(false);

/**
 * The filter strip of a list page (V1-U22): inside the shell it is portaled into the strip right under the top bar (full width, card
 * background, a thin line below, fixed while the page scrolls, 48px). Outside the shell it stays a plain row where it is written.
 */
export function FilterCard({ children, className, testid, inline }: { children: ReactNode; className?: string; testid?: string; inline?: boolean }) {
  const chrome = usePageChrome();
  const add = chrome?.addStrip;
  React.useLayoutEffect(() => {
    if (!add || inline) return;
    add(1);
    return () => add(-1);
  }, [add, inline]);
  if (inline) {
    // A page that has its own tab bar keeps the strip under it, so switching tabs never moves the tab bar.
    return (
      <FilterStripContext.Provider value>
        <section className={cn("flex min-h-12 flex-wrap items-center gap-3 border-b border-border-soft bg-card px-4 py-1.5 sm:px-6", className)} data-testid={testid}>{children}</section>
      </FilterStripContext.Provider>
    );
  }
  if (chrome?.stripEl) {
    return createPortal(<FilterStripContext.Provider value><div data-testid={testid} className="contents">{children}</div></FilterStripContext.Provider>, chrome.stripEl);
  }
  return (
    <section className={cn("flex flex-wrap items-center gap-3 lg:flex-nowrap", className)} data-testid={testid}>
      {children}
    </section>
  );
}

/** The thin vertical line between the groups of a FilterCard (only when the row does not wrap). */
export function FilterDivider() {
  const strip = React.useContext(FilterStripContext);
  return <span className={cn("h-5 w-px shrink-0 bg-border-soft", !strip && "hidden bg-border lg:block")} aria-hidden />;
}

/** The search box of a FilterCard: 240px, white with a thin border, a magnifier; the "/" key jumps to it. */
export function FilterSearch({ value, onChange, placeholder, label, testid, className }: { value: string; onChange: (v: string) => void; placeholder: string; label: string; testid?: string; className?: string }) {
  const strip = React.useContext(FilterStripContext);
  return (
    <label className={cn("relative block w-full min-w-0 sm:flex-1 lg:w-60 lg:flex-none", strip && "!w-60 !flex-none shrink-0 max-sm:!w-9 max-sm:focus-within:!w-48", className, strip && "lg:!w-60")}>
      <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
      <input
        {...searchHotkeyProps}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        data-testid={testid}
        className={cn("min-h-11 w-full rounded-[10px] bg-card pl-9 pr-8 text-[13px] shadow-btn-secondary placeholder:text-faint focus:outline-none focus:shadow-[inset_0_0_0_1px_var(--primary)] sm:min-h-[36px]", strip && "max-sm:pr-0 max-sm:placeholder:text-transparent")}
      />
      <kbd aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-border-soft px-1.5 text-[10px] leading-4 text-faint sm:block">/</kbd>
    </label>
  );
}

/** The empty space that pushes the view switch to the right end of a FilterCard. */
export function FilterSpacer() {
  const strip = React.useContext(FilterStripContext);
  return <span className={cn("flex-1", !strip && "hidden lg:block")} aria-hidden />;
}
