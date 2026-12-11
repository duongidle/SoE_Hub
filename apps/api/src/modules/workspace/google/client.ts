import { AppError } from "@soe/shared";
import type { Config } from "../../../config";

/**
 * A thin client over the Google REST APIs (design module10 8.2, 3.10). Everything that talks to Google goes through `GoogleApi`, so a test swaps it with
 * `setGoogleApi` and never touches the network. Only the fields Workhub keeps are asked for (no description, no attendees).
 */
export const SCOPES = {
  identity: ["openid", "email"],
  calendar: "https://www.googleapis.com/auth/calendar.readonly",
  driveFile: "https://www.googleapis.com/auth/drive.file",
  driveMeta: "https://www.googleapis.com/auth/drive.metadata.readonly",
} as const;

export interface GoogleCalendar { id: string; summary: string; primary: boolean }
export interface GoogleEvent { id: string; status: string; summary: string | null; start: string; end: string; allDay: boolean; busy: boolean }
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
export function googleApi(cfg: Config): GoogleApi {
  return override ?? realApi(cfg);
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
        u.search = new URLSearchParams({ timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString(), singleEvents: "true", showDeleted: "false", maxResults: "250", fields: "nextPageToken,items(id,status,summary,start,end,transparency)", ...(page ? { pageToken: page } : {}) }).toString();
        const r = await json<{ nextPageToken?: string; items?: { id: string; status?: string; summary?: string; transparency?: string; start?: { date?: string; dateTime?: string }; end?: { date?: string; dateTime?: string } }[] }>(await fetch(u, auth(t)), "đọc sự kiện lịch");
        for (const e of r.items ?? []) {
          const s = e.start?.dateTime ?? e.start?.date;
          const en = e.end?.dateTime ?? e.end?.date;
          if (!s || !en) continue;
          out.push({ id: e.id, status: e.status ?? "confirmed", summary: e.summary ?? null, start: s, end: en, allDay: !e.start?.dateTime, busy: e.transparency !== "transparent" });
        }
        page = r.nextPageToken;
      } while (page);
      return out;
    },
    async driveFile(t, fileId) {
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=id,name,mimeType,iconLink`, auth(t));
      if (!res.ok) return null;
      return (await res.json()) as DriveMeta;
    },
  };
}
