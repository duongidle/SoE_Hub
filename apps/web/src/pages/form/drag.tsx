// Drag and drop of the blocks of the form sheet (design module7 7S-1). dnd-kit gives the sensors, the overlay, the automatic scrolling and Esc;
// WHERE the block lands is worked out here from what is on screen: every list of blocks is an element `[data-list]` and every block an element
// `[data-item]`. The mark says where the block will go (a line between blocks, a line at the edge of a block for a new column, a frame for an empty group);
// `placeBlock` of the model decides what is allowed, so the mark never shows a drop that would do nothing or break a rule.
import { DndContext, DragOverlay, MouseSensor, TouchSensor, useSensor, useSensors, type DragStartEvent } from "@dnd-kit/core";
import type { Modifier } from "@dnd-kit/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type Block, childLists, columnable, type DropTarget, flat, type FormConfig, placeBlock } from "./model";
import { parseFieldId, TEMP_ID, withTemp } from "./source-model";
import { questionTitle } from "./names";
import { BLOCK_NAME } from "./kinds";

interface Mark { key: string; shape: "line" | "frame"; left: number; top: number; width: number; height: number }
/** Where a dragged field may land: where a block may, or onto a question or a result block of its own source ("onto"). */
export type FieldTarget = DropTarget | { kind: "onto"; id: string };
export interface DraggedField { source_id: string; key: string; label: string }
interface Hit { target: FieldTarget; mark: Mark }

const EDGE = 12; // px of a row, above and below its columns, that mean "before / after the row"
const itemsOf = (list: Element) => [...list.querySelectorAll<HTMLElement>(":scope > [data-item]")];
const inside = (r: DOMRect, x: number, y: number) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
const item = (id: string) => document.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`);

function markOf(t: FieldTarget): Mark | null {
  const el = t.kind === "into" ? document.querySelector<HTMLElement>(`[data-list="${CSS.escape(t.id)}"]`) : item(t.id);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const key = `${t.kind}:${t.id}`;
  switch (t.kind) {
    case "before": return { key, shape: "line", left: r.left, top: r.top - 2, width: r.width, height: 3 };
    case "after": return { key, shape: "line", left: r.left, top: r.bottom - 1, width: r.width, height: 3 };
    case "left": return { key, shape: "line", left: r.left - 2, top: r.top, width: 3, height: r.height };
    case "right": return { key, shape: "line", left: r.right - 1, top: r.top, width: 3, height: r.height };
    default: return { key, shape: "frame", left: r.left, top: r.top, width: r.width, height: Math.max(r.height, 36) };
  }
}

/** Where the pointer is, as a drop (or null): the deepest list under it, then the block under it, its edge or its upper or lower half. */
function hitTest(cfg: FormConfig, activeId: string, x: number, y: number, field: DraggedField | null): Hit | null {
  const hit = hitIn(cfg, activeId, x, y, field);
  if (hit) return hit;
  // a block that does not go into a column (a row, a group) over a column: next to the row that holds the column
  const col = [...document.querySelectorAll<HTMLElement>("[data-column]")].filter((c) => inside(c.getBoundingClientRect(), x, y) && !c.closest(`[data-item="${CSS.escape(activeId)}"]`)).at(-1);
  const rowEl = col?.closest<HTMLElement>("[data-kind=row]");
  if (!rowEl) return null;
  const r = rowEl.getBoundingClientRect();
  const id = rowEl.dataset.item!;
  for (const t of y < r.top + r.height / 2 ? ["before", "after"] as const : ["after", "before"] as const) {
    if (placeBlock(cfg, activeId, { kind: t, id }, !!field)) { const target: DropTarget = { kind: t, id }; const mark = markOf(target); if (mark) return { target, mark }; }
  }
  return null;
}
function hitIn(cfg: FormConfig, activeId: string, x: number, y: number, field: DraggedField | null): Hit | null {
  const ok = (t: DropTarget) => placeBlock(cfg, activeId, t, !!field) !== null;
  const lists = [...document.querySelectorAll<HTMLElement>("[data-list]")].filter((l) => !l.closest(`[data-item="${CSS.escape(activeId)}"]`));
  let best: HTMLElement | null = null;
  let area = Infinity;
  for (const l of lists) {
    const r = l.getBoundingClientRect();
    if (inside(r, x, y) && r.width * r.height < area) { best = l; area = r.width * r.height; }
  }
  const list = best ?? lists.find((l) => l.dataset.list === "root") ?? null;
  if (!list) return null;
  const items = itemsOf(list).filter((i) => i.dataset.item !== activeId);
  const pick = (cands: DropTarget[]): Hit | null => {
    for (const t of cands) if (ok(t)) { const mark = markOf(t); if (mark) return { target: t, mark }; }
    return null;
  };
  if (items.length === 0) {
    if (list.dataset.group) return pick([{ kind: "into", id: list.dataset.group }]);
    // an empty form takes the first block of results
    if (field && list.dataset.list === "root") { const t: DropTarget = { kind: "into", id: "root" }; const mark = markOf(t); return mark ? { target: t, mark } : null; }
    return null;
  }
  const vertical = (i: HTMLElement): DropTarget[] => {
    const r = i.getBoundingClientRect();
    return y < r.top + r.height / 2 ? [{ kind: "before", id: i.dataset.item! }, { kind: "after", id: i.dataset.item! }] : [{ kind: "after", id: i.dataset.item! }, { kind: "before", id: i.dataset.item! }];
  };
  const over = items.find((i) => inside(i.getBoundingClientRect(), x, y));
  if (!over) {
    const next = items.find((i) => { const r = i.getBoundingClientRect(); return r.top + r.height / 2 > y; });
    return pick(next ? [{ kind: "before", id: next.dataset.item! }] : [{ kind: "after", id: items.at(-1)!.dataset.item! }]);
  }
  const r = over.getBoundingClientRect();
  if (over.dataset.kind === "row") {
    // not inside any column (those lists would have been chosen): above or below the columns, or in the space between two columns
    if (y < r.top + EDGE) return pick([{ kind: "before", id: over.dataset.item! }]);
    if (y > r.bottom - EDGE) return pick([{ kind: "after", id: over.dataset.item! }]);
    const cols = [...over.querySelectorAll<HTMLElement>("[data-list]")].filter((c) => c.closest("[data-item]") === over);
    const near = cols.map((c) => ({ c, d: Math.min(Math.abs(c.getBoundingClientRect().left - x), Math.abs(c.getBoundingClientRect().right - x)) })).sort((p, q) => p.d - q.d)[0]?.c;
    if (!near) return null;
    const nr = near.getBoundingClientRect();
    const blocks = itemsOf(near).filter((i) => i.dataset.item !== activeId);
    const nearest = blocks.map((i) => ({ i, d: Math.abs(i.getBoundingClientRect().top + i.getBoundingClientRect().height / 2 - y) })).sort((p, q) => p.d - q.d)[0]?.i;
    return nearest ? pick([{ kind: x < nr.left + nr.width / 2 ? "left" : "right", id: nearest.dataset.item! }]) : null;
  }
  const id = over.dataset.item!;
  const zone = Math.min(56, Math.max(24, r.width * 0.25));
  // a field over the middle of a question (its choices, its answer) or of a result block of its own source (one more field)
  if (field && (over.dataset.kind === "question" || (over.dataset.kind === "result" && over.dataset.source === field.source_id))) {
    const band = r.height * 0.25;
    if (y > r.top + band && y < r.bottom - band && x > r.left + zone && x < r.right - zone) {
      const t: FieldTarget = { kind: "onto", id };
      const mark = markOf(t);
      if (mark) return { target: t, mark };
    }
  }
  const side: DropTarget[] = columnable({ type: over.dataset.kind } as Block) ? (x < r.left + zone ? [{ kind: "left", id }] : x > r.right - zone ? [{ kind: "right", id }] : []) : [];
  return pick([...side, ...vertical(over)]);
}

const xy = (e: Event | null): { x: number; y: number } | null => {
  if (!e) return null;
  const t = (e as TouchEvent).touches?.[0] ?? (e as TouchEvent).changedTouches?.[0];
  if (t) return { x: t.clientX, y: t.clientY };
  const m = e as MouseEvent;
  return typeof m.clientX === "number" ? { x: m.clientX, y: m.clientY } : null;
};

/** Wraps the sheet: drag a block by its handle; `onMove` gets the id and the place when the pointer is let go on a place that is allowed. */
export function FormDnd({ cfg, onMove, onField, children }: { cfg: FormConfig; onMove: (id: string, target: DropTarget) => void; /** A field of a source was let go at `target`. */ onField?: (f: DraggedField, target: FieldTarget) => void; children: React.ReactNode }) {
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 160, tolerance: 8 } }));
  const [active, setActive] = useState<Block | null>(null);
  const [mark, setMark] = useState<Mark | null>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const target = useRef<FieldTarget | null>(null);
  const fieldRef = useRef<DraggedField | null>(null);
  const [ghost, setGhost] = useState<string | null>(null);
  const activeId = useRef<string | null>(null);
  const cfgRef = useRef(cfg);
  useEffect(() => { cfgRef.current = cfg; });

  const refresh = useCallback(() => {
    const id = activeId.current;
    if (!id || !last.current) return;
    const f = fieldRef.current;
    const hit = hitTest(f ? withTemp(cfgRef.current, f.source_id, f.key) : cfgRef.current, id, last.current.x, last.current.y, f);
    target.current = hit?.target ?? null;
    setMark((p) => {
      const n = hit?.mark ?? null;
      return p && n && p.key === n.key && p.left === n.left && p.top === n.top && p.width === n.width && p.height === n.height ? p : n;
    });
  }, []);
  const stop = useCallback(() => { activeId.current = null; target.current = null; last.current = null; fieldRef.current = null; setActive(null); setGhost(null); setMark(null); }, []);

  // The pointer is read from the events themselves: dnd-kit's `delta` also counts what the page scrolled, so start + delta is not where the pointer is once the
  // page scrolls by itself near its edge. When it scrolls under a still pointer the place is worked out again.
  const dragging = !!active || ghost !== null;
  // The pointer is also kept in state: the ghost (a modifier of the overlay) is drawn again on every move, not one event late.
  const [, setPointer] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!dragging) return;
    const move = (e: Event) => { const p = xy(e); if (p) { last.current = p; setPointer(p); refresh(); } };
    const scroll = () => refresh();
    document.addEventListener("pointermove", move, true);
    document.addEventListener("touchmove", move, true);
    document.addEventListener("scroll", scroll, true);
    return () => { document.removeEventListener("pointermove", move, true); document.removeEventListener("touchmove", move, true); document.removeEventListener("scroll", scroll, true); };
  }, [dragging, refresh]);
  // The picture of what is dragged hangs on the pointer (dnd-kit would keep the offset of the grab inside the row, which for a wide row is far from the pointer).
  const follow: Modifier = ({ transform, draggingNodeRect }) => {
    const p = last.current;
    return p && draggingNodeRect ? { ...transform, x: p.x - 14 - draggingNodeRect.left, y: p.y - 18 - draggingNodeRect.top } : transform;
  };

  const dragStart = (e: DragStartEvent) => {
    const id = String(e.active.id);
    const fid = parseFieldId(id);
    last.current = xy(e.activatorEvent);
    if (fid) {
      // a field of a source: it is not a block yet, the sheet asks about a temporary block at its end
      fieldRef.current = { ...fid, label: String((e.active.data.current as { label?: string } | undefined)?.label ?? fid.key) };
      activeId.current = TEMP_ID;
      setGhost(fieldRef.current.label);
      refresh();
      return;
    }
    activeId.current = id;
    setActive(flat(cfgRef.current.blocks).find((f) => f.block.id === id)?.block ?? null);
    refresh();
  };
  const dragMove = () => refresh();
  const dragEnd = () => {
    const id = activeId.current;
    const t = target.current;
    const f = fieldRef.current;
    stop();
    if (f && t) onField?.(f, t);
    else if (id && t && t.kind !== "onto") onMove(id, t);
  };
  const title = active ? (active.type === "row" ? `Hàng ${childLists(active).length} cột` : active.type === "question" ? questionTitle(active as unknown as { label?: string }) : String(active.title ?? active.text ?? "") || BLOCK_NAME[active.type] || "Khối") : "";

  return (
    <DndContext sensors={sensors} onDragStart={dragStart} onDragMove={dragMove} onDragEnd={dragEnd} onDragCancel={stop}>
      {children}
      <DragOverlay dropAnimation={null} modifiers={[follow]}>{active || ghost ? <div className="w-max max-w-64 truncate rounded-lg border border-primary-border bg-card px-3 py-1.5 text-sm font-medium shadow-lg" data-testid="drag-ghost">{ghost ?? title}</div> : null}</DragOverlay>
      {mark && createPortal(
        <div aria-hidden data-testid="drop-mark" data-mark={mark.key} className={mark.shape === "line" ? "pointer-events-none fixed z-[70] rounded-full bg-primary" : "pointer-events-none fixed z-[70] rounded-xl border-2 border-dashed border-primary bg-primary/5"} style={{ left: mark.left, top: mark.top, width: mark.width, height: mark.height }} />,
        document.body,
      )}
    </DndContext>
  );
}
