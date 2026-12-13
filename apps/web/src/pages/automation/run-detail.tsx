import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Ban, CheckCheck, RotateCcw, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { Flow } from "@soe/shared";
import { Button, ConfirmDialog, errorMessage, PageTitle } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { auKeys, useCatalog, type Catalog, type RunDetail, type RunStepOut } from "./api";
import { FlowCanvas, type CanvasApi, type RunMark } from "./canvas";
import { triggerOf } from "./model";
import { describeNode, useLookups } from "./describe";
import { RunBadge, triggerLabel } from "./run-list";
import { RUN_LABEL } from "./status";

const noop = () => undefined;
const pretty = (v: unknown): string => {
  try {
    return JSON.stringify(v, null, 2) ?? "";
  } catch {
    return String(v);
  }
};
const STEP_LABEL: Record<string, string> = { succeeded: "Xong", failed: "Lỗi", skipped: "Bỏ qua", running: "Đang chạy", waiting: "Đang chờ", queued: "Xếp hàng" };

/** The colour of each node of the run: a failed step beats the rest (a loop body may run many times); a node nobody ran has none. */
export function marksOfRun(steps: RunStepOut[]): Map<string, RunMark> {
  const m = new Map<string, RunMark>();
  for (const s of steps) {
    if (m.get(s.node_id) === "failed") continue;
    m.set(s.node_id, s.status);
  }
  return m;
}

/** The steps of one node: input, output, error and tries, one block per turn of a loop. */
function StepsPanel({ nodeId, title, steps, onClose }: { nodeId: string; title: string; steps: RunStepOut[]; onClose: () => void }) {
  return (
    <aside aria-label="Chi tiết bước" data-testid="step-panel" className="flex h-full w-full flex-col overflow-hidden rounded-card border border-border bg-card shadow-card lg:w-[360px] lg:shrink-0">
      <header className="flex items-start gap-2 border-b border-border-soft px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold leading-snug">{title}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Bước {nodeId}</p>
        </div>
        <Button variant="ghost" className="!px-2" aria-label="Đóng chi tiết bước" onClick={onClose}><X size={18} aria-hidden /></Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-3">
        {steps.length === 0 && <p className="text-sm text-muted-foreground">Lượt này chưa chạy tới bước này.</p>}
        {steps.map((s) => (
          <section key={s.iteration} className="flex flex-col gap-1.5" data-testid="step-block" data-status={s.status}>
            <div className="flex flex-wrap items-center gap-x-2 text-xs">
              <span className={cn("font-semibold", s.status === "succeeded" ? "text-ok" : s.status === "failed" ? "text-bad" : "text-muted-foreground")}>{STEP_LABEL[s.status] ?? s.status}</span>
              {s.iteration !== 0 && <span className="text-muted-foreground">Vòng {s.iteration}</span>}
              <span className="text-muted-foreground">{s.attempts} lần thử</span>
              {s.started_at && <span className="text-muted-foreground">{formatWhen(s.started_at)}</span>}
            </div>
            {s.error != null && <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-bad-bg p-2 text-[11px] text-bad" data-testid="step-error">{pretty(s.error)}</pre>}
            <details>
              <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Đầu vào</summary>
              <pre className="mt-1 max-h-56 overflow-auto rounded-md bg-muted p-2 text-[11px]">{pretty(s.input)}</pre>
            </details>
            <details open={s.status !== "failed"}>
              <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Đầu ra</summary>
              <pre className="mt-1 max-h-56 overflow-auto rounded-md bg-muted p-2 text-[11px]">{pretty(s.output)}</pre>
            </details>
          </section>
        ))}
      </div>
    </aside>
  );
}

/** The page of one run: what happened and the picture of the version that ran, each node coloured by its step. */
export function RunDetailPage() {
  const { runId } = useParams({ strict: false }) as { runId: string };
  const qc = useQueryClient();
  const nav = useNavigate();
  const q = useQuery({
    queryKey: auKeys.run(runId),
    queryFn: () => api<RunDetail>("GET", `/automation-runs/${runId}`),
    refetchInterval: (s) => (s.state.data && ["queued", "running", "waiting"].includes(s.state.data.status) ? 4000 : false),
  });
  const catalogQ = useCatalog();
  const [sel, setSel] = useState<string | null>(null);
  const [asking, setAsking] = useState<"cancel" | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: auKeys.runs });
  const done = () => { refresh(); void qc.invalidateQueries({ queryKey: auKeys.attention }); };
  const retry = useMutation({
    mutationFn: () => api<{ id: string }>("POST", `/automation-runs/${runId}/retry`, {}),
    onSuccess: (r) => { done(); notify.ok("Đã tạo lượt chạy mới"); void nav({ to: "/automation/luot-chay/$runId", params: { runId: r.id } }); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  const cancel = useMutation({
    mutationFn: () => api("POST", `/automation-runs/${runId}/cancel`, {}),
    onSuccess: () => { setAsking(null); done(); notify.ok("Đã huỷ lượt chạy"); },
    onError: (e) => { setAsking(null); notify.error(errorMessage(e)); },
  });
  const dismiss = useMutation({
    mutationFn: () => api("POST", `/automation-runs/${runId}/dismiss`, {}),
    onSuccess: () => { done(); notify.ok("Đã đánh dấu đã xử lý"); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  const run = q.data;
  const flow: Flow | null = run?.flow && Array.isArray((run.flow as Flow).nodes) ? run.flow : null;
  const marks = useMemo(() => marksOfRun(run?.steps ?? []), [run?.steps]);
  const lk = useLookups(flow ? [flow] : [], catalogQ.data);
  if (q.isLoading) return <div className="flex flex-col gap-3" aria-busy="true"><Skeleton className="h-10 w-80" /><Skeleton className="h-[480px]" /></div>;
  if (q.error || !run) return <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không mở được lượt chạy" />;
  const catalog: Catalog | undefined = catalogQ.data;
  const node = flow?.nodes.find((n) => n.id === sel) ?? null;
  const nodeTitle = node ? node.label || catalog?.nodes.find((n) => n.type === node.type)?.label || node.type : "";
  const canvasApi: CanvasApi | null = flow ? { catalog, flow, selected: sel, issues: [], marks, readOnly: true, canPaste: false, describe: (nid) => { const n = flow.nodes.find((x) => x.id === nid); return n ? describeNode(n, flow, lk) : []; }, onSelect: setSel, onAdd: noop, onChange: noop, onDuplicate: noop, onPaste: noop, onRemove: noop } : null;
  const live = ["queued", "running", "waiting"].includes(run.status);
  const canRetry = ["failed", "cancelled", "skipped"].includes(run.status);
  const actions = (
    <>
      {live && <Button variant="secondary" onClick={() => setAsking("cancel")} data-testid="run-cancel"><Ban size={14} aria-hidden /> Huỷ</Button>}
      {run.status === "failed" && !run.dismissed && <Button variant="secondary" onClick={() => dismiss.mutate()} loading={dismiss.isPending} data-testid="run-dismiss"><CheckCheck size={14} aria-hidden /> Đánh dấu đã xử lý</Button>}
      {canRetry && <Button onClick={() => retry.mutate()} loading={retry.isPending} data-testid="run-retry"><RotateCcw size={14} aria-hidden /> Chạy lại</Button>}
    </>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="run-detail" data-status={run.status}>
      <PageTitle actions={actions}>Chi tiết lượt chạy</PageTitle>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]">
        <Link to="/automation/$id" params={{ id: run.automation_id }} className="font-semibold text-primary hover:underline" data-testid="run-automation">{run.automation_name}</Link>
        <RunBadge run={run} />
        <span className="text-muted-foreground">{triggerLabel(run.trigger)}</span>
        {run.version && <span className="text-muted-foreground">Phiên bản {run.version}</span>}
        <span className="text-muted-foreground">Bắt đầu {formatWhen(run.started_at ?? run.created_at)}</span>
        {run.finished_at && <span className="text-muted-foreground">Xong {formatWhen(run.finished_at)}</span>}
      </div>
      {run.reason && (
        <p role="note" className={cn("rounded-[10px] border px-3 py-2 text-sm [overflow-wrap:anywhere]", run.status === "failed" ? "border-bad-border bg-bad-bg text-bad" : "border-border-soft bg-muted text-muted-foreground")} data-testid="run-reason">{run.reason}</p>
      )}
      {canvasApi && flow && triggerOf(flow) ? (
        <div className="flex min-h-0 flex-1 gap-3">
          <div className="relative min-h-[420px] min-w-0 flex-1 overflow-hidden rounded-card border border-border bg-workspace" data-testid="run-canvas">
            <FlowCanvas api={canvasApi} focus={null} />
          </div>
          {node && <StepsPanel nodeId={node.id} title={nodeTitle} steps={run.steps.filter((s) => s.node_id === node.id)} onClose={() => setSel(null)} />}
        </div>
      ) : (
        <div className="rounded-card border border-border bg-card px-4 py-6 text-sm text-muted-foreground">Không còn luồng của phiên bản này để vẽ. Các bước đã chạy: {run.steps.length}.</div>
      )}
      {asking === "cancel" && <ConfirmDialog title="Huỷ lượt chạy" message={`Lượt ${RUN_LABEL[run.status]?.toLowerCase() ?? run.status} này sẽ dừng. Lượt đang chạy dừng sau bước hiện tại.`} confirmLabel="Huỷ lượt" busy={cancel.isPending} onConfirm={() => cancel.mutate()} onClose={() => setAsking(null)} />}
    </div>
  );
}
