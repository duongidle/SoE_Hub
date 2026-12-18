// A row of columns on the form sheet (design module7 7S-1): the columns side by side, a bar between two columns that changes their ratio
// (drag it to one of three steps, or press the left and right arrows on it), a plain line between three. Below 768px the columns stack.
import { useDraggable } from "@dnd-kit/core";
import { ArrowDown, ArrowUp, Copy, GripHorizontal, MoreHorizontal, Trash2 } from "lucide-react";
import { type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { cn } from "@/lib/utils";
import { type Block, ratioOf, RATIO_STEPS, type RowRatio, rowColumns } from "./model";

const BAR = "14px";
const SHARE: Record<RowRatio, [number, number]> = { "1-2": [1, 2], "1-1": [1, 1], "2-1": [2, 1] };
const NAME: Record<RowRatio, string> = { "1-2": "một phần ba, hai phần ba", "1-1": "đều nhau", "2-1": "hai phần ba, một phần ba" };

/** The grid of a row on the sheet: the columns with a bar between each two. */
export const editorTemplate = (n: number, ratio: RowRatio): string => {
  const w = n === 2 ? SHARE[ratio] : Array<number>(n).fill(1);
  return w.map((f) => `minmax(0,${f}fr)`).join(` ${BAR} `);
};

function RatioBar({ rowId, ratio, onRatio }: { rowId: string; ratio: RowRatio; onRatio: (r: RowRatio) => void }) {
  const idx = RATIO_STEPS.indexOf(ratio);
  const set = (i: number) => { const r = RATIO_STEPS[Math.max(0, Math.min(RATIO_STEPS.length - 1, i))]!; if (r !== ratio) onRatio(r); };
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.closest<HTMLElement>("[data-item]")?.getBoundingClientRect();
    if (!box) return;
    e.preventDefault();
    const bar = e.currentTarget;
    bar.setPointerCapture(e.pointerId);
    let cur = ratio;
    const move = (m: PointerEvent) => {
      const f = (m.clientX - box.left) / box.width;
      const steps = [1 / 3, 1 / 2, 2 / 3];
      const i = steps.reduce((best, s, k) => (Math.abs(s - f) < Math.abs(steps[best]! - f) ? k : best), 0);
      const r = RATIO_STEPS[i]!;
      if (r !== cur) { cur = r; onRatio(r); }
    };
    const up = () => { bar.removeEventListener("pointermove", move); bar.removeEventListener("pointerup", up); bar.removeEventListener("pointercancel", up); };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", up);
    bar.addEventListener("pointercancel", up);
  };
  const key = (e: ReactKeyboardEvent) => {
    if (e.key === "ArrowLeft") { e.preventDefault(); set(idx - 1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); set(idx + 1); }
  };
  return (
    <div role="separator" aria-orientation="vertical" aria-label="Tỉ lệ hai cột" aria-valuemin={0} aria-valuemax={RATIO_STEPS.length - 1} aria-valuenow={idx} aria-valuetext={NAME[ratio]} tabIndex={0}
      data-testid="row-ratio" data-ratio={ratio} data-row-of={rowId} onPointerDown={down} onKeyDown={key}
      className="group/bar relative hidden cursor-col-resize touch-none self-stretch outline-none md:block">
      <span aria-hidden className="absolute inset-y-1 left-1/2 w-px -translate-x-1/2 border-l border-dashed border-border transition-colors group-hover/bar:border-primary group-focus-visible/bar:border-primary group-focus-visible/bar:border-solid" />
      <span aria-hidden className="absolute left-1/2 top-1/2 h-8 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-border transition-colors group-hover/bar:bg-primary group-focus-visible/bar:bg-primary" />
    </div>
  );
}

/** The handle of a whole row (shown when the mouse is over the row): drags it, and opens its menu (up, down, copy, delete). */
function RowHandle({ drag, onUp, onDown, onClone, onDelete }: { drag: ReturnType<typeof useDraggable>; onUp: (() => void) | null; onDown: (() => void) | null; onClone: () => void; onDelete: () => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = drag;
  const BTN = "inline-flex h-5 cursor-pointer items-center justify-center text-muted-foreground hover:text-primary [@media(hover:none)]:h-8 [@media(hover:none)]:w-9";
  return (
    <div data-handle className={cn("absolute -top-2 right-3 z-20 flex items-center rounded-md border border-border bg-card shadow-xs transition-opacity focus-within:opacity-100 has-[[data-state=open]]:opacity-100 [@media(hover:none)]:opacity-100", isDragging ? "opacity-100" : "opacity-0")}>
      <button type="button" ref={setNodeRef} {...attributes} {...listeners} aria-label="Kéo để đổi chỗ cả hàng" data-testid="row-drag" className={cn(BTN, "w-8 cursor-grab touch-none active:cursor-grabbing")}><GripHorizontal size={14} aria-hidden /></button>
      <span aria-hidden className="h-3 w-px bg-border" />
      <Menu trigger={<button type="button" aria-label="Thao tác với cả hàng" data-testid="row-more" className={cn(BTN, "w-6")}><MoreHorizontal size={14} aria-hidden /></button>}>
        <MenuItem data-testid="row-menu-up" disabled={!onUp} onSelect={() => onUp?.()}><ArrowUp size={14} aria-hidden />Đưa cả hàng lên</MenuItem>
        <MenuItem data-testid="row-menu-down" disabled={!onDown} onSelect={() => onDown?.()}><ArrowDown size={14} aria-hidden />Đưa cả hàng xuống</MenuItem>
        <MenuItem data-testid="row-menu-clone" onSelect={onClone}><Copy size={14} aria-hidden />Nhân bản cả hàng</MenuItem>
        <MenuItem data-testid="row-menu-delete" onSelect={onDelete}><Trash2 size={14} aria-hidden />Xoá cả hàng</MenuItem>
      </Menu>
    </div>
  );
}

/** `list(blocks, columnId)` draws one column (its blocks with the "+" lines); `onRatio` is the editor's `change(setRatio(...))`; the rest act on the whole row. */
export function EditorRow({ row, list, onRatio, onUp, onDown, onClone, onDelete }: {
  row: Block; list: (blocks: Block[], columnId: string) => React.ReactNode; onRatio: (id: string, r: RowRatio) => void;
  onUp: (() => void) | null; onDown: (() => void) | null; onClone: () => void; onDelete: () => void;
}) {
  const cols = rowColumns(row);
  const ratio = cols.length === 2 ? ratioOf(row) : "1-1";
  const drag = useDraggable({ id: row.id });
  return (
    <div data-item={row.id} data-kind="row" data-testid="canvas-row" data-columns={cols.length} data-ratio={ratio} className={cn("relative py-2 [&:hover>[data-handle]]:opacity-100", drag.isDragging && "opacity-40")}>
      <RowHandle drag={drag} onUp={onUp} onDown={onDown} onClone={onClone} onDelete={onDelete} />
      <div className="grid grid-cols-1 items-start gap-y-2 md:[grid-template-columns:var(--cols)]" style={{ ["--cols" as string]: editorTemplate(cols.length, ratio) }}>
      {cols.flatMap((c, i) => [
        ...(i > 0 ? [cols.length === 2 ? <RatioBar key={`bar${i}`} rowId={row.id} ratio={ratio} onRatio={(r) => onRatio(row.id, r)} /> : <div key={`bar${i}`} aria-hidden className="hidden self-stretch md:block"><span className="mx-auto my-1 block h-[calc(100%-8px)] w-px border-l border-dashed border-border" /></div>] : []),
        <div key={c.id} data-list={c.id} data-column={c.id} className={cn("flex min-w-0 flex-col rounded-xl", "[&>[data-item]]:min-w-0")}>{list(c.blocks, c.id)}</div>,
      ])}
      </div>
    </div>
  );
}
