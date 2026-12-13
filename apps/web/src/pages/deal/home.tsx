import { cn } from "@/lib/utils";
import { useCrumbs } from "@/lib/page-chrome";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { CalendarCheck, ChevronDown, ChevronUp, LayoutDashboard, MoreHorizontal, Pencil, Plus, Settings2, Table2, Trash2, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { Menu, MenuCheckItem, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { Button, ConfirmDialog, ErrorText, PageTitle } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, NoAccessState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { createTable, deleteTable, updateTable } from "@/lib/datahub/api";
import { dealKeys, getDealHome, getPrefs, reorderTemplates, setPrefs, type DealHome, type DealTable } from "@/lib/datahub/deal-api";
import { can, useMe } from "@/lib/session";
import { TableNameDialog } from "../datahub/detail";
import { SIDE_ADD_BTN, SideNav, type SideEntry } from "../datahub/side-nav";
import type { PageAction } from "@/lib/page-actions";
import { placeRun, splitRuns, useReorder } from "../datahub/sortable";
import { TableView } from "../datahub/table-view";
import { SharedPeriodContext, SharedPeriodControlContext, TableMenuExtraContext, useSharedPeriodState } from "@/lib/datahub/deal-view";
import { PeriodButton, type PeriodScope } from "./period-bar";
import { DealDashboard } from "./dashboard";

/** `/quan-ly-deal/:tableId`: the tables of the menu Quản lý Deal (template tables first, then your own) and the open one. Module 4 mục 1.1, 16. */
export function DealHomePage({ dashboard = false }: { dashboard?: boolean } = {}) {
  const { tableId } = useParams({ strict: false }) as { tableId?: string };
  const nav = useNavigate();
  const q = useQuery({ queryKey: dealKeys.home, queryFn: getDealHome });
  const home = q.data;

  useEffect(() => {
    if (!home || dashboard || tableId) return;
    // The way in is the Deals dashboard (V1-U5); a person without it lands on the first table as before.
    if (home.tables.some((t) => t.role_set === "deals")) void nav({ to: "/quan-ly-deal/dashboard", replace: true });
    else if (home.tables[0]) void nav({ to: "/quan-ly-deal/$tableId", params: { tableId: home.tables[0].id }, replace: true });
  }, [home, tableId, nav, dashboard]);

  if (q.isLoading) return <div className="flex flex-col gap-3 p-6" aria-busy="true" aria-label="Đang tải"><Skeleton className="h-8 w-64" /><Skeleton className="h-9 w-full max-w-xl" /><Skeleton className="h-64 w-full" /></div>;
  if (q.error || !home) return <div className="p-6"><ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được Quản lý Deal" /></div>;
  return <DealBody home={home} tableId={tableId} dashboard={dashboard} />;
}

/** `/quan-ly-deal/dashboard`: the default Deals dashboard in the menu of Quản lý Deal. */
export const DealDashboardPage = () => <DealHomePage dashboard />;

function DealBody({ home, tableId, dashboard }: { home: { datahub_id: string | null; tables: DealTable[] }; tableId?: string; dashboard: boolean }) {
  const meQ = useMe();
  const me = meQ.data;
  const current = home.tables.find((t) => t.id === tableId);
  useCrumbs(dashboard ? "Deals" : current?.name); // the default dashboard of every tree is named "Deals" (DEAL_DASHBOARD_NAME on the server)
  const canTemplate = can(me, "datahub:template:write");
  const roles = me?.user.roles ?? [];
  // "Cho phép leader sửa deal của tôi" matters to someone who has a Leader (a User, or a Leader with a Manager).
  const hasLeader = !!me?.user.leader_id || !!me?.user.manager_id;
  const isDealTable = (current?.template_kind ?? null) === "shared";
  const period = useSharedPeriodState();
  const role = current?.role_set;
  const nav = useNavigate();
  const go = (to: string) => () => void nav({ to });
  const items: PageAction[] = [
    ...(home.tables.some((t) => t.role_set === "payments") ? [{ key: "payments", label: "Thanh toán và com", icon: Wallet, priority: "secondary" as const, nav: true, to: "/quan-ly-deal/thanh-toan", onClick: go("/quan-ly-deal/thanh-toan"), testid: "open-payments-page" }] : []),
    ...(can(me, "deal:payment:write") ? [{ key: "period", label: "Chốt kỳ", icon: CalendarCheck, priority: "secondary" as const, nav: true, to: "/quan-ly-deal/chot-ky", onClick: go("/quan-ly-deal/chot-ky"), testid: "open-period-page" }] : []),
    ...(canTemplate ? [{ key: "template", label: "Mẫu", icon: Settings2, priority: "secondary" as const, nav: true, to: "/quan-ly-deal/template", onClick: go("/quan-ly-deal/template"), testid: "open-template-page" }] : []),
  ];
  const scope: PeriodScope = dashboard ? "dashboard" : role === "deals" || role === "index" || role === "kpi" ? role : "other";
  return (
    <SharedPeriodContext.Provider value={period.value}>
    <SharedPeriodControlContext.Provider value={period}>
    <TableMenuExtraContext.Provider value={isDealTable && hasLeader && !roles.includes("manager") ? <LeaderEditMenuItem /> : null}>
    <div className="flex min-h-0 flex-1" data-testid="deal-body">
      {/* The three pages next to the tables: the first two are quiet buttons of the top bar, Template goes into the "..." menu (the page has no main button of its own: the table brings "Thêm dòng"). Bảng and Dashboard are in the left bar (V1-D). */}
      <PageTitle items={items}>Quản lý Deal</PageTitle>
      <DealSide home={home} currentId={dashboard ? undefined : tableId} dashboard={dashboard} />
      <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", dashboard || home.tables.length === 0 || !current ? "gap-3 px-4 py-3 sm:px-6" : "")}>
        {dashboard ? (
          period.loading ? <Skeleton className="h-64 w-full" /> : <DealDashboard home={home} period={period} periodButton={<PeriodButton state={period} scope={scope} showRule={false} />} />
        ) : home.tables.length === 0 ? (
          <EmptyState title="Chưa có bảng nào" hint="Bảng mặc định (Deals, Index...) do Manager của cây dựng ở trang Mẫu. Bạn vẫn tạo được bảng riêng của mình." />
        ) : !current ? (
          tableId ? <NoAccessState title="Không mở được bảng" hint="Bảng này không tồn tại, đã bị lưu trữ, hoặc không còn trong phạm vi của bạn." /> : <Skeleton className="h-64 w-full" />
        ) : (
          // Wait for the period so the table is read once, with the period already in its query.
          period.loading ? <Skeleton className="h-64 w-full" /> : <TableView key={current.id} tableId={current.id} />
        )}
      </div>
    </div>
    </TableMenuExtraContext.Provider>
    </SharedPeriodControlContext.Provider>
    </SharedPeriodContext.Provider>
  );
}

/** Module 4 mục 4.3: a Leader edits the deals of the team only for people who switched this on (a per-person setting, stored by `datahub.prefs.set`). */
function LeaderEditMenuItem() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: dealKeys.prefs, queryFn: getPrefs });
  const m = useMutation({
    mutationFn: (v: boolean) => setPrefs(v),
    onSuccess: (r) => {
      qc.setQueryData(dealKeys.prefs, r);
      notify.ok(r.leader_can_edit ? "Leader của bạn sửa được deal của bạn" : "Leader của bạn chỉ xem deal của bạn");
    },
    onError: () => notify.error("Không lưu được. Thử lại."),
  });
  return (
    <MenuCheckItem data-testid="leader-can-edit" disabled={q.isLoading || m.isPending} checked={q.data?.leader_can_edit === true} onCheckedChange={(v) => m.mutate(v === true)}>
      Cho phép leader sửa deal của tôi
    </MenuCheckItem>
  );
}

/** The left bar of Quản lý Deal (V1-D, shared with Datahub): template tables first (ordered by their owner), then your own; the default Deals dashboard under "Dashboard". */
function DealSide({ home, currentId, dashboard }: { home: { datahub_id: string | null; tables: DealTable[] }; currentId?: string; dashboard: boolean }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [dialog, setDialog] = useState<{ kind: "add" } | { kind: "rename"; t: DealTable } | { kind: "delete"; t: DealTable } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: dealKeys.home });
  const del = useMutation({
    mutationFn: (t: DealTable) => deleteTable(t.id),
    onSuccess: async (_r, t) => {
      await refresh();
      setDialog(null);
      notify.ok(`Đã xoá bảng "${t.name}"`);
      if (t.id === currentId) void nav({ to: "/quan-ly-deal" });
    },
  });
  // Order (12H-66): template tables are ordered by their owner (one order for everyone who receives them); your own tables, after them, by you.
  // A run is a stretch of neighbours that move among themselves: the template tables you own, or your own tables.
  const dragOf = (t: DealTable) => (t.template_id !== null ? t.template_can_reorder : t.access === "owner");
  const keyOf = (t: DealTable) => (t.template_id !== null ? "t" : "o") + (dragOf(t) ? "1" : "0");
  const templateOf = new Map(home.tables.map((t) => [t.id, t.template_id]));
  const reorderTemplateRun = useReorder<DealHome>({ queryKey: dealKeys.home, apply: (data, ids) => ({ ...data, tables: placeRun(data.tables, ids) }), save: (ids) => reorderTemplates(ids.map((id) => templateOf.get(id)!)) });
  const reorderOwnRun = useReorder<DealHome>({ queryKey: dealKeys.home, apply: (data, ids) => ({ ...data, tables: placeRun(data.tables, ids) }), save: (ids) => Promise.all(ids.map((id, i) => updateTable(id, { position: i }))) });
  const reorder = (first: DealTable, ids: string[]) => (first.template_id !== null ? reorderTemplateRun : reorderOwnRun).mutate(ids);
  const runOf = (t: DealTable) => splitRuns(home.tables, keyOf).find((r) => r.includes(t))!;
  const step = (t: DealTable, by: -1 | 1) => {
    const run = runOf(t);
    const ids = run.map((x) => x.id);
    const from = ids.indexOf(t.id);
    ids.splice(from + by, 0, ids.splice(from, 1)[0]!);
    reorder(run[0]!, ids);
  };
  const tables: SideEntry[] = home.tables.map((t) => {
    const on = t.id === currentId;
    const mine = t.template_id === null;
    const drag = dragOf(t);
    const run = runOf(t);
    const i = run.indexOf(t);
    return {
      id: t.id,
      name: t.name,
      to: "/quan-ly-deal/$tableId",
      params: { tableId: t.id },
      group: mine ? "o" : "t",
      drag,
      icon: <Table2 size={16} aria-hidden className="shrink-0 text-muted-foreground" />,
      menu: on && (mine || drag) ? (
        <Menu trigger={<Button variant="ghost" aria-label={`Tuỳ chọn bảng ${t.name}`} className="!min-h-6 !w-6 !px-0 sm:!min-h-6 sm:!min-w-6"><MoreHorizontal size={16} aria-hidden /></Button>} align="start">
          {mine && <MenuItem onSelect={() => setDialog({ kind: "rename", t })}><Pencil size={16} aria-hidden /> Đổi tên bảng</MenuItem>}
          {drag && <MenuItem disabled={i === 0} onSelect={() => step(t, -1)}><ChevronUp size={16} aria-hidden /> Chuyển lên</MenuItem>}
          {drag && <MenuItem disabled={i === run.length - 1} onSelect={() => step(t, 1)}><ChevronDown size={16} aria-hidden /> Chuyển xuống</MenuItem>}
          {mine && <MenuSeparator />}
          {mine && <MenuItem danger onSelect={() => setDialog({ kind: "delete", t })}><Trash2 size={16} aria-hidden /> Xoá bảng</MenuItem>}
        </Menu>
      ) : undefined,
    };
  });
  // Only the default "Deals" dashboard exists here (the page reads it by name), so the group has one row and no "+".
  const dashboards: SideEntry[] | null = home.tables.some((t) => t.role_set === "deals") ? [{ id: "deals-dashboard", name: "Deals", to: "/quan-ly-deal/dashboard", icon: <LayoutDashboard size={16} aria-hidden className="shrink-0 text-muted-foreground" />, testid: "deal-dashboard-tab" }] : null;
  return (
    <>
      <SideNav
        tables={tables}
        dashboards={dashboards}
        tableId={currentId}
        dashboardId={dashboard ? "deals-dashboard" : undefined}
        dashboardsFirst
        onReorderTables={(ids) => { const first = home.tables.find((t) => t.id === ids[0]); if (first) reorder(first, ids); }}
        tableAdd={home.datahub_id ? <button type="button" aria-label="Thêm bảng" title="Thêm bảng" className={SIDE_ADD_BTN} onClick={() => setDialog({ kind: "add" })}><Plus size={14} aria-hidden /></button> : undefined}
      />
      {dialog?.kind === "add" && home.datahub_id && (
        <TableNameDialog
          title="Thêm bảng"
          submit="Thêm bảng"
          onClose={() => setDialog(null)}
          save={async (name) => {
            const t = await createTable(home.datahub_id!, name);
            await refresh();
            void nav({ to: "/quan-ly-deal/$tableId", params: { tableId: t.id } });
            notify.ok(`Đã thêm bảng "${name}"`);
          }}
        />
      )}
      {dialog?.kind === "rename" && (
        <TableNameDialog
          title="Đổi tên bảng"
          submit="Lưu"
          initial={dialog.t.name}
          onClose={() => setDialog(null)}
          save={async (name) => {
            await updateTable(dialog.t.id, { name });
            await refresh();
            notify.ok("Đã lưu");
          }}
        />
      )}
      {dialog?.kind === "delete" && (
        <>
          <ConfirmDialog title="Xoá bảng?" message={<>Bảng "{dialog.t.name}" cùng toàn bộ dòng của nó sẽ vào thùng rác. Bạn khôi phục được trong 7 ngày.</>} confirmLabel="Xoá bảng" busy={del.isPending} onConfirm={() => del.mutate(dialog.t)} onClose={() => setDialog(null)} />
          {del.error && <div className="fixed bottom-4 left-1/2 z-[60] -translate-x-1/2"><ErrorText error={del.error} /></div>}
        </>
      )}
    </>
  );
}
