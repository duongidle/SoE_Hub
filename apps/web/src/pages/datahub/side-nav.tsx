import { Link } from "@tanstack/react-router";
import { BarChart3, PanelLeftClose, PanelLeftOpen, Search, Table2 } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { SortableItem, SortableRoot, splitRuns } from "./sortable";

/** One row of the left bar: a table or a dashboard. */
export interface SideEntry {
  id: string;
  name: string;
  to: string;
  params?: Record<string, string>;
  icon: React.ReactNode;
  /** Small text at the right (a count, "Gộp"...). */
  extra?: React.ReactNode;
  /** Neighbours with the same `group` and `drag` form one drag list. */
  group?: string;
  drag?: boolean;
  /** The "..." menu button of the row (the host gives it only for the open row). */
  menu?: React.ReactNode;
  testid?: string;
}

const KEY = "soe.sidenav.collapsed";
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").toLowerCase();

function useCollapsed() {
  // A narrow window starts collapsed (the panel then opens over the page).
  const [c, setC] = useState(() => {
    try {
      const v = localStorage.getItem(KEY);
      if (v !== null) return v === "1";
    } catch { /* no storage: the choice does not survive a reload */ }
    return typeof window !== "undefined" && window.innerWidth < 768;
  });
  const set = (v: boolean) => {
    setC(v);
    try { localStorage.setItem(KEY, v ? "1" : "0"); } catch { /* ignore */ }
  };
  return [c, set] as const;
}

const ADD_BTN = "inline-flex size-6 items-center justify-center rounded-[7px] text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
/** The class of a small "+" button of a group head: hosts pass the trigger themselves (a plain button, or the trigger of a menu). */
export const SIDE_ADD_BTN = ADD_BTN;

function Row({ t, currentId, box }: { t: SideEntry; currentId?: string; box?: Record<string, unknown> }) {
  const on = t.id === currentId;
  const L = Link as unknown as React.ComponentType<Record<string, unknown>>;
  return (
    <li {...box} className={cn("group relative", box?.className as string | undefined)}>
      <L to={t.to} params={t.params} draggable={false} title={t.name} aria-current={on ? "page" : undefined} data-testid={t.testid} className={cn("flex h-[34px] items-center gap-2 rounded-[9px] px-2.5 text-[13px] transition-colors", t.menu ? "pr-8" : undefined, on ? "bg-primary-soft font-semibold text-primary" : "text-foreground hover:bg-muted")}>
        {t.icon}
        <span className="min-w-0 flex-1 truncate">{t.name}</span>
        {t.extra}
      </L>
      {t.menu && <div className="absolute right-1 top-1/2 -translate-y-1/2">{t.menu}</div>}
    </li>
  );
}

function Group({ title, add, items, currentId, onReorder, dragOn }: { title: string; add?: React.ReactNode; items: SideEntry[]; currentId?: string; onReorder?: (ids: string[], group: string) => void; dragOn: boolean }) {
  const runs = splitRuns(items, (t) => `${dragOn && t.drag ? "1" : "0"}|${t.group ?? ""}`);
  return (
    <section aria-label={title} className="flex flex-col gap-px">
      <div className="flex h-8 items-center gap-1.5 pl-2.5 pr-1 pt-2">
        <h2 className="flex-1 text-xs font-semibold text-muted-foreground">{title}</h2>
        {add}
      </div>
      <ul className="flex flex-col gap-px">
        {runs.map((run) =>
          dragOn && run[0]!.drag && onReorder ? (
            <SortableRoot key={run[0]!.id} ids={run.map((t) => t.id)} axis="y" keyboard={false} onReorder={(ids) => onReorder(ids, run[0]!.group ?? "")}>
              {run.map((t) => <SortableItem key={t.id} id={t.id} axis="y" whole render={(box) => <Row t={t} currentId={currentId} box={box} />} />)}
            </SortableRoot>
          ) : (
            run.map((t) => <Row key={t.id} t={t} currentId={currentId} />)
          ),
        )}
      </ul>
    </section>
  );
}

/**
 * The left bar shared by Quản lý Deal and Datahub (V1-D): a search box over both groups, "Bảng" and "Dashboard" with a "+" each, the open one tinted,
 * a drag inside each group (the mouse drags after 5px; the host's row menu has "Chuyển lên / xuống" for the keyboard), and a collapse to a 52px strip.
 * Replaces the "Dữ liệu | Dashboard" switch and the strip of tabs. `dashboards` null: the person has no dashboards here (the group is not drawn).
 */
export function SideNav({ tables, dashboards, tableId, dashboardId, onReorderTables, onReorderDashboards, tableAdd, dashAdd, first }: {
  tables: SideEntry[];
  dashboards: SideEntry[] | null;
  tableId?: string;
  dashboardId?: string;
  onReorderTables?: (ids: string[], group: string) => void;
  onReorderDashboards?: (ids: string[], group: string) => void;
  tableAdd?: React.ReactNode;
  dashAdd?: React.ReactNode;
  /** Where the two icons of the collapsed strip go when nothing is open. */
  first?: { table?: SideEntry; dashboard?: SideEntry };
}) {
  const [collapsed, setCollapsed] = useCollapsed();
  const [q, setQ] = useState("");
  const term = fold(q.trim());
  const pick = (l: SideEntry[]) => (term ? l.filter((t) => fold(t.name).includes(term)) : l);
  const tl = pick(tables);
  const dl = dashboards ? pick(dashboards) : null;
  const L = Link as unknown as React.ComponentType<Record<string, unknown>>;
  const iconLink = "inline-flex size-9 items-center justify-center rounded-[9px] text-muted-foreground hover:bg-muted hover:text-foreground";
  const tableLink = tables.find((t) => t.id === tableId) ?? first?.table ?? tables[0];
  const dashLink = dashboards?.find((t) => t.id === dashboardId) ?? first?.dashboard ?? dashboards?.[0];
  return (
    <div className={cn("relative shrink-0", collapsed ? "w-[52px]" : "w-[228px] max-md:w-[52px]")} data-testid="side-nav" data-collapsed={collapsed ? "true" : "false"}>
      {collapsed ? (
        <aside aria-label="Bảng và dashboard" className="flex h-full w-[52px] flex-col items-center gap-1 border-r border-border-soft bg-card py-3">
          <button type="button" aria-label="Mở rộng thanh trái" title="Mở rộng" onClick={() => setCollapsed(false)} className={iconLink} data-testid="side-expand"><PanelLeftOpen size={16} aria-hidden /></button>
          {tableLink && <L to={tableLink.to} params={tableLink.params} aria-label="Bảng" title="Bảng" className={cn(iconLink, tableId && "bg-primary-soft text-primary")}><Table2 size={16} aria-hidden /></L>}
          {dashLink && <L to={dashLink.to} params={dashLink.params} aria-label="Dashboard" title="Dashboard" className={cn(iconLink, dashboardId && "bg-primary-soft text-primary")}><BarChart3 size={16} aria-hidden /></L>}
        </aside>
      ) : (
        <aside aria-label="Bảng và dashboard" className="flex h-full w-[228px] flex-col gap-1 overflow-y-auto border-r border-border-soft bg-card px-2.5 py-3 max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-30 max-md:shadow-lg">
          <div className="flex items-center gap-1.5">
            <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-[9px] bg-muted px-2.5 text-muted-foreground focus-within:ring-2 focus-within:ring-ring">
              <Search size={14} aria-hidden className="shrink-0" />
              <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tìm bảng hoặc dashboard" placeholder="Tìm kiếm" autoComplete="off" className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground" />
            </label>
            <button type="button" aria-label="Thu gọn thanh trái" title="Thu gọn" onClick={() => setCollapsed(true)} className="inline-flex size-7 shrink-0 items-center justify-center rounded-[7px] text-muted-foreground hover:bg-muted" data-testid="side-collapse"><PanelLeftClose size={16} aria-hidden /></button>
          </div>
          <Group title="Bảng" add={tableAdd} items={tl} currentId={tableId} onReorder={onReorderTables} dragOn={!term} />
          {dl && <Group title="Dashboard" add={dashAdd} items={dl} currentId={dashboardId} onReorder={onReorderDashboards} dragOn={!term} />}
          {term && tl.length === 0 && (dl?.length ?? 0) === 0 && <p className="px-2.5 py-3 text-xs text-muted-foreground">Không có mục nào khớp.</p>}
        </aside>
      )}
    </div>
  );
}
