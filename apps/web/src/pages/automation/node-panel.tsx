import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, Copy, KeyRound, Lightbulb, MinusCircle, Pencil, Play, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import type { AutomationKind, FixAction, FixApply, FixHint, Flow, FlowNode } from "@soe/shared";
import { Button, ConfirmDialog, errorMessage, Field, Input, Modal, Select } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { UnderlineTabs } from "@/components/ui/v2";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { auKeys, type Catalog, type FlowIssue, type TestStep, type WebhookInfo } from "./api";
import { namedValue, stepName, type Lookups } from "./describe";
import { fieldLabel, IoTable, stepErrorText } from "./io-table";
import { plannedRows } from "./trial";
import { NodeIcon, toneOf } from "./meta";
import { crumbOf } from "./node-header";
import { ConfigForm, splitIssues } from "./schema-form";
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

const HINT_BUTTON: Partial<Record<FixAction, string>> = { setup: "Sửa bước", retry: "Chạy thử lại", connections: "Sửa bước", settings: "Mở Cài đặt" };


/** The settings a step meant to use, labelled like the form and with names instead of codes; an empty one is flagged in red. */
function PlannedTable({ node, input, lk }: { node: FlowNode; input: unknown; lk: Lookups }) {
  const rows = plannedRows(input).filter((r) => r.label !== "on_error");
  if (rows.length === 0) return null;
  // The cells a writing step sets are keyed by column code ("values.c_1a2b"): the name comes from the table the step writes to (its input, else its settings).
  const inObj = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const tableId = inObj.table_id ?? inObj.row_table_id ?? node.config.table_id;
  return (
    <section className="flex flex-col gap-2" data-testid="step-planned">
      <h3 className="text-sm font-medium">Cấu hình của bước</h3>
      <dl className="overflow-hidden rounded-[9px] border border-border-soft text-sm">
        {rows.map((r) => {
          const last = r.label.split(".").pop() ?? r.label;
          const value = r.value ? namedValue(node.type, last, r.value, lk, true) ?? r.value : r.value;
          return (
            <div key={r.label} className={cn("flex gap-3 border-b border-border-soft px-3 py-2 last:border-b-0", value === null && "bg-bad-bg")}>
              <dt className="w-2/5 shrink-0 truncate text-muted-foreground" title={r.label}>{fieldLabel(node.type, last, lk, tableId)}</dt>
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

const STATUS_TEXT: Record<string, string> = { succeeded: "Xong", failed: "Lỗi", skipped: "Không chạy" };

function durationOf(step: TestStep): string | null {
  const ms = new Date(step.finished_at).getTime() - new Date(step.started_at).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  return ms < 1000 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1).replace(".", ",")} giây`;
}

/** One line above the footer: the trial result of the step (status, time, "Xem dữ liệu"); a failed step adds its short error and, when exact, "Áp dụng". Nothing for a step not tried yet. */
function ResultLine({ step, canApply, onApply, onView }: { step: TestStep | null; canApply: boolean; onApply: (a: FixApply) => void; onView: () => void }) {
  if (!step) return null;
  const failed = step.status === "failed";
  const apply = step.hint?.suggestions.find((s) => s.apply)?.apply;
  const time = durationOf(step);
  return (
    <div className="flex flex-col gap-1.5 border-t border-border-soft px-4 py-2.5" data-testid="node-check">
      <div className="flex items-center gap-2 text-sm">
        {failed ? <CircleAlert size={15} aria-hidden className="shrink-0 text-bad" /> : step.status === "succeeded" ? <CircleCheck size={15} aria-hidden className="shrink-0 text-ok" /> : <MinusCircle size={15} aria-hidden className="shrink-0 text-muted-foreground" />}
        <span className={cn("min-w-0 flex-1 truncate font-medium", failed && "text-bad")} data-testid="step-status">Chạy thử: {STATUS_TEXT[step.status] ?? step.status}{time && <span className="font-normal text-muted-foreground"> · {time}</span>}</span>
        <button type="button" onClick={onView} className="shrink-0 text-xs font-medium text-primary hover:underline" data-testid="result-view">Xem dữ liệu</button>
      </div>
      {step.status === "succeeded" && (step.output as { sample?: unknown } | null)?.sample === true && <p className="text-xs text-muted-foreground" data-testid="step-sample-note">Chạy thử: không ghi vào Sheet.</p>}
      {failed && (
        <div className="flex items-start gap-2 text-xs text-bad" data-testid="step-error-line">
          <p className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">{stepErrorText(step.error)}</p>
          {apply && canApply && <button type="button" onClick={() => onApply(apply)} className="shrink-0 font-medium text-primary hover:underline" data-testid="step-hint-apply">Áp dụng</button>}
        </div>
      )}
    </div>
  );
}

/** "Xem dữ liệu": the full result of the step in a window of its own: input and output, what the step meant to do, the sample, the fixes. */
function ResultDialog({ node, flow, lk, step, sample, onChangeSample, canTest, canApply, onHint, onApply, onClose }: { onClose: () => void; node: FlowNode; flow: Flow; lk: Lookups; step: TestStep; sample: SampleCard | null; onChangeSample: () => void; canTest: boolean; canApply: boolean; onHint: (a: FixAction) => void; onApply: (a: FixApply) => void }) {
  const failed = step.status === "failed";
  const [view, setView] = useState<"input" | "output">("input");
  return (
    <Modal title="Kết quả chạy thử" open onClose={onClose} wide>
      <div className="flex flex-col gap-4" data-testid="node-result">
        {failed ? (
          <div className="flex flex-col gap-3 rounded-[12px] border border-bad-border bg-bad-bg p-3" data-testid="step-error">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-bad"><CircleAlert size={16} aria-hidden /> Không chạy được bước này</p>
            <p className="text-sm [overflow-wrap:anywhere]">{stepErrorText(step.error)}</p>
            {step.hint && <FixList hint={step.hint} onAction={(a) => { onClose(); onHint(a); }} onApply={(a) => { onClose(); onApply(a); }} canAct={canTest} canApply={canApply} />}
          </div>
        ) : (
          <>
            <UnderlineTabs label="Dữ liệu của bước" value={view} onChange={setView} items={[{ value: "input", label: "Đầu vào", testid: "result-tab-input" }, { value: "output", label: "Đầu ra", testid: "result-tab-output" }]} />
            {view === "input" ? <IoTable kind="input" value={step.input} nodeId={node.id} flow={flow} lk={lk} /> : <IoTable value={step.output} nodeId={node.id} flow={flow} lk={lk} testid="node-output" />}
          </>
        )}
        {failed && <PlannedTable node={node} input={step.input} lk={lk} />}
        {failed && (
          <details data-testid="step-tech">
            <summary className="cursor-pointer text-xs font-medium text-muted-foreground underline decoration-dotted">Xem JSON</summary>
            <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap rounded-[9px] bg-muted p-2 text-xs">{JSON.stringify(step.error, null, 2)}</pre>
          </details>
        )}
        {sample && (
          <section className="flex flex-col gap-2" data-testid="sample-card">
            <div className="flex items-center justify-between"><h3 className="text-sm font-medium">Dữ liệu mẫu đang dùng</h3>{canTest && <button type="button" onClick={() => { onClose(); onChangeSample(); }} className="text-xs font-medium text-primary hover:underline" data-testid="sample-change">Đổi mẫu</button>}</div>
            <div className="flex items-center gap-3 rounded-[12px] bg-card px-3 py-2 shadow-btn-secondary">
              <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-warn-bg text-xs font-semibold text-warn">{sample.name.slice(0, 2).toUpperCase()}</span>
              <div className="min-w-0"><p className="truncate text-sm font-medium">{sample.name}</p><p className="truncate text-xs text-muted-foreground">{sample.source}</p></div>
            </div>
          </section>
        )}
      </div>
    </Modal>
  );
}

/** The panel on the right (380px): the step's name, its settings, and at the bottom the last trial result of the step (folded). */
export function NodePanel({ flow, node, catalog, lk, issues, readOnly, automationId, published, secret, onSecret, onPatch, onRemove, number, step, sample, onChangeSample, onTestNode, testing, onHint, automation, onLeave }: {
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
  /** A fix that leads out of the panel ("Mở Cài đặt"); the panel itself handles "Mở thiết lập" and "Chạy thử lại". */
  onHint?: (a: FixAction) => void;
  /** The automation that is open (its API keys follow its kind). */
  automation?: { kind: AutomationKind; treeManagerId: string | null };
  /** Saves the draft now (a step that sends the person to connect Google calls it first). */
  onLeave?: () => Promise<unknown>;
}) {
  const def = catalog?.nodes.find((n) => n.type === node.type);
  const group = def?.group ?? "logic";
  const tone = toneOf(group);
  const nameRef = useRef<HTMLInputElement>(null);
  const mine = issues.filter((i) => i.node_id === node.id);
  // The compiler keeps one `rowErrors` object per check (not per render): the rule cards tell "as checked" from "edited since" by it.
  const { fields: fieldErrors, rows: rowErrors, rest: restIssues } = splitIssues(node.type, def?.config_schema ?? null, mine);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const applyFix = () => { onPatch({ on_error: { mode: "skip", retries: onErr.retries ?? 3 } }); notify.ok("Đã áp dụng. Chạy thử lại để xem kết quả"); };
  const onErr = node.on_error ?? { mode: "stop" as const, retries: 3 };
  const isTrigger = group === "trigger";
  return (
    <ScopeContext.Provider value={{ flow, nodeId: node.id, catalog, readOnly, lk, automation, beforeLeave: onLeave }}>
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
        </header>
        <div ref={bodyRef} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
          {restIssues.length > 0 && (
            <ul className="flex flex-col gap-1 rounded-[10px] border border-bad-border bg-bad-bg px-3 py-2 text-xs text-bad" data-testid="node-issues">
              {restIssues.map((i, n) => <li key={n} className="flex gap-1.5"><CircleAlert size={13} aria-hidden className="mt-0.5 shrink-0" /> {i.message}</li>)}
            </ul>
          )}
          <ConfigForm key={node.id} type={node.type} schema={def?.config_schema ?? null} config={node.config} onChange={(config) => onPatch({ config })} errors={fieldErrors} rows={rowErrors} />
          {node.type === "trigger.webhook" && <WebhookBox automationId={automationId} nodeId={node.id} published={published} secret={secret} onSecret={onSecret} readOnly={readOnly} />}
        </div>
        {def?.on_error && !isTrigger && (
          <div className="flex items-center justify-between gap-3 border-t border-border-soft px-4 py-2.5" data-testid="on-error-row">
            <span className="text-sm text-muted-foreground">Khi lỗi</span>
            <div className="flex items-center gap-2">
              {onErr.mode === "retry" && (
                <Select value={String(onErr.retries ?? 3)} disabled={readOnly} onChange={(e) => onPatch({ on_error: { mode: "retry", retries: Number(e.target.value) } })} className="!w-[88px] !min-h-8 !px-2.5 !text-sm" aria-label="Số lần thử lại">
                  {[1, 2, 3].map((n) => <option key={n} value={n}>{n} lần</option>)}
                </Select>
              )}
              <Select value={onErr.mode} disabled={readOnly} aria-label="Khi lỗi" data-testid="on-error-select" className="!w-auto !min-h-8 !px-2.5 !text-sm" onChange={(e) => { const mode = e.target.value as "stop" | "skip" | "retry"; onPatch({ on_error: mode === "stop" ? undefined : { mode, retries: onErr.retries ?? 3 } }); }}>
                <option value="stop">Dừng lượt chạy</option>
                <option value="skip">Bỏ qua, chạy tiếp</option>
                {(def.retryable || onErr.mode === "retry") && <option value="retry">Thử lại</option>}
              </Select>
            </div>
          </div>
        )}
        <ResultLine step={step} canApply={!readOnly && !!def?.on_error && !isTrigger} onApply={applyFix} onView={() => setViewing(node.id)} />
        {viewing === node.id && step && <ResultDialog node={node} flow={flow} lk={lk} step={step} sample={sample} onChangeSample={onChangeSample} canTest={!readOnly} canApply={!readOnly && !!def?.on_error && !isTrigger} onClose={() => setViewing(null)} onHint={(a) => (a === "setup" ? bodyRef.current?.scrollTo({ top: 0, behavior: "smooth" }) : a === "retry" ? onTestNode() : onHint?.(a))} onApply={applyFix} />}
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
