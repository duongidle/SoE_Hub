import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Copy } from "lucide-react";
import { useRef, useState } from "react";
import { Button, Input, Textarea } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { SectionTitle } from "@/components/ui/v2";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api, qs } from "@/lib/api";
import { hoursText } from "./focus/focus-model";
import { WS } from "./api";
import { addDays, vnToday } from "./model";
import { barPct, estimateRatio, periodText, RANGE_LABEL, shiftDate, type Range } from "./summary-model";

interface Period { range: Range; from: string; to: string; days: number }
interface Count { total: number; private: number }
interface SummaryData {
  period: Period;
  done: Count;
  overdue: Count;
  focus: { total_sec: number; sessions: number; no_task_sec: number; by_task: { task_id: string; name: string | null; is_private: boolean; sec: number }[]; by_list: { list_id: string | null; name: string | null; sec: number }[]; by_tag: { tag_id: string; name: string; sec: number }[] };
  estimate: { tasks: number; estimate_min: number; actual_min: number };
  due_moves: number;
  text: string;
}
interface StaffData { period: Period; people: { id: string; full_name: string; done: number; overdue: number; due_moves: number; estimate: { tasks: number; estimate_min: number; actual_min: number } }[]; text: string }

interface Ask { range: Range; date: string; from: string; to: string }

/** The period controls: the range, the date inside it and the step buttons. The server turns them into the period. */
function useAsk() {
  const today = vnToday();
  const [ask, set] = useState<Ask>({ range: "week", date: today, from: addDays(today, -6), to: today });
  return { ask, set: (p: Partial<Ask>) => set((a) => ({ ...a, ...p })) };
}

function Controls({ ask, set, period, trailing }: { ask: Ask; set: (p: Partial<Ask>) => void; period?: Period; trailing?: React.ReactNode }) {
  const custom = ask.range === "custom";
  const pick = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="summary-controls">
      <Segmented label="Khoảng thời gian" role="radio" size="sm" value={ask.range} onChange={(range) => set({ range })} items={(Object.keys(RANGE_LABEL) as Range[]).map((r) => ({ value: r, label: RANGE_LABEL[r] }))} />
      {custom ? (
        <>
          <Input type="date" value={ask.from} onChange={(e) => e.target.value && set({ from: e.target.value })} aria-label="Từ ngày" className="w-40" data-testid="summary-from" />
          <Input type="date" value={ask.to} onChange={(e) => e.target.value && set({ to: e.target.value })} aria-label="Đến ngày" className="w-40" data-testid="summary-to" />
        </>
      ) : (
        <>
          <span className="ml-auto flex items-center gap-1 text-[13px] text-muted-foreground">
            <button type="button" aria-label="Kỳ trước" data-testid="summary-prev" onClick={() => set({ date: shiftDate(ask.range, ask.date, -1) })} className="grid size-6 place-items-center rounded-md hover:bg-muted"><ChevronLeft size={14} aria-hidden /></button>
            <span className="relative">
              <button type="button" onClick={() => { try { pick.current?.showPicker(); } catch { pick.current?.focus(); } }} className="rounded-md px-1 tabular-nums hover:bg-muted" data-testid="summary-period">{period ? periodText(period.from, period.to) : "…"}</button>
              <input ref={pick} type="date" value={ask.date} onChange={(e) => e.target.value && set({ date: e.target.value })} aria-label="Ngày trong kỳ" data-testid="summary-date" className="pointer-events-none absolute inset-0 opacity-0" tabIndex={-1} />
            </span>
            <button type="button" aria-label="Kỳ sau" data-testid="summary-next" onClick={() => set({ date: shiftDate(ask.range, ask.date, 1) })} className="grid size-6 place-items-center rounded-md hover:bg-muted"><ChevronRight size={14} aria-hidden /></button>
          </span>
        </>
      )}
      {custom && period && <span className="text-sm font-medium tabular-nums text-muted-foreground" data-testid="summary-period">{periodText(period.from, period.to)}</span>}
      {trailing && <span className={custom ? "ml-auto" : ""}>{trailing}</span>}
    </div>
  );
}

const params = (a: Ask) => (a.range === "custom" ? { range: a.range, from: a.from, to: a.to } : { range: a.range, date: a.date });

/** The main button of the page: copies the paragraph for the report. */
function CopyButton({ text }: { text: string }) {
  const copy = async () => { try { await navigator.clipboard.writeText(text); notify.ok("Đã sao chép."); } catch { notify.error("Trình duyệt không cho sao chép. Chọn chữ rồi sao chép tay."); } };
  return <Button onClick={() => void copy()} data-testid="summary-copy"><Copy size={14} aria-hidden /> Sao chép đoạn văn</Button>;
}

function CopyText({ text }: { text: string }) {
  return (
    <section className="flex flex-col gap-2 rounded-2xl border border-border-soft bg-card p-4">
      <SectionTitle as="h3">Đoạn văn cho báo cáo</SectionTitle>
      <Textarea readOnly value={text} rows={3} aria-label="Đoạn văn Summary" data-testid="summary-text" className="resize-none !border-0 !bg-workspace font-sans" />
    </section>
  );
}

function Bars({ title, rows, testid }: { title: string; rows: { key: string; name: string; sec: number }[]; testid: string }) {
  if (rows.length === 0) return null;
  const max = Math.max(...rows.map((r) => r.sec));
  return (
    <section className="rounded-2xl border border-border-soft bg-card p-4" data-testid={testid}>
      <h3 className="mb-2.5 text-[15px] font-semibold">{title}</h3>
      <ul className="flex flex-col gap-2.5">
        {rows.map((r) => (
          <li key={r.key} className="grid grid-cols-[minmax(0,170px)_1fr_auto] items-center gap-3 text-xs">
            <span className="truncate">{r.name}</span>
            <div className="h-1.5 rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${barPct(r.sec, max)}%` }} /></div>
            <span className="min-w-12 text-right tabular-nums">{hoursText(r.sec)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Stat({ label, sub, tone, testid, children }: { label: string; sub?: string; tone?: string; testid: string; children: React.ReactNode }) {
  return (
    <div data-testid={testid} className="rounded-2xl border border-border-soft bg-card p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`num text-2xl font-bold tabular-nums ${tone ?? ""}`}>{children}</div>
      {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

function estimateLine(e: { tasks: number; estimate_min: number; actual_min: number }): string {
  if (e.tasks === 0) return "Chưa có việc xong nào vừa có giờ ước vừa có Focus.";
  const r = estimateRatio(e.estimate_min, e.actual_min);
  return `${e.tasks} việc: ước ${hoursText(e.estimate_min * 60)}, làm ${hoursText(e.actual_min * 60)}${r === null ? "" : ` (${r > 0 ? "+" : ""}${r}%)`}`;
}

/** The Summary page: what I did in a period, counted by the server. Only my own tasks (a Leader sees the people under them in Nhân viên của tôi). */
export function SummaryScreen() {
  const { ask, set } = useAsk();
  const q = useQuery({ queryKey: [WS, "summary", params(ask)], placeholderData: (p) => p, queryFn: () => api<SummaryData>("GET", `/workspace/summary${qs(params(ask))}`) });
  const d = q.data;
  return (
    <div className="contain-scroll-y flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto" data-testid="screen-summary">
      <Controls ask={ask} set={set} period={d?.period} trailing={d && <CopyButton text={d.text} />} />
      {q.isLoading ? <Skeleton className="h-32 w-full" /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : d && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="group" aria-label="Tổng hợp">
            <Stat testid="summary-done" label="Việc xong" tone="text-ok" sub={d.done.private > 0 ? `${d.done.private} việc riêng` : undefined}><span data-testid="summary-done-value">{d.done.total}</span></Stat>
            <Stat testid="summary-overdue" label="Quá hạn" tone={d.overdue.total > 0 ? "text-bad" : undefined} sub={d.overdue.private > 0 ? `${d.overdue.private} việc riêng` : d.overdue.total > 0 ? "cần xem" : undefined}><span data-testid="summary-overdue-value">{d.overdue.total}</span></Stat>
            <Stat testid="summary-focus" label="Giờ Focus" sub={`${d.focus.sessions} phiên`}><span data-testid="summary-focus-value">{hoursText(d.focus.total_sec)}</span></Stat>
            <Stat testid="summary-moves" label="Lần dời hạn"><span data-testid="summary-moves-value">{d.due_moves}</span></Stat>
          </div>
          <section className="rounded-2xl border border-border-soft bg-card p-4" data-testid="summary-estimate"><h3 className="mb-1.5 text-[15px] font-semibold">Giờ ước so với giờ thực</h3><p className="text-sm text-muted-foreground">{estimateLine(d.estimate)}</p></section>
          <div className="grid gap-3 lg:grid-cols-2">
            <Bars testid="summary-by-task" title="Focus theo việc" rows={[...d.focus.by_task.map((r) => ({ key: r.task_id, name: r.name ?? (r.is_private ? "Việc riêng" : "Việc không còn xem được"), sec: r.sec })), ...(d.focus.no_task_sec > 0 ? [{ key: "none", name: "Không gắn việc", sec: d.focus.no_task_sec }] : [])]} />
            <Bars testid="summary-by-list" title="Focus theo list" rows={d.focus.by_list.map((r) => ({ key: r.list_id ?? "none", name: r.name ?? "Không thuộc list", sec: r.sec }))} />
            <Bars testid="summary-by-tag" title="Focus theo tag" rows={d.focus.by_tag.map((r) => ({ key: r.tag_id, name: "#" + r.name, sec: r.sec }))} />
          </div>
          <CopyText text={d.text} />
        </>
      )}
    </div>
  );
}

/** The tab Summary of "Nhân viên của tôi": one line per person under me, counted by the server (design 9.7). */
export function StaffSummary() {
  const { ask, set } = useAsk();
  const q = useQuery({ queryKey: [WS, "summary-staff", params(ask)], placeholderData: (p) => p, queryFn: () => api<StaffData>("GET", `/workspace/summary/staff${qs(params(ask))}`) });
  const d = q.data;
  return (
    <div className="contain-scroll-y flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto" data-testid="staff-summary">
      <Controls ask={ask} set={set} period={d?.period} trailing={d && <CopyButton text={d.text} />} />
      {q.isLoading ? <Skeleton className="h-32 w-full" /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : d && (
        <>
          <div className="overflow-x-auto rounded-card border border-border-soft bg-card">
            <table className="w-full min-w-[34rem] text-sm">
              <thead><tr className="border-b border-border-soft text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Nhân viên</th><th className="px-3 py-2 text-right font-medium">Xong</th><th className="px-3 py-2 text-right font-medium">Quá hạn</th><th className="px-3 py-2 text-right font-medium">Dời hạn</th><th className="px-3 py-2 font-medium">Giờ ước so với giờ thực</th></tr></thead>
              <tbody>
                {d.people.length === 0 && <tr><td colSpan={5} className="px-3 py-4 text-muted-foreground">Chưa có nhân viên nào.</td></tr>}
                {d.people.map((p) => (
                  <tr key={p.id} className="border-b border-border-soft last:border-b-0" data-testid="staff-summary-row">
                    <td className="max-w-48 truncate px-3 py-2 font-medium">{p.full_name}</td>
                    <td className="px-3 py-2 text-right tabular-nums" data-testid="staff-summary-done">{p.done}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${p.overdue > 0 ? "font-medium text-bad" : ""}`}>{p.overdue}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{p.due_moves}</td>
                    <td className="px-3 py-2 text-muted-foreground">{estimateLine(p.estimate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <CopyText text={d.text} />
        </>
      )}
    </div>
  );
}
