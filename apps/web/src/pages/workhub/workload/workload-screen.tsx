import { Link } from "@tanstack/react-router";
import { CalendarDays } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/form";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useGoogle } from "@/lib/google";
import { useRequestCalendarSync } from "../../calendar/api";
import { cn } from "@/lib/utils";
import { patch, taskPath, useAct } from "../api";
import { PRIORITY_LABEL, vnToday, vnTime } from "../model";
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

/** The line over a day, from the server's numbers: the hours the day has ("Còn 2h25" today, "Có 8h" another day), the meetings, what the tasks need, and the difference ("Còn 2h25, họp 1h, 2 việc cần 8h → thiếu 6h35"). */
function DaySummary({ day }: { day: WDay }) {
  const today = day.date === vnToday();
  const n = day.private_min > 0 ? null : day.tasks.length;
  const left = today && day.available_min === 0 ? "Hết giờ" : `${today ? "Còn" : "Có"} ${hoursText(day.available_min)}`;
  const meet = day.meeting_min > 0 ? `, họp ${hoursText(day.meeting_min)}` : "";
  const cls = "text-xs font-normal tabular-nums text-muted-foreground";
  if (day.planned_min === 0) return <span className={cls} data-testid="workload-summary">{left}{meet}, chưa có việc</span>;
  const need = `${n ? `${n} việc ` : "việc "}cần ${hoursText(day.planned_min)}`;
  return (
    <span className={cls} data-testid="workload-summary">
      {left}{meet}, {need} → {day.overloaded ? <span className="font-semibold text-bad">thiếu {hoursText(day.over_min)}</span> : day.free_min > 0 ? `trống ${hoursText(day.free_min)}` : "vừa đủ"}
    </span>
  );
}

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
            <button type="button" onClick={() => onSelect(d.date)} aria-pressed={selected === d.date} aria-label={`${l.weekday} ${l.dm}: ${d.working ? fillText(d) : "ngày nghỉ"}${d.overloaded ? `, thiếu ${overText(d)}` : ""}`} data-testid={`workload-day-${d.date}`} data-tone={tone}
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

const HEAD = 36; // the height of the head of a column (px): the day, and under it the hours the day has
/** Meetings: a medium indigo, tasks: the accent itself. Both from the accent colour, so they follow the one the user picked and read on a light and a dark background. */
const FILL = { meeting: "color-mix(in srgb, var(--primary) 42%, var(--card))", task: "var(--primary)" } as const;
const DASH = "repeating-linear-gradient(90deg, #1e1b3a 0 5px, transparent 5px 9px)"; // dark dashes with a white halo: seen on the pale column, on the pale and the dark blocks, in both themes

/** Where the text of a block goes: the middle of the part of the block that is at least 18px tall and not cut by the line of the day (the upper part first); none when there is no such part. */
function labelSpot(lo: number, hi: number, line: number): { bottom: number; height: number } | null {
  const parts = line > lo + 1 && line < hi - 1 ? [[line + 2, hi], [lo, line - 2]] : [[lo, hi]];
  for (const [a, b] of parts) if (b! - a! >= 18) return { bottom: a!, height: b! - a! };
  return null;
}

/** The text under a column, from what the server said (free, over, overloaded): "Trống 7h", "Vừa đủ" or "Thiếu 1h30"; today after the shift with nothing planned: "Hết giờ". */
function columnNote(d: WDay): { text: string; bad: boolean } {
  if (d.overloaded) return { text: `Thiếu ${hoursText(d.over_min)}`, bad: true };
  if (d.available_min === 0 && d.planned_min === 0 && d.meeting_min === 0) return { text: "Hết giờ", bad: false };
  return { text: d.free_min > 0 ? `Trống ${hoursText(d.free_min)}` : "Vừa đủ", bad: false };
}

/**
 * The hours of each working day as a column filled from the bottom: the tasks (dark), the meetings (pale) on them, with the words in the blocks ("Việc 8h", "Họp 1h"). The dashed line of a column is the hours
 * THAT day has (`available_min`: 8h on a normal day, less and less today); the column is taller than the line, so what rises above it is what does not fit. The head of a column says the day and the hours it has,
 * the note under it ("Thiếu 6h35", "Trống 7h", "Vừa đủ", "Hết giờ") and its title say the same from the server's numbers. Saturday and Sunday are left out.
 */
function WorkloadColumns({ days, selected, onSelect }: { days: WDay[]; selected?: string; onSelect: (date: string) => void }) {
  const cfg = useWorkloadConfig();
  const work = days.filter((d) => d.working);
  const cap = Math.round((cfg.data?.params.capacity_hours ?? 0) * 60) || Math.max(1, ...work.map((d) => d.available_min));
  const top = Math.max(cap * 1.25, ...work.map((d) => d.meeting_min + d.planned_min));
  const H = 160;
  const y = (min: number) => (min / top) * H;
  const today = vnToday();
  return (
    <div className="flex flex-col gap-1" data-testid="workload-chart">
      <ul className="flex justify-end gap-3 text-xs text-muted-foreground" aria-label="Chú thích màu">
        <li className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-sm" style={{ background: FILL.task }} />Việc</li>
        <li className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-sm" style={{ background: FILL.meeting }} />Họp</li>
      </ul>
      <ul className="flex gap-2" data-testid="workload-strip">
        {work.map((d) => {
          const tone = dayTone(d);
          const l = dayLabel(d.date);
          const isToday = d.date === today;
          const note = columnNote(d);
          const name = isToday ? "Hôm nay" : `${l.weekday} ${l.dm}`;
          const sub = isToday ? (d.available_min > 0 ? `còn ${hoursText(d.available_min)}` : note.text === "Hết giờ" ? "" : "hết giờ") : hoursText(d.available_min);
          const title = `${isToday ? `Hôm nay ${l.dm}` : `${l.weekday} ${l.dm}`}: ${isToday ? "còn" : "có"} ${hoursText(d.available_min)}, việc ${hoursText(d.planned_min)}, họp ${hoursText(d.meeting_min)}, ${d.overloaded ? `thiếu ${hoursText(d.over_min)}` : d.free_min > 0 ? `trống ${hoursText(d.free_min)}` : note.text === "Hết giờ" ? "hết giờ" : "vừa đủ"}`;
          const line = y(d.available_min);
          return (
            <li key={d.date} className="min-w-0 flex-1">
              <button type="button" onClick={() => onSelect(d.date)} aria-pressed={selected === d.date} aria-label={title} title={title} data-testid={`workload-day-${d.date}`} data-tone={tone}
                className="flex w-full min-w-0 flex-col items-stretch gap-2 text-center outline-none focus-visible:ring-1 focus-visible:ring-primary">
                <span className="flex flex-col items-center justify-center leading-tight" style={{ height: HEAD }} data-testid="workload-head">
                  <span className={cn("text-xs tabular-nums", selected === d.date ? "font-semibold text-foreground" : "text-muted-foreground")}>{name}</span>
                  <span className="min-h-[14px] text-[11px] tabular-nums text-faint" data-testid="workload-head-hours">{sub}</span>
                </span>
                <span className="@container relative flex flex-col-reverse justify-start overflow-hidden rounded-xl bg-muted/60" style={{ height: H }} data-testid="workload-col">
                  <span className="block w-full" style={{ height: y(d.planned_min), background: FILL.task }} data-testid="workload-bar-task" />
                  <span className="block w-full" style={{ height: y(d.meeting_min), background: FILL.meeting }} data-testid="workload-bar-meeting" />
                  {([["task", "Việc", d.planned_min, 0, "text-primary-foreground"], ["meeting", "Họp", d.meeting_min, d.planned_min, "text-foreground"]] as const).map(([k, word, min, before, tone2]) => {
                    const spot = min > 0 ? labelSpot(y(before), Math.min(H, y(before + min)), line) : null;
                    if (!spot) return null;
                    return (
                      <span key={k} aria-hidden className="pointer-events-none absolute inset-x-0 z-[1] flex items-center justify-center overflow-hidden px-0.5" style={{ bottom: spot.bottom, height: spot.height }}>
                        <span className={cn("whitespace-nowrap text-[11px] font-semibold leading-none tabular-nums", tone2)} data-testid={`workload-label-${k}`}><span className="@max-[88px]:hidden">{word} </span>{hoursText(min)}</span>
                      </span>
                    );
                  })}
                  <span aria-hidden className="pointer-events-none absolute inset-x-0 z-[1] h-0.5 [filter:drop-shadow(0_0_1px_#fff)_drop-shadow(0_0_1px_#fff)]" style={{ bottom: line - 1, background: DASH }} data-testid="workload-capacity-line" />
                  {selected === d.date && <span aria-hidden className="absolute inset-0 z-[2] rounded-xl ring-2 ring-inset ring-primary" />}
                </span>
                <span className={cn("text-xs font-semibold tabular-nums", note.bad && "text-bad")} data-testid="workload-over">{note.text}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const hm = (iso: string): string => vnTime(iso);

const DOT: Record<string, string> = { high: "bg-bad-dot", medium: "bg-warn-dot", low: "bg-info-dot" };
const BOX = "flex min-h-0 min-w-0 flex-col rounded-[10px] border border-border-soft";
const BOX_HEAD = "flex shrink-0 items-baseline gap-1.5 border-b border-border-soft px-3 py-2 text-xs font-semibold";

/**
 * One day opened: a title row (the day and the sum), then two framed lists side by side, the meetings (about a third) and the tasks in the order the server planned them (about
 * two thirds). `fill`: the Workload screen on a desktop, the frame takes the height that is left and each list scrolls inside; otherwise the lists stop at 320px.
 */
export function DayDetail({ day, onOpen, showPrivate, fill }: { day: WDay; onOpen?: (id: string) => void; /** The one line "Việc riêng: X giờ" (reading another person: their private tasks have no names). */ showPrivate?: boolean; fill?: boolean }) {
  const l = dayLabel(day.date);
  const both = day.meetings.length > 0 && day.tasks.length > 0;
  const list = fill ? "lg:min-h-0 lg:flex-1 lg:overflow-y-auto" : "max-h-80 overflow-y-auto";
  return (
    <section className={cn("flex flex-col gap-3 rounded-card bg-card p-4 shadow-surface", fill && "lg:min-h-[220px] lg:flex-1")} data-testid="workload-detail" aria-label={`Chi tiết ${l.weekday} ${l.dm}`}>
      <h3 className="flex shrink-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-sm font-semibold">
        <span>{l.weekday} {l.dm}</span>
        {day.working ? (
          <DaySummary day={day} />
        ) : <span className="text-xs font-normal text-muted-foreground">Ngày nghỉ</span>}
      </h3>
      {(day.meetings.length > 0 || day.tasks.length > 0) ? (
        <div className={cn("grid gap-3", fill && "lg:min-h-0 lg:flex-1 lg:grid-rows-[minmax(0,1fr)]", both && "lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]")}>
          {day.meetings.length > 0 && (
            <section className={BOX} aria-label="Họp">
              <h4 className={BOX_HEAD}>Họp <span className="font-normal tabular-nums text-muted-foreground">{day.meetings.length}</span></h4>
              <ul className={list}>
                {day.meetings.map((m, i) => (
                  <li key={(m.id ?? "x") + i} className="flex h-9 items-center gap-3 px-3 text-sm hover:bg-muted/50">
                    <span className="w-[5.75rem] shrink-0 text-xs tabular-nums text-muted-foreground">{hm(m.start)} - {hm(m.end)}</span>
                    {m.id && m.name && onOpen ? <button type="button" className="min-w-0 truncate text-left hover:underline" title={m.name} onClick={() => onOpen(m.id!)}>{m.name}</button> : <span className="min-w-0 truncate text-muted-foreground" title={m.name ?? undefined}>{m.name ?? "Họp"}</span>}
                    {m.source === "google" && <CalendarDays size={13} className="shrink-0 text-muted-foreground" role="img" aria-label="Họp từ Google Calendar" data-testid="workload-google"><title>Họp từ Google Calendar</title></CalendarDays>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {day.tasks.length > 0 && (
            <section className={BOX} aria-label="Việc">
              <h4 className={BOX_HEAD}>Việc <span className="font-normal tabular-nums text-muted-foreground">{day.tasks.length}</span></h4>
              <ul className={cn(list, "divide-y divide-border-soft")}>
                {day.tasks.map((t) => (
                  <li key={t.id} className="relative grid h-9 grid-cols-[8px_minmax(0,1fr)_4.5rem_3rem_4.25rem] items-center gap-x-3 px-3 text-sm hover:bg-muted/50" data-testid="workload-task">
                    <span className={cn("size-2 rounded-full", t.priority ? (DOT[t.priority] ?? "bg-border") : "bg-border")} role="img" aria-label={t.priority ? `Ưu tiên ${(PRIORITY_LABEL[t.priority] ?? t.priority).toLowerCase()}` : "Không có ưu tiên"} />
                    {t.name && onOpen && !t.private ? <button type="button" className="min-w-0 truncate text-left before:absolute before:inset-0 hover:underline" title={t.name} onClick={() => onOpen(t.id)}>{t.name}</button> : <span className="min-w-0 truncate text-muted-foreground" title={t.name ?? undefined}>{t.name ?? "Việc riêng"}</span>}
                    <span className="text-xs text-muted-foreground">{t.priority ? (PRIORITY_LABEL[t.priority] ?? t.priority) : ""}</span>
                    <span className={cn("text-right text-xs tabular-nums", t.estimated ? "font-medium" : "font-semibold text-warn")}>{hoursText(t.minutes)}</span>
                    <span className="truncate text-xs font-medium text-warn" title={SOURCE_LABEL[t.source]} data-testid="workload-source">{t.estimated ? "" : "tạm tính"}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      ) : day.working && <p className="text-sm text-muted-foreground">Chưa có việc nào xếp vào ngày này.</p>}
      {showPrivate && day.private_min > 0 && <p className="shrink-0 text-xs text-muted-foreground" data-testid="workload-private">{privateText(day.private_min)}</p>}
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
    <section className="shrink-0 rounded-card bg-card px-4 py-3 shadow-surface" data-testid="workload-suggestions" aria-label="Đề xuất dời Lịch làm">
      <h3 className="text-sm font-semibold">Đề xuất dời Lịch làm</h3>
      <ul className="mt-1 flex max-h-28 flex-col divide-y divide-border-soft overflow-y-auto">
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
    { key: "overloaded", label: "Ngày thiếu giờ", n: data.overloaded_days, tone: "text-bad" },
    { key: "no-estimate", label: "Việc chưa có giờ dự kiến", n: data.no_estimate, tone: "text-warn" },
    { key: "unscheduled", label: "Việc chưa có hạn", n: data.unscheduled, tone: "" },
    { key: "overdue", label: "Việc quá hạn", n: data.overdue, tone: "text-bad" },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="group" aria-label="Tổng hợp Workload" data-testid="workload-counts">
      {items.map((i) => (
        <div key={i.key} data-testid={`workload-count-${i.key}`} className="rounded-card bg-card p-4 shadow-surface">
          <div className="text-xs text-muted-foreground">{i.label}</div>
          <div className={cn("num text-2xl font-bold tabular-nums", i.n > 0 && i.tone)}>{i.n}</div>
        </div>
      ))}
    </div>
  );
}

/**
 * The Workload of one person over 14 days (design 8.1). `personId` empty = mine (suggestions can be accepted); another person's (a Leader or a
 * Manager reading their staff) is read only.
 */
export function WorkloadView({ personId, onOpen, initialDate, fill }: { personId?: string; onOpen?: (id: string) => void; initialDate?: string; /** The Workload screen: on a desktop the detail takes the height that is left and the page does not scroll for a long list. */ fill?: boolean }) {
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
    <div className={cn("flex flex-col gap-3", fill && "lg:h-full")} data-testid="workload-view">
      <Counts data={data} />
      {showLink && <p className="flex items-center justify-between rounded-lg bg-info-bg px-3 py-2 text-xs text-info" data-testid="workload-no-calendar">Giờ họp chưa được tính vì chưa nối Google Calendar.<Link to="/tai-khoan" className="font-medium underline">Nối lịch</Link></p>}
      <WorkloadStrip days={data.days} selected={selected.date} onSelect={setPick} />
      {!personId && <Suggestions data={data} onOpen={onOpen} />}
      <DayDetail day={selected} onOpen={onOpen} showPrivate={!!personId} fill={fill} />
      {data.truncated && <p className="text-xs text-muted-foreground">Có quá nhiều việc: số liệu chỉ tính các việc có hạn gần nhất.</p>}
    </div>
  );
}

/** "Workload của tôi" (design 8.1, 9.1). */
export function WorkloadScreen({ onOpen }: { onOpen: (id: string) => void }) {
  // Opening the Workload reads my own Google calendar again when the last read is old; the server signals the screen when something changed. Not asked again while the screen stays open.
  const { mutate } = useRequestCalendarSync();
  useEffect(() => { mutate(); }, [mutate]);
  return <div className="scroll-room contain-scroll-y min-h-0 flex-1 overflow-y-auto" data-testid="screen-workload"><WorkloadView onOpen={onOpen} fill /></div>;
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
