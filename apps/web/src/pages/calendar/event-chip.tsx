import { useDraggable } from "@dnd-kit/core";
import { useRef } from "react";
import { cn } from "@/lib/utils";
import type { CalItem } from "./api";
import { resizedEnd } from "../workhub/list-views/calendar-model";
import { HOUR_PX } from "./grid";

/** The colour of a calendar as the chip paints it: a soft fill and a solid left edge. */
export const chipStyle = (color: string | null | undefined, busy: boolean, response?: CalItem["response_status"]): React.CSSProperties => {
  const c = color || "var(--primary)";
  // Not answered yet: an outline on the card colour, like Google.
  if (response === "needsAction") return { backgroundColor: "var(--card)", border: `1px solid ${c}`, borderLeft: `3px solid ${c}` };
  return { backgroundColor: `color-mix(in srgb, ${c} ${busy ? 22 : 8}%, var(--card))`, borderLeft: `3px solid ${c}`, ...(busy ? {} : { borderStyle: "dashed", borderLeftStyle: "solid" }) };
};

/** An event of Google on the grid: a click opens its card; with `dragId` it can be dragged to another hour or day. */
export function EventChip({ item, day, color, dragId, onOpen, className, style, children }: { item: CalItem; day: string; color?: string | null; dragId?: string; onOpen: (i: CalItem) => void; className?: string; style?: React.CSSProperties; children?: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: dragId ?? `ev|${item.calendar_id}|${item.event_id}|${day}`, data: { item, day }, disabled: !dragId });
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} role="button" tabIndex={0} aria-label={`Mở sự kiện ${item.title}`} data-testid="cal-event" data-event-id={item.event_id}
      onClick={() => onOpen(item)} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) onOpen(item); }}
      style={{ ...chipStyle(color, item.busy, item.response_status), ...style }}
      className={cn("touch-manipulation overflow-hidden rounded-md text-left text-[11px] leading-[1.35] text-foreground", isDragging && "opacity-30", item.response_status === "declined" && "line-through opacity-60", className)}>
      {children ?? <span className="block truncate">{item.title}</span>}
    </div>
  );
}

/** The bottom edge of a timed event: drag it to change the length (it does not start the drag of the event itself). */
export function EventResizeEdge({ item, start, end, onDrag, onDone }: { item: CalItem; start: number; end: number; onDrag: (end: number | null) => void; onDone: (end: number) => void }) {
  const from = useRef<number | null>(null);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const endAt = (e: React.PointerEvent) => resizedEnd(start, end, e.clientY - from.current!, HOUR_PX);
  return (
    <div role="separator" aria-orientation="horizontal" aria-label={`Đổi độ dài của ${item.title}`} data-testid="cal-event-resize"
      onPointerDown={(e) => { e.stopPropagation(); from.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); }}
      onMouseDown={stop} onTouchStart={stop} onClick={stop} onKeyDown={stop}
      onPointerMove={(e) => { if (from.current !== null) onDrag(endAt(e)); }}
      onPointerUp={(e) => { if (from.current === null) return; const v = endAt(e); from.current = null; onDrag(null); onDone(v); }}
      onPointerCancel={() => { from.current = null; onDrag(null); }}
      className="absolute inset-x-0 bottom-0 z-10 h-2.5 cursor-ns-resize touch-none after:absolute after:inset-x-1/3 after:bottom-0.5 after:h-0.5 after:rounded-full after:bg-foreground/30 hover:after:bg-foreground/60" />
  );
}
