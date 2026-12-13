import { useQuery } from "@tanstack/react-query";
import { ChevronDown, LayoutTemplate, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Button, Select } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { TaskRowsSkeleton } from "./row-skeleton";
import { getTable, listViews, dhKeys } from "@/lib/datahub/api";
import { getDealHome } from "@/lib/datahub/deal-api";
import { overlayQuery, useSharedPeriodState } from "@/lib/datahub/deal-view";
import { PeriodButton } from "@/pages/deal/period-bar";
import { buildQuery } from "@/lib/datahub/view-config";
import { cn } from "@/lib/utils";
import { optionChipVar } from "@/lib/theme";
import { PersonSelect } from "./fields";
import { useListNames, useMyLists, usePeopleByIds, useTaskPages, WS } from "./api";
import { groupByDeal, isOverdue, vnToday } from "./model";
import { DealChip, DealSearch, dealText, useRowLabels } from "./row-bits";
import { QuickAddModal } from "./quick-add";
import { ApplyTemplateDialog } from "./templates";
import { TaskRow } from "./task-row";
import { useTick } from "./use-tick";
import type { DealCandidate, Task } from "./types";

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
  const [more, setMore] = useState(false);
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
  // The server pages BY DEAL: every deal of the choice comes with its head, a deal with no task has an empty group (design 5.1, Opus 13/12).
  const pages = useMemo(() => (q.data?.pages ?? []) as unknown as { deal_order?: string[]; deals?: Record<string, DealHead> }[], [q.data]);
  const dealOrder = useMemo(() => pages.flatMap((p) => p.deal_order ?? []), [pages]);
  const heads = useMemo(() => Object.assign({}, ...pages.map((p) => p.deals ?? {})) as Record<string, DealHead>, [pages]);
  const groups = useMemo(() => {
    const by = groupByDeal(q.rows, labels);
    const tasksOf = new Map(by.map((g) => [g.key, g.rows]));
    return dealOrder.map((id) => ({ key: id, label: heads[id]?.name ?? labels.get(id) ?? "Deal", rows: tasksOf.get(id) ?? [] }));
  }, [dealOrder, heads, q.rows, labels]);
  const today = vnToday();
  const extra = q.data?.pages[0] as unknown as { deal_counts?: { open: number; overdue: number; no_next_task: number; closing_soon: number } } | undefined;
  const counts = extra?.deal_counts;
  const leadNames = usePeopleByIds(Object.values(heads).flatMap((d) => d.leading ?? []));

  if (deals.loading) return <Skeleton className="h-24 w-full" />;
  if (!deals.id) return <EmptyState title="Chưa có bảng Deals" />;

  const filtered = status !== "open" || !!kind || !!listId || !!assignee;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="screen-deal">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex-1" />
        <Segmented label="Cách chọn deal" size="sm" role="radio" className="shrink-0" value={mode} onChange={setMode} items={[{ value: "view", label: "Theo view Deals" }, { value: "deals", label: "Chọn deal" }]} />
        {mode === "view" ? (
          <>
            <div className="w-44">
              <Select aria-label="View Deals" data-testid="deal-view-select" value={view?.id ?? ""} onChange={(e) => setViewId(e.target.value)}>
                {viewList.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </Select>
            </div>
            <span data-testid="deal-period"><PeriodButton state={periodState} scope="deals" showRule /></span>
          </>
        ) : (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {picked.map((d) => <DealChip key={d.row_id} name={dealText(d)} onDrop={() => setPicked((p) => p.filter((x) => x.row_id !== d.row_id))} />)}
            <Popover label="Chọn deal" open={adding} onOpenChange={setAdding} width="w-[20rem]" modal trigger={<Button variant="secondary" className="!min-h-8 text-xs" data-testid="deal-add">Thêm deal</Button>}>
              <DealSearch autoFocus picked={picked.map((d) => d.row_id)} onPick={(d) => { setAdding(false); setPicked((p) => (p.length >= 500 ? p : [...p, d])); }} />
            </Popover>
          </div>
        )}
        <Popover label="Lọc thêm" open={more} onOpenChange={setMore} width="w-[18rem]" trigger={<Button variant="secondary" data-testid="deal-more">Lọc{filtered ? " ·" : ""}</Button>}>
          <div className="flex flex-col gap-2 p-3">
            <div role="radiogroup" aria-label="Lọc theo trạng thái" className="flex flex-wrap gap-2">
              {([["open", "Đang mở"], ["closed", "Đã đóng"], ["all", "Tất cả"]] as [Status, string][]).map(([v, l]) => (
                <button key={v} type="button" role="radio" aria-checked={status === v} onClick={() => setStatus(v)} className={cn("h-7 rounded-full px-3 text-[13px] transition-colors", status === v ? "bg-primary-soft font-medium text-primary" : "bg-muted text-foreground hover:bg-selected")}>{l}</button>
              ))}
            </div>
            <Select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Lọc theo loại">
              <option value="">Việc và họp</option>
              <option value="task">Việc</option>
              <option value="meeting">Họp</option>
            </Select>
            <Select value={listId} onChange={(e) => setListId(e.target.value)} aria-label="Lọc theo list">
              <option value="">Mọi list</option>
              {(lists.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
            <PersonSelect label="Lọc theo người nhận" meId={me} allowClear onPick={(p) => setAssignee(p ? { id: p.id, full_name: p.id === me ? "Tôi" : p.full_name } : null)} trigger={<Button variant="secondary" data-testid="deal-assignee">{assignee ? `Người nhận: ${assignee.full_name}` : "Mọi người nhận"}</Button>} />
          </div>
        </Popover>
      </div>
      {counts && ready && (
        <div className="flex flex-wrap gap-2 text-[13px]" data-testid="deal-counts">
          {([["Đang mở", counts.open, "open"], ["Chưa có việc tiếp theo", counts.no_next_task, "next"], ["Có việc quá hạn", counts.overdue, "late"], ["Sắp chốt trong 7 ngày", counts.closing_soon, "soon"]] as [string, number, string][]).map(([l, n, k]) => (
            <span key={k} data-testid={`deal-count-${k}`} className={cn("inline-flex h-7 items-center gap-1.5 rounded-full px-3", k === "open" ? "bg-primary-soft font-medium text-primary" : "bg-lane text-foreground")}>
              {l}<span className={cn("tabular-nums", k === "open" ? "text-primary" : "text-muted-foreground")}>{n}</span>
            </span>
          ))}
        </div>
      )}
      <div className="contain-scroll-y flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto" data-testid="task-scroll">
        {!ready ? (
          mode === "deals" ? <EmptyState title="Chọn deal để xem việc" /> : readQuery && !narrowed ? <EmptyState title="View này chưa lọc deal nào" hint="Chọn một kỳ hoặc một view có bộ lọc để xem việc." /> : table.isError || views.isError ? <ErrorState error={table.error ?? views.error} onRetry={() => { void table.refetch(); void views.refetch(); }} /> : <div className="flex flex-col gap-2 p-3"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
        ) : q.isLoading ? (
          <TaskRowsSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : groups.length === 0 ? (
          <EmptyState title={"Không có deal nào khớp"} />
        ) : (
          <>
            {groups.map((g) => <DealGroup key={g.key} label={g.label} count={g.rows.length} deal={deals.id ? { table_id: deals.id, row_id: g.key } : null} me={me} next={nextOf(g.rows)} head={headText(heads[g.key], leadNames)}>{g.rows.map((t) => <TaskRow key={t.id} task={t} today={today} me={me} showAssignee listName={t.list_id ? names.get(t.list_id)?.name : undefined} onOpen={onOpen} onTick={(x) => void tick(x)} />)}</DealGroup>)}
            {q.hasNextPage && <div className="flex justify-center p-3"><Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Tải thêm</Button></div>}
          </>
        )}
      </div>
      {dialog}
    </div>
  );
}

/** The head of a deal card, as the server sent it (null = the person may not see that column). */
interface DealHead { name: string | null; stage: string | null; stage_color: string | null; stage_index: number | null; revenue: number | null; leading: string[] | null }
const headText = (d: DealHead | undefined, names: Map<string, { full_name: string }>) => ({
  stage: d?.stage ?? null,
  chip: d?.stage ? optionChipVar(d.stage_color ?? undefined, d.stage_index ?? 0) : undefined,
  meta: [d?.revenue != null ? `${new Intl.NumberFormat("vi-VN").format(d.revenue)} ₫` : "", d?.leading?.length ? `Leading ${d.leading.map((id) => names.get(id)?.full_name ?? "…").join(", ")}` : ""].filter(Boolean).join(" · "),
});

const OPEN = ["todo", "doing", "review"];
/** "Việc tiếp theo": the open task of the deal that is due first (a task with no date goes last); none open says so. */
function nextOf(rows: Task[]): { text: string; late: boolean } {
  const open = rows.filter((t) => OPEN.includes(t.status)).sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
  const t = open[0];
  if (!t) return { text: "Chưa có việc tiếp theo", late: true };
  const day = t.due_date ? ` · ${t.due_date.slice(8, 10)}/${t.due_date.slice(5, 7)}` : "";
  return { text: `Việc tiếp theo: ${t.name}${day}`, late: isOverdue(t) };
}

/** One deal: its name and count, "Áp mẫu" and "+" (a task stuck to this deal) at the head, then its tasks. */
function DealGroup({ label, count, deal, me, next, head, children }: { label: string; count: number; deal: { table_id: string; row_id: string } | null; me: string; next: { text: string; late: boolean }; head: { stage: string | null; chip?: React.CSSProperties; meta: string }; children: React.ReactNode }) {
  const [shut, setShut] = useState(false);
  const [applying, setApplying] = useState(false);
  const [adding, setAdding] = useState(false);
  return (
    <section aria-label={label} data-testid="deal-group" className="shrink-0 overflow-hidden rounded-2xl border border-border-soft bg-card">
      <div className="flex items-center gap-2 bg-workspace pr-3">
        <button type="button" onClick={() => setShut((s) => !s)} aria-expanded={!shut} className="flex min-h-12 min-w-0 flex-1 items-center gap-2 px-4 text-left">
          <ChevronDown size={12} aria-hidden className={cn("shrink-0 text-faint transition-transform", shut && "-rotate-90")} />
          <span className="min-w-0 truncate text-[15px] font-semibold text-foreground">{label}</span>
          {count > 0 && <span className="text-xs tabular-nums text-faint">{count}</span>}
          {head.stage && <span data-testid="deal-stage" style={head.chip} className="shrink-0 rounded-full border border-transparent px-2 py-0.5 text-[11px] font-medium">{head.stage}</span>}
          {head.meta && <span data-testid="deal-meta" className="min-w-0 truncate text-xs text-muted-foreground">{head.meta}</span>}
        </button>
        <span data-testid="deal-next" className={cn("min-w-0 truncate text-xs", next.late ? "text-bad" : "text-muted-foreground")}>{next.text}</span>
        {deal && <button type="button" data-testid="deal-apply" onClick={() => setApplying(true)} className="flex h-7 items-center gap-1 rounded-lg border border-border-soft bg-card px-2.5 text-xs hover:bg-muted"><LayoutTemplate size={13} aria-hidden />Áp mẫu</button>}
        {deal && <button type="button" aria-label={`Thêm việc cho ${label}`} data-testid="deal-add-task" onClick={() => setAdding(true)} className="grid size-7 place-items-center rounded-lg border border-border-soft bg-card text-primary hover:bg-primary-soft"><Plus size={14} aria-hidden /></button>}
      </div>
      {!shut && <ul>{children}</ul>}
      {deal && applying && <ApplyTemplateDialog tableId={deal.table_id} rowId={deal.row_id} onClose={() => setApplying(false)} />}
      {deal && <QuickAddModal open={adding} onClose={() => setAdding(false)} defaults={{ assigneeId: me, row: deal }} />}
    </section>
  );
}
