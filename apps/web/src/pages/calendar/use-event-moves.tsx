import type { DragEndEvent, DragStartEvent } from "@dnd-kit/core";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { notify } from "@/components/ui/toast";
import { parseDropId } from "../workhub/list-views/calendar-model";
import { CAL, failed, fetchEvent, useEventWrites, type CalItem, type CalendarInfo, type CalendarList, type Scope, type SendUpdates } from "./api";
import { EventCard } from "./event-card";
import { EventForm } from "./event-form";
import { isInstanceId, movedWhen, type Draft, type EventDetail } from "./event-model";
import { WriteDialog } from "./write-dialog";

/** Moving and opening events of Google: shared by the Lịch menu and the Lịch view of Workhub, so both behave the same (design module10 8.3). */

const isoOf = (w: Record<string, string>): string => (w.date ? `${w.date}T00:00:00+07:00` : new Date(w.date_time!).toISOString());

interface Pending { ev: EventDetail; item: CalItem; patch: Record<string, unknown> }

/** Drag and edge-drag of events: a change shows at once, then goes to Google; a series or an event with guests asks first which events and whether to email. */
export function useEventMoves() {
  const qc = useQueryClient();
  const { update } = useEventWrites();
  const [pending, setPending] = useState<Pending | null>(null);
  const [dragging, setDragging] = useState<CalItem | null>(null);
  const [grow, setGrow] = useState<{ key: string; end: number } | null>(null);

  const apply = (p: Pending, scope: Scope, send: SendUpdates) => {
    const w = p.patch as { start?: Record<string, string>; end?: Record<string, string> };
    qc.setQueriesData<CalendarList>({ queryKey: [CAL, "events"] }, (old) => old && ({ ...old, items: old.items.map((i) => (i.calendar_id === p.item.calendar_id && i.event_id === p.item.event_id ? { ...i, ...(w.start ? { start: isoOf(w.start) } : {}), ...(w.end ? { end: isoOf(w.end) } : {}) } : i)) }));
    update.mutate({ calendarId: p.item.calendar_id, eventId: p.item.event_id, scope, sendUpdates: send, body: p.patch }, { onError: failed });
  };
  const commit = async (item: CalItem, patch: Record<string, unknown>) => {
    let ev: EventDetail;
    try { ev = await qc.fetchQuery({ queryKey: [CAL, "event", item.calendar_id, item.event_id], queryFn: () => fetchEvent(item.calendar_id, item.event_id), staleTime: 10_000 }); } catch (e) { failed(e); return; }
    if (ev.soe_task_id) { notify.error("Sự kiện này được ghi từ một việc trong Workhub. Sửa ở việc đó."); return; }
    if (!ev.can_edit) { notify.error("Không có quyền sửa sự kiện này."); return; }
    const p = { ev, item, patch };
    if (ev.recurrence.length > 0 || ev.recurring_event_id || isInstanceId(item.event_id) || ev.attendees.some((a) => !a.self && !a.resource)) setPending(p);
    else apply(p, "this", "none");
  };
  /** True when the drag was an event (the host handles its own items otherwise). */
  const onDragStart = (e: DragStartEvent): boolean => {
    const item = (e.active.data.current as { item?: CalItem } | undefined)?.item;
    if (!item) return false;
    setDragging(item);
    return true;
  };
  const onDragEnd = (e: DragEndEvent): boolean => {
    const item = (e.active.data.current as { item?: CalItem } | undefined)?.item;
    if (!item) return false;
    setDragging(null);
    const to = e.over ? parseDropId(String(e.over.id)) : null;
    if (!to) return true;
    const w = movedWhen(item, to.day, to.minute);
    if (!w || (w.start.date_time ? Date.parse(w.start.date_time) === Date.parse(item.start) : isoOf(w.start) === item.start)) return true;
    void commit(item, w);
    return true;
  };
  const dialog = pending && (
    <WriteDialog title="Cập nhật sự kiện" action="Lưu" recurring={pending.ev.recurrence.length > 0 || !!pending.ev.recurring_event_id || isInstanceId(pending.item.event_id)} guests={pending.ev.attendees.some((a) => !a.self && !a.resource)} askText="Gửi email cập nhật cho khách?"
      onConfirm={(scope, send) => { apply(pending, scope, send); setPending(null); }} onClose={() => { setPending(null); void qc.invalidateQueries({ queryKey: [CAL, "events"] }); }} />
  );
  return { commit, dragging, setDragging, grow, setGrow, onDragStart, onDragEnd, dialog };
}

/** The card of an event (beside its block) and the form to edit or create one. */
export function useEventPanels({ calendars, ownerEmail }: { calendars: CalendarInfo[]; ownerEmail: string | null }) {
  const [open, setOpen] = useState<{ item: CalItem; el: HTMLElement | null } | null>(null);
  const [form, setForm] = useState<{ draft: Draft; event: EventDetail | null } | null>(null);
  const node = (
    <>
      {form && <EventForm initial={form.draft} event={form.event} calendars={calendars} ownerEmail={ownerEmail} onClose={() => setForm(null)} />}
      {open && <EventCard key={`${open.item.calendar_id}|${open.item.event_id}`} calendarId={open.item.calendar_id} eventId={open.item.event_id} calendars={calendars} anchorEl={open.el} onClose={() => setOpen(null)} onEdit={(e, d) => { setOpen(null); setForm({ draft: d, event: e }); }} />}
    </>
  );
  return { close: () => setOpen(null), open: (item: CalItem, el?: HTMLElement | null) => setOpen({ item, el: el ?? null }), edit: (draft: Draft, event: EventDetail | null) => setForm({ draft, event }), node };
}
