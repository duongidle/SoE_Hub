import { closestCorners, DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronDown } from "lucide-react";
import { useMemo, useState } from "react";
import { Grip } from "@/pages/datahub/sortable";
import { cn } from "@/lib/utils";
import { dueText, vnToday } from "../model";
import { TaskRow } from "../task-row";
import type { ListDetail, Task } from "../types";
import { applyOrder, moveInto } from "./drag-rules";
import { useServerOrder } from "./server-order";
import { useRegisterOrder } from "../actions-context";
import type { TaskMoves } from "./moves";
import { progressOf, sectionLateDays, splitBySection } from "./progress";

const secId = (key: string): string => `sec|${key}`;

function SortableTask({ task, me, today, onOpen, onTick, canMove }: { task: Task; me: string; today: string; onOpen: (id: string) => void; onTick: (t: Task) => void; canMove: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: task.id, disabled: !canMove, data: { task } });
  const t = transform ? { ...transform, x: 0 } : null;
  return (
    <TaskRow
      task={task}
      today={today}
      me={me}
      showAssignee
      onOpen={onOpen}
      onTick={onTick}
      box={{ ref: setNodeRef, style: { transform: CSS.Translate.toString(t), transition }, className: isDragging ? "relative z-20 opacity-60 shadow-md" : undefined }}
      grip={canMove ? <Grip label={`Kéo việc: ${task.name}`} props={{ ref: setActivatorNodeRef, ...attributes, ...listeners }} className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100 max-sm:opacity-100" /> : <span className="w-6 shrink-0" aria-hidden />}
    />
  );
}

function Group({ gid, label, sub, tone, children, empty }: { gid: string; label: string; sub?: React.ReactNode; tone?: "bad"; children: React.ReactNode; empty: boolean }) {
  const [shut, setShut] = useState(false);
  const { setNodeRef, isOver } = useDroppable({ id: secId(gid) });
  return (
    <section aria-label={label} data-testid={`group-${gid}`} ref={setNodeRef} className={cn(isOver && "bg-primary-soft/50")}>
      {label && (
        <button type="button" onClick={() => setShut((s) => !s)} aria-expanded={!shut} className="flex min-h-11 w-full items-center gap-2 px-3 text-left sm:min-h-9">
          <ChevronDown size={14} aria-hidden className={cn("text-muted-foreground transition-transform", shut && "-rotate-90")} />
          <span className={cn("min-w-0 truncate text-xs font-semibold uppercase tracking-wide", tone === "bad" ? "text-bad" : "text-muted-foreground")}>{label}</span>
          {sub}
        </button>
      )}
      {!shut && <ul className="min-h-2">{children}{empty && <li className="px-3 pb-2 text-xs text-faint">Thả việc vào đây</li>}</ul>}
    </section>
  );
}

/**
 * Danh sách (design 9.2): tasks of the list by group of work (Nhóm công việc). Drag a row by its grip to another group to change its group
 * (the same write as the detail pane), or within a group to put it where you want it (your own order, kept on the server).
 */
export function ListView({ list, rows, me, moves, onOpen }: { list: ListDetail; rows: Task[]; me: string; moves: TaskMoves; onOpen: (id: string) => void }) {
  const order = useServerOrder(list.id);
  const today = vnToday();
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const groups = useMemo(() => splitBySection(list.sections, rows).map((g) => ({ ...g, rows: applyOrder(g.rows, order.get(g.key)) })), [list.sections, rows, order]);
  useRegisterOrder(groups.flatMap((g) => g.rows.map((r) => r.id)));
  const sectionOf = useMemo(() => new Map(groups.flatMap((g) => g.rows.map((r) => [r.id, g.key] as const))), [groups]);
  const [active, setActive] = useState<Task | null>(null);
  const canMove = list.status === "active" || list.status === "paused";

  const end = (e: DragEndEvent) => {
    setActive(null);
    const id = String(e.active.id);
    const over = e.over ? String(e.over.id) : null;
    const task = rows.find((r) => r.id === id);
    if (!task || !over) return;
    const fromKey = sectionOf.get(id) ?? "none";
    const toKey = over.startsWith("sec|") ? over.slice(4) : (sectionOf.get(over) ?? fromKey);
    const overTask = over.startsWith("sec|") ? null : over;
    if (toKey === fromKey && overTask === id) return;
    const target = groups.find((g) => g.key === toKey);
    if (!target) return;
    order.set(toKey, moveInto(target.rows.map((r) => r.id), id, overTask));
    if (toKey !== fromKey) void moves.moveSection(task, toKey === "none" ? null : toKey);
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={(e: DragStartEvent) => setActive(rows.find((r) => r.id === e.active.id) ?? null)} onDragEnd={end} onDragCancel={() => setActive(null)}>
      {groups.map((g) => {
        const p = progressOf(g.rows);
        const late = g.section ? sectionLateDays(g.section, g.rows, today) : 0;
        const label = g.section ? g.section.name : list.sections.length ? "Không có nhóm" : "";
        return (
          <Group
            key={g.key}
            gid={g.key}
            label={label}
            tone={late ? "bad" : undefined}
            empty={g.rows.length === 0 && list.sections.length > 0}
            sub={
              <span className="flex items-center gap-2 text-xs normal-case tracking-normal text-faint">
                <span className="tabular-nums">{p.done}/{p.total}</span>
                {g.section?.due_date && <span className={cn(late && "font-medium text-bad")}>{late ? `Trễ ${late} ngày` : `Hạn ${dueText(g.section.due_date, null, today)}`}</span>}
              </span>
            }
          >
            <SortableContext items={g.rows.map((r) => r.id)} strategy={verticalListSortingStrategy}>
              {g.rows.map((t) => <SortableTask key={t.id} task={t} me={me} today={today} onOpen={onOpen} onTick={(x) => void moves.tick(x)} canMove={canMove} />)}
            </SortableContext>
          </Group>
        );
      })}
      <DragOverlay>{active ? <div className="rounded-lg border border-border bg-card px-3 py-2 text-sm shadow-lg">{active.name}</div> : null}</DragOverlay>
    </DndContext>
  );
}
