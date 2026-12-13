import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { CheckCheck, CircleX, PauseCircle, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Button, ConfirmDialog, errorMessage, PageTitle } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { SectionTitle } from "@/components/ui/v2";
import { api } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { auKeys, useAttention, type AttentionGroup, type PausedBrief } from "./api";
import { AutomationNav } from "./nav";
import { EventText } from "./run-text";

/** A group of failed runs nobody dismissed (same automation, step and error): why, which automation, when, and what to do with all of them. */
export function FailedCard({ group, compact }: { group: AttentionGroup; compact?: boolean }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [asking, setAsking] = useState(false);
  const run = group.latest;
  const many = group.count > 1;
  const after = () => { void qc.invalidateQueries({ queryKey: auKeys.attention }); void qc.invalidateQueries({ queryKey: auKeys.runs }); };
  const dismiss = useMutation({
    mutationFn: () => (many ? api("POST", "/automation-runs/dismiss-many", { ids: group.run_ids }) : api("POST", `/automation-runs/${run.id}/dismiss`, {})),
    onSuccess: () => { after(); notify.ok(many ? `Đã đánh dấu đã xử lý ${group.count} lượt` : "Đã đánh dấu đã xử lý"); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  const retry = useMutation({
    mutationFn: async () => (many ? { id: null, n: ((await api<{ retried: number }>("POST", "/automation-runs/retry-many", { ids: group.run_ids })).retried) } : { id: (await api<{ id: string }>("POST", `/automation-runs/${run.id}/retry`, {})).id, n: 1 }),
    onSuccess: (r) => {
      after();
      setAsking(false);
      if (r.id) { notify.ok("Đã tạo lượt chạy mới"); void nav({ to: "/automation/luot-chay/$runId", params: { runId: r.id } }); } else notify.ok(`Đã tạo ${r.n} lượt chạy mới`);
    },
    onError: (e) => { setAsking(false); notify.error(errorMessage(e)); },
  });
  return (
    <li className="relative flex flex-col gap-2 rounded-card bg-card p-4 shadow-surface transition-shadow hover:shadow-surface-hover" data-testid="attention-run" data-count={group.count}>
      <div className="flex items-start gap-3">
        <span aria-hidden className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-bad-bg text-bad"><CircleX size={17} /></span>
        <Link to="/automation/luot-chay/$runId" params={{ runId: run.id }} aria-label={`Xem lượt lỗi của ${run.automation_name}`} className="min-w-0 flex-1 after:absolute after:inset-0">
          <span className="block text-[13px] font-medium [overflow-wrap:anywhere]">{run.reason ?? "Lượt chạy bị lỗi."}</span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">{run.automation_name} · <EventText run={run} /> · {formatWhen(run.created_at)}</span>
        </Link>
        {many && <span className="relative z-10 shrink-0 rounded-full bg-bad-bg px-2 py-0.5 text-xs font-semibold tabular-nums text-bad" data-testid="attention-count">{group.count} lượt</span>}
      </div>
      <div className="relative z-10 flex flex-wrap gap-2 pl-11">
        <Button variant="secondary" onClick={() => (many ? setAsking(true) : retry.mutate())} loading={retry.isPending} data-testid="attention-retry"><RotateCcw size={14} aria-hidden /> {many ? "Chạy lại cả nhóm" : "Chạy lại"}</Button>
        <Button variant="ghost" onClick={() => void nav({ to: "/automation/luot-chay/$runId", params: { runId: run.id } })}>Mở</Button>
        {!compact && <Button variant="ghost" onClick={() => dismiss.mutate()} loading={dismiss.isPending} data-testid="attention-dismiss"><CheckCheck size={14} aria-hidden /> {many ? "Đánh dấu cả nhóm đã xử lý" : "Đánh dấu đã xử lý"}</Button>}
      </div>
      {asking && <ConfirmDialog title="Chạy lại cả nhóm" message={<>Chạy lại <b>{group.count} lượt</b> lỗi của <b>{run.automation_name}</b>? Mỗi lượt tạo một lượt chạy mới.</>} confirmLabel={`Chạy lại ${group.count} lượt`} busy={retry.isPending} onConfirm={() => retry.mutate()} onClose={() => setAsking(false)} />}
    </li>
  );
}

/** An automation that stopped by itself, with the reason. */
export function PausedCard({ a }: { a: PausedBrief }) {
  const nav = useNavigate();
  return (
    <li className="relative flex flex-col gap-2 rounded-card bg-card p-4 shadow-surface transition-shadow hover:shadow-surface-hover" data-testid="attention-paused-item">
      <div className="flex items-start gap-3">
        <span aria-hidden className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-warn-bg text-warn"><PauseCircle size={17} /></span>
        <Link to="/automation/$id" params={{ id: a.id }} aria-label={`Mở ${a.name}`} className="min-w-0 flex-1 after:absolute after:inset-0">
          <span className="block text-[13px] font-medium [overflow-wrap:anywhere]">{a.paused_reason ?? "Automation này bị tạm dừng."}</span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">{a.name} · {formatWhen(a.updated_at)}</span>
        </Link>
      </div>
      <div className="relative z-10 pl-11"><Button variant="secondary" onClick={() => void nav({ to: "/automation/$id", params: { id: a.id } })}>Mở</Button></div>
    </li>
  );
}

/** "Cần xử lý": the failed runs nobody dismissed yet, and the automations that stopped by themselves, each as a card with its reason. */
export function AttentionPage() {
  const q = useAttention();
  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Cần xử lý</PageTitle>
      <AutomationNav />
      {q.isLoading ? (
        <div className="grid gap-3 md:grid-cols-2" aria-busy="true" aria-label="Đang tải">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>
      ) : q.error || !q.data ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.groups.length === 0 && q.data.paused.length === 0 ? (
        <EmptyState icon={CheckCheck} title="Không có gì cần xử lý" />
      ) : (
        <>
          {q.data.paused.length > 0 && (
            <section className="flex flex-col gap-2" aria-label="Automation bị tạm dừng">
              <SectionTitle count={q.data.paused.length}>Automation bị tạm dừng</SectionTitle>
              <ul className="grid gap-3 md:grid-cols-2" data-testid="attention-paused">{q.data.paused.map((a) => <PausedCard key={a.id} a={a} />)}</ul>
            </section>
          )}
          {q.data.groups.length > 0 && (
            <section className="flex flex-col gap-2" aria-label="Lượt lỗi chưa xử lý">
              <SectionTitle count={q.data.groups.length}>Lượt lỗi chưa xử lý</SectionTitle>
              <ul className="grid gap-3 md:grid-cols-2" data-testid="attention-runs">{q.data.groups.map((g) => <FailedCard key={g.key} group={g} />)}</ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
