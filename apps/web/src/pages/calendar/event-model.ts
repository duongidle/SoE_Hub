import { addDays, daysBetween, isoWeekday, vnDateOf, vnTime } from "../workhub/model";
import { parseRecurrence, recurrenceLines, weekdayFull, type Preset, type Rule } from "./recurrence-model";

/** The form of an event and what it becomes on the way to Google (design module10 8.3). Pure: the screens only fill a `Draft` and call these. */

export const VN_TZ = "Asia/Ho_Chi_Minh";

export interface When { date: string | null; date_time: string | null; time_zone: string | null }
export interface Attendee { email: string; name: string | null; response_status: "needsAction" | "declined" | "tentative" | "accepted"; self: boolean; organizer: boolean; optional: boolean; resource: boolean }
export interface Reminders { use_default: boolean; overrides: { method: "popup" | "email"; minutes: number }[] }
/** What `calendar.event.get` returns. */
export interface EventDetail {
  calendar_id: string; id: string; summary: string | null; description: string | null; location: string | null; all_day: boolean; start: When; end: When;
  attendees: Attendee[]; guests_can_modify: boolean; guests_can_invite_others: boolean; guests_can_see_other_guests: boolean; meet_link: string | null;
  reminders: Reminders; recurrence: string[]; recurring_event_id: string | null; original_start: When | null; color_id: string | null; busy: boolean; visibility: string | null;
  organizer: { email: string | null; name: string | null; self: boolean } | null; can_edit: boolean; html_link: string | null; updated: string | null; soe_task_id: string | null;
  /** The task I made from this event with "Tạo việc" (only `calendar.event.get` sends it). */
  task_id?: string | null;
}

export type Visibility = "default" | "public" | "private";
export interface Draft {
  summary: string; allDay: boolean; startDate: string; startTime: string; endDate: string; endTime: string;
  location: string; description: string; meet: boolean; calendarId: string;
  attendees: { email: string; optional: boolean }[]; guestsCanModify: boolean; guestsCanInvite: boolean; guestsCanSee: boolean;
  reminders: Reminders; visibility: Visibility; busy: boolean; colorId: string | null;
  preset: Preset; rule: Rule | null; recurrenceTouched: boolean; recurrenceRest: string[]; exotic: boolean;
}

export const hhmm = (min: number): string => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
export const toMinutes = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** A new event on `day` between two minutes of the day (an end of 24:00 is 00:00 of the next day). */
export function newDraft(day: string, startMin: number, endMin: number, calendarId: string): Draft {
  return {
    summary: "", allDay: false, startDate: day, startTime: hhmm(startMin), endDate: endMin >= 1440 ? addDays(day, 1) : day, endTime: hhmm(endMin),
    location: "", description: "", meet: false, calendarId, attendees: [], guestsCanModify: false, guestsCanInvite: true, guestsCanSee: true,
    reminders: { use_default: true, overrides: [] }, visibility: "default", busy: true, colorId: null,
    preset: "none", rule: null, recurrenceTouched: false, recurrenceRest: [], exotic: false,
  };
}

/** A whole-day draft (a click on a day of the month, or the strip). */
export const newAllDayDraft = (day: string, calendarId: string): Draft => ({ ...newDraft(day, 540, 600, calendarId), allDay: true, endDate: day });

const dateOf = (w: When): string => (w.date ?? vnDateOf(w.date_time!));

/** The form of an event that exists. An all-day end (exclusive in Google) is shown as the last day. */
export function draftFromEvent(e: EventDetail): Draft {
  const startDate = dateOf(e.start);
  const parsed = parseRecurrence(e.recurrence, startDate);
  const allDay = e.all_day;
  return {
    summary: e.summary ?? "", allDay,
    startDate, startTime: allDay ? "09:00" : vnTime(e.start.date_time!),
    endDate: allDay ? addDays(dateOf(e.end), -1) : dateOf(e.end), endTime: allDay ? "10:00" : vnTime(e.end.date_time!),
    location: e.location ?? "", description: e.description ?? "", meet: false, calendarId: e.calendar_id,
    attendees: e.attendees.filter((a) => !a.resource).map((a) => ({ email: a.email, optional: a.optional })),
    guestsCanModify: e.guests_can_modify, guestsCanInvite: e.guests_can_invite_others, guestsCanSee: e.guests_can_see_other_guests,
    reminders: e.reminders, visibility: e.visibility === "public" || e.visibility === "private" ? e.visibility : "default", busy: e.busy, colorId: e.color_id,
    preset: "none", rule: parsed.rule, recurrenceTouched: false, recurrenceRest: parsed.rest, exotic: parsed.exotic,
  };
}

const iso = (date: string, time: string): string => `${date}T${time}:00+07:00`;
export const startMs = (d: Draft): number => Date.parse(d.allDay ? `${d.startDate}T00:00:00+07:00` : iso(d.startDate, d.startTime));
export const endMs = (d: Draft): number => Date.parse(d.allDay ? `${d.endDate}T00:00:00+07:00` : iso(d.endDate, d.endTime));

/** A sentence about what is wrong with the times, or null. */
export const timeProblem = (d: Draft): string | null => ((d.allDay ? endMs(d) < startMs(d) : endMs(d) <= startMs(d)) ? "Giờ kết thúc phải sau giờ bắt đầu." : null);

/** The body of `calendar.event.create` / `update`. On an update the recurrence is sent only when the person changed it. */
export function toPayload(d: Draft, update: boolean): Record<string, unknown> {
  const body: Record<string, unknown> = {
    summary: d.summary.trim(), description: d.description, location: d.location,
    start: d.allDay ? { date: d.startDate } : { date_time: iso(d.startDate, d.startTime), time_zone: VN_TZ },
    end: d.allDay ? { date: addDays(d.endDate, 1) } : { date_time: iso(d.endDate, d.endTime), time_zone: VN_TZ },
    attendees: d.attendees.map((a) => ({ email: a.email, ...(a.optional ? { optional: true } : {}) })),
    guests_can_modify: d.guestsCanModify, guests_can_invite_others: d.guestsCanInvite, guests_can_see_other_guests: d.guestsCanSee,
    reminders: d.reminders.use_default ? { use_default: true } : { use_default: false, overrides: d.reminders.overrides },
    color_id: d.colorId, busy: d.busy, visibility: d.visibility,
  };
  if (d.meet) body.meet = true;
  if (!update || d.recurrenceTouched) body.recurrence = recurrenceLines(d.rule, d.recurrenceRest, d.allDay);
  return body;
}

/** The times of a move of an event: its day and minute change, the length stays. `minute` null = a drop on a whole day (a timed event keeps its time of day). Returns the new start and end for `update`. */
export function movedWhen(e: { start: string; end: string; all_day: boolean }, day: string, minute: number | null): { start: Record<string, string>; end: Record<string, string> } | null {
  if (e.all_day) {
    if (minute !== null) return null;
    const from = vnDateOf(e.start);
    const len = Math.max(1, daysBetween(from, vnDateOf(e.end)));
    return { start: { date: day }, end: { date: addDays(day, len) } };
  }
  const len = Date.parse(e.end) - Date.parse(e.start);
  const t0 = minute !== null ? hhmm(minute) : vnTime(e.start);
  const start = Date.parse(iso(day, t0));
  return { start: { date_time: new Date(start).toISOString(), time_zone: VN_TZ }, end: { date_time: new Date(start + len).toISOString(), time_zone: VN_TZ } };
}

/** The end of an event after its bottom edge is dragged to `endMinute` of `day`. */
export const resizedWhen = (day: string, endMinute: number): { end: Record<string, string> } => ({ end: { date_time: new Date(Date.parse(`${day}T00:00:00+07:00`) + endMinute * 60_000).toISOString(), time_zone: VN_TZ } });

/** Google's id of one occurrence of a series ends in _YYYYMMDD or _YYYYMMDDThhmmssZ. */
export const isInstanceId = (eventId: string): boolean => /_\d{8}(T\d{6}Z)?$/.test(eventId);

/** "Thứ Sáu, 18/12/2026 · 09:00 - 10:00" for the card of an event. */
export function whenText(e: EventDetail): string {
  const s = dateOf(e.start);
  const dmy = (d: string) => `${weekdayFull(isoWeekday(d))[0]!.toUpperCase()}${weekdayFull(isoWeekday(d)).slice(1)}, ${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
  if (e.all_day) { const last = addDays(dateOf(e.end), -1); return last > s ? `${dmy(s)} - ${dmy(last)}` : dmy(s); }
  const ed = dateOf(e.end);
  const t = `${vnTime(e.start.date_time!)} - ${vnTime(e.end.date_time!)}`;
  return ed === s ? `${dmy(s)} · ${t}` : `${dmy(s)} ${vnTime(e.start.date_time!)} - ${dmy(ed)} ${vnTime(e.end.date_time!)}`;
}

export const REMINDER_MINUTES = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080];
export function reminderLabel(m: number): string {
  if (m === 0) return "Đúng giờ";
  if (m % 10080 === 0) return `${m / 10080} tuần trước`;
  if (m % 1440 === 0) return `${m / 1440} ngày trước`;
  if (m % 60 === 0) return `${m / 60} giờ trước`;
  return `${m} phút trước`;
}

/** The 11 colours of an event in Google: id, name, colour. */
export const EVENT_COLORS: { id: string; name: string; color: string }[] = [
  { id: "1", name: "Oải hương", color: "#7986cb" }, { id: "2", name: "Xô thơm", color: "#33b679" }, { id: "3", name: "Nho", color: "#8e24aa" }, { id: "4", name: "Hồng hạc", color: "#e67c73" },
  { id: "5", name: "Chuối", color: "#f6bf26" }, { id: "6", name: "Quýt", color: "#f4511e" }, { id: "7", name: "Khổng tước", color: "#039be5" }, { id: "8", name: "Than chì", color: "#616161" },
  { id: "9", name: "Việt quất", color: "#3f51b5" }, { id: "10", name: "Húng quế", color: "#0b8043" }, { id: "11", name: "Cà chua", color: "#d50000" },
];

/** A loose test for "this looks like an email" (the server checks again). */
export const isEmail = (s: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
