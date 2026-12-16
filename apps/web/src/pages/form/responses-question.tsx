// Responses, tab "Câu hỏi": one question at a time (picker grouped by part, ‹ n / total ›), its chart by kind, then who chose each option or every answer with its author.
import { useInfiniteQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button, Input, Select } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { ErrorState, NoAccessState } from "@/components/ui/states";
import { formatDate, formatDateTime } from "@soe/shared";
import { api, qs as qsOf } from "@/lib/api";
import { cn } from "@/lib/utils";
import { codeOf, colorOf, fmtNum, iconBtn, isNoAccess, kindLabel, nameOf, QuestionChart, showValue, type Opt, type QSum, type Summary } from "./responses-parts";

interface Answer { row_id: string; name: string | null; value: unknown; created_at: string }
type Detail = QSum & { total: number; answers?: Answer[]; next_cursor?: string | null };

const Chip = ({ children }: { children: React.ReactNode }) => <span className="inline-flex max-w-full items-center rounded-full border border-border bg-muted/50 px-2.5 py-0.5 text-xs font-medium"><span className="truncate">{children}</span></span>;
const Sub = ({ children }: { children: React.ReactNode }) => <h4 className="mb-2.5 mt-1 text-[14px] font-semibold">{children}</h4>;

function OptionRow({ o, i, quiz, hideZero, form }: { o: Opt; i: number; quiz: boolean; hideZero: boolean; form: string }) {
  if (hideZero && o.count === 0) return null;
  const dim = o.count === 0;
  const names = o.respondents ?? [];
  const more = (o.respondent_total ?? o.count) - names.length;
  return (
    <div className={cn("rounded-xl border bg-card p-3", quiz && o.correct ? "border-ok-border" : "border-border", dim && "opacity-60")} data-testid={`opt-${form}-${i}`}>
      <div className="flex items-start justify-between gap-3">
        <div className={cn("flex min-w-0 items-start gap-2 text-[14px]", !dim && "font-medium")}>
          <i aria-hidden className="mt-1 size-2.5 shrink-0 rounded-[3px]" style={{ background: colorOf(i) }} />
          <span className="min-w-0 [overflow-wrap:anywhere]">{o.label}</span>
        </div>
        <span className="flex shrink-0 items-center gap-2">
          {quiz && o.correct && <span className="text-xs font-medium text-ok">Đáp án đúng</span>}
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">{o.count} phản hồi · {fmtNum(o.percent)}%</span>
        </span>
      </div>
      {names.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-border-soft pt-2.5">
          <span className="text-xs text-muted-foreground">Người chọn:</span>
          {names.map((n) => <Chip key={n.row_id}>{nameOf(n.name)}</Chip>)}
          {more > 0 && <span className="text-xs tabular-nums text-muted-foreground">+{more} người</span>}
        </div>
      )}
    </div>
  );
}

/** Reads one question; returns the first page (figures, options with respondents, or answers) and a "load more" for answers. */
function useQuestion(formId: string, q: QSum) {
  return useInfiniteQuery({
    queryKey: ["form-question", formId, q.question_id, q.answered],
    initialPageParam: "",
    queryFn: ({ pageParam }) => api<Detail>("GET", `/forms/${formId}/responses/questions/${q.question_id}${qsOf({ limit: 50, cursor: pageParam })}`),
    getNextPageParam: (l) => l.next_cursor ?? undefined,
  });
}

function QuestionBody({ formId, q, quiz, hideZero }: { formId: string; q: QSum; quiz: boolean; hideZero: boolean }) {
  const r = useQuestion(formId, q);
  if (r.error) return isNoAccess(r.error) ? <NoAccessState hint="Chỉ chủ form xem được câu trả lời." /> : <ErrorState error={r.error} onRetry={() => void r.refetch()} />;
  const first = r.data?.pages[0];
  if (!first) return <div className="flex flex-col gap-3" aria-busy="true" aria-label="Đang tải"><Skeleton className="h-32 w-full rounded-xl" /><Skeleton className="h-12 w-full rounded-xl" /><Skeleton className="h-12 w-full rounded-xl" /></div>;
  const det: QSum = { ...q, ...first };
  // Texts have no chart here: every answer is listed below.
  const chart = (det.answered > 0 || det.options) && !det.latest ? <QuestionChart q={det} quiz={quiz} big /> : null;
  if (first.options) {
    return (
      <div className="flex flex-col gap-2.5">
        {chart && <div className="mb-2">{chart}</div>}
        <Sub>Ai chọn gì</Sub>
        {first.options.map((o, i) => <OptionRow key={`${i}-${o.label}`} o={o} i={i} quiz={quiz} hideZero={hideZero} form={q.question_id} />)}
        {hideZero && first.options.every((o) => o.count === 0) && <p className="text-xs text-muted-foreground">Chưa có lựa chọn nào được chọn.</p>}
      </div>
    );
  }
  const rows = r.data!.pages.flatMap((p) => p.answers ?? []);
  return (
    <div className="flex flex-col gap-3">
      {chart && <div className="mb-2">{chart}</div>}
      <Sub>Câu trả lời</Sub>
      {rows.length === 0 ? <p className="text-xs text-muted-foreground">{det.yes_no && det.answered > 0 ? "Chưa ai tích ô này." : "Chưa có câu trả lời."}</p> : (
        <ul className="divide-y divide-border-soft overflow-hidden rounded-xl border border-border" data-testid="question-answers">
          {rows.map((a) => (
            <li key={a.row_id} className="px-4 py-2.5">
              <div className="text-[14px] [overflow-wrap:anywhere]">{showValue(a.value, q.input) || <span className="text-muted-foreground">Bỏ trống</span>}</div>
              <div className="mt-0.5 text-xs text-muted-foreground">{nameOf(a.name)} · {q.input === "date" ? formatDate(a.created_at) : formatDateTime(a.created_at)}</div>
            </li>
          ))}
        </ul>
      )}
      {r.hasNextPage && <div className="flex justify-center"><Button variant="secondary" onClick={() => void r.fetchNextPage()} disabled={r.isFetchingNextPage} data-testid="question-more">{r.isFetchingNextPage ? "Đang tải…" : "Tải thêm"}</Button></div>}
    </div>
  );
}

export function QuestionTab({ formId, sum, index, onIndex }: { formId: string; sum: Summary; index: number; onIndex: (n: number) => void }) {
  const qs = sum.questions;
  const total = sum.question_count || qs.length;
  const pos = Math.min(Math.max(qs.findIndex((x) => x.index === index), 0), qs.length - 1);
  const q = qs[pos]!;
  const quiz = !!sum.quiz;
  const [hideZero, setHideZero] = useState(false);
  const [edit, setNum] = useState<string | null>(null);
  const num = edit ?? String(pos + 1);
  const go = (p: number) => { const t = qs[Math.min(Math.max(p, 0), qs.length - 1)]; if (t) onIndex(t.index); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable], [role=listbox], [role=combobox], [aria-haspopup]")) return;
      e.preventDefault();
      go(pos + (e.key === "ArrowRight" ? 1 : -1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos, qs]);
  const short = (s: string) => (s.length > 90 ? `${s.slice(0, 90)}…` : s);
  /** Runs of consecutive questions of one part: a group in the picker. */
  const groups = useMemo(() => {
    const out: { s: string | null; q: QSum[] }[] = [];
    for (const x of qs) { const l = out[out.length - 1]; if (l && l.s === x.section) l.q.push(x); else out.push({ s: x.section, q: [x] }); }
    return out;
  }, [qs]);
  const optionOf = (x: QSum) => <option key={x.question_id} value={x.question_id}>{codeOf(x.index, total)}. {short(x.label)}</option>;

  return (
    <div className="flex flex-col gap-3" data-testid="resp-question">
      <div className="flex flex-wrap items-center gap-2 rounded-card bg-card p-3 shadow-surface">
        <Select value={q.question_id} onChange={(e) => { const t = qs.find((x) => x.question_id === e.target.value); if (t) onIndex(t.index); }} aria-label="Chọn câu hỏi" className="w-full min-w-0 sm:w-auto sm:flex-1" data-testid="question-pick">
          {groups.map((g, i) => (g.s ? <optgroup key={`${g.s}-${i}`} label={g.s}>{g.q.map(optionOf)}</optgroup> : g.q.map(optionOf)))}
        </Select>
        <div className="flex items-center gap-2">
          <button type="button" className={iconBtn} disabled={pos === 0} onClick={() => go(pos - 1)} aria-label="Câu trước" data-testid="question-prev"><ChevronLeft size={16} aria-hidden /></button>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Input className="w-14 text-center tabular-nums" inputMode="numeric" value={num} aria-label="Số câu" data-testid="question-num"
              onChange={(e) => setNum(e.target.value.replace(/\D/g, ""))} onBlur={() => setNum(null)}
              onKeyDown={(e) => { if (e.key === "Enter") { const n = Number(num); if (n >= 1) go(n - 1); setNum(null); } }} />
            <span className="tabular-nums">/ {qs.length}</span>
          </label>
          <button type="button" className={iconBtn} disabled={pos >= qs.length - 1} onClick={() => go(pos + 1)} aria-label="Câu sau" data-testid="question-next"><ChevronRight size={16} aria-hidden /></button>
        </div>
      </div>

      <section className="rounded-card bg-card shadow-surface" data-testid="question-card">
        <div className="flex flex-col gap-4 p-5 sm:p-8">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="shrink-0 rounded-md bg-primary-soft px-1.5 py-0.5 font-semibold tabular-nums text-primary">{codeOf(q.index, total)} / {total}</span>
            <span className="min-w-0 truncate">{kindLabel(q.input)}{q.section ? ` · ${q.section}` : ""}</span>
            {q.options && <Switch checked={hideZero} onChange={setHideZero} label="Ẩn lựa chọn 0%" className="ml-auto min-h-0 gap-2 py-0 sm:min-h-0" testid="hide-zero" />}
          </div>
          <div>
            <h3 className="text-lg font-semibold [overflow-wrap:anywhere]">{q.label}</h3>
            <p className="mt-1 text-xs tabular-nums text-muted-foreground">{q.answered} / {sum.total} người đã trả lời</p>
            {quiz && q.expected != null && !q.options && <p className="mt-1 text-xs font-medium text-ok">Đáp án đúng: {showValue(q.expected)}</p>}
          </div>
          <QuestionBody key={q.question_id} formId={formId} q={q} quiz={quiz} hideZero={hideZero} />
        </div>
      </section>
    </div>
  );
}
