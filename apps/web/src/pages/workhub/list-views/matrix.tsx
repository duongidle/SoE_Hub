import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { X } from "lucide-react";
import { useMemo, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { cn } from "@/lib/utils";
import { useMatrix } from "../api";
import { useTaskActions, withMenu } from "../actions-context";
import { dueText, isOpenStatus } from "../model";
import { PersonChip, PriorityRing } from "./chips";
import type { MatrixTask, Task } from "../types";
import { axesOf, MATRIX_CELLS, MATRIX_LABEL, type MatrixCellId } from "./drag-rules";
import { matrixCells } from "./matrix-model";
import type { TaskMoves } from "./moves";

function Card({ task, today, move, onOpen, onClear }: { task: MatrixTask; today: string; move: boolean; onOpen: (id: string) => void; onClear: (t: MatrixTask) => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, data: { task }, disabled: !move });
  const open = isOpenStatus(task.status);
  const act = useTaskActions();
  return (
    <div ref={setNodeRef} {...attributes} {...withMenu(listeners, act?.menuPropsOf(task.id))} data-testid="matrix-card" data-task-id={task.id} className={cn("flex h-9 touch-manipulation items-center gap-2 rounded-[9px] border border-transparent bg-card pl-2.5 pr-1.5 shadow-[0_1px_2px_rgba(30,27,58,.05)]", isDragging && "opacity-40")}>
      <PriorityRing priority={task.priority} done={!open} className="size-3.5" />
      <button type="button" onClick={() => onOpen(task.id)} aria-label={`Mở việc ${task.name}`} title={task.name} className="flex h-full min-w-0 flex-1 items-center gap-2 text-left">
        <span className={cn("min-w-0 flex-1 truncate text-[13px]", !open && "text-muted-foreground line-through")}>{task.name}</span>
        {task.overridden && <span className="shrink-0 rounded bg-muted px-1.5 text-[11px] text-faint" title="Bạn xếp ô này, thời hạn thật không đổi">Ô xếp riêng</span>}
        <span className={cn("shrink-0 whitespace-nowrap text-xs tabular-nums", open && task.due_date && task.due_date < today ? "text-bad" : "text-muted-foreground")}>{task.due_date ? dueText(task.due_date, null, today) : "—"}</span>
        {task.assignee_name && <PersonChip name={task.assignee_name} />}
      </button>
      {task.overridden && (
        <button type="button" onClick={() => onClear(task)} aria-label={`Bỏ ô xếp riêng của ${task.name}`} title="Bỏ ô xếp riêng: về ô theo thời hạn thật" data-testid="matrix-clear" className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted">
          <X size={14} aria-hidden />
        </button>
      )}
    </div>
  );
}

/** Tint, number and the line of advice of each cell (the colour follows the meaning: red now, amber plan, blue quick, grey later). */
const CELL_LOOK: Record<MatrixCellId, { no: string; hint: string; box: string; tag: string }> = {
  q1: { no: "I", hint: "Làm ngay", box: "bg-bad-bg/60", tag: "text-bad" },
  q2: { no: "II", hint: "Xếp lịch để làm", box: "bg-warn-bg/60", tag: "text-warn" },
  q3: { no: "III", hint: "Làm nhanh hoặc nhờ người khác", box: "bg-info-bg/60", tag: "text-info" },
  q4: { no: "IV", hint: "Để sau", box: "bg-workspace", tag: "text-gray" },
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
    <section ref={setNodeRef} aria-label={MATRIX_LABEL[id]} data-testid={`matrix-${id}`} className={cn("flex min-h-44 flex-col rounded-2xl p-3.5", look.box, target && "outline-dashed outline-[1.5px] -outline-offset-1 outline-primary-border", isOver && target && "bg-primary-soft")}>
      <h3 className="mb-1.5 flex items-center gap-2">
        <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-[7px] bg-card text-[11px] font-semibold", look.tag)}>{look.no}</span>
        <span className={cn("min-w-0 truncate text-sm font-semibold", look.tag)}>{MATRIX_LABEL[id]}</span>
        <span className="text-xs font-normal tabular-nums text-faint">{count}</span>
      </h3>
      <p className="mb-1.5 text-xs text-muted-foreground">{look.hint}</p>
      <div className="flex min-h-16 flex-1 flex-col gap-1">{children}{target && <p className="grid h-9 place-items-center rounded-[9px] border-[1.5px] border-dashed border-primary bg-primary-soft px-2 text-center text-xs text-primary" data-testid="matrix-drop-hint">{dropHint(from, id)}</p>}</div>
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
    <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto pb-2" data-testid="matrix">
      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(e) => setActive(data.tasks.find((x) => x.id === e.active.id) ?? null)} onDragEnd={end} onDragCancel={() => setActive(null)}>
        <div className="grid gap-3 sm:grid-cols-2 sm:grid-rows-[repeat(2,minmax(11rem,1fr))] sm:min-h-full">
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
