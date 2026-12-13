// Pieces shared by the three tabs of the Responses step (summary, one question, one person): the shapes of the summary endpoints and small views.
import { formatDate, formatDateTime } from "@soe/shared";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface Opt { label: string; count: number; percent: number; correct?: boolean; respondents?: { row_id: string; name: string | null }[]; respondent_total?: number }
export interface QSum {
  question_id: string; label: string; input: string; index: number; section: string | null; answered: number;
  options?: Opt[]; number?: { avg: number; min: number; max: number }; latest?: string[]; correct_rate?: number | null; expected?: unknown;
}
export interface QuizSum { graded: number; pending: number; avg_score: number | null; max_score: number | null; pass_rate: number | null }
export interface Summary { total: number; today: number; last_at: string | null; question_count: number; quiz: QuizSum | null; questions: QSum[] }

export const fmtNum = (n: number) => new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 }).format(n);
export const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const optLetter = (i: number) => (i < 26 ? LETTERS[i]! : String(i + 1));
/** "Q07" padded to the digits of the total, so codes line up. */
export const codeOf = (index: number, total: number) => `Q${String(index).padStart(String(Math.max(total, 1)).length, "0")}`;
/** An unknown or missing name is an anonymous filler. */
export const nameOf = (n: string | null | undefined) => n || "Ẩn danh";
/** Green from 80%, amber below (text class, token colors; module 12 V1). */
export const rateTone = (p: number) => (p >= 80 ? "text-ok" : "text-warn");

export function showValue(v: unknown, input?: string): string {
  if (v === undefined || v === null || v === "") return "";
  if (input === "date" && typeof v === "string") return formatDate(v);
  if (input === "datetime" && typeof v === "string") return formatDateTime(v);
  return Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v);
}

/** The most chosen option of a question that has options (null when nobody answered). */
export function topOption(q: QSum): Opt | null {
  if (!q.options?.length) return null;
  const top = q.options.reduce((a, b) => (b.count > a.count ? b : a));
  return top.count > 0 ? top : null;
}

/** The small ring: one percentage in the middle, the arc in the tone of its meaning. */
export function Ring({ percent, tone, label }: { percent: number; tone: string; label?: ReactNode }) {
  const r = 34, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, percent));
  return (
    <div className="flex w-28 shrink-0 flex-col items-center gap-1.5 text-center">
      <div className="relative size-20">
        <svg viewBox="0 0 80 80" className="size-full -rotate-90" aria-hidden>
          <circle cx="40" cy="40" r={r} fill="none" strokeWidth="7" stroke="currentColor" className="text-muted" />
          <circle cx="40" cy="40" r={r} fill="none" strokeWidth="7" strokeLinecap="round" stroke="currentColor" className={tone} strokeDasharray={c} strokeDashoffset={c * (1 - p / 100)} />
        </svg>
        <span className="absolute inset-0 flex items-center justify-center text-sm font-semibold tabular-nums">{fmtNum(p)}%</span>
      </div>
      {label && <span className="line-clamp-2 text-xs text-muted-foreground">{label}</span>}
    </div>
  );
}

/** A horizontal bar of one option. A correct option (quiz) is green and carries a small tick. */
export function OptionBar({ label, count, percent, correct, dim, prefix }: { label: string; count: number; percent: number; correct?: boolean; dim?: boolean; prefix?: ReactNode }) {
  return (
    <div className={cn(dim && "text-muted-foreground")}>
      <div className="mb-1 flex items-start justify-between gap-3 text-[13px]">
        <span className="flex min-w-0 items-start gap-1.5">
          {prefix}
          <span className={cn("min-w-0 [overflow-wrap:anywhere]", !dim && "font-medium")}>{label}</span>
          {correct && <span title="Đáp án đúng" className="mt-px inline-flex shrink-0 items-center rounded-full bg-ok-bg px-2 py-0.5 text-[11px] font-medium text-ok">Đáp án</span>}
        </span>
        <span className="shrink-0 tabular-nums">{count} ({fmtNum(percent)}%)</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className={cn("h-full rounded-full", correct ? "bg-ok-dot" : "bg-primary")} style={{ width: `${Math.min(100, percent)}%` }} /></div>
    </div>
  );
}

/** Underlined tabs (the three views of the step). */
export function UnderTabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: string }[] }) {
  return (
    <div role="tablist" aria-label="Xem phản hồi" className="no-scrollbar flex gap-1 overflow-x-auto overflow-y-hidden border-b border-border px-2">
      {items.map((it) => (
        <button key={it.value} type="button" role="tab" aria-selected={value === it.value} data-testid={`resp-tab-${it.value}`} onClick={() => onChange(it.value)}
          className={cn("min-h-11 shrink-0 border-b-2 px-4 text-[13px] font-medium transition-colors sm:min-h-10", value === it.value ? "border-primary font-semibold text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
          {it.label}
        </button>
      ))}
    </div>
  );
}

export const GradeLink = ({ children }: { children: ReactNode }) => <Link to="/form/cham-bai" className="font-medium text-primary hover:underline">{children}</Link>;

export const smallBtn = "inline-flex min-h-11 items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-8";
