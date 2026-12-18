import { useDraggable } from "@dnd-kit/core";
import { cn } from "@/lib/utils";
import { Group } from "./side";
import type { Task } from "../workhub/types";

const DOT: Record<string, string> = { high: "bg-bad-dot", medium: "bg-warn-dot", low: "bg-info-dot" };

function TrayRow({ task, onOpen }: { task: Task; onOpen: (id: string) => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, data: { task } });
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} role="button" tabIndex={0} aria-label={`Mở việc ${task.name}`} data-testid="cal-tray-task" data-task-id={task.id} title={task.name}
      onClick={() => onOpen(task.id)} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) onOpen(task.id); }}
      className={cn("flex min-h-8 cursor-grab touch-manipulation items-center gap-2 rounded-md px-1 text-sm hover:bg-border/60 active:cursor-grabbing", isDragging && "opacity-30")}>
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DOT[task.priority ?? ""] ?? "bg-muted-foreground")} />
      <span className="min-w-0 truncate">{task.name}</span>
    </div>
  );
}

/** My open tasks with neither a Lịch làm nor a deadline: drag one into a time slot (Lịch làm) or a day of the month. Not shown when there is none. */
export function TaskTray({ tasks, onOpen }: { tasks: Task[]; onOpen: (id: string) => void }) {
  if (tasks.length === 0) return null;
  return (
    <Group id="tray" title="Chưa có ngày" count={tasks.length} testid="cal-tray">
      <div className="scroll-room flex max-h-[200px] flex-col overflow-y-auto" data-testid="cal-tray-list">
        {tasks.map((t) => <TrayRow key={t.id} task={t} onOpen={onOpen} />)}
      </div>
    </Group>
  );
}
