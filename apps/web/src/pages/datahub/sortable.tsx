import { closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, horizontalListSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { GripVertical } from "lucide-react";
import { notify } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

/**
 * Drag to reorder (12H-65): a list of ids that the user reorders by dragging, and one item of it. The mouse drags after 5px (a click still
 * clicks), a finger after a short hold, and a handle that takes focus moves with Space + arrows (the keyboard sensor).
 */
export function SortableRoot({ ids, onReorder, axis, keyboard, children }: { ids: string[]; onReorder: (ids: string[]) => void; axis: "x" | "y"; keyboard?: boolean; children: React.ReactNode }) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  // The click that ends a mouse drag lands on the link under the pointer: swallow it (otherwise the drag also opens the table).
  const swallowClick = () => {
    const stop = (ev: Event) => ev.preventDefault();
    window.addEventListener("click", stop, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 60);
  };
  const end = (e: DragEndEvent) => {
    swallowClick();
    if (!e.over || e.active.id === e.over.id) return;
    const from = ids.indexOf(String(e.active.id));
    const to = ids.indexOf(String(e.over.id));
    if (from >= 0 && to >= 0) onReorder(arrayMove(ids, from, to));
  };
  return (
    <DndContext sensors={keyboard === false ? sensors.slice(0, 2) : sensors} collisionDetection={closestCenter} onDragEnd={end}>
      <SortableContext items={ids} strategy={axis === "x" ? horizontalListSortingStrategy : verticalListSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
  );
}

type ItemProps = { ref: (node: HTMLElement | null) => void; style: React.CSSProperties; className?: string } & Record<string, unknown>;

/** One item: `render` gets the props of the item's box and, for a handle, the props of the grip. Moves along its axis only. */
export function SortableItem({ id, axis, whole, disabled, render }: { id: string; axis: "x" | "y"; /** The whole box is the drag area (no grip, no keyboard handle). */ whole?: boolean; disabled?: boolean; render: (box: ItemProps, grip: Record<string, unknown>, dragging: boolean) => React.ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  const t = transform ? { ...transform, x: axis === "y" ? 0 : transform.x, y: axis === "x" ? 0 : transform.y } : null;
  return <>{render({ ref: setNodeRef, style: { transform: CSS.Translate.toString(t), transition, ...(isDragging ? { position: "relative", zIndex: 20 } : null) }, className: isDragging ? "opacity-90 shadow-md" : undefined, ...(whole ? listeners : null) }, { ref: setActivatorNodeRef, ...attributes, ...listeners }, isDragging)}</>;
}

/** The grip of a row you drag by (touch-action none so a finger drags instead of scrolling). */
export function Grip({ label, props, className }: { label: string; props: Record<string, unknown>; className?: string }) {
  return (
    <button type="button" aria-label={label} title="Kéo để đổi chỗ" className={cn("flex min-h-11 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded text-faint hover:text-foreground active:cursor-grabbing sm:min-h-8", className)} {...props}>
      <GripVertical size={16} aria-hidden />
    </button>
  );
}

/** Neighbours with the same key form one run (a list that is dragged in pieces: a piece that may move, then one that stays, ...). */
export function splitRuns<T>(items: T[], key: (t: T) => string): T[][] {
  const runs: T[][] = [];
  let last: string | null = null;
  for (const t of items) {
    const k = key(t);
    if (runs.length && k === last) runs[runs.length - 1]!.push(t);
    else runs.push([t]);
    last = k;
  }
  return runs;
}

/** Puts the items named by `ids` back into the places they hold in `list`, in the order of `ids` (the others stay where they are). */
export function placeRun<T extends { id: string }>(list: T[], ids: string[]): T[] {
  const by = new Map(list.map((x) => [x.id, x]));
  const next = [...list];
  const slots = list.flatMap((x, i) => (ids.includes(x.id) ? [i] : []));
  ids.forEach((id, k) => { if (by.has(id) && slots[k] !== undefined) next[slots[k]!] = by.get(id)!; });
  return next;
}

/** Saving a new order: the cache under `queryKey` takes it first (nothing jumps back), a failure puts the old one back and says so, and the key is read again at the end. */
export function useReorder<D>({ queryKey, apply, save, errorText = "Không đổi được thứ tự bảng. Thử lại." }: { queryKey: readonly unknown[]; apply: (data: D, ids: string[]) => D; save: (ids: string[]) => Promise<unknown>; errorText?: string }) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: save,
    onMutate: async (ids: string[]) => {
      await qc.cancelQueries({ queryKey });
      const prev = qc.getQueryData<D>(queryKey);
      if (prev) qc.setQueryData<D>(queryKey, apply(prev, ids));
      return { prev };
    },
    onError: (_e, _ids, ctx) => {
      if (ctx?.prev) qc.setQueryData(queryKey, ctx.prev);
      notify.error(errorText);
    },
    onSettled: () => void qc.invalidateQueries({ queryKey }),
  });
}
