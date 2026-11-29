import { useEffect, useSyncExternalStore } from "react";

/**
 * The one "saving" state of the page, shown as a chip in the top bar (module 12, 12H-39). Pages that save by themselves report their state
 * with `useReportSave`; several reporters (cell writes and view autosave of one table) are merged into one chip.
 * "saving" is held for at least 400 ms so the eye can see it, then the chip turns to "saved at hh:mm". The chip stays once it appeared.
 */
export type SaveState = "idle" | "saving" | "saved" | "error";
export interface SaveSnapshot {
  kind: "idle" | "saving" | "saved" | "error";
  /** hh:mm of the last save. */
  at: string;
  /** Text before the time ("Đã lưu lúc" by default, "Đã lưu nháp lúc" for a draft). */
  prefix: string;
  /** Extra sentence for the tooltip. */
  note: string;
}

const MIN_SAVING_MS = 400;
const IDLE: SaveSnapshot = { kind: "idle", at: "", prefix: "Đã lưu lúc", note: "" };
interface Src { state: SaveState; prefix?: string; note?: string }

let snap: SaveSnapshot = IDLE;
let savedAt = "";
let savingSince = 0;
let hold: ReturnType<typeof setTimeout> | null = null;
const sources = new Map<string, Src>();
const listeners = new Set<() => void>();
const nowText = () => new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });

function set(next: SaveSnapshot): void {
  if (next.kind === snap.kind && next.at === snap.at && next.prefix === snap.prefix && next.note === snap.note) return;
  snap = next;
  listeners.forEach((f) => f());
}

function recompute(): void {
  const all = [...sources.values()];
  const prefix = all.find((s) => s.prefix)?.prefix ?? "Đã lưu lúc";
  const note = all.find((s) => s.note)?.note ?? "";
  if (all.some((s) => s.state === "saving")) {
    if (hold) { clearTimeout(hold); hold = null; }
    if (snap.kind !== "saving") savingSince = Date.now();
    set({ kind: "saving", at: savedAt, prefix, note });
    return;
  }
  if (snap.kind === "saving") {
    const left = MIN_SAVING_MS - (Date.now() - savingSince);
    if (left > 0) {
      if (!hold) hold = setTimeout(() => { hold = null; recompute(); }, left);
      return;
    }
    savedAt = nowText();
  }
  if (all.some((s) => s.state === "error")) return set({ kind: "error", at: savedAt, prefix, note });
  if (all.some((s) => s.state === "saved") && snap.kind !== "saved") savedAt = nowText();
  set(savedAt ? { kind: "saved", at: savedAt, prefix, note } : IDLE);
}

function report(key: string, src: Src | null): void {
  const old = sources.get(key);
  if (src) sources.set(key, src);
  else sources.delete(key);
  // A reporter that appears already "saved" (the form editor after a reload) counts as a save now.
  if (src?.state === "saved" && old?.state !== "saved") savedAt = nowText();
  if (sources.size === 0) {
    if (hold) { clearTimeout(hold); hold = null; }
    savedAt = "";
    snap = IDLE;
    listeners.forEach((f) => f());
    return;
  }
  recompute();
}

/** Reports the saving state of a page part under `key` (unique per reporter); it is removed when the part unmounts. */
export function useReportSave(key: string, state: SaveState, opts: { prefix?: string; note?: string } = {}): void {
  const { prefix, note } = opts;
  useEffect(() => {
    report(key, { state, prefix, note });
  }, [key, state, prefix, note]);
  useEffect(() => () => report(key, null), [key]);
}

export const useSaveSnapshot = (): SaveSnapshot => useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => snap);
