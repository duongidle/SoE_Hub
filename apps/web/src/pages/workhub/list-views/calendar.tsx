import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, pointerWithin, useDraggable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { useMemo, useRef, useState } from "react";
import { notify } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { useTaskActions, withMenu } from "../actions-context";
import { isOpenStatus, vnTime } from "../model";
import { Button } from "@/components/ui/form";
import { useGoogle } from "@/lib/google";
import { useWorkloadConfig } from "../workload/use-workload";
import { GoogleDealDialog } from "./google-events";
import { inLunch } from "../workload/workload-model";
import type { ListDetail, Task } from "../types";
import { useCalendarList, type CalItem, type CalendarList } from "../../calendar/api";
import { chipStyle, EventChip, EventResizeEdge } from "../../calendar/event-chip";
import { resizedWhen } from "../../calendar/event-model";
import { CalendarToolbar, HOUR_PX, MonthCellBox, MonthGrid, TimeGrid, useCalendarNav, useNowMinute } from "../../calendar/grid";
import { allDayOf, placeBlocks, timedBlocks } from "../../calendar/layout";
import { useEventMoves, useEventPanels } from "../../calendar/use-event-moves";
import { dayBlocks, dueOnly, onDay, parseDropId, resizedEnd, trayOf, type Block } from "./calendar-model";
import type { TaskMoves } from "./moves";
import { PriorityRing } from "./chips";

const NONE: CalItem[] = [];
const NONE_CALS: CalendarList["calendars"] = [];
type Colors = Map<string, string | null>;
interface EventHooks { colors: Colors; onEvent: (e: CalItem) => void; moves: ReturnType<typeof useEventMoves> }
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

/** What a day of the grid holds for Workhub: the tasks (left) and the Google meetings (right, read only). */
function DayItems({ day, tasks, events, onOpen, ev, onResize }: { day: string; tasks: Task[]; events: CalItem[]; onOpen: (id: string) => void; ev: EventHooks; onResize: (t: Task, day: string, endMinute: number) => void }) {
  // Tasks and Google events are laid out together: only the ones that overlap in time share the width of the day.
  const placed = useMemo(() => placeBlocks<{ task: Task } | { ev: CalItem }>([
    ...dayBlocks(tasks, day).map((b) => ({ item: { task: b.task }, start: b.start, end: b.end })),
    ...timedBlocks(events, day).map((m) => ({ item: { ev: m.item }, start: m.start, end: m.end })),
  ]), [tasks, events, day]);
  const [grow, setGrow] = useState<{ id: string; end: number } | null>(null);
  const spot = (p: { start: number; col: number; cols: number }, end: number) => ({ top: (p.start / 60) * HOUR_PX, height: Math.max(20, ((end - p.start) / 60) * HOUR_PX - 2), left: `calc(${(p.col / p.cols) * 100}% + 2px)`, width: `calc(${100 / p.cols}% - 4px)` });
  return (
    <>
      {placed.map((p) => {
        if ("ev" in p.item) {
          const e = p.item.ev;
          const key = `${e.calendar_id}|${e.event_id}`;
          const grown = ev.moves.grow?.key === key ? ev.moves.grow.end : p.end;
          return (
            <EventChip key={key} item={e} day={day} color={ev.colors.get(e.calendar_id)} dragId={`ev|${key}|${day}`} onOpen={ev.onEvent} className="absolute z-[2] flex flex-col px-1.5 py-0.5" style={spot(p, grown)}>
              <span className="block truncate font-medium">{e.title || "(Không có tiêu đề)"}</span>
              <span className="block truncate opacity-80">{vnTime(e.start)} - {vnTime(e.end)}</span>
              <EventResizeEdge item={e} start={p.start} end={p.end} onDrag={(end) => ev.moves.setGrow(end === null ? null : { key, end })} onDone={(end) => void ev.moves.commit(e, resizedWhen(day, end))} />
            </EventChip>
          );
        }
        const t = p.item.task;
        return (
          <Chip key={t.id} task={t} onOpen={onOpen} className="absolute z-[2] flex flex-col rounded-lg px-[7px] py-1" style={spot(p, grow?.id === t.id ? grow.end : p.end)}>
            <span className="block truncate font-medium">{t.kind === "meeting" ? "[Họp] " : ""}{t.name}</span>
            <span className="block truncate opacity-80">{vnTime(t.plan_start!)}{t.plan_end ? `–${vnTime(t.plan_end)}` : ""}</span>
            {canDrag(t) && <ResizeEdge block={{ task: t, start: p.start, end: p.end, col: p.col, cols: p.cols }} onDrag={(end) => setGrow(end === null ? null : { id: t.id, end })} onDone={(end) => onResize(t, day, end)} />}
          </Chip>
        );
      })}
    </>
  );
}

const evChip = (e: CalItem, day: string, ev: EventHooks, cls: string) => <EventChip key={`${e.calendar_id}|${e.event_id}|${day}`} item={e} day={day} color={ev.colors.get(e.calendar_id)} dragId={`ev|${e.calendar_id}|${e.event_id}|${day}`} onOpen={ev.onEvent} className={cls} />;

function DayStrip({ day, tasks, events, onOpen, ev }: { day: string; tasks: Task[]; events: CalItem[]; onOpen: (id: string) => void; ev: EventHooks }) {
  const due = dueOnly(tasks, day);
  return (
    <>
      {allDayOf(events, day).map((e) => evChip(e, day, ev, "px-1.5 py-1"))}
      {due.map((t) => <Chip key={t.id} task={t} onOpen={onOpen} className="px-1.5 py-px"><span className="block truncate">Hạn: {t.name}</span></Chip>)}
    </>
  );
}

function MonthCell({ day, month, today, tasks, events, onOpen, ev, onDay: toDay }: { day: string; month: string; today: string; tasks: Task[]; events: CalItem[]; onOpen: (id: string) => void; ev: EventHooks; onDay: (d: string) => void }) {
  const here = onDay(tasks, day);
  const meets = [...allDayOf(events, day), ...timedBlocks(events, day).map((b) => b.item)];
  return (
    <MonthCellBox day={day} month={month} today={today} onDay={toDay}>
      {here.slice(0, 2).map((t) => <Chip key={t.id} task={t} onOpen={onOpen} className="px-1.5 py-px"><span className="block truncate">{t.plan_start ? `${vnTime(t.plan_start)} ` : ""}{t.name}</span></Chip>)}
      {meets.slice(0, 2).map((e) => evChip(e, day, ev, "px-1 py-0.5"))}
      {meets.length > 2 && <span className="px-1 text-[11px] text-muted-foreground">+{meets.length - 2} họp</span>}
      {here.length > 2 && <button type="button" onClick={() => toDay(day)} className="self-start px-1 text-[11px] text-muted-foreground hover:text-foreground">+{here.length - 2} việc</button>}
    </MonthCellBox>
  );
}

/**
 * Lịch (design 9.2, 9.4): Ngày, N ngày, Tuần (time grids) and Tháng. Drag a task onto an hour or a day to set its Lịch làm; beyond the deadline the
 * receiver gets the "Xin dời hạn" box with the date filled in, and the giver moves the deadline. Tasks with no date wait in the tray on the side.
 */
export function Calendar({ list, rows, moves, onOpen }: { list: ListDetail; rows: Task[]; moves: TaskMoves; onOpen: (id: string) => void }) {
  const nav = useCalendarNav();
  const { today, mode, anchor, days, range, toDay } = nav;
  const [active, setActive] = useState<Task | null>(null);
  const nowMin = useNowMinute();
  const tasks = useMemo(() => rows.filter((r) => !r.parent_id && (isOpenStatus(r.status) || r.plan_start || r.due_date)), [rows]);
  const tray = useMemo(() => trayOf(rows.filter((r) => !r.parent_id)), [rows]);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }), useSensor(KeyboardSensor));
  const move = list.status === "active" || list.status === "paused";
  const lunch = useWorkloadConfig().data?.lunch;
  const [gDeal, setGDeal] = useState<CalItem | null>(null);

  const google = useGoogle();
  const gOn = !!google.data?.linked && google.data.calendar_on && google.data.status !== "revoked";
  // The same events as the Lịch menu (one query key, so one refresh updates both).
  const gcal = useCalendarList(range.from, range.to, gOn);
  const events = gcal.data?.items ?? NONE;
  const calendars = gcal.data?.calendars ?? NONE_CALS;
  const colors = useMemo<Colors>(() => new Map(calendars.map((c) => [c.id, c.color])), [calendars]);
  const moves_ = useEventMoves();
  const panels = useEventPanels({ calendars, ownerEmail: google.data?.email ?? null, footer: (item, close) => (item.id ? <Button variant="secondary" className="self-start !min-h-8 text-xs" onClick={() => { close(); setGDeal(item); }} data-testid="event-to-deal">Gắn vào deal</Button> : null) });
  const ev: EventHooks = { colors, onEvent: panels.open, moves: moves_ };
  const end = (e: DragEndEvent) => {
    if (moves_.onDragEnd(e)) return;
    setActive(null);
    const task = rows.find((r) => r.id === e.active.id);
    const to = e.over ? parseDropId(String(e.over.id)) : null;
    if (!task || !to || !move) return;
    if (lunch && to.minute !== null && inLunch(to.minute, lunch)) { notify.error(`Nghỉ trưa ${lunch.start} - ${lunch.end}: không đặt việc vào giờ này.`); return; }
    void moves.dropCalendar(task, to.day, to.minute);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="calendar">
      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(e) => { if (!moves_.onDragStart(e)) setActive(rows.find((r) => r.id === e.active.id) ?? null); }} onDragEnd={end} onDragCancel={() => { setActive(null); moves_.setDragging(null); }}>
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
            <CalendarToolbar nav={nav} />
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-border-soft">
              {mode === "month" ? (
                <MonthGrid anchor={anchor} cell={(d) => <MonthCell day={d} month={anchor.slice(0, 7)} today={today} tasks={tasks} events={events} onOpen={onOpen} ev={ev} onDay={toDay} />} />
              ) : (
                <TimeGrid days={days} today={today} nowMin={nowMin} lunch={lunch} mode={mode}
                  strip={(d) => <DayStrip day={d} tasks={tasks} events={events} onOpen={onOpen} ev={ev} />}
                  column={(d) => <DayItems day={d} tasks={tasks} events={events} ev={ev} onOpen={onOpen} onResize={(t, day, end) => { if (move) void moves.resizeCalendar(t, day, end); }} />} />
              )}
            </div>
          </div>
        </div>
        {gDeal && gDeal.id && <GoogleDealDialog event={{ id: gDeal.id, calendar_id: gDeal.calendar_id, title: gDeal.title, start: gDeal.start, end: gDeal.end, all_day: gDeal.all_day, busy: gDeal.busy }} onClose={() => setGDeal(null)} />}
        {panels.node}
        {moves_.dialog}
      <DragOverlay>{moves_.dragging ? <div className="w-44 truncate rounded-md px-2 py-1 text-xs shadow-lg" style={chipStyle(colors.get(moves_.dragging.calendar_id), true)}>{moves_.dragging.title}</div> : active ? <div className="w-44 truncate rounded-md border border-primary-border bg-primary-soft px-2 py-1 text-xs shadow-lg">{active.name}</div> : null}</DragOverlay>
      </DndContext>
    </div>
  );
}
