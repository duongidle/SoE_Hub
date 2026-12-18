import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TopNavLink } from "@/components/ui/top-action";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Bell, Check, ChevronDown, Inbox, ListFilter, Plus, Route } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, PageTitle } from "@/components/ui/form";
import { Menu, MenuCheckItem } from "@/components/ui/dropdown";
import { FilterSearch } from "@/components/ui/filter-bar";
import { Avatar } from "@/components/ui/person";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState, FilteredEmptyState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { Tip } from "@/components/ui/tooltip";
import { RowMenu, StatStrip, StatusDot, type Tone } from "@/components/ui/v2";
import { api, ApiError } from "@/lib/api";
import { formatClock } from "@/lib/format-date";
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
const PLAN_TONES = ["bg-primary-soft text-primary", "bg-ok-bg text-ok", "bg-warn-bg text-warn", "bg-ai-bg text-ai"];
const DAY = 24 * 3600 * 1000;

export function FollowPage() {
  return <OverviewBody />;
}

/** The button of a late row: tells the person's direct Leader (the Manager when there is none) which tasks are late. The server allows one reminder per person per 24 hours. */
function NudgeButton({ r }: { r: Row }) {
  const qc = useQueryClient();
  const [sentAt, setSentAt] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const last = [r.last_mentor_nudge_at, sentAt].filter((x): x is string => !!x).sort().at(-1) ?? null;
  const until = last ? new Date(last).getTime() + DAY : 0;
  const recent = !!last && now < until;
  // One timer to the moment the 24 hours end: the button comes back by itself, without asking the server again.
  useEffect(() => {
    if (!last) return;
    const left = until - Date.now();
    if (left <= 0) return;
    const id = setTimeout(() => setNow(Date.now()), left + 50);
    return () => clearTimeout(id);
  }, [last, until]);
  const m = useMutation({
    mutationFn: () => api<{ mentor_name: string | null; late_total: number; sent: number; last_nudge_at: string }>("POST", `/onboarding/plans/${r.plan_id}/nudge-mentor`, {}),
    onSuccess: (d) => { setSentAt(d.last_nudge_at); setNow(Date.now()); notify.ok(d.sent > 0 ? `Đã nhắc ${d.mentor_name ?? "Leader"}` : `${d.mentor_name ?? "Leader"} đã tắt loại thông báo này`); void qc.invalidateQueries({ queryKey: ["onb", "overview"] }); },
    onError: (e) => {
      if (e instanceof ApiError && e.code === "rate_limited") { notify.info("Đã nhắc trong 24 giờ qua. Thử lại sau."); void qc.invalidateQueries({ queryKey: ["onb", "overview"] }); }
      else notify.error(e instanceof Error ? e.message : "Chưa nhắc được.");
    },
  });
  const who = r.mentor_name ?? "Leader";
  const off = recent || !r.mentor_id;
  const label = recent ? `Đã nhắc ${who} lúc ${formatClock(last)}. Nhắc lại được từ ${formatClock(new Date(until))}.` : r.mentor_id ? `Gửi thông báo cho ${who} kèm các việc đang trễ` : "Chưa có Leader hay Manager để nhắc";
  const btn = (
    <Button variant="secondary" loading={m.isPending} disabled={off} tabIndex={-1} onClick={(e) => { e.stopPropagation(); m.mutate(); }} className="min-w-[9.5rem] justify-center sm:min-w-[9.5rem]" data-testid="onb-nudge" data-state={recent ? "sent" : "ready"}>
      {recent ? <><Check size={14} aria-hidden />Đã nhắc</> : <><Bell size={14} aria-hidden />Nhắc Leader</>}
    </Button>
  );
  // A disabled button takes no focus: the wrapper does, so the tooltip shows from the keyboard too.
  return <Tip label={label}><span className="inline-flex rounded-lg" tabIndex={off ? 0 : undefined} aria-label={off ? label : undefined}>{btn}</span></Tip>;
}

/** Overview of the people being onboarded (for Leader, Manager, followers): four figures, one filter bar, a table of people and, on the right, the plans in use. */
export function OverviewBody() {
  const [f, setF] = useUrlState(FILTERS, ["team"]);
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
          <TopNavLink to="/onboarding/lo-trinh" icon={Route} testid="onb-open-plans">Lộ trình</TopNavLink>
          <Button onClick={() => setAssign(true)} data-testid="onb-assign"><Plus size={14} aria-hidden />Gắn lộ trình</Button>
        </>
      ) : undefined}>Tổng quan</PageTitle>
      <StatStrip testid="onb-stats" label="Số liệu onboarding" items={[
        { label: "Đang onboarding", value: active.length, sub: "người", onClick: () => setF({ status: "active", view: "all" }), testid: "onb-stat-active" },
        { label: "Đúng tiến độ", value: <span className={active.length - lateActive > 0 ? "text-ok" : undefined}>{active.length - lateActive}</span>, sub: `trên ${active.length} người`, onClick: () => setF({ status: "active", view: "all" }), testid: "onb-stat-ontrack" },
        { label: "Trễ hạn", value: <span className={lateActive > 0 ? "text-bad" : undefined}>{lateActive}</span>, sub: lateActive === 0 ? "không có cảnh báo" : "cần nhắc Leader", onClick: () => setF({ status: "active", view: "late" }), testid: "onb-stat-late" },
        { label: "Đã hoàn thành", value: completed, sub: "người", onClick: () => setF({ status: "completed", view: "all" }), testid: "onb-stat-soon" },
      ]} />
      <div className="flex flex-wrap items-center gap-3" data-testid="onb-toolbar">
        <Segmented label="Lọc theo trạng thái" value={f.status === "completed" || f.status === "all" ? f.status : "active"} onChange={(v) => setF({ status: v })} items={[{ value: "active", label: "Đang onboarding", count: active.length }, { value: "completed", label: "Đã xong", count: completed }, { value: "all", label: "Tất cả", count: everyone.length }]} />
        <div className="min-w-0 flex-1 basis-56 lg:max-w-[240px] lg:flex-none"><FilterSearch value={f.q} onChange={(v) => setF({ q: v })} label="Tìm" placeholder="Tìm người mới" testid="onb-q" /></div>
        <div className="ml-auto flex items-center gap-1">
          <Menu trigger={<Button variant="ghost" aria-label="Bộ lọc khác" data-testid="onb-more-filters"><ListFilter size={14} aria-hidden />{filtered && (f.view !== "all" || f.team || f.status === "stopped") ? "Đang lọc" : "Lọc"}</Button>}>
            <MenuCheckItem checked={f.view === "all"} onSelect={() => setF({ view: "all" })}>Tất cả</MenuCheckItem>
            {a.followingIds.size > 0 && <MenuCheckItem checked={f.view === "following"} onSelect={() => setF({ view: "following" })}>Tôi theo dõi</MenuCheckItem>}
            <MenuCheckItem checked={f.view === "late"} onSelect={() => setF({ view: "late" })}>Trễ ({lateCount})</MenuCheckItem>
            <MenuCheckItem checked={f.status === "stopped"} onSelect={() => setF({ status: f.status === "stopped" ? "active" : "stopped" })}>Đã dừng</MenuCheckItem>
            {leaders.map(([id, name]) => <MenuCheckItem key={id} checked={f.team === id} onSelect={() => setF({ team: f.team === id ? "" : id })}>Team {name}</MenuCheckItem>)}
          </Menu>
          <Menu trigger={<Button variant="ghost" aria-label="Lộ trình">{f.plan || "Mọi lộ trình"}<ChevronDown size={14} aria-hidden /></Button>}>
            <MenuCheckItem checked={!f.plan} onSelect={() => setF({ plan: "" })}>Mọi lộ trình</MenuCheckItem>
            {plans.map((n) => <MenuCheckItem key={n} checked={f.plan === n} onSelect={() => setF({ plan: n })}>{n}</MenuCheckItem>)}
          </Menu>
        </div>
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          {res.error ? <ErrorState error={res.error} onRetry={() => void res.refetch()} />
            : res.isLoading ? <div className="flex flex-col gap-2" aria-busy="true"><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /><p className="sr-only">Đang tải...</p></div>
            : rows.length === 0 ? (filtered ? <FilteredEmptyState onClear={() => setF({ q: "", team: "", plan: "", status: "active", view: "all" })} /> : (
              <div className="flex flex-col items-center rounded-card bg-card px-6 py-14 text-center shadow-surface" data-testid="onb-empty">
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
                <div className="overflow-x-auto rounded-card bg-card shadow-surface">
                  <table className="w-full border-collapse text-left">
                    <thead><tr className="text-[13px] text-muted-foreground [&>th]:whitespace-nowrap [&>th]:px-3 [&>th]:py-3 [&>th]:font-normal"><th>Người mới</th><th>Giai đoạn</th><th>Tiến độ</th><th>Trạng thái</th><th>Leader</th><th aria-label="Thao tác" /></tr></thead>
                    <tbody className="[&>tr]:border-t [&>tr]:border-border-soft [&>tr>td]:px-3 [&>tr>td]:py-2.5 [&>tr>td:last-child]:pr-3">
                      {rows.map((r) => {
                        const done = r.status === "completed";
                        const late = r.status === "active" && r.overdue > 0;
                        return (
                          <tr key={r.plan_id} data-testid="onb-row" className="min-h-[62px] cursor-pointer hover:bg-muted/40" tabIndex={0} onClick={() => open(r)} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) open(r); }}>
                            <td>
                              <div className="flex items-center gap-3">
                                <Avatar name={r.staff_name} size="md" className="shrink-0 !size-8 !text-[11px]" />
                                <div className="min-w-0" title={`Bắt đầu ${fmtFull(r.start_date)}`}>
                                  <div className="truncate text-sm font-semibold text-foreground">{staffNames.get(r.staff_id) ?? r.staff_name}</div>
                                  <div className="max-w-44 truncate text-[13px] text-muted-foreground">{r.plan_name}</div>
                                </div>
                              </div>
                            </td>
                            <td className="num whitespace-nowrap text-sm">Tuần {r.current_week}/{r.total_weeks}</td>
                            <td data-testid="onb-miniroad">
                              <div className="flex items-center gap-2">
                                <ProgressBar ratio={r.progress_pct / 100} tone={done ? "ok" : "primary"} className="!h-1.5 w-16" />
                                <span className="num text-xs text-muted-foreground" data-testid="onb-row-progress" title={`${r.items_done}/${r.items_total} việc`}>{r.progress_pct}%</span>
                              </div>
                            </td>
                            <td className="text-[13px]">
                              {late ? <StatusDot tone="warn"><span className="num">Trễ {r.overdue} việc</span></StatusDot> : <StatusDot tone={STATUS_TONE[r.status] ?? "muted"}>{r.status === "active" ? "Đúng tiến độ" : PLAN_STATUS[r.status] ?? r.status}</StatusDot>}
                            </td>
                            <td className="whitespace-nowrap text-sm">
                              {r.leader_name ? <span className="flex items-center gap-2"><Avatar name={r.leader_name} className="!size-5 !text-[9px]" />{r.leader_name}</span> : "-"}
                            </td>
                            <td onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center justify-end gap-1 [&_button]:whitespace-nowrap">
                                {late ? <NudgeButton r={r} /> : <Button variant="ghost" onClick={() => open(r)} data-testid="onb-view">Xem</Button>}
                                <RowMenu items={[
                                  ...(late ? [{ key: "view", label: "Xem", onClick: () => open(r) }] : []),
                                  { key: "plan", label: "Mở lộ trình", onClick: () => void nav({ to: "/onboarding/lo-trinh/$planId", params: { planId: r.plan_id } }) },
                                ]} />
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
        </div>
        {inUse.length > 0 && (
          <aside className="flex min-w-0 flex-col gap-3 rounded-card bg-card p-5 shadow-surface" data-testid="onb-plans-in-use">
            <div className="flex items-baseline gap-2"><h2 className="text-[15px] font-semibold">Lộ trình đang dùng</h2><span className="text-xs text-muted-foreground">{inUse.length} lộ trình</span>{a.manage && <Link to="/onboarding/lo-trinh" className="ml-auto text-[13px] font-medium text-foreground hover:text-primary">Xem tất cả</Link>}</div>
            <ul className="flex flex-col gap-1">
              {inUse.map(([name, n], i) => {
                const sample = active.find((r) => r.plan_name === name);
                return (
                  <li key={name}>
                    <button type="button" onClick={() => setF({ plan: f.plan === name ? "" : name })} aria-pressed={f.plan === name} className={cn("flex w-full items-center gap-3 rounded-[10px] px-2 py-2.5 text-left hover:bg-muted", f.plan === name && "bg-primary-soft")}>
                      <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-[10px]", PLAN_TONES[i % PLAN_TONES.length])}><Route size={16} strokeWidth={1.8} /></span>
                      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{name}</span>{sample && <span className="text-[13px] text-muted-foreground">{sample.total_weeks} tuần, {sample.items_total} việc</span>}</span>
                      <span className="num shrink-0 text-[13px] text-muted-foreground">{n} người</span>
                    </button>
                  </li>
                );
              })}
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
      <PageTitle>Nhân sự onboarding</PageTitle>
      <PlanView planId={planId} manage />
    </div>
  );
}
