import { useDroppable } from "@dnd-kit/core";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import { isoWeekday, vnTime, vnToday, weekdayName } from "../workhub/model";
import { dayId, gridDays, MODE_LABEL, monthGrid, rangeOf, slotId, stepAnchor, type CalMode } from "./calendar-model";
import { shiftMinutes, type Range } from "../workhub/workload/workload-model";

/** The grid of the Lịch (design module10 8.3, 9.2): Ngày, N ngày, Tuần, Tháng; the hour lines, the lunch break, the line of now, the strip of whole-day items. The items themselves come from the host (Workhub tasks, Google events) as render functions. */

export const HOUR_PX = 56;
/** The grid opens with this minute of the day at the top edge of the scroll area (7:30), in every mode that has hours. */
export const OPEN_AT_MIN = 7 * 60 + 30;
/** Its place in the scroll area: the hours before it plus the padding above the first hour line (`pt-3`). */
export const OPEN_SCROLL_PX = (OPEN_AT_MIN / 60) * HOUR_PX + 12;
export const SLOT = 30;
/** The hours of the night, shaded like the lunch break: from midnight to this minute, and from this minute to midnight. */
export const NIGHT_END_MIN = 7 * 60;
export const NIGHT_START_MIN = 21 * 60;
const SHADE = "pointer-events-none absolute inset-x-0 z-[1] bg-foreground/[0.045]";
export const SLOT_PX = (HOUR_PX * SLOT) / 60;
export const SLOTS = (24 * 60) / SLOT;

export const dm = (d: string): string => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

export function useNowMinute(): number {
  const read = () => { const t = vnTime(new Date().toISOString()); return Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)); };
  const [m, setM] = useState(read);
  useEffect(() => { const id = setInterval(() => setM(read()), 60_000); return () => clearInterval(id); }, []);
  return m;
}

export function useNarrow(): boolean {
  const q = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(max-width: 639px)") : null;
  const [narrow, setNarrow] = useState(!!q?.matches);
  useEffect(() => { if (!q) return; const on = () => setNarrow(q.matches); q.addEventListener("change", on); return () => q.removeEventListener("change", on); }, [q]);
  return narrow;
}

/** Mode, day count and the day in view; derives the days, the range to load and the title. */
export function useCalendarNav() {
  const today = vnToday();
  const narrow = useNarrow();
  const [mode, setMode] = useState<CalMode>(narrow ? "day" : "week");
  const [n, setN] = useState(5);
  const [anchor, setAnchor] = useState(today);
  const days = mode === "month" ? [] : gridDays(mode, anchor, n);
  const range = rangeOf(mode, anchor, n);
  const title = mode === "month" ? `Tháng ${anchor.slice(5, 7)}/${anchor.slice(0, 4)}` : days.length === 1 ? `${weekdayName(isoWeekday(days[0]!))} ${dm(days[0]!)}/${days[0]!.slice(0, 4)}` : `${dm(days[0]!)} - ${dm(days[days.length - 1]!)}/${days[days.length - 1]!.slice(0, 4)}`;
  const toDay = (d: string) => { setAnchor(d); setMode("day"); };
  return { today, mode, setMode, n, setN, anchor, setAnchor, days, range, title, toDay, step: (dir: -1 | 1) => setAnchor(stepAnchor(mode, anchor, n, dir)) };
}
export type CalendarNav = ReturnType<typeof useCalendarNav>;

/** Title, previous / today / next, and the mode switch. `before` / `after` hold the host's own buttons. */
export function CalendarToolbar({ nav, before, after, className }: { nav: CalendarNav; before?: React.ReactNode; after?: React.ReactNode; className?: string }) {
  const { mode, setMode, n, setN, setAnchor, today, title, step } = nav;
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5 px-4 pb-2.5 pt-3", className)}>
      {before}
      <button type="button" onClick={() => setAnchor(today)} className="mr-1 h-8 rounded-full border border-border bg-card px-4 text-[13px] font-medium hover:bg-border/60">Hôm nay</button>
      <button type="button" aria-label="Kỳ trước" onClick={() => step(-1)} className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-border/60 hover:text-foreground"><ChevronLeft size={18} aria-hidden /></button>
      {/* Between the two arrows; a fixed width for each mode (centred) so the arrows do not move when the title changes. */}
      <h2 className={cn("max-w-full text-center text-base font-medium tabular-nums", mode === "month" ? "min-w-[7.5rem]" : mode === "day" ? "min-w-[11rem]" : "min-w-[9.5rem]")} data-testid="cal-title">{title}</h2>
      <button type="button" aria-label="Kỳ sau" onClick={() => step(1)} className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-border/60 hover:text-foreground"><ChevronRight size={18} aria-hidden /></button>
      <span className="flex-1" />
      {after}
      {mode === "days" && <Select value={String(n)} onChange={(e) => setN(Number(e.target.value))} aria-label="Số ngày hiển thị" className="!w-auto">{Array.from({ length: 14 }, (_, i) => <option key={i} value={i + 1}>{i + 1} ngày</option>)}</Select>}
      <Segmented label="Chế độ lịch" role="radio" value={mode} onChange={setMode} items={(Object.keys(MODE_LABEL) as CalMode[]).map((m) => ({ value: m, label: m === "days" ? `${n} ngày` : MODE_LABEL[m] }))} />
    </div>
  );
}

function Slot({ day, minute }: { day: string; minute: number }) {
  const { setNodeRef, isOver } = useDroppable({ id: slotId(day, minute) });
  return <div ref={setNodeRef} data-slot style={{ height: SLOT_PX }} className={cn(minute % 60 === 0 && "border-t border-border", isOver ? "bg-primary-soft" : "hover:bg-primary-soft/50")} />;
}

const snap15 = (m: number): number => Math.round(m / 15) * 15;

/** One day of the time grid: the droppable half hours, the lunch break, the line of now; `children` are the items (absolute). With `onCreate`, dragging over empty hours (or one click) picks a time range, like Google. */
export function TimeColumn({ day, today, nowMin, lunch, onCreate, children }: { day: string; today: string; nowMin: number; lunch?: Range; onCreate?: (day: string, start: number, end: number) => void; children?: React.ReactNode }) {
  const lunchMin = lunch ? shiftMinutes(lunch) : null;
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ from: number; to: number; y0: number; moved: boolean } | null>(null);
  const minuteAt = (clientY: number): number => Math.min(1440, Math.max(0, ((clientY - box.current!.getBoundingClientRect().top) / HOUR_PX) * 60));
  return (
    <div ref={box} className="@container relative min-w-0 flex-1 border-l border-border" data-testid={`cal-day-${day}`}
      onPointerDown={onCreate ? (e) => {
        if (e.button !== 0 || e.pointerType !== "mouse" || !(e.target as HTMLElement).closest("[data-slot]")) return;
        const m = minuteAt(e.clientY);
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ from: snap15(m), to: snap15(m), y0: e.clientY, moved: false });
      } : undefined}
      onPointerMove={(e) => { if (drag) setDrag({ ...drag, to: snap15(minuteAt(e.clientY)), moved: drag.moved || Math.abs(e.clientY - drag.y0) > 6 }); }}
      onPointerUp={(e) => {
        if (!drag) return;
        e.currentTarget.releasePointerCapture(e.pointerId);
        const d = drag;
        setDrag(null);
        if (!d.moved) { const s = Math.floor(minuteAt(e.clientY) / 30) * 30; onCreate?.(day, s, Math.min(1440, s + 60)); return; }
        const a = Math.min(d.from, d.to);
        const b = Math.max(d.from, d.to);
        onCreate?.(day, a, Math.min(1440, Math.max(b, a + 15)));
      }}
      onPointerCancel={() => setDrag(null)}>
      {Array.from({ length: SLOTS }, (_, i) => <Slot key={i} day={day} minute={i * SLOT} />)}
      <div aria-hidden data-testid="cal-night-am" className={SHADE} style={{ top: 0, height: (NIGHT_END_MIN / 60) * HOUR_PX }} />
      <div aria-hidden data-testid="cal-night-pm" className={SHADE} style={{ top: (NIGHT_START_MIN / 60) * HOUR_PX, height: ((1440 - NIGHT_START_MIN) / 60) * HOUR_PX }} />
      {lunchMin && <div aria-label={`Nghỉ trưa ${lunch!.start} - ${lunch!.end}`} data-testid="cal-lunch" className={SHADE} style={{ top: (lunchMin.start / 60) * HOUR_PX, height: ((lunchMin.end - lunchMin.start) / 60) * HOUR_PX }} />}
      {/* The lane: the width the blocks are laid out in. It stops `LANE_GAP` short of the right line of the day (about 10px; 4px in a narrow column), so the blocks of two days next to each other never touch; the empty strip stays part of the day (drag or click there still creates). */}
      <div data-testid="cal-lane" className="pointer-events-none absolute inset-y-0 left-0 right-1 @min-[8rem]:right-2.5 [&>*:not(.pointer-events-none)]:pointer-events-auto">
        {children}
        {drag?.moved && <div aria-hidden data-testid="cal-ghost" className="pointer-events-none absolute inset-x-0.5 z-[3] rounded-md bg-primary/25 ring-1 ring-primary" style={{ top: (Math.min(drag.from, drag.to) / 60) * HOUR_PX, height: Math.max(8, (Math.abs(drag.to - drag.from) / 60) * HOUR_PX) }} />}
      </div>
      {day === today && <div aria-hidden className="pointer-events-none absolute -left-1 right-0 z-10 h-0.5 bg-bad-dot" style={{ top: (nowMin / 60) * HOUR_PX }}><span className="absolute left-0 -top-[3px] size-2 rounded-full bg-bad-dot" /></div>}
    </div>
  );
}

/** The strip of whole-day items of a day (a drop target for "set the day"). */
export function DayStripBox({ day, children }: { day: string; children?: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: dayId(day) });
  return <div ref={setNodeRef} data-testid={`cal-strip-${day}`} className={cn("@container min-w-0 flex-1 border-l border-border", isOver && "bg-primary-soft")}><div className="flex min-h-[34px] flex-col gap-[3px] py-1 pl-0.5 pr-1 @min-[8rem]:pr-2.5">{children}</div></div>;
}

/** Ngày, N ngày, Tuần: the heads of the days, the strip of whole-day items and the hours. `column(day)` and `strip(day)` are the host's items. */
export function TimeGrid({ days, today, nowMin, lunch, mode, column, strip, onCreate, onDayHead }: { days: string[]; today: string; nowMin: number; lunch?: Range; mode: CalMode; column: (day: string) => React.ReactNode; strip: (day: string) => React.ReactNode; onCreate?: (day: string, start: number, end: number) => void; /** A click on the head of a day opens that day (Ngày), like Google. */ onDayHead?: (day: string) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  // The grid opens with 7:30 at the top edge of the scroll area, when the screen opens and when the mode changes; a sync, a change of week or data arriving never moves it. A page opened from another one
  // is also "scrolled to the top" by the router after it renders (`scrollBoxes` in router.tsx): it asked this box to go to 0 and undid the line below, which is why the grid showed 0:00. The box says where
  // it opens in `data-open-scroll` and the router puts it there instead of at 0.
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = OPEN_SCROLL_PX; }, [mode]);
  // A little room at the right edge inside the card; the head and the all-day strip keep the same gutter as the scroll area, so the column lines match from top to bottom even when the browser always shows its scrollbar.
  return (
    <div className="flex min-h-0 flex-1 flex-col pr-2 sm:pr-4" data-testid="cal-time-grid">
      <div className="flex overflow-y-hidden [scrollbar-gutter:stable]">
        <div className="w-12 shrink-0" />
        {days.map((d) => (
          <div key={d} className="flex min-w-0 flex-1 flex-col items-center gap-0.5 border-l border-border pb-1.5 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {weekdayName(isoWeekday(d))}
            <button type="button" disabled={!onDayHead || days.length === 1} onClick={() => onDayHead?.(d)} aria-label={`Xem ngày ${dm(d)}`} data-testid={`cal-head-${d}`}
              className={cn("grid size-9 place-items-center rounded-full text-lg font-normal normal-case tracking-normal enabled:hover:bg-border/60", d === today ? "bg-primary text-primary-foreground enabled:hover:bg-primary" : "text-foreground")}>{Number(d.slice(8, 10))}</button>
          </div>
        ))}
      </div>
      <div className="flex overflow-y-hidden border-b border-border [scrollbar-gutter:stable]">
        <div className="flex w-12 shrink-0 items-start justify-end px-1 pt-1.5 whitespace-nowrap text-[10px] text-muted-foreground">Cả ngày</div>
        {days.map((d) => <DayStripBox key={d} day={d}>{strip(d)}</DayStripBox>)}
      </div>
      <div ref={scroller} data-open-scroll={OPEN_SCROLL_PX} className="contain-scroll-y min-h-[22rem] flex-1 overflow-y-auto pt-3 [scrollbar-gutter:stable]" data-testid="cal-scroll">
        <div className="flex" style={{ height: 24 * HOUR_PX }}>
          <div className="relative w-12 shrink-0">{Array.from({ length: 24 }, (_, h) => <span key={h} className="absolute right-2 -translate-y-1/2 text-[10px] leading-none tabular-nums text-muted-foreground" style={{ top: h * HOUR_PX }}>{h === 0 ? "" : `${h}:00`}</span>)}</div>
          {days.map((d) => <TimeColumn key={d} day={d} today={today} nowMin={nowMin} lunch={lunch} onCreate={onCreate}>{column(d)}</TimeColumn>)}
        </div>
      </div>
    </div>
  );
}

/** One cell of the month: the number of the day (opens the day) and the host's items. */
export function MonthCellBox({ day, month, today, onDay, onCreate, children }: { day: string; month: string; today: string; onDay: (d: string) => void; onCreate?: (d: string) => void; children?: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: dayId(day) });
  return (
    <div ref={setNodeRef} data-testid={`cal-cell-${day}`} onClick={onCreate ? (e) => { if (e.target === e.currentTarget) onCreate(day); } : undefined} className={cn("flex min-h-[100px] min-w-0 flex-col gap-[3px] border-b border-l border-border p-1.5", (isoWeekday(day) > 5 || day.slice(0, 7) !== month) && "bg-lane", day.slice(0, 7) !== month && "text-muted-foreground/60", isOver && "bg-primary-soft")}>
      <button type="button" onClick={() => onDay(day)} aria-label={`Xem ngày ${dm(day)}`} className={cn("grid size-5 place-items-center self-start rounded-full text-xs tabular-nums hover:bg-primary-soft", day === today && "bg-primary font-semibold text-primary-foreground hover:bg-primary")}>{Number(day.slice(8, 10))}</button>
      {children}
    </div>
  );
}

export function MonthGrid({ anchor, cell }: { anchor: string; cell: (day: string) => React.ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col pr-2 sm:pr-4" data-testid="cal-month-grid">
    <div className="contain-scroll-y min-h-0 flex-1 overflow-auto">
      <div className="flex min-h-full min-w-[34rem] flex-col pr-px">
        <div className="grid grid-cols-7 border-b border-border text-xs text-muted-foreground">{[1, 2, 3, 4, 5, 6, 7].map((w) => <div key={w} className="border-l border-border px-2 py-1.5">{weekdayName(w)}</div>)}</div>
        {monthGrid(anchor).map((week) => <div key={week[0]} className="grid flex-1 grid-cols-7">{week.map((d) => <div key={d} className="contents">{cell(d)}</div>)}</div>)}
      </div>
    </div>
    </div>
  );
}
