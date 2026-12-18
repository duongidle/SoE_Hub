import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { useMemo, useState } from "react";
import { Check, ChevronDown, SlidersHorizontal } from "lucide-react";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { cn } from "@/lib/utils";
import { useRegisterOrder, useTaskActions, withMenu } from "../actions-context";
import { fieldBoardColumns } from "../field-model";
import { isOpenStatus, STATUS_LABEL, vnToday } from "../model";
import { DueChip } from "../task-row";
import { PersonChip, PriorityRing } from "./chips";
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
  const waiting = task.status === "review";
  const mine = task.assignee_id === me;
  const off = waiting || (open && !mine);
  const label = !open ? `Mở lại: ${task.name}` : task.kind === "meeting" ? `Đã họp: ${task.name}` : `Xong: ${task.name}`;
  return (
    <div ref={setNodeRef} {...attributes} {...withMenu({ ...listeners, onPointerDown: (e: React.PointerEvent<HTMLElement>) => { e.currentTarget.dataset.downX = String(e.clientX); e.currentTarget.dataset.downY = String(e.clientY); /* a click that ends far from here is the end of a drag, not an open */ (listeners?.onPointerDown as ((e: React.PointerEvent<HTMLElement>) => void) | undefined)?.(e); } } as typeof listeners, act?.menuProps(task))} onClick={(e) => {
        if ((e.target as HTMLElement).closest('input,[role="checkbox"]')) return;
        const dx = e.clientX - Number(e.currentTarget.dataset.downX ?? e.clientX);
        const dy = e.clientY - Number(e.currentTarget.dataset.downY ?? e.clientY);
        if (isDragging || (e.detail > 0 && Math.hypot(dx, dy) > 5)) return; // detail 0 = a click from the keyboard (Enter on the name)
        if (!act?.click(task, e)) onOpen(task.id);
      }} data-testid="board-card" data-task-id={task.id} className={cn("flex cursor-pointer touch-manipulation flex-col gap-1.5 rounded-xl border border-border-soft bg-card px-2.5 pb-2 pt-2.5 shadow-[0_1px_3px_rgba(30,27,58,.04)]", picked && "border-primary bg-primary-soft", isDragging && "opacity-40", !open && "opacity-70")}>
      <div className="flex items-start gap-2">
        {act && (act.on || act.selected.size > 0) && <input type="checkbox" checked={picked} onChange={() => act.toggle(task.id)} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} aria-label={`Chọn việc ${task.name}`} data-testid="row-select" className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />}
        <button type="button" role="checkbox" aria-checked={!open} aria-label={label} disabled={off} title={waiting ? "Đang chờ duyệt" : open && !mine ? "Chỉ người nhận đánh dấu xong" : undefined} onClick={(e) => { e.stopPropagation(); onTick(task); }} onPointerDown={(e) => e.stopPropagation()} className="-m-1.5 grid size-[26px] shrink-0 place-items-center rounded-full disabled:cursor-not-allowed">
          <PriorityRing priority={task.priority} done={!open} waiting={waiting} className={cn(off && open && "opacity-70")} />
        </button>
        <button type="button" onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") e.stopPropagation(); }} aria-label={`Mở việc ${task.name}`} className="min-w-0 flex-1 text-left text-[13px] leading-[1.4] [overflow-wrap:anywhere]"><span className={cn(!open && "text-muted-foreground")}>{task.name}</span></button>
      </div>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pl-[22px]">
        <DueChip task={task} today={today} />
        {!!task.child_total && <span className="text-[11px] text-muted-foreground">☐ {task.child_done ?? 0}/{task.child_total}</span>}
        <span className="flex-1" />
        {task.assignee_name && <PersonChip name={task.assignee_name} />}
      </div>
    </div>
  );
}

const COLUMN_DOT: Record<string, string> = { "st|todo": "bg-faint", "st|doing": "bg-info-dot", "st|review": "bg-warn-dot", "st|done": "bg-ok-dot" };

/** A column of the board: a dot, the name (13/600) and a grey count. `hint` is the dashed red notice a card that needs approval gets over Xong. */
function Col({ col, hint, children }: { col: Column; hint?: string; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: col.id, disabled: !col.drop });
  return (
    <section ref={setNodeRef} aria-label={col.label} data-testid={`col-${col.id}`} className={cn("flex min-h-0 min-w-0 flex-col rounded-[14px] bg-lane px-2 py-2.5", hint && "bg-bad-bg outline-dashed outline-[1.5px] -outline-offset-1 outline-bad-border", isOver && !hint && "bg-primary-soft/60 ring-1 ring-primary-border")}>
      <h3 className="flex items-center gap-1.5 px-1 pb-2 text-[13px] font-semibold text-foreground"><span aria-hidden className={cn("size-2 shrink-0 rounded-full", COLUMN_DOT[col.id] ?? "bg-border")} /><span className="truncate">{col.label}</span><span className="text-xs font-normal tabular-nums text-faint">{col.tasks.length}</span></h3>
      {hint && <p className="mb-2 rounded-[10px] border border-dashed border-bad-border bg-bad-bg px-2.5 py-2 text-xs text-bad" data-testid="board-block-hint">{hint}</p>}
      <div className="scroll-room flex min-h-16 flex-col gap-2 sm:min-h-0 sm:flex-1 sm:overflow-y-auto" data-testid="board-col-list">{children}</div>
    </section>
  );
}

/**
 * Kanban (design 9.2): one column per group of the list, or per status. Drag a card to another column: to a group = change its group;
 * to a status = the same flow as the detail pane (the receiver reports done, a card waiting for approval stays until the approver decides).
 */
export function Board({ list, rows, me, moves, onOpen, by, onBy, fields = [], fieldId = "", onField, values }: { list: ListDetail; rows: Task[]; me: string; moves: TaskMoves; onOpen: (id: string) => void; by: BoardBy; /** Not given = no choice of columns (the personal screens): the button is not drawn. */ onBy?: (b: BoardBy) => void; /** Single-choice fields a column set can follow. */ fields?: FieldOut[]; fieldId?: string; onField?: (id: string) => void; values?: ReadonlyMap<string, unknown> }) {
  const def = fields.find((f) => f.id === fieldId);
  const hasSections = list.sections.length > 0;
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
    <div className="flex min-h-[20rem] flex-1 flex-col gap-2 rounded-2xl bg-workspace px-3 py-2.5" data-testid="board">
      {onBy && (hasSections ? 1 : 0) + 1 + fields.length >= 2 && (
        <div className="flex items-center justify-end">
          <Menu trigger={<button type="button" data-testid="board-by" aria-label="Cột Kanban theo" className="flex h-7 items-center gap-1 rounded-lg px-2 text-xs text-muted-foreground hover:bg-muted"><SlidersHorizontal size={14} aria-hidden />Cột: {by === "status" ? "Trạng thái" : by === "field" ? (def?.name ?? "Trường") : "Nhóm"}<ChevronDown size={12} aria-hidden /></button>}>
            {hasSections && <MenuItem onSelect={() => onBy("section")}>Nhóm{by === "section" && <Check size={14} aria-hidden className="ml-auto text-primary" />}</MenuItem>}
            <MenuItem onSelect={() => onBy("status")}>Trạng thái{by === "status" && <Check size={14} aria-hidden className="ml-auto text-primary" />}</MenuItem>
            {fields.map((f) => <MenuItem key={f.id} onSelect={() => { onField?.(f.id); onBy("field"); }}>Trường: {f.name}{by === "field" && def?.id === f.id && <Check size={14} aria-hidden className="ml-auto text-primary" />}</MenuItem>)}
          </Menu>
        </div>
      )}
      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(e) => setActive(rows.find((r) => r.id === e.active.id) ?? null)} onDragEnd={end} onDragCancel={() => setActive(null)}>
        <div className="scroll-room grid min-h-0 flex-1 items-start gap-3 overflow-x-auto pb-2 sm:items-stretch sm:grid-rows-[minmax(0,1fr)]" data-testid="board-scroll" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(15rem, 1fr))` }}>
          {cols.map((c) => (
            <Col key={c.id} col={c} hint={active?.approval === "required" && c.id === "st|done" && columnOf(active.status) !== "done" ? "Việc cần duyệt: thả vào đây sẽ báo xong và chuyển sang Chờ duyệt." : undefined}>
              {c.tasks.map((t) => <Card key={t.id} task={t} me={me} today={today} onOpen={onOpen} onTick={(x) => void moves.tick(x)} move={move} />)}
              {c.tasks.length === 0 && <p className="px-1 py-3 text-center text-xs text-faint">{c.drop ? "Thả việc vào đây" : "Trống"}</p>}
            </Col>
          ))}
        </div>
        <DragOverlay>{active ? <div className="w-64 -rotate-2 rounded-xl border border-primary-border bg-card px-3 py-2 text-sm shadow-lg">{active.name}</div> : null}</DragOverlay>
      </DndContext>
    </div>
  );
}
