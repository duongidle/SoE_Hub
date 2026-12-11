// Google (design module10 3.10, 8.2): the person's own link to Google Calendar and Drive. The server holds the tokens; the web only reads the state and asks it to act.
import { useQuery } from "@tanstack/react-query";
import { api, qs } from "@/lib/api";

export interface GoogleStatus {
  configured: boolean;
  picker_configured: boolean;
  linked: boolean;
  email: string | null;
  calendar_on: boolean;
  drive_on: boolean;
  calendar_ids: string[];
  status: "ok" | "revoked" | "needs_reconsent" | null;
  calendar_write?: boolean;
  last_error: string | null;
  last_sync_at: string | null;
}
export interface GoogleCalendar { id: string; summary: string; primary: boolean }
export interface GoogleEvent { id: string; calendar_id: string; title: string; start: string; end: string; all_day: boolean; busy: boolean }
export interface DriveResolved { url: string; resolved: boolean; name: string | null; drive_file_id: string | null; mime: string | null; icon: string | null }

export const GOOGLE_KEY = ["google", "status"] as const;
/** The state of my Google link; `configured: false` means the server has no Google at all (the card and the buttons stay hidden). */
export const useGoogle = (enabled = true) => useQuery({ queryKey: GOOGLE_KEY, enabled, staleTime: 30_000, queryFn: () => api<GoogleStatus>("GET", "/workspace/google") });
export const useGoogleCalendars = (enabled: boolean) => useQuery({ queryKey: ["google", "calendars"], enabled, staleTime: 60_000, retry: false, queryFn: async () => (await api<{ items: GoogleCalendar[] }>("GET", "/workspace/google/calendars")).items });
/** My Google meetings between two dates (YYYY-MM-DD, both included): read only, kept by the server. */
export const useGoogleEvents = (from: string, to: string, enabled = true) => useQuery({ queryKey: ["google", "events", from, to], enabled, staleTime: 30_000, queryFn: () => api<{ linked: boolean; items: GoogleEvent[] }>("GET", `/workspace/google/events${qs({ from, to })}`) });
export const resolveDriveLink = (url: string) => api<DriveResolved>("GET", `/workspace/google/drive/resolve${qs({ url })}`);

export { googleReturn, isDriveLink } from "./google-model";
