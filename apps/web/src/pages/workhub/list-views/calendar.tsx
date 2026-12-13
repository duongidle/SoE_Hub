import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Select } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { notify } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { useTaskActions, withMenu } from "../actions-context";
import { isOpenStatus, isoWeekday, vnTime, vnToday, weekdayName } from "../model";
import { useGoogle, useGoogleEvents, type GoogleEvent } from "@/lib/google";
import { useWorkloadConfig } from "../workload/use-workload";
import { GoogleChip, GoogleDealDialog } from "./google-events";
import { googleAllDay, googleDayBlocks } from "./google-model";
import { inLunch, shiftMinutes, type Range } from "../workload/workload-model";
import type { ListDetail, Task } from "../types";
import { dayBlocks, dayId, dueOnly, gridDays, MODE_LABEL, monthGrid, onDay, parseDropId, resizedEnd, slotId, rangeOf, stepAnchor, trayOf, type Block, type CalMode } from "./calendar-model";
import type { TaskMoves } from "./moves";
import { PriorityRing } from "./chips";

const HOUR_PX = 56;
const SLOT = 30;
const SLOT_PX = (HOUR_PX * SLOT) / 60;
const SLOTS = (24 * 60) / SLOT;
const FIRST_VISIBLE_HOUR = 7;

const NONE: GoogleEvent[] = [];
const dm = (d: string): string => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const canDrag = (t: Task): boolean => isOpenStatus(t.status);

/** A task you can drag onto the calendar. `className` shapes it where it sits. */
function Chip({ task, onOpen, className, style, children, plain }: { task: Task; onOpen: (id: string) => void; className?: string; style?: React.CSSProperties; children?: React.ReactNode; /** No tone (the tray rows paint their own card). */ plain?: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, data: { task }, disabled: !canDrag(task) });
  const act = useTaskActions();
  return (
    <div ref={setNodeRef} {...attributes} {...withMenu(listeners, act?.menuPropsOf(task.id))} style={style} role="button" tabIndex={0} aria-label={`Mở việc ${task.name}`} data-testid="cal-task" data-task-id={task.id}
      onClick={() => onOpen(task.id)} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) onOpen(task.id); }}
      className={cn("touch-manipulation overflow-hidden rounded-md text-left text-[11px] leading-[1.35]", !plain && (task.kind === "meeting" ? "bg-ai-bg text-ai ring-1 ring-inset ring-ai-dot/25" : "bg-primary-soft text-primary-hover ring-1 ring-inset ring-primary/20"), !isOpenStatus(task.status) && "line-through opacity-60", isDragging && "opacity-30", className)}>
      {children ?? task.name}
    </div>
  );
}

function Slot({ day, minute }: { day: string; minute: number }) {
  const { setNodeRef, isOver } = useDroppable({ id: slotId(day, minute) });
  return <div ref={setNodeRef} style={{ height: SLOT_PX }} className={cn(minute % 60 === 0 && "border-t border-lane", isOver && "bg-primary-soft")} />;
}

/** The bottom edge of a block: drag it to change the length of Lịch làm (design 9.4). It does not start the drag of the block itself. */
function ResizeEdge({ block, onDrag, onDone }: { block: Block; onDrag: (end: number | null) => void; onDone: (end: number) => void }) {
  const from = useRef<number | null>(null);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const endAt = (e: React.PointerEvent) => resizedEnd(block.start, block.end, e.clientY - from.current!, HOUR_PX);
  return (
    <div role="separator" aria-orientation="horizontal" aria-label={`Đổi độ dài của ${block.task.name}`} data-testid="cal-resize" data-task-id={block.task.id}
      onPointerDown={(e) => { e.stopPropagation(); from.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); }}
      onMouseDown={stop} onTouchStart={stop} onClick={stop} onKeyDown={stop}
      onPointerMove={(e) => { if (from.current !== null) onDrag(endAt(e)); }}
      onPointerUp={(e) => { if (from.current === null) return; const end = endAt(e); from.current = null; onDrag(null); onDone(end); }}
      onPointerCancel={() => { from.current = null; onDrag(null); }}
      className="absolute inset-x-0 bottom-0 z-10 h-2.5 cursor-ns-resize touch-none after:absolute after:inset-x-1/3 after:bottom-0.5 after:h-0.5 after:rounded-full after:bg-primary/40 hover:after:bg-primary" />
  );
}

function DayColumn({ day, tasks, events, today, nowMin, lunch, onOpen, onGoogle, onResize }: { day: string; tasks: Task[]; events: GoogleEvent[]; today: string; nowMin: number; lunch?: Range; onOpen: (id: string) => void; onGoogle: (e: GoogleEvent) => void; onResize: (t: Task, day: string, endMinute: number) => void }) {
  const blocks = useMemo(() => dayBlocks(tasks, day), [tasks, day]);
  const meets = useMemo(() => googleDayBlocks(events, day), [events, day]);
  // With Google meetings on the day, the tasks keep the left part and the meetings (read only) the right part, so neither covers the other.
  const lane = meets.length > 0 ? 62 : 100;
  const [grow, setGrow] = useState<{ id: string; end: number } | null>(null);
  const lunchMin = lunch ? shiftMinutes(lunch) : null;
  return (
    <div className="relative min-w-0 flex-1 border-l border-border-soft" data-testid={`cal-day-${day}`}>
      {Array.from({ length: SLOTS }, (_, i) => <Slot key={i} day={day} minute={i * SLOT} />)}
      {lunchMin && <div aria-label={`Nghỉ trưa ${lunch!.start} - ${lunch!.end}`} data-testid="cal-lunch" className="pointer-events-none absolute inset-x-0 z-[1] overflow-hidden [background-image:repeating-linear-gradient(135deg,var(--workspace)_0_6px,var(--lane)_6px_12px)]" style={{ top: (lunchMin.start / 60) * HOUR_PX, height: ((lunchMin.end - lunchMin.start) / 60) * HOUR_PX }}/>}
      {meets.map((m) => (
        <GoogleChip key={m.event.id} event={m.event} onOpen={onGoogle} className="absolute z-[2] px-1.5 py-0.5" style={{ top: (m.start / 60) * HOUR_PX, height: Math.max(20, ((m.end - m.start) / 60) * HOUR_PX - 2), left: `calc(${lane + ((100 - lane) * m.col) / m.cols}% + 1px)`, width: `calc(${(100 - lane) / m.cols}% - 3px)` }}>
          <span className="block truncate font-medium"><span className="font-semibold">[M]</span> {m.event.title}</span>
          <span className="block truncate text-[11px] opacity-80">{vnTime(m.event.start)} - {vnTime(m.event.end)}</span>
        </GoogleChip>
      ))}
      {blocks.map((b: Block) => (
        <Chip key={b.task.id} task={b.task} onOpen={onOpen} className="absolute z-[2] flex flex-col rounded-lg px-[7px] py-1" style={{ top: (b.start / 60) * HOUR_PX, height: Math.max(20, (((grow?.id === b.task.id ? grow.end : b.end) - b.start) / 60) * HOUR_PX - 2), left: `calc(${((b.col / b.cols) * lane)}% + 3px)`, width: `calc(${lane / b.cols}% - 6px)` }}>
          <span className="block truncate font-medium">{b.task.kind === "meeting" ? "[Họp] " : ""}{b.task.name}</span>
          <span className="block truncate opacity-80">{vnTime(b.task.plan_start!)}{b.task.plan_end ? `–${vnTime(b.task.plan_end)}` : ""}</span>
          {canDrag(b.task) && <ResizeEdge block={b} onDrag={(end) => setGrow(end === null ? null : { id: b.task.id, end })} onDone={(end) => onResize(b.task, day, end)} />}
        </Chip>
      ))}
      {day === today && <div aria-hidden className="pointer-events-none absolute -left-1 right-0 z-10 h-0.5 bg-bad-dot" style={{ top: (nowMin / 60) * HOUR_PX }}><span className="absolute left-0 -top-[3px] size-2 rounded-full bg-bad-dot" /></div>}
    </div>
  );
}

function DayStrip({ day, tasks, events, onOpen, onGoogle }: { day: string; tasks: Task[]; events: GoogleEvent[]; onOpen: (id: string) => void; onGoogle: (e: GoogleEvent) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: dayId(day) });
  const due = dueOnly(tasks, day);
  return (
    <div ref={setNodeRef} data-testid={`cal-strip-${day}`} className={cn("flex min-h-[34px] min-w-0 flex-1 flex-col gap-[3px] border-l border-border-soft p-1", isOver && "bg-primary-soft")}>
      {googleAllDay(events, day).map((e) => <GoogleChip key={e.id} event={e} onOpen={onGoogle} className="px-1.5 py-1" />)}
      {due.map((t) => <Chip key={t.id} task={t} onOpen={onOpen} className="px-1.5 py-px"><span className="block truncate">Hạn: {t.name}</span></Chip>)}
    </div>
  );
}

function MonthCell({ day, month, today, tasks, events, onOpen, onGoogle, onDay: toDay }: { day: string; month: string; today: string; tasks: Task[]; events: GoogleEvent[]; onOpen: (id: string) => void; onGoogle: (e: GoogleEvent) => void; onDay: (d: string) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: dayId(day) });
  const here = onDay(tasks, day);
  const meets = [...googleAllDay(events, day), ...googleDayBlocks(events, day).map((b) => b.event)];
  return (
    <div ref={setNodeRef} data-testid={`cal-cell-${day}`} className={cn("flex min-h-[100px] min-w-0 flex-col gap-[3px] border-b border-l border-border-soft p-1.5", (isoWeekday(day) > 5 || day.slice(0, 7) !== month) && "bg-workspace", day.slice(0, 7) !== month && "text-faint", isOver && "bg-primary-soft")}>
      <button type="button" onClick={() => toDay(day)} aria-label={`Xem ngày ${dm(day)}`} className={cn("grid size-5 place-items-center self-start rounded-full text-xs tabular-nums hover:bg-primary-soft", day === today && "bg-primary font-semibold text-primary-foreground hover:bg-primary")}>{Number(day.slice(8, 10))}</button>
      {here.slice(0, 2).map((t) => <Chip key={t.id} task={t} onOpen={onOpen} className="px-1.5 py-px"><span className="block truncate">{t.plan_start ? `${vnTime(t.plan_start)} ` : ""}{t.name}</span></Chip>)}
      {meets.slice(0, 2).map((e) => <GoogleChip key={e.id} event={e} onOpen={onGoogle} className="px-1 py-0.5" />)}
      {meets.length > 2 && <span className="px-1 text-[11px] text-muted-foreground">+{meets.length - 2} họp</span>}
      {here.length > 2 && <button type="button" onClick={() => toDay(day)} className="self-start px-1 text-[11px] text-muted-foreground hover:text-foreground">+{here.length - 2} việc</button>}
    </div>
  );
}

function useNowMinute(): number {
  const read = () => { const t = vnTime(new Date().toISOString()); return Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)); };
  const [m, setM] = useState(read);
  useEffect(() => { const id = setInterval(() => setM(read()), 60_000); return () => clearInterval(id); }, []);
  return m;
}

function useNarrow(): boolean {
  const q = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(max-width: 639px)") : null;
  const [narrow, setNarrow] = useState(!!q?.matches);
  useEffect(() => { if (!q) return; const on = () => setNarrow(q.matches); q.addEventListener("change", on); return () => q.removeEventListener("change", on); }, [q]);
  return narrow;
}

/**
 * Lịch (design 9.2, 9.4): Ngày, N ngày, Tuần (time grids) and Tháng. Drag a task onto an hour or a day to set its Lịch làm; beyond the deadline the
 * receiver gets the "Xin dời hạn" box with the date filled in, and the giver moves the deadline. Tasks with no date wait in the tray on the side.
 */
export function Calendar({ list, rows, moves, onOpen }: { list: ListDetail; rows: Task[]; moves: TaskMoves; onOpen: (id: string) => void }) {
  const today = vnToday();
  const narrow = useNarrow();
  const [mode, setMode] = useState<CalMode>(narrow ? "day" : "week");
  const [n, setN] = useState(5);
  const [anchor, setAnchor] = useState(today);
  const [active, setActive] = useState<Task | null>(null);
  const nowMin = useNowMinute();
  const scroller = useRef<HTMLDivElement>(null);
  const tasks = useMemo(() => rows.filter((r) => !r.parent_id && (isOpenStatus(r.status) || r.plan_start || r.due_date)), [rows]);
  const tray = useMemo(() => trayOf(rows.filter((r) => !r.parent_id)), [rows]);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }), useSensor(KeyboardSensor));
  const move = list.status === "active" || list.status === "paused";
  const lunch = useWorkloadConfig().data?.lunch;
  const [gDeal, setGDeal] = useState<GoogleEvent | null>(null);
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = FIRST_VISIBLE_HOUR * HOUR_PX; }, [mode]);

  const days = mode === "month" ? [] : gridDays(mode, anchor, n);
  const range = rangeOf(mode, anchor, n);
  const google = useGoogle();
  const gOn = !!google.data?.linked && google.data.calendar_on && google.data.status !== "revoked";
  const events = useGoogleEvents(range.from, range.to, gOn).data?.items ?? NONE;
  const title = mode === "month" ? `Tháng ${anchor.slice(5, 7)}/${anchor.slice(0, 4)}` : days.length === 1 ? `${weekdayName(isoWeekday(days[0]!))} ${dm(days[0]!)}/${days[0]!.slice(0, 4)}` : `${dm(days[0]!)} - ${dm(days[days.length - 1]!)}/${days[days.length - 1]!.slice(0, 4)}`;
  const end = (e: DragEndEvent) => {
    setActive(null);
    const task = rows.find((r) => r.id === e.active.id);
    const to = e.over ? parseDropId(String(e.over.id)) : null;
    if (!task || !to || !move) return;
    if (lunch && to.minute !== null && inLunch(to.minute, lunch)) { notify.error(`Nghỉ trưa ${lunch.start} - ${lunch.end}: không đặt việc vào giờ này.`); return; }
    void moves.dropCalendar(task, to.day, to.minute);
  };
  const toDay = (d: string) => { setAnchor(d); setMode("day"); };

  const dayHead = (d: string) => (
    <div key={d} className="min-w-0 flex-1 border-l border-border-soft px-2 pb-1.5 pt-2 text-xs text-muted-foreground">{weekdayName(isoWeekday(d))} <span className={d === today ? "inline-grid size-[22px] place-items-center rounded-full bg-primary font-semibold text-primary-foreground" : "font-semibold text-foreground"}>{Number(d.slice(8, 10))}</span></div>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="calendar">
      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(e) => setActive(rows.find((r) => r.id === e.active.id) ?? null)} onDragEnd={end} onDragCancel={() => setActive(null)}>
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <aside aria-label="Việc chưa có ngày" data-testid="cal-tray" hidden={mode === "month"} className="flex max-h-48 shrink-0 flex-col gap-1.5 border-b border-border-soft px-3 py-4 lg:max-h-none lg:w-[232px] lg:border-b-0 lg:border-r">
            <h3 className="flex items-baseline justify-between text-[13px] font-semibold text-foreground">Chưa có ngày <span className="text-xs font-normal tabular-nums text-muted-foreground">{tray.length}</span></h3>
            <p className="mb-1 text-xs text-muted-foreground">Kéo việc vào lịch để đặt Lịch làm. Thời hạn giữ nguyên.</p>
            <div className="contain-scroll-y flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
              {tray.map((t) => (
                <Chip key={t.id} task={t} onOpen={onOpen} plain className="flex items-center gap-2 rounded-[10px] border border-border-soft bg-card px-2.5 py-2 text-xs leading-normal">
                  <PriorityRing priority={t.priority} className="size-3" />
                  <span className="min-w-0 flex-1 truncate">{t.name}</span>
                </Chip>
              ))}
              {tray.length === 0 && <p className="py-1 text-xs text-faint">Mọi việc đã có ngày.</p>}
            </div>
          </aside>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center gap-2.5 px-5 pb-2.5 pt-4">
              <h2 className="text-lg font-semibold tabular-nums" data-testid="cal-title">{title}</h2>
              <button type="button" aria-label="Kỳ trước" onClick={() => setAnchor(stepAnchor(mode, anchor, n, -1))} className="grid size-7 place-items-center rounded-lg bg-muted text-muted-foreground hover:text-foreground"><ChevronLeft size={16} aria-hidden /></button>
              <button type="button" onClick={() => setAnchor(today)} className="h-7 rounded-lg bg-muted px-2.5 text-xs hover:bg-selected">Hôm nay</button>
              <button type="button" aria-label="Kỳ sau" onClick={() => setAnchor(stepAnchor(mode, anchor, n, 1))} className="grid size-7 place-items-center rounded-lg bg-muted text-muted-foreground hover:text-foreground"><ChevronRight size={16} aria-hidden /></button>
              <span className="flex-1" />
              {mode === "days" && <Select value={String(n)} onChange={(e) => setN(Number(e.target.value))} aria-label="Số ngày hiển thị" className="!w-auto">{Array.from({ length: 14 }, (_, i) => <option key={i} value={i + 1}>{i + 1} ngày</option>)}</Select>}
              <Segmented tone="accent" label="Chế độ lịch" role="radio" value={mode} onChange={setMode} items={(Object.keys(MODE_LABEL) as CalMode[]).map((m) => ({ value: m, label: m === "days" ? `${n} ngày` : MODE_LABEL[m] }))} />
            </div>
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-border-soft">
              {mode === "month" ? (
                <div className="contain-scroll-y min-h-0 flex-1 overflow-auto">
                  <div className="min-w-[34rem] pr-px">
                    <div className="grid grid-cols-7 border-b border-border-soft text-xs text-muted-foreground">{[1, 2, 3, 4, 5, 6, 7].map((w) => <div key={w} className="border-l border-border-soft px-2 py-1.5">{weekdayName(w)}</div>)}</div>
                    {monthGrid(anchor).map((week) => <div key={week[0]} className="grid grid-cols-7">{week.map((d) => <MonthCell key={d} day={d} month={anchor.slice(0, 7)} today={today} tasks={tasks} events={events} onOpen={onOpen} onGoogle={setGDeal} onDay={toDay} />)}</div>)}
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex">
                    <div className="w-12 shrink-0" />
                    {days.map(dayHead)}
                  </div>
                  <div className="flex border-b border-border-soft">
                    <div className="flex w-12 shrink-0 items-start justify-end px-1 pt-1.5 text-[10px] text-faint">Cả ngày</div>
                    {days.map((d) => <DayStrip key={d} day={d} tasks={tasks} events={events} onOpen={onOpen} onGoogle={setGDeal} />)}
                  </div>
                  <div ref={scroller} className="contain-scroll-y min-h-[22rem] flex-1 overflow-y-auto" style={{ maxHeight: "60dvh" }} data-testid="cal-scroll">
                    <div className="flex" style={{ height: 24 * HOUR_PX }}>
                      <div className="relative w-12 shrink-0">{Array.from({ length: 24 }, (_, h) => <span key={h} className="absolute right-1.5 -translate-y-1.5 text-[10px] tabular-nums text-faint" style={{ top: h * HOUR_PX }}>{h === 0 ? "" : `${h}:00`}</span>)}</div>
                      {days.map((d) => <DayColumn key={d} day={d} tasks={tasks} events={events} onGoogle={setGDeal} today={today} nowMin={nowMin} lunch={lunch} onOpen={onOpen} onResize={(t, day, end) => { if (move) void moves.resizeCalendar(t, day, end); }} />)}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
        {gDeal && <GoogleDealDialog event={gDeal} onClose={() => setGDeal(null)} />}
      <DragOverlay>{active ? <div className="w-44 truncate rounded-md border border-primary-border bg-primary-soft px-2 py-1 text-xs shadow-lg">{active.name}</div> : null}</DragOverlay>
      </DndContext>
    </div>
  );
}
