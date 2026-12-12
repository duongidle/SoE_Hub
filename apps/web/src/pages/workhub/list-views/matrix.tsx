import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { X } from "lucide-react";
import { useMemo, useState } from "react";
import { Avatar } from "@/components/ui/person";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { cn } from "@/lib/utils";
import { useMatrix } from "../api";
import { useTaskActions, withMenu } from "../actions-context";
import { dueText, isOpenStatus, PRIORITY_LABEL } from "../model";
import type { MatrixTask, Task } from "../types";
import { axesOf, MATRIX_CELLS, MATRIX_LABEL, type MatrixCellId } from "./drag-rules";
import { matrixCells } from "./matrix-model";
import type { TaskMoves } from "./moves";

function Card({ task, today, move, onOpen, onClear }: { task: MatrixTask; today: string; move: boolean; onOpen: (id: string) => void; onClear: (t: MatrixTask) => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, data: { task }, disabled: !move });
  const open = isOpenStatus(task.status);
  const act = useTaskActions();
  return (
    <div ref={setNodeRef} {...attributes} {...withMenu(listeners, act?.menuPropsOf(task.id))} data-testid="matrix-card" data-task-id={task.id} className={cn("flex touch-manipulation items-start gap-1 rounded-[9px] border border-transparent bg-card p-0.5 shadow-sm", isDragging && "opacity-40")}>
      <button type="button" onClick={() => onOpen(task.id)} aria-label={`Mở việc ${task.name}`} className="flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center gap-1 px-2 py-1 text-left sm:min-h-9">
        <span className={cn("text-sm [overflow-wrap:anywhere]", !open && "text-muted-foreground line-through")}>{task.name}</span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          {task.due_date && <span className={cn("tabular-nums", open && task.due_date < today && "font-medium text-bad")}>{dueText(task.due_date, null, today)}</span>}
          {task.priority && <span>{PRIORITY_LABEL[task.priority]}</span>}
          {task.assignee_name && <span className="inline-flex items-center gap-1"><Avatar name={task.assignee_name} /><span className="max-w-[7rem] truncate">{task.assignee_name}</span></span>}
          {task.overridden && <span className="rounded bg-muted px-1.5 text-faint" title="Bạn xếp ô này, thời hạn thật không đổi">Ô xếp riêng</span>}
        </span>
      </button>
      {task.overridden && (
        <button type="button" onClick={() => onClear(task)} aria-label={`Bỏ ô xếp riêng của ${task.name}`} title="Bỏ ô xếp riêng: về ô theo thời hạn thật" data-testid="matrix-clear" className="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted sm:size-8">
          <X size={14} aria-hidden />
        </button>
      )}
    </div>
  );
}

/** Tint, number and the line of advice of each cell (the colour follows the meaning: red now, amber plan, blue quick, grey later). */
const CELL_LOOK: Record<MatrixCellId, { no: string; hint: string; box: string; tag: string }> = {
  q1: { no: "I", hint: "Làm ngay", box: "bg-bad-bg/60", tag: "text-bad" },
  q2: { no: "II", hint: "Xếp lịch để làm", box: "bg-warn-bg/70", tag: "text-warn" },
  q3: { no: "III", hint: "Làm nhanh hoặc nhờ người khác", box: "bg-info-bg/70", tag: "text-info" },
  q4: { no: "IV", hint: "Để sau", box: "bg-muted", tag: "text-gray" },
};

/** What a drop here would change, in words (the axes follow `decideMatrixDrop`: Important = priority, Urgent = deadline or the person's own cell). */
function dropHint(from: MatrixCellId, to: MatrixCellId): string {
  const a = axesOf(from);
  const b = axesOf(to);
  const parts: string[] = [];
  if (a.important !== b.important) parts.push(b.important ? "đổi ưu tiên thành Cao" : "hạ ưu tiên xuống Trung bình");
  if (a.urgent !== b.urgent) parts.push(b.urgent ? "thành gấp (đổi hạn hoặc xếp riêng)" : "bỏ gấp (đổi hạn hoặc xếp riêng)");
  return `Thả vào đây: ${parts.join(", ")}`;
}

function Cell({ id, count, from, children }: { id: MatrixCellId; count: number; /** The cell of the card being dragged, when one is. */ from: MatrixCellId | null; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  const look = CELL_LOOK[id];
  const target = from !== null && from !== id;
  return (
    <section ref={setNodeRef} aria-label={MATRIX_LABEL[id]} data-testid={`matrix-${id}`} className={cn("flex min-h-40 flex-col rounded-2xl p-3.5", look.box, target && "outline-dashed outline-[1.5px] -outline-offset-1 outline-primary-border", isOver && target && "bg-primary-soft")}>
      <h3 className="flex items-center gap-2 pb-2.5">
        <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-[7px] bg-card text-[11px] font-semibold", look.tag)}>{look.no}</span>
        <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold text-foreground">{MATRIX_LABEL[id]}</span><span className="block truncate text-xs font-normal text-muted-foreground">{look.hint}</span></span>
        <span className="text-xs tabular-nums text-faint">{count}</span>
      </h3>
      <div className="flex min-h-16 flex-1 flex-col gap-1.5">{children}{target && <p className="grid h-9 place-items-center rounded-[9px] border-[1.5px] border-dashed border-primary bg-primary-soft px-2 text-center text-xs text-primary" data-testid="matrix-drop-hint">{dropHint(from, id)}</p>}</div>
    </section>
  );
}

/**
 * Ma trận Eisenhower (design 9.2). The server says which cell each task is in; a drop writes through the same rules as every other drag
 * (`decideMatrixDrop`): the Important axis is the priority, the Urgent axis is the deadline for the giver and a cell of the viewer's own for anyone else.
 */
export function Matrix({ listId, status, rows, visible, moves, onOpen, canMove }: { listId: string; status: string; rows: Task[]; visible: ReadonlySet<string> | null; moves: TaskMoves; onOpen: (id: string) => void; canMove: boolean }) {
  const q = useMatrix(listId, status);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r] as const)), [rows]);
  const cells = useMemo(() => matrixCells(q.data?.tasks ?? [], visible), [q.data, visible]);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }), useSensor(KeyboardSensor));
  const [active, setActive] = useState<MatrixTask | null>(null);
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <div className="grid gap-3 sm:grid-cols-2" data-testid="matrix"><Skeleton className="h-40" /><Skeleton className="h-40" /><Skeleton className="h-40" /><Skeleton className="h-40" /></div>;
  const data = q.data;
  const total = MATRIX_CELLS.reduce((n, c) => n + cells[c].length, 0);
  if (total === 0) return <EmptyState title="Không có việc nào để xếp vào ma trận" />;
  const end = (e: DragEndEvent) => {
    setActive(null);
    const mt = data.tasks.find((x) => x.id === e.active.id);
    const task = byId.get(String(e.active.id));
    const target = e.over ? (String(e.over.id) as MatrixCellId) : null;
    if (!mt || !task || !target || !MATRIX_CELLS.includes(target)) return;
    void moves.dropMatrix(task, { cell: mt.cell, overridden: mt.overridden }, target, data.today, data.urgent_days);
  };
  return (
    <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto" data-testid="matrix">
      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(e) => setActive(data.tasks.find((x) => x.id === e.active.id) ?? null)} onDragEnd={end} onDragCancel={() => setActive(null)}>
        <div className="grid gap-3 sm:grid-cols-2">
          {MATRIX_CELLS.map((c) => (
            <Cell key={c} id={c} count={cells[c].length} from={active?.cell ?? null}>
              {cells[c].map((t) => <Card key={t.id} task={t} today={data.today} move={canMove && byId.has(t.id) && isOpenStatus(t.status)} onOpen={onOpen} onClear={(x) => void moves.clearMatrix(x)} />)}
              {cells[c].length === 0 && active === null && <p className="px-1 py-3 text-center text-xs text-faint">Thả việc vào đây</p>}
            </Cell>
          ))}
        </div>
        <DragOverlay>{active ? <div className="w-64 -rotate-1 rounded-xl border border-primary-border bg-card px-3 py-2 text-sm shadow-lg">{active.name}</div> : null}</DragOverlay>
      </DndContext>
    </div>
  );
}
