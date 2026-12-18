import { useState } from "react";
import { useDraggable } from "@dnd-kit/core";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Task } from "../workhub/types";
import { vnToday } from "../workhub/model";
import { DueChip } from "../workhub/task-row";

const DOT: Record<string, string> = { high: "bg-bad-dot", medium: "bg-warn-dot", low: "bg-info-dot" };
const KEY = "soe.calendar.fold.tray";

function TrayRow({ task, onOpen }: { task: Task; onOpen: (id: string) => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `tray|${task.id}`, data: { task, tray: true } });
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} role="button" tabIndex={0} aria-label={`Mở việc ${task.name}`} data-testid="cal-tray-task" data-task-id={task.id} title={task.name}
      onClick={() => onOpen(task.id)} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) onOpen(task.id); }}
      className={cn("flex min-h-8 shrink-0 cursor-grab touch-manipulation items-center gap-2 rounded-md px-1 text-sm hover:bg-border/60 active:cursor-grabbing", isDragging && "opacity-30")}>
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DOT[task.priority ?? ""] ?? "bg-muted-foreground")} />
      <span className="min-w-0 flex-1 truncate">{task.name}</span>
      <DueChip task={task} today={vnToday()} className="shrink-0" />
    </div>
  );
}

/**
 * My open tasks (todo, doing) with no Lịch làm, deadline or not (late first, then the nearest deadline, then none), pinned at the bottom of the left column in a frame of its own: drag one into a time slot (Lịch làm) or a day of the month: it only sets Lịch làm, never the deadline.
 * The whole header row folds it; the list shows at most 4 rows (then scrolls inside the frame). Not shown when there is none.
 */
export function TaskTray({ tasks, onOpen }: { tasks: Task[]; onOpen: (id: string) => void }) {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(KEY) !== "1"; } catch { return true; } });
  if (tasks.length === 0) return null;
  const flip = () => { setOpen(!open); try { localStorage.setItem(KEY, open ? "1" : "0"); } catch { /* private mode: it just does not remember */ } };
  return (
    <section aria-label="Việc chưa xếp lịch" data-testid="cal-tray" className="flex min-h-0 shrink flex-col rounded-lg border border-border bg-muted/40 p-2">
      <button type="button" onClick={flip} aria-expanded={open} aria-label={`${open ? "Thu gọn" : "Mở"} Việc chưa xếp lịch`} data-testid="group-fold" className="flex min-h-7 w-full shrink-0 items-center justify-between rounded-md px-1 text-left">
        <h3 className="text-[13px] font-semibold">Việc chưa xếp lịch<span className="ml-1.5 font-normal tabular-nums text-muted-foreground" data-testid="group-count">{tasks.length}</span></h3>
        {open ? <ChevronUp size={16} aria-hidden className="text-muted-foreground" /> : <ChevronDown size={16} aria-hidden className="text-muted-foreground" />}
      </button>
      {open && (
        <div className="scroll-room mt-1 flex min-h-16 max-h-32 flex-col overflow-y-auto pr-1 [scrollbar-width:thin]" data-testid="cal-tray-list">
          {tasks.map((t) => <TrayRow key={t.id} task={t} onOpen={onOpen} />)}
        </div>
      )}
    </section>
  );
}
