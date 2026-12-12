import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Inbox, Plus, Route, Users } from "lucide-react";
import { useState } from "react";
import { Button, buttonClass, PageTitle, Select, Table } from "@/components/ui/form";
import { FilterCard, FilterDivider, FilterSearch } from "@/components/ui/filter-bar";
import { Avatar } from "@/components/ui/person";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState, FilteredEmptyState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { Tip } from "@/components/ui/tooltip";
import { RowMenu, SectionTitle, StatStrip, StatusDot, type Tone } from "@/components/ui/v2";
import { api, ApiError } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { disambiguate } from "@/lib/people";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import { AssignDialog } from "./assign";
import { PLAN_STATUS, useOnbAccess } from "./common";
import { ProgressBar } from "./parts";
import { PlanView } from "./plan-view";

interface Row {
  plan_id: string; plan_name: string; status: string; staff_id: string; staff_name: string; leader_id: string | null; leader_name: string | null; start_date: string; current_week: number; total_weeks: number;
  progress_pct: number; items_done: number; items_total: number; overdue: number; final_result: string | null;
  mentor_id?: string | null; mentor_name?: string | null; last_mentor_nudge_at?: string | null;
}
const FILTERS = { q: "", status: "active", team: "", plan: "", view: "all" };
const STATUS_TONE: Record<string, Tone> = { active: "primary", completed: "ok", stopped: "muted" };
const fmtFull = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const DAY = 24 * 3600 * 1000;

export function FollowPage() {
  return <OverviewBody />;
}

/** The button of a late row: tells the person's direct Leader (the Manager when there is none) which tasks are late. The server allows one reminder per person per 24 hours. */
function NudgeButton({ r }: { r: Row }) {
  const qc = useQueryClient();
  const [now] = useState(() => Date.now());
  const recent = r.last_mentor_nudge_at && now - new Date(r.last_mentor_nudge_at).getTime() < DAY ? r.last_mentor_nudge_at : null;
  const m = useMutation({
    mutationFn: () => api<{ mentor_name: string | null; late_total: number; sent: number }>("POST", `/onboarding/plans/${r.plan_id}/nudge-mentor`, {}),
    onSuccess: (d) => { notify.ok(d.sent > 0 ? `Đã nhắc ${d.mentor_name ?? "Leader"}` : `${d.mentor_name ?? "Leader"} đã tắt loại thông báo này`); void qc.invalidateQueries({ queryKey: ["onb", "overview"] }); },
    onError: (e) => {
      if (e instanceof ApiError && e.code === "rate_limited") { notify.info("Đã nhắc trong 24 giờ qua. Thử lại sau."); void qc.invalidateQueries({ queryKey: ["onb", "overview"] }); }
      else notify.error(e instanceof Error ? e.message : "Chưa nhắc được.");
    },
  });
  const who = r.mentor_name ?? "Leader";
  const btn = <Button variant="secondary" loading={m.isPending} disabled={!!recent || !r.mentor_id} onClick={(e) => { e.stopPropagation(); m.mutate(); }} data-testid="onb-nudge">Nhắc Leader</Button>;
  return <Tip label={recent ? `Đã nhắc ${who} ${formatWhen(recent)}` : r.mentor_id ? `Gửi thông báo cho ${who} kèm các việc đang trễ` : "Chưa có Leader hay Manager để nhắc"}><span className="inline-flex">{btn}</span></Tip>;
}

/** Overview of the people being onboarded (for Leader, Manager, followers): four figures, one filter bar, a table of people and, on the right, the plans in use. */
export function OverviewBody() {
  const [f, setF] = useUrlState(FILTERS);
  const [assign, setAssign] = useState(false);
  const nav = useNavigate();
  const a = useOnbAccess();
  const res = useQuery({ queryKey: ["onb", "overview", "all", f.q], queryFn: () => api<Row[]>("GET", `/onboarding/overview?status=all${f.q ? `&q=${encodeURIComponent(f.q)}` : ""}`) });
  const everyone = res.data ?? [];
  const active = everyone.filter((r) => r.status === "active");
  const completed = everyone.filter((r) => r.status === "completed").length;
  const all = f.status === "all" ? everyone : everyone.filter((r) => r.status === f.status);
  const leaders = [...new Map(all.filter((r) => r.leader_id).map((r) => [r.leader_id!, r.leader_name ?? ""])).entries()];
  const plans = [...new Set(all.map((r) => r.plan_name))];
  const staffNames = disambiguate(all.map((r) => ({ id: r.staff_id, full_name: r.staff_name })));
  const scoped = all.filter((r) => (!f.team || r.leader_id === f.team) && (!f.plan || r.plan_name === f.plan) && (f.view !== "following" || a.followingIds.has(r.plan_id)));
  const rows = f.view === "late" ? scoped.filter((r) => r.overdue > 0) : scoped;
  const lateCount = scoped.filter((r) => r.overdue > 0).length;
  const lateActive = active.filter((r) => r.overdue > 0).length;
  const filtered = !!(f.q || f.team || f.plan || f.status !== "active" || f.view !== "all");
  const open = (r: Row) => void nav({ to: "/onboarding/nhan-su/$planId", params: { planId: r.plan_id } });
  const inUse = [...active.reduce((m, r) => m.set(r.plan_name, (m.get(r.plan_name) ?? 0) + 1), new Map<string, number>()).entries()].sort((x, y) => y[1] - x[1]);
  return (
    <div className="flex flex-col gap-5">
      <PageTitle actions={a.manage ? (
        <>
          <Button variant="secondary" onClick={() => void nav({ to: "/onboarding/lo-trinh" })} data-testid="onb-open-plans"><Route size={14} aria-hidden />Lộ trình</Button>
          <Button onClick={() => setAssign(true)} data-testid="onb-assign"><Plus size={14} aria-hidden />Gắn lộ trình</Button>
        </>
      ) : undefined}>Tổng quan</PageTitle>
      <StatStrip testid="onb-stats" label="Số liệu onboarding" items={[
        { label: "Đang onboarding", value: active.length, sub: "người", onClick: () => setF({ status: "active", view: "all" }), testid: "onb-stat-active" },
        { label: "Đúng tiến độ", value: active.length - lateActive, sub: `trên ${active.length} người`, onClick: () => setF({ status: "active", view: "all" }), testid: "onb-stat-ontrack" },
        { label: "Trễ hạn", value: lateActive, sub: lateActive === 0 ? "không có cảnh báo" : "cần nhắc Leader", onClick: () => setF({ status: "active", view: "late" }), testid: "onb-stat-late" },
        { label: "Đã hoàn thành", value: completed, sub: "người", onClick: () => setF({ status: "completed", view: "all" }), testid: "onb-stat-soon" },
      ]} />
      <FilterCard testid="onb-toolbar">
        <Segmented label="Lọc danh sách" value={f.view} onChange={(v) => setF({ view: v })} items={[{ value: "all", label: "Tất cả" }, ...(a.followingIds.size > 0 ? [{ value: "following", label: "Tôi theo dõi" }] : []), { value: "late", label: "Trễ", count: lateCount }]} />
        <FilterDivider />
        <FilterSearch value={f.q} onChange={(v) => setF({ q: v })} label="Tìm" placeholder="Tìm tên hoặc lộ trình..." testid="onb-q" />
        <div className="grid w-full min-w-0 grid-cols-1 gap-3 sm:grid-cols-3 lg:flex lg:flex-1 lg:items-center">
          <div className="min-w-0 lg:w-40"><Select className="sm:min-h-[38px]" leading={<Users size={15} />} aria-label="Team" value={f.team} onChange={(e) => setF({ team: e.target.value })}><option value="">Mọi team</option>{leaders.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select></div>
          <div className="min-w-0 lg:w-48"><Select className="sm:min-h-[38px]" leading={<Route size={15} />} aria-label="Lộ trình" value={f.plan} onChange={(e) => setF({ plan: e.target.value })}><option value="">Mọi lộ trình</option>{plans.map((n) => <option key={n} value={n}>{n}</option>)}</Select></div>
          <div className="min-w-0 lg:w-48"><Select className="sm:min-h-[38px]" aria-label="Trạng thái" value={f.status} onChange={(e) => setF({ status: e.target.value })}><option value="active">Đang chạy</option><option value="completed">Đã hoàn thành{completed > 0 ? ` (${completed})` : ""}</option><option value="stopped">Đã dừng</option><option value="all">Tất cả trạng thái</option></Select></div>
        </div>
      </FilterCard>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_280px]">
        <div className="min-w-0">
          {res.error ? <ErrorState error={res.error} onRetry={() => void res.refetch()} />
            : res.isLoading ? <div className="flex flex-col gap-2" aria-busy="true"><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /><p className="sr-only">Đang tải...</p></div>
            : rows.length === 0 ? (filtered ? <FilteredEmptyState onClear={() => setF({ q: "", team: "", plan: "", status: "active", view: "all" })} /> : (
              <div className="flex flex-col items-center rounded-card border border-border bg-card px-6 py-14 text-center shadow-card" data-testid="onb-empty">
                <Inbox size={22} aria-hidden className="mb-3 text-faint" />
                <h3 className="text-base font-semibold text-foreground">Chưa có nhân sự nào đang onboard</h3>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  {a.manage && <Button onClick={() => setAssign(true)}>Gắn lộ trình</Button>}
                  {a.manage && <Button variant="secondary" onClick={() => void nav({ to: "/onboarding/lo-trinh" })}>Mở Lộ trình</Button>}
                  {completed > 0 && <Button variant="ghost" onClick={() => setF({ status: "completed" })}>Xem nhân sự đã hoàn thành ({completed})</Button>}
                </div>
              </div>
            ))
            : (
              <section aria-label={`Danh sách nhân sự Onboarding (${rows.length})`} data-testid="onb-follow-list">
                <Table>
                  <thead><tr><th>Người mới</th><th>Tuần</th><th className="min-w-44">Tiến độ</th><th>Trạng thái</th><th>Leader</th><th aria-label="Thao tác" /></tr></thead>
                  <tbody>
                    {rows.map((r) => {
                      const done = r.status === "completed";
                      const late = r.status === "active" && r.overdue > 0;
                      return (
                        <tr key={r.plan_id} data-testid="onb-row" className="cursor-pointer" tabIndex={0} onClick={() => open(r)} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) open(r); }}>
                          <td>
                            <div className="flex items-center gap-2.5">
                              <Avatar name={r.staff_name} size="md" className="shrink-0" />
                              <div className="min-w-0">
                                <div className="truncate text-[13px] font-medium text-foreground">{staffNames.get(r.staff_id) ?? r.staff_name}</div>
                                <div className="truncate text-xs text-muted-foreground">{r.plan_name} · Bắt đầu <span className="num">{fmtFull(r.start_date)}</span></div>
                              </div>
                            </div>
                          </td>
                          <td className="num whitespace-nowrap text-muted-foreground">{r.current_week}/{r.total_weeks}</td>
                          <td data-testid="onb-miniroad">
                            <div className="flex items-center gap-2.5">
                              <ProgressBar ratio={r.progress_pct / 100} tone={done ? "ok" : late ? "warn" : "primary"} className="!h-1.5 w-28" />
                              <span className={cn("num text-xs font-medium", done ? "text-ok" : "text-foreground")} data-testid="onb-row-progress" title={`${r.items_done}/${r.items_total} việc`}>{r.progress_pct}% ({r.items_done}/{r.items_total})</span>
                            </div>
                          </td>
                          <td>
                            {late ? <StatusDot tone="bad"><span className="num">Trễ {r.overdue} việc</span></StatusDot> : <StatusDot tone={STATUS_TONE[r.status] ?? "muted"}>{r.status === "active" ? "Đúng tiến độ" : PLAN_STATUS[r.status] ?? r.status}</StatusDot>}
                          </td>
                          <td className="whitespace-nowrap text-[13px] text-muted-foreground">{r.leader_name ?? "-"}</td>
                          <td onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-end gap-1.5">
                              {late && <NudgeButton r={r} />}
                              <Button variant="secondary" onClick={() => open(r)} data-testid="onb-view">Xem</Button>
                              <RowMenu items={[
                                { key: "plan", label: "Mở lộ trình", onClick: () => void nav({ to: "/onboarding/lo-trinh/$planId", params: { planId: r.plan_id } }) },
                              ]} />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
              </section>
            )}
        </div>
        {inUse.length > 0 && (
          <aside className="flex flex-col gap-2 rounded-card border border-border bg-card p-4 shadow-card" data-testid="onb-plans-in-use">
            <SectionTitle count={inUse.length}>Lộ trình đang dùng</SectionTitle>
            <ul className="flex flex-col">
              {inUse.map(([name, n]) => (
                <li key={name}>
                  <button type="button" onClick={() => setF({ plan: f.plan === name ? "" : name })} aria-pressed={f.plan === name} className={cn("flex min-h-10 w-full items-center justify-between gap-2 rounded-lg px-2 text-left text-[13px] hover:bg-muted", f.plan === name && "bg-primary-soft text-primary")}>
                    <span className="truncate">{name}</span><span className="num shrink-0 text-xs text-muted-foreground">{n} người</span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>
      {assign && <AssignDialog onClose={() => setAssign(false)} />}
    </div>
  );
}

/** The page of one person for a Leader or Manager: the same as the person sees, plus confirm, week break, stop and the final result. */
export function StaffPage() {
  const { planId } = useParams({ strict: false }) as { planId: string };
  return (
    <div>
      <PageTitle actions={<Link to="/onboarding/theo-doi" className={buttonClass({ variant: "secondary" })}>Về Tổng quan</Link>}>Nhân sự onboarding</PageTitle>
      <PlanView planId={planId} manage />
    </div>
  );
}
