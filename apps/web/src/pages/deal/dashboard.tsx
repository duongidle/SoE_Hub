import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Select } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { listDashboards, listSharedDashboards } from "@/lib/dashboard/api";
import { formatCompact, formatValue } from "@/lib/dashboard/format";
import { dhKeys, getDatahub, resolveTimeRange } from "@/lib/datahub/api";
import { CYCLE_MILESTONES, dealCycleKeys, getCycle, getForecast, type CycleMilestone, type DealCycle, type DealHome } from "@/lib/datahub/deal-api";
import type { useSharedPeriodState } from "@/lib/datahub/deal-view";
import { rangeName } from "@/lib/datahub/time-ui";
import type { TimeRange } from "@soe/shared";
import { can, useMe } from "@/lib/session";
import { cn } from "@/lib/utils";
import { DashboardView } from "../datahub/dashboard/dashboard-view";

/** The name of the dashboard the system makes for every tree (`DEAL_DASHBOARD_NAME` on the server). */
const DEALS_DASHBOARD = "Deals";
const MILESTONE_KEY = "soe.deal.cycle-milestone";

function readMilestone(): CycleMilestone {
  try {
    const v = localStorage.getItem(MILESTONE_KEY);
    if (CYCLE_MILESTONES.some((m) => m.value === v)) return v as CycleMilestone;
  } catch { /* the choice just does not survive a reload */ }
  return "median";
}

/**
 * The dashboard of Quản lý Deal (module4 13): the default "Deals" dashboard of the tree, numbers of the person who reads it, in the shared period of the bar
 * above (module4 11a). The cohort milestone is each person's choice; the cut-off date and the forecast of the team are the server's numbers.
 */
export function DealDashboard({ home, period, periodButton }: { home: DealHome; period: ReturnType<typeof useSharedPeriodState>; periodButton: React.ReactNode }) {
  const me = useMe().data;
  const isManager = !!me?.user.roles.includes("manager");
  const datahubId = home.tables.find((t) => t.role_set === "deals")?.datahub_id ?? home.datahub_id;
  const idQ = useQuery({
    queryKey: ["deal-dashboard", datahubId, isManager],
    enabled: !!datahubId,
    queryFn: async () => {
      if (isManager) return (await listDashboards(datahubId!)).find((d) => d.name === DEALS_DASHBOARD)?.id ?? null;
      return (await listSharedDashboards()).find((d) => d.datahub_id === datahubId && d.name === DEALS_DASHBOARD)?.id ?? null;
    },
  });
  const dhQ = useQuery({ queryKey: dhKeys.datahub(datahubId ?? ""), enabled: !!datahubId && isManager, queryFn: () => getDatahub(datahubId!) });
  const all = period.value?.all === true;
  // "Toàn bộ thời gian": a range with no ends (the server reads it as no cut at all); the dates the forecast needs are the widest the server accepts.
  const range: TimeRange | undefined = all ? { kind: "between" } : period.value?.range;
  const info = useQuery({ queryKey: dhKeys.timeRange(range), enabled: !!range, queryFn: () => resolveTimeRange(range!), staleTime: 60_000 });

  const [milestone, setMilestone] = useState<CycleMilestone>(readMilestone);
  const [cut, setCut] = useState(false);
  // The one-line filters of the dashboard are drawn into this node of the cohort row (12H-52).
  const [filterSlot, setFilterSlot] = useState<HTMLElement | null>(null);
  const cycle = useQuery({ queryKey: dealCycleKeys.cycle(milestone), queryFn: () => getCycle(milestone), staleTime: 60_000 });
  const pick = (m: CycleMilestone) => {
    setMilestone(m);
    try { localStorage.setItem(MILESTONE_KEY, m); } catch { /* ignore */ }
  };

  if (idQ.isLoading || (isManager && dhQ.isLoading) || !info.data || !range) return <Skeleton className="h-64 w-full" aria-busy="true" aria-label="Đang tải dashboard" />;
  if (idQ.error) return <ErrorState error={idQ.error} onRetry={() => void idQ.refetch()} title="Không tải được dashboard Deals" />;
  if (!idQ.data) return <EmptyState title="Chưa có dashboard Deals" hint="Dashboard được dựng cùng bộ bảng mặc định của cây. Nhờ Manager kiểm tra bảng Deals ở trang Template." />;
  const label = CYCLE_MILESTONES.find((m) => m.value === milestone)?.label ?? milestone;
  const c = cycle.data;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="deal-dashboard">
    {/* The title bar (V1-D): the name of the default dashboard (it is read by this name, so no rename or delete here); at the right the one-line filters drawn into `filterSlot` (time, Lọc, Thêm biểu đồ). */}
    <div className="flex min-h-12 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border-soft bg-card px-4 py-1.5 -mx-4 -mt-3 sm:-mx-6 sm:px-6">
      <h2 className="min-w-0 truncate text-sm font-bold text-foreground" data-testid="dashboard-title">{DEALS_DASHBOARD}</h2>
      <div ref={setFilterSlot} className="ml-auto flex min-w-0 justify-end empty:hidden" />
    </div>
    {/* The page itself does not scroll (the table pages fill the window), so the dashboard has its own vertical scroller. */}
    <div className="contain-scroll-y flex min-h-0 flex-1 flex-col overflow-y-auto pt-3.5">
    <div className="flex flex-col gap-3.5 pb-2">
      {can(me, "deal:forecast:read") && <ForecastPanel periodButton={periodButton} from={all ? "1900-01-01" : info.data.from} to={all ? "2200-12-31" : info.data.to} name={all ? "Toàn bộ thời gian" : rangeName(period.value!.range, info.data.fiscal_start_month)} />}
      <section aria-label="Chu kỳ deal" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card bg-card px-4 py-3 text-sm shadow-surface">
        <label className="flex items-center gap-2">
          <span className="font-medium">Chu kỳ deal</span>
          <Select aria-label="Chu kỳ deal" data-testid="cycle-milestone" className="!w-auto" value={milestone} onChange={(e) => pick(e.target.value as CycleMilestone)}>
            {CYCLE_MILESTONES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </Select>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-4 w-4" data-testid="cycle-cut" checked={cut} onChange={(e) => setCut(e.target.checked)} />
          Ẩn các tháng còn nhiều deal đang xử lý
        </label>
        <p className="min-w-0 flex-1 basis-72 border-l border-border-soft pl-4 text-xs leading-relaxed text-muted-foreground max-sm:border-l-0 max-sm:pl-0" data-testid="cycle-note">
          {cycle.isLoading ? "Đang tính chu kỳ…" : cycle.error || !c ? "Không tính được chu kỳ deal." : cycleNote(c, label)}
        </p>
        {!can(me, "deal:forecast:read") && <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">{periodButton}</div>}
      </section>
      {/* 12H-20: no frame around the cards; the head card of the dashboard and the chart cards sit straight on the page. */}
      <div data-testid="deal-dashboard-canvas">
        <DashboardView
          looseKpi
          key={idQ.data}
          dashboardId={idQ.data}
          mode={isManager ? "owner" : "viewer"}
          dh={isManager ? dhQ.data : undefined}
          period={{ range, from: info.data.from, to: info.data.to }}
          mature={c ? { through: c.mature_through, cut } : null}
          filterSlot={filterSlot}
        />
      </div>
    </div>
    </div>
    </div>
  );
}

const TYPE_DOTS = ["bg-primary", "bg-ok-dot", "bg-warn-dot", "bg-info-dot", "bg-ai-dot"];

/** Forecast of the whole tree (Manager) or of the team (Leader) for the period: `deal.forecast`, the server's two parts. */
function ForecastPanel({ from, to, name, periodButton }: { from: string | null; to: string | null; name: string; periodButton: React.ReactNode }) {
  const q = useQuery({ queryKey: dealCycleKeys.forecast(from ?? "", to ?? ""), enabled: !!from && !!to, queryFn: () => getForecast(from!, to!), staleTime: 30_000 });
  if (!from || !to) return null;
  const f = q.data;
  const money = (v: number) => formatValue(v, "money");
  const compactMoney = (v: number) => formatCompact(v, { money: true }); // the three cards; the table keeps the full amount
  return (
    <section aria-label="Forecast của team" className="rounded-card bg-card p-4 shadow-surface" data-testid="forecast-panel">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-[15px] font-semibold" title={name}>Forecast của team trong kỳ</h2>
        {periodButton}
      </div>
      {q.isLoading ? <Skeleton className="mt-3 h-20 w-full" /> : q.error || !f ? <p className="mt-2 text-sm text-bad">Không tải được forecast.</p> : (
        <>
          <dl className="mt-3 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-ok-bg px-4 py-3">
              <dt className="flex items-center justify-between gap-2 text-sm text-muted-foreground">Đã ký, chờ tiền về<span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-semibold">Đã ký</span></dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-ok" data-testid="forecast-signed" title={money(f.signed)}>{compactMoney(f.signed)}</dd>
              {f.overdue > 0 && f.overdue_since && <p className="mt-0.5 text-xs text-muted-foreground" data-testid="forecast-overdue" title={money(f.overdue)}>gồm {compactMoney(f.overdue)} quá hạn từ {f.overdue_since.slice(5, 7)}/{f.overdue_since.slice(0, 4)}</p>}
            </div>
            <div className="rounded-xl bg-warn-bg px-4 py-3">
              <dt className="flex items-center justify-between gap-2 text-sm text-muted-foreground">Chưa ký<span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-semibold">Pipeline</span></dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-warn" data-testid="forecast-unsigned" title={money(f.unsigned)}>{compactMoney(f.unsigned)}</dd>
            </div>
            <div className="rounded-xl bg-info-bg px-4 py-3">
              <dt className="flex items-center justify-between gap-2 text-sm text-muted-foreground">Tổng<span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-semibold">Tổng</span></dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-info" data-testid="forecast-total" title={money(f.signed + f.unsigned)}>{compactMoney(f.signed + f.unsigned)}</dd>
            </div>
          </dl>
          {f.by_type.length > 0 && (
            <div className="mt-3 overflow-x-auto rounded-xl bg-card shadow-[0_0_0_1px_var(--border-soft)]">
              <table className="w-full min-w-max border-collapse text-sm">
                <thead><tr className="bg-muted text-left text-xs text-muted-foreground"><th scope="col" className="px-3 py-2 font-medium">Loại deal</th><th scope="col" className="px-3 py-2 text-right font-medium">Đã ký</th><th scope="col" className="px-3 py-2 text-right font-medium">Chưa ký</th></tr></thead>
                <tbody>{f.by_type.map((t, i) => (
                  <tr key={t.type} className="border-t border-border-soft">
                    <th scope="row" className="px-3 py-2 text-left font-medium"><span aria-hidden className={cn("mr-2 inline-block size-2 rounded-full align-middle", TYPE_DOTS[i % TYPE_DOTS.length])} />{t.type}</th>
                    <td className="px-3 py-2 text-right tabular-nums">{money(t.signed)}</td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums">{money(t.unsigned)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** "MM/YYYY" of the first month after `month` ("YYYY-MM"): the first month that is not yet ripe. */
function nextMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return month;
  return m === 12 ? `01/${y + 1}` : `${String(m + 1).padStart(2, "0")}/${y}`;
}

function cycleNote(c: DealCycle, label: string): string {
  if (c.days === 0) return "Không chờ: tính ngay mọi tháng.";
  const base = `Tính theo ${label}: deal Won sau ${c.days} ngày kể từ cuối tháng nhận`;
  const src = c.defaulted ? `(mặc định, vì dưới 10 deal Won trong 12 tháng; hiện có ${c.won_count})` : `(${c.won_count} deal Won trong 12 tháng)`;
  const tail = c.mature_month ? `Từ tháng ${nextMonth(c.mature_month)} còn nhiều deal đang xử lý, Win rate đang tạm tính.` : "Chưa có tháng nào đủ số liệu; Win rate đang tạm tính.";
  return `${base} ${src}. ${tail}`;
}
