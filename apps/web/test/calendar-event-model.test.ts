import { describe, expect, it } from "vitest";
import { draftFromEvent, isInstanceId, movedWhen, newDraft, resizedWhen, timeProblem, toPayload, whenText, type EventDetail } from "../src/pages/calendar/event-model";

const base: EventDetail = {
  calendar_id: "primary", id: "e1", summary: "Giao ban", description: null, location: null, all_day: false,
  start: { date: null, date_time: "2026-12-18T09:00:00+07:00", time_zone: "Asia/Ho_Chi_Minh" }, end: { date: null, date_time: "2026-12-18T10:30:00+07:00", time_zone: "Asia/Ho_Chi_Minh" },
  attendees: [{ email: "a@x.vn", name: null, response_status: "accepted", self: false, organizer: false, optional: true, resource: false }], guests_can_modify: false, guests_can_invite_others: true, guests_can_see_other_guests: true,
  meet_link: null, reminders: { use_default: true, overrides: [] }, recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=FR", "EXDATE:20261225T020000Z"], recurring_event_id: null, original_start: null,
  color_id: null, busy: true, visibility: null, organizer: null, can_edit: true, html_link: null, updated: null, soe_task_id: null,
};

describe("Sự kiện: form", () => {
  it("a new event ends at 24:00 on the next day", () => {
    const d = newDraft("2026-12-18", 1380, 1440, "primary");
    expect([d.endDate, d.endTime]).toEqual(["2026-12-19", "00:00"]);
  });
  it("reads an event and writes the same times back (Vietnam time)", () => {
    const d = draftFromEvent(base);
    expect([d.startDate, d.startTime, d.endDate, d.endTime]).toEqual(["2026-12-18", "09:00", "2026-12-18", "10:30"]);
    expect(d.rule?.freq).toBe("WEEKLY");
    expect(d.recurrenceRest).toEqual(["EXDATE:20261225T020000Z"]);
    const p = toPayload(d, true);
    expect(p.start).toEqual({ date_time: "2026-12-18T09:00:00+07:00", time_zone: "Asia/Ho_Chi_Minh" });
    expect(p.attendees).toEqual([{ email: "a@x.vn", optional: true }]);
    expect(p.recurrence).toBeUndefined(); // untouched: not sent on update
    expect(toPayload({ ...d, recurrenceTouched: true }, true).recurrence).toEqual(["RRULE:FREQ=WEEKLY;BYDAY=FR", "EXDATE:20261225T020000Z"]);
    expect(toPayload(d, false).recurrence).toBeDefined(); // create always sends it
  });
  it("an all-day event shows its last day and writes the exclusive end", () => {
    const e: EventDetail = { ...base, all_day: true, start: { date: "2026-12-18", date_time: null, time_zone: null }, end: { date: "2026-12-20", date_time: null, time_zone: null }, recurrence: [] };
    const d = draftFromEvent(e);
    expect([d.startDate, d.endDate]).toEqual(["2026-12-18", "2026-12-19"]);
    const p = toPayload(d, true);
    expect(p.start).toEqual({ date: "2026-12-18" });
    expect(p.end).toEqual({ date: "2026-12-20" });
    expect(whenText(e)).toBe("Thứ Sáu, 18/12/2026 - Thứ Bảy, 19/12/2026");
  });
  it("catches an end before the start", () => {
    const d = draftFromEvent(base);
    expect(timeProblem(d)).toBeNull();
    expect(timeProblem({ ...d, endTime: "09:00" })).not.toBeNull();
    expect(timeProblem({ ...d, allDay: true, endDate: "2026-12-17" })).not.toBeNull();
    expect(timeProblem({ ...d, allDay: true, endDate: "2026-12-18" })).toBeNull();
  });
  it("custom reminders are sent as a list", () => {
    const d = { ...draftFromEvent(base), reminders: { use_default: false, overrides: [{ method: "popup" as const, minutes: 10 }] } };
    expect(toPayload(d, true).reminders).toEqual({ use_default: false, overrides: [{ method: "popup", minutes: 10 }] });
  });
});

describe("Sự kiện: kéo", () => {
  const timed = { start: "2026-12-18T02:00:00Z", end: "2026-12-18T03:30:00Z", all_day: false }; // 09:00 - 10:30 in Vietnam
  it("moves to a slot and keeps the length", () => {
    const m = movedWhen(timed, "2026-12-21", 840)!; // 14:00
    expect(m.start.date_time).toBe("2026-12-21T07:00:00.000Z");
    expect(m.end.date_time).toBe("2026-12-21T08:30:00.000Z");
  });
  it("dropped on a whole day keeps the time of day", () => {
    expect(movedWhen(timed, "2026-12-22", null)!.start.date_time).toBe("2026-12-22T02:00:00.000Z");
  });
  it("an all-day event moves only to a day and keeps its length", () => {
    const allDay = { start: "2026-12-17T17:00:00Z", end: "2026-12-19T17:00:00Z", all_day: true }; // 18 and 19/12, two days
    expect(movedWhen(allDay, "2026-12-24", null)).toEqual({ start: { date: "2026-12-24" }, end: { date: "2026-12-26" } });
    expect(movedWhen(allDay, "2026-12-24", 600)).toBeNull();
  });
  it("resizes to an end minute of the day", () => {
    expect(resizedWhen("2026-12-18", 660).end.date_time).toBe("2026-12-18T04:00:00.000Z");
  });
  it("tells an occurrence of a series from a single event", () => {
    expect(isInstanceId("abc123_20261218T020000Z")).toBe(true);
    expect(isInstanceId("abc123_20261218")).toBe(true);
    expect(isInstanceId("abc123")).toBe(false);
  });
});
