import { useEffect, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { NodeType } from "@soe/shared";
import { cn } from "@/lib/utils";
import { NodeIcon, toneOf } from "./meta";
import type { SlotState } from "./model";

/**
 * Moving a step by hand (module13 13J): one small store shared by the card, the tray and the canvas, so nothing here needs a drag library.
 * The pointer carries a ghost of the step; every slot of the flow is a drop zone drawn on its edge (`data-slot-id`); the nearest zone lights up.
 * "pick" is the same without the pointer: the menu "Chuyển tới…" lights the zones and a click on one drops the step there.
 */
export type DragItem =
  | { kind: "move"; id: string; title: string; type: NodeType; group: string; /** Steps that move with it (a condition or a loop takes its branches). */ dim: Set<string> }
  | { kind: "new"; type: NodeType; title: string; group: string };
export interface DragState {
  item: DragItem;
  mode: "drag" | "pick";
  x: number;
  y: number;
  /** The slot nearest to the pointer (within REACH), lit up. */
  over: string | null;
  slots: Map<string, SlotState>;
  onDrop: (slot: SlotState) => void;
}

/** A zone nearer than this (px, to the middle of the zone) can take the drop. */
const REACH = 110;
/** The pointer must travel this far before a press becomes a drag (so a click still selects the step). */
const THRESHOLD = 6;

let state: DragState | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const set = (s: DragState | null) => { state = s; emit(); };
export const getDrag = (): DragState | null => state;
/** True while this step is being carried (a condition or a loop carries its branches too): the card fades. */
export const useCarried = (id: string): boolean => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => !!state && state.mode === "drag" && state.item.kind === "move" && state.item.dim.has(id), () => false);
export const useDrag = (): DragState | null => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state, () => null);

/** The zone nearest to a point of the screen. */
function nearest(x: number, y: number, slots: Map<string, SlotState>): string | null {
  let best: string | null = null;
  let bestD = REACH;
  for (const el of document.querySelectorAll<HTMLElement>("[data-slot-id]")) {
    const id = el.dataset.slotId!;
    if (!slots.has(id)) continue;
    const r = el.getBoundingClientRect();
    const d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
    if (d < bestD) { bestD = d; best = id; }
  }
  return best;
}
/** Where the pointer is now; called again while the canvas scrolls under it. */
export function refreshOver(): void {
  if (state && state.mode === "drag") set({ ...state, over: nearest(state.x, state.y, state.slots) });
}
export const cancelDrag = (): void => { if (state) set(null); document.body.style.cursor = ""; document.body.style.userSelect = ""; };

const slotMap = (slots: SlotState[]) => new Map(slots.map((s) => [s.id, s]));

/** A press on a card or a tray item: after THRESHOLD px it becomes a drag; released on a lit zone it drops, anywhere else it is cancelled. */
export function beginPointerDrag(e: ReactPointerEvent, item: DragItem, getSlots: () => SlotState[], onDrop: (slot: SlotState) => void): void {
  if (e.button !== 0) return;
  const sx = e.clientX;
  const sy = e.clientY;
  let started = false;
  const end = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", abort);
    window.removeEventListener("keydown", key);
  };
  const move = (ev: PointerEvent) => {
    if (!started) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < THRESHOLD) return;
      started = true;
      document.body.style.cursor = "grabbing";
      document.body.style.userSelect = "none";
      const slots = slotMap(getSlots());
      set({ item, mode: "drag", x: ev.clientX, y: ev.clientY, over: nearest(ev.clientX, ev.clientY, slots), slots, onDrop });
      return;
    }
    if (state) set({ ...state, x: ev.clientX, y: ev.clientY, over: nearest(ev.clientX, ev.clientY, state.slots) });
  };
  const up = () => {
    end();
    if (!started) return;
    const s = state;
    cancelDrag();
    // The click that follows a drag must not select the step under the pointer.
    const stop = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
    window.addEventListener("click", stop, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", stop, true), 0);
    const slot = s?.over ? s.slots.get(s.over) : undefined;
    if (slot?.ok) s!.onDrop(slot);
  };
  const abort = () => { end(); cancelDrag(); };
  const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") abort(); };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", abort);
  window.addEventListener("keydown", key);
}

/** The menu "Chuyển tới…": the zones light up and a click on one drops the step (Esc or the banner's button cancels). */
export function beginPick(item: DragItem, slots: SlotState[], onDrop: (slot: SlotState) => void): void {
  set({ item, mode: "pick", x: 0, y: 0, over: null, slots: slotMap(slots), onDrop });
}
export function chooseSlot(id: string): void {
  const s = state;
  const slot = s?.slots.get(id);
  if (!s || !slot?.ok) return;
  cancelDrag();
  s.onDrop(slot);
}

/** The ghost under the pointer, the reason a lit zone refuses, and the banner of "pick" mode. Mounted once, by the canvas. */
export function DragLayer(): ReactNode {
  const d = useDrag();
  useEffect(() => {
    if (!d || d.mode !== "pick") return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") cancelDrag(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [d?.mode]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return null;
  const tone = toneOf(d.item.group);
  const over = d.over ? d.slots.get(d.over) : undefined;
  const more = d.item.kind === "move" ? d.item.dim.size - 1 : 0;
  return createPortal(
    d.mode === "drag" ? (
      <>
        <div data-testid="drag-ghost" className="pointer-events-none fixed left-0 top-0 z-[300] flex w-[240px] items-center gap-2.5 rounded-[14px] border border-primary bg-card px-3 py-2.5 opacity-90 shadow-surface-hover" style={{ transform: `translate(${d.x + 14}px, ${d.y + 14}px) rotate(-1.5deg)` }}>
          <span aria-hidden className={cn("inline-flex size-8 shrink-0 items-center justify-center rounded-[9px]", tone.tile)}><NodeIcon type={d.item.type} group={d.item.group} size={16} /></span>
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{d.item.title}</span>
          {more > 0 && <span className="shrink-0 rounded-full bg-muted px-1.5 text-xs text-muted-foreground">+{more}</span>}
        </div>
        {over && !over.ok && over.reason && (
          <div role="status" data-testid="drag-reason" className="pointer-events-none fixed left-0 top-0 z-[300] max-w-[280px] rounded-md bg-foreground px-2.5 py-1.5 text-xs text-background shadow-surface-hover" style={{ transform: `translate(${d.x + 14}px, ${d.y + 62}px)` }}>{over.reason}</div>
        )}
      </>
    ) : (
      <div role="status" data-testid="pick-banner" className="fixed left-1/2 top-16 z-[300] flex -translate-x-1/2 items-center gap-3 rounded-full border border-primary-border bg-card px-4 py-2 text-sm shadow-surface-hover">
        <span>Bấm vào chỗ muốn đặt "{d.item.title}"</span>
        <button type="button" onClick={cancelDrag} className="rounded-md px-1.5 text-primary hover:bg-primary-soft" data-testid="pick-cancel">Huỷ (Esc)</button>
      </div>
    ),
    document.body,
  );
}
