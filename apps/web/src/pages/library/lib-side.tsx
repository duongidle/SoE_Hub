import { Link } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { searchHotkeyProps } from "@/lib/search-hotkey";
import { ChevronDown, ListFilter, PanelLeftOpen, Plus, Search, type LucideIcon } from "lucide-react";
import { buttonClass } from "@/components/ui/form";
import { SidePanel } from "@/components/ui/side-panel";
import { cn } from "@/lib/utils";
import { SIDE_ICON_CLASS, SIDE_RAIL_CLASS, SideGroupHead, SideSearchRow, sideRowClass } from "../datahub/side-nav";

/** One row of the left panel of a library (Knowledge, AI Hub); a `to` makes it a link, otherwise a button. */
export interface LibItem { key: string; icon: LucideIcon; label: string; count?: number; /** The accent number (things to do: "Duyệt bài"). */ badge?: number; active?: boolean; onClick?: () => void; to?: string; search?: Record<string, unknown>; testid?: string }
export interface LibGroup { title: string; items: LibItem[] }

/** `onPick` runs after the row's own action (the phone list closes on a pick). */
function Row({ it, onPick }: { it: LibItem; onPick: () => void }) {
  const inner = (
    <>
      <it.icon size={16} aria-hidden strokeWidth={1.8} className={cn("shrink-0", it.active ? "text-primary" : "text-muted-foreground")} />
      <span className="min-w-0 flex-1 truncate">{it.label}</span>
      {it.count != null && <span className="num text-xs font-normal tabular-nums text-faint">{it.count}</span>}
      {it.badge != null && it.badge > 0 && <span className="num min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground" data-testid="review-count">{it.badge}</span>}
    </>
  );
  const cls = sideRowClass(!!it.active, "w-full text-left max-sm:h-11");
  return it.to ? <Link to={it.to} search={it.search as never} onClick={onPick} data-testid={it.testid} className={cls}>{inner}</Link> : <button type="button" onClick={() => { it.onClick?.(); onPick(); }} aria-current={it.active ? "true" : undefined} data-testid={it.testid} className={cls}>{inner}</button>;
}

function Rail({ it }: { it: LibItem }) {
  const cls = cn(SIDE_ICON_CLASS, it.active && "bg-primary-soft text-primary");
  const inner = (
    <>
      <it.icon size={16} aria-hidden strokeWidth={1.8} />
      {it.badge != null && it.badge > 0 && <span className="num absolute right-0.5 top-0.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground">{it.badge}</span>}
    </>
  );
  return it.to ? <Link to={it.to} search={it.search as never} aria-label={it.label} title={it.label} className={cls}>{inner}</Link> : <button type="button" aria-label={it.label} title={it.label} aria-current={it.active ? "true" : undefined} onClick={it.onClick} className={cls}>{inner}</button>;
}

/**
 * The left panel of a library page (Knowledge, AI Hub; V1.2-U16/U19), in the frame of Datahub: a main button (full width), the search row with the collapse
 * button, then groups of rows. Collapsed it is the 52px strip of icons (the main button a Plus, the search an icon that opens the panel and focuses the field,
 * a thin line between groups). Below `lg` (Dương 16/12) the panel above the list keeps the main button and the search row; the groups fold behind a
 * "Bộ lọc" button at the end of the search row, which names the filter that is on and opens the groups in place; a pick closes them again.
 */
export function LibrarySide({ collapsed, setCollapsed, action, search, groups, label }: {
  collapsed: boolean;
  setCollapsed: (v: boolean) => void;
  /** The main action of the page ("Viết bài", "Tải lên skill"); null when the person may not. */
  action: { label: string; testid: string; to?: string; onClick?: () => void } | null;
  /** The search field: it submits on Enter and after a short pause in typing (300ms). */
  search: { value: string; onChange: (v: string) => void; onSubmit: () => void; label: string; testid: string };
  groups: LibGroup[];
  label: string;
}) {
  const submitRef = useRef(search.onSubmit);
  useEffect(() => { submitRef.current = search.onSubmit; });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const id = setTimeout(() => submitRef.current(), 300);
    return () => clearTimeout(id);
  }, [search.value]);
  const inputProps = { ...searchHotkeyProps, onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === "Enter") submitRef.current(); else searchHotkeyProps.onKeyDown(e); } };
  const shown = groups.filter((g) => g.items.length > 0);
  const plus = <Plus size={14} aria-hidden />;
  // Phone: the groups are folded behind the "Bộ lọc" button (from `lg` they always show and this state is unused).
  const [open, setOpen] = useState(false);
  const listId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const close = () => { if (!open) return; setOpen(false); toggleRef.current?.focus(); };
  const items = shown.flatMap((g) => g.items);
  const on = items.filter((it) => it.active && it.key !== "all").map((it) => it.label);
  const todo = items.filter((it) => (it.badge ?? 0) > 0);
  return (
    <>
      {collapsed && (
        <aside aria-label={`${label} (thu gọn)`} className={cn(SIDE_RAIL_CLASS, "max-lg:hidden")} data-testid="lib-rail">
          <button type="button" aria-label="Mở rộng thanh trái" title="Mở rộng" onClick={() => setCollapsed(false)} className={SIDE_ICON_CLASS} data-testid="side-expand"><PanelLeftOpen size={16} aria-hidden /></button>
          {action && (action.to
            ? <Link to={action.to} aria-label={action.label} title={action.label} className="inline-flex size-9 shrink-0 items-center justify-center rounded-[9px] bg-primary text-primary-foreground shadow-btn-primary hover:bg-primary-hover" data-testid={action.testid}><Plus size={16} aria-hidden /></Link>
            : <button type="button" aria-label={action.label} title={action.label} onClick={action.onClick} className="inline-flex size-9 shrink-0 items-center justify-center rounded-[9px] bg-primary text-primary-foreground shadow-btn-primary hover:bg-primary-hover" data-testid={action.testid}><Plus size={16} aria-hidden /></button>)}
          <button type="button" aria-label={search.label} title={search.label} onClick={() => { setCollapsed(false); setTimeout(() => document.querySelector<HTMLInputElement>(`[data-testid="${search.testid}"]`)?.focus(), 50); }} className={SIDE_ICON_CLASS}><Search size={16} aria-hidden /></button>
          {shown.map((g) => (
            <div key={g.title} className="flex flex-col items-center gap-1">
              <span className="my-1 h-px w-6 bg-border-soft" aria-hidden />
              {g.items.map((it) => <Rail key={it.key} it={it} />)}
            </div>
          ))}
        </aside>
      )}
      <SidePanel className={cn("gap-0.5 max-lg:w-full max-lg:border-b max-lg:border-r-0 max-lg:px-4 max-lg:sm:px-6", collapsed && "lg:hidden")} data-testid="lib-tree" aria-label={label}>
        {action && (action.to
          ? <Link to={action.to} className={buttonClass({ className: "mb-1.5 w-full justify-center sm:!min-h-8 text-[13px]" })} data-testid={action.testid}>{plus}{action.label}</Link>
          : <button type="button" onClick={action.onClick} className={buttonClass({ className: "mb-1.5 w-full justify-center sm:!min-h-8 text-[13px]" })} data-testid={action.testid}>{plus}{action.label}</button>)}
        <SideSearchRow value={search.value} onChange={search.onChange} label={search.label} onCollapse={() => setCollapsed(true)} collapseClass="max-lg:hidden" fieldClass="max-sm:h-11" testid={search.testid} inputProps={{ ...inputProps, className: "max-sm:text-base" }}>
          {shown.length > 0 && (
            <button
              ref={toggleRef} type="button" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((v) => !v)} data-testid="lib-filter-toggle"
              className={buttonClass({ variant: "secondary", className: cn("relative max-w-[60%] shrink-0 lg:hidden", on.length > 0 && "text-primary") })}
            >
              <ListFilter size={16} aria-hidden className="shrink-0" />
              <span className="min-w-0 truncate">{on.length > 0 ? `Bộ lọc: ${on[0]}` : "Bộ lọc"}</span>
              {on.length > 1 && <><span aria-hidden className="shrink-0">+{on.length - 1}</span><span className="sr-only">, {on.slice(1).join(", ")}</span></>}
              {todo.length > 0 && <><span aria-hidden className="absolute right-1 top-1 size-2 rounded-full bg-primary" /><span className="sr-only">{todo.map((it) => `, ${it.label}: ${it.badge}`).join("")}</span></>}
              <ChevronDown size={14} aria-hidden className={cn("shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
            </button>
          )}
        </SideSearchRow>
        <div id={listId} className={cn("flex flex-col gap-0.5", !open && "max-lg:hidden")} onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
          {shown.map((g) => (
            <div key={g.title} className="flex flex-col">
              <SideGroupHead title={g.title} />
              <nav aria-label={g.title} className="flex flex-col gap-px">{g.items.map((it) => <Row key={it.key} it={it} onPick={close} />)}</nav>
            </div>
          ))}
        </div>
      </SidePanel>
    </>
  );
}
