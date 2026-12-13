import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { FilePlus2, Workflow } from "lucide-react";
import { useState } from "react";
import { Button, PageTitle } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { SectionTitle, StatStrip } from "@/components/ui/v2";
import { apiList } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { attentionCount, auKeys, listAutomations, useAttention, useTemplateList, type RunOut } from "./api";
import { FailedCard, PausedCard } from "./attention";
import { CreateDialog } from "./create-dialog";
import { AutomationNav } from "./nav";
import { RUN_LABEL } from "./status";
import { durationText, RunStatusIcon, useEventText } from "./run-text";
import { TemplateCard } from "./templates";

function RecentRuns({ runs }: { runs: RunOut[] }) {
  const eventText = useEventText();
  return (
    <ul className="overflow-hidden rounded-card bg-card shadow-surface" data-testid="overview-runs">
      {runs.map((r) => (
        <li key={r.id} className="border-b border-border-soft last:border-b-0">
          <Link to="/automation/luot-chay/$runId" params={{ runId: r.id }} className="flex items-center gap-3 px-4 py-2.5 hover:bg-primary-soft/40">
            <RunStatusIcon status={r.status} label={RUN_LABEL[r.status] ?? r.status} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-semibold">{r.automation_name}</span>
              <span className="block truncate text-xs text-muted-foreground">{eventText(r.trigger)}</span>
            </span>
            <span className="shrink-0 text-right text-xs text-muted-foreground">{formatWhen(r.started_at ?? r.created_at)}<span className="block">{durationText(r.started_at, r.finished_at)}</span></span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** "Tổng quan": four numbers that open the matching list, then what needs a person and the latest runs; a person with nothing yet sees the templates. */
export function OverviewPage() {
  const nav = useNavigate();
  const [creating, setCreating] = useState(false);
  const list = useQuery({ queryKey: auKeys.list("all"), queryFn: () => listAutomations("all") });
  const att = useAttention();
  const recent = useQuery({ queryKey: [...auKeys.runs, "overview"], queryFn: () => apiList<RunOut>("/automation-runs?limit=10"), refetchInterval: 30_000 });
  const tpl = useTemplateList();
  const err = list.error ?? att.error ?? recent.error;
  const failed24 = list.data ? list.data.reduce((n, a) => n + a.failed_24h, 0) : null;
  const runs24 = list.data ? list.data.reduce((n, a) => n + a.runs_24h, 0) : null;
  const active = list.data ? list.data.filter((a) => a.status === "active").length : null;
  const need = att.data ? attentionCount(att.data) : null;
  const items = att.data ? [...att.data.paused.map((a) => ({ key: a.id, node: <PausedCard a={a} /> })), ...att.data.runs.map((r) => ({ key: r.id, node: <FailedCard run={r} compact /> }))] : [];
  const empty = !!list.data && list.data.length === 0;
  const create = <Button onClick={() => setCreating(true)} data-testid="auto-create"><FilePlus2 size={14} aria-hidden /> Tạo automation</Button>;
  return (
    <div className="flex flex-col gap-4">
      <PageTitle actions={create}>Tổng quan</PageTitle>
      <AutomationNav />
      {err ? (
        <ErrorState error={err} onRetry={() => { void list.refetch(); void att.refetch(); void recent.refetch(); }} />
      ) : list.isLoading ? (
        <div className="flex flex-col gap-4" aria-busy="true" aria-label="Đang tải"><Skeleton className="h-[84px]" /><div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-64" /><Skeleton className="h-64" /></div></div>
      ) : (
        <>
          <StatStrip label="Số liệu automation" testid="overview-stats" items={[
            { label: "Automation đang chạy", value: active ?? "…", onClick: () => void nav({ to: "/automation", search: { status: "active" } } as never), testid: "stat-active" },
            { label: "Lượt chạy 24 giờ", value: runs24 ?? "…", onClick: () => void nav({ to: "/automation/luot-chay", search: { range: "1d" } } as never), testid: "stat-runs" },
            { label: "Lỗi 24 giờ", value: failed24 ?? "…", onClick: () => void nav({ to: "/automation/luot-chay", search: { range: "1d", status: "failed" } } as never), testid: "stat-failed" },
            { label: "Cần xử lý", value: need ?? "…", onClick: () => void nav({ to: "/automation/can-xu-ly" }), testid: "stat-attention" },
          ]} />
          {empty ? (
            <div className="flex flex-col gap-4">
              <EmptyState icon={Workflow} title="Chưa có automation nào" cta={{ label: "Tạo automation", onClick: () => setCreating(true), icon: <FilePlus2 size={16} aria-hidden /> }} />
              {(tpl.data ?? []).length > 0 && <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="overview-templates">{(tpl.data ?? []).slice(0, 4).map((t) => <TemplateCard key={t.key} t={t} />)}</ul>}
            </div>
          ) : (
            <div className="grid gap-5 lg:grid-cols-2">
              <section className="flex flex-col gap-2" aria-label="Cần xử lý" data-testid="overview-attention">
                <SectionTitle count={need ?? undefined} right={need ? <Link to="/automation/can-xu-ly" className="text-xs font-medium text-primary hover:underline">Xem tất cả</Link> : undefined}>Cần xử lý</SectionTitle>
                {items.length === 0 ? <p className="rounded-card bg-card px-4 py-6 text-sm text-muted-foreground shadow-surface">Không có gì cần xử lý.</p> : <ul className="flex flex-col gap-2">{items.slice(0, 5).map((i) => <span key={i.key} className="contents">{i.node}</span>)}</ul>}
              </section>
              <section className="flex flex-col gap-2" aria-label="Lượt chạy gần đây">
                <SectionTitle right={<Link to="/automation/luot-chay" className="text-xs font-medium text-primary hover:underline">Xem tất cả</Link>}>Lượt chạy gần đây</SectionTitle>
                {recent.isLoading ? <Skeleton className="h-64" /> : (recent.data?.data ?? []).length === 0 ? <p className="rounded-card bg-card px-4 py-6 text-sm text-muted-foreground shadow-surface">Chưa có lượt chạy.</p> : <RecentRuns runs={recent.data!.data} />}
              </section>
            </div>
          )}
        </>
      )}
      {creating && <CreateDialog initialKind="personal" onClose={() => setCreating(false)} />}
    </div>
  );
}
