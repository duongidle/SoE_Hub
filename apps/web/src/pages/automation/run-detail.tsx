import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TopAction } from "@/components/ui/top-action";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { RotateCcw, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { Flow } from "@soe/shared";
import { Button, ConfirmDialog, errorMessage, PageTitle } from "@/components/ui/form";
import { UnderlineTabs } from "@/components/ui/v2";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { auKeys, useCatalog, type Catalog, type RunDetail, type RunStepOut } from "./api";
import { FlowCanvas, type CanvasApi, type RunMark } from "./canvas";
import { triggerOf } from "./model";
import { describeNode, stepName, useLookups, type Lookups } from "./describe";
import { IoTable, StepError } from "./io-table";
import { RunBadge } from "./run-list";
import { durationText, EventText } from "./run-text";
import { RUN_LABEL } from "./status";

const noop = () => undefined;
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

/** One turn of a node: its state, then "Đầu vào" or "Đầu ra" as a table of field and value. */
function StepBlock({ s, flow, nodeId, lk }: { s: RunStepOut; flow: Flow | null; nodeId: string; lk: Lookups | null }) {
  const [tab, setTab] = useState<"in" | "out">(s.status === "failed" ? "in" : "out");
  return (
    <section className="flex flex-col gap-2" data-testid="step-block" data-status={s.status}>
      <div className="flex flex-wrap items-center gap-x-2 text-xs">
        <span className={cn("font-semibold", s.status === "succeeded" ? "text-ok" : s.status === "failed" ? "text-bad" : "text-muted-foreground")}>{STEP_LABEL[s.status] ?? s.status}</span>
        {s.iteration !== 0 && <span className="text-muted-foreground">Vòng {s.iteration}</span>}
        <span className="text-muted-foreground">{s.attempts} lần thử</span>
        {s.started_at && <span className="text-muted-foreground">{formatWhen(s.started_at)}</span>}
      </div>
      {s.error != null && <StepError error={s.error} />}
      <UnderlineTabs label="Dữ liệu của bước" value={tab} onChange={setTab} items={[{ value: "in", label: "Đầu vào" }, { value: "out", label: "Đầu ra" }]} />
      <IoTable kind={tab === "in" ? "input" : undefined} value={tab === "in" ? s.input : s.output} nodeId={nodeId} flow={flow} lk={lk} testid={tab === "in" ? "step-input" : "step-output"} />
    </section>
  );
}

/** The steps of one node, one block per turn of a loop. */
function StepsPanel({ nodeId, title, steps, flow, lk, onClose }: { nodeId: string; title: string; steps: RunStepOut[]; flow: Flow | null; lk: Lookups | null; onClose: () => void }) {
  return (
    <aside aria-label="Chi tiết bước" data-testid="step-panel" className="flex h-full w-full flex-col overflow-hidden rounded-card bg-card shadow-surface lg:w-[380px] lg:shrink-0">
      <header className="flex items-start gap-2 px-4 pb-1 pt-4">
        <h2 className="min-w-0 flex-1 text-[15px] font-semibold leading-snug">{title}</h2>
        <Button variant="ghost" className="!px-2" aria-label="Đóng chi tiết bước" onClick={onClose}><X size={18} aria-hidden /></Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-3">
        {steps.length === 0 && <p className="text-sm text-muted-foreground">Lượt này chưa chạy tới bước này.</p>}
        {steps.map((s) => <StepBlock key={s.iteration} s={s} flow={flow} nodeId={nodeId} lk={lk} />)}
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
  const nodeTitle = node ? stepName(node, catalog) : "";
  const canvasApi: CanvasApi | null = flow ? { catalog, flow, selected: sel, issues: [], marks, readOnly: true, canPaste: false, describe: (nid, card) => { const n = flow.nodes.find((x) => x.id === nid); return n ? describeNode(n, flow, lk, card ? { card: true } : undefined) : []; }, title: (nid) => { const n = flow.nodes.find((x) => x.id === nid); return n ? stepName(n, catalog, lk) : ""; }, onSelect: setSel, onAdd: noop, onChange: noop, onDuplicate: noop, onPaste: noop, onRemove: noop } : null;
  const failedNode = flow ? (run.steps.find((s) => s.status === "failed")?.node_id ?? null) : null;
  const live = ["queued", "running", "waiting"].includes(run.status);
  const canRetry = ["failed", "cancelled", "skipped"].includes(run.status);
  const actions = (
    <>
      {live && <TopAction op="cancel" label="Huỷ lượt chạy" onClick={() => setAsking("cancel")} testid="run-cancel" />}
      {run.status === "failed" && !run.dismissed && <TopAction op="resolve" onClick={() => dismiss.mutate()} loading={dismiss.isPending} testid="run-dismiss" />}
      {canRetry && <Button onClick={() => retry.mutate()} loading={retry.isPending} data-testid="run-retry"><RotateCcw size={14} aria-hidden /> Chạy lại</Button>}
    </>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="run-detail" data-status={run.status}>
      <PageTitle actions={actions}>Chi tiết lượt chạy</PageTitle>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]">
        <Link to="/automation/$id" params={{ id: run.automation_id }} className="text-[15px] font-semibold text-primary hover:underline" data-testid="run-automation">{run.automation_name}</Link>
        <RunBadge run={run} />
        <span className="text-muted-foreground" data-testid="run-event"><EventText run={run} /></span>
        {run.version && <span className="text-muted-foreground">Phiên bản {run.version}</span>}
        <span className="text-muted-foreground">{formatWhen(run.started_at ?? run.created_at)}</span>
        {run.finished_at && <span className="text-muted-foreground">Chạy trong {durationText(run.started_at, run.finished_at)}</span>}
      </div>
      {run.reason && (
        <div role="note" className={cn("flex flex-wrap items-center gap-3 rounded-[12px] border px-3 py-2.5 text-sm [overflow-wrap:anywhere]", run.status === "failed" ? "border-bad-border bg-bad-bg text-bad" : "border-border-soft bg-muted text-muted-foreground")} data-testid="run-reason">
          <span className="min-w-0 flex-1">{run.reason}</span>
          {failedNode && <Button variant="secondary" onClick={() => setSel(failedNode)}>Mở bước lỗi</Button>}
        </div>
      )}
      {canvasApi && flow && triggerOf(flow) ? (
        <div className="flex min-h-0 flex-1 gap-3">
          <div className="relative min-h-[420px] min-w-0 flex-1 overflow-hidden rounded-card border border-border-soft bg-workspace" data-testid="run-canvas">
            <FlowCanvas api={canvasApi} foldKey={run.automation_id} focus={null} />
          </div>
          {node && <StepsPanel nodeId={node.id} title={nodeTitle} steps={run.steps.filter((s) => s.node_id === node.id)} flow={flow} lk={lk} onClose={() => setSel(null)} />}
        </div>
      ) : (
        <div className="rounded-card bg-card px-4 py-6 text-sm text-muted-foreground shadow-surface">Không còn luồng của phiên bản này để vẽ. Các bước đã chạy: {run.steps.length}.</div>
      )}
      {asking === "cancel" && <ConfirmDialog title="Huỷ lượt chạy" message={`Lượt ${RUN_LABEL[run.status]?.toLowerCase() ?? run.status} này sẽ dừng. Lượt đang chạy dừng sau bước hiện tại.`} confirmLabel="Huỷ lượt" busy={cancel.isPending} onConfirm={() => cancel.mutate()} onClose={() => setAsking(null)} />}
    </div>
  );
}
