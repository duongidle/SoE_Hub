import { Link, useNavigate } from "@tanstack/react-router";
import { BarChart3, PanelLeftClose, PanelLeftOpen, Search, Table2 } from "lucide-react";
import { useState } from "react";
import { SubBarTabs } from "@/components/ui/sub-bar";
import { SidePanel } from "@/components/ui/side-panel";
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

/** The collapsed state of a left panel, kept in localStorage under `key` (Datahub and Quản lý Deal share the default key). */
export function useCollapsed(key: string = KEY) {
  // A narrow window starts collapsed (the panel then opens over the page).
  const [c, setC] = useState(() => {
    try {
      const v = localStorage.getItem(key);
      if (v !== null) return v === "1";
    } catch { /* no storage: the choice does not survive a reload */ }
    return typeof window !== "undefined" && window.innerWidth < 768;
  });
  const set = (v: boolean) => {
    setC(v);
    try { localStorage.setItem(key, v ? "1" : "0"); } catch { /* ignore */ }
  };
  return [c, set] as const;
}

const ADD_BTN = "inline-flex size-6 items-center justify-center rounded-[7px] text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary";
/** The class of a small "+" button of a group head: hosts pass the trigger themselves (a plain button, or the trigger of a menu). */
export const SIDE_ADD_BTN = ADD_BTN;

/** The collapsed left panel: a 52px strip of icons (same for every module), and one icon button of it. */
export const SIDE_RAIL_CLASS = "flex h-full w-[52px] shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-border-soft bg-card py-3";
export const SIDE_ICON_CLASS = "relative inline-flex size-9 shrink-0 items-center justify-center rounded-[9px] text-muted-foreground hover:bg-muted hover:text-foreground";

/** The class of one row of a left panel (Datahub, Quản lý Deal, Knowledge): 34px, icon 16 + text 13px, the open row tinted. */
export const sideRowClass = (on: boolean, extra?: string) => cn("flex h-[34px] items-center gap-2 rounded-[9px] px-2.5 text-[13px] transition-colors", extra, on ? "bg-primary-soft font-semibold text-primary" : "text-foreground hover:bg-muted");

/** The search row at the top of a left panel: a grey search field and the collapse button (same for every module). */
export function SideSearchRow({ value, onChange, label, placeholder = "Tìm kiếm", onCollapse, collapseClass, fieldClass, inputProps, testid, children }: { collapseClass?: string; /** Extra classes of the grey field (a phone makes it 44px tall). */ fieldClass?: string; value: string; onChange: (v: string) => void; label: string; placeholder?: string; onCollapse: () => void; inputProps?: React.InputHTMLAttributes<HTMLInputElement>; testid?: string; /** Put after the collapse button (the phone "Bộ lọc" button of a library). */ children?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <label className={cn("flex h-8 min-w-0 flex-1 items-center gap-2 rounded-[9px] bg-muted px-2.5 text-muted-foreground focus-within:ring-1 focus-within:ring-primary", fieldClass)}>
        <Search size={14} aria-hidden className="shrink-0" />
        <input {...inputProps} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} placeholder={placeholder} autoComplete="off" data-testid={testid} className={cn("min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground", inputProps?.className)} />
      </label>
      <button type="button" aria-label="Thu gọn thanh trái" title="Thu gọn" onClick={onCollapse} className={cn("inline-flex size-7 shrink-0 items-center justify-center rounded-[7px] text-muted-foreground hover:bg-muted", collapseClass)} data-testid="side-collapse"><PanelLeftClose size={16} aria-hidden /></button>
      {children}
    </div>
  );
}

/** The head of a group of rows (38px, small bold muted title, room for a "+" at the right). */
export function SideGroupHead({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex min-h-[38px] items-center gap-1.5 pb-1 pr-1 pt-2.5">
      <span className="flex-1 pl-2.5 text-xs font-semibold text-muted-foreground">{title}</span>
      {children}
    </div>
  );
}

function Row({ t, currentId, box }: { t: SideEntry; currentId?: string; box?: Record<string, unknown> }) {
  const on = t.id === currentId;
  const L = Link as unknown as React.ComponentType<Record<string, unknown>>;
  return (
    <li {...box} className={cn("group relative", box?.className as string | undefined)}>
      <L to={t.to} params={t.params} draggable={false} title={t.name} aria-current={on ? "page" : undefined} data-testid={t.testid} className={sideRowClass(on, t.menu ? "pr-8" : undefined)}>
        {t.icon}
        <span className="min-w-0 flex-1 truncate">{t.name}</span>
        {t.extra}
      </L>
      {t.menu && <div className="absolute right-1 top-1/2 -translate-y-1/2">{t.menu}</div>}
    </li>
  );
}

function Group({ title, items, currentId, onReorder, dragOn }: { title: string; items: SideEntry[]; currentId?: string; onReorder?: (ids: string[], group: string) => void; dragOn: boolean }) {
  const runs = splitRuns(items, (t) => `${dragOn && t.drag ? "1" : "0"}|${t.group ?? ""}`);
  return (
    <section aria-label={title} className="flex flex-col gap-px">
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
 * The left bar shared by Quản lý Deal and Datahub (V1-D, two tabs since V1-U3): a search box over both lists, then a "Bảng n | Dashboard n" switch with one "+" that
 * adds the kind of the open tab (the count follows the search); only the list of the open tab is drawn, and pressing a tab does not navigate. The tab follows the page
 * (a dashboard open: Dashboard, else Bảng). The open row is tinted,
 * a drag inside each list (the mouse drags after 5px; the host's row menu has "Chuyển lên / xuống" for the keyboard), and a collapse to a 52px strip.
 * Replaces the "Dữ liệu | Dashboard" switch and the strip of tabs. `dashboards` null: the person has no dashboards here (no tabs, only the tables and their "+").
 */
export function SideNav({ tables, dashboards, tableId, dashboardId, onReorderTables, onReorderDashboards, tableAdd, dashAdd, first, dashboardsFirst, extraTabs }: {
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
  /** Quản lý Deal: the tabs read "Dashboard | Bảng" and nothing open starts on Dashboard. */
  dashboardsFirst?: boolean;
  /** More tabs after Dashboard | Bảng that open another page of the module (Quản lý Deal: Thanh toán và com, Chốt kỳ). */
  extraTabs?: { value: string; label: string; to: string; testid?: string }[];
}) {
  const nav = useNavigate();
  const [collapsed, setCollapsed] = useCollapsed();
  const [q, setQ] = useState("");
  const term = fold(q.trim());
  const pick = (l: SideEntry[]) => (term ? l.filter((t) => fold(t.name).includes(term)) : l);
  const tl = pick(tables);
  const dl = dashboards ? pick(dashboards) : null;
  const hasDash = dl !== null;
  const [tab, setTab] = useState<"tables" | "dashboards">(dashboardId || (dashboardsFirst && !tableId) ? "dashboards" : "tables");
  // The tab follows the page when the open kind changes (set during render, not in an effect).
  const openKind = dashboardId ? "dashboards" : tableId ? "tables" : null;
  const [seenKind, setSeenKind] = useState(openKind);
  if (openKind !== seenKind) { setSeenKind(openKind); if (openKind) setTab(openKind); }
  const shownTab = hasDash ? tab : "tables";
  const L = Link as unknown as React.ComponentType<Record<string, unknown>>;
  const iconLink = SIDE_ICON_CLASS;
  const tableLink = tables.find((t) => t.id === tableId) ?? first?.table ?? tables[0];
  const dashLink = dashboards?.find((t) => t.id === dashboardId) ?? first?.dashboard ?? dashboards?.[0];
  const extra = extraTabs ?? [];
  const baseItems = dl
    ? dashboardsFirst
      ? [{ value: "dashboards" as const, label: "Dashboard", count: dl.length, testid: "side-tab-dashboards" }, { value: "tables" as const, label: "Bảng", count: tl.length, testid: "side-tab-tables" }]
      : [{ value: "tables" as const, label: "Bảng", count: tl.length, testid: "side-tab-tables" }, { value: "dashboards" as const, label: "Dashboard", count: dl.length, testid: "side-tab-dashboards" }]
    : extra.length ? [{ value: "tables" as const, label: "Bảng", count: tl.length, testid: "side-tab-tables" }] : [];
  const tabItems: { value: string; label: string; count?: number; testid?: string }[] = [...baseItems, ...extra.map((e) => ({ value: e.value, label: e.label, testid: e.testid }))];
  return (
    <div className={cn("relative shrink-0", collapsed ? "w-[52px]" : "w-[228px] max-md:w-[52px]")} data-testid="side-nav" data-collapsed={collapsed ? "true" : "false"}>
      {(hasDash || extra.length > 0) && <SubBarTabs label="Bảng hoặc dashboard" value={shownTab as string} onChange={(v) => { const e = extra.find((x) => x.value === v); if (e) { void nav({ to: e.to }); return; } setTab(v as "tables" | "dashboards"); setCollapsed(false); }} items={tabItems} />}
      {collapsed ? (
        <aside aria-label="Bảng và dashboard" className="flex h-full w-[52px] flex-col items-center gap-1 border-r border-border-soft bg-card py-3">
          <button type="button" aria-label="Mở rộng thanh trái" title="Mở rộng" onClick={() => setCollapsed(false)} className={iconLink} data-testid="side-expand"><PanelLeftOpen size={16} aria-hidden /></button>
          {tableLink && <L to={tableLink.to} params={tableLink.params} aria-label="Bảng" title="Bảng" className={cn(iconLink, tableId && "bg-primary-soft text-primary")}><Table2 size={16} aria-hidden /></L>}
          {dashLink && <L to={dashLink.to} params={dashLink.params} aria-label="Dashboard" title="Dashboard" className={cn(iconLink, dashboardId && "bg-primary-soft text-primary")}><BarChart3 size={16} aria-hidden /></L>}
        </aside>
      ) : (
        <SidePanel aria-label="Bảng và dashboard" className="h-full gap-0.5 max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-30 max-md:shadow-lg">
          <SideSearchRow value={q} onChange={setQ} label="Tìm bảng hoặc dashboard" onCollapse={() => setCollapsed(true)} />
          <SideGroupHead title={shownTab === "tables" ? "Bảng" : "Dashboard"}>{shownTab === "tables" ? tableAdd : dashAdd}</SideGroupHead>
          {shownTab === "tables" ? <Group title="Bảng" items={tl} currentId={tableId} onReorder={onReorderTables} dragOn={!term} /> : dl && <Group title="Dashboard" items={dl} currentId={dashboardId} onReorder={onReorderDashboards} dragOn={!term} />}
          {term && (shownTab === "tables" ? tl.length === 0 : (dl?.length ?? 0) === 0) && <p className="px-2.5 py-3 text-xs text-muted-foreground">Không có mục nào khớp.</p>}
        </SidePanel>
      )}
    </div>
  );
}
