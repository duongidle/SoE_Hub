import { createContext, useContext, useEffect } from "react";
import type { Task } from "./types";

export type Dialog = { kind: "list" | "section" | "assignee" | "tag" | "cancel" | "due" | "dep"; ids: string[] };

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
  /** The right-click handler of a task known only by its id (a bar of the Gantt, a card of the matrix, a block of the calendar); undefined when the task is not among the ones this screen loaded. */
  contextOf: (id: string) => ((e: React.MouseEvent) => void) | undefined;
  /** A click on a row: true when it was used to select (Shift, Ctrl, Cmd or "Chọn" mode), false when the row should open. */
  click: (task: Task, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => boolean;
}
export const Ctx = createContext<TaskActionsApi | null>(null);
/** The actions of the screen around this row, or null where nothing is selectable (a dialog, a card of another module). */
export const useTaskActions = (): TaskActionsApi | null => useContext(Ctx);


/** Tells the selection the ids in the order a view shows them (a Shift-click takes everything between). */
export function useRegisterOrder(ids: readonly string[]): void {
  const a = useTaskActions();
  const key = ids.join(",");
  useEffect(() => { a?.setOrder(key ? key.split(",") : []); }, [a, key]);
}
