import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { X } from "lucide-react";
import { useMemo, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, FilteredEmptyState } from "@/components/ui/states";
import { cn } from "@/lib/utils";
import { useMatrix, useMyMatrix } from "../api";
import { useTaskActions, withMenu } from "../actions-context";
import { dueText, isOpenStatus } from "../model";
import { PersonChip, PriorityRing } from "./chips";
import type { MatrixData, MatrixTask } from "../types";
import { MATRIX_CELLS, MATRIX_LABEL, type MatrixCellId } from "./drag-rules";
import { dropHints, matrixCells } from "./matrix-model";
import type { TaskMoves } from "./moves";

/** `list`: Việc của tôi shows the name of the list on a card where a list shows who receives it (a task with no list shows nothing there). */
function Card({ task, today, move, show, onOpen, onClear }: { task: MatrixTask; today: string; move: boolean; show: "assignee" | "list"; onOpen: (id: string) => void; onClear: (t: MatrixTask) => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, data: { task }, disabled: !move });
  const open = isOpenStatus(task.status);
  const act = useTaskActions();
  return (
    <div ref={setNodeRef} {...attributes} {...withMenu(listeners, act?.menuPropsOf(task.id))} data-testid="matrix-card" data-task-id={task.id} className={cn("flex h-9 shrink-0 touch-manipulation items-center gap-2 rounded-[9px] border border-transparent bg-card pl-2.5 pr-1.5 shadow-[0_1px_2px_rgba(30,27,58,.05)]", isDragging && "opacity-40")}>
      <PriorityRing priority={task.priority} done={!open} className="size-3.5" />
      <button type="button" onClick={() => onOpen(task.id)} aria-label={`Mở việc ${task.name}`} title={task.name} className="flex h-full min-w-0 flex-1 items-center gap-2 text-left">
        <span className={cn("min-w-0 flex-1 truncate text-[13px]", !open && "text-muted-foreground line-through")}>{task.name}</span>
        {task.overridden && <span className="shrink-0 rounded bg-muted px-1.5 text-[11px] text-faint" title="Bạn xếp ô này, thời hạn thật không đổi">Ô xếp riêng</span>}
        <span className={cn("shrink-0 whitespace-nowrap text-xs tabular-nums", open && task.due_date && task.due_date < today ? "text-bad" : "text-muted-foreground")}>{task.due_date ? dueText(task.due_date, null, today) : "—"}</span>
        {show === "assignee" ? task.assignee_name && <PersonChip name={task.assignee_name} /> : task.list_name && <span className="max-w-[7rem] shrink truncate text-xs text-faint" title={task.list_name} data-testid="matrix-list-name">{task.list_name}</span>}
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

/** `drop`: what a drop here does while a card is dragged (null: nothing is dragged, or this is the cell it came from); `ok: false` is a cell the card may not go to, with the reason. */
function Cell({ id, count, drop, children }: { id: MatrixCellId; count: number; drop: { ok: boolean; text: string } | null; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  const look = CELL_LOOK[id];
  const target = drop !== null && drop.text !== "";
  const blocked = target && !drop.ok;
  return (
    <section ref={setNodeRef} aria-label={MATRIX_LABEL[id]} data-testid={`matrix-${id}`} data-blocked={blocked ? "true" : undefined} className={cn("flex min-h-44 flex-col overflow-hidden rounded-2xl p-3.5 sm:min-h-0", look.box, target && !blocked && "outline-dashed outline-[1.5px] -outline-offset-1 outline-primary-border", blocked && "opacity-60 outline-dashed outline-[1.5px] -outline-offset-1 outline-border", isOver && target && !blocked && "bg-primary-soft")}>
      <h3 className="mb-1.5 flex shrink-0 items-center gap-2">
        <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-[7px] bg-card text-[11px] font-semibold", look.tag)}>{look.no}</span>
        <span className={cn("min-w-0 truncate text-sm font-semibold", look.tag)}>{MATRIX_LABEL[id]}</span>
        <span className="text-xs font-normal tabular-nums text-faint">{count}</span>
      </h3>
      <p className="mb-1.5 shrink-0 text-xs text-muted-foreground">{look.hint}</p>
      <div className="flex min-h-16 flex-1 flex-col gap-1 overflow-y-auto" data-testid={`matrix-scroll-${id}`}>
        {children}
        {target && <p className={cn("grid min-h-9 shrink-0 place-items-center rounded-[9px] border-[1.5px] border-dashed px-2 py-1 text-center text-xs", blocked ? "border-border bg-muted text-muted-foreground" : "border-primary bg-primary-soft text-primary")} data-testid={blocked ? "matrix-drop-blocked" : "matrix-drop-hint"}>{drop.text}</p>}
      </div>
    </section>
  );
}

/**
 * The four cells with their cards and the drag between them: shared by the matrix of a list and the one of Việc của tôi, which only differ in where `data` comes from.
 * A drop writes through the same rules as every other drag (`decideMatrixDrop`): the Important axis is the priority (refused before it is sent when the person may not change it),
 * the Urgent axis is the deadline for the giver and a cell of the person's own for anyone else.
 */
export function MatrixBoard({ data, me, visible, moves, onOpen, canMove, show, empty }: { data: MatrixData; me: string; visible: ReadonlySet<string> | null; moves: TaskMoves; onOpen: (id: string) => void; canMove: boolean; show: "assignee" | "list"; /** What to show when no task is left (the screen knows if a filter is the reason). */ empty?: React.ReactNode }) {
  const cells = useMemo(() => matrixCells(data.tasks, visible), [data, visible]);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }), useSensor(KeyboardSensor));
  const [active, setActive] = useState<MatrixTask | null>(null);
  const hints = dropHints(active, me, data.today, data.urgent_days);
  const total = MATRIX_CELLS.reduce((n, c) => n + cells[c].length, 0);
  if (total === 0) return <>{empty ?? <EmptyState title="Không có việc nào để xếp vào ma trận" />}</>;
  const end = (e: DragEndEvent) => {
    setActive(null);
    const task = data.tasks.find((x) => x.id === e.active.id);
    const target = e.over ? (String(e.over.id) as MatrixCellId) : null;
    if (!task || !target || !MATRIX_CELLS.includes(target)) return;
    void moves.dropMatrix(task, { cell: task.cell, overridden: task.overridden }, target, data.today, data.urgent_days);
  };
  return (
    <div className="contain-scroll-y flex min-h-0 flex-1 flex-col overflow-y-auto pb-2" data-testid="matrix">
      {data.truncated && <p className="mb-2 shrink-0 text-xs text-warn">Chỉ hiện các việc đầu tiên; lọc bớt để xem phần còn lại.</p>}
      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(e) => setActive(data.tasks.find((x) => x.id === e.active.id) ?? null)} onDragEnd={end} onDragCancel={() => setActive(null)}>
        <div className="grid gap-3 sm:min-h-[24rem] sm:flex-1 sm:grid-cols-2 sm:grid-rows-[repeat(2,minmax(0,1fr))]">
          {MATRIX_CELLS.map((c) => (
            <Cell key={c} id={c} count={cells[c].length} drop={hints && active?.cell !== c ? hints[c] : null}>
              {cells[c].map((t) => <Card key={t.id} task={t} today={data.today} show={show} move={canMove && isOpenStatus(t.status)} onOpen={onOpen} onClear={(x) => void moves.clearMatrix(x)} />)}
              {cells[c].length === 0 && active === null && <p className="px-1 py-3 text-center text-xs text-faint">Thả việc vào đây</p>}
            </Cell>
          ))}
        </div>
        <DragOverlay>{active ? <div className="w-64 -rotate-1 rounded-xl border border-primary-border bg-card px-3 py-2 text-sm shadow-lg">{active.name}</div> : null}</DragOverlay>
      </DndContext>
    </div>
  );
}

const SKELETON = <div className="grid gap-3 sm:grid-cols-2" data-testid="matrix"><Skeleton className="h-40" /><Skeleton className="h-40" /><Skeleton className="h-40" /><Skeleton className="h-40" /></div>;

/** Ma trận Eisenhower of a list (design 9.2): the server says which cell each task is in. */
export function Matrix({ listId, status, me, visible, moves, onOpen, canMove }: { listId: string; status: string; me: string; visible: ReadonlySet<string> | null; moves: TaskMoves; onOpen: (id: string) => void; canMove: boolean }) {
  const q = useMatrix(listId, status);
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return SKELETON;
  return <MatrixBoard data={q.data} me={me} visible={visible} moves={moves} onOpen={onOpen} canMove={canMove} show="assignee" />;
}

/** Ma trận Eisenhower of Việc của tôi (design 9.2): the tasks of that screen with its filters, from every list, each card with the name of its list. */
export function MyMatrix({ params, me, moves, onOpen, filtered, onClear }: { params: { status: string; filter?: unknown; adv?: unknown; saved_filter_id?: string }; me: string; moves: TaskMoves; onOpen: (id: string) => void; filtered: boolean; onClear: () => void }) {
  const q = useMyMatrix(params);
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được ma trận" />;
  if (!q.data) return SKELETON;
  return <MatrixBoard data={q.data} me={me} visible={null} moves={moves} onOpen={onOpen} canMove show="list" empty={filtered ? <FilteredEmptyState onClear={onClear} title="Không có việc khớp bộ lọc" /> : <EmptyState title="Chưa có việc nào giao cho bạn" />} />;
}
