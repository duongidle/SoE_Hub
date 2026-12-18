import { useDraggable } from "@dnd-kit/core";
import { useRef } from "react";
import { cn } from "@/lib/utils";
import { isOpenStatus } from "../workhub/model";
import type { Task } from "../workhub/types";
import { resizedEnd } from "../workhub/list-views/calendar-model";
import { SEPARATOR_SHADOW, solid } from "./color-model";
import { HOUR_PX } from "./grid";
import { useMineColor } from "./mine-color";

/** A task of Workhub on the grid of the Lịch menu: a round tick like Workhub, a lighter frame than an event; a click opens the task, a drag changes its Lịch làm (the rules of the Workhub calendar). */
export function TaskChip({ task, onOpen, className, style, children }: { task: Task; onOpen: (id: string) => void; className?: string; style?: React.CSSProperties; children?: React.ReactNode }) {
  const open = isOpenStatus(task.status);
  const mine = useMineColor();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, data: { task }, disabled: !open });
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} style={{ ...solid(mine), boxShadow: SEPARATOR_SHADOW, ...style }} role="button" tabIndex={0} aria-label={`Mở việc ${task.name}`} data-testid="cal-task" data-task-id={task.id}
      onClick={() => onOpen(task.id)} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) onOpen(task.id); }}
      className={cn("group touch-manipulation overflow-hidden rounded-md text-left text-[11px] leading-[15px] hover:z-[4] focus-visible:z-[4]", !open && "line-through", isDragging && "opacity-30", className)}>
      <span className="flex min-w-0 items-start gap-1"><span aria-hidden className="mt-[2px] size-2.5 shrink-0 rounded-full border-[1.5px] border-current" /><span className="min-w-0 flex-1">{children ?? <span className="block truncate font-medium">{task.name}</span>}</span></span>
    </div>
  );
}

/** The bottom edge of a task block: drag it to change the length of Lịch làm. It does not start the drag of the block itself. */
export function TaskResizeEdge({ task, start, end, onDrag, onDone }: { task: Task; start: number; end: number; onDrag: (end: number | null) => void; onDone: (end: number) => void }) {
  const from = useRef<number | null>(null);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const endAt = (e: React.PointerEvent) => resizedEnd(start, end, e.clientY - from.current!, HOUR_PX);
  return (
    <div role="separator" aria-orientation="horizontal" aria-label={`Đổi độ dài của ${task.name}`} data-testid="cal-resize" data-task-id={task.id}
      onPointerDown={(e) => { e.stopPropagation(); from.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); }}
      onMouseDown={stop} onTouchStart={stop} onClick={stop} onKeyDown={stop}
      onPointerMove={(e) => { if (from.current !== null) onDrag(endAt(e)); }}
      onPointerUp={(e) => { if (from.current === null) return; const v = endAt(e); from.current = null; onDrag(null); onDone(v); }}
      onPointerCancel={() => { from.current = null; onDrag(null); }}
      className="absolute inset-x-0 bottom-0 z-10 h-2.5 cursor-ns-resize touch-none after:absolute after:inset-x-1/3 after:bottom-0.5 after:h-0.5 after:rounded-full after:bg-current after:opacity-0 group-hover:after:opacity-50" />
  );
}
