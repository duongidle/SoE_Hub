import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { CheckCircle2, ChevronRight, Clock, FileText, Inbox, Plus, Route, Search, Users } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button, buttonClass, Input, PageTitle, Select } from "@/components/ui/form";
import { Avatar } from "@/components/ui/person";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState, FilteredEmptyState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { disambiguate } from "@/lib/people";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import { AssignDialog } from "./assign";
import { PLAN_STATUS, Pill, useOnbAccess, type Tone } from "./common";
import { ProgressBar } from "./parts";
import { PlanView } from "./plan-view";

interface Row {
  plan_id: string; plan_name: string; status: string; staff_id: string; staff_name: string; leader_id: string | null; leader_name: string | null; start_date: string; current_week: number; total_weeks: number;
  progress_pct: number; items_done: number; items_total: number; overdue: number; final_result: string | null;
}
const FILTERS = { q: "", status: "active", team: "", plan: "", view: "all" };
const STATUS_TONE: Record<string, Tone> = { active: "info", completed: "ok", stopped: "neutral" };
const STATUS_DOT: Record<string, string> = { active: "bg-ok-dot", completed: "bg-primary", stopped: "bg-faint" };
const fmtFull = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** One of the three number cards: a dot and label, a big number with its note, an icon tile. Clicking it sets a filter. */
function StatCard({ label, value, note, dot, tile, icon, onClick, testid }: { label: ReactNode; value: number; note: ReactNode; dot: string; tile: string; icon: ReactNode; onClick: () => void; testid: string }) {
  return (
    <button type="button" onClick={onClick} className="flex items-center justify-between gap-3 rounded-card border border-border bg-card px-5 py-4 text-left shadow-card transition-colors hover:border-primary-border focus-visible:outline-2 focus-visible:outline-primary" data-testid={testid}>
      <div className="min-w-0">
        <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><span className={cn("size-2 rounded-full", dot)} aria-hidden />{label}</div>
        <div className="mt-1.5 flex items-baseline gap-2.5"><span className="num text-[26px] font-bold leading-none text-foreground">{value}</span><span className="text-xs text-muted-foreground">{note}</span></div>
      </div>
      <span className={cn("flex size-11 shrink-0 items-center justify-center rounded-xl", tile)} aria-hidden>{icon}</span>
    </button>
  );
}

export function FollowPage() {
  return <OverviewBody />;
}

/** Overview of the people being onboarded (for Leader, Manager, followers): three numbers, one filter bar, one row per person. */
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
  return (
    <div className="flex flex-col gap-5">
      <PageTitle actions={a.manage ? (
        <>
          <Button variant="secondary" onClick={() => void nav({ to: "/onboarding/lo-trinh" })} data-testid="onb-open-plans"><FileText size={14} aria-hidden />Lộ trình & mẫu</Button>
          <Button onClick={() => setAssign(true)} data-testid="onb-assign"><Plus size={14} aria-hidden />Gắn lộ trình</Button>
        </>
      ) : undefined}>Tổng quan</PageTitle>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-3" data-testid="onb-stats">
        <StatCard label="Đang onboard" value={active.length} note="nhân sự đang chạy" dot="bg-primary" tile="bg-primary-soft text-primary" icon={<Users size={20} />} onClick={() => setF({ status: "active", view: "all" })} testid="onb-stat-active" />
        <StatCard label="Có việc trễ" value={lateActive} note={lateActive === 0 ? <span className="font-medium text-ok">Không có cảnh báo</span> : "nhân sự trễ hạn"} dot="bg-warn-dot" tile="bg-warn-bg text-warn" icon={<Clock size={20} />} onClick={() => setF({ status: "active", view: "late" })} testid="onb-stat-late" />
        <StatCard label="Sắp xong trong 2 tuần" value={active.filter((r) => r.total_weeks - r.current_week <= 2).length} note={<span className="num">· {completed} đã hoàn thành</span>} dot="bg-ok-dot" tile="bg-ok-bg text-ok" icon={<CheckCircle2 size={20} />} onClick={() => setF({ status: "completed", view: "all" })} testid="onb-stat-soon" />
      </div>
      <section className="flex flex-col gap-3 rounded-card border border-border bg-card px-4 py-3 shadow-card lg:flex-row lg:items-center" data-testid="onb-toolbar">
        <Segmented label="Lọc danh sách" value={f.view} onChange={(v) => setF({ view: v })} items={[{ value: "all", label: "Tất cả" }, ...(a.followingIds.size > 0 ? [{ value: "following", label: "Tôi theo dõi" }] : []), { value: "late", label: "Trễ", count: lateCount }]} />
        <span className="hidden h-6 w-px shrink-0 bg-border lg:block" aria-hidden />
        <div className="relative w-full lg:w-72 lg:shrink-0">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden />
          <Input className="border-transparent bg-muted pl-9 sm:min-h-[38px]" aria-label="Tìm" placeholder="Tìm tên hoặc lộ trình..." value={f.q} onChange={(e) => setF({ q: e.target.value })} data-testid="onb-q" />
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3 lg:flex lg:flex-1 lg:items-center">
          <div className="min-w-0 lg:w-40"><Select className="sm:min-h-[38px]" leading={<Users size={15} />} aria-label="Team" value={f.team} onChange={(e) => setF({ team: e.target.value })}><option value="">Mọi team</option>{leaders.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select></div>
          <div className="min-w-0 lg:w-48"><Select className="sm:min-h-[38px]" leading={<Route size={15} />} aria-label="Lộ trình" value={f.plan} onChange={(e) => setF({ plan: e.target.value })}><option value="">Mọi lộ trình</option>{plans.map((n) => <option key={n} value={n}>{n}</option>)}</Select></div>
          <div className="min-w-0 lg:w-48"><Select className="sm:min-h-[38px]" leading={STATUS_DOT[f.status] ? <span className={cn("size-2 rounded-full", STATUS_DOT[f.status])} /> : undefined} aria-label="Trạng thái" value={f.status} onChange={(e) => setF({ status: e.target.value })}><option value="active">Đang chạy</option><option value="completed">Đã hoàn thành{completed > 0 ? ` (${completed})` : ""}</option><option value="stopped">Đã dừng</option><option value="all">Tất cả trạng thái</option></Select></div>
        </div>
      </section>
      {res.error ? <ErrorState error={res.error} onRetry={() => void res.refetch()} />
        : res.isLoading ? <div className="flex flex-col gap-2" aria-busy="true"><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" /><p className="sr-only">Đang tải...</p></div>
        : rows.length === 0 ? (filtered ? <FilteredEmptyState onClear={() => setF({ q: "", team: "", plan: "", status: "active", view: "all" })} /> : (
          <div className="flex flex-col items-center rounded-card border border-border bg-card px-6 py-14 text-center shadow-card" data-testid="onb-empty">
            <span className="mb-3.5 flex size-12 items-center justify-center rounded-2xl border border-primary-border bg-primary-soft text-primary" aria-hidden><Inbox size={22} /></span>
            <h3 className="text-base font-bold text-foreground">Chưa có nhân sự nào đang onboard</h3>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {a.manage && <Button variant="secondary" onClick={() => void nav({ to: "/onboarding/lo-trinh" })}>Mở Lộ trình & mẫu</Button>}
              {completed > 0 && <Button variant="ghost" onClick={() => setF({ status: "completed" })}>Xem nhân sự đã hoàn thành ({completed})</Button>}
            </div>
          </div>
        ))
        : (
          <section className="overflow-hidden rounded-card border border-border bg-card shadow-card">
            <h2 className="border-b border-border-soft px-5 py-3.5 text-[13px] font-bold text-foreground">Danh sách nhân sự Onboarding (<span className="num">{rows.length}</span>)</h2>
            <ul className="divide-y divide-border-soft" data-testid="onb-follow-list">
              {rows.map((r) => {
                const done = r.status === "completed";
                return (
                  <li key={r.plan_id} role="button" className="flex cursor-pointer flex-col justify-between gap-4 px-5 py-4 transition-colors hover:bg-primary-soft/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary lg:flex-row lg:items-center" data-testid="onb-row" tabIndex={0} onClick={() => open(r)} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) open(r); }}>
                    <div className="flex min-w-0 items-center gap-3.5">
                      <Avatar name={r.staff_name} size="md" className="shrink-0" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-foreground">{staffNames.get(r.staff_id) ?? r.staff_name}</span>
                          {r.leader_name && <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">Team {r.leader_name}</span>}
                          <Pill tone={STATUS_TONE[r.status] ?? "neutral"}>{PLAN_STATUS[r.status] ?? r.status}</Pill>
                          {r.overdue > 0 && <Pill tone="bad" className="num">{r.overdue} việc trễ</Pill>}
                        </div>
                        <div className="mt-0.5 truncate text-xs text-muted-foreground">{r.plan_name} · Bắt đầu <span className="num">{fmtFull(r.start_date)}</span></div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-5">
                      <div className="w-full space-y-1 lg:w-[180px]" data-testid="onb-miniroad">
                        <div className="flex items-center justify-between text-[11.5px]">
                          <span className="num font-semibold text-foreground">Tuần {r.current_week}/{r.total_weeks}</span>
                          <span className={cn("num font-bold", done ? "text-ok" : "text-primary")} data-testid="onb-row-progress">{r.progress_pct}% ({r.items_done}/{r.items_total})</span>
                        </div>
                        <ProgressBar ratio={r.progress_pct / 100} tone={done ? "ok" : r.overdue > 0 ? "warn" : "primary"} className="!h-1.5" />
                      </div>
                      <ChevronRight size={16} className="hidden shrink-0 text-faint lg:block" aria-hidden />
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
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
