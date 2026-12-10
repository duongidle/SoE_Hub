import { Check, CalendarClock, ListChecks, Lock, Repeat, Users } from "lucide-react";
import { Avatar } from "@/components/ui/person";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useTaskActions } from "./actions-context";
import { dragTasks } from "./drag-tasks";
import { dueText, estimateText, isOpenStatus, isOverdue, missingParts, PRIORITY_LABEL, STATUS_LABEL } from "./model";
import type { Task } from "./types";

const RING: Record<string, string> = { high: "border-bad", medium: "border-warn", low: "border-info" };

/** The round tick of a task: the ring takes the colour of the priority; done is filled. Hit area 44px on a phone. */
export function TickButton({ task, mine, onTick }: { task: Pick<Task, "status" | "priority" | "name" | "kind">; mine: boolean; onTick: () => void }) {
  const done = !isOpenStatus(task.status);
  const waiting = task.status === "review";
  const off = waiting || (!done && !mine);
  const label = done ? `Mở lại: ${task.name}` : task.kind === "meeting" ? `Đã họp: ${task.name}` : `Xong: ${task.name}`;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={label}
      title={waiting ? "Đang chờ duyệt" : !done && !mine ? "Chỉ người nhận đánh dấu xong" : undefined}
      disabled={off}
      onClick={(e) => { e.stopPropagation(); onTick(); }}
      className="grid size-11 shrink-0 place-items-center rounded-full disabled:cursor-not-allowed sm:size-8"
    >
      <span className={cn("grid size-[18px] place-items-center rounded-full border-2 text-white transition-colors", done ? "border-ok bg-ok" : (task.priority && RING[task.priority]) || "border-faint", waiting && "border-warn", off && !done && "opacity-60", !off && !done && "hover:bg-primary-soft")}>
        {done && <Check size={12} strokeWidth={3} aria-hidden />}
      </span>
    </button>
  );
}

/** Small pieces of text under the name of a task row. */
export function DueChip({ task, today }: { task: Pick<Task, "due_date" | "due_at" | "status">; today: string }) {
  if (!task.due_date) return null;
  const late = isOpenStatus(task.status) && isOverdue(task);
  return <span className={cn("inline-flex items-center gap-1 whitespace-nowrap text-xs tabular-nums", late ? "font-medium text-bad" : "text-muted-foreground")}><CalendarClock size={12} aria-hidden />{dueText(task.due_date, task.due_at, today)}</span>;
}

export interface RowProps {
  task: Task;
  today: string;
  me: string;
  listName?: string;
  /** Show who receives the task (screens of what I gave, or of my team). */
  showAssignee?: boolean;
  /** The Inbox: say what is still missing. */
  missing?: boolean;
  onOpen: (id: string) => void;
  onTick: (t: Task) => void;
  trailing?: React.ReactNode;
  /** Drag handle shown before the tick (the views that sort rows by dragging). */
  grip?: React.ReactNode;
  /** The box of the row, for a view that moves it (sortable list). */
  box?: { ref?: (el: HTMLElement | null) => void; style?: React.CSSProperties; className?: string };
}

/** One task in a list: tick, name, then the chips that matter (list, sub-tasks, priority, deadline, receiver). */
export function TaskRow({ task, today, me, listName, showAssignee, missing, onOpen, onTick, trailing, grip, box }: RowProps) {
  const open = isOpenStatus(task.status);
  const act = useTaskActions();
  const picked = !!act?.selected.has(task.id);
  const lost = missing ? missingParts(task) : [];
  return (
    <li ref={box?.ref} style={box?.style} data-testid="task-row" data-task-id={task.id} className={cn("group flex items-center gap-1 border-b border-border-soft bg-card last:border-b-0 hover:bg-primary-soft/40", picked && "bg-primary-soft", box?.className)} {...act?.menuProps(task)}>
      {grip}
      {act && (act.on || act.selected.size > 0) && <input type="checkbox" checked={picked} onChange={() => act.toggle(task.id)} aria-label={`Chọn việc ${task.name}`} data-testid="row-select" className="ml-1 size-5 shrink-0 accent-[var(--primary)] sm:size-4" />}
      <TickButton task={task} mine={task.assignee_id === me} onTick={() => onTick(task)} />
      <button type="button" draggable={!!act && open} onDragStart={(e) => dragTasks(e, act && act.selected.has(task.id) ? [...act.selected] : [task.id])} onClick={(e) => { if (!act?.click(task, e)) onOpen(task.id); }} className="flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-0.5 py-1.5 pr-2 text-left sm:min-h-10" aria-label={`Mở việc ${task.name}`}>
        <span className={cn("min-w-0 text-sm [overflow-wrap:anywhere]", !open && "text-muted-foreground line-through")}>
          {task.is_private && <Lock size={12} className="mr-1 inline text-faint" aria-label="Việc riêng tư" />}
          {task.name}
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <DueChip task={task} today={today} />
          {task.kind === "meeting" && <Badge tone="info">Họp</Badge>}
          {task.status === "review" && <Badge tone="warn">Chờ duyệt</Badge>}
          {task.status === "doing" && <Badge tone="info">Đang làm</Badge>}
          {!open && task.status !== "done" && <Badge>{STATUS_LABEL[task.status]}</Badge>}
          {task.priority && <span className="text-xs text-muted-foreground">{PRIORITY_LABEL[task.priority]}</span>}
          {task.estimate_min ? <span className="text-xs tabular-nums text-muted-foreground">{estimateText(task.estimate_min)}</span> : null}
          {!!task.child_total && <span className="inline-flex items-center gap-1 text-xs tabular-nums text-muted-foreground"><ListChecks size={12} aria-hidden />{task.child_done ?? 0}/{task.child_total}</span>}
          {task.recurrence_id && <Repeat size={12} className="text-muted-foreground" aria-label="Việc lặp" />}
          {listName && <span className="max-w-[12rem] truncate text-xs text-muted-foreground">{listName}</span>}
          {lost.length > 0 && <span className="text-xs text-warn">Thiếu {lost.join(", ")}</span>}
        </span>
      </button>
      {showAssignee && task.assignee_name && (
        <span className="hidden shrink-0 items-center gap-1.5 pr-2 text-xs text-muted-foreground sm:flex" title={task.assignee_name}>
          <Avatar name={task.assignee_name} /><span className="max-w-[8rem] truncate">{task.assignee_name}</span>
        </span>
      )}
      {showAssignee && !task.assignee_name && <Users size={14} className="mr-2 hidden text-faint sm:block" aria-label="Chưa có người nhận" />}
      {trailing}
    </li>
  );
}
