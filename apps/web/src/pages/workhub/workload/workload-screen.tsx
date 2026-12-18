import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/form";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useGoogle } from "@/lib/google";
import { useRequestCalendarSync } from "../../calendar/api";
import { cn } from "@/lib/utils";
import { patch, taskPath, useAct } from "../api";
import { PRIORITY_LABEL, vnTime } from "../model";
import { vnInstant } from "../list-views/drag-rules";
import { useWorkload, useWorkloadConfig } from "./use-workload";
import { dayLabel, dayTone, fillText, hoursText, overText, privateText, SOURCE_LABEL, suggestedSlot, suggestionText, type DayTone, type WDay, type WorkloadData, type WSuggestion } from "./workload-model";

const TONE_CELL: Record<DayTone, string> = {
  off: "border-border-soft bg-muted/50 text-faint",
  over: "border-bad-border bg-bad-bg text-bad",
  busy: "border-warn-border bg-warn-bg text-foreground",
  ok: "border-border bg-card text-foreground",
};
const TONE_BAR: Record<DayTone, string> = { off: "bg-border", over: "bg-bad-dot/90", busy: "bg-warn-dot", ok: "bg-calc" };

/** The 14 days: weekday, date, a bar of planned hours over the capacity and "+X" when overloaded. Click a day to open it. */
export function WorkloadStrip({ days, selected, onSelect, compact }: { days: WDay[]; selected?: string; onSelect: (date: string) => void; compact?: boolean }) {
  if (!compact) return <WorkloadColumns days={days} selected={selected} onSelect={onSelect} />;
  return (
    <ul className="grid grid-cols-7 gap-1.5 2xl:grid-cols-[repeat(14,minmax(0,1fr))]" data-testid="workload-strip">
      {days.map((d) => {
        const tone = dayTone(d);
        const l = dayLabel(d.date);
        return (
          <li key={d.date}>
            <button type="button" onClick={() => onSelect(d.date)} aria-pressed={selected === d.date} aria-label={`${l.weekday} ${l.dm}: ${d.working ? fillText(d) : "ngày nghỉ"}${d.overloaded ? `, quá tải ${overText(d)}` : ""}`} data-testid={`workload-day-${d.date}`} data-tone={tone}
              className={cn("flex w-full min-w-0 flex-col gap-1 rounded-lg border px-1.5 py-1.5 text-left transition-colors hover:border-primary-border", TONE_CELL[tone], selected === d.date && "ring-1 ring-primary/40")}>
              <span className="flex min-w-0 flex-col overflow-hidden text-[11px] leading-tight tabular-nums"><span className="font-semibold">{l.weekday}</span><span className="opacity-80">{l.dm}</span></span>
              <span className="h-1.5 w-full overflow-hidden rounded-full bg-border/60"><span className={cn("block h-full rounded-full", TONE_BAR[tone])} style={{ width: `${d.working ? d.fill_pct : 0}%` }} /></span>
              {!compact && <span className="whitespace-nowrap text-[10.5px] tracking-tight tabular-nums">{d.working ? fillText(d) : "Nghỉ"}</span>}
              {!compact && <span className="h-3.5 truncate text-[11px] font-medium tabular-nums" data-testid="workload-over">{overText(d)}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** The hours of each working day as a tall column filled from the bottom; the dashed line is the capacity of the day (Saturday and Sunday are left out). */
function WorkloadColumns({ days, selected, onSelect }: { days: WDay[]; selected?: string; onSelect: (date: string) => void }) {
  const work = days.filter((d) => d.working);
  const cap = Math.max(1, ...work.map((d) => d.capacity_min));
  const top = Math.max(cap * 1.25, ...work.map((d) => d.planned_min + d.meeting_min));
  const H = 160;
  return (
    <ul className="flex gap-2" data-testid="workload-strip">
      {work.map((d) => {
        const tone = dayTone(d);
        const l = dayLabel(d.date);
        const used = d.planned_min + d.meeting_min;
        return (
          <li key={d.date} className="min-w-0 flex-1">
            <button type="button" onClick={() => onSelect(d.date)} aria-pressed={selected === d.date} aria-label={`${l.weekday} ${l.dm}: ${fillText(d)}${d.overloaded ? `, quá tải ${overText(d)}` : ""}`} data-testid={`workload-day-${d.date}`} data-tone={tone}
              className="flex w-full min-w-0 flex-col items-stretch gap-2 text-center outline-none focus-visible:ring-1 focus-visible:ring-primary">
              <span className={cn("text-xs tabular-nums", selected === d.date ? "font-semibold text-foreground" : "text-muted-foreground")}>{l.weekday} {l.dm}</span>
              <span className="relative flex flex-col justify-end overflow-hidden rounded-xl bg-workspace" style={{ height: H }}>
                <span className={cn("block w-full", TONE_BAR[tone], used === 0 && "opacity-0")} style={{ height: (Math.min(used, top) / top) * H }} />
                <span aria-hidden className="absolute inset-x-0 border-t border-dashed border-primary" style={{ bottom: (cap / top) * H }} />
                {selected === d.date && <span aria-hidden className="absolute inset-0 rounded-xl ring-2 ring-inset ring-primary" />}
              </span>
              <span className={cn("text-xs font-semibold tabular-nums", d.overloaded && "text-bad")} data-testid="workload-over">{fillText(d)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const hm = (iso: string): string => vnTime(iso);

/** One day opened: the meetings, the tasks in the order the server planned them with where each one's hours come from, and the free time. */
export function DayDetail({ day, onOpen, showPrivate }: { day: WDay; onOpen?: (id: string) => void; /** The one line "Việc riêng: X giờ" (reading another person: their private tasks have no names). */ showPrivate?: boolean }) {
  const l = dayLabel(day.date);
  return (
    <section className="rounded-card bg-card p-4 shadow-surface" data-testid="workload-detail" aria-label={`Chi tiết ${l.weekday} ${l.dm}`}>
      <h3 className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm font-semibold">
        <span>{l.weekday} {l.dm}</span>
        {day.working ? (
          <span className="text-xs font-normal tabular-nums text-muted-foreground">Đã xếp {hoursText(day.planned_min)} / sức chứa {hoursText(day.capacity_min)} · họp {hoursText(day.meeting_min)} · trống {hoursText(day.free_min)}{day.overloaded && <span className="ml-2 font-medium text-bad">Quá tải {overText(day)}</span>}</span>
        ) : <span className="text-xs font-normal text-muted-foreground">Ngày nghỉ</span>}
      </h3>
      {day.meetings.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1" aria-label="Họp">
          {day.meetings.map((m, i) => (
            <li key={(m.id ?? "x") + i} className="flex items-center gap-2 text-sm">
              <span className="w-24 shrink-0 text-xs tabular-nums text-muted-foreground">{hm(m.start)} - {hm(m.end)}</span>
              {m.source === "google" && <span className="shrink-0 rounded border border-dashed border-border px-1 text-[11px] text-muted-foreground" title="Họp từ Google Calendar" data-testid="workload-google">[M] Google</span>}
              {m.id && m.name && onOpen ? <button type="button" className="min-w-0 truncate text-left hover:underline" onClick={() => onOpen(m.id!)}>{m.name}</button> : <span className="min-w-0 truncate text-muted-foreground">{m.name ?? "Họp"}</span>}
            </li>
          ))}
        </ul>
      )}
      {day.tasks.length > 0 ? (
        <ul className="mt-2 flex flex-col divide-y divide-border-soft" aria-label="Việc">
          {day.tasks.map((t) => (
            <li key={t.id} className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-0.5 py-1 text-sm" data-testid="workload-task">
              {t.name && onOpen && !t.private ? <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => onOpen(t.id)}>{t.name}</button> : <span className="min-w-0 flex-1 truncate text-muted-foreground">{t.name ?? "Việc riêng"}</span>}
              {t.priority && <span className="text-xs text-muted-foreground">{PRIORITY_LABEL[t.priority] ?? t.priority}</span>}
              <span className="w-12 text-right text-xs font-medium tabular-nums">{hoursText(t.minutes)}</span>
              <span className={cn("w-44 text-xs", t.estimated ? "text-muted-foreground" : "font-medium text-warn")} data-testid="workload-source">{SOURCE_LABEL[t.source]}</span>
            </li>
          ))}
        </ul>
      ) : day.working && day.meetings.length === 0 && <p className="mt-2 text-sm text-muted-foreground">Chưa có việc nào xếp vào ngày này.</p>}
      {showPrivate && day.private_min > 0 && <p className="mt-2 text-xs text-muted-foreground" data-testid="workload-private">{privateText(day.private_min)}</p>}
    </section>
  );
}

/** The suggested moves of Lịch làm: one click writes the plan (nothing moves before that); a task with no room before its deadline says so. */
function Suggestions({ data, onOpen }: { data: WorkloadData; onOpen?: (id: string) => void }) {
  const act = useAct();
  const cfg = useWorkloadConfig();
  const [busy, setBusy] = useState<string | null>(null);
  if (data.suggestions.length === 0) return null;
  const accept = async (s: WSuggestion) => {
    if (!s.to_date || !cfg.data) return;
    const slot = suggestedSlot(s.to_date, s.minutes, data.shift, cfg.data.lunch);
    setBusy(s.task_id);
    await act(async () => {
      const t = await api<{ version: number }>("GET", taskPath(s.task_id));
      return patch(taskPath(s.task_id), { plan_start: vnInstant(slot.day, slot.start), plan_end: vnInstant(slot.day, slot.end), version: t.version });
    });
    setBusy(null);
  };
  return (
    <section className="rounded-card bg-card p-4 shadow-surface" data-testid="workload-suggestions" aria-label="Đề xuất dời Lịch làm">
      <h3 className="text-sm font-semibold">Đề xuất dời Lịch làm</h3>
      <ul className="mt-1 flex flex-col divide-y divide-border-soft">
        {data.suggestions.map((s) => (
          <li key={`${s.task_id}-${s.from_date}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm" data-testid="workload-suggestion">
            {s.name && onOpen ? <button type="button" className="min-w-0 max-w-full truncate text-left font-medium hover:underline" onClick={() => onOpen(s.task_id)}>{s.name}</button> : <span className="font-medium">{s.name ?? "Việc"}</span>}
            <span className={cn("min-w-0 flex-1 text-xs", s.to_date ? "text-muted-foreground" : "text-warn")}>{suggestionText(s)}</span>
            {s.to_date && <Button variant="secondary" loading={busy === s.task_id} disabled={!cfg.data} onClick={() => void accept(s)} data-testid="workload-accept">Chấp nhận</Button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Counts({ data }: { data: WorkloadData }) {
  const items = [
    { label: "Ngày quá tải", n: data.overloaded_days, tone: "text-bad", sub: "Giờ đã xếp vượt sức chứa" },
    { label: "Chưa ước giờ", n: data.no_estimate, tone: "text-warn", sub: "việc mở, tính theo giờ mặc định" },
    { label: "Chưa có hạn", n: data.unscheduled, tone: "", sub: "việc mở, chưa xếp vào ngày nào" },
    { label: "Quá hạn", n: data.overdue, tone: "text-bad", sub: "việc mở quá thời hạn" },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="group" aria-label="Tổng hợp Workload" data-testid="workload-counts">
      {items.map((i) => (
        <div key={i.label} data-testid={`workload-count-${i.label}`} className="rounded-card bg-card p-4 shadow-surface">
          <div className="text-xs text-muted-foreground">{i.label}</div>
          <div className={cn("num text-2xl font-bold tabular-nums", i.n > 0 && i.tone)}>{i.n}</div>
          <div className="text-xs text-muted-foreground">{i.sub}</div>
        </div>
      ))}
    </div>
  );
}

/**
 * The Workload of one person over 14 days (design 8.1). `personId` empty = mine (suggestions can be accepted); another person's (a Leader or a
 * Manager reading their staff) is read only.
 */
export function WorkloadView({ personId, onOpen, initialDate }: { personId?: string; onOpen?: (id: string) => void; initialDate?: string }) {
  const q = useWorkload(personId);
  const google = useGoogle(!personId);
  const [pick, setPick] = useState<string | null>(initialDate ?? null);
  if (q.isLoading) return <div className="flex flex-col gap-2"><Skeleton className="h-16 w-full" /><Skeleton className="h-24 w-full" /></div>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const data = q.data!;
  const showLink = !personId && data.calendar_linked === false && !!google.data?.configured;
  if (data.days.length === 0) return <EmptyState title="Không có ngày nào để tính" />;
  const selected = data.days.find((d) => d.date === pick) ?? data.days.find((d) => d.date === data.from) ?? data.days[0]!;
  return (
    <div className="flex flex-col gap-3" data-testid="workload-view">
      <Counts data={data} />
      {showLink && <p className="flex items-center justify-between rounded-lg bg-info-bg px-3 py-2 text-xs text-info" data-testid="workload-no-calendar">Giờ họp chưa được tính vì chưa nối Google Calendar.<Link to="/tai-khoan" className="font-medium underline">Nối lịch</Link></p>}
      <WorkloadStrip days={data.days} selected={selected.date} onSelect={setPick} />
      <DayDetail day={selected} onOpen={onOpen} showPrivate={!!personId} />
      {!personId && <Suggestions data={data} onOpen={onOpen} />}
      {data.truncated && <p className="text-xs text-muted-foreground">Có quá nhiều việc: số liệu chỉ tính các việc có hạn gần nhất.</p>}
    </div>
  );
}

/** "Workload của tôi" (design 8.1, 9.1). */
export function WorkloadScreen({ onOpen }: { onOpen: (id: string) => void }) {
  // Opening the Workload reads my own Google calendar again when the last read is old; the server signals the screen when something changed. Not asked again while the screen stays open.
  const { mutate } = useRequestCalendarSync();
  useEffect(() => { mutate(); }, [mutate]);
  return <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto" data-testid="screen-workload"><WorkloadView onOpen={onOpen} /></div>;
}

/** The thin strip above "Việc của tôi": the same 14 days, click one to open the Workload. */
export function MiniStrip({ onGo }: { onGo: () => void }) {
  const q = useWorkload();
  if (!q.data || q.data.days.length === 0) return null;
  return (
    <div className="hidden sm:block" data-testid="workload-mini">
      <WorkloadStrip days={q.data.days} onSelect={onGo} compact />
    </div>
  );
}
