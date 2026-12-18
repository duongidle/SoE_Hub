import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { notify } from "@/components/ui/toast";
import { ApiError, api, qs } from "@/lib/api";
import { useGoogle } from "@/lib/google";
import { errorMessage } from "@/components/ui/form";
import type { EventDetail } from "./event-model";

/** The calls of the Lịch menu (design module10 8.3). Google holds the data; the server answers from its cache and syncs behind. */

export interface CalendarInfo { id: string; summary: string; primary: boolean; color: string | null; selected: boolean; /** I own it; false = subscribed to (shown in "Lịch khác", read live). */ owned: boolean }
export interface CalItem { id: string | null; calendar_id: string; event_id: string; title: string; start: string; end: string; all_day: boolean; busy: boolean; source: "cache" | "google";
  /** My answer to the invitation, when the server sends it (Google events I was invited to). */ response_status?: "needsAction" | "declined" | "tentative" | "accepted" | null;
  /** The colour picked for this event in Google (colorId "1".."11"); null/absent = the colour of its calendar. */ color_id?: string | null }
export interface CalendarList {
  linked: boolean; state: "ok" | "revoked" | "needs_reconsent" | null; calendars: CalendarInfo[]; calendars_loaded: boolean;
  items: CalItem[]; last_sync_at: string | null; last_error: string | null; syncing: boolean;
}
export interface Person { email: string; name: string | null; photo: string | null; source: "google" | "soe" }

export const CAL = "calendar" as const;
/** How often a visible Lịch screen asks the server for news (10U-D). */
export const CALENDAR_POLL_MS = 30_000;

/** Events and calendars between two days (YYYY-MM-DD, both included). Reloads by itself while the server is still reading from Google. */
export const useCalendarList = (from: string, to: string, enabled = true) => useQuery({
  queryKey: [CAL, "events", from, to], enabled, staleTime: 20_000,
  // Opening the screen asks at once; while it stays open and the tab is visible it asks every 30 seconds (the server reads Google only when its last read is older than 25 seconds); coming back to the tab asks at once. A hidden tab stops (the default of the query client).
  refetchOnMount: "always", refetchOnWindowFocus: "always",
  refetchInterval: (q) => (q.state.data?.syncing ? 3000 : CALENDAR_POLL_MS),
  queryFn: () => api<CalendarList>("GET", `/calendar/events${qs({ from, to })}`),
});

export const fetchEvent = (calendarId: string, eventId: string) => api<EventDetail>("GET", `/calendar/events/${encodeURIComponent(eventId)}${qs({ calendar_id: calendarId })}`);

export const useCalendarEvent = (calendarId: string | null, eventId: string | null) => useQuery({
  queryKey: [CAL, "event", calendarId, eventId], enabled: !!calendarId && !!eventId, staleTime: 10_000, retry: false,
  queryFn: () => api<EventDetail>("GET", `/calendar/events/${encodeURIComponent(eventId!)}${qs({ calendar_id: calendarId! })}`),
});

/** Suggestions while typing a name or an email (the Google directory; the SoE accounts when the directory is off). */
export function usePeopleSearch(text: string) {
  const [q, setQ] = useState("");
  useEffect(() => { const id = setTimeout(() => setQ(text.trim()), 220); return () => clearTimeout(id); }, [text]);
  return useQuery({ queryKey: [CAL, "people", q], enabled: q.length >= 2, staleTime: 60_000, retry: false, queryFn: () => api<{ source: "google" | "soe"; items: Person[] }>("GET", `/calendar/people${qs({ q, limit: 8 })}`) });
}

export type Scope = "this" | "following" | "all";
export type SendUpdates = "all" | "externalOnly" | "none";

/** Every write of the menu. All of them reload the lists (the server also signals the other open screens). */
export function useEventWrites() {
  const qc = useQueryClient();
  const done = () => { void qc.invalidateQueries({ queryKey: [CAL] }); void qc.invalidateQueries({ queryKey: ["ws"] }); };
  const create = useMutation({ mutationFn: (b: Record<string, unknown>) => api<EventDetail>("POST", "/calendar/events", b), onSuccess: done });
  const update = useMutation({
    mutationFn: (a: { calendarId: string; eventId: string; scope: Scope; sendUpdates?: SendUpdates; body: Record<string, unknown> }) =>
      api<EventDetail>("PATCH", `/calendar/events/${encodeURIComponent(a.eventId)}`, { calendar_id: a.calendarId, scope: a.scope, send_updates: a.sendUpdates ?? "none", ...a.body }),
    onSuccess: done, onError: done,
  });
  const remove = useMutation({
    mutationFn: (a: { calendarId: string; eventId: string; scope: Scope; sendUpdates?: SendUpdates }) =>
      api<{ deleted: true }>("DELETE", `/calendar/events/${encodeURIComponent(a.eventId)}${qs({ calendar_id: a.calendarId, scope: a.scope, send_updates: a.sendUpdates ?? "none" })}`),
    onSuccess: done,
  });
  return { create, update, remove };
}

/** Answer an invitation: Có (accepted), Không (declined), Có thể (tentative). A series asks "this" or "all". */
export function useRespond() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { calendarId: string; eventId: string; response: "accepted" | "declined" | "tentative"; scope: "this" | "all" }) =>
      api<EventDetail>("POST", `/calendar/events/${encodeURIComponent(a.eventId)}/respond`, { calendar_id: a.calendarId, response: a.response, scope: a.scope, send_updates: "all" }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: [CAL] }); },
  });
}

/** Asks the server to read my Google calendar in the background when the last read is old (the Workload does this once when it opens). */
export const useRequestCalendarSync = () => useMutation({ mutationFn: () => api<{ requested: boolean }>("POST", "/calendar/sync/request", {}) });

export const useCalendarSync = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => api<{ events: number; calendars: number }>("POST", "/calendar/sync", {}), onSuccess: () => { void qc.invalidateQueries({ queryKey: [CAL] }); void qc.invalidateQueries({ queryKey: ["google"] }); } });
};

/** Which calendars are shown (the same choice as in Workhub: the server keeps one list per person). */
export function useCalendarSelection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => api("PATCH", "/workspace/google", { calendar_ids: ids }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: [CAL] }); void qc.invalidateQueries({ queryKey: ["google"] }); },
  });
}

/** Sends the person to Google to give the permissions of the Lịch (again). */
export function useConnectGoogle() {
  const g = useGoogle();
  return useMutation({
    mutationFn: () => api<{ url: string }>("POST", "/workspace/google/connect", { calendar: true, drive: g.data?.drive_on ?? false }),
    onSuccess: (r) => { window.location.assign(r.url); },
  });
}

export interface QuickPref { tab: "event" | "task"; gcal: boolean }
const QUICK_KEY = [CAL, "quick"] as const;
/** What the quick box remembers per person: the tab used last (Sự kiện or Việc) and whether a task is written to Google Calendar (pref `calendar.quick`). */
export function useQuickPref() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: QUICK_KEY, staleTime: 5 * 60_000, queryFn: async () => (await api<{ value: QuickPref }>("GET", "/me/prefs/calendar.quick")).value });
  const save = useMutation({ mutationFn: (v: QuickPref) => api("PUT", "/me/prefs/calendar.quick", { value: v }), onMutate: (v) => { qc.setQueryData(QUICK_KEY, v); }, onError: () => { void qc.invalidateQueries({ queryKey: QUICK_KEY }); } });
  return { pref: q.data, save: save.mutate };
}

export const reasonOf = (e: unknown): string | undefined => (e instanceof ApiError ? (e.details?.reason as string | undefined) : undefined);
/** An error of a write shown as a toast; "needs_reconsent" and "revoked" say what to do. */
export const failed = (e: unknown): void => { notify.error(errorMessage(e)); };
