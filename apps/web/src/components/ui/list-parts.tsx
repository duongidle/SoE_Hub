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

/** The header row of the compact table of a list page (Datahub, Dynamic Form): 12px. */
export const LIST_HEAD_CLS = "grid h-9 items-center gap-3 border-b border-border-soft bg-muted/50 px-4 text-xs font-semibold text-muted-foreground";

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
