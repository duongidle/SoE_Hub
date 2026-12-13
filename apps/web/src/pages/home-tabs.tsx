import { closestCenter, DndContext, MouseSensor, type DragEndEvent, useSensor, useSensors } from "@dnd-kit/core";
import { horizontalListSortingStrategy, SortableContext, useSortable, arrayMove } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, LayoutDashboard, MoreHorizontal, PinOff, Plus, Users, Pin } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass, Input } from "@/components/ui/form";
import { TOOL_ICON } from "@/pages/datahub/view-tools";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { FitTabs } from "@/components/ui/fit-tabs";
import { Popover } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { listSharedDashboards } from "@/lib/dashboard/api";
import { homeKeys, listMyDashboards, listTabs, saveTabs, type PinnedTab } from "@/lib/home";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import { can, useMe } from "@/lib/session";
import { DashboardView } from "@/pages/datahub/dashboard/dashboard-view";

/** The dashboard glyph of the mockup (four bars on a base line). */
function BarsIcon({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={cn("shrink-0", className)}>
      <path d="M3 20h18M6 16V10M11 16V5M16 16v-8M21 16v-3" />
    </svg>
  );
}

/** The most dashboards one person can pin (same limit as the server). */
const TABS_MAX = 20;
const SHARED = "shared";
const tabClass = (on: boolean) => cn("flex h-12 max-w-52 -mb-px items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 text-[13px] transition-colors", on ? "border-primary font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground");

function PinnedTabButton({ tab, on, pos, onSelect }: { tab: PinnedTab; on: boolean; pos: number; onSelect: () => void }) {
  const btn = useRef<HTMLButtonElement>(null);
  // The open tab always comes into view (a phone shows two or three tabs at a time).
  useEffect(() => {
    if (!on) return;
    // After the reorder animation of the strip has settled, so the position it measures is the final one.
    const id = window.setTimeout(() => btn.current?.scrollIntoView({ block: "nearest", inline: "nearest" }), 260);
    return () => window.clearTimeout(id);
  }, [on, pos]); // a reorder moves the open tab too, so it comes back into view
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: tab.id });
  // Only the mouse drags (the strip scrolls with touch); the menu of the open tab has "Chuyển sang trái / phải" for the keyboard and the phone.
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn("shrink-0", isDragging && "z-10 opacity-80")} {...attributes} {...listeners} tabIndex={-1} role="presentation">
      <button ref={btn} type="button" role="tab" aria-selected={on} onClick={onSelect} title={`${tab.name} · ${tab.datahub_name}`} data-testid="home-tab" className={tabClass(on)}>
        <BarsIcon size={14} />
        <span className="truncate">{tab.name}</span>
      </button>
    </div>
  );
}

type PickItem = PinnedTab & { owner_name?: string | null };

/** Folds case and accents so "ke hoach" finds "Kế hoạch". */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").toLowerCase();

function PinPicker({ pinned, onPin }: { pinned: Set<string>; onPin: (d: PickItem) => void }) {
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: homeKeys.mine, queryFn: listMyDashboards });
  // Dashboards shared with me can be pinned too (12H-73); same list as the "Được chia sẻ" tab.
  const sq = useQuery({ queryKey: ["mt-shared-dashboards"], queryFn: listSharedDashboards });
  const own: PickItem[] = (q.data ?? []).map((d) => ({ id: d.id, name: d.name, datahub_id: d.datahub_id, datahub_name: d.datahub_name, role: "owner" }));
  const shared: PickItem[] = (sq.data ?? []).map((d) => ({ id: d.id, name: d.name, datahub_id: d.datahub_id, datahub_name: d.datahub_name, role: d.role, owner_name: d.owner_name }));
  const [term, setTerm] = useState("");
  const hit = (d: PickItem) => !term.trim() || fold(`${d.name} ${d.datahub_name}`).includes(fold(term.trim()));
  const groups = [{ label: "Của tôi", items: own.filter(hit) }, { label: "Được chia sẻ", items: shared.filter(hit) }].filter((g) => g.items.length);
  const total = own.length + shared.length;
  const full = pinned.size >= TABS_MAX;
  return (
    <Popover
      label="Ghim dashboard"
      open={open}
      onOpenChange={(o) => { setOpen(o); if (!o) setTerm(""); }}
      width="w-80"
      trigger={
        <Button variant="ghost" aria-label="Ghim dashboard" title="Ghim dashboard" className="shrink-0 !gap-1.5 !px-2 !text-[13px] !font-medium !text-primary-hover" data-testid="pin-dashboard">
          <Plus size={14} aria-hidden /> <span className="max-md:hidden">Ghim dashboard</span>
        </Button>
      }
    >
      {total > 0 && <Input aria-label="Tìm dashboard để ghim" placeholder="Tìm dashboard" value={term} onChange={(e) => setTerm(e.target.value)} className="mb-2" autoComplete="off" />}
      <div className="max-h-80 overflow-y-auto">
        {q.isLoading || sq.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : q.error ? (
          <p className="p-2 text-sm text-bad">Không tải được danh sách dashboard của bạn.</p>
        ) : total === 0 ? (
          <div className="flex flex-col items-start gap-2 p-2 text-sm">
            <p className="text-muted-foreground">Bạn chưa có dashboard nào. Tạo dashboard trong một datahub rồi ghim về đây.</p>
            <Link to="/datahub" className="font-medium text-primary hover:underline">Mở Datahub</Link>
          </div>
        ) : groups.length === 0 ? (
          <p className="p-2 text-sm text-muted-foreground">Không có dashboard nào khớp.</p>
        ) : (
          <div className="flex flex-col">
            {full && <p className="px-2 py-1 text-xs text-muted-foreground">Đã ghim tối đa {TABS_MAX} dashboard. Bỏ ghim bớt để thêm.</p>}
            {groups.map((g) => (
              <ul key={g.label} className="flex flex-col" aria-label={g.label}>
                <li className="px-2 pb-0.5 pt-2 text-xs font-medium text-muted-foreground">{g.label}</li>
            {g.items.map((d) => {
              const body = (
                <>
                  <BarsIcon size={16} className="shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{d.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{d.role === "owner" ? d.datahub_name : `Của ${d.owner_name ?? "người khác"} · ${d.datahub_name}`}</span>
                  </span>
                </>
              );
              return pinned.has(d.id) ? (
                <li key={d.id} className="flex min-h-10 items-center gap-2 px-2 text-sm text-muted-foreground" data-testid="pin-option-pinned">
                  {body}
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs"><Check size={13} aria-hidden /> Đã ghim</span>
                </li>
              ) : (
                <li key={d.id}>
                  <button type="button" disabled={full} onClick={() => { setOpen(false); onPin(d); }} className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-primary-soft disabled:opacity-50" data-testid="pin-option">
                    {body}
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary"><Pin size={13} aria-hidden /> Ghim</span>
                  </button>
                </li>
              );
            })}
              </ul>
            ))}
          </div>
        )}
      </div>
    </Popover>
  );
}

/** Dashboards other people shared with me (and, for a Guest, the ones opened to the data they hold). */
function SharedPane({ open, onOpen, filterSlot }: { open: string; onOpen: (id: string) => void; filterSlot: HTMLElement | null }) {
  const q = useQuery({ queryKey: ["mt-shared-dashboards"], queryFn: listSharedDashboards });
  if (open) {
    return (
      <div>
        <button type="button" onClick={() => onOpen("")} className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground" data-testid="shared-back">
          <ChevronLeft size={16} aria-hidden /> Dashboard được chia sẻ
        </button>
        <DashboardView key={open} dashboardId={open} mode="viewer" filterSlot={filterSlot} />
      </div>
    );
  }
  if (q.isLoading) return <Skeleton className="h-24 w-full" aria-busy="true" aria-label="Đang tải danh sách" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được danh sách dashboard" />;
  if ((q.data ?? []).length === 0) {
    return <EmptyState icon={Users} title="Chưa có dashboard nào được chia sẻ cho bạn" hint="Khi ai đó chia sẻ dashboard, nó hiện ở đây. Số liệu được tính theo quyền của người chia sẻ." />;
  }
  return (
    <div>
      <ul className="grid gap-2 md:grid-cols-2" data-testid="shared-dashboards">
        {q.data!.map((d) => (
          <li key={d.id}>
            <button type="button" onClick={() => onOpen(d.id)} className="flex w-full flex-wrap items-center gap-3 rounded-lg border border-border-soft bg-card p-3 text-left hover:border-primary-border hover:bg-primary-soft/40" data-testid="shared-dashboard">
              <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-control bg-primary-soft text-primary">
                <LayoutDashboard size={16} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium [overflow-wrap:anywhere]">{d.name}</span>
                <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">Của {d.owner_name ?? "người khác"} · {d.datahub_name}</span>
              </span>
              {d.role === "guest" && <Badge>Được cấp cho Guest</Badge>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One pinned dashboard: the bento canvas of the datahub's Dashboard mode. Its name and datahub are on the open tab; "Mở dashboard" and the menu are on the tab row. */
function PinnedPane({ tab, filterSlot }: { tab: PinnedTab; filterSlot: HTMLElement | null }) {
  return (
    <div data-testid="home-dashboard-canvas">
      {/* My own dashboard: no "Của ..." line. One shared with me keeps it (numbers are computed with the sharer's rights), like the "Được chia sẻ" tab. */}
      <DashboardView key={tab.id} dashboardId={tab.id} mode="viewer" header={tab.role !== "owner"} recent={false} filterSlot={filterSlot} />
    </div>
  );
}

/** The dashboard area of the home page: "Được chia sẻ" first, then the person's own pinned dashboards (order and pins are saved on the server). */
export function DashboardTabs() {
  const me = useMe().data;
  const qc = useQueryClient();
  const [sp, setSp] = useUrlState({ tab: "", open: "" });
  // The one-line filters of the open dashboard are drawn into this node of the tab row (12H-52).
  const [filterSlot, setFilterSlot] = useState<HTMLElement | null>(null);
  const tabsQ = useQuery({ queryKey: homeKeys.tabs, queryFn: listTabs });
  const tabs = tabsQ.data ?? [];
  const canPin = can(me, "datahub:datahub:use");

  const save = useMutation({
    mutationFn: (ids: string[]) => saveTabs(ids),
    onError: () => notify.error("Không lưu được các tab đã ghim. Thử lại."),
    onSettled: () => void qc.invalidateQueries({ queryKey: homeKeys.tabs }),
  });
  const commit = (next: PinnedTab[]) => {
    qc.setQueryData(homeKeys.tabs, next);
    save.mutate(next.map((t) => t.id));
  };

  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }));
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = tabs.findIndex((t) => t.id === e.active.id);
    const to = tabs.findIndex((t) => t.id === e.over!.id);
    if (from >= 0 && to >= 0) commit(arrayMove(tabs, from, to));
  };

  // Default: the first pinned dashboard when there is one, else the shared list.
  const active = sp.tab === SHARED ? SHARED : tabs.find((t) => t.id === sp.tab)?.id ?? tabs[0]?.id ?? SHARED;
  const current = tabs.find((t) => t.id === active) ?? null;
  const index = current ? tabs.indexOf(current) : -1;
  const select = (id: string) => setSp({ tab: id, open: "" });

  const pin = (d: PickItem) => {
    commit([...tabs, { id: d.id, name: d.name, datahub_id: d.datahub_id, datahub_name: d.datahub_name, role: d.role }]);
    setSp({ tab: d.id, open: "" });
    notify.ok(`Đã ghim "${d.name}"`);
  };
  const unpin = (t: PinnedTab) => {
    commit(tabs.filter((x) => x.id !== t.id));
    setSp({ tab: SHARED, open: "" });
    notify.ok(`Đã bỏ ghim "${t.name}"`);
  };

  const menu = current && (
    <Menu
      trigger={
        <Button variant="ghost" aria-label={`Tuỳ chọn tab ${current.name}`} className={TOOL_ICON}>
          <MoreHorizontal size={16} aria-hidden />
        </Button>
      }
    >
      <MenuItem disabled={index <= 0} onSelect={() => commit(arrayMove(tabs, index, index - 1))}>
        <ChevronLeft size={16} aria-hidden /> Chuyển sang trái
      </MenuItem>
      <MenuItem disabled={index >= tabs.length - 1} onSelect={() => commit(arrayMove(tabs, index, index + 1))}>
        <ChevronRight size={16} aria-hidden /> Chuyển sang phải
      </MenuItem>
      <MenuSeparator />
      <MenuItem danger onSelect={() => unpin(current)}>
        <PinOff size={16} aria-hidden /> Bỏ ghim
      </MenuItem>
    </Menu>
  );

  return (
    <section className="w-full min-w-0 overflow-hidden rounded-card bg-card shadow-surface" aria-label="Dashboard" data-testid="home-dashboards">
      <div className="flex flex-wrap items-center gap-1 border-b border-border-soft px-4 sm:flex-nowrap">
      <div role="tablist" aria-label="Dashboard" className="flex min-w-0 flex-1 items-center gap-1">
        {/* "Được chia sẻ" stays outside the scrolling part, so a long row of pinned tabs can never push it out of sight. */}
        <button type="button" role="tab" aria-selected={active === SHARED} onClick={() => select(SHARED)} className={cn(tabClass(active === SHARED), "shrink-0")} title="Số liệu tính theo quyền của người chia sẻ; bạn không cần quyền xem bảng nguồn" aria-label="Được chia sẻ" data-testid="home-tab-shared">
          <Users size={14} aria-hidden /> <span className="hidden sm:inline">Được chia sẻ</span>
        </button>
        {tabs.length > 0 && <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-border" />}
        <FitTabs
          items={tabs}
          activeId={current?.id}
          label="Các dashboard đã ghim"
          onSelect={(t) => select(t.id)}
          menuLabel={(t) => <><LayoutDashboard size={16} aria-hidden /> <span className="truncate">{t.name}</span></>}
          renderMeasure={(t, on) => (
            <span className={cn(tabClass(on), "font-medium")}><BarsIcon size={14} /><span className="truncate">{t.name}</span></span>
          )}
          renderTab={(visible) => (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext items={visible.map((t) => t.id)} strategy={horizontalListSortingStrategy}>
                {visible.map((t) => (
                  <PinnedTabButton key={t.id} tab={t} on={t.id === active} pos={tabs.indexOf(t)} onSelect={() => select(t.id)} />
                ))}
              </SortableContext>
            </DndContext>
          )}
        />
      </div>
        <div ref={setFilterSlot} className="flex min-w-0 shrink-0 justify-end max-sm:order-last max-sm:basis-full empty:hidden" />
        <div className="flex shrink-0 items-center gap-1">
          {canPin && <PinPicker pinned={new Set(tabs.map((t) => t.id))} onPin={pin} />}
          {/* Shared with me: the sharer's datahub may be closed to me, so go to the shared-dashboard page. */}
          {current && (
            <Link
              {...(current.role === "owner" ? { to: "/datahub/dashboard/$dashboardId" } : { to: "/dashboard/$dashboardId" })}
              params={{ dashboardId: current.id }}
              aria-label="Mở dashboard"
              title={`Mở ở ${current.datahub_name}`}
              className={buttonClass({ variant: "ghost", className: "shrink-0 !gap-1.5 !px-2 !text-[13px] !text-muted-foreground" })}
              data-testid="home-open-dashboard"
            >
              <span className="max-lg:hidden">Mở ở {current.datahub_name}</span>
              <ChevronRight size={14} aria-hidden />
            </Link>
          )}
          {menu}
        </div>
      </div>
      <div className="p-4">
        {tabsQ.isLoading ? (
          <Skeleton className="h-64 w-full" aria-busy="true" aria-label="Đang tải dashboard" />
        ) : tabsQ.error ? (
          <ErrorState error={tabsQ.error} onRetry={() => void tabsQ.refetch()} title="Không tải được các tab dashboard" />
        ) : current ? (
          <PinnedPane tab={current} filterSlot={filterSlot} />
        ) : (
          <SharedPane open={sp.open} onOpen={(id) => setSp({ tab: SHARED, open: id })} filterSlot={filterSlot} />
        )}
      </div>
    </section>
  );
}
