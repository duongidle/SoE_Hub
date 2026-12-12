import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CheckCheck, RotateCcw } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { Badge } from "@/components/ui/badge";
import { Button, errorMessage, PageTitle } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { auKeys, useAttention, type RunOut } from "./api";
import { AutomationNav } from "./nav";
import { triggerLabel } from "./run-list";

function FailedRow({ run }: { run: RunOut }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const after = () => { void qc.invalidateQueries({ queryKey: auKeys.attention }); void qc.invalidateQueries({ queryKey: auKeys.runs }); };
  const dismiss = useMutation({ mutationFn: () => api("POST", `/automation-runs/${run.id}/dismiss`, {}), onSuccess: () => { after(); notify.ok("Đã đánh dấu đã xử lý"); }, onError: (e) => notify.error(errorMessage(e)) });
  const retry = useMutation({
    mutationFn: () => api<{ id: string }>("POST", `/automation-runs/${run.id}/retry`, {}),
    onSuccess: (r) => { after(); notify.ok("Đã tạo lượt chạy mới"); void nav({ to: "/automation/luot-chay/$runId", params: { runId: r.id } }); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  return (
    <li className="relative flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border-soft px-4 py-3 last:border-b-0 hover:bg-primary-soft/40" data-testid="attention-run">
      <Link to="/automation/luot-chay/$runId" params={{ runId: run.id }} aria-label={`Xem lượt lỗi của ${run.automation_name}`} className="min-w-0 flex-1 basis-64 after:absolute after:inset-0">
        <span className="block truncate text-[13px] font-semibold">{run.automation_name}</span>
        <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{run.reason ?? "Lượt chạy bị lỗi."}</span>
        <span className="block text-xs text-muted-foreground">{triggerLabel(run.trigger)} · {formatWhen(run.created_at)}</span>
      </Link>
      <span className="relative z-10 flex gap-2">
        <Button variant="secondary" onClick={() => retry.mutate()} loading={retry.isPending} data-testid="attention-retry"><RotateCcw size={14} aria-hidden /> Chạy lại</Button>
        <Button variant="secondary" onClick={() => dismiss.mutate()} loading={dismiss.isPending} data-testid="attention-dismiss"><CheckCheck size={14} aria-hidden /> Đã xử lý</Button>
      </span>
    </li>
  );
}

/** "Cần xử lý" (design module13 4): the failed runs nobody dismissed yet, and the automations that stopped by themselves with the reason. */
export function AttentionPage() {
  const q = useAttention();
  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Cần xử lý</PageTitle>
      <AutomationNav />
      {q.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-14" />)}</div>
      ) : q.error || !q.data ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.runs.length === 0 && q.data.paused.length === 0 ? (
        <EmptyState icon={CheckCheck} title="Không có gì cần xử lý" hint="Lượt lỗi và automation bị tạm dừng sẽ hiện ở đây." />
      ) : (
        <>
          {q.data.paused.length > 0 && (
            <section className="flex flex-col gap-2" aria-label="Automation bị tạm dừng">
              <h2 className="text-sm font-semibold">Automation bị tạm dừng <span className="font-normal text-muted-foreground">({q.data.paused.length})</span></h2>
              <ul className="overflow-hidden rounded-card border border-border bg-card shadow-card" data-testid="attention-paused">
                {q.data.paused.map((a) => (
                  <li key={a.id} className="relative flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border-soft px-4 py-3 last:border-b-0 hover:bg-primary-soft/40">
                    <Link to="/automation/$id" params={{ id: a.id }} aria-label={`Mở ${a.name}`} className="min-w-0 flex-1 basis-64 after:absolute after:inset-0">
                      <span className="block truncate text-[13px] font-semibold">{a.name}</span>
                      <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{a.paused_reason ?? "Bị tạm dừng."}</span>
                    </Link>
                    <Badge tone="warn">Tạm dừng</Badge>
                    <span className="text-xs text-muted-foreground">{formatWhen(a.updated_at)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {q.data.runs.length > 0 && (
            <section className="flex flex-col gap-2" aria-label="Lượt lỗi chưa xử lý">
              <h2 className="text-sm font-semibold">Lượt lỗi chưa xử lý <span className="font-normal text-muted-foreground">({q.data.runs.length})</span></h2>
              <ul className="overflow-hidden rounded-card border border-border bg-card shadow-card" data-testid="attention-runs">
                {q.data.runs.map((r) => <FailedRow key={r.id} run={r} />)}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
