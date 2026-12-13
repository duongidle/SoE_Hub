import * as React from "react";

/**
 * What a page can hand to the shell's top bar: the last breadcrumb (a name the menu does not know, such as a datahub
 * or a form) and its action buttons (rendered into the slot at the right of the bar, before the bell).
 */
export type LeafChip = { label: string; tone: "ok" | "warn" | "bad" | "muted" };

export type PageChrome = {
  /** `rename` makes the last crumb editable in place (the page saves the new name). */
  setLeaf: (name: string | null, rename?: (name: string) => void) => void;
  /** A small status chip next to the breadcrumb (for example the state of the article being edited). */
  setChip: (chip: LeafChip | null) => void;
  /** Called with +1 / -1 while a page has actions in the slot (the shell shows the "..." button on a narrow screen). */
  addActions: (delta: number) => void;
  /** The node the actions are portaled into (null until the shell has mounted it). */
  actionsEl: HTMLElement | null;
  /** Called with +1 / -1 while a page has page-level tabs in the sub bar (the strip shows while it has tabs or actions). */
  addTabs: (delta: number) => void;
  /** The node the page-level tabs are portaled into (left of the sub bar). */
  tabsEl: HTMLElement | null;
  /** Called with +1 / -1 while a page has a filter strip (the strip under the top bar shows while it has one). */
  addStrip: (delta: number) => void;
  /** The node the filter strip is portaled into (under the top bar). */
  stripEl: HTMLElement | null;
};

export const PageChromeContext = React.createContext<PageChrome | null>(null);

export const usePageChrome = () => React.useContext(PageChromeContext);

/** Puts the page's own name (datahub, form, plan...) at the end of the breadcrumb instead of printing another title line. */
export function useCrumbs(name: string | null | undefined, rename?: (name: string) => void) {
  const setLeaf = usePageChrome()?.setLeaf;
  const latest = React.useRef(rename);
  React.useEffect(() => { latest.current = rename; });
  const editable = !!rename;
  React.useEffect(() => {
    if (!setLeaf || !name) return;
    setLeaf(name, editable ? (n) => latest.current?.(n) : undefined);
    return () => setLeaf(null);
  }, [setLeaf, name, editable]);
}

/** Puts a status chip after the breadcrumb for as long as the page is shown. */
export function useLeafChip(label: string | null | undefined, tone: LeafChip["tone"] = "muted") {
  const setChip = usePageChrome()?.setChip;
  React.useEffect(() => {
    if (!setChip || !label) return;
    setChip({ label, tone });
    return () => setChip(null);
  }, [setChip, label, tone]);
}
