import { MoreHorizontal } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/form";
import { Menu, MenuItem } from "@/components/ui/dropdown";

const GAP = 4;
/** Room kept for the "+n" button. */
const MORE_W = 56;

/**
 * A row of tabs that never cuts a tab short: the tabs that do not fit go into a "+n" menu at the end of the row. The open tab always
 * stays in the row (it takes the place of the last tab that fits). The width of each tab is measured (ResizeObserver) on a hidden copy
 * made by `renderMeasure`, which must have the same size as the real tab, so the row never guesses from the number of tabs.
 */
export function FitTabs<T extends { id: string }>({ items, activeId, renderTab, renderMeasure, label, onSelect, menuLabel, inline, children }: {
  items: T[];
  activeId?: string;
  /** The tabs that are shown (the caller may wrap them, e.g. in a drag-and-drop context). */
  renderTab: (visible: T[]) => React.ReactNode;
  /** A copy of one tab for measuring only: no test id, no role, no handlers. */
  renderMeasure: (item: T, active: boolean) => React.ReactNode;
  label: string;
  onSelect: (item: T) => void;
  menuLabel: (item: T) => React.ReactNode;
  /** `children` sit right after the last tab (inside the measured row) instead of at the far end of the row. */
  inline?: boolean;
  /** After the tabs, kept in the row (for example the "+" button). */
  children?: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const meas = useRef<HTMLDivElement>(null);
  const kids = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<string[] | null>(null);

  useLayoutEffect(() => {
    const b = box.current;
    const m = meas.current;
    if (!b || !m) return;
    const compute = () => {
      const w = new Map<string, number>();
      for (const el of Array.from(m.children) as HTMLElement[]) w.set(el.dataset.id ?? "", el.getBoundingClientRect().width + GAP);
      const avail = b.clientWidth - (kids.current ? kids.current.offsetWidth + GAP : 0);
      const ids = items.map((t) => t.id);
      const total = ids.reduce((s, id) => s + (w.get(id) ?? 0), 0);
      let next: string[];
      if (total <= avail + GAP) next = ids;
      else {
        next = [];
        let sum = 0;
        for (const id of ids) {
          const x = w.get(id) ?? 0;
          if (sum + x > avail - MORE_W) break;
          next.push(id);
          sum += x;
        }
        if (activeId && ids.includes(activeId) && !next.includes(activeId)) {
          const need = w.get(activeId) ?? 0;
          while (next.length > 0 && sum + need > avail - MORE_W) sum -= w.get(next.pop()!) ?? 0;
          next.push(activeId);
        }
        if (next.length === 0 && ids[0]) next = [ids[0]];
      }
      setShown((prev) => (prev && prev.length === next.length && prev.every((x, i) => x === next[i]) ? prev : next));
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(b);
    ro.observe(m);
    if (kids.current) ro.observe(kids.current);
    return () => ro.disconnect();
  }, [items, activeId, renderMeasure]);

  const visible = shown ? shown.map((id) => items.find((t) => t.id === id)).filter((t): t is T => !!t) : items;
  const hidden = items.filter((t) => !visible.includes(t));
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <div ref={box} className="relative flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
        {renderTab(visible)}
        {hidden.length > 0 && (
          <Menu align="start" trigger={<Button variant="ghost" aria-label={`${label}: còn ${hidden.length} tab`} title={label} className="shrink-0 !gap-1 !px-2 !text-xs"><MoreHorizontal size={16} aria-hidden />+{hidden.length}</Button>}>
            {hidden.map((t) => <MenuItem key={t.id} onSelect={() => onSelect(t)}>{menuLabel(t)}</MenuItem>)}
          </Menu>
        )}
        {inline && children && <div ref={kids} className="flex shrink-0 items-center">{children}</div>}
        <div ref={meas} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 flex h-0 w-max gap-1 overflow-hidden whitespace-nowrap">
          {items.map((t) => <div key={t.id} data-id={t.id} className="shrink-0">{renderMeasure(t, t.id === activeId)}</div>)}
        </div>
      </div>
      {!inline && children}
    </div>
  );
}
