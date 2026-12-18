import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, pointerWithin, useSensor, useSensors } from "@dnd-kit/core";
import { useNavigate } from "@tanstack/react-router";
import { idToPath } from "@soe/shared";
import { Plus, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { Button, ErrorText } from "@/components/ui/form";
import { useGoogle } from "@/lib/google";
import { useMe } from "@/lib/session";
import { cn } from "@/lib/utils";
import { useTaskPages } from "../workhub/api";
import { durationOf } from "../workhub/list-views/drag-rules";
import { onDay, dueOnly } from "../workhub/list-views/calendar-model";
import { isOpenStatus, vnTime } from "../workhub/model";
import { useWorkloadConfig } from "../workhub/workload/use-workload";
import type { Task } from "../workhub/types";
import { failed, useCalendarList, useCalendarSelection, useCalendarSync, useConnectGoogle, type CalItem, type CalendarList } from "./api";
import { chipStyle, EventChip, EventResizeEdge } from "./event-chip";
import { primaryOf, QuickCreate } from "./event-form";
import { newAllDayDraft, newDraft, resizedWhen, type Draft } from "./event-model";
import { CalendarToolbar, HOUR_PX, MonthCellBox, MonthGrid, TimeGrid, useCalendarNav, useNowMinute } from "./grid";
import { allDayOf, timedBlocks, type Timed } from "./layout";
import { CalendarList as CalendarListBox, MiniMonth } from "./side";
import { PeopleSearch, PersonCard, PersonChip, personEntry, useOverlay, type PersonEntry } from "./people";
import { useEventMoves, useEventPanels } from "./use-event-moves";

const NONE_ITEMS: CalItem[] = [];
const NONE_CALS: CalendarList["calendars"] = [];

/** One thing on the grid: an event of Google, or a task of Workhub with a planned time (read only here). */
interface Entry extends Timed { key: string; ev?: CalItem; task?: Task; person?: PersonEntry }

/** The first free half hour of today, else 09:00 of the day in view. */
function nextSlot(day: string, today: string, nowMin: number): [number, number] {
  const s = day === today ? Math.min(23 * 60, Math.ceil((nowMin + 1) / 30) * 30) : 540;
  return [s, Math.min(1440, s + 60)];
}

/**
 * Lịch (design module10 8.3): the calendar of Google in SoE Hub. Google keeps the events; this screen reads them (the server answers from its cache and
 * syncs behind), and every write goes to Google at once. The grid is the one of the Lịch view of Workhub (pages/calendar/grid.tsx).
 */
export function CalendarPage() {
  const nav = useCalendarNav();
  const { today, mode, anchor, days, range, toDay, setAnchor } = nav;
  const me = useMe().data;
  const uid = me?.user.id ?? "";
  const go = useNavigate();
  const google = useGoogle();
  const list = useCalendarList(range.from, range.to);
  const sync = useCalendarSync();
  const select = useCalendarSelection();
  const connect = useConnectGoogle();
  const moves = useEventMoves();
  const overlay = useOverlay(range.from, range.to);
  const nowMin = useNowMinute();
  const lunch = useWorkloadConfig().data?.lunch;
  const data = list.data;
  const calendars = data?.calendars ?? NONE_CALS;
  const events = data?.items ?? NONE_ITEMS;
  const colors = useMemo(() => new Map(calendars.map((c) => [c.id, c.color])), [calendars]);
  const [tasksOn, setTasksOn] = useState(true);
  const taskQ = useTaskPages("cal-page", "/workspace/tasks", { assignee_id: uid, status: "open" }, tasksOn && !!uid);
  const tasks = useMemo(() => (tasksOn ? taskQ.rows.filter((t) => !t.parent_id && isOpenStatus(t.status) && (t.plan_start || t.due_date)) : []), [taskQ.rows, tasksOn]);
  const people = useMemo(() => overlay.shown.map(personEntry), [overlay.shown]);
  const entries = useMemo<Entry[]>(() => [
    ...people.map((p) => ({ key: p.key, start: p.start, end: p.end, all_day: p.all_day, person: p })),
    ...events.map((e) => ({ key: `e|${e.calendar_id}|${e.event_id}`, start: e.start, end: e.end, all_day: e.all_day, ev: e })),
    ...tasks.filter((t) => t.plan_start).map((t) => ({ key: `t|${t.id}`, start: t.plan_start!, end: new Date(Date.parse(t.plan_start!) + durationOf(t) * 60_000).toISOString(), all_day: false, task: t })),
  ], [events, tasks, people]);

  const [who, setWho] = useState<PersonEntry | null>(null);
  const [quick, setQuick] = useState<Draft | null>(null);
  const panels = useEventPanels({ calendars, ownerEmail: google.data?.email ?? null });
  const { grow, setGrow } = moves;
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }), useSensor(KeyboardSensor));

  const calId = primaryOf(calendars);
  const canCreate = !!data?.linked;
  const createAt = (day: string, s: number, e: number) => { if (canCreate) setQuick(newDraft(day, s, e, calId)); };
  const createButton = () => { const day = anchor; const [s, e] = nextSlot(day, today, nowMin); createAt(day, s, e); };
  const toggle = (id: string) => select.mutate(calendars.filter((c) => (c.id === id ? !c.selected : c.selected)).map((c) => c.id), { onError: failed });
  const openTask = (id: string) => void go({ href: `/workhub?viec=${idToPath(id)}` });

  const pos = (b: { start: number; end: number; col: number; cols: number }, key: string) => ({ top: (b.start / 60) * HOUR_PX, height: Math.max(20, (((grow?.key === key ? grow.end : b.end) - b.start) / 60) * HOUR_PX - 2), left: `calc(${(b.col / b.cols) * 100}% + 2px)`, width: `calc(${100 / b.cols}% - 4px)` });
  const taskChip = (t: Task, label: string, className: string, style?: React.CSSProperties) => (
    <button key={t.id} type="button" onClick={() => openTask(t.id)} style={style} data-testid="cal-task" data-task-id={t.id} aria-label={`Mở việc ${t.name}`}
      className={cn("overflow-hidden rounded-md bg-primary-soft text-left text-[11px] leading-[1.35] text-primary-hover ring-1 ring-inset ring-primary/20", t.kind === "meeting" && "bg-ai-bg text-ai", className)}>{label}</button>
  );
  const column = (day: string) => timedBlocks(entries, day).map((b) => {
    const it = b.item;
    if (it.person) return personChip(it.person, "absolute z-[2] px-1.5 py-0.5", pos(b, it.key), true);
    if (it.task) return taskChip(it.task, `${vnTime(it.start)} ${it.task.name}`, "absolute z-[2] px-1.5 py-0.5", pos(b, it.key));
    const ev = it.ev!;
    return (
      <EventChip key={`${it.key}|${day}`} item={ev} day={day} color={colors.get(ev.calendar_id)} dragId={`ev|${ev.calendar_id}|${ev.event_id}|${day}`} onOpen={(i) => panels.open(i)} className="absolute z-[2] flex flex-col px-1.5 py-0.5" style={pos(b, it.key)}>
        <span className="block truncate font-medium">{ev.title || "(Không có tiêu đề)"}</span>
        <span className="block truncate opacity-80">{vnTime(ev.start)} - {vnTime(ev.end)}</span>
        <EventResizeEdge item={ev} start={b.start} end={b.end} onDrag={(end) => setGrow(end === null ? null : { key: it.key, end })} onDone={(end) => void moves.commit(ev, resizedWhen(day, end))} />
      </EventChip>
    );
  });
  const evChip = (e: CalItem, day: string, cls: string) => <EventChip key={`${e.calendar_id}|${e.event_id}|${day}`} item={e} day={day} color={colors.get(e.calendar_id)} dragId={`ev|${e.calendar_id}|${e.event_id}|${day}`} onOpen={(i) => panels.open(i)} className={cls} />;
  const personChip = (p: PersonEntry, cls: string, style?: React.CSSProperties, timed?: boolean) => (
    <PersonChip key={`${p.key}|${style ? "t" : "s"}`} entry={p} onOpen={setWho} className={cls} style={style}>
      <span className="block truncate font-medium">{p.who.label}</span>
      {timed && <span className="block truncate opacity-80">{vnTime(p.start)} - {vnTime(p.end)}</span>}
    </PersonChip>
  );
  const strip = (day: string) => (
    <>
      {allDayOf(entries, day).map((it) => (it.person ? personChip(it.person, "px-1.5 py-1") : it.ev ? evChip(it.ev, day, "px-1.5 py-1") : null))}
      {dueOnly(tasks, day).map((t) => taskChip(t, `Hạn: ${t.name}`, "px-1.5 py-px"))}
    </>
  );
  const monthCell = (day: string) => {
    const evs = [...allDayOf(entries, day), ...timedBlocks(entries, day).map((b) => b.item)].filter((it) => it.ev || it.person);
    const ts = onDay(tasks, day);
    const shown = 3;
    const rest = evs.length + ts.length - shown;
    return (
      <MonthCellBox day={day} month={anchor.slice(0, 7)} today={today} onDay={toDay} onCreate={(d) => { if (canCreate) setQuick(newAllDayDraft(d, calId)); }}>
        {evs.slice(0, shown).map((it) => (it.person ? personChip(it.person, "px-1.5 py-px") : evChip(it.ev!, day, "px-1.5 py-px")))}
        {ts.slice(0, Math.max(0, shown - evs.length)).map((t) => taskChip(t, `${t.plan_start ? `${vnTime(t.plan_start)} ` : ""}${t.name}`, "px-1.5 py-px"))}
        {rest > 0 && <button type="button" onClick={() => toDay(day)} className="self-start px-1 text-[11px] text-muted-foreground hover:text-foreground">+{rest} nữa</button>}
      </MonthCellBox>
    );
  };

  const banner = (() => {
    if (google.data && !google.data.configured) return { text: "Hệ thống chưa bật kết nối Google nên chưa xem được Google Calendar.", action: null };
    if (!data) return null;
    if (data.state === "revoked") return { text: "Google đã thu hồi quyền truy cập Lịch.", action: "Nối lại Google" };
    if (data.state === "needs_reconsent") return { text: "Cần nối lại Google để tạo, sửa sự kiện và tìm người.", action: "Nối lại Google" };
    if (!data.linked) return { text: "Chưa nối Google Calendar.", action: "Nối Google Calendar" };
    return null;
  })();

  return (
    <div className="flex min-h-0 flex-1" data-testid="calendar-page">
      <aside aria-label="Lịch" className="contain-scroll-y hidden w-[256px] shrink-0 flex-col gap-5 overflow-y-auto border-r border-border-soft px-3 py-4 lg:flex">
        <MiniMonth anchor={anchor} today={today} inView={range} onPick={(d) => { setAnchor(d); }} />
        <PeopleSearch o={overlay} />
        {calendars.length > 0 && <CalendarListBox calendars={calendars} onToggle={toggle} tasksOn={tasksOn} onTasks={setTasksOn} busy={select.isPending} />}
        {calendars.length === 0 && <CalendarListBox calendars={[]} onToggle={toggle} tasksOn={tasksOn} onTasks={setTasksOn} />}
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {banner && (
          <div role="status" className="flex flex-wrap items-center gap-3 border-b border-warn-border bg-warn-bg px-5 py-2 text-sm" data-testid="calendar-banner">
            <span>{banner.text}</span>
            {banner.action && <Button variant="secondary" className="!min-h-8 text-xs" loading={connect.isPending} onClick={() => connect.mutate()} data-testid="calendar-connect">{banner.action}</Button>}
          </div>
        )}
        {data?.last_error && !banner && <p role="status" className="border-b border-border-soft px-5 py-1.5 text-xs text-warn">Lần đọc Google gần nhất lỗi: {data.last_error}</p>}
        <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(e) => void moves.onDragStart(e)} onDragEnd={(e) => void moves.onDragEnd(e)} onDragCancel={() => moves.setDragging(null)}>
          <CalendarToolbar nav={nav} after={(
            <>
              <button type="button" aria-label="Làm mới" title="Làm mới" disabled={!data?.linked || sync.isPending} onClick={() => sync.mutate(undefined, { onError: failed })} className="grid size-7 place-items-center rounded-lg bg-muted text-muted-foreground hover:text-foreground disabled:opacity-50" data-testid="calendar-refresh">
                <RefreshCw size={14} aria-hidden className={cn((sync.isPending || data?.syncing) && "animate-spin motion-reduce:animate-none")} />
              </button>
              <Button className="!min-h-8 text-xs" disabled={!canCreate} onClick={createButton} data-testid="calendar-create"><Plus size={14} aria-hidden />Tạo</Button>
            </>
          )} />
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-border-soft" data-testid="calendar">
            {list.isError ? <div className="p-5"><ErrorText error={list.error} /></div> : mode === "month" ? (
              <MonthGrid anchor={anchor} cell={monthCell} />
            ) : (
              <TimeGrid days={days} today={today} nowMin={nowMin} lunch={lunch} mode={mode} column={column} strip={strip} onCreate={canCreate ? createAt : undefined} />
            )}
          </div>
          <DragOverlay>{moves.dragging ? <div className="w-44 truncate rounded-md px-2 py-1 text-xs shadow-lg" style={chipStyle(colors.get(moves.dragging.calendar_id), true)}>{moves.dragging.title}</div> : null}</DragOverlay>
        </DndContext>
      </div>
      {quick && <QuickCreate initial={quick} calendars={calendars} onClose={() => setQuick(null)} onMore={(d) => { setQuick(null); panels.edit(d, null); }} />}
      {panels.node}
      {moves.dialog}
      {who && <PersonCard entry={who} onClose={() => setWho(null)} />}
    </div>
  );
}
