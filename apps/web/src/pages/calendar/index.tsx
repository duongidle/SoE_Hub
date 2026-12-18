import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, pointerWithin, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { useNavigate } from "@tanstack/react-router";
import { idToPath } from "@soe/shared";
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
import { onDay, parseDropId, dueOnly } from "../workhub/list-views/calendar-model";
import { isOpenStatus, vnTime } from "../workhub/model";
import { useWorkloadConfig } from "../workhub/workload/use-workload";
import type { Task } from "../workhub/types";
import { CAL, failed, fetchEvent, useCalendarList, useCalendarSelection, useCalendarSync, useConnectGoogle, useEventWrites, type CalItem, type CalendarList, type Scope, type SendUpdates } from "./api";
import { EventCard } from "./event-card";
import { chipStyle, EventChip, EventResizeEdge } from "./event-chip";
import { EventForm, primaryOf, QuickCreate } from "./event-form";
import { isInstanceId, movedWhen, newAllDayDraft, newDraft, resizedWhen, type Draft, type EventDetail } from "./event-model";
import { CalendarToolbar, HOUR_PX, MonthCellBox, MonthGrid, TimeGrid, useCalendarNav, useNowMinute } from "./grid";
import { allDayOf, timedBlocks, type Timed } from "./layout";
import { CalendarList as CalendarListBox, MiniMonth } from "./side";
import { WriteDialog } from "./write-dialog";

const NONE_ITEMS: CalItem[] = [];
const NONE_CALS: CalendarList["calendars"] = [];

/** One thing on the grid: an event of Google, or a task of Workhub with a planned time (read only here). */
interface Entry extends Timed { key: string; ev?: CalItem; task?: Task }

const isoOf = (w: Record<string, string>): string => (w.date ? `${w.date}T00:00:00+07:00` : new Date(w.date_time!).toISOString());

/** The first free half hour of today, else 09:00 of the day in view. */
function nextSlot(day: string, today: string, nowMin: number): [number, number] {
  const s = day === today ? Math.min(23 * 60, Math.ceil((nowMin + 1) / 30) * 30) : 540;
  return [s, Math.min(1440, s + 60)];
}

interface Pending { ev: EventDetail; item: CalItem; patch: Record<string, unknown> }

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
  const qc = useQueryClient();
  const google = useGoogle();
  const list = useCalendarList(range.from, range.to);
  const sync = useCalendarSync();
  const select = useCalendarSelection();
  const connect = useConnectGoogle();
  const { update } = useEventWrites();
  const nowMin = useNowMinute();
  const lunch = useWorkloadConfig().data?.lunch;
  const data = list.data;
  const calendars = data?.calendars ?? NONE_CALS;
  const events = data?.items ?? NONE_ITEMS;
  const colors = useMemo(() => new Map(calendars.map((c) => [c.id, c.color])), [calendars]);
  const [tasksOn, setTasksOn] = useState(true);
  const taskQ = useTaskPages("cal-page", "/workspace/tasks", { assignee_id: uid, status: "open" }, tasksOn && !!uid);
  const tasks = useMemo(() => (tasksOn ? taskQ.rows.filter((t) => !t.parent_id && isOpenStatus(t.status) && (t.plan_start || t.due_date)) : []), [taskQ.rows, tasksOn]);
  const entries = useMemo<Entry[]>(() => [
    ...events.map((e) => ({ key: `e|${e.calendar_id}|${e.event_id}`, start: e.start, end: e.end, all_day: e.all_day, ev: e })),
    ...tasks.filter((t) => t.plan_start).map((t) => ({ key: `t|${t.id}`, start: t.plan_start!, end: new Date(Date.parse(t.plan_start!) + durationOf(t) * 60_000).toISOString(), all_day: false, task: t })),
  ], [events, tasks]);

  const [open, setOpen] = useState<{ calendarId: string; eventId: string } | null>(null);
  const [quick, setQuick] = useState<Draft | null>(null);
  const [form, setForm] = useState<{ draft: Draft; event: EventDetail | null } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [dragging, setDragging] = useState<CalItem | null>(null);
  const [grow, setGrow] = useState<{ key: string; end: number } | null>(null);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }), useSensor(KeyboardSensor));

  const calId = primaryOf(calendars);
  const canCreate = !!data?.linked;
  const createAt = (day: string, s: number, e: number) => { if (canCreate) setQuick(newDraft(day, s, e, calId)); };
  const createButton = () => { const day = anchor; const [s, e] = nextSlot(day, today, nowMin); createAt(day, s, e); };
  const toggle = (id: string) => select.mutate(calendars.filter((c) => (c.id === id ? !c.selected : c.selected)).map((c) => c.id), { onError: failed });
  const openTask = (id: string) => void go({ href: `/workhub?viec=${idToPath(id)}` });

  // Write a change at once on the screen (the event moves before Google answers) and send it; a refusal reloads the real state.
  const apply = (p: Pending, scope: Scope, send: SendUpdates) => {
    const w = p.patch as { start?: Record<string, string>; end?: Record<string, string> };
    qc.setQueriesData<CalendarList>({ queryKey: [CAL, "events"] }, (old) => old && ({ ...old, items: old.items.map((i) => (i.calendar_id === p.item.calendar_id && i.event_id === p.item.event_id ? { ...i, ...(w.start ? { start: isoOf(w.start) } : {}), ...(w.end ? { end: isoOf(w.end) } : {}) } : i)) }));
    update.mutate({ calendarId: p.item.calendar_id, eventId: p.item.event_id, scope, sendUpdates: send, body: p.patch }, { onError: failed });
  };
  const commit = async (item: CalItem, patch: Record<string, unknown>) => {
    let ev: EventDetail;
    try { ev = await qc.fetchQuery({ queryKey: [CAL, "event", item.calendar_id, item.event_id], queryFn: () => fetchEvent(item.calendar_id, item.event_id), staleTime: 10_000 }); } catch (e) { failed(e); return; }
    if (ev.soe_task_id) { notify.error("Sự kiện này được ghi từ một việc trong Workhub. Sửa ở việc đó."); return; }
    if (!ev.can_edit) { notify.error("Bạn không có quyền sửa sự kiện này."); return; }
    const p = { ev, item, patch };
    if (ev.recurrence.length > 0 || ev.recurring_event_id || isInstanceId(item.event_id) || ev.attendees.some((a) => !a.self && !a.resource)) setPending(p);
    else apply(p, "this", "none");
  };
  const dropped = (e: DragEndEvent) => {
    setDragging(null);
    const data = e.active.data.current as { item: CalItem } | undefined;
    const to = e.over ? parseDropId(String(e.over.id)) : null;
    if (!data || !to) return;
    const w = movedWhen(data.item, to.day, to.minute);
    if (!w || (w.start.date_time ? Date.parse(w.start.date_time) === Date.parse(data.item.start) : isoOf(w.start) === data.item.start)) return;
    void commit(data.item, w);
  };

  const pos = (b: { start: number; end: number; col: number; cols: number }, key: string) => ({ top: (b.start / 60) * HOUR_PX, height: Math.max(20, (((grow?.key === key ? grow.end : b.end) - b.start) / 60) * HOUR_PX - 2), left: `calc(${(b.col / b.cols) * 100}% + 2px)`, width: `calc(${100 / b.cols}% - 4px)` });
  const taskChip = (t: Task, label: string, className: string, style?: React.CSSProperties) => (
    <button key={t.id} type="button" onClick={() => openTask(t.id)} style={style} data-testid="cal-task" data-task-id={t.id} aria-label={`Mở việc ${t.name}`}
      className={cn("overflow-hidden rounded-md bg-primary-soft text-left text-[11px] leading-[1.35] text-primary-hover ring-1 ring-inset ring-primary/20", t.kind === "meeting" && "bg-ai-bg text-ai", className)}>{label}</button>
  );
  const column = (day: string) => timedBlocks(entries, day).map((b) => {
    const it = b.item;
    if (it.task) return taskChip(it.task, `${vnTime(it.start)} ${it.task.name}`, "absolute z-[2] px-1.5 py-0.5", pos(b, it.key));
    const ev = it.ev!;
    return (
      <EventChip key={`${it.key}|${day}`} item={ev} day={day} color={colors.get(ev.calendar_id)} dragId={`ev|${ev.calendar_id}|${ev.event_id}|${day}`} onOpen={(i) => setOpen({ calendarId: i.calendar_id, eventId: i.event_id })} className="absolute z-[2] flex flex-col px-1.5 py-0.5" style={pos(b, it.key)}>
        <span className="block truncate font-medium">{ev.title || "(Không có tiêu đề)"}</span>
        <span className="block truncate opacity-80">{vnTime(ev.start)} - {vnTime(ev.end)}</span>
        <EventResizeEdge item={ev} start={b.start} end={b.end} onDrag={(end) => setGrow(end === null ? null : { key: it.key, end })} onDone={(end) => void commit(ev, resizedWhen(day, end))} />
      </EventChip>
    );
  });
  const evChip = (e: CalItem, day: string, cls: string) => <EventChip key={`${e.calendar_id}|${e.event_id}|${day}`} item={e} day={day} color={colors.get(e.calendar_id)} dragId={`ev|${e.calendar_id}|${e.event_id}|${day}`} onOpen={(i) => setOpen({ calendarId: i.calendar_id, eventId: i.event_id })} className={cls} />;
  const strip = (day: string) => (
    <>
      {allDayOf(events, day).map((e) => evChip(e, day, "px-1.5 py-1"))}
      {dueOnly(tasks, day).map((t) => taskChip(t, `Hạn: ${t.name}`, "px-1.5 py-px"))}
    </>
  );
  const monthCell = (day: string) => {
    const evs = [...allDayOf(events, day), ...timedBlocks(entries, day).filter((b) => b.item.ev).map((b) => b.item.ev!)];
    const ts = onDay(tasks, day);
    const shown = 3;
    const rest = evs.length + ts.length - shown;
    return (
      <MonthCellBox day={day} month={anchor.slice(0, 7)} today={today} onDay={toDay} onCreate={(d) => { if (canCreate) setQuick(newAllDayDraft(d, calId)); }}>
        {evs.slice(0, shown).map((e) => evChip(e, day, "px-1.5 py-px"))}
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
        {/* 10U-B2: ô "Tìm người" đặt ở đây (giữa lịch tháng và danh sách lịch). */}
        <div data-slot="people-search" />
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
        <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(e) => setDragging((e.active.data.current as { item: CalItem } | undefined)?.item ?? null)} onDragEnd={dropped} onDragCancel={() => setDragging(null)}>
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
          <DragOverlay>{dragging ? <div className="w-44 truncate rounded-md px-2 py-1 text-xs shadow-lg" style={chipStyle(colors.get(dragging.calendar_id), true)}>{dragging.title}</div> : null}</DragOverlay>
        </DndContext>
      </div>
      {quick && <QuickCreate initial={quick} calendars={calendars} onClose={() => setQuick(null)} onMore={(d) => { setQuick(null); setForm({ draft: d, event: null }); }} />}
      {form && <EventForm initial={form.draft} event={form.event} calendars={calendars} ownerEmail={google.data?.email ?? null} onClose={() => setForm(null)} />}
      {open && <EventCard calendarId={open.calendarId} eventId={open.eventId} calendars={calendars} onClose={() => setOpen(null)} onEdit={(e, d) => { setOpen(null); setForm({ draft: d, event: e }); }} />}
      {pending && (
        <WriteDialog title="Cập nhật sự kiện" action="Lưu" recurring={pending.ev.recurrence.length > 0 || !!pending.ev.recurring_event_id || isInstanceId(pending.item.event_id)} guests={pending.ev.attendees.some((a) => !a.self && !a.resource)} askText="Gửi email cập nhật cho khách?"
          onConfirm={(scope, send) => { apply(pending, scope, send); setPending(null); }} onClose={() => { setPending(null); void qc.invalidateQueries({ queryKey: [CAL, "events"] }); }} />
      )}
    </div>
  );
}
