import { Search } from "lucide-react";
import { useState, type ReactNode } from "react";

/** Parts shared by the list pages of Datahub and Dynamic Form (module 12 mockup "split studio"). */

/** A block title of the page: a small coloured bar, 13px/600 capitals. */
export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">
      <span aria-hidden className="h-4 w-1.5 rounded-full bg-primary" />
      {children}
    </h2>
  );
}

/** The search box of the control row (250px from 640px up, the rest of the row below it). */
export function ListSearch({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  return (
    <label className="relative block flex-1 sm:w-[250px] sm:flex-none">
      <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        className="h-9 w-full rounded-[11px] border border-border bg-card pl-9 pr-3 text-[13px] shadow-2xs placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/10"
      />
    </label>
  );
}

export type ListView = "grid" | "list";

/** Card or list mode of a list page, kept in localStorage under `key` (default: cards). */
export function useListView(key: string): [ListView, (v: ListView) => void] {
  const [view, setViewState] = useState<ListView>(() => {
    try {
      return localStorage.getItem(key) === "list" ? "list" : "grid";
    } catch {
      return "grid";
    }
  });
  const setView = (v: ListView) => {
    setViewState(v);
    try {
      localStorage.setItem(key, v);
    } catch {
      /* private mode: the choice just is not kept */
    }
  };
  return [view, setView];
}
