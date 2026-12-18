import { randomUUID } from "node:crypto";
import { AppError } from "@soe/shared";
import type { Config } from "../../../config";
import { assertOutboundAllowed, isTestInstance } from "../../../core/outbound";

/**
 * A thin client over the Google REST APIs (design module10 8.2, 3.10). Everything that talks to Google goes through `GoogleApi`, so a test swaps it with
 * `setGoogleApi` and never touches the network. Only the fields Workhub keeps are asked for (no description, no attendees).
 */
export const SCOPES = {
  identity: ["openid", "email"],
  /** Read and write events (10T, 12/12: writing a task into Google Calendar). Also lets the sync read, so it replaces `calendar.readonly`. */
  calendar: "https://www.googleapis.com/auth/calendar.events",
  /** The scope the first version asked for (read only). A link that holds only this one has to connect again to write (`needs_reconsent`). */
  calendarReadonly: "https://www.googleapis.com/auth/calendar.readonly",
  /** Look people up in the company directory (10U, 18/12: the "Tìm người" box; People API `searchDirectoryPeople`). */
  directoryRead: "https://www.googleapis.com/auth/directory.readonly",
  /** Read the list of calendars and their colours (`calendarList.list`; `calendar.events` does not cover it, 403 measured 18/12). Narrowest scope for it. */
  calendarList: "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  /** Free/busy of other people (`freebusy.query`; `calendar.events` does not cover it). */
  calendarFreebusy: "https://www.googleapis.com/auth/calendar.events.freebusy",
  driveFile: "https://www.googleapis.com/auth/drive.file",
  driveMeta: "https://www.googleapis.com/auth/drive.metadata.readonly",
} as const;

export interface GoogleCalendar { id: string; summary: string; primary: boolean; /** The person owns it (`accessRole` owner): only these are read into the cache and count against the capacity; the others are calendars subscribed to. */ owned: boolean; /** The colour of the calendar in Google (hex), when Google gives it. */ color?: string | null }
/** A person of the company directory (People API `searchDirectoryPeople`). */
export interface DirectoryPerson { email: string; name: string | null; photo: string | null }
/** An event of ANOTHER person's calendar as far as Google lets the caller see it (a private event comes without a title). */
export interface PeerEvent { id: string; status: string; summary: string | null; start: string; end: string; allDay: boolean; busy: boolean; visibility: string | null;
  /** The answer of the OWNER of that calendar to this event (the attendee marked `self` on that copy); null when they are not a guest. Never the guest list. */
  responseStatus?: ResponseStatus | null }
/** The answer of `freebusy.query` for one calendar: `ok` false when Google could not read it (not found, no right). */
export interface FreeBusyResult { email: string; ok: boolean; busy: { start: string; end: string }[] }
export interface GoogleEvent {
  id: string; status: string; summary: string | null; start: string; end: string; allDay: boolean; busy: boolean;
  etag?: string | null;
  /** The `updated` time of the event in Google (ISO). */
  updated?: string | null;
  /** `default` | `public` | `private` | `confidential`. */
  visibility?: string | null;
  /** The video link Google made for the event (Meet), null when it has none. Read only; SoE never creates one. */
  meetLink?: string | null;
  /** The id of the Workhub task when this event was made by SoE Hub (private extended property `soe_task`). */
  soeTaskId?: string | null;
  /** My own answer to the invitation; null when I am not a guest (only mine is kept, never the guest list). */
  selfResponse?: ResponseStatus | null;
  /** The colour this event has in Google ("1".."11"); null = the colour of its calendar. */
  colorId?: string | null;
}
/** What Workhub writes into an event: name, hours, the link back, the display choice, and the mark (`soeTaskId`). No guests, no emails. */
export interface EventInput { /** A fixed id (base32hex): a second create with the same id is refused by Google (409), so two workers never make two events. */ id?: string; summary: string; start: Date; end: Date; description: string; visibility: "private" | "default"; soeTaskId: string; soeUserId: string }
export interface EventPatch { summary?: string; start?: Date; end?: Date; visibility?: "private" | "default" }
export interface WrittenEvent { id: string; etag: string | null; updated: string | null; visibility: string | null }
/** One side of an event time as Google keeps it: a date (all day) or an instant with the time zone it was set in. */
export type EventWhen = { date: string } | { dateTime: string; timeZone?: string };
export type ResponseStatus = "needsAction" | "declined" | "tentative" | "accepted";
export interface Attendee { email: string; name: string | null; responseStatus: ResponseStatus; self: boolean; organizer: boolean; optional: boolean; resource: boolean }
/** An event with everything the Lịch menu shows (10U). Read from Google when opened, never stored (the cache keeps hours, title, busy flag). */
export interface EventDetail {
  id: string; status: string; summary: string | null; description: string | null; location: string | null;
  start: EventWhen; end: EventWhen; allDay: boolean;
  attendees: Attendee[]; guestsCanModify: boolean; guestsCanInviteOthers: boolean; guestsCanSeeOtherGuests: boolean;
  meetLink: string | null;
  reminders: { useDefault: boolean; overrides: { method: "popup" | "email"; minutes: number }[] };
  recurrence: string[]; recurringEventId: string | null;
  /** For an instance of a series: the start it had in the series (before any move). */
  originalStart: EventWhen | null;
  colorId: string | null; busy: boolean; visibility: string | null;
  organizer: { email: string | null; name: string | null; self: boolean } | null;
  /** The caller may change this event (they made it, are the organizer, or guests may modify). */
  canEdit: boolean;
  etag: string | null; updated: string | null; htmlLink: string | null;
  /** The id of the Workhub task when SoE Hub made this event (`soe_task`). */
  soeTaskId: string | null;
}
/** What the Lịch menu writes. A field left out is not touched (patch) or default (create). `attendees` replaces the whole guest list. */
export interface EventWrite {
  summary?: string; description?: string; location?: string;
  start?: EventWhen; end?: EventWhen;
  attendees?: { email: string; optional?: boolean; responseStatus?: ResponseStatus }[];
  guestsCanModify?: boolean; guestsCanInviteOthers?: boolean; guestsCanSeeOtherGuests?: boolean;
  /** True: ask Google for a Meet link (`conferenceData.createRequest`). */
  meet?: boolean;
  reminders?: { useDefault: boolean; overrides?: { method: "popup" | "email"; minutes: number }[] };
  recurrence?: string[];
  /** `null` clears the colour. */
  colorId?: string | null;
  busy?: boolean;
  visibility?: "default" | "public" | "private";
}
export type SendUpdates = "all" | "externalOnly" | "none";
/** An instance of a series, as listed by Google. */
export interface SeriesInstance { id: string; start: EventWhen; originalStart: EventWhen }
/** A cell of a sheet as the Sheets API gives it with `UNFORMATTED_VALUE` + `FORMATTED_STRING`: numbers and booleans as they are, text and dates as the text people see (design module13 16.3). */
export type SheetCell = string | number | boolean | null;
export interface SheetTab { sheetId: number; title: string; rowCount: number; columnCount: number }
/** A spreadsheet file: its name and its tabs (grid tabs only). */
export interface SheetMeta { id: string; name: string; tabs: SheetTab[] }
/**
 * The error of a Sheets call. `reason`: `sheet_gone` (file or right gone: 403/404), `sheet_range` (the range does not exist: the tab was deleted or renamed), `sheet_busy` (429, 503 or a 403
 * "too fast": Google refused and nothing was written, a second try is safe), `sheet_network` (a read that did not reach Google), `sheet_write_unknown` (a WRITE that may or may not have reached
 * Google: never tried again by itself), `google_error` (any other).
 */
export function sheetFailure(status: number, bodyText: string, what: string, write: boolean): AppError {
  const rate = status === 403 && /"reason"\s*:\s*"(rateLimitExceeded|userRateLimitExceeded)"/.test(bodyText);
  if (status === 429 || status === 503 || rate) return new AppError("internal_error", `Google đang giới hạn tốc độ (${what}). Thử lại sau.`, { reason: "sheet_busy", status });
  if (status === 403 || status === 404) return new AppError("conflict", "Không mở được file Google Sheet này (file đã xoá hoặc người chọn file mất quyền).", { reason: "sheet_gone", status });
  if (status === 400 && /Unable to parse range|Requested entity was not found|exceeds grid limits/i.test(bodyText)) return new AppError("conflict", "Trang tính không còn (đã xoá hoặc đổi chỗ).", { reason: "sheet_range", status });
  if (write && status >= 500) return new AppError("internal_error", `Không rõ Google đã ghi chưa (${what}). Kiểm tra trang tính trước khi chạy lại.`, { reason: "sheet_write_unknown", status });
  return new AppError("internal_error", `Google trả lỗi ${status} khi ${what}.`, { reason: "google_error", status });
}
export interface DriveMeta { id: string; name: string; mimeType: string; iconLink: string | null }
export interface TokenSet { accessToken: string; refreshToken: string | null; scope: string; email: string | null; expiresIn: number }

/** Google refused the refresh token (revoked, expired): the person has to connect again. */
/**
 * The error of a write Google refused. Google also says "too fast" with a 403 (reason `rateLimitExceeded` or `userRateLimitExceeded` in the body): that is the same as a 429 (`google_error`,
 * status 429: transient, the outbox tries again). Any other 403, and 404, is the person's to fix (no write access to this calendar, calendar gone).
 */
export function writeFailure(status: number, bodyText: string, what: string): AppError {
  const rate = status === 403 && /"reason"\s*:\s*"(rateLimitExceeded|userRateLimitExceeded)"/.test(bodyText);
  if (!rate && (status === 403 || status === 404)) return new AppError("conflict", "Không ghi được vào lịch Google này (không có quyền ghi hoặc lịch không còn).", { reason: "google_calendar_not_writable", status });
  const st = rate ? 429 : status;
  return new AppError("internal_error", `Google trả lỗi ${st} khi ${what}.`, { reason: "google_error", status: st });
}
export class GoogleRevokedError extends Error {}

export interface GoogleApi {
  authUrl(o: { state: string; scopes: string[]; redirectUri: string; loginHint?: string }): string;
  exchangeCode(code: string, redirectUri: string): Promise<TokenSet>;
  refresh(refreshToken: string): Promise<{ accessToken: string; expiresIn: number }>;
  revoke(token: string): Promise<void>;
  listCalendars(accessToken: string): Promise<GoogleCalendar[]>;
  listEvents(accessToken: string, calendarId: string, timeMin: Date, timeMax: Date): Promise<GoogleEvent[]>;
  /** One event; `null` when it is gone (404, 410) or cancelled. */
  getEvent(accessToken: string, calendarId: string, eventId: string): Promise<GoogleEvent | null>;
  createEvent(accessToken: string, calendarId: string, input: EventInput): Promise<WrittenEvent>;
  /** `null` when the event is gone. */
  patchEvent(accessToken: string, calendarId: string, eventId: string, patch: EventPatch): Promise<WrittenEvent | null>;
  /** A missing event counts as deleted. */
  deleteEvent(accessToken: string, calendarId: string, eventId: string): Promise<void>;
  driveFile(accessToken: string, fileId: string): Promise<DriveMeta | null>;
  // ---- the Lịch menu (10U): full events, guests, Meet, series, replies --------------------------------------------------------------------------
  /** One event with everything; `null` when it is gone (404, 410) or cancelled. */
  getEventDetail(accessToken: string, calendarId: string, eventId: string): Promise<EventDetail | null>;
  insertEvent(accessToken: string, calendarId: string, input: EventWrite, sendUpdates: SendUpdates): Promise<EventDetail>;
  /** Patch (only the fields given). `null` when the event is gone. */
  modifyEvent(accessToken: string, calendarId: string, eventId: string, patch: EventWrite, sendUpdates: SendUpdates): Promise<EventDetail | null>;
  /** A missing event counts as deleted. */
  removeEvent(accessToken: string, calendarId: string, eventId: string, sendUpdates: SendUpdates): Promise<void>;
  /** The caller's own answer to an invitation (`self` attendee). `null` when the event is gone or the caller is not a guest. */
  respondEvent(accessToken: string, calendarId: string, eventId: string, response: Exclude<ResponseStatus, "needsAction">, sendUpdates: SendUpdates): Promise<EventDetail | null>;
  /** The instances of a series (not cancelled), from the first up to `before` (exclusive, by original start) when given. */
  listInstances(accessToken: string, calendarId: string, masterId: string, before?: Date): Promise<SeriesInstance[]>;
  // ---- reading other people (10U-A2): all reads, never stored ------------------------------------------------------------------------------------
  /** People of the company directory whose name or email starts with `query`. Google refusing (no right, directory sharing off) throws `AppError` with reason `google_directory_unavailable`. */
  searchDirectory(accessToken: string, query: string, limit: number): Promise<DirectoryPerson[]>;
  /** The events of another person's calendar for a range (single events). `null` when Google refuses (403, 404): the caller then asks for free/busy. */
  listPeerEvents(accessToken: string, calendarId: string, timeMin: Date, timeMax: Date): Promise<PeerEvent[] | null>;
  /** Free/busy blocks of up to 50 calendars in one call. */
  freeBusy(accessToken: string, emails: string[], timeMin: Date, timeMax: Date): Promise<FreeBusyResult[]>;
  // ---- Google Sheet (13K-S1, design module13 16): `drive.file` covers all four calls for a file the person picked --------------------------------------
  /** The name and tabs of a file; `null` when it is gone or not shared with this app (403, 404). */
  sheetMeta(accessToken: string, fileId: string): Promise<SheetMeta | null>;
  /** Several ranges (A1, tab title quoted) in one call, rows as they are in the sheet (a blank row inside is `[]`, rows after the last one with data are left out). Never writes. */
  sheetRead(accessToken: string, fileId: string, ranges: string[]): Promise<SheetCell[][][]>;
  /** Adds the rows after the last row with data of the table at `range` (Google finds the row at the moment of the write, so two writers never share one) and gives the range written, e.g. `'Tab'!A5:C5`. */
  sheetAppend(accessToken: string, fileId: string, range: string, rows: SheetCell[][]): Promise<{ updatedRange: string }>;
  /** Writes each block at its range (one call). Text that looks like a number, a date or a formula is written as text by the caller (the input is `USER_ENTERED`). */
  sheetWrite(accessToken: string, fileId: string, data: { range: string; values: SheetCell[][] }[]): Promise<void>;
}

export const googleConfigured = (cfg: Config): boolean => !!cfg.GOOGLE_CLIENT_ID && !!cfg.GOOGLE_CLIENT_SECRET;
export function assertGoogleConfigured(cfg: Config): void {
  if (!googleConfigured(cfg)) throw new AppError("conflict", "Chưa cấu hình Google. Liên hệ Admin để thêm GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET.", { reason: "google_not_configured" });
}
export const linkRedirectUri = (cfg: Config): string => cfg.GOOGLE_LINK_REDIRECT_URI ?? `${cfg.PUBLIC_URL}/api/google/link/callback`;

let override: GoogleApi | null = null;
/** Tests only: replace the Google client (null = the real one). */
export function setGoogleApi(api: GoogleApi | null): void {
  override = api;
}
/** On the test instance (`APP_ENV=test`) every write to Google fails with "Bị chặn ở bản test"; reads go through (design ha-tang 7). */
function guardWrites(api: GoogleApi, cfg: Config): GoogleApi {
  if (!isTestInstance(cfg)) return api;
  const blocked = (what: string) => async (): Promise<never> => {
    try {
      assertOutboundAllowed(cfg, what);
    } catch (e) {
      throw new AppError("conflict", (e as Error).message, { reason: "outbound_blocked" });
    }
    throw new Error("unreachable");
  };
  return {
    ...api,
    createEvent: blocked("không tạo sự kiện lên Google Calendar"),
    patchEvent: blocked("không sửa sự kiện trên Google Calendar"),
    deleteEvent: blocked("không xoá sự kiện trên Google Calendar"),
    insertEvent: blocked("không tạo sự kiện lên Google Calendar"),
    modifyEvent: blocked("không sửa sự kiện trên Google Calendar"),
    removeEvent: blocked("không xoá sự kiện trên Google Calendar"),
    respondEvent: blocked("không trả lời lời mời trên Google Calendar"),
    sheetAppend: blocked("không thêm dòng vào Google Sheet"),
    sheetWrite: blocked("không sửa dòng trong Google Sheet"),
  };
}
export function googleApi(cfg: Config): GoogleApi {
  return guardWrites(override ?? realApi(cfg), cfg);
}

async function json<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    if (res.status === 400 && body.includes("invalid_grant")) throw new GoogleRevokedError(body.slice(0, 200));
    throw new AppError("internal_error", `Google trả lỗi ${res.status} khi ${what}.`, { reason: "google_error", status: res.status });
  }
  return (await res.json()) as T;
}

function realApi(cfg: Config): GoogleApi {
  const form = (o: Record<string, string>) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o).toString() });
  const auth = (t: string) => ({ headers: { authorization: `Bearer ${t}` } });
  const send = (t: string, method: string, body?: unknown) => ({ method, headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const evUrl = (cal: string, id?: string) => `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal)}/events${id ? `/${encodeURIComponent(id)}` : ""}`;
  const FIELDS = "id,status,summary,start,end,transparency,etag,updated,visibility,extendedProperties/private,colorId,hangoutLink,conferenceData/entryPoints(entryPointType,uri),attendees(self,responseStatus)";
  type Raw = { hangoutLink?: string; conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] }; colorId?: string; id: string; status?: string; summary?: string; transparency?: string; etag?: string; updated?: string; visibility?: string; start?: { date?: string; dateTime?: string }; end?: { date?: string; dateTime?: string }; extendedProperties?: { private?: Record<string, string> }; attendees?: { email?: string; displayName?: string; responseStatus?: string; self?: boolean; organizer?: boolean; optional?: boolean; resource?: boolean }[] };
  /** My own answer (the attendee marked `self`); null when I am not a guest. */
  const selfAnswer = (a: Raw["attendees"]): ResponseStatus | null => { const m = a?.find((x) => x.self); return m ? ((m.responseStatus as ResponseStatus | undefined) ?? "needsAction") : null; };
  const toEvent = (e: Raw): GoogleEvent | null => {
    const s = e.start?.dateTime ?? e.start?.date;
    const en = e.end?.dateTime ?? e.end?.date;
    if (!s || !en) return null;
    return { id: e.id, status: e.status ?? "confirmed", summary: e.summary ?? null, start: s, end: en, allDay: !e.start?.dateTime, busy: e.transparency !== "transparent", etag: e.etag ?? null, updated: e.updated ?? null, visibility: e.visibility ?? null, soeTaskId: e.extendedProperties?.private?.soe_task ?? null, selfResponse: selfAnswer(e.attendees), colorId: e.colorId ?? null, meetLink: e.hangoutLink ?? e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri ?? null };
  };
  const written = (e: Raw): WrittenEvent => ({ id: e.id, etag: e.etag ?? null, updated: e.updated ?? null, visibility: e.visibility ?? null });
  /** A write Google refuses (no write access to this calendar, calendar not found) is the person's to fix; the rest is an error of Google. */
  const writeFail = async (res: Response, what: string): Promise<never> => {
    throw writeFailure(res.status, await res.text().catch(() => ""), what);
  };
  const body = (o: EventPatch & { id?: string; description?: string; soeTaskId?: string; soeUserId?: string }) => ({
    ...(o.id ? { id: o.id } : {}),
    ...(o.summary !== undefined ? { summary: o.summary } : {}),
    ...(o.start ? { start: { dateTime: o.start.toISOString() } } : {}),
    ...(o.end ? { end: { dateTime: o.end.toISOString() } } : {}),
    ...(o.visibility ? { visibility: o.visibility } : {}),
    ...(o.description !== undefined ? { description: o.description } : {}),
    ...(o.soeTaskId ? { extendedProperties: { private: { soe_task: o.soeTaskId, soe_user: o.soeUserId ?? "" } } } : {}),
  });
  // ---- full events (10U) ----
  type RawFull = Raw & {
    description?: string; location?: string; recurrence?: string[]; recurringEventId?: string; colorId?: string; hangoutLink?: string; htmlLink?: string;
    originalStartTime?: { date?: string; dateTime?: string; timeZone?: string };
    start?: { date?: string; dateTime?: string; timeZone?: string }; end?: { date?: string; dateTime?: string; timeZone?: string };
    attendees?: { email?: string; displayName?: string; responseStatus?: string; self?: boolean; organizer?: boolean; optional?: boolean; resource?: boolean }[];
    guestsCanModify?: boolean; guestsCanInviteOthers?: boolean; guestsCanSeeOtherGuests?: boolean;
    conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
    reminders?: { useDefault?: boolean; overrides?: { method?: string; minutes?: number }[] };
    organizer?: { email?: string; displayName?: string; self?: boolean }; creator?: { email?: string; self?: boolean };
  };
  const DETAIL_FIELDS = "id,status,summary,description,location,start,end,recurrence,recurringEventId,originalStartTime,colorId,transparency,visibility,etag,updated,htmlLink,hangoutLink,conferenceData/entryPoints,attendees,guestsCanModify,guestsCanInviteOthers,guestsCanSeeOtherGuests,reminders,organizer,creator,extendedProperties/private";
  const whenOf = (w: { date?: string; dateTime?: string; timeZone?: string } | undefined): EventWhen => (w?.dateTime ? { dateTime: w.dateTime, ...(w.timeZone ? { timeZone: w.timeZone } : {}) } : { date: w?.date ?? "" });
  const toDetail = (e: RawFull): EventDetail => {
    const guestsCanModify = !!e.guestsCanModify;
    return {
      id: e.id, status: e.status ?? "confirmed", summary: e.summary ?? null, description: e.description ?? null, location: e.location ?? null,
      start: whenOf(e.start), end: whenOf(e.end), allDay: !e.start?.dateTime,
      attendees: (e.attendees ?? []).filter((a) => a.email).map((a) => ({ email: a.email!, name: a.displayName ?? null, responseStatus: (a.responseStatus as ResponseStatus | undefined) ?? "needsAction", self: !!a.self, organizer: !!a.organizer, optional: !!a.optional, resource: !!a.resource })),
      guestsCanModify,
      // Google's defaults: guests may invite others and see the list unless the organizer said no.
      guestsCanInviteOthers: e.guestsCanInviteOthers !== false, guestsCanSeeOtherGuests: e.guestsCanSeeOtherGuests !== false,
      meetLink: e.hangoutLink ?? e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri ?? null,
      reminders: { useDefault: e.reminders?.useDefault ?? true, overrides: (e.reminders?.overrides ?? []).filter((o) => o.method === "popup" || o.method === "email").map((o) => ({ method: o.method as "popup" | "email", minutes: o.minutes ?? 0 })) },
      recurrence: e.recurrence ?? [], recurringEventId: e.recurringEventId ?? null, originalStart: e.originalStartTime ? whenOf(e.originalStartTime) : null,
      colorId: e.colorId ?? null, busy: e.transparency !== "transparent", visibility: e.visibility ?? null,
      organizer: e.organizer ? { email: e.organizer.email ?? null, name: e.organizer.displayName ?? null, self: !!e.organizer.self } : null,
      // No organizer = a private copy on the person's own calendar. Otherwise: organizer or creator is the caller, or guests may modify.
      canEdit: !e.organizer || !!e.organizer.self || !!e.creator?.self || guestsCanModify,
      etag: e.etag ?? null, updated: e.updated ?? null, htmlLink: e.htmlLink ?? null, soeTaskId: e.extendedProperties?.private?.soe_task ?? null,
    };
  };
  const whenBody = (w: EventWhen) => ("date" in w ? { date: w.date } : { dateTime: w.dateTime, ...(w.timeZone ? { timeZone: w.timeZone } : {}) });
  const writeBody = (w: EventWrite) => ({
    ...(w.summary !== undefined ? { summary: w.summary } : {}),
    ...(w.description !== undefined ? { description: w.description } : {}),
    ...(w.location !== undefined ? { location: w.location } : {}),
    ...(w.start ? { start: whenBody(w.start) } : {}),
    ...(w.end ? { end: whenBody(w.end) } : {}),
    ...(w.attendees ? { attendees: w.attendees.map((a) => ({ email: a.email, ...(a.optional ? { optional: true } : {}), ...(a.responseStatus ? { responseStatus: a.responseStatus } : {}) })) } : {}),
    ...(w.guestsCanModify !== undefined ? { guestsCanModify: w.guestsCanModify } : {}),
    ...(w.guestsCanInviteOthers !== undefined ? { guestsCanInviteOthers: w.guestsCanInviteOthers } : {}),
    ...(w.guestsCanSeeOtherGuests !== undefined ? { guestsCanSeeOtherGuests: w.guestsCanSeeOtherGuests } : {}),
    ...(w.meet ? { conferenceData: { createRequest: { requestId: randomUUID(), conferenceSolutionKey: { type: "hangoutsMeet" } } } } : {}),
    ...(w.reminders ? { reminders: { useDefault: w.reminders.useDefault, ...(w.reminders.useDefault ? {} : { overrides: w.reminders.overrides ?? [] }) } } : {}),
    ...(w.recurrence ? { recurrence: w.recurrence } : {}),
    ...(w.colorId !== undefined ? { colorId: w.colorId } : {}),
    ...(w.busy !== undefined ? { transparency: w.busy ? "opaque" : "transparent" } : {}),
    ...(w.visibility ? { visibility: w.visibility } : {}),
  });
  /** Query of a write: who is told (`sendUpdates`) and whether Meet may be made (`conferenceDataVersion`). */
  const wq = (u: SendUpdates, meet?: boolean) => `?sendUpdates=${u}&conferenceDataVersion=${meet ? 1 : 0}&fields=${encodeURIComponent(DETAIL_FIELDS)}`;
  return {
    authUrl({ state, scopes, redirectUri, loginHint }) {
      const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      const q = new URLSearchParams({ client_id: cfg.GOOGLE_CLIENT_ID!, redirect_uri: redirectUri, response_type: "code", scope: scopes.join(" "), state, access_type: "offline", prompt: "consent", include_granted_scopes: "true" });
      if (loginHint) q.set("login_hint", loginHint);
      u.search = q.toString();
      return u.toString();
    },
    async exchangeCode(code, redirectUri) {
      const r = await json<{ access_token: string; refresh_token?: string; scope: string; expires_in: number; id_token?: string }>(
        await fetch("https://oauth2.googleapis.com/token", form({ code, client_id: cfg.GOOGLE_CLIENT_ID!, client_secret: cfg.GOOGLE_CLIENT_SECRET!, redirect_uri: redirectUri, grant_type: "authorization_code" })), "đổi mã đăng nhập");
      let email: string | null = null;
      if (r.id_token) {
        try {
          email = (JSON.parse(Buffer.from(r.id_token.split(".")[1]!, "base64url").toString("utf8")) as { email?: string }).email ?? null;
        } catch {
          email = null;
        }
      }
      return { accessToken: r.access_token, refreshToken: r.refresh_token ?? null, scope: r.scope, email, expiresIn: r.expires_in };
    },
    async refresh(refreshToken) {
      const r = await json<{ access_token: string; expires_in: number }>(await fetch("https://oauth2.googleapis.com/token", form({ refresh_token: refreshToken, client_id: cfg.GOOGLE_CLIENT_ID!, client_secret: cfg.GOOGLE_CLIENT_SECRET!, grant_type: "refresh_token" })), "làm mới quyền");
      return { accessToken: r.access_token, expiresIn: r.expires_in };
    },
    async revoke(token) {
      await fetch("https://oauth2.googleapis.com/revoke", form({ token })).catch(() => undefined);
    },
    async listCalendars(t) {
      const r = await json<{ items?: { id: string; summary?: string; summaryOverride?: string; primary?: boolean; backgroundColor?: string; accessRole?: string }[] }>(await fetch("https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader&fields=items(id,summary,summaryOverride,primary,backgroundColor,accessRole)", auth(t)), "đọc danh sách lịch");
      return (r.items ?? []).map((c) => ({ id: c.id, summary: c.summaryOverride ?? c.summary ?? c.id, primary: !!c.primary, owned: !!c.primary || c.accessRole === "owner", color: c.backgroundColor ?? null }));
    },
    async listEvents(t, calendarId, timeMin, timeMax) {
      const out: GoogleEvent[] = [];
      let page: string | undefined;
      do {
        const u = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`);
        u.search = new URLSearchParams({ timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString(), singleEvents: "true", showDeleted: "false", maxResults: "250", fields: `nextPageToken,items(${FIELDS})`, ...(page ? { pageToken: page } : {}) }).toString();
        const r = await json<{ nextPageToken?: string; items?: Raw[] }>(await fetch(u, auth(t)), "đọc sự kiện lịch");
        for (const e of r.items ?? []) {
          const ev = toEvent(e);
          if (ev) out.push(ev);
        }
        page = r.nextPageToken;
      } while (page);
      return out;
    },
    async getEvent(t, calendarId, eventId) {
      const res = await fetch(`${evUrl(calendarId, eventId)}?fields=${encodeURIComponent(FIELDS)}`, auth(t));
      if (res.status === 404 || res.status === 410) return null;
      const e = toEvent(await json<Raw>(res, "đọc sự kiện"));
      return e && e.status !== "cancelled" ? e : null;
    },
    async createEvent(t, calendarId, input) {
      const res = await fetch(`${evUrl(calendarId)}?sendUpdates=none&fields=id,etag,updated,visibility`, send(t, "POST", body(input)));
      if (res.status === 409 && input.id) throw new AppError("conflict", "Sự kiện này đã có trên Google.", { reason: "google_event_exists" });
      if (!res.ok) return await writeFail(res, "tạo sự kiện");
      return written((await res.json()) as Raw);
    },
    async patchEvent(t, calendarId, eventId, patch) {
      const res = await fetch(`${evUrl(calendarId, eventId)}?sendUpdates=none&fields=id,etag,updated,visibility`, send(t, "PATCH", body(patch)));
      if (res.status === 404 || res.status === 410) return null;
      if (!res.ok) return await writeFail(res, "sửa sự kiện");
      return written((await res.json()) as Raw);
    },
    async deleteEvent(t, calendarId, eventId) {
      const res = await fetch(`${evUrl(calendarId, eventId)}?sendUpdates=none`, send(t, "DELETE"));
      if (res.ok || res.status === 404 || res.status === 410) return;
      await writeFail(res, "xoá sự kiện");
    },
    async getEventDetail(t, calendarId, eventId) {
      const res = await fetch(`${evUrl(calendarId, eventId)}?fields=${encodeURIComponent(DETAIL_FIELDS)}`, auth(t));
      if (res.status === 404 || res.status === 410) return null;
      const e = toDetail(await json<RawFull>(res, "đọc sự kiện"));
      return e.status !== "cancelled" ? e : null;
    },
    async insertEvent(t, calendarId, input, sendUpdates) {
      const res = await fetch(`${evUrl(calendarId)}${wq(sendUpdates, input.meet)}`, send(t, "POST", writeBody(input)));
      if (!res.ok) return await writeFail(res, "tạo sự kiện");
      return toDetail((await res.json()) as RawFull);
    },
    async modifyEvent(t, calendarId, eventId, patch, sendUpdates) {
      const res = await fetch(`${evUrl(calendarId, eventId)}${wq(sendUpdates, patch.meet)}`, send(t, "PATCH", writeBody(patch)));
      if (res.status === 404 || res.status === 410) return null;
      if (!res.ok) return await writeFail(res, "sửa sự kiện");
      return toDetail((await res.json()) as RawFull);
    },
    async removeEvent(t, calendarId, eventId, sendUpdates) {
      const res = await fetch(`${evUrl(calendarId, eventId)}?sendUpdates=${sendUpdates}`, send(t, "DELETE"));
      if (res.ok || res.status === 404 || res.status === 410) return;
      await writeFail(res, "xoá sự kiện");
    },
    async respondEvent(t, calendarId, eventId, response, sendUpdates) {
      const cur = await fetch(`${evUrl(calendarId, eventId)}?fields=${encodeURIComponent("attendees,status")}`, auth(t));
      if (cur.status === 404 || cur.status === 410) return null;
      const e = await json<RawFull>(cur, "đọc lời mời");
      if (e.status === "cancelled" || !e.attendees?.some((a) => a.self)) return null;
      // Google replaces the whole list on a patch: send every guest back, only the caller's answer changes.
      const attendees = e.attendees.map((a) => (a.self ? { ...a, responseStatus: response } : a));
      const res = await fetch(`${evUrl(calendarId, eventId)}${wq(sendUpdates)}`, send(t, "PATCH", { attendees }));
      if (res.status === 404 || res.status === 410) return null;
      if (!res.ok) return await writeFail(res, "trả lời lời mời");
      return toDetail((await res.json()) as RawFull);
    },
    async listInstances(t, calendarId, masterId, before) {
      const out: SeriesInstance[] = [];
      let page: string | undefined;
      do {
        const u = new URL(`${evUrl(calendarId, masterId)}/instances`);
        u.search = new URLSearchParams({ showDeleted: "false", maxResults: "250", fields: "nextPageToken,items(id,status,start,originalStartTime)", ...(before ? { timeMax: before.toISOString() } : {}), ...(page ? { pageToken: page } : {}) }).toString();
        const r = await json<{ nextPageToken?: string; items?: RawFull[] }>(await fetch(u, auth(t)), "đọc các lần lặp");
        for (const e of r.items ?? []) if (e.status !== "cancelled") out.push({ id: e.id, start: whenOf(e.start), originalStart: whenOf(e.originalStartTime ?? e.start) });
        page = r.nextPageToken;
      } while (page);
      return out;
    },
    async searchDirectory(t, query, limit) {
      const u = new URL("https://people.googleapis.com/v1/people:searchDirectoryPeople");
      u.search = new URLSearchParams({ query, readMask: "names,emailAddresses,photos", pageSize: String(limit) }).toString() + "&sources=DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE";
      const res = await fetch(u, auth(t));
      if (res.status === 400 || res.status === 403 || res.status === 404) throw new AppError("conflict", "Google không cho tìm trong danh bạ công ty.", { reason: "google_directory_unavailable", status: res.status });
      type P = { names?: { displayName?: string }[]; emailAddresses?: { value?: string; metadata?: { primary?: boolean } }[]; photos?: { url?: string }[] };
      const r = await json<{ people?: P[] }>(res, "tìm trong danh bạ");
      const out: DirectoryPerson[] = [];
      for (const p of r.people ?? []) {
        const email = (p.emailAddresses?.find((e) => e.metadata?.primary) ?? p.emailAddresses?.[0])?.value;
        if (email) out.push({ email, name: p.names?.[0]?.displayName ?? null, photo: p.photos?.[0]?.url ?? null });
      }
      return out;
    },
    async listPeerEvents(t, calendarId, timeMin, timeMax) {
      const out: PeerEvent[] = [];
      let page: string | undefined;
      do {
        const u = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`);
        u.search = new URLSearchParams({ timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString(), singleEvents: "true", showDeleted: "false", maxResults: "250", fields: "nextPageToken,items(id,status,summary,start,end,transparency,visibility,attendees(self,responseStatus))", ...(page ? { pageToken: page } : {}) }).toString();
        const res = await fetch(u, auth(t));
        if (res.status === 403 || res.status === 404) return null;
        const r = await json<{ nextPageToken?: string; items?: Raw[] }>(res, "đọc lịch của người khác");
        for (const e of r.items ?? []) {
          const ev = toEvent(e);
          if (ev && ev.status !== "cancelled") out.push({ id: ev.id, status: ev.status, summary: ev.summary, start: ev.start, end: ev.end, allDay: ev.allDay, busy: ev.busy, visibility: ev.visibility ?? null, responseStatus: ev.selfResponse ?? null });
        }
        page = r.nextPageToken;
      } while (page);
      return out;
    },
    async freeBusy(t, emails, timeMin, timeMax) {
      const r = await json<{ calendars?: Record<string, { busy?: { start: string; end: string }[]; errors?: unknown[] }> }>(
        await fetch("https://www.googleapis.com/calendar/v3/freeBusy", send(t, "POST", { timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString(), items: emails.map((id) => ({ id })) })), "đọc giờ bận");
      return emails.map((email) => {
        const c = r.calendars?.[email];
        return { email, ok: !!c && !(c.errors && c.errors.length > 0), busy: c?.busy ?? [] };
      });
    },
    async sheetMeta(t, fileId) {
      const u = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(fileId)}`);
      u.search = new URLSearchParams({ fields: "spreadsheetId,properties.title,sheets.properties(sheetId,title,sheetType,gridProperties(rowCount,columnCount))" }).toString();
      const res = await fetch(u, auth(t));
      if (res.status === 403 || res.status === 404) return null;
      if (!res.ok) throw sheetFailure(res.status, await res.text().catch(() => ""), "đọc file Google Sheet", false);
      type R = { spreadsheetId: string; properties?: { title?: string }; sheets?: { properties?: { sheetId?: number; title?: string; sheetType?: string; gridProperties?: { rowCount?: number; columnCount?: number } } }[] };
      const r = (await res.json()) as R;
      const tabs = (r.sheets ?? []).map((s) => s.properties).filter((p): p is NonNullable<typeof p> => !!p && p.sheetId !== undefined && p.title !== undefined && (!p.sheetType || p.sheetType === "GRID"));
      return { id: r.spreadsheetId, name: r.properties?.title ?? "", tabs: tabs.map((p) => ({ sheetId: p.sheetId!, title: p.title!, rowCount: p.gridProperties?.rowCount ?? 0, columnCount: p.gridProperties?.columnCount ?? 0 })) };
    },
    async sheetRead(t, fileId, ranges) {
      const u = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(fileId)}/values:batchGet`);
      const q = new URLSearchParams({ valueRenderOption: "UNFORMATTED_VALUE", dateTimeRenderOption: "FORMATTED_STRING", majorDimension: "ROWS" });
      for (const r of ranges) q.append("ranges", r);
      u.search = q.toString();
      let res: Response;
      try {
        res = await fetch(u, auth(t));
      } catch {
        throw new AppError("internal_error", "Không nối được tới Google khi đọc Google Sheet.", { reason: "sheet_network" });
      }
      if (!res.ok) throw sheetFailure(res.status, await res.text().catch(() => ""), "đọc Google Sheet", false);
      const r = (await res.json()) as { valueRanges?: { values?: SheetCell[][] }[] };
      return ranges.map((_, i) => r.valueRanges?.[i]?.values ?? []);
    },
    async sheetAppend(t, fileId, range, rows) {
      const u = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(fileId)}/values/${encodeURIComponent(range)}:append`);
      u.search = new URLSearchParams({ valueInputOption: "USER_ENTERED", insertDataOption: "INSERT_ROWS" }).toString();
      let res: Response;
      try {
        res = await fetch(u, send(t, "POST", { majorDimension: "ROWS", values: rows }));
      } catch {
        throw new AppError("internal_error", "Mất kết nối khi thêm dòng, không rõ Google đã ghi chưa.", { reason: "sheet_write_unknown" });
      }
      if (!res.ok) throw sheetFailure(res.status, await res.text().catch(() => ""), "thêm dòng vào Google Sheet", true);
      const r = (await res.json()) as { updates?: { updatedRange?: string } };
      return { updatedRange: r.updates?.updatedRange ?? "" };
    },
    async sheetWrite(t, fileId, data) {
      let res: Response;
      try {
        res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(fileId)}/values:batchUpdate`, send(t, "POST", { valueInputOption: "USER_ENTERED", data: data.map((x) => ({ range: x.range, majorDimension: "ROWS", values: x.values })) }));
      } catch {
        throw new AppError("internal_error", "Mất kết nối khi sửa dòng, không rõ Google đã ghi chưa.", { reason: "sheet_write_unknown" });
      }
      if (!res.ok) throw sheetFailure(res.status, await res.text().catch(() => ""), "sửa dòng trong Google Sheet", true);
    },
    async driveFile(t, fileId) {
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=id,name,mimeType,iconLink`, auth(t));
      if (!res.ok) return null;
      return (await res.json()) as DriveMeta;
    },
  };
}
