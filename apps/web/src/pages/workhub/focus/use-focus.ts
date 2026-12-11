import { useQuery } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { api, apiList, qs } from "@/lib/api";
import { post, useAct, WS } from "../api";
import type { Task } from "../types";
import { BREAK_KEY, breakLeft, DEFAULT_POMODORO, liveSec, parseBreak, type Break, type FocusKind, type FocusSession, type Pomodoro } from "./focus-model";

/** One clock for the whole page: a tick each second while somebody shows time. A hidden tab slows its timers, so a floating window can add its own beat. */
let nowMs = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
const tickers = new Set<() => void>();
const bump = () => { nowMs = Date.now(); tickers.forEach((f) => f()); };
function subscribeNow(cb: () => void) {
  tickers.add(cb);
  if (!timer) { nowMs = Date.now(); timer = setInterval(bump, 1000); }
  return () => { tickers.delete(cb); if (tickers.size === 0 && timer) { clearInterval(timer); timer = undefined; } };
}
const idle = () => () => undefined;
/** The time now in ms, moving each second while `active`. */
export const useNow = (active: boolean): number => useSyncExternalStore(active ? subscribeNow : idle, () => nowMs, () => nowMs);
/** A window other than the main one beats too (its timers are not slowed while it is seen). Returns the stop function. */
export const beatFrom = (win: Window): (() => void) => { const id = win.setInterval(bump, 1000); return () => win.clearInterval(id); };

export const FOCUS_QK = [WS, "focus", "current"] as const;

/** The running or paused session of mine (null when none), with the moment it was read. */
export function useFocusCurrent(enabled = true) {
  const q = useQuery({ queryKey: FOCUS_QK, enabled, staleTime: 30_000, refetchOnWindowFocus: true, queryFn: async () => (await api<{ session: FocusSession | null }>("GET", "/workspace/focus/current")).session });
  return { session: q.data ?? null, fetchedAt: q.dataUpdatedAt, loaded: q.isSuccess, isError: q.isError };
}

/** The session and the break as they are drawn right now (one place that decides the numbers shown by the page, the dock and the floating window). */
export function useFocusView() {
  const { session, fetchedAt } = useFocusCurrent();
  const brk = useBreak();
  const now = useNow(!!session || !!brk);
  const live = session ? liveSec(session, now, fetchedAt) : 0;
  return { session, live, brk, brkLeft: brk ? breakLeft(brk, now) : null, now };
}

// The break after a work phase: kept in the browser (the server counts work, not rest).
const breakSubs = new Set<() => void>();
let breakRaw: string | null = typeof localStorage === "undefined" ? null : localStorage.getItem(BREAK_KEY);
const setBreakRaw = (raw: string | null) => {
  breakRaw = raw;
  try { if (raw) localStorage.setItem(BREAK_KEY, raw); else localStorage.removeItem(BREAK_KEY); } catch { /* storage full or blocked: the break still counts in this page */ }
  breakSubs.forEach((f) => f());
};
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === BREAK_KEY) { breakRaw = e.newValue; breakSubs.forEach((f) => f()); } });
export const saveBreak = (b: Break | null) => setBreakRaw(b ? JSON.stringify(b) : null);
export function useBreak(): Break | null {
  const raw = useSyncExternalStore((cb) => { breakSubs.add(cb); return () => { breakSubs.delete(cb); }; }, () => breakRaw, () => null);
  return parseBreak(raw);
}

/** The Pomodoro of the person (minutes of work and of rest), from the settings kept on the server. */
export function usePomodoro() {
  const act = useAct();
  const q = useQuery({ queryKey: ["prefs", "workhub.pomodoro"], staleTime: Infinity, queryFn: async () => (await api<{ value: Pomodoro }>("GET", "/me/prefs/workhub.pomodoro")).value });
  const save = useCallback((p: Pomodoro) => act(async () => { await api("PUT", "/me/prefs/workhub.pomodoro", { value: p }); await q.refetch(); return p; }), [act, q]);
  return { pomodoro: q.data ?? DEFAULT_POMODORO, save };
}

/** What the person chose last time, so a button on a task starts the same kind. */
const KIND_KEY = "ws.focus.kind";
export const lastKind = (): FocusKind => { try { return localStorage.getItem(KIND_KEY) === "stopwatch" ? "stopwatch" : "pomodoro"; } catch { return "pomodoro"; } };
export const rememberKind = (k: FocusKind) => { try { localStorage.setItem(KIND_KEY, k); } catch { /* not kept */ } };

/** Start, pause, resume, end or cancel. Every one refreshes the screens; a refusal (a session is already running...) is shown by `useAct`. */
export function useFocusActions() {
  const act = useAct();
  const { pomodoro } = usePomodoro();
  return {
    start: (b: { kind: FocusKind; task_id?: string | null }) => {
      rememberKind(b.kind);
      saveBreak(null);
      return act(() => post<FocusSession>("/workspace/focus/start", { kind: b.kind, task_id: b.task_id ?? undefined, ...(b.kind === "pomodoro" ? { work_min: pomodoro.work_min, break_min: pomodoro.break_min } : {}) }));
    },
    pause: () => act(() => post<FocusSession>("/workspace/focus/pause")),
    resume: () => act(() => post<FocusSession>("/workspace/focus/resume")),
    end: (note?: string) => act(() => post<FocusSession>("/workspace/focus/end", note ? { note } : {})),
    cancel: (id: string) => act(() => api("DELETE", `/workspace/focus/${id}`)),
    addManual: (b: { task_id?: string | null; started_at: string; ended_at: string; note?: string }) => act(() => post("/workspace/focus/manual", { ...b, task_id: b.task_id ?? undefined })),
  };
}

/** My sessions of the last days (newest first). */
export function useFocusList(from: string, to: string) {
  return useQuery({ queryKey: [WS, "focus", "list", from, to], queryFn: async () => (await api<{ items: FocusSession[] }>("GET", `/workspace/focus${qs({ from, to, limit: 200 })}`)).items });
}

/** The open tasks I receive, to pick the one a session is for. */
export function useMyOpenTasks(userId: string, enabled = true) {
  return useQuery({ queryKey: [WS, "focus", "my-tasks", userId], enabled: enabled && !!userId, staleTime: 30_000, queryFn: async () => (await apiList<Task>(`/workspace/tasks${qs({ assignee_id: userId, limit: 100 })}`)).data });
}
