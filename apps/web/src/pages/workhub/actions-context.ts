import { createContext, useContext, useEffect } from "react";
import type { Task } from "./types";

export type Dialog = { kind: "list" | "section" | "assignee" | "tag" | "cancel" | "due" | "dep" | "gcal"; ids: string[] };

/** What a view needs to take part in selecting and in the menu of a task (design 9.4): the selection, the right-click menu and the order the rows are shown in. */
export interface TaskActionsApi {
  /** "Chọn" mode: a click on a row selects it instead of opening it (the way to select on a phone). */
  on: boolean;
  setOn: (b: boolean) => void;
  selected: ReadonlySet<string>;
  /** Selects or unselects one task; `range`: everything between the last one picked and this one. */
  toggle: (id: string, range?: boolean) => void;
  replace: (ids: string[]) => void;
  clear: () => void;
  /** The ids in the order the screen shows them, so a range can be taken. */
  setOrder: (ids: string[]) => void;
  openMenu: (task: Task, at: { x: number; y: number }) => void;
  /** Props to spread on the box of a task: right click, the menu key and a long press on a phone. */
  menuProps: (task: Task) => { onContextMenu: (e: React.MouseEvent) => void; onTouchStart: (e: React.TouchEvent) => void; onTouchMove: () => void; onTouchEnd: () => void };
  /** `menuProps` of a task known only by its id (a bar of the Gantt, a card of the matrix, a block of the calendar): right click and long press; undefined when the task is not among the ones this screen loaded. */
  menuPropsOf: (id: string) => ReturnType<TaskActionsApi["menuProps"]> | undefined;
  /** A click on a row: true when it was used to select (Shift, Ctrl, Cmd or "Chọn" mode), false when the row should open. */
  click: (task: Task, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => boolean;
}
export const Ctx = createContext<TaskActionsApi | null>(null);
/** The actions of the screen around this row, or null where nothing is selectable (a dialog, a card of another module). */
export const useTaskActions = (): TaskActionsApi | null => useContext(Ctx);


/**
 * The props of a draggable box that also has the task menu: right click and long press. dnd-kit's `listeners` already hold an `onTouchStart` (its touch drag), so the two are
 * called one after the other; spreading the menu props over the listeners would drop the drag.
 */
export function withMenu(listeners: Record<string, unknown> | undefined, menu: ReturnType<TaskActionsApi["menuProps"]> | undefined): Record<string, unknown> {
  if (!menu) return { ...listeners };
  const drag = listeners?.onTouchStart as ((e: React.TouchEvent) => void) | undefined;
  return { ...listeners, ...menu, onTouchStart: (e: React.TouchEvent) => { drag?.(e); menu.onTouchStart(e); } };
}

/** The task open in the detail column: its row is drawn as the current one. */
export const OpenTaskCtx = createContext<string | null>(null);
export const useOpenTaskId = (): string | null => useContext(OpenTaskCtx);

let shownOrder: string[] = [];
/** The ids the screen shows now, top to bottom (the arrows of the detail column step through them). */
export const shownTaskOrder = (): readonly string[] => shownOrder;

/** Tells the selection the ids in the order a view shows them (a Shift-click takes everything between). */
export function useRegisterOrder(ids: readonly string[]): void {
  const a = useTaskActions();
  const key = ids.join(",");
  useEffect(() => {
    const list = key ? key.split(",") : [];
    a?.setOrder(list);
    shownOrder = list;
    return () => { if (shownOrder === list) shownOrder = []; };
  }, [a, key]);
}
