import { AlertTriangle, Check, Circle, Expand, Info, Plus, Sparkles, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Input, Modal } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import type { CheckResult, Issue } from "./common";

/**
 * Shared pieces of the two authoring pages (write an article, send a skill), redesign 16/12. The hub has no AI of its own: every label here comes
 * from the rules of the automatic check (`check`), never from a model. A section shows where the reader will see it, so the author knows why it matters.
 */

export type SectionState = "ok" | "warn" | "need" | "empty" | "ai";
const STATE: Record<SectionState, { label: string; cls: string; icon: LucideIcon }> = {
  ok: { label: "Ổn", cls: "bg-ok-bg text-ok", icon: Check },
  warn: { label: "Nên sửa", cls: "bg-warn-bg text-warn", icon: AlertTriangle },
  need: { label: "Bắt buộc", cls: "bg-bad-bg text-bad", icon: AlertTriangle },
  empty: { label: "Để trống, trang tự ẩn", cls: "bg-muted text-muted-foreground", icon: Info },
  ai: { label: "AI soạn, cậu xem lại", cls: "bg-ai-bg text-ai", icon: Sparkles },
};

/** Findings whose path is one of `paths` (or below it: `key_facts.0`, `SKILL.md#name`). */
export function issuesFor(check: CheckResult | null, paths: string[]): { errors: Issue[]; warnings: Issue[] } {
  const hit = (i: Issue) => paths.some((p) => i.path === p || i.path.startsWith(`${p}.`) || i.path.startsWith(`${p}#`));
  return { errors: check?.errors.filter(hit) ?? [], warnings: check?.warnings.filter(hit) ?? [] };
}

/** The label of a section: an error = Bắt buộc, a warning = Nên sửa, nothing filled in an optional section = Để trống, else Ổn. */
export function stateOf(check: CheckResult | null, paths: string[], filled: boolean, required = false): { state: SectionState; text?: string } {
  const { errors, warnings } = issuesFor(check, paths);
  if (errors.length) return { state: "need", text: errors.length > 1 ? `${errors.length} lỗi` : undefined };
  if (!filled) return required ? { state: "need", text: "Chưa điền" } : { state: "empty" };
  if (warnings.length) return { state: "warn", text: `${warnings.length} cảnh báo` };
  return { state: "ok" };
}

export function StateChip({ state, text }: { state: SectionState; text?: string }) {
  const s = STATE[state];
  const I = s.icon;
  return <span className={cn("inline-flex h-[22px] shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium whitespace-nowrap", s.cls)} data-testid="section-state" data-state={state}><I size={16} aria-hidden />{text ?? s.label}</span>;
}

/** One section of an authoring page: number, title, where the reader sees it, and its label. `ai`: the AI filled it and nobody edited it yet, so "Ổn" reads "AI soạn, cậu xem lại". */
export function Section({ id, n, title, shows, state, ai, children, testid }: { id: string; n: number; title: string; shows: string; state: { state: SectionState; text?: string }; ai?: boolean; children: ReactNode; testid?: string }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className={cn("scroll-mt-4 rounded-card bg-card shadow-surface", state.state === "warn" && "ring-1 ring-warn-border", state.state === "need" && state.text !== "Chưa điền" && "ring-1 ring-bad-border")} data-testid={testid}>
      <header className="flex flex-wrap items-start gap-x-3 gap-y-2 px-4 pt-5 sm:px-6">
        <span aria-hidden className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">{n}</span>
        <div className="min-w-40 flex-1">
          <h2 id={`${id}-h`} className="text-base leading-6 font-semibold">{title}</h2>
          <p className="text-sm text-muted-foreground">{shows}</p>
        </div>
        <StateChip {...(ai && state.state === "ok" ? { state: "ai" as const } : state)} />
      </header>
      <div className="px-4 pt-4 pb-6 sm:px-6">{children}</div>
    </section>
  );
}

/** Label of a field, with an optional counter or note at the right. */
export function FieldLabel({ children, right, htmlFor, optional }: { children: ReactNode; right?: ReactNode; htmlFor?: string; optional?: boolean }) {
  return (
    <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium text-foreground">
      <label htmlFor={htmlFor}>{children}</label>
      {optional && <span className="font-normal text-muted-foreground">(không bắt buộc)</span>}
      <span className="flex-1" />
      {right && <span className="text-xs font-normal text-muted-foreground tabular-nums">{right}</span>}
    </div>
  );
}

/** A counter "12 / 80" that turns red past the limit. */
export const Count = ({ n, max }: { n: number; max: number }) => <span className={cn("num", n > max && "text-bad")}>{n} / {max}</span>;

/** The findings of a section, right under it (errors first). */
export function SectionIssues({ check, paths }: { check: CheckResult | null; paths: string[] }) {
  const { errors, warnings } = issuesFor(check, paths);
  if (!errors.length && !warnings.length) return null;
  return (
    <ul className="mt-3 flex flex-col gap-1.5" data-testid={`issues-${paths[0]}`}>
      {errors.map((i, n) => <li key={`e${n}`} role="alert" className="flex items-start gap-2 rounded-[10px] bg-bad-bg px-3 py-2 text-sm leading-5 text-bad"><AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0" /><span><b className="font-semibold">Lỗi:</b> {i.message}{i.hint ? ` ${i.hint}` : ""}</span></li>)}
      {warnings.map((i, n) => {
        const other = i.similar?.[0]?.id;
        return (
          <li key={`w${n}`} className="flex items-start gap-2 rounded-[10px] bg-warn-bg px-3 py-2 text-sm leading-5 text-foreground">
            <AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0 text-warn" />
            <span className="min-w-0 flex-1"><b className="font-semibold">Nên sửa:</b> {i.message}{i.hint ? ` ${i.hint}` : ""}</span>
            {other && <a href={`${i.code === "similar_skill" ? "/ai-hub" : "/knowledge"}/${other}`} target="_blank" rel="noreferrer" className="shrink-0 font-medium text-primary hover:underline">So sánh</a>}
          </li>
        );
      })}
    </ul>
  );
}

/** A list of one-line texts (sample prompts, stop conditions, what is new): a box per line, × to drop it, "Thêm" to add one. */
export function LineList({ value, onChange, max, placeholder, label, addLabel, marker, maxLen, testid }: { value: string[]; onChange: (v: string[]) => void; max: number; placeholder: string; label: string; addLabel: string; marker?: ReactNode; maxLen?: number; testid?: string }) {
  const rows = value.length ? value : [""];
  const set = (i: number, v: string) => onChange(rows.map((x, n) => (n === i ? v : x)));
  return (
    <div className="flex flex-col gap-2" data-testid={testid}>
      {rows.map((v, i) => (
        <div key={i} className="flex items-center gap-2">
          {marker && <span aria-hidden className="flex shrink-0 items-center">{marker}</span>}
          <Input aria-label={`${label} ${i + 1}`} placeholder={placeholder} value={v} maxLength={maxLen ? maxLen * 2 : undefined} onChange={(e) => set(i, e.target.value)} aria-invalid={maxLen ? v.length > maxLen : undefined} />
          <button type="button" aria-label={`Xoá ${label.toLowerCase()} ${i + 1}`} title="Xoá" onClick={() => onChange(rows.filter((_, n) => n !== i))} className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-bad-bg hover:text-bad"><X size={16} aria-hidden /></button>
        </div>
      ))}
      {rows.length < max && <button type="button" onClick={() => onChange([...rows, ""])} className="inline-flex min-h-8 w-fit cursor-pointer items-center gap-1 text-sm font-medium text-primary hover:underline"><Plus size={16} aria-hidden />{addLabel}</button>}
    </div>
  );
}

export interface TodoItem { state: SectionState; text: string; to: string }

/** Right rail: what is left before sending (from the check), the buttons, then a live preview of the reader's page, scaled to fit. */
export function Rail({ todo, actions, preview, previewWidth, previewLabel, hint, full: fullProp, onFull }: { todo: TodoItem[]; actions?: ReactNode; preview: ReactNode; previewWidth: number; previewLabel: string; hint?: ReactNode; /** The full-page preview, controlled by the page (so a top bar button can open it); without these the rail keeps its own state. */ full?: boolean; onFull?: (v: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.36);
  const [fullOwn, setFullOwn] = useState(false);
  const full = fullProp ?? fullOwn;
  const setFull = onFull ?? setFullOwn;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(Math.min(1, el.clientWidth / previewWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [previewWidth]);
  const blocking = todo.filter((t) => t.state === "need").length;
  return (
    <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-2 lg:max-h-[calc(100dvh-80px)] lg:overflow-y-auto" aria-label="Trước khi gửi duyệt">
      <section className="rounded-card bg-card p-5 shadow-surface" data-testid="todo">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold">Trước khi gửi duyệt</h2>
          <span className="flex-1" />
          <span className={cn("text-xs", blocking ? "text-bad" : "text-muted-foreground")}>{blocking ? `${blocking} việc bắt buộc` : "Không có lỗi chặn"}</span>
        </div>
        {todo.length > 0 ? (
          <ul className="mt-3 flex flex-col gap-0.5">
            {todo.map((t, n) => {
              const s = STATE[t.state];
              const I = s.icon;
              return (
                <li key={n}>
                  <a href={`#${t.to}`} onClick={(e) => { e.preventDefault(); document.getElementById(t.to)?.scrollIntoView({ behavior: "smooth", block: "start" }); }} className="flex items-start gap-2.5 rounded-[10px] px-2 py-1.5 text-sm leading-5 hover:bg-workspace">
                    <span aria-hidden className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full", s.cls)}><I size={16} /></span>
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t.text}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        ) : <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground"><Circle size={16} aria-hidden />Bấm "Kiểm tra" để xem việc còn lại.</p>}
        {hint && <div className="mt-3">{hint}</div>}
        {actions && <div className="mt-4 border-t border-border-soft pt-4">{actions}</div>}
      </section>
      <section className="rounded-card bg-card p-4 shadow-surface max-lg:hidden">
        <div className="flex items-center gap-2 px-1 pb-3">
          <h2 className="text-base font-semibold">Xem trước</h2>
          <span className="inline-flex items-center gap-1 text-xs text-ok"><span aria-hidden className="size-1.5 rounded-full bg-ok-dot" />cập nhật khi gõ</span>
          <span className="flex-1" />
          <Button variant="ghost" className="!min-h-7 !px-2 !text-xs" onClick={() => setFull(true)} data-testid="preview-full"><Expand size={16} aria-hidden />Toàn trang</Button>
        </div>
        <div ref={box} className="h-[420px] overflow-hidden rounded-[12px] border border-border-soft bg-workspace" data-testid="preview">
          <div aria-hidden className="pointer-events-none origin-top-left" style={{ width: previewWidth, transform: `scale(${scale})` }} inert>{preview}</div>
        </div>
        <p className="mt-2 px-1 text-xs text-muted-foreground">{previewLabel}</p>
      </section>
      {full && <Modal title="Xem trước" open onClose={() => setFull(false)} maxWidth="max-w-[1200px]"><div className="bg-workspace p-2" inert>{preview}</div></Modal>}
    </aside>
  );
}
