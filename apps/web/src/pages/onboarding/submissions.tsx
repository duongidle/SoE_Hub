import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { formatDateTime } from "@soe/shared";
import { Button } from "@/components/ui/form";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { notify } from "@/components/ui/toast";
import { api, qs } from "@/lib/api";
import { displayText } from "@/lib/datahub/cells";
import type { Column, Row } from "@/lib/datahub/types";
import { cn } from "@/lib/utils";
import { Pill } from "./common";

interface SubColumn {
  key: string;
  name: string;
  type: string;
  result_type: string | null;
  /** The value is already text (names of people, labels of linked rows, names of files). */
  as_text: boolean;
  display: Column["display"];
  precision: number | null;
  leader: boolean;
}
interface SubRow {
  id: string;
  created_at: string;
  updated_at: string;
  values: Record<string, unknown>;
}
interface SubForm {
  form_id: string;
  form_name: string;
  table_id: string;
  filler_column: string;
  reason: "missing_filler_column" | null;
  columns: SubColumn[];
  total: number;
  rows: SubRow[];
  next_cursor: string | null;
}
interface Submissions {
  plan_id: string;
  staff_id: string | null;
  forms: SubForm[];
}

const subsKey = (planId: string) => ["onb", "submissions", planId] as const;
const url = (planId: string, extra: Record<string, string | number | undefined> = {}) => `/onboarding/plans/${planId}/submissions${qs(extra)}`;

/**
 * The grid's own text for a cell (one formatter for numbers, dates, options: `displayText`). The server already turned people, linked rows and
 * files into text and options into their names, so those columns are drawn as text.
 */
function asColumn(c: SubColumn): Column {
  const type = c.as_text || c.type === "single_select" || c.type === "multi_select" ? "text" : c.type;
  return { id: c.key, key: c.key, name: c.name, type, config: { ...(c.result_type ? { result_type: c.result_type } : {}), ...(c.precision !== null ? { precision: c.precision } : {}) }, position: 0, required: false, unique: false, default_value: null, description: null, display: c.display ?? {}, version: 0, calc: null };
}
const NO_NAMES = { people: new Map<string, string>(), linked: new Map<string, string>() };
const LONG = new Set(["text", "long_text"]);

function Cell({ col, column, row }: { col: SubColumn; column: Column; row: SubRow }) {
  const v = row.values[col.key];
  const numeric = !col.as_text && ["number", "currency", "percent", "rating", "auto_number"].includes(col.result_type ?? col.type);
  // Answers keep their line breaks (the grid folds them into one line).
  const text = typeof v === "string" && LONG.has(col.result_type ?? col.type) ? v : displayText(column, { id: row.id, data: row.values } as Row, NO_NAMES);
  return <td className={cn("align-top", numeric ? "num whitespace-nowrap text-right" : "min-w-40 max-w-[28rem] whitespace-pre-wrap [overflow-wrap:anywhere]")}>{text}</td>;
}

/** One form: its rows in a read-only table (scrolls sideways on a narrow screen), newest first, "Xem thêm" for the next page. */
function FormSection({ planId, form }: { planId: string; form: SubForm }) {
  const [more, setMore] = useState<{ rows: SubRow[]; cursor: string | null }>({ rows: [], cursor: form.next_cursor });
  const [busy, setBusy] = useState(false);
  const rows = [...form.rows, ...more.rows];
  const columns = form.columns.map((c) => ({ c, column: asColumn(c) }));
  const loadMore = async () => {
    if (!more.cursor) return;
    setBusy(true);
    try {
      const r = await api<Submissions>("GET", url(planId, { form_id: form.form_id, cursor: more.cursor }));
      const next = r.forms[0];
      setMore((m) => ({ rows: [...m.rows, ...(next?.rows ?? [])], cursor: next?.next_cursor ?? null }));
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Không tải được bài nộp.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="rounded-card bg-card p-4 shadow-surface sm:p-5" data-testid="onb-sub-form">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="min-w-0 text-[15px] font-semibold [overflow-wrap:anywhere]">{form.form_name}</h3>
        <span className="num text-xs text-muted-foreground" data-testid="onb-sub-count">{form.total} bài</span>
      </div>
      {form.reason === "missing_filler_column" ? (
        <p className="mt-3 rounded-lg border border-border-soft bg-workspace px-3 py-4 text-sm text-muted-foreground">Bảng của form không có cột Người dùng "{form.filler_column}" nên không lọc được bài của nhân sự. Chủ form thêm câu ẩn "Người điền" vào form.</p>
      ) : rows.length === 0 ? (
        <p className="mt-3 rounded-lg border border-border-soft bg-workspace px-3 py-4 text-sm text-muted-foreground">Chưa có bài nộp.</p>
      ) : (
        <>
          <div className="contain-scroll mt-3 overflow-x-auto rounded-lg border border-border-soft">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="text-[13px] text-muted-foreground [&>th]:whitespace-nowrap [&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
                  <th>Thời gian nộp</th>
                  {columns.map(({ c }) => (
                    <th key={c.key} className={cn(c.leader && "bg-muted/60")}>
                      <span className="inline-flex items-center gap-1.5">{c.name}{c.leader && <Pill tone="ai">Leader</Pill>}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="[&>tr]:border-t [&>tr]:border-border-soft [&>tr>td]:px-3 [&>tr>td]:py-2">
                {rows.map((r) => (
                  <tr key={r.id} data-testid="onb-sub-row">
                    <td className="num whitespace-nowrap align-top text-muted-foreground">{formatDateTime(r.created_at)}</td>
                    {columns.map(({ c, column }) => <Cell key={c.key} col={c} column={column} row={r} />)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {more.cursor && (
            <div className="mt-3 flex items-center justify-between gap-3">
              <span className="num text-xs text-muted-foreground">Hiển thị {rows.length} / {form.total}</span>
              <Button variant="secondary" loading={busy} onClick={() => void loadMore()} data-testid="onb-sub-more">Xem thêm</Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** Tab "Bài nộp" of the staff page (design module9 7): the person's rows in the tables of the plan's forms, read only. */
export function SubmissionsTab({ planId }: { planId: string }) {
  const q = useQuery({ queryKey: subsKey(planId), queryFn: () => api<Submissions>("GET", url(planId)) });
  return (
    <div className="flex flex-col gap-4" data-testid="onb-submissions">
      <p className="text-sm text-muted-foreground">Bạn chỉ xem bài nộp ở đây. Nhận xét và chữa bài làm trong bảng của Leader.</p>
      {q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        : q.isLoading ? <div className="flex flex-col gap-4" aria-busy="true"><Skeleton className="h-40 w-full" /><Skeleton className="h-40 w-full" /><p className="sr-only">Đang tải...</p></div>
        : !q.data?.forms.length ? <EmptyState title="Chưa có bài nộp." hint="Lộ trình chưa có form nào gắn vào việc, hoặc chưa gắn cho nhân sự." />
        : q.data.forms.map((f) => <FormSection key={`${f.form_id}:${q.dataUpdatedAt}`} planId={planId} form={f} />)}
    </div>
  );
}
