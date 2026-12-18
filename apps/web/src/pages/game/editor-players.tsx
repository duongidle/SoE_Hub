// "Ai được chơi" of a game (design module14 14.1): Nội bộ or Công khai, and for a public game the boxes of the door: the nickname (always), the four
// standard boxes and up to three the owner names, each on or off and required or not, in the order dragged. The choice lives in the config of the game
// (`cfg.game.access`, `cfg.game.fields`), saved with the draft. All seven rows are kept here while the editor is open, so going back to Nội bộ and again
// to Công khai loses nothing.
import { closestCenter, DndContext, type DragEndEvent, KeyboardSensor, PointerSensor, TouchSensor, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Lock } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Input, Modal } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { FormConfig } from "@/pages/form/model";
import { ACCESS_CHOICES, type Access, EXTRA_LABEL_MAX, type FieldKey, fieldsFrom, isExtra, labelOf, moveRow, type Row, rowProblems, rowsFrom } from "./players";

export const accessOf = (cfg: FormConfig): Access => (cfg.game?.access === "public" ? "public" : "internal");
const withDoor = (cfg: FormConfig, access: Access, rows: Row[]): FormConfig => ({ ...cfg, game: { ...cfg.game, access, fields: fieldsFrom(rows) } });

function BoxRow({ row, n, problem, onChange }: { row: Row; n: number; problem: string | undefined; onChange: (r: Row) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: row.key });
  const name = isExtra(row.key) ? row.label.trim() || `Ô tự đặt ${n}` : labelOf(row);
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn("flex flex-col gap-1 rounded-xl border bg-card p-2", problem ? "border-bad" : "border-border-soft", isDragging && "relative z-10 shadow-md")} data-testid={`box-${row.key}`} data-on={row.on ? "1" : "0"}>
      <div className="flex items-center gap-2">
        <button type="button" className="grid size-8 shrink-0 cursor-grab place-items-center rounded-lg text-muted-foreground hover:bg-muted active:cursor-grabbing sm:size-7" {...attributes} {...listeners} aria-label={`Kéo ${name} để đổi thứ tự`} data-testid={`box-grip-${row.key}`}><GripVertical size={16} aria-hidden /></button>
        <Switch className="!min-h-0 !py-0" checked={row.on} onChange={(on) => onChange({ ...row, on, required: on ? row.required : false })} ariaLabel={`Bật ${name}`} testid={`box-on-${row.key}`} />
        {isExtra(row.key) ? (
          <Input value={row.label} maxLength={EXTRA_LABEL_MAX + 20} placeholder={`Ô tự đặt ${n}`} aria-label={`Tên ô tự đặt ${n}`} aria-invalid={!!problem} className="min-w-0 flex-1" onChange={(e) => onChange({ ...row, label: e.target.value })} data-testid={`box-name-${row.key}`} />
        ) : (
          <span className={cn("min-w-0 flex-1 truncate text-sm font-medium", !row.on && "text-muted-foreground")}>{name}</span>
        )}
        <label className={cn("flex shrink-0 items-center gap-1.5 text-sm", !row.on && "opacity-50")}>
          <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={row.required} disabled={!row.on} onChange={(e) => onChange({ ...row, required: e.target.checked })} data-testid={`box-required-${row.key}`} />
          Bắt buộc
        </label>
      </div>
      {problem && <p role="alert" className="pl-10 text-xs text-bad" data-testid={`box-problem-${row.key}`}>{problem}</p>}
    </li>
  );
}

/** Kept mounted by the editor (`open` only shows it) so the rows that are off keep their place and their name. `flagged`: boxes a publish error names. */
export function PlayersDialog({ open, cfg, onChange, onClose, flagged }: { open: boolean; cfg: FormConfig; onChange: (c: FormConfig) => void; onClose: () => void; flagged: FieldKey[] }) {
  const [rows, setRows] = useState<Row[]>(() => rowsFrom(cfg.game?.fields));
  const access = accessOf(cfg);
  const latest = useRef(cfg);
  useEffect(() => { latest.current = cfg; });
  const problems = access === "public" ? rowProblems(rows) : {};
  const shown = (k: FieldKey) => problems[k] ?? (flagged.includes(k) ? "Tên ô chưa dùng được." : undefined);
  const commit = (next: Row[], a: Access = access) => { setRows(next); onChange(withDoor(latest.current, a, next)); };
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const dragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    commit(moveRow(rows, rows.findIndex((r) => r.key === e.active.id), rows.findIndex((r) => r.key === e.over!.id)));
  };
  let extraN = 0;
  return (
    <Modal title="Ai được chơi" open={open} onClose={onClose} maxWidth="max-w-xl">
      <div className="flex flex-col gap-5" data-testid="players-dialog">
        <Segmented label="Ai được chơi" role="radio" value={access} items={ACCESS_CHOICES.map((c) => ({ value: c.value, label: c.label, testid: `access-${c.value}` }))} onChange={(a) => commit(rows, a)} />
        {access === "public" && (
          <section aria-label="Thông tin người chơi" className="flex flex-col gap-2" data-testid="players-fields">
            <h3 className="text-sm font-semibold">Thông tin người chơi</h3>
            <div className="flex items-center gap-2 rounded-xl border border-border-soft bg-muted/40 p-2" data-testid="box-nickname">
              <span className="grid size-8 shrink-0 place-items-center text-muted-foreground sm:size-7" aria-hidden><Lock size={14} /></span>
              <span className="min-w-0 flex-1 text-sm font-medium">Biệt danh</span>
              <span className="shrink-0 text-xs text-muted-foreground">Luôn có</span>
            </div>
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={dragEnd}>
              <SortableContext items={rows.map((r) => r.key)} strategy={verticalListSortingStrategy}>
                <ul className="flex flex-col gap-2">
                  {rows.map((r, i) => <BoxRow key={r.key} row={r} n={isExtra(r.key) ? ++extraN : 0} problem={shown(r.key)} onChange={(x) => commit(rows.map((y, j) => (j === i ? x : y)))} />)}
                </ul>
              </SortableContext>
            </DndContext>
          </section>
        )}
      </div>
    </Modal>
  );
}
