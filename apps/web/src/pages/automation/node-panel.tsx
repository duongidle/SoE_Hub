import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Copy, KeyRound, Play, Trash2, X } from "lucide-react";
import { useState } from "react";
import type { Flow, FlowNode } from "@soe/shared";
import { Button, ConfirmDialog, errorMessage, Field, Input } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { auKeys, type Catalog, type FlowIssue, type TestStep, type WebhookInfo } from "./api";
import { toneOf } from "./canvas";
import { ConfigForm } from "./schema-form";
import { ScopeContext } from "./variables";

const copy = (t: string) => void navigator.clipboard?.writeText(t).then(() => notify.ok("Đã chép"));
const pretty = (v: unknown): string => {
  try {
    return JSON.stringify(v, null, 2) ?? "";
  } catch {
    return String(v);
  }
};

/** The address and the secret of a webhook trigger: the address once published; the secret shows only right after publishing or changing it. */
function WebhookBox({ automationId, nodeId, published, secret, onSecret, readOnly }: { automationId: string; nodeId: string; published: boolean; secret: string | null; onSecret: (s: string) => void; readOnly: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: auKeys.webhooks(automationId), enabled: published, queryFn: () => api<{ items: WebhookInfo[] }>("GET", `/automations/${automationId}/webhooks`).then((r) => r.items) });
  const hook = q.data?.find((w) => w.node_id === nodeId);
  const [asking, setAsking] = useState(false);
  const rotate = useMutation({
    mutationFn: () => api<{ secret: string }>("POST", `/automations/${automationId}/webhooks/${nodeId}/rotate-secret`, {}),
    onSuccess: (r) => { onSecret(r.secret); setAsking(false); void qc.invalidateQueries({ queryKey: auKeys.webhooks(automationId) }); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  if (!published) return <p className="rounded-[10px] bg-muted px-3 py-2 text-xs text-muted-foreground">Địa chỉ và secret của webhook có sau khi phát hành lần đầu.</p>;
  return (
    <div className="flex flex-col gap-2 rounded-[12px] border border-border-soft bg-muted/40 p-3" data-testid="webhook-box">
      <Field label="Địa chỉ webhook">
        <div className="flex gap-2">
          <Input readOnly value={hook?.url ?? "Đang tải…"} aria-label="Địa chỉ webhook" className="!min-h-9 !text-xs" />
          <Button variant="secondary" aria-label="Chép địa chỉ" className="!px-2" disabled={!hook} onClick={() => hook && copy(hook.url)}><Copy size={15} aria-hidden /></Button>
        </div>
      </Field>
      {secret ? (
        <Field label="Secret" hint="Chỉ hiện một lần. Chép ngay và dán vào hệ thống gọi tới.">
          <div className="flex gap-2">
            <Input readOnly value={secret} aria-label="Secret" className="!min-h-9 font-mono !text-xs" data-testid="webhook-secret" />
            <Button variant="secondary" aria-label="Chép secret" className="!px-2" onClick={() => copy(secret)}><Copy size={15} aria-hidden /></Button>
          </div>
        </Field>
      ) : (
        <p className="text-xs text-muted-foreground">Secret đã ẩn. Quên secret thì đổi cái mới.</p>
      )}
      <a href="https://github.com/duongidle/SoE_Hub/blob/main/docs/automation-google-sheet.md" target="_blank" rel="noreferrer" className="text-xs font-medium text-primary hover:underline" data-testid="webhook-sheet-guide">Hướng dẫn Google Sheet</a>
      {!readOnly && <div><Button variant="secondary" onClick={() => setAsking(true)} data-testid="webhook-rotate"><KeyRound size={14} aria-hidden /> Đổi secret</Button></div>}
      {asking && <ConfirmDialog title="Đổi secret" message="Hệ thống đang gọi vào webhook này sẽ bị từ chối cho tới khi dùng secret mới." confirmLabel="Đổi secret" busy={rotate.isPending} onConfirm={() => rotate.mutate()} onClose={() => setAsking(false)} />}
    </div>
  );
}

function StepResult({ step }: { step: TestStep }) {
  return (
    <div className="flex flex-col gap-1.5" data-testid="node-result">
      <div className={cn("text-xs font-semibold", step.status === "succeeded" ? "text-ok" : step.status === "failed" ? "text-bad" : "text-muted-foreground")}>Kết quả chạy thử: {step.status === "succeeded" ? "xong" : step.status === "failed" ? "lỗi" : step.status}</div>
      {step.error != null && <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-md bg-bad-bg p-2 text-[11px] text-bad">{pretty(step.error)}</pre>}
      <details>
        <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Đầu vào</summary>
        <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-muted p-2 text-[11px]">{pretty(step.input)}</pre>
      </details>
      <details open>
        <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Đầu ra</summary>
        <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-muted p-2 text-[11px]">{pretty(step.output)}</pre>
      </details>
    </div>
  );
}

/** The panel on the right (360px): the name, the form of the config, "Khi lỗi", the last trial result of the node. */
export function NodePanel({ flow, node, catalog, issues, readOnly, automationId, published, secret, onSecret, onPatch, onClose, onRemove, step, onTestNode, testing }: {
  flow: Flow;
  node: FlowNode;
  catalog: Catalog | undefined;
  issues: FlowIssue[];
  readOnly: boolean;
  automationId: string;
  published: boolean;
  secret: string | null;
  onSecret: (s: string) => void;
  onPatch: (patch: Partial<FlowNode>) => void;
  onClose: () => void;
  onRemove: () => void;
  step: TestStep | null;
  onTestNode: () => void;
  testing: boolean;
}) {
  const def = catalog?.nodes.find((n) => n.type === node.type);
  const tone = toneOf(def?.group ?? "logic");
  const mine = issues.filter((i) => i.node_id === node.id);
  const onErr = node.on_error ?? { mode: "stop" as const, retries: 3 };
  const isTrigger = def?.group === "trigger";
  return (
    <ScopeContext.Provider value={{ flow, nodeId: node.id, catalog, readOnly }}>
      <aside aria-label="Cấu hình bước" data-testid="node-panel" className="flex h-full w-full flex-col overflow-hidden rounded-card border border-border bg-card shadow-card lg:w-[360px] lg:shrink-0">
        <header className="flex items-start gap-2 border-b border-border-soft px-4 py-3">
          <div className="min-w-0 flex-1">
            <span className={cn("inline-flex h-5 items-center gap-1 rounded-full px-2 text-[11px] font-medium", tone.chip)}>
              <span aria-hidden className={cn("size-1.5 rounded-full", tone.dot)} />
              {catalog?.groups.find((g) => g.key === def?.group)?.label ?? ""}
            </span>
            <h2 className="mt-1 text-[15px] font-semibold leading-snug">{def?.label ?? node.type}</h2>
            {def && <p className="mt-0.5 text-xs text-muted-foreground">{def.description}</p>}
          </div>
          <Button variant="ghost" className="!px-2" aria-label="Đóng cấu hình" onClick={onClose}><X size={18} aria-hidden /></Button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-3">
          {mine.length > 0 && (
            <ul className="flex flex-col gap-1 rounded-[10px] border border-bad-border bg-bad-bg px-3 py-2 text-xs text-bad" data-testid="node-issues">
              {mine.map((i, n) => <li key={n} className="flex gap-1.5"><CircleAlert size={13} aria-hidden className="mt-0.5 shrink-0" /> {i.message}</li>)}
            </ul>
          )}
          <Field label="Tên hiển thị" hint={`Để trống thì dùng "${def?.label ?? node.type}".`}>
            <Input value={node.label} disabled={readOnly} maxLength={120} onChange={(e) => onPatch({ label: e.target.value })} aria-label="Tên hiển thị" className="!min-h-9 !text-[13px]" data-testid="node-label" />
          </Field>
          <ConfigForm type={node.type} schema={def?.config_schema ?? null} config={node.config} onChange={(config) => onPatch({ config })} />
          {node.type === "trigger.webhook" && <WebhookBox automationId={automationId} nodeId={node.id} published={published} secret={secret} onSecret={onSecret} readOnly={readOnly} />}
          {def?.on_error && !isTrigger && (
            <Field label="Khi lỗi">
              <div className="flex flex-col gap-2">
                <Segmented
                  role="radio"
                  size="sm"
                  fill
                  label="Khi lỗi"
                  value={onErr.mode}
                  onChange={(mode) => onPatch({ on_error: mode === "stop" ? undefined : { mode, retries: onErr.retries ?? 3 } })}
                  items={[{ value: "stop", label: "Dừng lượt", disabled: readOnly }, { value: "skip", label: "Bỏ qua", disabled: readOnly }, { value: "retry", label: "Thử lại", disabled: readOnly || !def.retryable, title: def.retryable ? undefined : "Bước ghi dữ liệu không tự thử lại" }]}
                />
                {onErr.mode === "retry" && (
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    Số lần thử
                    <select value={onErr.retries ?? 3} disabled={readOnly} onChange={(e) => onPatch({ on_error: { mode: "retry", retries: Number(e.target.value) } })} className="h-8 rounded-md border border-border bg-card px-2 text-[13px]" aria-label="Số lần thử lại">
                      {[1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </label>
                )}
              </div>
            </Field>
          )}
          {step && <StepResult step={step} />}
        </div>
        <footer className="flex items-center justify-between gap-2 border-t border-border-soft px-4 py-3">
          {!readOnly && !isTrigger ? <Button variant="ghost" className="text-bad" onClick={onRemove} data-testid="panel-remove"><Trash2 size={15} aria-hidden /> Xoá bước</Button> : <span />}
          <Button variant="secondary" onClick={onTestNode} loading={testing} data-testid="test-node"><Play size={14} aria-hidden /> Thử node này</Button>
        </footer>
      </aside>
    </ScopeContext.Provider>
  );
}
