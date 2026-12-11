import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Copy } from "lucide-react";
import { useState } from "react";
import { Button, Input, Textarea } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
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

function Controls({ ask, set, period }: { ask: Ask; set: (p: Partial<Ask>) => void; period?: Period }) {
  const custom = ask.range === "custom";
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
          <Button variant="ghost" className="!px-2" aria-label="Kỳ trước" data-testid="summary-prev" onClick={() => set({ date: shiftDate(ask.range, ask.date, -1) })}><ChevronLeft size={16} aria-hidden /></Button>
          <Input type="date" value={ask.date} onChange={(e) => e.target.value && set({ date: e.target.value })} aria-label="Ngày trong kỳ" className="w-40" data-testid="summary-date" />
          <Button variant="ghost" className="!px-2" aria-label="Kỳ sau" data-testid="summary-next" onClick={() => set({ date: shiftDate(ask.range, ask.date, 1) })}><ChevronRight size={16} aria-hidden /></Button>
        </>
      )}
      {period && <span className="text-sm font-medium tabular-nums text-muted-foreground" data-testid="summary-period">{periodText(period.from, period.to)}</span>}
    </div>
  );
}

const params = (a: Ask) => (a.range === "custom" ? { range: a.range, from: a.from, to: a.to } : { range: a.range, date: a.date });

function CopyText({ text }: { text: string }) {
  const copy = async () => { try { await navigator.clipboard.writeText(text); notify.ok("Đã sao chép."); } catch { notify.error("Trình duyệt không cho sao chép. Chọn chữ rồi sao chép tay."); } };
  return (
    <section className="flex flex-col gap-2 rounded-card border border-border bg-card p-4 shadow-card">
      <div className="flex items-center gap-2"><h3 className="flex-1 text-sm font-semibold">Đoạn văn cho báo cáo</h3><Button variant="secondary" onClick={() => void copy()} data-testid="summary-copy"><Copy size={14} aria-hidden /> Sao chép</Button></div>
      <Textarea readOnly value={text} rows={6} aria-label="Đoạn văn Summary" data-testid="summary-text" className="font-sans" />
    </section>
  );
}

function Tile({ label, value, sub, testid }: { label: string; value: string; sub?: string; testid: string }) {
  return (
    <div className="rounded-card border border-border bg-card p-3 shadow-card" data-testid={testid}>
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums tracking-tight" data-testid={`${testid}-value`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

function Bars({ title, rows, testid }: { title: string; rows: { key: string; name: string; sec: number }[]; testid: string }) {
  if (rows.length === 0) return null;
  const max = Math.max(...rows.map((r) => r.sec));
  return (
    <section className="rounded-card border border-border bg-card p-4 shadow-card" data-testid={testid}>
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.key} className="flex flex-col gap-1">
            <div className="flex items-baseline gap-2 text-sm"><span className="min-w-0 flex-1 truncate">{r.name}</span><span className="shrink-0 tabular-nums text-muted-foreground">{hoursText(r.sec)}</span></div>
            <div className="h-1.5 rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${barPct(r.sec, max)}%` }} /></div>
          </li>
        ))}
      </ul>
    </section>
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
      <Controls ask={ask} set={set} period={d?.period} />
      {q.isLoading ? <Skeleton className="h-32 w-full" /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : d && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile testid="summary-done" label="Việc xong" value={String(d.done.total)} sub={d.done.private > 0 ? `${d.done.private} việc riêng` : undefined} />
            <Tile testid="summary-overdue" label="Quá hạn" value={String(d.overdue.total)} sub={d.overdue.private > 0 ? `${d.overdue.private} việc riêng` : undefined} />
            <Tile testid="summary-focus" label="Giờ Focus" value={hoursText(d.focus.total_sec)} sub={`${d.focus.sessions} phiên`} />
            <Tile testid="summary-moves" label="Lần dời hạn" value={String(d.due_moves)} />
          </div>
          <section className="rounded-card border border-border bg-card p-4 shadow-card" data-testid="summary-estimate"><h3 className="mb-1 text-sm font-semibold">Giờ ước so với giờ thực</h3><p className="text-sm text-muted-foreground">{estimateLine(d.estimate)}</p></section>
          <div className="grid gap-3 lg:grid-cols-3">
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
      <Controls ask={ask} set={set} period={d?.period} />
      {q.isLoading ? <Skeleton className="h-32 w-full" /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : d && (
        <>
          <div className="overflow-x-auto rounded-card border border-border bg-card shadow-card">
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
