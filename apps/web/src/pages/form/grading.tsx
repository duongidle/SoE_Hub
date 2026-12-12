// The grading screen and "my quiz results" (design module7 6.2, 6.4, 14).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Check, ChevronRight, CircleCheck, Clock, ExternalLink, FileText, SkipForward, Star, Table2, X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Drawer } from "@/components/ui/drawer";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass, ErrorText, Input, PageTitle, Select, Textarea } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { formatValue } from "@/lib/dashboard/format";
import { initialsOf } from "@/lib/people";
import type { Rubric } from "./model";

interface Links { owner: boolean; table_id: string | null; datahub_id: string | null }
interface Item extends Links { response_id: string; form_id: string; form_name: string; user_name: string | null; attempt: number; result: string | null; score: number; max: number; submitted_at: string }
interface GItem { question_id: string; label: string; input: string; manual: boolean; graded: boolean; max: number; points: number; answer: unknown; expected: unknown; correct: boolean | null; comment: string | null; criteria: Record<string, number> | null; rubric: Rubric[] | null }
interface Detail extends Item { items: GItem[]; comment: string | null; pending: boolean }
const show = (v: unknown): string => (v === undefined || v === null || v === "" ? "(trống)" : Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v));
/** Result chip by meaning: pass = green, fail = red, waiting = amber (design module12, color by meaning). */
const resultTone = (r: string | null) => (r === null ? "warn" : /^không/i.test(r) ? "bad" : /^đạt$/i.test(r) ? "ok" : "muted") as "warn" | "bad" | "ok" | "muted";
const ResultChip = ({ result }: { result: string | null }) => <Badge tone={resultTone(result)} className="shrink-0">{result ?? "Chờ chấm"}</Badge>;
/** True from 1024px: the grading page keeps list and answer side by side; narrower, one answer opens in a drawer. */
const wideQuery = "(min-width: 1024px)";
const useWide = () => useSyncExternalStore((cb) => { const m = window.matchMedia(wideQuery); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); }, () => window.matchMedia(wideQuery).matches, () => true);
const initials = (n: string | null) => initialsOf(n ?? "") || "?";
/** Numbers of this page as the rest of the app shows them: vi-VN, comma decimal, at most 2 decimals. */
const num = (v: number) => formatValue(v, null);
const param = (k: string) => new URLSearchParams(window.location.search).get(k);

function GradeForm({ detail, next, skip, onDone }: { detail: Detail; next: () => void; skip: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const [pts, setPts] = useState<Record<string, string>>(() => Object.fromEntries(detail.items.filter((i) => i.manual).map((i) => [i.question_id, i.graded ? String(i.points) : ""])));
  const [crit, setCrit] = useState<Record<string, Record<string, string>>>(() => Object.fromEntries(detail.items.filter((i) => i.manual && i.rubric?.length).map((i) => [i.question_id, Object.fromEntries(Object.entries(i.criteria ?? {}).map(([k, v]) => [k, String(v)]))])));
  const [cm, setCm] = useState<Record<string, string>>(() => Object.fromEntries(detail.items.map((i) => [i.question_id, i.comment ?? ""])));
  const [total, setTotal] = useState(detail.comment ?? "");
  const submit = useMutation({
    mutationFn: () => {
      const items = detail.items.filter((i) => i.manual).flatMap((i): { question_id: string; points?: number; criteria?: Record<string, number>; comment?: string }[] => {
        const comment = cm[i.question_id] || undefined;
        if (i.rubric?.length) {
          const c = crit[i.question_id] ?? {};
          const filled = Object.fromEntries(Object.entries(c).filter(([, v]) => v !== "").map(([k, v]) => [k, Number(v)]));
          return Object.keys(filled).length ? [{ question_id: i.question_id, criteria: filled, comment }] : [];
        }
        const p = pts[i.question_id];
        return p === "" || p === undefined ? [] : [{ question_id: i.question_id, points: Number(p), comment }];
      });
      return api("POST", `/grading/${detail.response_id}`, { items, comment: total || undefined });
    },
    onSuccess: () => { notify.ok("Đã lưu điểm"); void qc.invalidateQueries({ queryKey: ["grading"] }); onDone(); next(); },
  });
  const manualN = detail.items.filter((i) => i.manual).length;
  return (
    <div className="flex min-h-0 flex-col" data-testid="grade-form" onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") submit.mutate(); }}>
      <div className="flex flex-col gap-3 border-b border-border-soft px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold [overflow-wrap:anywhere]">{detail.form_name}</h2>
            <p className="mt-0.5 text-sm text-muted-foreground"><span className="font-medium text-foreground">{detail.user_name ?? "Người làm bài"}</span> · lần {detail.attempt} · {formatWhen(detail.submitted_at)}</p>
          </div>
          {(detail.owner || (detail.table_id && detail.datahub_id)) && (
            <div className="flex flex-wrap items-center gap-2">
              {detail.owner && <Link to="/form/$id" params={{ id: detail.form_id }} className={buttonClass({ variant: "secondary" })} data-testid="grade-open-form"><ExternalLink size={14} aria-hidden />Mở form</Link>}
              {detail.table_id && detail.datahub_id && <Link to="/datahub/bang/$tableId" params={{ tableId: detail.table_id }} className={buttonClass({ variant: "secondary" })} data-testid="grade-open-table"><Table2 size={14} aria-hidden />Mở bảng</Link>}
            </div>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-3 px-5 py-4">
        {detail.items.map((i, n) => (
          <section key={i.question_id} className={"flex flex-col gap-2.5 rounded-card border p-4 " + (i.manual ? "border-border bg-card" : "border-border-soft bg-muted/40")} data-testid="grade-item" data-question={i.question_id}>
            <div className="flex items-baseline justify-between gap-3">
              <p className="min-w-0 font-medium [overflow-wrap:anywhere]"><span className="mr-2 text-xs font-semibold text-primary">Câu {n + 1}</span>{i.label || i.question_id}</p>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{i.manual ? `tối đa ${i.max}` : `${i.points}/${i.max}`}</span>
            </div>
            <p className="whitespace-pre-line rounded-control border border-border-soft bg-background px-3 py-2 text-sm [overflow-wrap:anywhere]" data-testid="grade-answer">{show(i.answer)}</p>
            {!i.manual && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                {i.correct === true ? <Check size={13} className="text-ok" aria-hidden /> : i.correct === false ? <X size={13} className="text-bad" aria-hidden /> : null}
                Tự động chấm{i.expected !== undefined && i.expected !== null ? ` · đáp án đúng: ${show(i.expected)}` : ""}
              </p>
            )}
            {i.manual && (i.rubric?.length ? (
              <div className="flex flex-col divide-y divide-border-soft rounded-control border border-border-soft">
                {i.rubric.map((r) => (
                  <label key={r.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="min-w-0 text-sm"><span className="font-medium">{r.label || r.id}</span><span className="ml-2 text-xs text-muted-foreground">{r.min}–{r.max} · trọng số {r.weight}{r.floor !== undefined ? ` · sàn ${r.floor}` : ""}</span></span>
                    <Input type="number" min={r.min} max={r.max} value={crit[i.question_id]?.[r.id] ?? ""} onChange={(e) => setCrit({ ...crit, [i.question_id]: { ...(crit[i.question_id] ?? {}), [r.id]: e.target.value } })} className="w-20 shrink-0 text-right" data-testid={`crit-${r.id}`} aria-label={r.label || r.id} />
                  </label>
                ))}
              </div>
            ) : (
              <label className="flex items-center gap-2 text-sm"><span className="font-medium">Điểm</span><Input type="number" min={0} max={i.max} step="any" value={pts[i.question_id] ?? ""} onChange={(e) => setPts({ ...pts, [i.question_id]: e.target.value })} className="w-24 text-right" data-testid="grade-points" /><span className="tabular-nums text-muted-foreground">/ {i.max}</span></label>
            ))}
            {i.manual && <Textarea rows={2} value={cm[i.question_id] ?? ""} onChange={(e) => setCm({ ...cm, [i.question_id]: e.target.value })} placeholder="Nhận xét cho câu này" aria-label={`Nhận xét câu ${n + 1}`} />}
          </section>
        ))}
        <Textarea rows={2} value={total} onChange={(e) => setTotal(e.target.value)} placeholder="Nhận xét chung" aria-label="Nhận xét chung" />
        <ErrorText error={submit.error} />
      </div>
      <div className="sticky bottom-0 mt-auto flex flex-wrap items-center justify-between gap-3 rounded-b-card border-t border-border bg-card/95 px-5 py-3 backdrop-blur">
        <p className="flex items-baseline gap-2 text-sm text-muted-foreground">Tổng điểm<span className="text-lg font-semibold tabular-nums text-foreground" data-testid="grade-total">{detail.score}/{detail.max}</span><ResultChip result={detail.result} /></p>
        <div className="flex items-center gap-2">
          {manualN > 0 && <Button variant="secondary" onClick={skip} data-testid="grade-skip"><SkipForward size={14} aria-hidden />Bài tiếp</Button>}
          <Button onClick={() => submit.mutate()} loading={submit.isPending} data-testid="grade-submit">Lưu điểm</Button>
        </div>
      </div>
    </div>
  );
}

export function GradingPage() {
  const [status, setStatus] = useState<"pending" | "all">("pending");
  const [formId, setFormId] = useState("");
  const [cur, setCur] = useState<string | null>(param("response"));
  const list = useQuery({ queryKey: ["grading", status], queryFn: () => api<Item[]>("GET", `/grading?status=${status}`) });
  const all = list.data ?? [];
  const forms = [...new Map(all.map((i) => [i.form_id, i.form_name])).entries()];
  const items = formId ? all.filter((i) => i.form_id === formId) : all;
  const detail = useQuery({ queryKey: ["grading-detail", cur], queryFn: () => api<Detail>("GET", `/grading/${cur}`), enabled: !!cur });
  const idx = items.findIndex((i) => i.response_id === cur);
  const go = (d: number) => { const n = items[idx + d]; if (n) setCur(n.response_id); };
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.altKey && e.key === "ArrowDown") { e.preventDefault(); go(1); } else if (e.altKey && e.key === "ArrowUp") { e.preventDefault(); go(-1); } };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });
  // After a save, go to the next waiting answer (the list is reloaded; the saved one is gone from it when it is no longer pending).
  const afterSave = () => { const n = items[idx + 1] ?? items[idx - 1] ?? null; setCur(n && n.response_id !== cur ? n.response_id : null); };
  const skip = () => { const n = items[idx + 1] ?? items[0]; if (n && n.response_id !== cur) setCur(n.response_id); };
  const wide = useWide();
  const pendingN = status === "pending" ? all.length : null;
  const panel = !cur ? <div className="flex h-full min-h-60 items-center justify-center p-6 text-sm text-muted-foreground">Chọn một bài ở danh sách để chấm.</div> : detail.error ? <div className="p-5"><ErrorState error={detail.error} /></div> : detail.data ? <GradeForm key={detail.data.response_id + detail.dataUpdatedAt} detail={detail.data} next={afterSave} skip={skip} onDone={() => { if (cur) void detail.refetch(); }} /> : <p className="p-5 text-muted-foreground">Đang tải…</p>;
  return (
    <div>
      <PageTitle>Chấm bài</PageTitle>
      {list.error ? <ErrorState error={list.error} /> : (
        <div className="grid items-start gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
          <div className="flex flex-col overflow-hidden rounded-card border border-border bg-card shadow-card lg:max-h-[calc(100dvh-8rem)]">
            <div className="flex flex-col gap-2 border-b border-border-soft p-3">
              <Segmented role="radio" fill label="Lọc" value={status} onChange={setStatus} items={[
                { value: "pending", label: pendingN !== null ? `Chờ chấm (${pendingN})` : "Chờ chấm", testid: "grade-filter-pending" },
                { value: "all", label: "Tất cả" },
              ]} />
              {forms.length > 1 && <Select value={formId} onChange={(e) => setFormId(e.target.value)} aria-label="Lọc theo form" data-testid="grade-form-filter"><option value="">Tất cả form</option>{forms.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select>}
            </div>
            <ul className="min-h-0 flex-1 overflow-y-auto" data-testid="grade-list">
              {items.length === 0 && <li className="p-4"><EmptyState title={status === "pending" ? "Không có bài chờ chấm" : "Chưa có bài"} /></li>}
              {items.map((i) => (
                <li key={i.response_id} className="border-b border-border-soft last:border-b-0"><button type="button" onClick={() => setCur(i.response_id)} data-testid="grade-row" aria-current={cur === i.response_id ? "true" : undefined} className={"flex w-full items-center gap-3 px-3 py-3 text-left text-sm transition-colors " + (cur === i.response_id ? "bg-primary-soft" : "hover:bg-muted/60")}>
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-medium text-primary" aria-hidden>{initials(i.user_name)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2"><span className="truncate font-medium">{i.user_name ?? "—"}</span><ResultChip result={i.result} /></span>
                    <span className="block truncate text-xs text-muted-foreground" title={i.form_name}>{i.form_name}</span>
                    <span className="block truncate text-xs text-muted-foreground">lần {i.attempt} · {formatWhen(i.submitted_at)}</span>
                  </span>
                </button></li>
              ))}
            </ul>
          </div>
          {wide ? <div className="min-h-[24rem] rounded-card border border-border bg-card shadow-card">{panel}</div> : <Drawer title="Chấm bài" open={!!cur} onClose={() => setCur(null)} wide>{panel}</Drawer>}
        </div>
      )}
    </div>
  );
}

interface AttemptItem { question_id: string; points: number; max: number; correct?: boolean | null; comment: string | null; label?: string; answer?: unknown }
interface Attempt { attempt: number; score: number; max: number; result: string | null; pending: boolean; submitted_at: string; comment?: string | null; items?: AttemptItem[]; correct_answers?: Record<string, unknown> }
interface MineForm { form_id: string; code: string; name: string; state: string; attempts_used: number; max_attempts: number | null; last: { score: number; max: number; result: string | null; pending: boolean; submitted_at: string } | null }

/** One form's attempts: the score, the result, and (when the owner allows it and the form is closed) each question with the answer and the right one. */
function MyAttempts({ code, compact }: { code: string; compact?: boolean }) {
  const q = useQuery({ queryKey: ["quiz-mine", code], queryFn: () => api<{ name: string; state: string; attempts_used: number; max_attempts: number | null; attempts: Attempt[] }>("GET", `/fill/${code}/mine`) });
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data) return <p className="text-muted-foreground">Đang tải…</p>;
  const d = q.data;
  return (
    <div className="flex flex-col gap-3" data-testid="my-quiz">
      {compact ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">{d.max_attempts ? `Còn lại ${Math.max(d.max_attempts - d.attempts_used, 0)} lượt` : "Không giới hạn lượt"}{d.state === "closed" ? " · form đã đóng" : ""}</p>
          {d.state === "open" && (!d.max_attempts || d.attempts_used < d.max_attempts) && <a className={buttonClass({ variant: "secondary" })} href={`/f/${code}`} data-testid="my-quiz-retry">Làm lại lượt {d.attempts_used + 1}</a>}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border bg-card px-4 py-3 shadow-card">
          <div className="min-w-0">
            <h2 className="font-semibold [overflow-wrap:anywhere]">{d.name}</h2>
            <p className="text-sm text-muted-foreground">Đã làm <b className="font-semibold text-foreground">{d.attempts_used}</b>{d.max_attempts ? ` / ${d.max_attempts}` : ""} lần{d.state === "closed" ? " · form đã đóng" : ""}</p>
          </div>
          {d.state === "open" && (!d.max_attempts || d.attempts_used < d.max_attempts) && <a className={buttonClass({ variant: "secondary" })} href={`/f/${code}`}>Làm lại</a>}
        </div>
      )}
      {d.attempts.length === 0 && <p className="px-1 text-sm text-muted-foreground">Người ra đề chưa cho xem điểm.</p>}
      {[...d.attempts].reverse().map((a) => (
        <section key={a.attempt} className="overflow-hidden rounded-card border border-border bg-card shadow-card" data-testid="my-quiz-attempt">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <p className="font-medium">Lần {a.attempt}<span className="ml-3 text-lg font-semibold tabular-nums">{num(a.score)}/{num(a.max)}</span></p>
            <span className="flex items-center gap-2 text-xs text-muted-foreground">{formatWhen(a.submitted_at)}<ResultChip result={a.pending ? null : a.result} /></span>
          </div>
          {a.comment && <p className="border-t border-border-soft bg-muted/40 px-4 py-2 text-sm">{a.comment}</p>}
          {a.items && a.items.length > 0 && (
            <ol className="divide-y divide-border-soft border-t border-border-soft" data-testid="my-quiz-items">
              {a.items.map((i, n) => {
                const right = a.correct_answers?.[i.question_id];
                return (
                  <li key={i.question_id} className="flex flex-col gap-1.5 px-4 py-3 text-sm">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="min-w-0 font-medium [overflow-wrap:anywhere]"><span className="mr-2 text-xs font-semibold text-primary">Câu {n + 1}</span>{i.label ?? i.question_id}</p>
                      <span className="flex shrink-0 items-center gap-1 text-xs tabular-nums text-muted-foreground">{i.correct === true ? <Check size={13} className="text-ok" aria-hidden /> : i.correct === false ? <X size={13} className="text-bad" aria-hidden /> : null}{num(i.points)}/{num(i.max)}</span>
                    </div>
                    <p className={"rounded-control border px-3 py-1.5 [overflow-wrap:anywhere] " + (i.correct === true ? "border-ok/30 bg-ok-bg" : i.correct === false ? "border-bad/30 bg-bad-bg" : "border-border-soft bg-muted/40")}>{show(i.answer)}</p>
                    {right !== undefined && i.correct !== true && <p className="text-xs text-muted-foreground">Đáp án đúng: <span className="font-medium text-foreground" data-testid="my-quiz-right">{show(right)}</span></p>}
                    {i.comment && <p className="text-xs text-muted-foreground">{i.comment}</p>}
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      ))}
    </div>
  );
}

/** Status filter of "my quiz results": by the last attempt of each form. */
type MineFilter = "all" | "pass" | "fail" | "wait";
const mineKind = (f: MineForm): MineFilter | null => (!f.last ? null : f.last.pending || f.last.result === null ? "wait" : /^không/i.test(f.last.result) ? "fail" : /^đạt$/i.test(f.last.result) ? "pass" : null);
const pct = (l: { score: number; max: number }) => (l.max > 0 ? (l.score / l.max) * 100 : 0);

function MineStat({ label, tone, icon: Icon, children }: { label: string; tone: string; icon: typeof FileText; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-card border border-border bg-card p-4 shadow-card">
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="mt-1 text-[24px] font-bold leading-tight tabular-nums">{children}</p>
      </div>
      <span className={"flex size-10 shrink-0 items-center justify-center rounded-[11px] " + tone}><Icon size={20} aria-hidden /></span>
    </div>
  );
}

function MineList({ items }: { items: MineForm[] }) {
  const [filter, setFilter] = useState<MineFilter>("all");
  const [open, setOpen] = useState<string | null>(null);
  const count = (k: MineFilter) => items.filter((f) => mineKind(f) === k).length;
  const judged = items.filter((f) => f.last && !f.last.pending && f.last.result !== null);
  const passed = items.filter((f) => mineKind(f) === "pass");
  const avg = passed.length ? passed.reduce((s, f) => s + pct(f.last!), 0) / passed.length : null;
  const shown = filter === "all" ? items : items.filter((f) => mineKind(f) === filter);
  const chips = ([["all", "Tất cả", items.length], ["pass", "Đạt", count("pass")], ["fail", "Không đạt", count("fail")], ["wait", "Chờ chấm", count("wait")]] as [MineFilter, string, number][])
    .filter(([k, , n]) => k === "all" || n > 0 || filter === k);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="my-quiz-stats">
        <MineStat label="Tổng bài đã nộp" tone="bg-primary-soft text-primary" icon={FileText}>{items.length} <span className="text-xs font-medium text-muted-foreground">bài test</span></MineStat>
        <MineStat label="Số bài đã đạt" tone="bg-ok-bg text-ok" icon={CircleCheck}><span className="text-ok">{passed.length} / {judged.length}</span> <span className="text-xs font-medium text-muted-foreground">{judged.length ? `(${Math.round((passed.length / judged.length) * 100)}%)` : ""}</span></MineStat>
        <MineStat label="Điểm TB các bài đạt" tone="bg-ai-bg text-ai" icon={Star}>{avg === null ? "—" : num(avg)} <span className="text-xs font-medium text-muted-foreground">/ 100</span></MineStat>
        <MineStat label="Đang chờ chấm điểm" tone="bg-warn-bg text-warn" icon={Clock}><span className="text-warn">{count("wait")}</span> <span className="text-xs font-medium text-muted-foreground">bài</span></MineStat>
      </div>
      <Segmented<MineFilter> label="Lọc theo kết quả" role="radio" value={filter} onChange={setFilter} className="self-start" items={chips.map(([value, label, n]) => ({ value, label, count: n }))} />
      <div className="overflow-hidden rounded-card border border-border bg-card shadow-card">
        <div className="hidden grid-cols-12 gap-4 border-b border-border-soft bg-muted/60 px-5 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground lg:grid">
          <div className="col-span-5">Tên bài kiểm tra</div>
          <div className="col-span-3">Lượt làm và thời gian nộp</div>
          <div className="col-span-2">Điểm số</div>
          <div className="col-span-2 text-right">Trạng thái</div>
        </div>
        {shown.length === 0 && <p className="p-8 text-center text-sm text-muted-foreground">Không có bài nào ở mục này</p>}
        <ul className="divide-y divide-border-soft" data-testid="my-quiz-forms">
          {shown.map((f) => {
            const on = open === f.form_id;
            const kind = mineKind(f);
            return (
              <li key={f.form_id}>
                <button type="button" onClick={() => setOpen(on ? null : f.form_id)} aria-expanded={on} data-testid="my-quiz-form"
                  className="group grid w-full cursor-pointer grid-cols-1 items-center gap-3 px-5 py-3 text-left transition-colors duration-150 hover:bg-primary-soft/40 lg:grid-cols-12 lg:gap-4">
                  <span className="min-w-0 lg:col-span-5">
                    <span className="block truncate text-sm font-bold group-hover:text-primary" title={f.name}>{f.name}</span>
                    {f.state === "closed" && <span className="block text-[11px] text-muted-foreground">Form đã đóng</span>}
                  </span>
                  <span className="flex flex-col gap-0.5 text-[13px] lg:col-span-3">
                    <span className="font-semibold tabular-nums">Lượt {f.attempts_used}{f.max_attempts ? ` / ${f.max_attempts}` : ""}</span>
                    {f.last && <span className="text-xs tabular-nums text-muted-foreground">Nộp lúc {formatWhen(f.last.submitted_at)}</span>}
                  </span>
                  <span className="flex flex-col gap-1 lg:col-span-2">
                    {f.last ? (
                      <>
                        <span className="flex items-baseline gap-1 tabular-nums"><span className={"text-[15px] font-bold " + (kind === "wait" ? "text-warn" : kind === "fail" ? "text-bad" : "")}>{num(f.last.score)}</span><span className="text-xs font-medium text-muted-foreground">/ {num(f.last.max)}</span></span>
                        <span className="h-1.5 w-full max-w-[120px] overflow-hidden rounded-full bg-muted"><span className={"block h-full rounded-full " + (kind === "pass" ? "bg-ok" : kind === "fail" ? "bg-bad" : "bg-warn")} style={{ width: `${Math.min(pct(f.last), 100)}%` }} /></span>
                      </>
                    ) : <span className="text-xs text-muted-foreground">—</span>}
                  </span>
                  <span className="flex items-center justify-between gap-2 lg:col-span-2 lg:justify-end">
                    {f.last ? <ResultChip result={f.last.pending ? null : f.last.result} /> : <span />}
                    <ChevronRight size={16} className={"shrink-0 text-muted-foreground transition-transform duration-150 group-hover:text-primary " + (on ? "rotate-90" : "")} aria-hidden />
                  </span>
                </button>
                {on && <div className="border-t border-border-soft bg-muted/40 px-5 py-4" data-testid="my-quiz-detail"><MyAttempts code={f.code} compact /></div>}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/** "My quiz results": the forms I took (`/form/bai-lam`), or one form's attempts (`?code=`). What I see follows the form's setting. */
export function MyQuizPage() {
  const code = param("code");
  const q = useQuery({ queryKey: ["quiz-mine-forms"], queryFn: () => api<MineForm[]>("GET", "/quiz/mine"), enabled: !code });
  return (
    <div className={code ? "mx-auto max-w-[760px]" : "w-full"}>
      <PageTitle>Bài làm của tôi</PageTitle>
      {code ? (
        <>
          <a href="/form/bai-lam" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft size={14} aria-hidden />Tất cả bài làm</a>
          <MyAttempts code={code} />
        </>
      ) : q.error ? <ErrorState error={q.error} /> : !q.data ? <p className="text-muted-foreground">Đang tải…</p> : q.data.length === 0 ? <EmptyState title="Chưa có bài làm nào" action={<Link to="/form" className={buttonClass()}>Mở Dynamic Form</Link>} /> : <MineList items={q.data} />}
    </div>
  );
}
