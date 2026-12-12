import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Select } from "@/components/ui/form";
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

const HOUR_PX = 52;
const SLOT = 30;
const SLOT_PX = (HOUR_PX * SLOT) / 60;
const SLOTS = (24 * 60) / SLOT;
const FIRST_VISIBLE_HOUR = 7;

const NONE: GoogleEvent[] = [];
const dm = (d: string): string => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const canDrag = (t: Task): boolean => isOpenStatus(t.status);

/** A task you can drag onto the calendar. `className` shapes it where it sits. */
function Chip({ task, onOpen, className, style, children }: { task: Task; onOpen: (id: string) => void; className?: string; style?: React.CSSProperties; children?: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, data: { task }, disabled: !canDrag(task) });
  const act = useTaskActions();
  return (
    <div ref={setNodeRef} {...attributes} {...withMenu(listeners, act?.menuPropsOf(task.id))} style={style} role="button" tabIndex={0} aria-label={`Mở việc ${task.name}`} data-testid="cal-task" data-task-id={task.id}
      onClick={() => onOpen(task.id)} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) onOpen(task.id); }}
      className={cn("touch-manipulation overflow-hidden rounded-md border text-left text-xs leading-tight", task.kind === "meeting" ? "border-info-border bg-info-bg text-info" : "border-primary-border bg-primary-soft text-foreground", !isOpenStatus(task.status) && "line-through opacity-60", isDragging && "opacity-30", className)}>
      {children ?? task.name}
    </div>
  );
}

function Slot({ day, minute }: { day: string; minute: number }) {
  const { setNodeRef, isOver } = useDroppable({ id: slotId(day, minute) });
  return <div ref={setNodeRef} style={{ height: SLOT_PX }} className={cn(minute % 60 === 0 ? "border-t border-border-soft" : "border-t border-dashed border-border-soft/50", isOver && "bg-primary-soft")} />;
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
    <div className={cn("relative min-w-0 flex-1 border-l border-border-soft", day === today && "bg-primary-soft/20")} data-testid={`cal-day-${day}`}>
      {Array.from({ length: SLOTS }, (_, i) => <Slot key={i} day={day} minute={i * SLOT} />)}
      {lunchMin && <div aria-label={`Nghỉ trưa ${lunch!.start} - ${lunch!.end}`} data-testid="cal-lunch" className="pointer-events-none absolute inset-x-0 z-[1] flex items-center justify-center overflow-hidden bg-muted/70 text-[11px] text-faint [background-image:repeating-linear-gradient(135deg,transparent_0_6px,rgb(0_0_0/0.04)_6px_12px)]" style={{ top: (lunchMin.start / 60) * HOUR_PX, height: ((lunchMin.end - lunchMin.start) / 60) * HOUR_PX }}>Nghỉ trưa</div>}
      {meets.map((m) => (
        <GoogleChip key={m.event.id} event={m.event} onOpen={onGoogle} className="absolute z-[2] px-1.5 py-0.5" style={{ top: (m.start / 60) * HOUR_PX, height: Math.max(20, ((m.end - m.start) / 60) * HOUR_PX - 2), left: `calc(${lane + ((100 - lane) * m.col) / m.cols}% + 1px)`, width: `calc(${(100 - lane) / m.cols}% - 3px)` }}>
          <span className="block truncate font-medium"><span className="font-semibold">[M]</span> {m.event.title}</span>
          <span className="block truncate text-[11px] opacity-80">{vnTime(m.event.start)} - {vnTime(m.event.end)}</span>
        </GoogleChip>
      ))}
      {blocks.map((b: Block) => (
        <Chip key={b.task.id} task={b.task} onOpen={onOpen} className="absolute z-[2] px-1.5 py-0.5" style={{ top: (b.start / 60) * HOUR_PX, height: Math.max(20, (((grow?.id === b.task.id ? grow.end : b.end) - b.start) / 60) * HOUR_PX - 2), left: `calc(${((b.col / b.cols) * lane)}% + 1px)`, width: `calc(${lane / b.cols}% - 3px)` }}>
          <span className="block truncate font-medium">{b.task.name}</span>
          <span className="block truncate text-[11px] opacity-80">{vnTime(b.task.plan_start!)}{b.task.plan_end ? ` - ${vnTime(b.task.plan_end)}` : ""}</span>
          {canDrag(b.task) && <ResizeEdge block={b} onDrag={(end) => setGrow(end === null ? null : { id: b.task.id, end })} onDone={(end) => onResize(b.task, day, end)} />}
        </Chip>
      ))}
      {day === today && <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-bad" style={{ top: (nowMin / 60) * HOUR_PX }}><span className="absolute -left-1 -top-[5px] size-2 rounded-full bg-bad" /></div>}
    </div>
  );
}

function DayStrip({ day, tasks, events, onOpen, onGoogle }: { day: string; tasks: Task[]; events: GoogleEvent[]; onOpen: (id: string) => void; onGoogle: (e: GoogleEvent) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: dayId(day) });
  const due = dueOnly(tasks, day);
  return (
    <div ref={setNodeRef} data-testid={`cal-strip-${day}`} className={cn("flex min-h-9 min-w-0 flex-1 flex-col gap-1 border-l border-border-soft p-1", isOver && "bg-primary-soft")}>
      {googleAllDay(events, day).map((e) => <GoogleChip key={e.id} event={e} onOpen={onGoogle} className="px-1.5 py-1" />)}
      {due.map((t) => <Chip key={t.id} task={t} onOpen={onOpen} className="px-1.5 py-1"><span className="block truncate"><span className="text-muted-foreground">Hạn </span>{t.name}</span></Chip>)}
    </div>
  );
}

function MonthCell({ day, month, today, tasks, events, onOpen, onGoogle, onDay: toDay }: { day: string; month: string; today: string; tasks: Task[]; events: GoogleEvent[]; onOpen: (id: string) => void; onGoogle: (e: GoogleEvent) => void; onDay: (d: string) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: dayId(day) });
  const here = onDay(tasks, day);
  const meets = [...googleAllDay(events, day), ...googleDayBlocks(events, day).map((b) => b.event)];
  return (
    <div ref={setNodeRef} data-testid={`cal-cell-${day}`} className={cn("flex min-h-[92px] min-w-0 flex-col gap-0.5 border-l border-t border-border-soft p-1", day.slice(0, 7) !== month && "bg-muted/40 text-faint", isOver && "bg-primary-soft")}>
      <button type="button" onClick={() => toDay(day)} aria-label={`Xem ngày ${dm(day)}`} className={cn("grid size-7 place-items-center self-start rounded-full text-xs tabular-nums hover:bg-primary-soft", day === today && "bg-primary font-semibold text-primary-foreground hover:bg-primary")}>{Number(day.slice(8, 10))}</button>
      {here.slice(0, 2).map((t) => <Chip key={t.id} task={t} onOpen={onOpen} className="px-1 py-0.5"><span className="block truncate">{t.plan_start ? `${vnTime(t.plan_start)} ` : ""}{t.name}</span></Chip>)}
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

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="calendar">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Chế độ lịch" role="radio" size="sm" value={mode} onChange={setMode} items={(Object.keys(MODE_LABEL) as CalMode[]).map((m) => ({ value: m, label: MODE_LABEL[m] }))} />
        {mode === "days" && <Select value={String(n)} onChange={(e) => setN(Number(e.target.value))} aria-label="Số ngày hiển thị" className="!w-auto">{Array.from({ length: 14 }, (_, i) => <option key={i} value={i + 1}>{i + 1} ngày</option>)}</Select>}
        <div className="flex items-center gap-1">
          <Button variant="ghost" className="!px-2" aria-label="Kỳ trước" onClick={() => setAnchor(stepAnchor(mode, anchor, n, -1))}><ChevronLeft size={16} aria-hidden /></Button>
          <Button variant="secondary" onClick={() => setAnchor(today)}>Hôm nay</Button>
          <Button variant="ghost" className="!px-2" aria-label="Kỳ sau" onClick={() => setAnchor(stepAnchor(mode, anchor, n, 1))}><ChevronRight size={16} aria-hidden /></Button>
        </div>
        <span className="text-sm font-semibold tabular-nums" data-testid="cal-title">{title}</span>
      </div>
      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(e) => setActive(rows.find((r) => r.id === e.active.id) ?? null)} onDragEnd={end} onDragCancel={() => setActive(null)}>
        <div className="flex min-h-0 flex-1 flex-col gap-2 lg:flex-row">
          <aside aria-label="Việc chưa có ngày" data-testid="cal-tray" className="flex max-h-48 shrink-0 flex-col rounded-card border border-border-soft bg-card lg:max-h-none lg:w-56">
            <h3 className="flex items-center gap-1.5 px-3 pb-1.5 pt-3 text-[13px] font-semibold text-foreground" title="Kéo việc vào lịch để đặt Lịch làm. Thời hạn giữ nguyên.">Chưa có ngày <span className="text-xs font-normal tabular-nums text-faint">{tray.length}</span></h3>
            <div className="contain-scroll-y flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pb-2">
              {tray.map((t) => <Chip key={t.id} task={t} onOpen={onOpen} className="px-2 py-1.5 text-sm" />)}
              {tray.length === 0 && <p className="px-1 py-2 text-xs text-faint">Mọi việc đã có ngày.</p>}
            </div>
          </aside>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-card border border-border-soft bg-card">
            {mode === "month" ? (
              <div className="contain-scroll-y min-h-0 flex-1 overflow-auto">
                <div className="min-w-[34rem]">
                  <div className="grid grid-cols-7 border-b border-border-soft text-center text-xs text-muted-foreground">{[1, 2, 3, 4, 5, 6, 7].map((w) => <div key={w} className="py-1.5">{weekdayName(w)}</div>)}</div>
                  {monthGrid(anchor).map((week) => <div key={week[0]} className="grid grid-cols-7">{week.map((d) => <MonthCell key={d} day={d} month={anchor.slice(0, 7)} today={today} tasks={tasks} events={events} onOpen={onOpen} onGoogle={setGDeal} onDay={toDay} />)}</div>)}
                </div>
              </div>
            ) : (
              <>
                <div className="flex border-b border-border-soft">
                  <div className="w-12 shrink-0" />
                  {days.map((d) => <div key={d} className={cn("min-w-0 flex-1 border-l border-border-soft py-1.5 text-center text-xs", d === today ? "font-semibold text-primary" : "text-muted-foreground")}>{weekdayName(isoWeekday(d))} {dm(d)}</div>)}
                </div>
                <div className="flex border-b border-border-soft">
                  <div className="flex w-12 shrink-0 items-center justify-center text-[11px] text-faint">Cả ngày</div>
                  {days.map((d) => <DayStrip key={d} day={d} tasks={tasks} events={events} onOpen={onOpen} onGoogle={setGDeal} />)}
                </div>
                <div ref={scroller} className="contain-scroll-y min-h-[22rem] flex-1 overflow-y-auto" style={{ maxHeight: "60dvh" }} data-testid="cal-scroll">
                  <div className="flex" style={{ height: 24 * HOUR_PX }}>
                    <div className="relative w-12 shrink-0">{Array.from({ length: 24 }, (_, h) => <span key={h} className="absolute right-1 -translate-y-1/2 text-[11px] tabular-nums text-faint" style={{ top: h * HOUR_PX }}>{h === 0 ? "" : `${h}:00`}</span>)}</div>
                    {days.map((d) => <DayColumn key={d} day={d} tasks={tasks} events={events} onGoogle={setGDeal} today={today} nowMin={nowMin} lunch={lunch} onOpen={onOpen} onResize={(t, day, end) => { if (move) void moves.resizeCalendar(t, day, end); }} />)}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
        {gDeal && <GoogleDealDialog event={gDeal} onClose={() => setGDeal(null)} />}
      <DragOverlay>{active ? <div className="w-44 truncate rounded-md border border-primary-border bg-primary-soft px-2 py-1 text-xs shadow-lg">{active.name}</div> : null}</DragOverlay>
      </DndContext>
    </div>
  );
}
