import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Copy, KeyRound, Lightbulb, Play, Trash2, X } from "lucide-react";
import { useState } from "react";
import type { FixAction, FixHint, Flow, FlowNode } from "@soe/shared";
import { Button, ConfirmDialog, errorMessage, Field, Input, Select } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { notify } from "@/components/ui/toast";
import { UnderlineTabs } from "@/components/ui/v2";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { auKeys, type Catalog, type FlowIssue, type TestStep, type WebhookInfo } from "./api";
import { stepName, type Lookups } from "./describe";
import { IoTable, StepError } from "./io-table";
import { NodeIcon, toneOf } from "./meta";
import { ConfigForm } from "./schema-form";
import { ScopeContext } from "./variables";

const copy = (t: string) => void navigator.clipboard?.writeText(t).then(() => notify.ok("Đã chép"));

/** The address and the secret of a webhook trigger: the address once published; the secret shows only right after publishing or changing it. */
function WebhookBox({ automationId, nodeId, published, secret, onSecret, readOnly }: { automationId: string; nodeId: string; published: boolean; secret: string | null; onSecret: (s: string) => void; readOnly: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: auKeys.webhooks(automationId), enabled: published, queryFn: () => api<WebhookInfo[]>("GET", `/automations/${automationId}/webhooks`) });
  const hook = q.data?.find((w) => w.node_id === nodeId);
  const [asking, setAsking] = useState(false);
  const rotate = useMutation({
    mutationFn: () => api<{ secret: string }>("POST", `/automations/${automationId}/webhooks/${nodeId}/rotate-secret`, {}),
    onSuccess: (r) => { onSecret(r.secret); setAsking(false); void qc.invalidateQueries({ queryKey: auKeys.webhooks(automationId) }); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  if (!published) return <p className="rounded-[10px] bg-muted px-3 py-2 text-xs text-muted-foreground">Địa chỉ webhook có sau khi phát hành lần đầu.</p>;
  return (
    <div className="flex flex-col gap-2.5 rounded-[12px] border border-border-soft bg-muted/40 p-3" data-testid="webhook-box">
      <Field label="Địa chỉ webhook">
        <div className="flex gap-2">
          <Input readOnly value={hook?.url ?? "…"} aria-label="Địa chỉ webhook" className="!min-h-9 !text-xs" />
          <Button variant="secondary" aria-label="Chép địa chỉ" className="!px-2" disabled={!hook} onClick={() => hook && copy(hook.url)}><Copy size={15} aria-hidden /></Button>
        </div>
      </Field>
      <Field label={secret ? "Secret (chỉ hiện một lần)" : "Secret"}>
        <div className="flex gap-2">
          <Input readOnly value={secret ?? "••••••••••••"} aria-label="Secret" className="!min-h-9 font-mono !text-xs" data-testid="webhook-secret" />
          {secret && <Button variant="secondary" aria-label="Chép secret" className="!px-2" onClick={() => copy(secret)}><Copy size={15} aria-hidden /></Button>}
        </div>
      </Field>
      <div className="flex items-center justify-between gap-2">
        <a href="https://github.com/duongidle/SoE_Hub/blob/main/docs/automation-google-sheet.md" target="_blank" rel="noreferrer" className="text-xs font-medium text-primary hover:underline" data-testid="webhook-sheet-guide">Hướng dẫn Google Sheet</a>
        {!readOnly && <Button variant="secondary" onClick={() => setAsking(true)} data-testid="webhook-rotate"><KeyRound size={14} aria-hidden /> Đổi secret</Button>}
      </div>
      {asking && <ConfirmDialog title="Đổi secret" message="Hệ thống đang gọi vào webhook này sẽ bị từ chối cho tới khi dùng secret mới." confirmLabel="Đổi secret" busy={rotate.isPending} onConfirm={() => rotate.mutate()} onClose={() => setAsking(false)} />}
    </div>
  );
}

const STEP_TEXT: Record<string, string> = { succeeded: "Xong", failed: "Lỗi", skipped: "Bỏ qua", running: "Đang chạy", waiting: "Đang chờ" };

/** "Kiểm tra": what this step got and gave in the last trial run, as tables. */
const HINT_BUTTON: Partial<Record<FixAction, string>> = { setup: "Mở thiết lập", retry: "Chạy thử lại", connections: "Mở Kết nối", settings: "Mở Cài đặt" };

/** How to fix a failed step: one fixed sentence the server picked by the error code, and the button that leads to the fix. */
function HintBox({ hint, onAction, canAct }: { hint: FixHint; onAction: (a: FixAction) => void; canAct: boolean }) {
  const label = HINT_BUTTON[hint.action];
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border-soft bg-muted/50 px-3 py-2.5" data-testid="step-hint">
      <p className="flex gap-2 text-[13px] leading-5"><Lightbulb size={16} aria-hidden className="mt-0.5 shrink-0 text-warn" /><span><span className="font-semibold">Cách sửa: </span>{hint.text}</span></p>
      {label && canAct && <div className="pl-6"><Button variant="secondary" className="!min-h-8" onClick={() => onAction(hint.action)} data-testid="step-hint-action">{label}</Button></div>}
    </div>
  );
}

function CheckTab({ node, flow, lk, step, onTestNode, testing, canTest, onHint }: { node: FlowNode; flow: Flow; lk: Lookups; step: TestStep | null; onTestNode: () => void; testing: boolean; canTest: boolean; onHint: (a: FixAction) => void }) {
  return (
    <div className="flex flex-col gap-4" data-testid="node-check">
      {canTest && <div><Button variant="secondary" onClick={onTestNode} loading={testing} data-testid="test-node"><Play size={14} aria-hidden /> Chạy thử bước này</Button></div>}
      {!step ? (
        <p className="text-sm text-muted-foreground">Chưa có kết quả chạy thử cho bước này.</p>
      ) : (
        <div className="flex flex-col gap-4" data-testid="node-result">
          <p className={cn("text-sm font-semibold", step.status === "succeeded" ? "text-ok" : step.status === "failed" ? "text-bad" : "text-muted-foreground")}>{STEP_TEXT[step.status] ?? step.status}</p>
          {step.error != null && <StepError error={step.error} />}
          {step.hint && <HintBox hint={step.hint} onAction={onHint} canAct={canTest} />}
          <section className="flex flex-col gap-1.5"><h3 className="text-xs font-semibold text-muted-foreground">Đầu vào</h3><IoTable value={step.input} nodeId={node.id} flow={flow} lk={lk} /></section>
          <section className="flex flex-col gap-1.5"><h3 className="text-xs font-semibold text-muted-foreground">Đầu ra</h3><IoTable value={step.output} nodeId={node.id} flow={flow} lk={lk} testid="node-output" /></section>
        </div>
      )}
    </div>
  );
}

/** The panel on the right (380px): the step's name, "Thiết lập" (the form) and "Kiểm tra" (the last trial result). */
export function NodePanel({ flow, node, catalog, lk, issues, readOnly, automationId, published, secret, onSecret, onPatch, onClose, onRemove, step, onTestNode, testing, tab, onTab, onHint }: {
  flow: Flow;
  node: FlowNode;
  catalog: Catalog | undefined;
  lk: Lookups;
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
  tab: "setup" | "check";
  onTab: (t: "setup" | "check") => void;
  /** A fix that leads out of the panel ("Mở Kết nối", "Mở Cài đặt"); the panel itself handles "Mở thiết lập" and "Chạy thử lại". */
  onHint?: (a: FixAction) => void;
}) {
  const def = catalog?.nodes.find((n) => n.type === node.type);
  const group = def?.group ?? "logic";
  const tone = toneOf(group);
  const mine = issues.filter((i) => i.node_id === node.id);
  const onErr = node.on_error ?? { mode: "stop" as const, retries: 3 };
  const isTrigger = group === "trigger";
  return (
    <ScopeContext.Provider value={{ flow, nodeId: node.id, catalog, readOnly, lk }}>
      <aside aria-label="Cấu hình bước" data-testid="node-panel" className="flex h-full w-full flex-col overflow-hidden rounded-card bg-card shadow-surface lg:w-[380px] lg:shrink-0">
        <header className="flex items-start gap-3 px-4 pb-0 pt-4">
          <span aria-hidden className={cn("inline-flex size-10 shrink-0 items-center justify-center rounded-[11px]", tone.tile)}><NodeIcon type={node.type} group={group} size={20} /></span>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">{catalog?.groups.find((g) => g.key === group)?.label ?? ""} · {def?.label ?? ""}</p>
            <input value={node.label} disabled={readOnly} maxLength={120} onChange={(e) => onPatch({ label: e.target.value })} aria-label="Tên bước" placeholder={stepName({ ...node, label: "" }, catalog)} data-testid="node-label" className="-ml-1 mt-0.5 w-full rounded-md border border-transparent bg-transparent px-1 py-0.5 text-[15px] font-semibold outline-none hover:border-border focus:border-primary focus:bg-card disabled:hover:border-transparent" />
          </div>
          <Button variant="ghost" className="!px-2" aria-label="Đóng cấu hình" onClick={onClose}><X size={18} aria-hidden /></Button>
        </header>
        <UnderlineTabs className="px-4" label="Phần của bước" value={tab} onChange={onTab} items={[{ value: "setup", label: "Thiết lập", testid: "panel-tab-setup" }, { value: "check", label: "Kiểm tra", testid: "panel-tab-check" }]} />
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
          {tab === "check" ? (
            <CheckTab node={node} flow={flow} lk={lk} step={step} onTestNode={onTestNode} testing={testing} canTest={!readOnly} onHint={(a) => (a === "setup" ? onTab("setup") : a === "retry" ? onTestNode() : onHint?.(a))} />
          ) : (
            <>
              {mine.length > 0 && (
                <ul className="flex flex-col gap-1 rounded-[10px] border border-bad-border bg-bad-bg px-3 py-2 text-xs text-bad" data-testid="node-issues">
                  {mine.map((i, n) => <li key={n} className="flex gap-1.5"><CircleAlert size={13} aria-hidden className="mt-0.5 shrink-0" /> {i.message}</li>)}
                </ul>
              )}
              <ConfigForm type={node.type} schema={def?.config_schema ?? null} config={node.config} onChange={(config) => onPatch({ config })} />
              {node.type === "trigger.webhook" && <WebhookBox automationId={automationId} nodeId={node.id} published={published} secret={secret} onSecret={onSecret} readOnly={readOnly} />}
              {def?.on_error && !isTrigger && (
                <Field label="Khi lỗi">
                  <div className="flex flex-col gap-2">
                    <Segmented
                      role="radio"
                     
                      fill
                      label="Khi lỗi"
                      value={onErr.mode}
                      onChange={(mode) => onPatch({ on_error: mode === "stop" ? undefined : { mode, retries: onErr.retries ?? 3 } })}
                      items={[{ value: "stop", label: "Dừng lượt", disabled: readOnly }, { value: "skip", label: "Bỏ qua", disabled: readOnly }, { value: "retry", label: "Thử lại", disabled: readOnly || !def.retryable, title: def.retryable ? undefined : "Bước ghi dữ liệu không tự thử lại" }]}
                    />
                    {onErr.mode === "retry" && (
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        Số lần thử
                        <Select value={String(onErr.retries ?? 3)} disabled={readOnly} onChange={(e) => onPatch({ on_error: { mode: "retry", retries: Number(e.target.value) } })} className="!w-[72px] !min-h-8 !px-2.5 !text-[13px]" aria-label="Số lần thử lại">
                          {[1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
                        </Select>
                      </label>
                    )}
                  </div>
                </Field>
              )}
            </>
          )}
        </div>
        {!readOnly && !isTrigger && (
          <footer className="flex items-center border-t border-border-soft px-4 py-3">
            <Button variant="ghost" className="text-bad" onClick={onRemove} data-testid="panel-remove"><Trash2 size={15} aria-hidden /> Xoá bước</Button>
          </footer>
        )}
      </aside>
    </ScopeContext.Provider>
  );
}
