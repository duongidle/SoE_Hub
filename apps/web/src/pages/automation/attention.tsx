import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CircleAlert, PauseCircle } from "lucide-react";
import { useState } from "react";
import { Button, ConfirmDialog, errorMessage } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { formatClock } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { AU, auKeys, setStatus, type AttentionGroup, type PausedBrief } from "./api";

/** The look of a card of "Cần bạn xử lý": a tile, the automation's name with the time on the right, one sentence, two buttons. */
function AttentionCard({ tone, icon, name, when, children, actions, testid, count }: { tone: "bad" | "warn"; icon: React.ReactNode; name: string; when: string; children: React.ReactNode; actions: React.ReactNode; testid: string; count?: number }) {
  return (
    <li className={cn("flex gap-3 rounded-card bg-card p-4", tone === "bad" ? "shadow-[0_0_0_1px_var(--bad-border),0_1px_2px_rgba(30,27,58,0.04)]" : "shadow-[0_0_0_1px_var(--warn-border),0_1px_2px_rgba(30,27,58,0.04)]")} data-testid={testid} data-count={count}>
      <span aria-hidden className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-[10px]", tone === "bad" ? "bg-bad-bg text-bad" : "bg-warn-bg text-warn")}>{icon}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
          <span className="truncate text-[13px] font-semibold">{name}</span>
          <span className={cn("text-xs font-medium sm:shrink-0", tone === "bad" ? "text-bad" : "text-warn")}>{when}</span>
        </div>
        {children}
        <div className="mt-1.5 flex flex-wrap items-center gap-2">{actions}</div>
      </div>
    </li>
  );
}
const BTN = "whitespace-nowrap !px-2.5 text-xs sm:!min-h-7";

/** A group of failed runs nobody dismissed (same automation, step and error): why, which automation, when, and what to do with all of them. */
export function FailedCard({ group }: { group: AttentionGroup }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [asking, setAsking] = useState(false);
  const run = group.latest;
  const many = group.count > 1;
  const after = () => { void qc.invalidateQueries({ queryKey: auKeys.attention }); void qc.invalidateQueries({ queryKey: auKeys.runs }); void qc.invalidateQueries({ queryKey: [AU, "list"] }); void qc.invalidateQueries({ queryKey: auKeys.health }); };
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
  const open = () => void (many ? nav({ to: "/automation/luot-chay", search: { auto: run.automation_id, status: "failed" } }) : nav({ to: "/automation/luot-chay/$runId", params: { runId: run.id } }));
  return (
    <AttentionCard tone="bad" icon={<CircleAlert size={18} />} name={run.automation_name} when={many ? `Lỗi ${group.count} lần, lần đầu lúc ${formatClock(group.first_at)}` : `Lỗi lúc ${formatClock(run.created_at)}`} testid="attention-run" count={group.count}
      actions={(
        <>
          <Button variant="secondary" className={BTN} onClick={open} data-testid="attention-open">{many ? `Xem ${group.count} lượt lỗi` : "Xem lượt lỗi"}</Button>
          <Button variant="ghost" className={BTN} onClick={() => (many ? setAsking(true) : retry.mutate())} loading={retry.isPending} data-testid="attention-retry">{many ? `Chạy lại cả ${group.count}` : "Chạy lại"}</Button>
          <Button variant="ghost" className={BTN} onClick={() => dismiss.mutate()} loading={dismiss.isPending} data-testid="attention-dismiss">{many ? "Đã xử lý cả nhóm" : "Đã xử lý"}</Button>
        </>
      )}>
      <p className="text-[13px] leading-5 text-muted-foreground [overflow-wrap:anywhere]">{run.reason ?? "Lượt chạy bị lỗi."}</p>
      {group.hint && <p className="text-xs leading-[18px] text-muted-foreground" data-testid="attention-hint"><span className="font-medium text-foreground">Cách sửa:</span> {group.hint.text}</p>}
      {asking && <ConfirmDialog title="Chạy lại cả nhóm" message={<>Chạy lại <b>{group.count} lượt</b> lỗi của <b>{run.automation_name}</b>? Mỗi lượt tạo một lượt chạy mới.</>} confirmLabel={`Chạy lại ${group.count} lượt`} busy={retry.isPending} onConfirm={() => retry.mutate()} onClose={() => setAsking(false)} />}
    </AttentionCard>
  );
}

/** An automation that stopped by itself, with the reason. */
export function PausedCard({ a }: { a: PausedBrief }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const resume = useMutation({
    mutationFn: () => setStatus(a.id, "active"),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: [AU, "list"] }); void qc.invalidateQueries({ queryKey: auKeys.attention }); notify.ok("Đã bật lại"); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  return (
    <AttentionCard tone="warn" icon={<PauseCircle size={18} />} name={a.name} when={`Tự tạm dừng lúc ${formatClock(a.updated_at)}`} testid="attention-paused-item"
      actions={(
        <>
          <Button variant="secondary" className={BTN} onClick={() => void nav({ to: "/automation/luot-chay", search: { auto: a.id } })}>Xem lượt chạy</Button>
          <Button variant="ghost" className={BTN} onClick={() => resume.mutate()} loading={resume.isPending} data-testid="attention-resume">Bật lại</Button>
        </>
      )}>
      <p className="text-[13px] leading-5 text-muted-foreground [overflow-wrap:anywhere]">{a.paused_reason ?? "Automation này bị tạm dừng."}</p>
    </AttentionCard>
  );
}
