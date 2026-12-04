import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PersonChip } from "@/components/ui/person";
import { Link, useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { BarChart3, Check, ChevronLeft, ChevronRight, Layers, MoreHorizontal, Pencil, Plus, Rows3, Share2, Table2, Trash2, Upload } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePageChrome } from "@/lib/page-chrome";
import { formatCount, SHARE_PERMISSION_LABELS } from "@soe/shared";
import { Popover } from "@/components/ui/popover";
import { Badge } from "@/components/ui/badge";
import { Segmented } from "@/components/ui/segmented";
import { Button, ConfirmDialog, ErrorText, Field, Input, Modal, PageTitle } from "@/components/ui/form";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, NoAccessState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import { createTable, deleteTable, dhKeys, getDatahub, getTable, restoreTable, updateTable } from "@/lib/datahub/api";
import { dashKeys, getDashboard } from "@/lib/dashboard/api";
import type { DatahubBrief, TableBrief } from "@/lib/datahub/types";
import { cn } from "@/lib/utils";
import { nameError } from "./list";
import { DashboardArea } from "./dashboard/dashboard-area";
import { ImportDialog } from "./import-dialog";
import { MergeDialog } from "./merge-dialog";
import { ShareDialog } from "./share-dialog";
import { Grip, placeRun, SortableItem, SortableRoot, splitRuns, useReorder } from "./sortable";
import { TableView } from "./table-view";

/** `/datahub/:datahubId/:tableId` — the tabs of the tables of one datahub, and the open table below them. */
export function DatahubPage() {
  const { datahubId: pathDatahubId, tableId, dashboardId } = useParams({ strict: false }) as { datahubId?: string; tableId?: string; dashboardId?: string };
  const onDashboard = useRouterState({ select: (s) => /\/dashboard(\/|$)/.test(s.location.pathname) });
  const nav = useNavigate();
  // /datahub/bang/<table> and /datahub/dashboard/<dashboard> carry no datahub id: it comes from the table or dashboard itself (12H-78).
  const retry = (n: number, e: unknown) => !(e instanceof ApiError) && n < 2;
  const byTable = useQuery({ queryKey: dhKeys.table(tableId ?? ""), queryFn: () => getTable(tableId!), enabled: !pathDatahubId && !!tableId, retry });
  const byDash = useQuery({ queryKey: dashKeys.one(dashboardId ?? ""), queryFn: () => getDashboard(dashboardId!), enabled: !pathDatahubId && !tableId && !!dashboardId, retry });
  const lookup = tableId ? byTable : byDash;
  const datahubId = pathDatahubId ?? lookup.data?.datahub_id ?? "";
  const dhQ = useQuery({ queryKey: dhKeys.datahub(datahubId), queryFn: () => getDatahub(datahubId), enabled: !!datahubId, retry });
  const q = pathDatahubId || lookup.data ? dhQ : lookup;
  const dh = dhQ.data;

  // No table in the address: open the first one (the address then holds the table, so the link can be sent).
  useEffect(() => {
    if (dh && !tableId && !onDashboard && dh.tables[0]) void nav({ to: "/datahub/bang/$tableId", params: { tableId: dh.tables[0].id }, replace: true });
  }, [dh, tableId, onDashboard, datahubId, nav]);

  if (q.isLoading || (!pathDatahubId && lookup.data && dhQ.isLoading)) {
    return (
      <div className="flex flex-col gap-3" aria-busy="true" aria-label="Đang tải datahub">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-9 w-full max-w-xl" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (q.error instanceof ApiError && (q.error.status === 403 || q.error.status === 404)) {
    if (!pathDatahubId && tableId) return <NoAccessState title="Không mở được bảng" hint="Bảng này không tồn tại, đã bị xoá, hoặc không được chia sẻ cho bạn." />;
    if (!pathDatahubId) return <NoAccessState title="Không mở được dashboard" hint="Dashboard này không tồn tại, đã bị xoá, hoặc không được chia sẻ cho bạn." />;
    return <NoAccessState title="Không mở được datahub" hint="Datahub này không tồn tại, đã bị xoá, hoặc bạn không được chia sẻ." />;
  }
  if (q.error || !dh) return <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được datahub" />;

  const current = dh.tables.find((t) => t.id === tableId);
  return <DatahubBody dh={dh} tableId={tableId} current={current} dashboard={onDashboard ? { id: dashboardId } : null} />;
}

function DatahubBody({ dh, tableId, current, dashboard }: { dh: DatahubBrief; tableId?: string; current?: TableBrief; dashboard: { id?: string } | null }) {
  const [sharing, setSharing] = useState(false);
  const [importing, setImporting] = useState(false);
  // What a person may import into: the owner any normal table; a member only tables they edit and where the owner allows adding rows in bulk.
  const importTables = dh.tables.filter((t) => t.kind !== "merged" && (dh.access === "owner" || (t.access === "edit_data" && t.members_bulk_create !== false)));
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {/* The name is the last breadcrumb; "Nhập dữ liệu" and "Chia sẻ" sit in the top bar, both secondary: the one main button of the screen is "Thêm dòng". */}
      {dh.access === "owner" && (
        <ModeSwitch>
          <Segmented role="nav" size="sm" label="Chế độ xem" value={dashboard ? "dashboard" : "data"} items={[
            { value: "data", label: "Dữ liệu", icon: Table2, link: { to: "/datahub/$datahubId", params: { datahubId: dh.id } } },
            { value: "dashboard", label: "Dashboard", icon: BarChart3, testid: "dashboard-tab", link: { to: "/datahub/$datahubId/dashboard", params: { datahubId: dh.id } } },
          ]} />
        </ModeSwitch>
      )}
      <PageTitle
        actions={
          <>
            {importTables.length > 0 && (
              <Button variant="secondary" onClick={() => setImporting(true)}><Upload size={16} aria-hidden /> <span className="max-md:hidden">Nhập dữ liệu</span></Button>
            )}
            {dh.access === "owner" && (
              <Button variant="secondary" onClick={() => setSharing(true)}><Share2 size={16} aria-hidden /> <span className="max-md:hidden">Chia sẻ</span></Button>
            )}
          </>
        }
      >
        {dh.name}
      </PageTitle>
      {sharing && <ShareDialog dh={dh} onClose={() => setSharing(false)} />}
      {importing && <ImportDialog target={{ datahub: { id: dh.id, name: dh.name, access: dh.access, tables: importTables.map((t) => ({ id: t.id, name: t.name })) } }} onClose={() => setImporting(false)} />}
      <TableTabs dh={dh} currentId={dashboard ? undefined : tableId} dashboardOn={!!dashboard} />
      {dashboard ? (
        dh.access === "owner" ? <DashboardArea dh={dh} dashboardId={dashboard.id} /> : <NoAccessState title="Không mở được dashboard" hint="Chỉ chủ datahub dựng và sửa dashboard. Dashboard được chia sẻ cho bạn nằm ở mục Dashboard chia sẻ." />
      ) : dh.tables.length === 0 ? (
        <EmptyState title="Datahub chưa có bảng nào" hint={dh.access === "owner" ? "Tạo bảng đầu tiên để thêm dữ liệu." : "Chủ datahub chưa chia sẻ bảng nào cho bạn."} />
      ) : !current ? (
        tableId ? <NoAccessState title="Không mở được bảng" hint="Bảng này không tồn tại, đã bị xoá, hoặc không được chia sẻ cho bạn." /> : <Skeleton className="h-64 w-full" />
      ) : (
        <TableView key={current.id} tableId={current.id} />
      )}
    </div>
  );
}

/** One row of a `StripList`: where it goes, its icon and what it shows at the right. */
export interface StripItem {
  id: string;
  name: string;
  to: string;
  params: Record<string, string>;
  icon: React.ReactNode;
  extra?: React.ReactNode;
  /** Items of one group move among themselves; a run of neighbours with the same `group` and `drag` is one drag list. */
  group?: string;
  /** May be dragged (needs `onReorder` on the list). */
  drag?: boolean;
}

/** "Bảng ▾ (n)" / "Dashboard ▾ (n)": every item of the strip in one searchable list, for when the strip cannot show them all. */
export function StripList({ items, currentId, label, count, searchLabel, onReorder }: { items: StripItem[]; currentId?: string; label: string; count: number; searchLabel: string; /** Given: the rows with `drag` get a grip and reorder by drag; called with the new ids of the run and its group (off while the search holds text). */ onReorder?: (ids: string[], group: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const list = items.filter((t) => t.name.toLowerCase().includes(q.trim().toLowerCase()));
  const L = Link as unknown as React.ComponentType<Record<string, unknown>>;
  const dragOn = !!onReorder && q.trim() === "";
  const row = (t: StripItem, drag: boolean, box?: Record<string, unknown>, grip?: Record<string, unknown>) => (
    <li key={t.id} {...box} className={cn(drag && "flex items-center rounded-md bg-card", box?.className as string | undefined)}>
      {drag && grip && <Grip label={`Kéo bảng ${t.name} để đổi chỗ`} props={grip} className="-mr-1" />}
      <L to={t.to} params={t.params} onClick={() => setOpen(false)} title={t.name} aria-current={t.id === currentId ? "page" : undefined} draggable={false} className={cn("flex min-h-11 items-center gap-2 rounded-md px-2 text-sm hover:bg-primary-soft sm:min-h-9", drag && "min-w-0 flex-1", t.id === currentId && "bg-primary-soft font-medium")}>
        {t.icon}
        <span className="min-w-0 flex-1 truncate">{t.name}</span>
        {t.extra}
        {t.id === currentId && <Check size={14} aria-hidden className="shrink-0 text-primary" />}
      </L>
    </li>
  );
  // Neighbours with the same group and the same `drag` form one run; a run that may be dragged is its own drag list.
  const runs = splitRuns(list, (t) => `${dragOn && t.drag ? "1" : "0"}|${t.group ?? ""}`);
  const rows = runs.map((items) =>
    dragOn && items[0]!.drag ? (
      <SortableRoot key={items[0]!.id} ids={items.map((t) => t.id)} axis="y" onReorder={(ids) => onReorder?.(ids, items[0]!.group ?? "")}>
        {items.map((t) => <SortableItem key={t.id} id={t.id} axis="y" render={(box, grip) => row(t, true, box, grip)} />)}
      </SortableRoot>
    ) : (
      items.map((t) => row(t, false))
    ),
  );
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }} label={label} width="w-80" className="p-2"
      trigger={<Button variant="ghost" aria-label={`${label}, ${count}`} title={label} className="shrink-0 !gap-1 !px-2"><Rows3 size={16} aria-hidden /><span className="text-xs tabular-nums text-muted-foreground">{count}</span></Button>}>
      {items.length > 6 && <Input aria-label={searchLabel} placeholder={searchLabel} value={q} onChange={(ev) => setQ(ev.target.value)} className="mb-2" autoComplete="off" />}
      <ul className="flex flex-col gap-0.5">
        {rows}
        {list.length === 0 && <li className="px-2 py-3 text-muted-foreground">Không có mục nào khớp.</li>}
      </ul>
    </Popover>
  );
}

/** The table list of a datahub. */
function TableList({ dh, currentId, onReorder }: { dh: DatahubBrief; currentId?: string; onReorder?: (ids: string[]) => void }) {
  const items: StripItem[] = dh.tables.map((t) => ({
    id: t.id,
    name: t.name,
    drag: dh.access === "owner",
    to: "/datahub/bang/$tableId",
    params: { tableId: t.id },
    icon: t.kind === "merged" ? <Layers size={16} aria-hidden className="shrink-0 text-primary" /> : <Table2 size={16} aria-hidden className="shrink-0 text-muted-foreground" />,
    extra: (
      <>
        {t.kind === "merged" && <Badge tone="muted">Gộp</Badge>}
        {dh.access !== "owner" && <Badge tone="muted">{SHARE_PERMISSION_LABELS[t.access === "view" ? "view" : "edit_data"]}</Badge>}
        <span className="shrink-0 text-xs text-muted-foreground">{formatCount(t.row_count, "dòng")}</span>
      </>
    ),
  }));
  return <StripList items={items} currentId={currentId} label="Danh sách bảng" count={dh.tables.length} searchLabel="Tìm bảng" onReorder={onReorder && ((ids) => onReorder(ids))} />;
}

/** The scrolling part of the strip: the open tab scrolls into view, a fade and an arrow on an edge show that tabs are hidden there. */
export function ScrollStrip({ children, activeKey }: { children: React.ReactNode; activeKey?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const measure = () => {
    const el = ref.current;
    if (el) setEdge({ left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 });
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ inline: "nearest", block: "nearest" });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeKey, children]);
  const by = (dir: -1 | 1) => ref.current?.scrollBy({ left: dir * 240, behavior: "smooth" });
  return (
    <div className="relative flex min-w-0 flex-1 items-center">
      <div ref={ref} onScroll={measure} className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{children}</div>
      {edge.left && <button type="button" aria-label="Cuộn tab sang trái" onClick={() => by(-1)} className="absolute left-0 top-0 flex h-full w-9 cursor-pointer items-center justify-start bg-gradient-to-r from-workspace via-workspace/90 to-transparent pl-0.5 text-muted-foreground hover:text-foreground"><ChevronLeft size={16} aria-hidden /></button>}
      {edge.right && <button type="button" aria-label="Cuộn tab sang phải" onClick={() => by(1)} className="absolute right-0 top-0 flex h-full w-9 cursor-pointer items-center justify-end bg-gradient-to-l from-workspace via-workspace/90 to-transparent pr-0.5 text-muted-foreground hover:text-foreground"><ChevronRight size={16} aria-hidden /></button>}
    </div>
  );
}

/** One tab of the strip, underline style (Airtable/Lark): muted 13px/500; the open one is ink 600 with a 2px primary line under it. */
export const tabCls = (on: boolean) => cn("relative inline-flex min-h-11 shrink-0 items-center gap-1.5 px-3 text-[13px] sm:min-h-9", on ? "font-medium text-primary after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary" : "font-medium text-muted-foreground hover:text-foreground");
/** The strip line: a 1px line under it that the underline of the open tab sits on. */
/** Tabs that reorder by drag (the mouse drags after 5px; a click still opens the tab). `onReorder` absent: plain tabs. One run = one group of tabs that move among themselves. */
export function TabRun({ ids, onReorder, children }: { ids: string[]; onReorder?: (ids: string[]) => void; children: React.ReactNode }) {
  return onReorder ? <SortableRoot ids={ids} axis="x" keyboard={false} onReorder={onReorder}>{children}</SortableRoot> : <>{children}</>;
}

/** One tab of a `TabRun`: the box that moves (`drag` false: it stays), with room for the "•••" button. */
export function TabBox({ id, drag, children }: { id: string; drag: boolean; children: React.ReactNode }) {
  return <SortableItem id={id} axis="x" whole disabled={!drag} render={(box) => <div {...box} className={cn("relative flex shrink-0 items-center", box.className as string | undefined)}>{children}</div>} />;
}

/** A tab with a "•••" menu: every such tab keeps the room on its right (the button floats over it only on the open tab), so choosing a tab never moves the text. */
export const TAB_MENU_PAD = "!pr-7";
export const TAB_MENU_BTN = "!absolute right-1 top-1/2 !min-h-6 !w-6 -translate-y-1/2 !px-0 sm:!min-h-6 sm:!min-w-6";
export const STRIP_CLS = "flex min-w-0 flex-wrap items-center gap-1 border-b border-border-soft sm:flex-nowrap";

/** The "Dữ liệu | Dashboard" switch, a small segmented control (28px) in the top bar, BEFORE the page's own buttons (render it before `PageTitle`). */
export function ModeSwitch({ children }: { children: React.ReactNode }) {
  const chrome = usePageChrome();
  const add = chrome?.addActions;
  useLayoutEffect(() => {
    if (!add) return;
    add(1);
    return () => add(-1);
  }, [add]);
  return chrome?.actionsEl ? createPortal(children, chrome.actionsEl) : <>{children}</>;
}

/** The strip above a table: the "Dữ liệu | Dashboard" switch pinned on the left (the mode is in the address); in Dữ liệu then "+" and the tables as tabs that scroll sideways. */
function TableTabs({ dh, currentId, dashboardOn }: { dh: DatahubBrief; currentId?: string; dashboardOn: boolean }) {
  const owner = dh.access === "owner";
  const [dialog, setDialog] = useState<{ kind: "add" } | { kind: "merge" } | { kind: "rename"; t: TableBrief } | { kind: "delete"; t: TableBrief } | null>(null);
  const qc = useQueryClient();
  const nav = useNavigate();
  // Positions are plain numbers (not renumbered by the server): rewrite them as 0..n-1 in the new order. The cache moves first, so nothing jumps back.
  const reorder = useReorder<DatahubBrief>({
    queryKey: dhKeys.datahub(dh.id),
    apply: (data, next) => ({ ...data, tables: placeRun(data.tables, next).map((t, i) => ({ ...t, position: i })) }),
    save: async (next) => {
      const at = new Map(dh.tables.map((x) => [x.id, x]));
      await Promise.all(next.map((id, i) => (at.get(id)?.position === i ? null : updateTable(id, { position: i }))));
    },
  });
  const ids = dh.tables.map((t) => t.id);
  const move = (t: TableBrief, to: number) => {
    const next = ids.filter((x) => x !== t.id);
    next.splice(to, 0, t.id);
    reorder.mutate(next);
  };
  const onReorder = owner ? (next: string[]) => reorder.mutate(next) : undefined;

  return (
    <>
      <div className={cn(STRIP_CLS, "border-b-0")}>
        {!dashboardOn && (
        <div role="tablist" aria-label="Các bảng" className="flex min-w-0 basis-full items-center gap-1 sm:flex-1 sm:basis-0">
          <TableList dh={dh} currentId={currentId} onReorder={onReorder} />
          <ScrollStrip activeKey={currentId}>
            <TabRun ids={ids} onReorder={onReorder}>
            {dh.tables.map((t, i) => {
              const on = t.id === currentId;
              return (
                <TabBox key={t.id} id={t.id} drag={owner}>
                  <Link to="/datahub/bang/$tableId" params={{ tableId: t.id }} draggable={false} role="tab" aria-selected={on} className={cn(tabCls(on), "max-w-48 truncate", owner && TAB_MENU_PAD)} title={t.name}>
                    {t.kind === "merged" && <Layers size={14} aria-label="Bảng gộp" className="shrink-0" />}
                    <span className="truncate">{t.name}</span>
                  </Link>
                  {owner && on && (
                    <Menu trigger={<Button variant="ghost" aria-label={`Tuỳ chọn bảng ${t.name}`} className={TAB_MENU_BTN}><MoreHorizontal size={16} aria-hidden /></Button>} align="start">
                      <MenuItem onSelect={() => setDialog({ kind: "rename", t })}><Pencil size={16} aria-hidden /> Đổi tên bảng</MenuItem>
                      <MenuItem disabled={i === 0} onSelect={() => move(t, i - 1)}><ChevronLeft size={16} aria-hidden /> Chuyển sang trái</MenuItem>
                      <MenuItem disabled={i === dh.tables.length - 1} onSelect={() => move(t, i + 1)}><ChevronRight size={16} aria-hidden /> Chuyển sang phải</MenuItem>
                      <MenuSeparator />
                      <MenuItem danger onSelect={() => setDialog({ kind: "delete", t })}><Trash2 size={16} aria-hidden /> Xoá bảng</MenuItem>
                    </Menu>
                  )}
                </TabBox>
              );
            })}
            </TabRun>
            {owner && (
              <Menu trigger={<Button variant="ghost" aria-label="Thêm bảng" title="Thêm bảng" className="shrink-0 !px-2"><Plus size={16} aria-hidden /></Button>} align="start">
                <MenuItem onSelect={() => setDialog({ kind: "add" })}><Plus size={16} aria-hidden /> Thêm bảng</MenuItem>
                <MenuItem data-testid="add-merged-table" onSelect={() => setDialog({ kind: "merge" })}><Layers size={16} aria-hidden /> Tạo bảng gộp</MenuItem>
              </Menu>
            )}
          </ScrollStrip>
        </div>
        )}
        {dh.access !== "owner" && (
          <span className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground max-sm:hidden">
            Chủ: <span className="[overflow-wrap:anywhere]">{dh.owner_name ? <PersonChip person={{ id: dh.owner_id, full_name: dh.owner_name }} /> : "—"}</span>
            <Badge tone="muted">{SHARE_PERMISSION_LABELS[dh.access === "view" ? "view" : "edit_data"]}</Badge>
          </span>
        )}
      </div>
      {dialog?.kind === "add" && (
        <TableNameDialog
          title="Thêm bảng"
          submit="Thêm bảng"
          onClose={() => setDialog(null)}
          save={async (name) => {
            const t = await createTable(dh.id, name);
            await qc.invalidateQueries({ queryKey: dhKeys.datahub(dh.id) });
            await qc.invalidateQueries({ queryKey: dhKeys.list });
            void nav({ to: "/datahub/bang/$tableId", params: { tableId: t.id } });
            notify.ok(`Đã thêm bảng "${name}"`);
          }}
        />
      )}
      {dialog?.kind === "merge" && <MergeDialog datahubId={dh.id} onClose={() => setDialog(null)} />}
      {dialog?.kind === "rename" && (
        <TableNameDialog
          title="Đổi tên bảng"
          submit="Lưu"
          initial={dialog.t.name}
          onClose={() => setDialog(null)}
          save={async (name) => {
            await updateTable(dialog.t.id, { name });
            await qc.invalidateQueries({ queryKey: dhKeys.datahub(dh.id) });
            await qc.invalidateQueries({ queryKey: dhKeys.table(dialog.t.id) });
            notify.ok("Đã lưu");
          }}
        />
      )}
      {dialog?.kind === "delete" && (
        <DeleteTable
          dh={dh}
          t={dialog.t}
          onClose={() => setDialog(null)}
          onDone={() => {
            const rest = dh.tables.filter((x) => x.id !== dialog.t.id);
            if (dialog.t.id === currentId) void nav(rest[0] ? { to: "/datahub/bang/$tableId", params: { tableId: rest[0].id }, replace: true } : { to: "/datahub/$datahubId", params: { datahubId: dh.id }, replace: true });
          }}
        />
      )}
    </>
  );
}

export function TableNameDialog({ title, submit, initial = "", save, onClose }: { title: string; submit: string; initial?: string; save: (name: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(initial);
  const [touched, setTouched] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const m = useMutation({ mutationFn: () => save(name.trim()), onSuccess: onClose });
  const err = touched ? nameError(name) : null;
  // A refused save returns the focus to the field that caused it.
  useEffect(() => {
    if (m.error) input.current?.focus();
  }, [m.error]);
  return (
    <Modal title={title} open onClose={onClose} dirty={name !== initial && !m.isPending}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); setTouched(true); if (nameError(name)) input.current?.focus(); else m.mutate(); }}>
        <Field label="Tên bảng *" hint="Tối đa 100 ký tự, không chứa dấu [ hoặc ]. Không trùng với bảng khác trong datahub này.">
          <Input ref={input} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => setTouched(true)} aria-invalid={!!err || !!m.error} aria-describedby="table-name-error" autoFocus autoComplete="off" />
        </Field>
        <div id="table-name-error" className="-mt-3 flex flex-col gap-2">
          {err && <p role="alert" className="text-xs text-bad">{err}</p>}
          <ErrorText error={m.error} />
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <Button variant="secondary" onClick={onClose}>Huỷ</Button>
          <Button type="submit" loading={m.isPending}>{submit}</Button>
        </div>
      </form>
    </Modal>
  );
}

function DeleteTable({ dh, t, onClose, onDone }: { dh: DatahubBrief; t: TableBrief; onClose: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => deleteTable(t.id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: dhKeys.datahub(dh.id) });
      void qc.invalidateQueries({ queryKey: dhKeys.list });
      notify.ok(`Đã xoá bảng "${t.name}"`, {
        label: "Hoàn tác",
        onClick: () =>
          void restoreTable(t.id)
            .then(() => {
              void qc.invalidateQueries({ queryKey: dhKeys.datahub(dh.id) });
              void qc.invalidateQueries({ queryKey: dhKeys.list });
              notify.ok(`Đã khôi phục bảng "${t.name}"`);
            })
            .catch(() => notify.error("Không khôi phục được. Tên có thể đã bị bảng khác dùng.")),
      });
      onDone();
      onClose();
    },
  });
  return (
    <>
      <ConfirmDialog title="Xoá bảng?" message={<>Bảng "{t.name}" cùng toàn bộ dòng của nó sẽ vào thùng rác. Bạn khôi phục được trong 7 ngày.</>} confirmLabel="Xoá bảng" busy={m.isPending} onConfirm={() => m.mutate()} onClose={onClose} />
      {m.error && <div className="fixed bottom-4 left-1/2 z-[60] -translate-x-1/2"><ErrorText error={m.error} /></div>}
    </>
  );
}
