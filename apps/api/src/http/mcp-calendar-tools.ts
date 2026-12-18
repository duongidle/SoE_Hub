/**
 * The selective MCP tool of the Lịch menu (design module10 8.3, 10U-A2): `calendar` lists the events of a range (own calendars, and other people's when
 * emails are given) or saves one (creates when there is no `event_id`, else updates). Like the other selective tools it only maps an easy input onto registry
 * operations (`calendar.*`) through the executor, so the menu and level of the connection and the rights of its owner stay in the operations: a connection
 * with the menu Lịch at read level lists, and is refused when it saves. One tool for both because the list of tools is capped at 30 (Module 5 4.1).
 */
import { AppError } from "@soe/shared";
import type { ToolDef } from "./mcp";

type Obj = Record<string, unknown>;
const STR = (description: string) => ({ type: "string", description });
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const vnToday = (plus = 0): string => new Date(Date.now() + 7 * 3600_000 + plus * 86400_000).toISOString().slice(0, 10);
/** "2026-12-20" is an all-day side, an ISO date-time with an offset a timed one. */
function when(v: unknown, name: string): Obj | undefined {
  if (v === undefined) return undefined;
  const s = String(v).trim();
  if (DAY.test(s)) return { date: s };
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(s)) return { date_time: s };
  throw new AppError("validation_error", name + " phải là YYYY-MM-DD (cả ngày) hoặc ngày giờ ISO có múi giờ, ví dụ 2026-12-20T09:00:00+07:00.", { reason: "calendar_bad_time" });
}

export const calendarTool: ToolDef = {
  name: "calendar",
  description:
    "Google Calendar of the user (Lịch menu). action=list (default): events from..to (YYYY-MM-DD, default today..+7 days) as a compact table; pass emails (up to 10) to also see other people's calendars (their events when shared, else only busy blocks, else nothing). action=save: create an event (no event_id) or change one (event_id + calendar_id from list; recurring events: scope this|following|all). Times: YYYY-MM-DD for all-day, ISO date-time with offset otherwise. Guests get no email unless send_updates=all. Saving needs the Lịch menu at write level.",
  inputSchema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["list", "save"], description: "Default list." },
      from: STR("list: YYYY-MM-DD."), to: STR("list: YYYY-MM-DD (included)."),
      emails: { type: "array", items: { type: "string" }, description: "list: people whose calendar to lay over (max 10)." },
      event_id: STR("save: the event to change; leave out to create."), calendar_id: STR("save: calendar of the event (default: primary)."),
      summary: STR("save: title."), start: STR("save: YYYY-MM-DD or ISO date-time."), end: STR("save: YYYY-MM-DD (the day after the last for all-day) or ISO date-time."),
      description: STR("save: notes."), location: STR("save: place."),
      attendees: { type: "array", items: { type: "string" }, description: "save: guest emails (replaces the list)." },
      meet: { type: "boolean", description: "save: add a Google Meet link." },
      recurrence: { type: "array", items: { type: "string" }, description: "save: Google rules, e.g. RRULE:FREQ=WEEKLY;BYDAY=MO." },
      scope: { type: "string", enum: ["this", "following", "all"], description: "save, recurring event: default this." },
      send_updates: { type: "string", enum: ["all", "externalOnly", "none"], description: "save: who gets the email. Default none." },
    },
    additionalProperties: false,
  },
  annotations: { title: "Calendar: list or save events" },
  need: { menus: ["calendar"], access: "read" },
  async run(ctx, a) {
    if (a.action === "save") {
      const body: Obj = {};
      for (const k of ["summary", "description", "location", "meet", "recurrence", "send_updates", "calendar_id"]) if (a[k] !== undefined) body[k] = a[k];
      const s = when(a.start, "start");
      const e = when(a.end, "end");
      if (s) body.start = s;
      if (e) body.end = e;
      if (Array.isArray(a.attendees)) body.attendees = a.attendees.map((x) => ({ email: String(x) }));
      if (a.event_id === undefined) return ctx.call("calendar.event.create", body);
      return ctx.call("calendar.event.update", { ...body, event_id: a.event_id, ...(a.scope !== undefined ? { scope: a.scope } : {}) });
    }
    const from = typeof a.from === "string" ? a.from : vnToday();
    const to = typeof a.to === "string" ? a.to : vnToday(7);
    const own = (await ctx.call("calendar.event.list", { from, to })) as { linked: boolean; state: string | null; items: { calendar_id: string; event_id: string; title: string; start: string; end: string; all_day: boolean; busy: boolean }[]; syncing: boolean };
    const out: Obj = {
      linked: own.linked, state: own.state, syncing: own.syncing,
      columns: ["calendar_id", "event_id", "title", "start", "end", "all_day", "busy"],
      rows: own.items.map((x) => [x.calendar_id, x.event_id, x.title, x.start, x.end, x.all_day, x.busy]),
    };
    if (Array.isArray(a.emails) && a.emails.length > 0) {
      const p = (await ctx.call("calendar.people.events", { emails: a.emails.map(String).join(","), from, to })) as { people: { email: string; access: string; error: string | null; items: { title: string | null; start: string; end: string; all_day: boolean; busy: boolean }[] }[] };
      out.people = p.people.map((x) => ({ email: x.email, access: x.access, error: x.error, columns: ["title", "start", "end", "all_day", "busy"], rows: x.items.map((i) => [i.title, i.start, i.end, i.all_day, i.busy]) }));
    }
    return out;
  },
};
