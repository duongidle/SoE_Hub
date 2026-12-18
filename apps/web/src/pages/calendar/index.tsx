import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, pointerWithin, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { Button, ErrorText } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { useGoogle } from "@/lib/google";
import { useMe } from "@/lib/session";
import { cn } from "@/lib/utils";
import { useTaskPages } from "../workhub/api";
import { durationOf } from "../workhub/list-views/drag-rules";
import { onDay, dueOnly, parseDropId } from "../workhub/list-views/calendar-model";
import { useTaskMoves } from "../workhub/list-views/moves";
import { TaskPanel } from "../workhub/task-panel";
import { isOpenStatus, vnDateOf, vnTime } from "../workhub/model";
import type { Task } from "../workhub/types";
import { inLunch } from "../workhub/workload/workload-model";
import { useWorkloadConfig } from "../workhub/workload/use-workload";
import { failed, useCalendarList, useCalendarSelection, useCalendarSync, useConnectGoogle, useQuickPref, type CalItem, type CalendarList } from "./api";
import { ANCHOR_ATTR } from "./anchored";
import { chipStyle, EventChip, EventResizeEdge } from "./event-chip";
import { primaryOf } from "./event-form";
import { hhmm, newAllDayDraft, newDraft, resizedWhen, toMinutes, type Draft } from "./event-model";
import { CalendarToolbar, HOUR_PX, MonthCellBox, MonthGrid, TimeGrid, useCalendarNav, useNowMinute } from "./grid";
import { allDayOf, timedBlocks, type Timed } from "./layout";
import { PeopleList, PeopleSearch, PersonCard, PersonChip, personEntry, useOverlay, type PersonEntry } from "./people";
import { QuickCreate } from "./quick-create";
import { CalendarList as CalendarListBox, MiniMonth } from "./side";
import { TaskChip, TaskResizeEdge } from "./task-chip";
import { useEventMoves, useEventPanels } from "./use-event-moves";

const NONE_ITEMS: CalItem[] = [];
const NONE_CALS: CalendarList["calendars"] = [];

/** One thing on the grid: an event of Google, or a task of Workhub with a planned time, or someone else's event. */
interface Entry extends Timed { key: string; ev?: CalItem; task?: Task; person?: PersonEntry }

/** The first free half hour of today, else 09:00 of the day in view. */
function nextSlot(day: string, today: string, nowMin: number): [number, number] {
  const s = day === today ? Math.min(23 * 60, Math.ceil((nowMin + 1) / 30) * 30) : 540;
  return [s, Math.min(1440, s + 60)];
}

const anchorOfDraft = (): HTMLElement | null => document.querySelector<HTMLElement>(`[${ANCHOR_ATTR}]`);

/**
 * Lịch (design module10 8.3): the calendar of Google in SoE Hub, laid out like Google Calendar. Google keeps the events; this screen reads them (the server answers from its cache and
 * syncs behind), and every write goes to Google at once. A click or a drag on empty hours opens the small box beside a temporary block: Sự kiện goes to Google, Việc goes to Workhub
 * with the hours as Lịch làm. The grid is the one of the Lịch view of Workhub (pages/calendar/grid.tsx).
 */
export function CalendarPage() {
  const nav = useCalendarNav();
  const { today, mode, anchor, days, range, toDay, setAnchor } = nav;
  const me = useMe().data;
  const uid = me?.user.id ?? "";
  const qc = useQueryClient();
  const google = useGoogle();
  const list = useCalendarList(range.from, range.to);
  const sync = useCalendarSync();
  const select = useCalendarSelection();
  const connect = useConnectGoogle();
  const moves = useEventMoves();
  const taskMoves = useTaskMoves(uid);
  const overlay = useOverlay(range.from, range.to);
  useQuickPref();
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
  const [draft, setDraft] = useState<{ d: Draft; n: number } | null>(null);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [activeTask, setActiveTask] = useState<Task | null>(null);
  const [taskGrow, setTaskGrow] = useState<{ id: string; end: number } | null>(null);
  const panels = useEventPanels({ calendars, ownerEmail: google.data?.email ?? null });
  const { grow, setGrow } = moves;
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }), useSensor(KeyboardSensor));

  const calId = primaryOf(calendars);
  const canCreate = !!data?.linked;
  const openDraft = (d: Draft) => { panels.close(); setDraft((x) => ({ d, n: (x?.n ?? 0) + 1 })); };
  const createAt = (day: string, s: number, e: number) => { if (canCreate) openDraft(newDraft(day, s, e, calId)); };
  const createButton = () => {
    if (!canCreate) return;
    if (mode === "month") { openDraft(newAllDayDraft(anchor, calId)); return; }
    const day = days.includes(today) ? today : days[0] ?? anchor;
    const [s, e] = nextSlot(day, today, nowMin);
    createAt(day, s, e);
  };
  const toggle = (id: string) => select.mutate(calendars.filter((c) => (c.id === id ? !c.selected : c.selected)).map((c) => c.id), { onError: failed });
  const openTask = (id: string) => setOpenTaskId(id);

  const pos = (b: { start: number; end: number; col: number; cols: number }, key: string) => ({ top: (b.start / 60) * HOUR_PX, height: Math.max(20, (((grow?.key === key ? grow.end : b.end) - b.start) / 60) * HOUR_PX - 2), left: `calc(${(b.col / b.cols) * 100}% + 2px)`, width: `calc(${100 / b.cols}% - 4px)` });
  const dragEnd = (e: DragEndEvent) => {
    if (moves.onDragEnd(e)) return;
    setActiveTask(null);
    const task = (e.active.data.current as { task?: Task } | undefined)?.task;
    const to = e.over ? parseDropId(String(e.over.id)) : null;
    if (!task || !to) return;
    if (lunch && to.minute !== null && inLunch(to.minute, lunch)) { notify.error(`Nghỉ trưa ${lunch.start} - ${lunch.end}: không đặt việc vào giờ này.`); return; }
    void taskMoves.dropCalendar(task, to.day, to.minute);
  };

  /** The block of the new item while its box is open (the time typed in the box moves it). */
  const temp = draft?.d ?? null;
  const tempText = temp ? (temp.summary.trim() || "(Không có tiêu đề)") : "";
  const tempBlock = (day: string) => {
    if (!temp || temp.allDay || temp.startDate !== day) return null;
    const s = toMinutes(temp.startTime);
    const e = temp.endDate > temp.startDate ? 1440 : Math.max(s + 15, toMinutes(temp.endTime));
    return (
      <div key="temp" {...{ [ANCHOR_ATTR]: "" }} data-testid="cal-temp" className="pointer-events-none absolute inset-x-0.5 z-[5] overflow-hidden rounded-md bg-primary px-1.5 py-0.5 text-[11px] leading-[1.35] text-primary-foreground shadow-md" style={{ top: (s / 60) * HOUR_PX, height: Math.max(20, ((e - s) / 60) * HOUR_PX - 2) }}>
        <span className="block truncate font-medium">{tempText}</span>
        <span className="block truncate opacity-90">{temp.startTime} - {temp.endDate > temp.startDate ? hhmm(0) : temp.endTime}</span>
      </div>
    );
  };
  const tempChip = (day: string) => (temp?.allDay && temp.startDate <= day && day <= temp.endDate ? <div key="temp" {...{ [ANCHOR_ATTR]: "" }} data-testid="cal-temp" className="pointer-events-none truncate rounded-md bg-primary px-1.5 py-0.5 text-[11px] text-primary-foreground">{tempText}</div> : null);

  const taskChip = (t: Task, label: string, className: string, style?: React.CSSProperties) => <TaskChip key={t.id} task={t} onOpen={openTask} className={className} style={style}><span className="block truncate">{label}</span></TaskChip>;
  const column = (day: string) => [
    ...timedBlocks(entries, day).map((b) => {
      const it = b.item;
      const short = b.end - b.start <= 30;
      if (it.person) return personChip(it.person, "absolute z-[2] px-1.5 py-0.5", pos(b, it.key), true);
      if (it.task) {
        const t = it.task;
        const growEnd = taskGrow?.id === t.id ? taskGrow.end : b.end;
        return (
          <TaskChip key={t.id} task={t} onOpen={openTask} className="absolute z-[2] flex flex-col px-1.5 py-0.5" style={{ top: (b.start / 60) * HOUR_PX, height: Math.max(20, ((growEnd - b.start) / 60) * HOUR_PX - 2), left: `calc(${(b.col / b.cols) * 100}% + 2px)`, width: `calc(${100 / b.cols}% - 4px)` }}>
            <span className="block truncate font-medium">{t.kind === "meeting" ? "[Họp] " : ""}{t.name}</span>
            {!short && <span className="block truncate opacity-80">{vnTime(it.start)}{t.plan_end ? ` - ${vnTime(t.plan_end)}` : ""}</span>}
            <TaskResizeEdge task={t} start={b.start} end={b.end} onDrag={(end) => setTaskGrow(end === null ? null : { id: t.id, end })} onDone={(end) => { void taskMoves.resizeCalendar(t, day, end); }} />
          </TaskChip>
        );
      }
      const ev = it.ev!;
      return (
        <EventChip key={`${it.key}|${day}`} item={ev} day={day} color={colors.get(ev.calendar_id)} dragId={`ev|${ev.calendar_id}|${ev.event_id}|${day}`} onOpen={panels.open} className="absolute z-[2] flex flex-col px-1.5 py-0.5" style={pos(b, it.key)}>
          {short ? <span className="block truncate"><span className="font-semibold">{ev.title || "(Không có tiêu đề)"}</span>, {vnTime(ev.start)}</span> : (
            <>
              <span className="block truncate font-semibold">{ev.title || "(Không có tiêu đề)"}</span>
              <span className="block truncate">{vnTime(ev.start)} - {vnTime(ev.end)}</span>
            </>
          )}
          <EventResizeEdge item={ev} start={b.start} end={b.end} onDrag={(end) => setGrow(end === null ? null : { key: it.key, end })} onDone={(end) => void moves.commit(ev, resizedWhen(day, end))} />
        </EventChip>
      );
    }),
    tempBlock(day),
  ];
  const evChip = (e: CalItem, day: string, cls: string) => <EventChip key={`${e.calendar_id}|${e.event_id}|${day}`} item={e} day={day} color={colors.get(e.calendar_id)} dragId={`ev|${e.calendar_id}|${e.event_id}|${day}`} onOpen={panels.open} className={cls}><span className="block truncate font-medium">{e.title || "(Không có tiêu đề)"}</span></EventChip>;
  const personChip = (p: PersonEntry, cls: string, style?: React.CSSProperties, timed?: boolean) => (
    <PersonChip key={`${p.key}|${style ? "t" : "s"}`} entry={p} onOpen={setWho} className={cls} style={style}>
      <span className="block truncate font-medium">{p.who.label}</span>
      {timed && <span className="block truncate opacity-80">{vnTime(p.start)} - {vnTime(p.end)}</span>}
    </PersonChip>
  );
  const strip = (day: string) => (
    <>
      {allDayOf(entries, day).map((it) => (it.person ? personChip(it.person, "px-1.5 py-0.5") : it.ev ? evChip(it.ev, day, "px-1.5 py-0.5") : null))}
      {dueOnly(tasks, day).map((t) => taskChip(t, `Hạn: ${t.name}`, "px-1.5 py-px opacity-80"))}
      {tempChip(day)}
    </>
  );
  const monthCell = (day: string) => {
    const evs = [...allDayOf(entries, day), ...timedBlocks(entries, day).map((b) => b.item)].filter((it) => it.ev || it.person);
    const ts = onDay(tasks, day);
    const shown = 3;
    const rest = evs.length + ts.length - shown;
    return (
      <MonthCellBox day={day} month={anchor.slice(0, 7)} today={today} onDay={toDay} onCreate={(d) => { if (canCreate) openDraft(newAllDayDraft(d, calId)); }}>
        {evs.slice(0, shown).map((it) => (it.person ? personChip(it.person, "px-1.5 py-px") : evChip(it.ev!, day, "px-1.5 py-px")))}
        {ts.slice(0, Math.max(0, shown - evs.length)).map((t) => taskChip(t, `${t.plan_start ? `${vnTime(t.plan_start)} ` : ""}${t.name}`, "px-1.5 py-px"))}
        {rest > 0 && <button type="button" onClick={() => toDay(day)} className="self-start rounded px-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground">+{rest} nữa</button>}
        {tempChip(day)}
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
      <aside aria-label="Lịch" className="contain-scroll-y hidden w-[256px] shrink-0 flex-col gap-5 overflow-y-auto border-r border-border-soft px-4 py-4 lg:flex">
        <button type="button" disabled={!canCreate} onClick={createButton} data-testid="calendar-create"
          className="inline-flex h-12 items-center gap-3 self-start rounded-full border border-border bg-card pl-4 pr-6 text-sm font-medium shadow-surface transition-shadow hover:shadow-md disabled:opacity-50">
          <Plus size={22} aria-hidden className="text-primary" />Tạo
        </button>
        <MiniMonth anchor={anchor} today={today} inView={range} onPick={(d) => { setAnchor(d); }} />
        <PeopleSearch o={overlay} />
        <CalendarListBox calendars={calendars} onToggle={toggle} tasksOn={tasksOn} onTasks={setTasksOn} busy={select.isPending} />
        <PeopleList o={overlay} />
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {banner && (
          <div role="status" className="flex flex-wrap items-center gap-3 border-b border-warn-border bg-warn-bg px-5 py-2 text-sm" data-testid="calendar-banner">
            <span>{banner.text}</span>
            {banner.action && <Button variant="secondary" className="!min-h-8 text-xs" loading={connect.isPending} onClick={() => connect.mutate()} data-testid="calendar-connect">{banner.action}</Button>}
          </div>
        )}
        {data?.last_error && !banner && <p role="status" className="border-b border-border-soft px-5 py-1.5 text-xs text-warn">Lần đọc Google gần nhất lỗi: {data.last_error}</p>}
        <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(e) => { if (!moves.onDragStart(e)) setActiveTask((e.active.data.current as { task?: Task } | undefined)?.task ?? null); }} onDragEnd={dragEnd} onDragCancel={() => { moves.setDragging(null); setActiveTask(null); }}>
          <CalendarToolbar nav={nav} before={(
            <button type="button" aria-label="Tạo" disabled={!canCreate} onClick={createButton} className="mr-1 grid size-8 place-items-center rounded-full border border-border bg-card text-primary hover:bg-muted disabled:opacity-50 lg:hidden" data-testid="calendar-create-small"><Plus size={18} aria-hidden /></button>
          )} after={(
            <button type="button" aria-label="Làm mới" title="Làm mới" disabled={!data?.linked || sync.isPending} onClick={() => sync.mutate(undefined, { onError: failed })} className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50" data-testid="calendar-refresh">
              <RefreshCw size={15} aria-hidden className={cn((sync.isPending || data?.syncing) && "animate-spin motion-reduce:animate-none")} />
            </button>
          )} />
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-border-soft" data-testid="calendar">
            {list.isError ? <div className="p-5"><ErrorText error={list.error} /></div> : mode === "month" ? (
              <MonthGrid anchor={anchor} cell={monthCell} />
            ) : (
              <TimeGrid days={days} today={today} nowMin={nowMin} lunch={lunch} mode={mode} column={column} strip={strip} onCreate={canCreate ? createAt : undefined} onDayHead={toDay} />
            )}
          </div>
          <DragOverlay>{moves.dragging ? <div className="w-44 truncate rounded-md px-2 py-1 text-xs shadow-lg" style={chipStyle(colors.get(moves.dragging.calendar_id), true)}>{moves.dragging.title}</div> : activeTask ? <div className="w-44 truncate rounded-md border border-primary/30 bg-primary-soft px-2 py-1 text-xs text-primary-hover shadow-lg">{activeTask.name}</div> : null}</DragOverlay>
        </DndContext>
      </div>
      {draft && (
        <QuickCreate key={draft.n} draft={draft.d} onDraft={(d) => setDraft({ d, n: draft.n })} calendars={calendars} anchor={anchorOfDraft} onClose={() => setDraft(null)}
          onMore={(d) => { setDraft(null); panels.edit(d, null); }}
          onTaskCreated={(t) => { setTasksOn(true); void qc.invalidateQueries({ queryKey: ["ws"] }); const d = t.plan_start ? vnDateOf(t.plan_start) : t.due_date; if (d && (d < range.from || d > range.to)) setAnchor(d); }} />
      )}
      {panels.node}
      {moves.dialog}
      {taskMoves.dialog}
      {openTaskId && uid && <TaskPanel key={openTaskId} id={openTaskId} me={uid} onClose={() => setOpenTaskId(null)} onOpenTask={setOpenTaskId} />}
      {who && <PersonCard entry={who} onClose={() => setWho(null)} />}
    </div>
  );
}
