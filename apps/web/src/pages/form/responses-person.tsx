// Responses, tab "Cá nhân": the list of submissions on the left (search, load more), one person's whole submission on the right, grouped by part (with right/wrong for a quiz).
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Check, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { fold } from "@/components/command-palette/match";
import { Badge } from "@/components/ui/badge";
import { Button, Input } from "@/components/ui/form";
import { Avatar } from "@/components/ui/person";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, FilteredEmptyState, NoAccessState } from "@/components/ui/states";
import { formatDateTime } from "@soe/shared";
import { apiList, api, qs as qsOf, type Page } from "@/lib/api";
import { lookupPeople } from "@/lib/datahub/api";
import { cn } from "@/lib/utils";
import { useRowTasks } from "@/pages/workhub/api";
import { STATUS_LABEL } from "@/pages/workhub/model";
import { codeOf, fmtNum, GradeLink, iconBtn, isNoAccess, nameOf, showValue } from "./responses-parts";

interface Row { row_id: string; created_at: string; created_by: string | null }
interface Item { question_id: string; index: number; section: string | null; label: string; input: string; value: unknown; correct?: boolean | null; points?: number; max?: number; expected?: unknown }
interface Person { row_id: string; name: string | null; created_at: string; quiz: { score: number; max: number; result: string | null; pending: boolean; attempt: number; graded_at: string | null } | null; items: Item[] }

const resultTone = (r: string | null) => (r === null ? "warn" : /^không/i.test(r) ? "bad" : /^đạt$/i.test(r) ? "ok" : "muted");
const taskTone = (s: string) => (s === "done" ? "ok" : s === "review" ? "warn" : "muted");
const SELECTS = new Set(["single_select", "multi_select"]);

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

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

/** A stored answer: options as ticked chips (like the filled form), the rest as text. */
function Value({ i }: { i: Item }) {
  const v = showValue(i.value, i.input);
  if (!v) return <span className="text-muted-foreground">Bỏ trống</span>;
  if (SELECTS.has(i.input)) {
    const picks = Array.isArray(i.value) ? i.value.map(String) : [v];
    return <span className="flex flex-wrap gap-1.5">{picks.map((p, k) => <span key={k} className="inline-flex items-center gap-1 rounded-full border border-primary-border bg-primary-soft px-2.5 py-0.5 text-[13px] text-primary"><Check size={14} aria-hidden />{p}</span>)}</span>;
  }
  return <>{v}</>;
}

function ListSkeleton() {
  return <div className="flex flex-col gap-1 p-2" aria-busy="true" aria-label="Đang tải">{Array.from({ length: 6 }, (_, i) => <div key={i} className="flex items-center gap-2.5 px-2 py-2"><Skeleton className="size-7 rounded-full" /><div className="flex flex-1 flex-col gap-1.5"><Skeleton className="h-3 w-3/5" /><Skeleton className="h-2.5 w-2/5" /></div></div>)}</div>;
}
function DetailSkeleton() {
  return <div className="flex flex-col gap-3" aria-busy="true" aria-label="Đang tải"><Skeleton className="h-20 w-full rounded-card" /><Skeleton className="h-28 w-full rounded-card" /><Skeleton className="h-28 w-full rounded-card" /></div>;
}

export function PersonTab({ formId, total, questionCount, tableId, hasTasks }: { formId: string; total: number; questionCount: number; tableId?: string | null; hasTasks?: boolean }) {
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim(), 350);
  const list = useInfiniteQuery({
    queryKey: ["form-responses", formId, "people", term],
    initialPageParam: "",
    queryFn: ({ pageParam }): Promise<Page<Row>> => apiList<Row>(`/forms/${formId}/responses${qsOf({ limit: 50, cursor: pageParam, search: term || undefined })}`),
    getNextPageParam: (l) => l.next_cursor ?? undefined,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const listTotal = list.data?.pages[0]?.total ?? (term ? rows.length : total);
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
  const itemTerm = filter.id === cur?.row_id ? filter.text : "";
  const setItemTerm = (text: string) => setFilter({ id: cur?.row_id ?? "", text });
  const d = detail.data;
  const quiz = !!d?.quiz;
  const wrong = d ? d.items.filter((i) => i.correct === false).length : 0;
  const shown = useMemo(() => {
    if (!d) return [];
    const t = fold(itemTerm.trim());
    return d.items.filter((i) => (only === "all" || i.correct === false) && (!t || fold(i.label).includes(t) || fold(showValue(i.value, i.input)).includes(t) || codeOf(i.index, questionCount).toLowerCase() === itemTerm.trim().toLowerCase()));
  }, [d, only, itemTerm, questionCount]);
  /** Runs of consecutive answers of one part, each under its part's title. */
  const runs = useMemo(() => {
    const out: { s: string | null; i: Item[] }[] = [];
    for (const i of shown) { const l = out[out.length - 1]; if (l && l.s === i.section) l.i.push(i); else out.push({ s: i.section, i: [i] }); }
    return out;
  }, [shown]);

  if (list.error) return isNoAccess(list.error) ? <NoAccessState hint="Chỉ chủ form xem được từng phản hồi." /> : <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  const curName = cur ? nameFor(cur) : "";

  const aside = (
    <aside className="flex max-h-80 flex-col rounded-card bg-card shadow-surface lg:sticky lg:top-0 lg:max-h-[640px]" aria-label="Danh sách phản hồi" data-testid="person-list">
      <div className="relative p-3">
        <Search size={14} aria-hidden className="pointer-events-none absolute left-5.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-8" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm trong câu trả lời" aria-label="Tìm phản hồi" data-testid="person-search" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
        {list.isLoading ? <ListSkeleton /> : rows.length === 0 ? <p className="px-3 py-4 text-xs text-muted-foreground">{term ? "Không có phản hồi nào khớp." : "Chưa có phản hồi."}</p> : rows.map((r) => {
          const on = r.row_id === cur?.row_id;
          const nm = nameFor(r);
          return (
            <button key={r.row_id} type="button" onClick={() => setRowId(r.row_id)} aria-current={on} data-testid="person-row"
              className={cn("flex min-h-11 w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left", on ? "bg-primary-soft" : "hover:bg-muted")}>
              <Avatar name={nm === "Ẩn danh" ? "?" : nm} className="size-7" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13px] font-medium">{nm}</span>
                <span className="text-xs tabular-nums text-muted-foreground">{formatDateTime(r.created_at)}</span>
              </span>
            </button>
          );
        })}
      </div>
      {list.hasNextPage && (
        <div className="border-t border-border-soft p-2.5">
          <Button variant="secondary" className="w-full" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} data-testid="person-more">{list.isFetchingNextPage ? "Đang tải…" : `Tải thêm người (còn ${Math.max(0, listTotal - rows.length)})`}</Button>
        </div>
      )}
    </aside>
  );

  let right: React.ReactNode;
  if (list.isLoading) right = <DetailSkeleton />;
  else if (!cur) right = term ? <FilteredEmptyState onClear={() => setSearch("")} title="Không có phản hồi nào khớp" hint="Thử từ khác, hoặc xoá ô tìm." /> : <EmptyState title="Chưa có phản hồi" />;
  else {
    const head = (
      <div className="flex flex-col gap-3 rounded-card bg-card p-4 shadow-surface sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <Avatar name={curName === "Ẩn danh" ? "?" : curName} size="md" className="size-10" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <h3 className="truncate text-base font-semibold" data-testid="person-name">{curName}</h3>
            <span className="text-xs text-muted-foreground">Nộp lúc <span className="font-medium tabular-nums text-foreground">{formatDateTime(cur.created_at)}</span>{d?.quiz && <> · Lần làm <span className="font-medium tabular-nums text-foreground">{d.quiz.attempt}</span></>}</span>
            {hasTasks && tableId && <ResponseTask tableId={tableId} rowId={cur.row_id} />}
          </div>
          {d && (
            <div className="relative w-full sm:w-60">
              <Search size={14} aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-8" value={itemTerm} onChange={(e) => setItemTerm(e.target.value)} placeholder={`Lọc câu hỏi của ${nameOf(d.name)}`} aria-label="Lọc câu hỏi" />
            </div>
          )}
          <div className="flex items-center gap-2">
            <button type="button" className={iconBtn} disabled={pos === 0} onClick={() => setRowId(rows[pos - 1]!.row_id)} aria-label="Người trước" data-testid="person-prev"><ChevronLeft size={16} aria-hidden /></button>
            <span className="min-w-14 text-center text-[13px] font-medium tabular-nums" data-testid="person-pos">{pos + 1} / {Math.max(listTotal, rows.length)}</span>
            <button type="button" className={iconBtn} disabled={pos + 1 >= Math.max(listTotal, rows.length)} onClick={() => void next()} aria-label="Người sau" data-testid="person-next"><ChevronRight size={16} aria-hidden /></button>
          </div>
        </div>
        {d?.quiz && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-soft pt-3">
            <span className="inline-flex items-center gap-3" data-testid="person-score">
              <span className="text-xs text-muted-foreground">Tổng điểm</span>
              <span className="text-xl font-semibold tabular-nums">{fmtNum(d.quiz.score)}<span className="text-[13px] font-medium text-muted-foreground"> / {fmtNum(d.quiz.max)}</span></span>
              <Badge tone={resultTone(d.quiz.result)}>{d.quiz.result ?? "Chờ chấm"}</Badge>
            </span>
            <Segmented label="Lọc câu" role="radio" value={only} onChange={setOnly} items={[{ value: "all", label: `Tất cả câu (${d.items.length})`, testid: "person-filter-all" }, { value: "wrong", label: `Chỉ câu sai (${wrong})`, testid: "person-filter-wrong" }]} />
          </div>
        )}
      </div>
    );
    let items: React.ReactNode;
    if (detail.error) items = isNoAccess(detail.error) ? <NoAccessState hint="Chỉ chủ form xem được từng phản hồi." /> : <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />;
    else if (!d) items = <DetailSkeleton />;
    else if (shown.length === 0) items = only === "wrong" && !itemTerm.trim() ? <EmptyState title="Không có câu sai" hint="Phản hồi này đúng hết các câu có đáp án." /> : <FilteredEmptyState onClear={() => { setOnly("all"); setItemTerm(""); }} title="Không có câu nào khớp" />;
    else items = (
      <div className="flex flex-col gap-3">
        {d.quiz?.pending && <p className="text-xs text-warn">Bài này còn câu chờ chấm. <GradeLink>Mở Chấm bài</GradeLink></p>}
        {runs.map((g, k) => (
          <div key={`${g.s ?? ""}-${k}`} className="flex flex-col gap-2">
            {g.s && <h4 className="mt-2 px-1 text-[13px] font-semibold [overflow-wrap:anywhere]">{g.s}</h4>}
            <div className="divide-y divide-border-soft overflow-hidden rounded-card bg-card shadow-surface">
              {g.i.map((i) => {
                const state = !quiz ? null : i.correct === true ? "ok" : i.correct === false ? "bad" : (i.max ?? 0) > 0 ? "warn" : null;
                return (
                  <article key={i.question_id} data-testid="person-item"
                    className={cn("px-4 py-3.5 sm:px-5", state && "border-l-2", state === "ok" && "border-l-ok-dot", state === "bad" && "border-l-bad-dot", state === "warn" && "border-l-warn-dot")}>
                    <div className="flex items-start gap-2">
                      <span className="mt-px shrink-0 text-xs font-semibold tabular-nums text-muted-foreground">{codeOf(i.index, questionCount)}</span>
                      <p className="min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]">{i.label}</p>
                      {state && <Badge tone={state}>{state === "ok" ? "Đúng" : state === "bad" ? "Sai" : "Chờ chấm"}</Badge>}
                    </div>
                    <div className={cn("mt-2 text-[13px] [overflow-wrap:anywhere]", !(SELECTS.has(i.input) && showValue(i.value, i.input)) && "rounded-lg bg-muted/50 px-3 py-2")}><Value i={i} /></div>
                    {state === "bad" && i.expected != null && <p className="mt-1.5 text-xs text-muted-foreground">Đáp án đúng: <span className="font-medium text-ok">{showValue(i.expected)}</span></p>}
                    {state === "warn" && <p className="mt-1.5 text-xs"><GradeLink>Chấm câu này</GradeLink></p>}
                  </article>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    );
    right = <div className="flex min-w-0 flex-col gap-3">{head}{items}</div>;
  }

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[300px_minmax(0,1fr)]" data-testid="resp-person">
      {aside}
      {right}
    </div>
  );
}
