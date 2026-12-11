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
import { MATRIX_CELLS, MATRIX_LABEL, type MatrixCellId } from "./drag-rules";
import { matrixCells } from "./matrix-model";
import type { TaskMoves } from "./moves";

function Card({ task, today, move, onOpen, onClear }: { task: MatrixTask; today: string; move: boolean; onOpen: (id: string) => void; onClear: (t: MatrixTask) => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, data: { task }, disabled: !move });
  const open = isOpenStatus(task.status);
  const act = useTaskActions();
  return (
    <div ref={setNodeRef} {...attributes} {...withMenu(listeners, act?.menuPropsOf(task.id))} data-testid="matrix-card" data-task-id={task.id} className={cn("flex touch-manipulation items-start gap-1 rounded-lg border border-border bg-card p-1 shadow-sm", isDragging && "opacity-40")}>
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

function Cell({ id, count, children }: { id: MatrixCellId; count: number; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <section ref={setNodeRef} aria-label={MATRIX_LABEL[id]} data-testid={`matrix-${id}`} className={cn("flex min-h-40 flex-col rounded-card border border-border-soft bg-muted/60", isOver && "border-primary bg-primary-soft/50")}>
      <h3 className="flex items-center gap-2 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><span className="truncate">{MATRIX_LABEL[id]}</span><span className="tabular-nums text-faint">{count}</span></h3>
      <div className="flex min-h-16 flex-1 flex-col gap-2 px-2 pb-2">{children}</div>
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
            <Cell key={c} id={c} count={cells[c].length}>
              {cells[c].map((t) => <Card key={t.id} task={t} today={data.today} move={canMove && byId.has(t.id) && isOpenStatus(t.status)} onOpen={onOpen} onClear={(x) => void moves.clearMatrix(x)} />)}
              {cells[c].length === 0 && <p className="px-1 py-3 text-center text-xs text-faint">Thả việc vào đây</p>}
            </Cell>
          ))}
        </div>
        <DragOverlay>{active ? <div className="w-64 rounded-lg border border-border bg-card px-3 py-2 text-sm shadow-lg">{active.name}</div> : null}</DragOverlay>
      </DndContext>
    </div>
  );
}
