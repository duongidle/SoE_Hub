// Responses, tab "Cá nhân": one person's whole submission, question by question (with right/wrong for a quiz).
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/form";
import { ErrorState, FilteredEmptyState } from "@/components/ui/states";
import { formatDateTime } from "@soe/shared";
import { api, apiList, qs as qsOf, type Page } from "@/lib/api";
import { lookupPeople } from "@/lib/datahub/api";
import { cn } from "@/lib/utils";
import { useRowTasks } from "@/pages/workhub/api";
import { STATUS_LABEL } from "@/pages/workhub/model";
import { codeOf, fmtNum, GradeLink, nameOf, showValue, smallBtn } from "./responses-parts";

interface Row { row_id: string; created_at: string; created_by: string | null }
interface Item { question_id: string; index: number; section: string | null; label: string; input: string; value: unknown; correct?: boolean | null; points?: number; max?: number; expected?: unknown }
interface Person { row_id: string; name: string | null; created_at: string; quiz: { score: number; max: number; result: string | null; pending: boolean; attempt: number; graded_at: string | null } | null; items: Item[] }

const resultTone = (r: string | null) => (r === null ? "warn" : /^không/i.test(r) ? "bad" : /^đạt$/i.test(r) ? "ok" : "muted");

const taskTone = (s: string) => (s === "done" ? "ok" : s === "review" ? "warn" : "muted");

/** The task this response made (form option "Mỗi phiếu gửi tạo một việc"): its name and state, read from the tasks stuck to the response row. */
function ResponseTask({ tableId, rowId }: { tableId: string; rowId: string }) {
  const q = useRowTasks(tableId, rowId);
  if (q.rows.length === 0) return null;
  return (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" aria-label="Việc của phiếu này" data-testid="person-task">
      {q.rows.map((t) => <li key={t.id} className="flex min-w-0 items-center gap-1.5"><span className="truncate font-medium text-foreground" title={t.name}>{t.name}</span><Badge tone={taskTone(t.status)}>{STATUS_LABEL[t.status] ?? t.status}</Badge></li>)}
    </ul>
  );
}

export function PersonTab({ formId, total, questionCount, tableId, hasTasks }: { formId: string; total: number; questionCount: number; tableId?: string | null; hasTasks?: boolean }) {
  const list = useInfiniteQuery({
    queryKey: ["form-responses", formId, "people"],
    initialPageParam: "",
    queryFn: ({ pageParam }): Promise<Page<Row>> => apiList<Row>(`/forms/${formId}/responses${qsOf({ limit: 50, cursor: pageParam })}`),
    getNextPageParam: (l) => l.next_cursor ?? undefined,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const ids = useMemo(() => [...new Set(rows.map((r) => r.created_by).filter((x): x is string => !!x))].sort(), [rows]);
  const people = useQuery({
    queryKey: ["form-respondents", ids.join(",")],
    queryFn: async () => { const m = new Map<string, string>(); for (let i = 0; i < ids.length; i += 40) for (const p of await lookupPeople({ ids: ids.slice(i, i + 40) })) m.set(p.id, p.full_name); return m; },
    enabled: ids.length > 0,
  });
  const nameFor = (r: Row) => (r.created_by ? people.data?.get(r.created_by) ?? "Người điền" : "Ẩn danh");
  const [rowId, setRowId] = useState<string | null>(null);
  const pos = Math.max(0, rows.findIndex((r) => r.row_id === rowId));
  const cur = rows[pos];
  const next = async () => {
    if (pos + 1 < rows.length) setRowId(rows[pos + 1]!.row_id);
    else if (list.hasNextPage) { const r = await list.fetchNextPage(); const all = r.data?.pages.flatMap((p) => p.data) ?? []; if (all[pos + 1]) setRowId(all[pos + 1]!.row_id); }
  };

  const detail = useQuery({ queryKey: ["form-response", formId, cur?.row_id], queryFn: () => api<Person>("GET", `/forms/${formId}/responses/${cur!.row_id}`), enabled: !!cur });
  const [only, setOnly] = useState<"all" | "wrong">("all");
  const [filter, setFilter] = useState({ id: "", text: "" });
  const term = filter.id === cur?.row_id ? filter.text : "";
  const setTerm = (text: string) => setFilter({ id: cur?.row_id ?? "", text });
  const d = detail.data;
  const quiz = !!d?.quiz;
  const wrong = d ? d.items.filter((i) => i.correct === false).length : 0;
  const shown = useMemo(() => {
    if (!d) return [];
    const t = term.trim().toLowerCase();
    return d.items.filter((i) => (only === "all" || i.correct === false) && (!t || i.label.toLowerCase().includes(t) || showValue(i.value, i.input).toLowerCase().includes(t) || codeOf(i.index, questionCount).toLowerCase() === t));
  }, [d, only, term, questionCount]);
  const grandTotal = Math.max(total, rows.length);

  if (list.error) return <ErrorState error={list.error} />;
  if (!cur) return <p className="text-xs text-muted-foreground">Đang tải…</p>;
  const more = list.hasNextPage;
  return (
    <div className="flex flex-col gap-3" data-testid="resp-person">
      <div className="flex flex-col gap-3 rounded-card border border-border bg-card p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex w-full items-center gap-2 sm:w-auto sm:min-w-72">
            <Select value={cur.row_id} onChange={(e) => { if (e.target.value === "__more") void list.fetchNextPage(); else setRowId(e.target.value); }} aria-label="Chọn người điền" className="min-w-0 flex-1" data-testid="person-pick">
              {rows.map((r, i) => <option key={r.row_id} value={r.row_id}>{i + 1} / {grandTotal} · {nameFor(r)}</option>)}
              {more && <option value="__more">Tải thêm người (còn {grandTotal - rows.length})</option>}
            </Select>
            <button type="button" className={smallBtn} disabled={pos === 0} onClick={() => setRowId(rows[pos - 1]!.row_id)} aria-label="Người trước" data-testid="person-prev"><ChevronLeft size={14} aria-hidden /></button>
            <button type="button" className={smallBtn} disabled={pos + 1 >= grandTotal} onClick={() => void next()} aria-label="Người sau" data-testid="person-next"><ChevronRight size={14} aria-hidden /></button>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>Nộp lúc <span className="font-medium text-foreground tabular-nums">{formatDateTime(cur.created_at)}</span></span>
            {hasTasks && tableId && <ResponseTask tableId={tableId} rowId={cur.row_id} />}
            {d?.quiz && (
              <>
                <span>Lần làm <span className="font-medium text-foreground tabular-nums">{d.quiz.attempt}</span></span>
                <span className="inline-flex items-center gap-2 rounded-lg bg-muted px-3 py-1.5" data-testid="person-score">
                  <span className="text-[15px] font-semibold tabular-nums text-foreground">{fmtNum(d.quiz.score)}<span className="text-xs font-medium text-muted-foreground"> / {fmtNum(d.quiz.max)}</span></span>
                  <Badge tone={resultTone(d.quiz.result)}>{d.quiz.result ?? "Chờ chấm"}</Badge>
                </span>
              </>
            )}
          </div>
        </div>
        {d && (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            {quiz && (
              <div role="radiogroup" aria-label="Lọc câu" className="inline-flex gap-1">
                {([["all", `Tất cả câu (${d.items.length})`], ["wrong", `Chỉ câu sai (${wrong})`]] as const).map(([v, l]) => (
                  <button key={v} type="button" role="radio" aria-checked={only === v} onClick={() => setOnly(v)} data-testid={`person-filter-${v}`}
                    className={cn("min-h-11 rounded-full border px-3 text-xs font-medium sm:min-h-8", only === v ? "border-primary-border bg-primary-soft text-primary" : "border-border text-muted-foreground hover:bg-muted")}>{l}</button>
                ))}
              </div>
            )}
            <Input className="ml-auto w-full sm:w-64" value={term} onChange={(e) => setTerm(e.target.value)} placeholder={`Lọc câu hỏi của ${nameOf(d.name)}`} aria-label="Lọc câu hỏi" />
          </div>
        )}
      </div>

      {detail.error ? <ErrorState error={detail.error} /> : !d ? <p className="text-xs text-muted-foreground">Đang tải…</p> : shown.length === 0 ? <FilteredEmptyState onClear={() => { setOnly("all"); setTerm(""); }} /> : (
        <div className="flex flex-col gap-2.5">
          {d.quiz?.pending && <p className="text-xs text-warn">Bài này còn câu chờ chấm. <GradeLink>Mở Chấm bài</GradeLink></p>}
          {shown.map((i) => {
            const v = showValue(i.value, i.input);
            const state = !quiz ? null : i.correct === true ? "ok" : i.correct === false ? "bad" : (i.max ?? 0) > 0 ? "warn" : null;
            return (
              <article key={i.question_id} data-testid="person-item"
                className={cn("rounded-card border border-border bg-card px-4 py-3 sm:px-5", state && "border-l-2", state === "ok" && "border-l-ok-dot", state === "bad" && "border-l-bad-dot", state === "warn" && "border-l-warn-dot")}>
                <div className="flex items-start justify-between gap-3">
                  <span className="text-xs font-medium text-muted-foreground"><span className="tabular-nums text-primary">{codeOf(i.index, questionCount)}</span>{i.section ? ` · ${i.section}` : ""}</span>
                  {state && <Badge tone={state}>{state === "ok" ? "Đúng" : state === "bad" ? "Sai" : "Chờ chấm"}</Badge>}
                </div>
                <p className="mt-1 text-sm font-medium [overflow-wrap:anywhere]">{i.label}</p>
                <div className="mt-2 rounded-lg bg-muted/50 px-3 py-2 text-[13px] [overflow-wrap:anywhere]">{v || <span className="text-muted-foreground">Bỏ trống</span>}</div>
                {state === "bad" && i.expected != null && <p className="mt-1.5 text-xs text-muted-foreground">Đáp án đúng: <span className="font-medium text-ok">{showValue(i.expected)}</span></p>}
                {state === "warn" && <p className="mt-1.5 text-xs"><GradeLink>Chấm câu này</GradeLink></p>}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
