import { useDraggable } from "@dnd-kit/core";
import { useRef } from "react";
import { cn } from "@/lib/utils";
import type { CalItem } from "./api";
import { resizedEnd } from "../workhub/list-views/calendar-model";
import { blockStyle, eventColor, modernColor, type Answer } from "./color-model";
import { HOUR_PX } from "./grid";

/** The block of an event (design module10 8.3, 10U-F, 10U-H): accepted, or no guests: a solid colour of Google, white text (dark on Banana). Not answered, maybe or declined (mine or the one of the calendar's owner): an outline block, the card behind and the frame and text in the colour. A thin ring of the card colour keeps stacked blocks apart. Never pale, white or grey; an event that is over is not dimmed. */
export const chipStyle = (color: string | null | undefined, _busy: boolean, response?: Answer): React.CSSProperties => blockStyle(modernColor(color), response);

/** An event of Google on the grid: a click opens its card; with `dragId` it can be dragged to another hour or day. */
export function EventChip({ item, day, color, dragId, onOpen, className, style, children }: { item: CalItem; day: string; color?: string | null; dragId?: string; onOpen: (i: CalItem, el: HTMLElement) => void; className?: string; style?: React.CSSProperties; children?: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: dragId ?? `ev|${item.calendar_id}|${item.event_id}|${day}`, data: { item, day }, disabled: !dragId });
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} role="button" tabIndex={0} aria-label={`Mở sự kiện ${item.title}`} data-testid="cal-event" data-event-id={item.event_id}
      onClick={(e) => onOpen(item, e.currentTarget)} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) onOpen(item, e.currentTarget); }}
      style={{ ...blockStyle(eventColor(item.color_id, color), item.response_status), ...style }}
      className={cn("group touch-manipulation overflow-hidden rounded-md text-left text-[11px] leading-[15px] hover:z-[4] focus-visible:z-[4]", isDragging && "opacity-30", item.response_status === "declined" && "line-through", className)}>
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
      className="absolute inset-x-0 bottom-0 z-10 h-2.5 cursor-ns-resize touch-none after:absolute after:inset-x-1/3 after:bottom-0.5 after:h-0.5 after:rounded-full after:bg-current after:opacity-0 group-hover:after:opacity-50" />
  );
}

/** Height of one line of text in a block (px): every block uses the same line height, so the number of lines that fit is a whole number. */
export const LINE_PX = 15;
/** How many whole lines fit in a block of this height (its padding is 2px at the top and the bottom). */
export const linesFit = (heightPx: number): number => Math.max(1, Math.floor((heightPx - 4) / LINE_PX));

/**
 * The text of a block, always from the top (10U-H): the title on as many lines as the height allows, then the time. A block with room for one line only (30 minutes or less) puts
 * "title, time" on one line. The title is cut with an ellipsis on a whole line, never through the body of a line. `mark` is "? " before the title of a maybe.
 */
export function BlockText({ title, time, height, mark }: { title: string; time: string; height: number; mark?: string }) {
  const n = linesFit(height);
  if (n <= 1) return <span className="block truncate"><span className="font-semibold">{mark}{title}</span>, {time}</span>;
  return (
    <>
      <span className="block overflow-hidden break-normal font-semibold" style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: n - 1 }}>{mark}{title}</span>
      <span className="block truncate">{time}</span>
    </>
  );
}
