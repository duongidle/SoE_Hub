import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { useMemo, useState } from "react";
import { Select } from "@/components/ui/form";
import { Avatar } from "@/components/ui/person";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import { useRegisterOrder, useTaskActions } from "../actions-context";
import { fieldBoardColumns } from "../field-model";
import { isOpenStatus, PRIORITY_LABEL, STATUS_LABEL, vnToday } from "../model";
import { DueChip, TickButton } from "../task-row";
import type { FieldOut, ListDetail, Task } from "../types";
import { columnOf, STATUS_COLUMNS, type StatusColumn } from "./drag-rules";
import type { TaskMoves } from "./moves";

export type BoardBy = "section" | "status" | "field";
interface Column { id: string; label: string; tasks: Task[]; drop: boolean }

/** Columns of the board: the groups of the list ("Không có nhóm" first), or the four statuses (with "Đã đóng không xong" only when a task has no column of its own). */
export function boardColumns(by: BoardBy, list: Pick<ListDetail, "sections">, rows: Task[], field?: { def: FieldOut; values: ReadonlyMap<string, unknown> }): Column[] {
  const top = rows.filter((r) => !r.parent_id);
  // A single-choice field: a column per option (in the option order, empty ones kept to drop on), "Chưa có giá trị" first, like "Không có nhóm".
  if (by === "field" && field) {
    return fieldBoardColumns(field.def, top, field.values).map((c) => ({ ...c, drop: true }));
  }
  if (by === "status") {
    const cols: Column[] = STATUS_COLUMNS.map((s) => ({ id: `st|${s}`, label: STATUS_LABEL[s]!, tasks: top.filter((r) => columnOf(r.status) === s), drop: true }));
    const closed = top.filter((r) => columnOf(r.status) === "closed");
    if (closed.length) cols.push({ id: "st|closed", label: "Huỷ, không làm", tasks: closed, drop: false });
    return cols;
  }
  const known = new Set(list.sections.map((s) => s.id));
  const cols: Column[] = [...list.sections].sort((a, b) => a.position - b.position).map((s) => ({ id: `sec|${s.id}`, label: s.name, tasks: top.filter((r) => r.section_id === s.id), drop: true }));
  cols.unshift({ id: "sec|none", label: "Không có nhóm", tasks: top.filter((r) => !r.section_id || !known.has(r.section_id)), drop: true });
  return cols;
}

function Card({ task, me, today, onOpen, onTick, move }: { task: Task; me: string; today: string; onOpen: (id: string) => void; onTick: (t: Task) => void; move: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, data: { task }, disabled: !move });
  const open = isOpenStatus(task.status);
  const act = useTaskActions();
  const picked = !!act?.selected.has(task.id);
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} onContextMenu={act?.menuProps(task).onContextMenu} data-testid="board-card" data-task-id={task.id} className={cn("flex touch-manipulation items-start gap-1 rounded-lg border border-border bg-card p-1 shadow-sm", picked && "border-primary bg-primary-soft", isDragging && "opacity-40")}>
      {act && (act.on || act.selected.size > 0) && <input type="checkbox" checked={picked} onChange={() => act.toggle(task.id)} onPointerDown={(e) => e.stopPropagation()} aria-label={`Chọn việc ${task.name}`} data-testid="row-select" className="ml-1 mt-3.5 size-5 shrink-0 accent-[var(--primary)] sm:size-4" />}
      <TickButton task={task} mine={task.assignee_id === me} onTick={() => onTick(task)} />
      <button type="button" onClick={(e) => { if (!act?.click(task, e)) onOpen(task.id); }} aria-label={`Mở việc ${task.name}`} className="flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center gap-1 py-1 pr-1 text-left sm:min-h-9">
        <span className={cn("text-sm [overflow-wrap:anywhere]", !open && "text-muted-foreground line-through")}>{task.name}</span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <DueChip task={task} today={today} />
          {task.priority && <span className="text-xs text-muted-foreground">{PRIORITY_LABEL[task.priority]}</span>}
          {task.assignee_name && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Avatar name={task.assignee_name} /><span className="max-w-[7rem] truncate">{task.assignee_name}</span></span>}
        </span>
      </button>
    </div>
  );
}

function Col({ col, children }: { col: Column; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: col.id, disabled: !col.drop });
  return (
    <section ref={setNodeRef} aria-label={col.label} data-testid={`col-${col.id}`} className={cn("flex w-72 shrink-0 flex-col rounded-card border border-border-soft bg-muted/60 sm:w-64", isOver && "border-primary bg-primary-soft/50")}>
      <h3 className="flex items-center gap-2 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><span className="truncate">{col.label}</span><span className="tabular-nums text-faint">{col.tasks.length}</span></h3>
      <div className="flex min-h-16 flex-col gap-2 px-2 pb-2">{children}</div>
    </section>
  );
}

/**
 * Kanban (design 9.2): one column per group of the list, or per status. Drag a card to another column: to a group = change its group;
 * to a status = the same flow as the detail pane (the receiver reports done, a card waiting for approval stays until the approver decides).
 */
export function Board({ list, rows, me, moves, onOpen, by, onBy, fields = [], fieldId = "", onField, values }: { list: ListDetail; rows: Task[]; me: string; moves: TaskMoves; onOpen: (id: string) => void; by: BoardBy; onBy: (b: BoardBy) => void; /** Single-choice fields a column set can follow. */ fields?: FieldOut[]; fieldId?: string; onField?: (id: string) => void; values?: ReadonlyMap<string, unknown> }) {
  const def = fields.find((f) => f.id === fieldId);
  const cols = useMemo(() => boardColumns(by, list, rows, def && values ? { def, values } : undefined), [by, list, rows, def, values]);
  useRegisterOrder(cols.flatMap((c) => c.tasks.map((t) => t.id)));
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }), useSensor(KeyboardSensor));
  const [active, setActive] = useState<Task | null>(null);
  const today = vnToday();
  const move = list.status === "active" || list.status === "paused";
  const end = (e: DragEndEvent) => {
    setActive(null);
    const task = rows.find((r) => r.id === e.active.id);
    const over = e.over ? String(e.over.id) : "";
    if (!task || !over) return;
    if (over.startsWith("sec|")) void moves.moveSection(task, over === "sec|none" ? null : over.slice(4));
    else if (over.startsWith("st|")) void moves.dropStatus(task, over.slice(3) as StatusColumn);
    else if (over.startsWith("fld|") && def) void moves.setField(task, def.id, over === "fld|none" ? null : over.slice(4), values?.get(task.id));
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="board">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Cột Kanban theo" role="radio" size="sm" value={by} onChange={onBy} items={[{ value: "section", label: "Theo nhóm" }, { value: "status", label: "Theo trạng thái" }, ...(fields.length > 0 ? [{ value: "field" as const, label: "Theo trường" }] : [])]} className="self-start" />
        {by === "field" && fields.length > 0 && <Select value={fieldId} onChange={(e) => onField?.(e.target.value)} aria-label="Trường làm cột" className="!w-auto">{fields.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select>}
      </div>
      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(e) => setActive(rows.find((r) => r.id === e.active.id) ?? null)} onDragEnd={end} onDragCancel={() => setActive(null)}>
        <div className="contain-scroll-y flex min-h-0 flex-1 items-start gap-3 overflow-x-auto pb-2">
          {cols.map((c) => (
            <Col key={c.id} col={c}>
              {c.tasks.map((t) => <Card key={t.id} task={t} me={me} today={today} onOpen={onOpen} onTick={(x) => void moves.tick(x)} move={move} />)}
              {c.tasks.length === 0 && <p className="px-1 py-3 text-center text-xs text-faint">{c.drop ? "Thả việc vào đây" : "Trống"}</p>}
            </Col>
          ))}
        </div>
        <DragOverlay>{active ? <div className="w-64 rounded-lg border border-border bg-card px-3 py-2 text-sm shadow-lg">{active.name}</div> : null}</DragOverlay>
      </DndContext>
    </div>
  );
}
