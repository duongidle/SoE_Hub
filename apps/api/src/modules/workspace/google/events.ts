import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import type { Config } from "../../../config";
import { defineCommand, defineQuery } from "../../../core/registry";
import { emitCalendarChanged } from "../events";
import { CreateInput, createTask, loadTask, requireMember, taskOut, TaskOut, type Ctx } from "../tasks";
import { Priority } from "../task-consts";
import { viewerOf } from "../visibility";
import { cacheEvent, cachesCalendar, resyncCalendar, uncacheEvent } from "./calendar";
import { assertGoogleConfigured, googleApi, type EventDetail, type EventWhen, type EventWrite, type GoogleApi, type GoogleEvent, type ResponseStatus, type SendUpdates } from "./client";
import { accessTokenFor, getLink, hasCalendarScope, linkState, type LinkRow } from "./link";

/**
 * The events of the Lịch menu (design module10 8.3, 10U, Dương 18/12): Google keeps the data, SoE Hub is the screen. Every command calls Google with the
 * person's own token, then makes the cache `ws_calendar_events` equal to what it wrote and sends `ws.calendar.changed` to that person, so the Lịch menu, the Lịch
 * of Workhub and the Workload all reload together. Details (description, guests, Meet, reminders) are read from Google when opened and never stored.
 */
const READ = "workspace:task:read" as const;
const WRITE = "workspace:task:write" as const;
const DAY = 86400_000;

export const SCOPES_OF_RECURRENCE = ["this", "following", "all"] as const;
export type RecurrenceScope = (typeof SCOPES_OF_RECURRENCE)[number];
const SEND = ["all", "externalOnly", "none"] as const;
const RESPONSES = ["accepted", "declined", "tentative"] as const;

// ---- shapes --------------------------------------------------------------------------------------------------------------------------------------
const CalId = z.string().trim().min(1).max(300);
const EventId = z.string().trim().min(1).max(300);
const WhenIn = z.object({ date: z.iso.date().optional(), date_time: z.iso.datetime({ offset: true }).optional(), time_zone: z.string().trim().min(1).max(80).optional() }).refine((w) => !!w.date !== !!w.date_time, "Chọn ngày (cả ngày) hoặc ngày giờ, không cả hai.");
const WhenOut = z.object({ date: z.string().nullable(), date_time: z.string().nullable(), time_zone: z.string().nullable() });
const Attendee = z.object({ email: z.email().max(320), optional: z.boolean().optional() });
const Reminders = z.object({ use_default: z.boolean(), overrides: z.array(z.object({ method: z.enum(["popup", "email"]), minutes: z.number().int().min(0).max(40320) })).max(5).optional() });
const Recurrence = z.array(z.string().trim().regex(/^(RRULE|EXRULE|RDATE|EXDATE)[:;]/i, "Quy tắc lặp phải bắt đầu bằng RRULE, EXDATE, RDATE hoặc EXRULE.").max(500)).max(6);

/** Fields of an event a person may set (create: defaults; update: only the ones given). */
const Fields = {
  summary: z.string().trim().max(1000).optional(),
  description: z.string().max(8000).optional(),
  location: z.string().max(1000).optional(),
  start: WhenIn.optional(),
  end: WhenIn.optional(),
  attendees: z.array(Attendee).max(200).optional(),
  guests_can_modify: z.boolean().optional(),
  guests_can_invite_others: z.boolean().optional(),
  guests_can_see_other_guests: z.boolean().optional(),
  meet: z.boolean().optional(),
  reminders: Reminders.optional(),
  recurrence: Recurrence.optional(),
  color_id: z.string().max(10).nullable().optional(),
  busy: z.boolean().optional(),
  visibility: z.enum(["default", "public", "private"]).optional(),
};
const Send = z.enum(SEND).default("none");

export const CalendarEventOut = z.object({
  calendar_id: z.string(),
  id: z.string(),
  summary: z.string().nullable(), description: z.string().nullable(), location: z.string().nullable(),
  all_day: z.boolean(), start: WhenOut, end: WhenOut,
  attendees: z.array(z.object({ email: z.string(), name: z.string().nullable(), response_status: z.enum(["needsAction", "declined", "tentative", "accepted"]), self: z.boolean(), organizer: z.boolean(), optional: z.boolean(), resource: z.boolean() })),
  guests_can_modify: z.boolean(), guests_can_invite_others: z.boolean(), guests_can_see_other_guests: z.boolean(),
  meet_link: z.string().nullable(),
  reminders: z.object({ use_default: z.boolean(), overrides: z.array(z.object({ method: z.enum(["popup", "email"]), minutes: z.number().int() })) }),
  recurrence: z.array(z.string()),
  /** The series this event is an instance of (null: a single event or the series itself). */
  recurring_event_id: z.string().nullable(),
  original_start: WhenOut.nullable(),
  color_id: z.string().nullable(), busy: z.boolean(), visibility: z.string().nullable(),
  organizer: z.object({ email: z.string().nullable(), name: z.string().nullable(), self: z.boolean() }).nullable(),
  /** The caller may change or delete this event. */
  can_edit: z.boolean(),
  html_link: z.string().nullable(), updated: z.string().nullable(),
  /** The id of the Workhub task when this event is the copy SoE Hub wrote for a task (it is changed from the task, not here). */
  soe_task_id: z.string().nullable(),
  /** Only on `calendar.event.get`: the Workhub task I made from this event with `calendar.event.to_task` (null: none yet). */
  task_id: z.string().nullable().optional(),
});
type EventOut = z.infer<typeof CalendarEventOut>;

const whenOut = (w: EventWhen): z.infer<typeof WhenOut> => ("date" in w ? { date: w.date, date_time: null, time_zone: null } : { date: null, date_time: w.dateTime, time_zone: w.timeZone ?? null });
const whenIn = (w: z.infer<typeof WhenIn>): EventWhen => (w.date ? { date: w.date } : { dateTime: w.date_time!, ...(w.time_zone ? { timeZone: w.time_zone } : {}) });
export function detailOut(calendarId: string, e: EventDetail): EventOut {
  return {
    calendar_id: calendarId, id: e.id, summary: e.summary, description: e.description, location: e.location, all_day: e.allDay, start: whenOut(e.start), end: whenOut(e.end),
    attendees: e.attendees.map((a) => ({ email: a.email, name: a.name, response_status: a.responseStatus, self: a.self, organizer: a.organizer, optional: a.optional, resource: a.resource })),
    guests_can_modify: e.guestsCanModify, guests_can_invite_others: e.guestsCanInviteOthers, guests_can_see_other_guests: e.guestsCanSeeOtherGuests,
    meet_link: e.meetLink, reminders: { use_default: e.reminders.useDefault, overrides: e.reminders.overrides }, recurrence: e.recurrence, recurring_event_id: e.recurringEventId,
    original_start: e.originalStart ? whenOut(e.originalStart) : null, color_id: e.colorId, busy: e.busy, visibility: e.visibility, organizer: e.organizer, can_edit: e.canEdit,
    html_link: e.htmlLink, updated: e.updated, soe_task_id: e.soeTaskId,
  };
}

type FieldsIn = { [K in keyof typeof Fields]?: z.infer<(typeof Fields)[K]> };
/** The input of a person as a write to Google. `base` keeps the answers of guests who stay on the list (Google resets the ones it is not told). */
export function toWrite(i: FieldsIn, base?: Pick<EventDetail, "attendees" | "meetLink">): EventWrite {
  const prior = new Map((base?.attendees ?? []).map((a) => [a.email.toLowerCase(), a.responseStatus]));
  const w: EventWrite = {};
  if (i.summary !== undefined) w.summary = i.summary;
  if (i.description !== undefined) w.description = i.description;
  if (i.location !== undefined) w.location = i.location;
  if (i.start) w.start = whenIn(i.start);
  if (i.end) w.end = whenIn(i.end);
  if (i.attendees) w.attendees = i.attendees.map((a) => ({ email: a.email, ...(a.optional ? { optional: true } : {}), ...(prior.has(a.email.toLowerCase()) ? { responseStatus: prior.get(a.email.toLowerCase())! } : {}) }));
  if (i.guests_can_modify !== undefined) w.guestsCanModify = i.guests_can_modify;
  if (i.guests_can_invite_others !== undefined) w.guestsCanInviteOthers = i.guests_can_invite_others;
  if (i.guests_can_see_other_guests !== undefined) w.guestsCanSeeOtherGuests = i.guests_can_see_other_guests;
  if (i.meet && !base?.meetLink) w.meet = true;
  if (i.reminders) w.reminders = { useDefault: i.reminders.use_default, ...(i.reminders.overrides ? { overrides: i.reminders.overrides } : {}) };
  if (i.recurrence) w.recurrence = i.recurrence;
  if (i.color_id !== undefined) w.colorId = i.color_id;
  if (i.busy !== undefined) w.busy = i.busy;
  if (i.visibility) w.visibility = i.visibility;
  return w;
}

// ---- recurrence helpers (pure) -------------------------------------------------------------------------------------------------------------------
const pad = (n: number, w = 2): string => String(n).padStart(w, "0");
const ymd = (d: Date): string => `${pad(d.getUTCFullYear(), 4)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
const dateAdd = (date: string, days: number): string => new Date(Date.parse(date + "T00:00:00Z") + days * DAY).toISOString().slice(0, 10);
const whenMs = (w: EventWhen): number => ("date" in w ? Date.parse(w.date + "T00:00:00Z") : Date.parse(w.dateTime));

/** The UNTIL that ends a series just before an instance: the day before for an all-day series, one second before for a timed one (always UTC, as Google wants). */
export function untilBefore(orig: EventWhen): string {
  if ("date" in orig) return ymd(new Date(Date.parse(dateAdd(orig.date, -1) + "T00:00:00Z")));
  const d = new Date(Date.parse(orig.dateTime) - 1000);
  return `${ymd(d)}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}
/** The rule lines of a series ended by UNTIL (COUNT and an earlier UNTIL are replaced; EXDATE and the like stay). */
export function cutRecurrence(lines: string[], until: string): string[] {
  return lines.map((l) => (/^RRULE:/i.test(l) ? l.replace(/;(COUNT|UNTIL)=[^;]*/gi, "") + ";UNTIL=" + until : l));
}
/** The rule of a NEW series that starts later: only the RRULE lines, with COUNT lowered by the instances that stay in the old series (at least 1). */
export function tailRecurrence(lines: string[], before: number): string[] {
  return lines.filter((l) => /^RRULE:/i.test(l)).map((l) => l.replace(/;COUNT=(\d+)/i, (_m, n: string) => ";COUNT=" + Math.max(1, Number(n) - before)));
}
/** `base` moved by what `to` moved from `from` (an instance edited with "all events": the time of day of the series moves, the date does not). */
export function shiftWhen(base: EventWhen, from: EventWhen, to: EventWhen): EventWhen {
  if ("date" in base) return { date: dateAdd(base.date, Math.round((whenMs(to) - whenMs(from)) / DAY)) };
  return { dateTime: new Date(Date.parse(base.dateTime) + (whenMs(to) - whenMs(from))).toISOString(), ...(base.timeZone ? { timeZone: base.timeZone } : {}) };
}

// ---- session and cache ---------------------------------------------------------------------------------------------------------------------------
export interface Session { link: LinkRow; token: string; api: GoogleApi; me: string }
/** A member (not a Guest) with a Google link that holds the calendar. `write`: also the grants of the Lịch menu (`needs_reconsent` otherwise: connect once more). */
export async function session(ctx: Ctx, cfg: Config, write: boolean): Promise<Session> {
  requireMember(await viewerOf(ctx));
  assertGoogleConfigured(cfg);
  const me = ctx.actor.userId;
  const link = await getLink(ctx.db, me);
  if (!link) throw new AppError("conflict", "Bạn chưa nối tài khoản Google.", { reason: "google_not_linked" });
  if (link.status !== "ok") throw new AppError("conflict", "Quyền Google đã bị thu hồi. Nối lại tài khoản Google trong Cài đặt.", { reason: "google_revoked" });
  if (!hasCalendarScope(link.scopes) || (write && linkState(link) !== "ok")) throw new AppError("conflict", "Nối lại Google để dùng Lịch (cần thêm quyền).", { reason: "google_needs_reconsent" });
  return { link, token: await accessTokenFor(ctx.db, cfg, me), api: googleApi(cfg), me };
}

const cacheShape = (e: EventDetail): GoogleEvent => ({
  id: e.id, status: e.status, summary: e.summary, allDay: e.allDay, busy: e.busy, soeTaskId: e.soeTaskId,
  start: "date" in e.start ? e.start.date : e.start.dateTime, end: "date" in e.end ? e.end.date : e.end.dateTime,
  selfResponse: e.attendees.find((a) => a.self)?.responseStatus ?? null, colorId: e.colorId,
});
const isSeries = (e: Pick<EventDetail, "recurrence" | "recurringEventId">): boolean => e.recurrence.length > 0 || !!e.recurringEventId;

/**
 * After a write: the cache of that calendar is made equal to Google (one event upserted or dropped; a series is read again for the window, since one write
 * changes many instances), then the person's screens are told. A calendar the person did not choose is not cached, but the signal is still sent.
 */
async function afterWrite(ctx: Ctx, cfg: Config, s: Session, cal: string, o: { put?: EventDetail[]; drop?: string[]; series?: boolean }): Promise<void> {
  if (cachesCalendar(s.link, cal) === true) {
    if (o.series || (o.put ?? []).some(isSeries)) await resyncCalendar(ctx.db, cfg, s.me, cal, s.token);
    else {
      for (const e of o.put ?? []) await cacheEvent(ctx.db, s.me, cal, cacheShape(e));
      for (const id of o.drop ?? []) await uncacheEvent(ctx.db, s.me, cal, id);
    }
  }
  await emitCalendarChanged(ctx, s.me);
}

const notFound = (): AppError => new AppError("not_found", "Không tìm thấy sự kiện này trên Google Calendar (có thể đã bị xoá).", { reason: "calendar_event_gone" });
/** The Meet link of one event for the "Gắn vào deal" task: read when the task is made; null when the event has none or Google cannot be read (the task is made anyway). */
export async function meetLinkOf(ctx: Ctx, cfg: Config, cal: string, id: string): Promise<string | null> {
  try {
    const s = await session(ctx, cfg, false);
    return (await s.api.getEventDetail(s.token, cal, id))?.meetLink ?? null;
  } catch {
    return null;
  }
}

async function load(s: Session, cal: string, id: string): Promise<EventDetail> {
  const e = await s.api.getEventDetail(s.token, cal, id);
  if (!e) throw notFound();
  return e;
}
function assertEditable(e: EventDetail): void {
  if (!e.canEdit) throw new AppError("forbidden", "Bạn không có quyền sửa sự kiện này.", { reason: "calendar_event_not_editable" });
}
function checkTimes(start: EventWhen | undefined, end: EventWhen | undefined): void {
  if (!start || !end) return;
  if ("date" in start !== "date" in end) throw new AppError("validation_error", "Giờ bắt đầu và kết thúc phải cùng kiểu (cả ngày hoặc có giờ).", { reason: "calendar_time_kind" });
  if (!(whenMs(end) > whenMs(start))) throw new AppError("validation_error", "Giờ kết thúc phải sau giờ bắt đầu.", { reason: "calendar_time_order" });
}
async function primaryCalendar(s: Session): Promise<string> {
  const c = (await s.api.listCalendars(s.token)).find((x) => x.primary);
  if (!c) throw new AppError("conflict", "Không tìm thấy lịch chính của bạn trên Google.", { reason: "google_calendar_not_found" });
  return c.id;
}

// ---- the operations ------------------------------------------------------------------------------------------------------------------------------
/** The task I made from an event: its source_ref is the Google event id (10U-E) or, for the older "Gắn vào deal", the id of the cache row. */
async function taskOfEvent(ctx: Ctx, me: string, cal: string, eventId: string): Promise<string | null> {
  const r = (await ctx.db.execute(sql`SELECT t.id FROM ws_tasks t /*scope:system*/ WHERE t.source_module = 'google_calendar' AND t.created_by = ${me}::uuid AND t.deleted_at IS NULL
    AND (t.source_ref = ${eventId} OR t.source_ref IN (SELECT c.id::text FROM ws_calendar_events c WHERE c.user_id = ${me}::uuid AND c.calendar_id = ${cal} AND c.event_id = ${eventId})) ORDER BY t.created_at LIMIT 1`)).rows[0] as { id: string } | undefined;
  return r?.id ?? null;
}

export async function getCalendarEvent(ctx: Ctx, cfg: Config, i: { calendar_id: string; event_id: string }): Promise<EventOut> {
  const s = await session(ctx, cfg, false);
  const out = detailOut(i.calendar_id, await load(s, i.calendar_id, i.event_id));
  return { ...out, task_id: await taskOfEvent(ctx, s.me, i.calendar_id, i.event_id) };
}

const ToTaskIn = z.object({
  calendar_id: CalId, event_id: EventId, name: z.string().trim().min(1).max(200).optional(), list_id: z.uuid().optional(), priority: Priority.optional(),
  row_table_id: z.uuid().optional(), row_id: z.uuid().optional(),
});

/** "Tạo việc" on the card of an event: a new task with the name and the hours of the event as its Lịch làm. A second call for the same event returns the task already made. */
export async function eventToTask(ctx: Ctx, cfg: Config, i: z.infer<typeof ToTaskIn>): Promise<z.infer<typeof TaskOut>> {
  const s = await session(ctx, cfg, false);
  const v = await viewerOf(ctx);
  const had = await taskOfEvent(ctx, s.me, i.calendar_id, i.event_id);
  if (had) return taskOut(await loadTask(ctx, v, had));
  const e = await load(s, i.calendar_id, i.event_id);
  const day = "date" in e.start ? e.start.date : null;
  const planStart = day ? new Date(day + "T00:00:00+07:00") : new Date(whenMs(e.start));
  const planEnd = day ? new Date(planStart.getTime() + DAY) : new Date(whenMs(e.end));
  const meeting = e.attendees.some((a) => !a.self && !a.resource) || !!e.meetLink;
  const t = await createTask(ctx, CreateInput.parse({
    name: (i.name ?? e.summary ?? "").trim().slice(0, 200) || "Sự kiện không có tiêu đề", kind: meeting ? "meeting" : "task", assignee_id: s.me,
    plan_start: planStart.toISOString(), plan_end: planEnd.toISOString(),
    ...(i.list_id ? { list_id: i.list_id } : {}), ...(i.priority ? { priority: i.priority } : {}),
    ...(i.row_table_id && i.row_id ? { row_table_id: i.row_table_id, row_id: i.row_id } : {}),
    ...(meeting && e.meetLink ? { meeting: { link: e.meetLink } } : {}),
    source_module: "google_calendar", source_ref: i.event_id,
  }));
  return taskOut(t);
}

export async function createCalendarEvent(ctx: Ctx, cfg: Config, i: FieldsIn & { calendar_id?: string; send_updates: SendUpdates }): Promise<EventOut> {
  const s = await session(ctx, cfg, true);
  if (!i.start || !i.end) throw new AppError("validation_error", "Thiếu giờ bắt đầu hoặc kết thúc.", { reason: "calendar_time_missing" });
  const w = toWrite(i);
  checkTimes(w.start, w.end);
  const cal = i.calendar_id ?? (await primaryCalendar(s));
  const e = await s.api.insertEvent(s.token, cal, w, i.send_updates);
  await afterWrite(ctx, cfg, s, cal, { put: [e] });
  return detailOut(cal, e);
}

export async function updateCalendarEvent(ctx: Ctx, cfg: Config, i: FieldsIn & { calendar_id: string; event_id: string; scope: RecurrenceScope; send_updates: SendUpdates }): Promise<EventOut> {
  const s = await session(ctx, cfg, true);
  const cal = i.calendar_id;
  const cur = await load(s, cal, i.event_id);
  assertEditable(cur);
  const series = isSeries(cur);
  const instance = !!cur.recurringEventId;
  // The series itself (not an instance) is always changed as a whole.
  const scope: RecurrenceScope = !series ? "this" : !instance ? "all" : i.scope;
  if (scope === "this" && i.recurrence && series) throw new AppError("validation_error", "Đổi quy tắc lặp phải chọn \"Tất cả sự kiện\" hoặc \"Sự kiện này và các sự kiện sau\".", { reason: "calendar_scope_recurrence" });
  checkTimes(i.start ? whenIn(i.start) : cur.start, i.end ? whenIn(i.end) : cur.end);
  const sendUpdates = i.send_updates;

  if (scope === "this") {
    const e = await s.api.modifyEvent(s.token, cal, cur.id, toWrite(i, cur), sendUpdates);
    if (!e) throw notFound();
    await afterWrite(ctx, cfg, s, cal, { put: [e] });
    return detailOut(cal, e);
  }
  const masterId = cur.recurringEventId ?? cur.id;
  if (scope === "all") {
    const master = instance ? await load(s, cal, masterId) : cur;
    const w = toWrite(i, master);
    if (instance) {
      // Edited from an instance: the time of day of the series follows, the date of the series stays.
      if (w.start) w.start = shiftWhen(master.start, cur.start, w.start);
      if (w.end) w.end = shiftWhen(master.end, cur.end, w.end);
    }
    const e = await s.api.modifyEvent(s.token, cal, masterId, w, sendUpdates);
    if (!e) throw notFound();
    await afterWrite(ctx, cfg, s, cal, { put: [e], series: true });
    return detailOut(cal, e);
  }
  // following: this instance and the next ones become a new series; the old one ends just before.
  const orig = cur.originalStart ?? cur.start;
  const before = await s.api.listInstances(s.token, cal, masterId, new Date(whenMs(orig)));
  if (before.length === 0) {
    const master = await load(s, cal, masterId);
    const w = toWrite(i, master);
    if (w.start) w.start = shiftWhen(master.start, cur.start, w.start);
    if (w.end) w.end = shiftWhen(master.end, cur.end, w.end);
    const e = await s.api.modifyEvent(s.token, cal, masterId, w, sendUpdates);
    if (!e) throw notFound();
    await afterWrite(ctx, cfg, s, cal, { put: [e], series: true });
    return detailOut(cal, e);
  }
  const master = await load(s, cal, masterId);
  const patch = toWrite(i, master);
  const start = patch.start ?? cur.start;
  const end = patch.end ?? (patch.start ? shiftWhen(cur.end, cur.start, patch.start) : cur.end);
  checkTimes(start, end);
  const fresh: EventWrite = {
    summary: master.summary ?? "", description: master.description ?? "", location: master.location ?? "",
    attendees: master.attendees.filter((a) => !a.resource).map((a) => ({ email: a.email, ...(a.optional ? { optional: true } : {}) })),
    guestsCanModify: master.guestsCanModify, guestsCanInviteOthers: master.guestsCanInviteOthers, guestsCanSeeOtherGuests: master.guestsCanSeeOtherGuests,
    reminders: master.reminders, busy: master.busy, ...(master.visibility && master.visibility !== "confidential" ? { visibility: master.visibility as "default" | "public" | "private" } : {}),
    ...(master.colorId ? { colorId: master.colorId } : {}), meet: !!master.meetLink,
    ...patch, start, end, recurrence: patch.recurrence ?? tailRecurrence(master.recurrence, before.length),
  };
  // New series first, then the cut: a failure in between leaves two series, never a gap. If the cut fails the new series is removed again.
  const made = await s.api.insertEvent(s.token, cal, fresh, sendUpdates);
  try {
    await s.api.modifyEvent(s.token, cal, masterId, { recurrence: cutRecurrence(master.recurrence, untilBefore(orig)) }, "none");
  } catch (e) {
    await s.api.removeEvent(s.token, cal, made.id, "none").catch(() => undefined);
    throw e;
  }
  await afterWrite(ctx, cfg, s, cal, { put: [made], series: true });
  return detailOut(cal, made);
}

export async function deleteCalendarEvent(ctx: Ctx, cfg: Config, i: { calendar_id: string; event_id: string; scope: RecurrenceScope; send_updates: SendUpdates }): Promise<{ deleted: true }> {
  const s = await session(ctx, cfg, true);
  const cal = i.calendar_id;
  const cur = await load(s, cal, i.event_id);
  assertEditable(cur);
  const series = isSeries(cur);
  const instance = !!cur.recurringEventId;
  const scope: RecurrenceScope = !series ? "this" : !instance ? "all" : i.scope;
  if (scope === "this") {
    await s.api.removeEvent(s.token, cal, cur.id, i.send_updates);
    await afterWrite(ctx, cfg, s, cal, { drop: [cur.id], series });
  } else if (scope === "all") {
    await s.api.removeEvent(s.token, cal, cur.recurringEventId ?? cur.id, i.send_updates);
    await afterWrite(ctx, cfg, s, cal, { series: true });
  } else {
    const masterId = cur.recurringEventId!;
    const orig = cur.originalStart ?? cur.start;
    const before = await s.api.listInstances(s.token, cal, masterId, new Date(whenMs(orig)));
    if (before.length === 0) await s.api.removeEvent(s.token, cal, masterId, i.send_updates);
    else {
      const master = await load(s, cal, masterId);
      await s.api.modifyEvent(s.token, cal, masterId, { recurrence: cutRecurrence(master.recurrence, untilBefore(orig)) }, i.send_updates);
    }
    await afterWrite(ctx, cfg, s, cal, { series: true });
  }
  return { deleted: true };
}

export async function respondCalendarEvent(ctx: Ctx, cfg: Config, i: { calendar_id: string; event_id: string; response: Exclude<ResponseStatus, "needsAction">; scope: Exclude<RecurrenceScope, "following">; send_updates: SendUpdates }): Promise<EventOut> {
  const s = await session(ctx, cfg, true);
  const cal = i.calendar_id;
  const cur = await load(s, cal, i.event_id);
  const target = i.scope === "all" && cur.recurringEventId ? cur.recurringEventId : cur.id;
  const e = await s.api.respondEvent(s.token, cal, target, i.response, i.send_updates);
  if (!e) throw new AppError("conflict", "Không trả lời được: sự kiện không còn hoặc bạn không nằm trong danh sách khách.", { reason: "calendar_cannot_respond" });
  // The cache keeps my own answer: one event is rewritten, a whole series is read again for the window.
  await afterWrite(ctx, cfg, s, cal, target === cur.id ? { put: [e] } : { series: true });
  return detailOut(cal, target === cur.id ? e : { ...cur, attendees: e.attendees });
}

export function calendarEventOperations(cfg: Config) {
  const ScopeIn = z.enum(SCOPES_OF_RECURRENCE).default("this");
  return [
    defineQuery({
      name: "calendar.event.get",
      summary: "Chi tiết một sự kiện Google Calendar của tôi: mô tả, địa điểm, khách và trả lời, link Meet, nhắc trước, quy tắc lặp, tôi có sửa được không. Đọc từ Google lúc gọi, không lưu.",
      description: "Cần đã nối Google (lỗi conflict google_not_linked, google_revoked). Sự kiện đã xoá: not_found, reason calendar_event_gone. `id` của một lần lặp có `recurring_event_id` trỏ về chuỗi.",
      permission: READ,
      aiAllowed: true,
      input: z.object({ calendar_id: CalId, event_id: EventId }),
      output: CalendarEventOut,
      http: { method: "GET", path: "/calendar/events/:event_id" },
      handler: async (ctx, i) => getCalendarEvent(ctx, cfg, i),
    }),
    defineCommand({
      name: "calendar.event.create",
      summary: "Tạo sự kiện trên Google Calendar của tôi: tên, giờ (cả ngày hoặc có giờ), mô tả, địa điểm, khách, link Meet, lặp lại, nhắc trước.",
      description: "`calendar_id` bỏ trống thì dùng lịch chính. `start` và `end` bắt buộc, cùng kiểu: `{date}` (cả ngày, ngày kết thúc không tính) hoặc `{date_time (có múi giờ), time_zone?}`. `attendees` là email khách (người trong công ty lấy từ lệnh tìm người). `send_updates`: `all` gửi email mời cho mọi khách, `externalOnly` chỉ khách ngoài công ty, `none` (mặc định) không gửi. `meet: true` thêm link Google Meet. `recurrence` là dòng RRULE của Google, ví dụ [\"RRULE:FREQ=WEEKLY;BYDAY=MO,WE\"]. Lỗi: google_needs_reconsent (nối lại Google để có quyền mới), google_calendar_not_writable.",
      permission: WRITE,
      aiAllowed: true,
      input: z.object({ calendar_id: CalId.optional(), ...Fields, send_updates: Send }),
      output: CalendarEventOut,
      http: { method: "POST", path: "/calendar/events", status: 201 },
      handler: async (ctx, i) => createCalendarEvent(ctx, cfg, i),
    }),
    defineCommand({
      name: "calendar.event.update",
      summary: "Sửa sự kiện Google Calendar của tôi (chỉ các trường gửi lên). Sự kiện lặp chọn phạm vi: `this` (lần này), `following` (lần này và các lần sau), `all` (cả chuỗi).",
      description: "`attendees` thay cả danh sách khách (khách còn lại giữ trả lời cũ). `following`: Google cắt chuỗi cũ ngay trước lần này (UNTIL) và tạo chuỗi mới từ lần này, nên trả về sự kiện của chuỗi mới. `all` gọi từ một lần lặp: giờ trong ngày của chuỗi đổi theo, ngày bắt đầu của chuỗi giữ. Đổi `recurrence` chỉ với `following` hoặc `all`. Không có quyền sửa: forbidden, reason calendar_event_not_editable. Sự kiện việc do SoE Hub ghi (`soe_task_id`) nên sửa từ việc.",
      permission: WRITE,
      aiAllowed: true,
      input: z.object({ calendar_id: CalId, event_id: EventId, scope: ScopeIn, ...Fields, send_updates: Send }),
      output: CalendarEventOut,
      http: { method: "PATCH", path: "/calendar/events/:event_id" },
      handler: async (ctx, i) => updateCalendarEvent(ctx, cfg, i),
    }),
    defineCommand({
      name: "calendar.event.delete",
      summary: "Xoá sự kiện Google Calendar của tôi. Sự kiện lặp chọn phạm vi `this`, `following`, `all` như khi sửa.",
      description: "`send_updates` quyết định có báo huỷ cho khách không. `following` cắt chuỗi bằng UNTIL (lần đầu của chuỗi thì xoá cả chuỗi). Thao tác khó hoàn tác.",
      permission: WRITE,
      aiAllowed: true,
      input: z.object({ calendar_id: CalId, event_id: EventId, scope: ScopeIn, send_updates: Send }),
      output: z.object({ deleted: z.literal(true) }),
      http: { method: "DELETE", path: "/calendar/events/:event_id" },
      handler: async (ctx, i) => deleteCalendarEvent(ctx, cfg, i),
    }),
    defineCommand({
      name: "calendar.event.to_task",
      summary: "\"Tạo việc\" từ một sự kiện Google Calendar: việc mới của tôi chép tên và giờ sự kiện thành Lịch làm; chọn list, ưu tiên, dòng deal. Không ghi gì lên Google.",
      description: "Sự kiện có khách hoặc link Meet thì việc là loại Họp, còn lại là việc thường. Sự kiện cả ngày chép từ 00:00 đến 24:00. Bấm lần hai cho cùng sự kiện thì trả lại việc đã tạo (`calendar.event.get` trả `task_id`). `name` bỏ trống thì lấy tên sự kiện; `list_id` bỏ trống thì vào Inbox; dòng deal (`row_table_id`, `row_id`) tuỳ chọn, phải là dòng tôi xem được.",
      permission: WRITE,
      aiAllowed: true,
      input: ToTaskIn,
      output: TaskOut,
      http: { method: "POST", path: "/calendar/events/:event_id/task", status: 201 },
      handler: async (ctx, i) => eventToTask(ctx, cfg, i),
    }),
    defineCommand({
      name: "calendar.event.respond",
      summary: "Trả lời lời mời trong Google Calendar: Có (accepted), Không (declined), Có thể (tentative). Sự kiện lặp chọn một lần (this) hay cả chuỗi (all).",
      description: "Chỉ khi tôi nằm trong danh sách khách; không thì conflict calendar_cannot_respond. `send_updates` mặc định none (không báo người tổ chức qua email).",
      permission: WRITE,
      aiAllowed: true,
      input: z.object({ calendar_id: CalId, event_id: EventId, response: z.enum(RESPONSES), scope: z.enum(["this", "all"]).default("this"), send_updates: Send }),
      output: CalendarEventOut,
      http: { method: "POST", path: "/calendar/events/:event_id/respond" },
      handler: async (ctx, i) => respondCalendarEvent(ctx, cfg, i),
    }),
  ];
}
