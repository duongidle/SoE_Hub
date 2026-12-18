import { Check, ListChecks, Lock, Repeat, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useOpenTaskId, useTaskActions } from "./actions-context";
import { dragTasks } from "./drag-tasks";
import { dueText, estimateText, isOpenStatus, isOverdue, missingParts, PRIORITY_LABEL, STATUS_LABEL } from "./model";
import { PersonDot } from "./person-dot";
import type { Task } from "./types";

const RING: Record<string, string> = { high: "border-bad-dot bg-bad-dot/[.08]", medium: "border-warn-dot bg-warn-dot/[.08]", low: "border-info-dot bg-info-dot/[.08]" };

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
      className="grid size-11 shrink-0 place-items-center rounded-full disabled:cursor-not-allowed sm:size-7"
    >
      <span className={cn("grid size-4 place-items-center rounded-full border-[1.8px] text-white transition-colors", done ? "border-ok-dot bg-ok-dot" : (task.priority && RING[task.priority]) || "border-faint", waiting && "border-warn-dot", off && !done && "opacity-60", !off && !done && "hover:bg-primary-soft")}>
        {done && <Check size={10} strokeWidth={4} aria-hidden />}
      </span>
    </button>
  );
}

/** The deadline as plain text: red when it is late (a card of the board adds `icon`). */
export function DueChip({ task, today, className }: { task: Pick<Task, "due_date" | "due_at" | "status">; today: string; className?: string }) {
  if (!task.due_date) return null;
  const open = isOpenStatus(task.status);
  const late = open && isOverdue(task);
  return <span className={cn("inline-flex items-center gap-1 whitespace-nowrap text-xs tabular-nums", late ? "font-medium text-bad" : open && task.due_date === today ? "text-primary" : "text-muted-foreground", className)}>{dueText(task.due_date, task.due_at, today)}</span>;
}

/** The small pill after the name of a row (flags: Họp, Đang làm, Chờ duyệt). */
const PILL = "border-transparent px-[7px] py-px text-[11px]";

export interface RowProps {
  task: Task;
  today: string;
  me: string;
  /** The list (or deal) the task sits in. */
  listName?: string;
  /** Show who receives the task even when it is me (screens of what I gave, or of my team). */
  showAssignee?: boolean;
  /** The Inbox: the row ends with cells that say what is still missing; `trailing` carries them. */
  missing?: boolean;
  onOpen: (id: string) => void;
  onTick: (t: Task) => void;
  trailing?: React.ReactNode;
  /** Drag handle shown before the tick (the views that sort rows by dragging). */
  grip?: React.ReactNode;
  /** The box of the row, for a view that moves it (sortable list). */
  box?: { ref?: (el: HTMLElement | null) => void; style?: React.CSSProperties; className?: string };
}

/** One task, one line of 40px: tick (ring = priority), name, flags, where it sits, deadline, receiver (Module 12 V1-B). */
export function TaskRow({ task, today, me, listName, showAssignee, missing, onOpen, onTick, trailing, grip, box }: RowProps) {
  const open = isOpenStatus(task.status);
  const act = useTaskActions();
  const current = useOpenTaskId() === task.id;
  const picked = !!act?.selected.has(task.id);
  const who = task.assignee_name ?? null;
  const focus = task.focus_minutes ? estimateText(task.focus_minutes) : "";
  const est = task.estimate_min ? estimateText(task.estimate_min) : "";
  return (
    <li ref={box?.ref} style={box?.style} data-testid="task-row" data-task-id={task.id} aria-current={current ? "true" : undefined} className={cn("group flex items-center gap-1 rounded-lg bg-card pl-1 pr-2 hover:bg-workspace", missing && "rounded-none border-b border-border-soft", current && "bg-primary-soft hover:bg-primary-soft", picked && "bg-primary-soft", box?.className)} {...act?.menuProps(task)}>
      {grip}
      {act && (act.on || act.selected.size > 0) && <input type="checkbox" checked={picked} onChange={() => act.toggle(task.id)} aria-label={`Chọn việc ${task.name}`} data-testid="row-select" className="ml-1 size-5 shrink-0 accent-[var(--primary)] sm:size-4" />}
      <TickButton task={task} mine={task.assignee_id === me} onTick={() => onTick(task)} />
      <button type="button" draggable={!!act && open} onDragStart={(e) => dragTasks(e, act && act.selected.has(task.id) ? [...act.selected] : [task.id])} onClick={(e) => { if (!act?.click(task, e)) onOpen(task.id); }} className="flex min-h-14 min-w-0 flex-1 items-center gap-2.5 text-left text-[15px] sm:h-10 sm:min-h-10 sm:text-[13px]" aria-label={`Mở việc ${task.name}`}>
        <span className="flex min-w-0 flex-col">
          <span className={cn("min-w-0 truncate", !open && "text-muted-foreground line-through")}>
            {task.is_private && <Lock size={12} className="mr-1 inline text-faint" aria-label="Việc riêng tư" />}
            {task.name}
          </span>
          {/* On a phone the line under the name carries what the desktop puts on the right: the deadline and the list, or what the Inbox still lacks. */}
          {missing ? (
            <span className="truncate text-xs text-warn sm:hidden" data-testid="row-missing">Thiếu {missingParts(task).join(", ")}</span>
          ) : (task.due_date || listName) ? (
            <span className="flex min-w-0 items-center gap-1 truncate text-xs text-muted-foreground sm:hidden">
              <DueChip task={task} today={today} />{task.due_date && listName && <span aria-hidden>·</span>}{listName && <span className="truncate">{listName}</span>}
            </span>
          ) : null}
        </span>
        {task.kind === "meeting" && <Badge tone="ai" className={PILL}>Họp</Badge>}
        {task.status === "review" && <Badge tone="warn" className={PILL}>Chờ duyệt</Badge>}
        {task.status === "doing" && <Badge tone="info" className={cn(PILL, "max-sm:hidden")}>Đang làm</Badge>}
        {!open && task.status !== "done" && <Badge className={PILL}>{STATUS_LABEL[task.status]}</Badge>}
        {!!task.child_total && <span className="inline-flex shrink-0 items-center gap-1 text-xs tabular-nums text-muted-foreground"><ListChecks size={12} aria-hidden />{task.child_done ?? 0}/{task.child_total}</span>}
        {task.recurrence_id && <Repeat size={12} className="shrink-0 text-muted-foreground" aria-label="Việc lặp" />}
        <span className="flex-1" />
        {!missing && (focus || est) ? <span className="hidden shrink-0 text-xs tabular-nums text-muted-foreground sm:inline" title={focus ? "Giờ Focus của bạn / giờ dự kiến" : "Giờ dự kiến"} data-testid={focus ? "row-focus" : undefined}>{focus ? (est ? `${focus}/${est}` : focus) : est}</span> : null}
        {!missing && task.priority && <span className="sr-only">Ưu tiên {PRIORITY_LABEL[task.priority]}</span>}
        {!missing && listName && <span className="hidden max-w-[9rem] shrink-0 truncate text-xs text-muted-foreground sm:inline">{listName}</span>}
        {!missing && <span className="hidden min-w-[70px] justify-end sm:inline-flex"><DueChip task={task} today={today} /></span>}
        {!missing && who && <span className="max-sm:hidden"><PersonDot name={who} /></span>}
        {!missing && showAssignee && !task.assignee_name && <Users size={14} className="shrink-0 text-faint" aria-label="Chưa có người nhận" />}
      </button>
      {trailing}
    </li>
  );
}
