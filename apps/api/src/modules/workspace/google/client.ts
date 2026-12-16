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
  driveFile: "https://www.googleapis.com/auth/drive.file",
  driveMeta: "https://www.googleapis.com/auth/drive.metadata.readonly",
} as const;

export interface GoogleCalendar { id: string; summary: string; primary: boolean }
export interface GoogleEvent {
  id: string; status: string; summary: string | null; start: string; end: string; allDay: boolean; busy: boolean;
  etag?: string | null;
  /** The `updated` time of the event in Google (ISO). */
  updated?: string | null;
  /** `default` | `public` | `private` | `confidential`. */
  visibility?: string | null;
  /** The id of the Workhub task when this event was made by SoE Hub (private extended property `soe_task`). */
  soeTaskId?: string | null;
}
/** What Workhub writes into an event: name, hours, the link back, the display choice, and the mark (`soeTaskId`). No guests, no emails. */
export interface EventInput { summary: string; start: Date; end: Date; description: string; visibility: "private" | "default"; soeTaskId: string; soeUserId: string }
export interface EventPatch { summary?: string; start?: Date; end?: Date; visibility?: "private" | "default" }
export interface WrittenEvent { id: string; etag: string | null; updated: string | null; visibility: string | null }
export interface DriveMeta { id: string; name: string; mimeType: string; iconLink: string | null }
export interface TokenSet { accessToken: string; refreshToken: string | null; scope: string; email: string | null; expiresIn: number }

/** Google refused the refresh token (revoked, expired): the person has to connect again. */
export class GoogleRevokedError extends Error {}

export interface GoogleApi {
  authUrl(o: { state: string; scopes: string[]; redirectUri: string }): string;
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
  const FIELDS = "id,status,summary,start,end,transparency,etag,updated,visibility,extendedProperties/private";
  type Raw = { id: string; status?: string; summary?: string; transparency?: string; etag?: string; updated?: string; visibility?: string; start?: { date?: string; dateTime?: string }; end?: { date?: string; dateTime?: string }; extendedProperties?: { private?: Record<string, string> } };
  const toEvent = (e: Raw): GoogleEvent | null => {
    const s = e.start?.dateTime ?? e.start?.date;
    const en = e.end?.dateTime ?? e.end?.date;
    if (!s || !en) return null;
    return { id: e.id, status: e.status ?? "confirmed", summary: e.summary ?? null, start: s, end: en, allDay: !e.start?.dateTime, busy: e.transparency !== "transparent", etag: e.etag ?? null, updated: e.updated ?? null, visibility: e.visibility ?? null, soeTaskId: e.extendedProperties?.private?.soe_task ?? null };
  };
  const written = (e: Raw): WrittenEvent => ({ id: e.id, etag: e.etag ?? null, updated: e.updated ?? null, visibility: e.visibility ?? null });
  /** A write Google refuses (no write access to this calendar, calendar not found) is the person's to fix; the rest is an error of Google. */
  const writeFail = (res: Response, what: string): never => {
    if (res.status === 403 || res.status === 404) throw new AppError("conflict", "Không ghi được vào lịch Google này (không có quyền ghi hoặc lịch không còn).", { reason: "google_calendar_not_writable", status: res.status });
    throw new AppError("internal_error", `Google trả lỗi ${res.status} khi ${what}.`, { reason: "google_error", status: res.status });
  };
  const body = (o: EventPatch & { description?: string; soeTaskId?: string; soeUserId?: string }) => ({
    ...(o.summary !== undefined ? { summary: o.summary } : {}),
    ...(o.start ? { start: { dateTime: o.start.toISOString() } } : {}),
    ...(o.end ? { end: { dateTime: o.end.toISOString() } } : {}),
    ...(o.visibility ? { visibility: o.visibility } : {}),
    ...(o.description !== undefined ? { description: o.description } : {}),
    ...(o.soeTaskId ? { extendedProperties: { private: { soe_task: o.soeTaskId, soe_user: o.soeUserId ?? "" } } } : {}),
  });
  return {
    authUrl({ state, scopes, redirectUri }) {
      const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      u.search = new URLSearchParams({ client_id: cfg.GOOGLE_CLIENT_ID!, redirect_uri: redirectUri, response_type: "code", scope: scopes.join(" "), state, access_type: "offline", prompt: "consent", include_granted_scopes: "true" }).toString();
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
      const r = await json<{ items?: { id: string; summary?: string; summaryOverride?: string; primary?: boolean }[] }>(await fetch("https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader&fields=items(id,summary,summaryOverride,primary)", auth(t)), "đọc danh sách lịch");
      return (r.items ?? []).map((c) => ({ id: c.id, summary: c.summaryOverride ?? c.summary ?? c.id, primary: !!c.primary }));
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
      if (!res.ok) return writeFail(res, "tạo sự kiện");
      return written((await res.json()) as Raw);
    },
    async patchEvent(t, calendarId, eventId, patch) {
      const res = await fetch(`${evUrl(calendarId, eventId)}?sendUpdates=none&fields=id,etag,updated,visibility`, send(t, "PATCH", body(patch)));
      if (res.status === 404 || res.status === 410) return null;
      if (!res.ok) return writeFail(res, "sửa sự kiện");
      return written((await res.json()) as Raw);
    },
    async deleteEvent(t, calendarId, eventId) {
      const res = await fetch(`${evUrl(calendarId, eventId)}?sendUpdates=none`, send(t, "DELETE"));
      if (res.ok || res.status === 404 || res.status === 410) return;
      writeFail(res, "xoá sự kiện");
    },
    async driveFile(t, fileId) {
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=id,name,mimeType,iconLink`, auth(t));
      if (!res.ok) return null;
      return (await res.json()) as DriveMeta;
    },
  };
}
