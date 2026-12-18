import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { LIST_HEAD_CLS } from "@/components/ui/list-parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/form";
import { FilterCard, FilterDivider } from "@/components/ui/filter-bar";
import { Select } from "@/components/ui/select";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { apiList, qs } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import { auKeys, listAutomations, type RunOut } from "./api";
import { RunStatusIcon, durationText, EventText } from "./run-text";
import { RUN_LABEL, RUN_TONE } from "./status";

export function RunBadge({ run }: { run: Pick<RunOut, "status" | "dismissed"> }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Badge tone={RUN_TONE[run.status] ?? "muted"}>{RUN_LABEL[run.status] ?? run.status}</Badge>
      {run.status === "failed" && run.dismissed && <Badge tone="muted" className="max-md:hidden">Đã xử lý</Badge>}
    </span>
  );
}

const RANGES = [
  { value: "1d", label: "24 giờ", ms: 24 * 3600_000 },
  { value: "7d", label: "7 ngày", ms: 7 * 24 * 3600_000 },
  { value: "30d", label: "30 ngày", ms: 30 * 24 * 3600_000 },
  { value: "all", label: "Tất cả", ms: 0 },
] as const;
const STATUSES = ["queued", "running", "waiting", "succeeded", "failed", "skipped", "cancelled"] as const;
const URL_DEFAULT = { status: "all", range: "7d", auto: "", nomatch: "0" };
const PAGE = 30;

/**
 * The runs, newest first, with the filters of the design (state, time, automation) and keyset paging (a button loads the next page).
 * "Không khớp điều kiện" runs stay hidden until the switch is on. `automationId` fixes the automation (the tab of the builder).
 */
export function RunsList({ automationId }: { automationId?: string }) {
  const [url, setUrl] = useUrlState(URL_DEFAULT, ["auto"]);
  const autos = useQuery({ queryKey: auKeys.list("all"), enabled: !automationId, queryFn: () => listAutomations("all") });
  const range = RANGES.find((r) => r.value === url.range) ?? RANGES[1];
  const auto = automationId ?? (url.auto || undefined);
  const params = { automation_id: auto, status: url.status === "all" ? undefined : url.status, range: range.value, include_no_match: url.nomatch === "1" ? true : undefined, limit: PAGE };
  const q = useInfiniteQuery({
    queryKey: auKeys.runList(params),
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      // The start of the window is read when the request goes out, so a list left open keeps its "24 giờ" true.
      const { range: _r, ...rest } = params;
      return apiList<RunOut>(`/automation-runs${qs({ ...rest, from: range.ms ? new Date(Date.now() - range.ms).toISOString() : undefined, cursor: pageParam || undefined })}`);
    },
    getNextPageParam: (p) => p.next_cursor ?? undefined,
    refetchInterval: 30_000,
  });
  const items = q.data?.pages.flatMap((p) => p.data) ?? [];
  const filtered = url.status !== "all" || url.range !== "all" || !!url.auto || url.nomatch === "1";
  // Nothing matches the filters: is it because the filters cut everything, or because there is no run at all?
  const anyRun = useQuery({
    queryKey: auKeys.runList({ automation_id: auto, any: true }),
    enabled: !q.isLoading && !q.error && items.length === 0 && filtered,
    queryFn: () => apiList<RunOut>(`/automation-runs${qs({ automation_id: auto, include_no_match: true, limit: 1 })}`).then((p) => p.data.length > 0),
  });
  const noRunAtAll = filtered && items.length === 0 && anyRun.data === false;
  const cols = "grid-cols-[44px_minmax(0,1fr)_110px] md:grid-cols-[130px_minmax(0,1.2fr)_minmax(0,1.4fr)_90px_110px_150px]";
  return (
    <div className="flex min-h-[320px] flex-1 flex-col max-sm:min-h-0 max-sm:flex-none" data-testid="runs-list">
      <FilterCard inline={!!automationId}>
        <Segmented role="tab" label="Thời gian" value={range.value} onChange={(r) => setUrl({ range: r })} items={RANGES.map((r) => ({ value: r.value, label: r.label }))} />
        <FilterDivider />
        <Select value={url.status} onChange={(e) => setUrl({ status: e.target.value })} aria-label="Lọc theo trạng thái" className="!w-44">
          <option value="all">Mọi trạng thái</option>
          {STATUSES.map((s) => <option key={s} value={s}>{RUN_LABEL[s]}</option>)}
        </Select>
        {!automationId && (
          <Select value={url.auto} onChange={(e) => setUrl({ auto: e.target.value })} aria-label="Lọc theo automation" className="!w-56">
            <option value="">Mọi automation</option>
            {(autos.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        )}
        <Switch checked={url.nomatch === "1"} onChange={(v) => setUrl({ nomatch: v ? "1" : "0" })} label="Hiện lượt không khớp" testid="runs-nomatch" className="!min-h-0 !py-0 !gap-3" />
      </FilterCard>
      <div className={cn("flex min-h-0 flex-1 flex-col gap-3 max-sm:flex-none", automationId ? "px-4 py-4 sm:px-6" : "pt-3")}>
      {q.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true" aria-label="Đang tải lượt chạy">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-11" />)}</div>
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        filtered && !noRunAtAll ? (
          anyRun.isLoading ? <Skeleton className="h-16" /> : <div className="flex items-center gap-3 rounded-card bg-card px-4 py-6 text-sm text-muted-foreground shadow-surface">Không có lượt chạy khớp.<Button variant="secondary" onClick={() => setUrl({ ...URL_DEFAULT, range: "all" })}>Xoá lọc</Button></div>
        ) : (
          <EmptyState title="Chưa có lượt chạy nào" />
        )
      ) : (
        <div role="table" aria-label="Lượt chạy" data-testid="runs-table" className="flex min-h-0 flex-col overflow-hidden rounded-card bg-card shadow-surface">
          <div role="row" className={cn(LIST_HEAD_CLS, "shrink-0", cols, "max-md:[&>:nth-child(n+4)]:hidden")}>
            <span role="columnheader">Trạng thái</span><span role="columnheader">{automationId ? "Khởi chạy" : "Automation"}</span><span role="columnheader" className="max-md:hidden">Ghi chú</span><span role="columnheader" className="max-md:hidden">Số bước</span><span role="columnheader" className="max-md:hidden">Thời gian chạy</span><span role="columnheader">Bắt đầu</span>
          </div>
          <div role="rowgroup" className="contain-scroll-y min-h-0 sm:overflow-y-auto" data-testid="runs-scroll">
          {items.map((r) => (
            <Link key={r.id} to="/automation/luot-chay/$runId" params={{ runId: r.id }} role="row" data-testid="run-row" data-status={r.status} className={cn("grid items-center gap-3 border-b border-border-soft px-4 py-2.5 text-sm last:border-b-0 hover:bg-primary-soft/40", cols)}>
              <span role="cell" className="flex items-center gap-2"><RunStatusIcon status={r.status} label={RUN_LABEL[r.status] ?? r.status} /><span className="text-xs max-md:hidden">{RUN_LABEL[r.status] ?? r.status}{r.status === "failed" && r.dismissed ? " · đã xử lý" : ""}</span></span>
              <span role="cell" className="min-w-0">
                <span className="block truncate font-semibold">{automationId ? <EventText run={r} /> : r.automation_name}</span>
                {!automationId && <span className="block truncate text-xs text-muted-foreground"><EventText run={r} /></span>}
              </span>
              <span role="cell" className="min-w-0 truncate text-xs text-muted-foreground max-md:hidden" title={r.reason ?? undefined}>{r.reason ?? ""}</span>
              <span role="cell" className="text-xs tabular-nums text-muted-foreground max-md:hidden" data-testid="run-steps">{r.steps_total ? `${r.steps_done} / ${r.steps_total}` : "—"}</span>
              <span role="cell" className="text-xs tabular-nums text-muted-foreground max-md:hidden">{durationText(r.started_at, r.finished_at)}</span>
              <span role="cell" className="text-xs text-muted-foreground">{formatWhen(r.started_at ?? r.created_at)}</span>
            </Link>
          ))}
          {q.hasNextPage && (
            <div className="flex justify-center border-t border-border-soft p-2">
              <Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()} data-testid="runs-more">Tải thêm</Button>
            </div>
          )}
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
