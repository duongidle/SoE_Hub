import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, Copy, KeyRound, Lightbulb, MinusCircle, Pencil, Play, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import type { FixAction, FixApply, FixHint, Flow, FlowNode } from "@soe/shared";
import { Button, ConfirmDialog, errorMessage, Field, Input, Select } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { notify } from "@/components/ui/toast";
import { UnderlineTabs } from "@/components/ui/v2";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { auKeys, type Catalog, type FlowIssue, type TestStep, type WebhookInfo } from "./api";
import { stepName, type Lookups } from "./describe";
import { IoTable, stepErrorText } from "./io-table";
import { plannedRows } from "./trial";
import { NodeIcon, toneOf } from "./meta";
import { crumbOf } from "./node-header";
import { ConfigForm, labelOf, splitIssues } from "./schema-form";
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

/** "Kiểm tra": what this step did in the last trial run. */
const HINT_BUTTON: Partial<Record<FixAction, string>> = { setup: "Mở thiết lập", retry: "Chạy thử lại", connections: "Mở Kết nối", settings: "Mở Cài đặt" };

const ID_LOOKUP: Record<string, keyof Lookups> = { list_id: "list", table_id: "table", row_table_id: "table", assignee_id: "person", user_id: "person", form_id: "form", template_id: "template", connection_id: "connection" };
const isUuid = (x: string): boolean => /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(x);

/** The settings a step meant to use, labelled like the form and with names instead of codes; an empty one is flagged in red. */
function PlannedTable({ node, input, lk }: { node: FlowNode; input: unknown; lk: Lookups }) {
  const rows = plannedRows(input).filter((r) => r.label !== "on_error");
  if (rows.length === 0) return null;
  return (
    <section className="flex flex-col gap-2" data-testid="step-planned">
      <h3 className="text-sm font-medium">Bước này đã định làm</h3>
      <dl className="overflow-hidden rounded-[9px] border border-border-soft text-sm">
        {rows.map((r) => {
          const last = r.label.split(".").pop() ?? r.label;
          const look = ID_LOOKUP[last];
          const value = r.value && look && isUuid(r.value) ? (lk[look] as (id: unknown) => string)(r.value) : r.value;
          return (
            <div key={r.label} className={cn("flex gap-3 border-b border-border-soft px-3 py-2 last:border-b-0", value === null && "bg-bad-bg")}>
              <dt className="w-2/5 shrink-0 truncate text-muted-foreground" title={r.label}>{labelOf(node.type, last)}</dt>
              <dd className={cn("min-w-0 flex-1 [overflow-wrap:anywhere]", value === null && "font-medium text-bad")}>{value ?? "trống"}</dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

/** "Cách sửa": the suggestions the server picked by the error code; an exact one has "Áp dụng", the others lead to where the fix is made. */
function FixList({ hint, onAction, onApply, canAct, canApply }: { hint: FixHint; onAction: (a: FixAction) => void; onApply: (a: FixApply) => void; canAct: boolean; canApply: boolean }) {
  return (
    <div className="flex flex-col gap-2" data-testid="step-hint">
      <p className="text-sm font-medium">Cách sửa</p>
      <ul className="flex flex-col gap-2">
        {hint.suggestions.map((s, i) => {
          const label = HINT_BUTTON[s.action];
          return (
            <li key={i} className="flex items-start gap-3 rounded-[9px] bg-card px-3 py-2 text-sm shadow-btn-secondary" data-testid="step-hint-item">
              <Lightbulb size={16} aria-hidden className="mt-0.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{s.text}</span>
              {s.apply ? (canApply && canAct && <button type="button" onClick={() => onApply(s.apply!)} className="shrink-0 text-xs font-medium text-primary hover:underline" data-testid="step-hint-apply">Áp dụng</button>)
                : label && canAct && <button type="button" onClick={() => onAction(s.action)} className="shrink-0 text-xs font-medium text-primary hover:underline" data-testid="step-hint-action">{label}</button>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export interface SampleCard {
  name: string;
  source: string;
}

function CheckTab({ node, flow, lk, step, sample, onChangeSample, canTest, canApply, onHint, onApply, rest }: { rest: FlowIssue[]; node: FlowNode; flow: Flow; lk: Lookups; step: TestStep | null; sample: SampleCard | null; onChangeSample: () => void; canTest: boolean; canApply: boolean; onHint: (a: FixAction) => void; onApply: (a: FixApply) => void }) {
  const failed = step?.status === "failed";
  return (
    <div className="flex flex-col gap-4" data-testid="node-check">
      {rest.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-[10px] border border-bad-border bg-bad-bg px-3 py-2 text-xs text-bad" data-testid="node-issues">
          {rest.map((i, n) => <li key={n} className="flex gap-1.5"><CircleAlert size={13} aria-hidden className="mt-0.5 shrink-0" /> {i.message}</li>)}
        </ul>
      )}
      {!step ? (
        <p className="text-sm text-muted-foreground">Chưa có kết quả chạy thử cho bước này.</p>
      ) : (
        <div className="flex flex-col gap-4" data-testid="node-result">
          {failed ? (
            <div className="flex flex-col gap-3 rounded-[12px] border border-bad-border bg-bad-bg p-3" data-testid="step-error">
              <p className="flex items-center gap-1.5 text-sm font-semibold text-bad"><CircleAlert size={16} aria-hidden /> Không chạy được bước này</p>
              <p className="text-sm [overflow-wrap:anywhere]">{stepErrorText(step.error)}</p>
              {step.hint && <FixList hint={step.hint} onAction={onHint} onApply={onApply} canAct={canTest} canApply={canApply} />}
            </div>
          ) : (
            <p className={cn("inline-flex items-center gap-1.5 self-start rounded-full px-2.5 py-1 text-xs font-medium", step.status === "succeeded" ? "bg-ok-bg text-ok" : "bg-muted text-muted-foreground")} data-testid="step-status">{step.status === "succeeded" ? <CircleCheck size={14} aria-hidden /> : <MinusCircle size={14} aria-hidden />}{step.status === "succeeded" ? "Xong" : step.status === "skipped" ? "Bỏ qua" : step.status}</p>
          )}
          {failed ? <PlannedTable node={node} input={step.input} lk={lk} /> : (
            <>
              <section className="flex flex-col gap-1.5"><h3 className="text-xs font-medium text-muted-foreground">Đầu vào</h3><IoTable kind="input" value={step.input} nodeId={node.id} flow={flow} lk={lk} /></section>
              <section className="flex flex-col gap-1.5"><h3 className="text-xs font-medium text-muted-foreground">Đầu ra</h3><IoTable value={step.output} nodeId={node.id} flow={flow} lk={lk} testid="node-output" /></section>
            </>
          )}
          {failed && (
            <details data-testid="step-tech">
              <summary className="cursor-pointer text-xs font-medium text-muted-foreground underline decoration-dotted">Chi tiết kỹ thuật</summary>
              <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap rounded-[9px] bg-muted p-2 text-xs">{JSON.stringify(step.error, null, 2)}</pre>
            </details>
          )}
        </div>
      )}
      {sample && (
        <section className="flex flex-col gap-2" data-testid="sample-card">
          <div className="flex items-center justify-between"><h3 className="text-sm font-medium">Dữ liệu mẫu đang dùng</h3>{canTest && <button type="button" onClick={onChangeSample} className="text-xs font-medium text-primary hover:underline" data-testid="sample-change">Đổi mẫu</button>}</div>
          <div className="flex items-center gap-3 rounded-[12px] bg-card px-3 py-2 shadow-btn-secondary">
            <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-warn-bg text-xs font-semibold text-warn">{sample.name.slice(0, 2).toUpperCase()}</span>
            <div className="min-w-0"><p className="truncate text-sm font-medium">{sample.name}</p><p className="truncate text-xs text-muted-foreground">{sample.source}</p></div>
          </div>
        </section>
      )}
    </div>
  );
}

/** The panel on the right (380px): the step's name, "Thiết lập" (the form) and "Kiểm tra" (the last trial result). */
export function NodePanel({ flow, node, catalog, lk, issues, readOnly, automationId, published, secret, onSecret, onPatch, onClose, onRemove, number, step, sample, onChangeSample, onTestNode, testing, tab, onTab, onHint }: {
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
  /** The number the step has on the canvas (null for the trigger). */
  number: number | null;
  step: TestStep | null;
  sample: SampleCard | null;
  onChangeSample: () => void;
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
  const nameRef = useRef<HTMLInputElement>(null);
  const mine = issues.filter((i) => i.node_id === node.id);
  // The compiler keeps one `rowErrors` object per check (not per render): the rule cards tell "as checked" from "edited since" by it.
  const { fields: fieldErrors, rows: rowErrors, rest: restIssues } = splitIssues(node.type, def?.config_schema ?? null, mine);
  const fieldCount = Object.keys(fieldErrors).length + (Object.keys(rowErrors).length > 0 ? 1 : 0);
  const onErr = node.on_error ?? { mode: "stop" as const, retries: 3 };
  const isTrigger = group === "trigger";
  return (
    <ScopeContext.Provider value={{ flow, nodeId: node.id, catalog, readOnly, lk }}>
      <aside aria-label="Cấu hình bước" data-testid="node-panel" className="flex h-full w-full flex-col overflow-hidden border-l border-border-soft bg-card lg:w-[380px] lg:shrink-0">
        <header className="flex items-center gap-3 px-4 pb-0 pt-4">
          <span aria-hidden className={cn("inline-flex size-10 shrink-0 items-center justify-center rounded-[11px]", tone.tile)}><NodeIcon type={node.type} group={group} size={20} /></span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs text-muted-foreground" data-testid="node-crumb">{crumbOf({ group, groupLabel: catalog?.groups.find((g) => g.key === group)?.label ?? "", number, typeLabel: def?.label ?? "", name: node.label })}</p>
            <div className="mt-0.5 flex min-w-0 items-center gap-1">
              <input ref={nameRef} value={node.label} disabled={readOnly} maxLength={120} onChange={(e) => onPatch({ label: e.target.value })} aria-label="Tên bước" placeholder={stepName({ ...node, label: "" }, catalog)} data-testid="node-label" className="-ml-[5px] min-w-[3ch] max-w-full rounded-md border border-transparent bg-transparent px-1 py-0.5 text-base font-semibold text-foreground outline-none [field-sizing:content] placeholder:text-foreground hover:border-border focus:border-primary focus:bg-card disabled:hover:border-transparent" />
              {!readOnly && <button type="button" aria-label="Đổi tên bước" onClick={() => nameRef.current?.focus()} className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-faint hover:bg-muted hover:text-foreground"><Pencil size={14} aria-hidden /></button>}
            </div>
          </div>
          <Button variant="ghost" className="!px-2" aria-label="Đóng cấu hình" onClick={onClose}><X size={18} aria-hidden /></Button>
        </header>
        <UnderlineTabs className="px-4" label="Phần của bước" value={tab} onChange={onTab} items={[{ value: "setup", label: <>Thiết lập{fieldCount > 0 && <span aria-label={`${fieldCount} ô chưa đúng`} data-testid="panel-setup-dot" className="size-1.5 rounded-full bg-bad-dot" />}</>, testid: "panel-tab-setup" }, { value: "check", label: <>Kiểm tra{(step?.status === "failed" || restIssues.length > 0) && <span aria-label="Bước này lỗi" data-testid="panel-check-dot" className="size-1.5 rounded-full bg-bad-dot" />}</>, testid: "panel-tab-check" }]} />
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
          {tab === "check" ? (
            <CheckTab node={node} flow={flow} lk={lk} step={step} sample={sample} onChangeSample={onChangeSample} canTest={!readOnly} canApply={!readOnly && !!def?.on_error && !isTrigger} rest={restIssues} onHint={(a) => (a === "setup" ? onTab("setup") : a === "retry" ? onTestNode() : onHint?.(a))} onApply={() => { onPatch({ on_error: { mode: "skip", retries: onErr.retries ?? 3 } }); notify.ok("Đã áp dụng. Chạy thử lại để xem kết quả"); }} />
          ) : (
            <>
              <ConfigForm key={node.id} type={node.type} schema={def?.config_schema ?? null} config={node.config} onChange={(config) => onPatch({ config })} errors={fieldErrors} rows={rowErrors} />
              {node.type === "trigger.webhook" && <WebhookBox automationId={automationId} nodeId={node.id} published={published} secret={secret} onSecret={onSecret} readOnly={readOnly} />}
              {def?.on_error && !isTrigger && (
                <div className="flex flex-col gap-2 border-t border-border-soft pt-4"><Field label="Khi bước này lỗi">
                  <div className="flex flex-col gap-2">
                    <Segmented
                      role="radio"
                     
                      fill
                      label="Khi bước này lỗi"
                      value={onErr.mode}
                      onChange={(mode) => onPatch({ on_error: mode === "stop" ? undefined : { mode, retries: onErr.retries ?? 3 } })}
                      items={[{ value: "stop", label: "Dừng lượt chạy", disabled: readOnly }, { value: "skip", label: "Bỏ qua, đi tiếp", disabled: readOnly }, ...(def.retryable || onErr.mode === "retry" ? [{ value: "retry" as const, label: "Thử lại", disabled: readOnly }] : [])]}
                    />
                    {onErr.mode === "retry" && (
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        Số lần thử
                        <Select value={String(onErr.retries ?? 3)} disabled={readOnly} onChange={(e) => onPatch({ on_error: { mode: "retry", retries: Number(e.target.value) } })} className="!w-[72px] !min-h-8 !px-2.5 !text-sm" aria-label="Số lần thử lại">
                          {[1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
                        </Select>
                      </label>
                    )}
                  </div>
                </Field></div>
              )}
            </>
          )}
        </div>
        {!readOnly && (
          <footer className="flex items-center justify-between gap-2 border-t border-border-soft px-4 py-3">
            <Button variant="secondary" onClick={onTestNode} loading={testing} data-testid="test-node"><Play size={14} aria-hidden /> {step ? "Thử lại bước này" : "Thử bước này"}</Button>
            {!isTrigger && <Button variant="ghost" className="text-muted-foreground" onClick={onRemove} data-testid="panel-remove"><Trash2 size={15} aria-hidden /> Xoá bước</Button>}
          </footer>
        )}
      </aside>
    </ScopeContext.Provider>
  );
}
