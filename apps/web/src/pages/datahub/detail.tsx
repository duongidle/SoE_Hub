import { cn } from "@/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PersonChip } from "@/components/ui/person";
import { useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { ChevronDown, ChevronUp, Layers, LayoutDashboard, MoreHorizontal, Pencil, Plus, Share2, Table2, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SHARE_PERMISSION_LABELS } from "@soe/shared";
import { Badge } from "@/components/ui/badge";
import { Button, ConfirmDialog, ErrorText, Field, Input, Modal, PageTitle } from "@/components/ui/form";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, NoAccessState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import { createTable, deleteTable, dhKeys, getDatahub, getTable, restoreTable, updateTable } from "@/lib/datahub/api";
import { dashKeys, getDashboard, listDashboards } from "@/lib/dashboard/api";
import { useCrumbs } from "@/lib/page-chrome";
import type { PageAction } from "@/lib/page-actions";
import type { DatahubBrief, TableBrief } from "@/lib/datahub/types";
import { nameError } from "./list";
import { DashboardArea, NewDashboardDialog, useDashboardReorder } from "./dashboard/dashboard-area";
import { ImportDialog } from "./import-dialog";
import { MergeDialog } from "./merge-dialog";
import { ShareDialog } from "./share-dialog";
import { SIDE_ADD_BTN, SideNav, type SideEntry } from "./side-nav";
import { placeRun, useReorder } from "./sortable";
import { TableView } from "./table-view";

/** `/datahub/:datahubId/:tableId` — the tabs of the tables of one datahub, and the open table below them. */
export function DatahubPage() {
  const { datahubId: pathDatahubId, tableId, dashboardId } = useParams({ strict: false }) as { datahubId?: string; tableId?: string; dashboardId?: string };
  const onDashboard = useRouterState({ select: (s) => /\/dashboard(\/|$)/.test(s.location.pathname) });
  const onTable = useRouterState({ select: (s) => s.location.pathname.startsWith("/datahub/bang/") });
  const leaving = useRouterState({ select: (s) => !s.location.pathname.startsWith("/datahub") });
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
    // (the address may name a table a moment before the params catch up: then keep the address, with its ?row=)
    if (dh && !tableId && !onTable && !leaving && !onDashboard && dh.tables[0]) void nav({ to: "/datahub/bang/$tableId", params: { tableId: dh.tables[0].id }, replace: true });
  }, [dh, tableId, onTable, leaving, onDashboard, datahubId, nav]);

  if (q.isLoading || (!pathDatahubId && lookup.data && dhQ.isLoading)) {
    return (
      <div className="flex flex-col gap-3 p-6" aria-busy="true" aria-label="Đang tải datahub">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-9 w-full max-w-xl" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (q.error instanceof ApiError && (q.error.status === 403 || q.error.status === 404)) {
    if (!pathDatahubId && tableId) return <div className="p-6"><NoAccessState title="Không mở được bảng" hint="Bảng này không tồn tại, đã bị xoá, hoặc không được chia sẻ cho bạn." /></div>;
    if (!pathDatahubId) return <div className="p-6"><NoAccessState title="Không mở được dashboard" hint="Dashboard này không tồn tại, đã bị xoá, hoặc không được chia sẻ cho bạn." /></div>;
    return <div className="p-6"><NoAccessState title="Không mở được datahub" hint="Datahub này không tồn tại, đã bị xoá, hoặc bạn không được chia sẻ." /></div>;
  }
  if (q.error || !dh) return <div className="p-6"><ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được datahub" /></div>;

  const current = dh.tables.find((t) => t.id === tableId);
  return <DatahubBody dh={dh} tableId={tableId} current={current} dashboard={onDashboard ? { id: dashboardId } : null} />;
}

function DatahubBody({ dh, tableId, current, dashboard }: { dh: DatahubBrief; tableId?: string; current?: TableBrief; dashboard: { id?: string } | null }) {
  const dashQ = useQuery({ queryKey: dashKeys.one(dashboard?.id ?? ""), queryFn: () => getDashboard(dashboard!.id!), enabled: !!dashboard?.id });
  useCrumbs(dashboard ? dashQ.data?.name : null); // a dashboard names the top bar, not the datahub
  const [sharing, setSharing] = useState(false);
  const [importing, setImporting] = useState(false);
  // What a person may import into: the owner any normal table; a member only tables they edit and where the owner allows adding rows in bulk.
  const importTables = dh.tables.filter((t) => t.kind !== "merged" && (dh.access === "owner" || (t.access === "edit_data" && t.members_bulk_create !== false)));
  const items: PageAction[] = [
    ...(importTables.length > 0 ? [{ key: "import", label: "Nhập dữ liệu", icon: Upload, priority: "secondary" as const, onClick: () => setImporting(true) }] : []),
    ...(dh.access === "owner" ? [{ key: "share", label: "Chia sẻ", icon: Share2, priority: "secondary" as const, onClick: () => setSharing(true) }] : []),
  ];
  return (
    <div className="flex min-h-0 flex-1" data-testid="datahub-body">
      {/* The name is the last breadcrumb; "Nhập dữ liệu" and "Chia sẻ" sit in the top bar, both secondary: the one main button of the screen is "Thêm dòng". Bảng and Dashboard are in the left bar (V1-D). */}
      <PageTitle items={items}>{dh.name}</PageTitle>
      {sharing && <ShareDialog dh={dh} dashboardId={dashboard?.id} onClose={() => setSharing(false)} />}
      {importing && <ImportDialog target={{ datahub: { id: dh.id, name: dh.name, access: dh.access, tables: importTables.map((t) => ({ id: t.id, name: t.name })) } }} onClose={() => setImporting(false)} />}
      <DatahubSide dh={dh} currentId={dashboard ? undefined : tableId} dashboardId={dashboard?.id} />
      <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", dashboard || !current ? "gap-2 px-4 py-3 sm:px-6" : "")}>
        {dh.access !== "owner" && (
          <span className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
            Chủ: <span className="[overflow-wrap:anywhere]">{dh.owner_name ? <PersonChip person={{ id: dh.owner_id, full_name: dh.owner_name }} /> : "—"}</span>
            <Badge tone="muted">{SHARE_PERMISSION_LABELS[dh.access === "view" ? "view" : "edit_data"]}</Badge>
          </span>
        )}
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
    </div>
  );
}

/** The left bar of a datahub (V1-D, shared with Quản lý Deal): its tables (drag to reorder; the open one has a "..." menu) and, for the owner, its dashboards. */
function DatahubSide({ dh, currentId, dashboardId }: { dh: DatahubBrief; currentId?: string; dashboardId?: string }) {
  const owner = dh.access === "owner";
  const [dialog, setDialog] = useState<{ kind: "add" } | { kind: "merge" } | { kind: "rename"; t: TableBrief } | { kind: "delete"; t: TableBrief } | { kind: "dash" } | null>(null);
  const qc = useQueryClient();
  const nav = useNavigate();
  const dashQ = useQuery({ queryKey: dashKeys.list(dh.id), queryFn: () => listDashboards(dh.id), enabled: owner });
  const dashReorder = useDashboardReorder(dh.id);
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
  const tables: SideEntry[] = dh.tables.map((t, i) => {
    const on = t.id === currentId;
    return {
      id: t.id,
      name: t.name,
      to: "/datahub/bang/$tableId",
      params: { tableId: t.id },
      drag: owner,
      icon: t.kind === "merged" ? <Layers size={16} aria-label="Bảng gộp" className="shrink-0 text-primary" /> : <Table2 size={16} aria-hidden className="shrink-0 text-muted-foreground" />,
      menu: owner && on ? (
        <Menu trigger={<Button variant="ghost" aria-label={`Tuỳ chọn bảng ${t.name}`} className="!min-h-6 !w-6 !px-0 sm:!min-h-6 sm:!min-w-6"><MoreHorizontal size={16} aria-hidden /></Button>} align="start">
          <MenuItem onSelect={() => setDialog({ kind: "rename", t })}><Pencil size={16} aria-hidden /> Đổi tên bảng</MenuItem>
          <MenuItem disabled={i === 0} onSelect={() => move(t, i - 1)}><ChevronUp size={16} aria-hidden /> Chuyển lên</MenuItem>
          <MenuItem disabled={i === dh.tables.length - 1} onSelect={() => move(t, i + 1)}><ChevronDown size={16} aria-hidden /> Chuyển xuống</MenuItem>
          <MenuSeparator />
          <MenuItem danger onSelect={() => setDialog({ kind: "delete", t })}><Trash2 size={16} aria-hidden /> Xoá bảng</MenuItem>
        </Menu>
      ) : undefined,
    };
  });
  const dashList = dashQ.data ?? [];
  const dashboards: SideEntry[] | null = owner ? dashList.map((d) => ({ id: d.id, name: d.name, to: "/datahub/dashboard/$dashboardId", params: { dashboardId: d.id }, drag: true, icon: <LayoutDashboard size={16} aria-hidden className="shrink-0 text-muted-foreground" /> })) : null;
  return (
    <>
      <SideNav
        tables={tables}
        dashboards={dashboards}
        tableId={currentId}
        dashboardId={dashboardId}
        onReorderTables={owner ? (next) => reorder.mutate(next) : undefined}
        onReorderDashboards={(next) => dashReorder.mutate(placeRun(dashList, next).map((d) => d.id))}
        first={{ dashboard: dashboards?.[0] }}
        tableAdd={owner ? (
          <Menu trigger={<button type="button" aria-label="Thêm bảng" title="Thêm bảng" className={SIDE_ADD_BTN}><Plus size={14} aria-hidden /></button>} align="start">
            <MenuItem onSelect={() => setDialog({ kind: "add" })}><Plus size={16} aria-hidden /> Thêm bảng</MenuItem>
            <MenuItem data-testid="add-merged-table" onSelect={() => setDialog({ kind: "merge" })}><Layers size={16} aria-hidden /> Tạo bảng gộp</MenuItem>
          </Menu>
        ) : undefined}
        dashAdd={owner ? <button type="button" aria-label="Thêm dashboard" title="Thêm dashboard" className={SIDE_ADD_BTN} onClick={() => setDialog({ kind: "dash" })}><Plus size={14} aria-hidden /></button> : undefined}
      />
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
      {dialog?.kind === "dash" && (
        <NewDashboardDialog
          dhId={dh.id}
          onClose={() => setDialog(null)}
          onCreated={(d) => {
            void qc.invalidateQueries({ queryKey: dashKeys.list(dh.id) });
            void nav({ to: "/datahub/dashboard/$dashboardId", params: { dashboardId: d.id } });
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
