import { useQuery } from "@tanstack/react-query";
import { ChevronDown, LayoutTemplate, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Button, Select } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { getTable, listViews, dhKeys } from "@/lib/datahub/api";
import { getDealHome } from "@/lib/datahub/deal-api";
import { overlayQuery, useSharedPeriodState } from "@/lib/datahub/deal-view";
import { PeriodButton } from "@/pages/deal/period-bar";
import { buildQuery } from "@/lib/datahub/view-config";
import { cn } from "@/lib/utils";
import { PersonSelect } from "./fields";
import { useListNames, useMyLists, useTaskPages, WS } from "./api";
import { groupByDeal, vnToday } from "./model";
import { DealChip, DealSearch, dealText, useRowLabels } from "./row-bits";
import { QuickAddModal } from "./quick-add";
import { ApplyTemplateDialog } from "./templates";
import { TaskRow } from "./task-row";
import { useTick } from "./use-tick";
import type { DealCandidate } from "./types";

/** Where Việc theo deal keeps its own period (design 5.1, Opus 11/12: "Tất cả" at first, remembered). */
export const DEAL_PERIOD_KEY = "workhub.deal.period";
type Mode = "view" | "deals";
type Status = "open" | "closed" | "all";

/** The Deals table of the person's tree (the one `workspace.deal.tasks` reads). */
function useDealsTable() {
  const home = useQuery({ queryKey: [WS, "deal-home"], queryFn: getDealHome, staleTime: 60_000 });
  const id = home.data?.tables.find((t) => t.role_set === "deals" && t.kind === "normal")?.id ?? null;
  return { id, loading: home.isLoading, error: home.error };
}

/**
 * Việc theo deal (design 5.1): every task stuck to the deals of a saved view of the Deals table, or to deals picked one by one (500 at most), grouped
 * by deal. The view is read the way the Deals table reads it (its filter, and the shared period bar when the view follows it); the server then keeps only
 * the deals the person sees and the tasks they may open.
 */
export function DealTasksScreen({ me, onOpen }: { me: string; onOpen: (id: string) => void }) {
  const deals = useDealsTable();
  const table = useQuery({ queryKey: dhKeys.table(deals.id ?? ""), enabled: !!deals.id, queryFn: () => getTable(deals.id!), staleTime: 60_000 });
  const views = useQuery({ queryKey: dhKeys.views(deals.id ?? ""), enabled: !!deals.id, queryFn: () => listViews(deals.id!), staleTime: 60_000 });
  // The period of this screen is its own (not the one of the Deals page): "Tất cả" at first, remembered on this device.
  const periodState = useSharedPeriodState({ key: DEAL_PERIOD_KEY, defaultAll: true });
  const period = periodState.value;
  const lists = useMyLists();
  const [mode, setMode] = useState<Mode>("view");
  const [viewId, setViewId] = useState<string>("");
  const [picked, setPicked] = useState<DealCandidate[]>([]);
  const [status, setStatus] = useState<Status>("open");
  const [kind, setKind] = useState("");
  const [listId, setListId] = useState("");
  const [assignee, setAssignee] = useState<{ id: string; full_name: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const { tick, dialog } = useTick();

  const viewList = views.data?.views ?? [];
  const view = viewList.find((v) => v.id === viewId) ?? viewList.find((v) => v.id === views.data?.last_view_id) ?? viewList[0];
  const readQuery = useMemo(() => (table.data && view ? overlayQuery(buildQuery(view.config, table.data.columns), table.data, view.config, period, null) : null), [table.data, view, period]);

  const base = { table_id: deals.id ?? undefined, status, kind: kind || undefined, list_id: listId || undefined, assignee_id: assignee?.id };
  const params = mode === "deals" ? { ...base, row_ids: picked.map((d) => d.row_id) as never } : { ...base, row_filter: readQuery?.filter as never, row_time_filter: readQuery?.timeFilter as never, row_search: readQuery?.search };
  // The server refuses a call that picks no deal ("deals_required"): a view with no filter on "Tất cả" narrows nothing, so the screen asks for a view with a filter or a period.
  const narrowed = !!(readQuery && (readQuery.filter || readQuery.timeFilter || readQuery.search));
  const ready = !!deals.id && (mode === "deals" ? picked.length > 0 : narrowed);
  const q = useTaskPages("deal-tasks", "/workspace/deal-tasks", params, ready);
  const labels = useRowLabels(deals.id, q.rows.map((t) => t.row_id ?? ""));
  const names = useListNames(q.rows.map((t) => t.list_id));
  const groups = useMemo(() => groupByDeal(q.rows, labels), [q.rows, labels]);
  const today = vnToday();

  if (deals.loading) return <Skeleton className="h-24 w-full" />;
  if (!deals.id) return <EmptyState title="Chưa có bảng Deals" />;

  const filtered = status !== "open" || !!kind || !!listId || !!assignee;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="screen-deal">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Cách chọn deal" size="sm" role="radio" className="shrink-0" value={mode} onChange={setMode} items={[{ value: "view", label: "Theo view Deals" }, { value: "deals", label: "Chọn deal" }]} />
        {mode === "view" ? (
          <div className="flex min-w-[10rem] flex-1 items-center gap-2">
          <div className="min-w-0 flex-1">
            <Select aria-label="View Deals" data-testid="deal-view-select" value={view?.id ?? ""} onChange={(e) => setViewId(e.target.value)}>
              {viewList.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </Select>
          </div>
          <span data-testid="deal-period"><PeriodButton state={periodState} scope="deals" showRule /></span>
          </div>
        ) : (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {picked.map((d) => <DealChip key={d.row_id} name={dealText(d)} onDrop={() => setPicked((p) => p.filter((x) => x.row_id !== d.row_id))} />)}
            <Popover label="Chọn deal" open={adding} onOpenChange={setAdding} width="w-[20rem]" modal trigger={<Button variant="secondary" className="!min-h-8 text-xs" data-testid="deal-add">Thêm deal</Button>}>
              <DealSearch autoFocus picked={picked.map((d) => d.row_id)} onPick={(d) => { setAdding(false); setPicked((p) => (p.length >= 500 ? p : [...p, d])); }} />
            </Popover>
          </div>
        )}
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
          <div className="sm:w-44"><Select value={status} onChange={(e) => setStatus(e.target.value as Status)} aria-label="Lọc theo trạng thái">
            <option value="open">Đang mở</option>
            <option value="closed">Đã đóng</option>
            <option value="all">Tất cả</option>
          </Select></div>
          <div className="sm:w-44"><Select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Lọc theo loại">
            <option value="">Việc và họp</option>
            <option value="task">Việc</option>
            <option value="meeting">Họp</option>
          </Select></div>
          <div className="sm:w-44"><Select value={listId} onChange={(e) => setListId(e.target.value)} aria-label="Lọc theo list">
            <option value="">Mọi list</option>
            {(lists.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select></div>
          <PersonSelect label="Lọc theo người nhận" meId={me} allowClear onPick={(p) => setAssignee(p ? { id: p.id, full_name: p.id === me ? "Tôi" : p.full_name } : null)} trigger={<Button variant="secondary" data-testid="deal-assignee">{assignee ? `Người nhận: ${assignee.full_name}` : "Mọi người nhận"}</Button>} />
        </div>
      </div>
      <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto rounded-card border border-border-soft bg-card" data-testid="task-scroll">
        {!ready ? (
          mode === "deals" ? <EmptyState title="Chọn deal để xem việc" /> : readQuery && !narrowed ? <EmptyState title="View này chưa lọc deal nào" hint="Chọn một kỳ hoặc một view có bộ lọc để xem việc." /> : table.isError || views.isError ? <ErrorState error={table.error ?? views.error} onRetry={() => { void table.refetch(); void views.refetch(); }} /> : <div className="flex flex-col gap-2 p-3"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
        ) : q.isLoading ? (
          <div className="flex flex-col gap-2 p-3"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : q.rows.length === 0 ? (
          <EmptyState title={filtered ? "Không có việc nào khớp bộ lọc" : "Các deal này chưa có việc"} />
        ) : (
          <>
            {groups.map((g) => <DealGroup key={g.key} label={g.label} count={g.rows.length} deal={g.rows[0]?.row_id && deals.id ? { table_id: deals.id, row_id: g.rows[0].row_id } : null} me={me}>{g.rows.map((t) => <TaskRow key={t.id} task={t} today={today} me={me} showAssignee listName={t.list_id ? names.get(t.list_id)?.name : undefined} onOpen={onOpen} onTick={(x) => void tick(x)} />)}</DealGroup>)}
            {q.hasNextPage && <div className="flex justify-center p-3"><Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Tải thêm</Button></div>}
          </>
        )}
      </div>
      {dialog}
    </div>
  );
}

/** One deal: its name and count, "Áp mẫu" and "+" (a task stuck to this deal) at the head, then its tasks. */
function DealGroup({ label, count, deal, me, children }: { label: string; count: number; deal: { table_id: string; row_id: string } | null; me: string; children: React.ReactNode }) {
  const [shut, setShut] = useState(false);
  const [applying, setApplying] = useState(false);
  const [adding, setAdding] = useState(false);
  return (
    <section aria-label={label} data-testid="deal-group" className="border-b border-border-soft last:border-b-0">
      <div className="flex items-center gap-1 pr-2">
        <button type="button" onClick={() => setShut((s) => !s)} aria-expanded={!shut} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-3 text-left sm:min-h-10">
          <ChevronDown size={14} aria-hidden className={cn("shrink-0 text-muted-foreground transition-transform", shut && "-rotate-90")} />
          <span className="min-w-0 truncate text-[15px] font-semibold text-foreground">{label}</span>
          <span className="text-xs tabular-nums text-faint">{count}</span>
        </button>
        {deal && <Button variant="ghost" className="!min-h-8 text-xs" data-testid="deal-apply" onClick={() => setApplying(true)}><LayoutTemplate size={13} className="mr-1" aria-hidden />Áp mẫu</Button>}
        {deal && <Button variant="ghost" className="!min-h-8 !px-2" aria-label={`Thêm việc cho ${label}`} data-testid="deal-add-task" onClick={() => setAdding(true)}><Plus size={15} aria-hidden /></Button>}
      </div>
      {!shut && <ul>{children}</ul>}
      {deal && applying && <ApplyTemplateDialog tableId={deal.table_id} rowId={deal.row_id} onClose={() => setApplying(false)} />}
      {deal && <QuickAddModal open={adding} onClose={() => setAdding(false)} defaults={{ assigneeId: me, row: deal }} />}
    </section>
  );
}
