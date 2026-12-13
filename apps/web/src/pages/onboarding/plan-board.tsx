import { closestCorners, DndContext, KeyboardSensor, MouseSensor, TouchSensor, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Ellipsis, Plus } from "lucide-react";
import { useState } from "react";
import { Button, Field, Input, Modal, Select } from "@/components/ui/form";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { cn } from "@/lib/utils";
import type { FormBrief } from "../form/model";
import { FormPick } from "./plan-form-parts";
import { KIND_LABEL, WEEKDAY_LABEL, issueAt, type Item, type Stage } from "./common";
import { moveItem, newKey } from "./plan-board-move";

export { newKey };

export const REPEAT_LABEL: Record<string, string> = { once: "Một lần", daily_workdays: "Mỗi ngày làm việc (T2-T7)", weekly: "Mỗi tuần" };
const REPEAT_SHORT: Record<string, string> = { once: "", daily_workdays: "mỗi ngày", weekly: "mỗi tuần" };
const WEEKDAY_SHORT = ["", "T2", "T3", "T4", "T5", "T6", "T7", "CN"];
/** The dot of a card: the kind of the task (the legend is in the side column). */
export const KIND_DOT: Record<string, string> = { on_job: "bg-ok-dot", self_study: "bg-faint", session: "bg-primary", session_cs: "bg-primary", session_sale: "bg-primary", review_1_1: "bg-ai", test: "bg-warn-dot", mockup: "bg-ai", off: "bg-faint", other: "bg-faint" };

function Card({ it, onOpen, dragDisabled }: { it: Item; onOpen: () => void; dragDisabled: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: it._k!, disabled: dragDisabled });
  const when = [it.repeat === "daily_workdays" ? "" : WEEKDAY_SHORT[it.weekday], REPEAT_SHORT[it.repeat], it.due_time ? it.due_time.slice(0, 5) : ""].filter(Boolean).join(" · ");
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn("list-none", isDragging && "opacity-50")} data-testid="ed-item">
      <button type="button" {...attributes} {...listeners} onClick={onOpen} className="flex w-full flex-col gap-1.5 rounded-xl border border-border bg-card p-3 text-left shadow-card transition-colors hover:border-primary-border focus-visible:outline-2 focus-visible:outline-primary">
        <span className="flex items-start gap-2">
          <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", KIND_DOT[it.kind] ?? "bg-faint")} />
          <span className={cn("min-w-0 flex-1 text-[13px] font-medium leading-snug [overflow-wrap:anywhere]", !it.name && "text-muted-foreground")}>{it.name || "Việc chưa đặt tên"}</span>
        </span>
        <span className="flex flex-wrap items-center gap-x-2 pl-4 text-xs text-muted-foreground">
          <span>{KIND_LABEL[it.kind] ?? it.kind}</span>
          {when && <span className="num">{when}</span>}
          {it.form_id && <span>có form</span>}
        </span>
        {it.need_form && !it.form_id && <span className="pl-4 text-xs text-warn" data-testid="need-form">Chọn hoặc tạo form của bạn.</span>}
      </button>
    </li>
  );
}

function Column({ id, children }: { id: string; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return <ul ref={setNodeRef} className={cn("flex min-h-16 flex-1 flex-col gap-2 rounded-xl p-0", isOver && "bg-primary-soft/50")}>{children}</ul>;
}

/** One task of a plan opened from its card: every field of the task (name, kind, repeat, day, week, deadline, reminder, link, form) and Xoá việc. */
function ItemDialog({ it, weekNo, weeks, onChange, onMove, onDelete, onClose, forms, reload, onNewForm, err, base, readOnly }: {
  it: Item; weekNo: number; weeks: { no: number; name: string }[]; onChange: (p: Partial<Item>) => void; onMove: (toNo: number) => void; onDelete: () => void; onClose: () => void;
  forms: FormBrief[]; reload: () => void; onNewForm: (cb: (f: FormBrief) => void) => void; err: unknown; base: string; readOnly: boolean;
}) {
  return (
    <Modal title="Việc trong lộ trình" open onClose={onClose}>
      <fieldset disabled={readOnly} className="flex flex-col gap-3" data-testid="ed-item-dialog">
        <Field label="Tên công việc" required error={issueAt(err, `${base}.name`)}><Input autoFocus value={it.name} onChange={(e) => onChange({ name: e.target.value })} data-testid="ed-item-name" /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Loại"><Select value={it.kind} onChange={(e) => onChange({ kind: e.target.value })}>{Object.entries(KIND_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          <Field label="Tuần"><Select value={weekNo} onChange={(e) => onMove(Number(e.target.value))}>{weeks.map((w) => <option key={w.no} value={w.no}>Tuần {w.no}: {w.name}</option>)}</Select></Field>
          <Field label="Lặp"><Select value={it.repeat} onChange={(e) => onChange({ repeat: e.target.value })}>{Object.entries(REPEAT_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          {it.repeat !== "daily_workdays" ? <Field label="Thứ"><Select value={it.weekday} onChange={(e) => onChange({ weekday: Number(e.target.value) })}>{WEEKDAY_LABEL.slice(1).map((l, i) => <option key={l} value={i + 1}>{l}</option>)}</Select></Field> : <span />}
          {it.repeat !== "once" && <Field label="Lặp tới tuần" error={issueAt(err, `${base}.until_week_no`)}><Input type="number" min={1} value={it.until_week_no ?? ""} onChange={(e) => onChange({ until_week_no: e.target.value === "" ? null : Number(e.target.value) })} /></Field>}
          <Field label="Hạn trong ngày" error={issueAt(err, `${base}.due_time`)}><Input type="time" value={(it.due_time ?? "").slice(0, 5)} onChange={(e) => onChange({ due_time: e.target.value || null })} /></Field>
          <Field label="Nhắc trước (phút)" error={issueAt(err, `${base}.remind_before_min`)}><Input type="number" min={0} value={it.remind_before_min ?? ""} onChange={(e) => onChange({ remind_before_min: e.target.value === "" ? null : Number(e.target.value) })} /></Field>
          <Field label="Link" error={issueAt(err, `${base}.link`)}><Input value={it.link ?? ""} onChange={(e) => onChange({ link: e.target.value })} /></Field>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <FormPick value={it.form_id} onChange={(v) => onChange({ form_id: v, need_form: false })} forms={forms} reload={reload} onNew={() => onNewForm((f) => onChange({ form_id: f.id, need_form: false }))} />
          {it.need_form && !it.form_id && <span className="text-sm text-warn">Chọn hoặc tạo form của bạn.</span>}
          {it.form_id && <label className="flex min-h-9 items-center gap-1 text-sm"><input type="checkbox" checked={!!it.share_table} onChange={(e) => onChange({ share_table: e.target.checked })} />Chia sẻ bảng cho nhân sự</label>}
        </div>
        {issueAt(err, `${base}.form_id`) && <p role="alert" className="text-xs text-bad">{issueAt(err, `${base}.form_id`)}</p>}
      </fieldset>
      <div className="mt-4 flex justify-between gap-2">
        <Button variant="ghost" className="text-bad" disabled={readOnly} onClick={onDelete} data-testid="ed-item-delete">Xoá việc</Button>
        <Button onClick={onClose} data-testid="ed-item-done">Xong</Button>
      </div>
    </Modal>
  );
}

/** The plan as a board: one column per week of the chosen stage, one card per task. Cards drag to another week or place; a click opens the whole task. */
export function PlanBoard({ stages, setStages, si, forms, reload, onNewForm, err, readOnly }: {
  stages: Stage[]; setStages: (f: (s: Stage[]) => Stage[]) => void; si: number; forms: FormBrief[]; reload: () => void; onNewForm: (cb: (f: FormBrief) => void) => void; err: unknown; readOnly: boolean;
}) {
  const stage = stages[si];
  const [open, setOpen] = useState<string | null>(null);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  if (!stage) return null;
  const offset = stages.slice(0, si).reduce((n, s) => n + s.weeks.length, 0);
  const allWeeks = stages.flatMap((s, i) => s.weeks.map((w, wi) => ({ si: i, wi, w })));
  const setWeek = (wi: number, f: (w: Stage["weeks"][number]) => Stage["weeks"][number]) => setStages((a) => a.map((s, i) => (i === si ? { ...s, weeks: s.weeks.map((w, j) => (j === wi ? f(w) : w)) } : s)));
  const addItem = (wi: number) => {
    const k = newKey();
    setWeek(wi, (w) => ({ ...w, items: [...w.items, { _k: k, name: "", kind: "other", weekday: 1, repeat: "once", share_table: false }] }));
    setOpen(k);
  };
  const end = (e: DragEndEvent) => {
    if (!e.over) return;
    const key = String(e.active.id);
    const overId = String(e.over.id);
    if (overId === key) return;
    if (overId.startsWith("col:")) { const wi = Number(overId.slice(4)); setStages((a) => moveItem(a, key, si, wi, a[si]!.weeks[wi]!.items.length)); return; }
    setStages((a) => {
      for (let wi = 0; wi < a[si]!.weeks.length; wi++) {
        const ii = a[si]!.weeks[wi]!.items.findIndex((x) => x._k === overId);
        if (ii >= 0) return moveItem(a, key, si, wi, ii);
      }
      return a;
    });
  };
  // The card that is open: where it lives now.
  let cur: { si: number; wi: number; ii: number } | null = null;
  stages.forEach((s, i) => s.weeks.forEach((w, wi) => w.items.forEach((x, ii) => { if (x._k === open) cur = { si: i, wi, ii }; })));
  const c = cur as { si: number; wi: number; ii: number } | null;
  const curItem = c ? stages[c.si]!.weeks[c.wi]!.items[c.ii]! : null;
  const curNo = c ? stages.slice(0, c.si).reduce((n, s) => n + s.weeks.length, 0) + c.wi + 1 : 0;
  const patch = (p: Partial<Item>) => c && setStages((a) => a.map((s, i) => (i === c.si ? { ...s, weeks: s.weeks.map((w, j) => (j === c.wi ? { ...w, items: w.items.map((x, k) => (k === c.ii ? { ...x, ...p } : x)) } : w)) } : s)));
  const close = () => {
    if (c && curItem && !curItem.name.trim() && !curItem.id) setStages((a) => a.map((s, i) => (i === c.si ? { ...s, weeks: s.weeks.map((w, j) => (j === c.wi ? { ...w, items: w.items.filter((_, k) => k !== c.ii) } : w)) } : s)));
    setOpen(null);
  };
  const moveTo = (no: number) => {
    const t = allWeeks[no - 1];
    if (!t || !c || !curItem) return;
    if (t.si === c.si && t.wi === c.wi) return;
    setStages((a) => {
      const without = a.map((s, i) => (i === c.si ? { ...s, weeks: s.weeks.map((w, j) => (j === c.wi ? { ...w, items: w.items.filter((_, k) => k !== c.ii) } : w)) } : s));
      return without.map((s, i) => (i === t.si ? { ...s, weeks: s.weeks.map((w, j) => (j === t.wi ? { ...w, items: [...w.items, curItem] } : w)) } : s));
    });
  };
  return (
    <div data-testid="ed-board">
      <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={end}>
        <div className="flex gap-3 overflow-x-auto pb-3">
          {stage.weeks.map((w, wi) => (
            <section key={wi} className={cn("flex min-w-[236px] flex-1 basis-0 flex-col gap-2 rounded-2xl bg-muted/50 p-2.5", w.is_break && "opacity-80")} data-testid="ed-week" aria-label={`Tuần ${offset + wi + 1}`}>
              <div className="flex items-center gap-1">
                <span className="num shrink-0 pl-1 text-xs font-semibold text-muted-foreground">T{offset + wi + 1}</span>
                <Input className="h-8 min-h-8 flex-1 border-transparent bg-transparent px-1.5 text-[13px] font-semibold hover:border-border focus:bg-card" aria-label={`Tên tuần ${offset + wi + 1}`} value={w.name} onChange={(e) => setWeek(wi, (x) => ({ ...x, name: e.target.value }))} disabled={readOnly} data-testid="ed-week-name" />
                {!readOnly && (
                  <Menu trigger={<Button variant="ghost" className="!px-1.5" aria-label={`Thao tác tuần ${offset + wi + 1}`}><Ellipsis size={16} aria-hidden /></Button>}>
                    <MenuItem onSelect={() => setWeek(wi, (x) => ({ ...x, is_break: !x.is_break }))}>{w.is_break ? "Bỏ đánh dấu tuần nghỉ" : "Đánh dấu tuần nghỉ"}</MenuItem>
                    <MenuItem danger onSelect={() => setStages((a) => a.map((s, i) => (i === si ? { ...s, weeks: s.weeks.filter((_, j) => j !== wi) } : s)))}>Xoá tuần</MenuItem>
                  </Menu>
                )}
              </div>
              <Input className="h-8 min-h-8 border-transparent bg-transparent px-1.5 text-xs text-muted-foreground hover:border-border focus:bg-card" aria-label={`Mục tiêu tuần ${offset + wi + 1}`} placeholder={w.is_break ? "Tuần nghỉ" : "Mục tiêu của tuần"} value={w.goal ?? ""} onChange={(e) => setWeek(wi, (x) => ({ ...x, goal: e.target.value }))} disabled={readOnly} />
              <SortableContext items={w.items.map((x) => x._k!)} strategy={verticalListSortingStrategy}>
                <Column id={`col:${wi}`}>{w.items.map((it) => <Card key={it._k} it={it} dragDisabled={readOnly} onOpen={() => setOpen(it._k!)} />)}</Column>
              </SortableContext>
              {!readOnly && <Button variant="ghost" className="justify-start text-muted-foreground" onClick={() => addItem(wi)} data-testid="ed-add-item"><Plus size={14} aria-hidden />Thêm việc</Button>}
            </section>
          ))}
          {!readOnly && (
            <button type="button" onClick={() => setStages((a) => a.map((s, i) => (i === si ? { ...s, weeks: [...s.weeks, { name: `Tuần ${a.reduce((n, x) => n + x.weeks.length, 0) + 1}`, is_break: false, items: [] }] } : s)))} className="flex h-12 w-[200px] shrink-0 items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border text-[13px] text-muted-foreground hover:border-primary-border hover:text-primary" data-testid="ed-add-week">
              <Plus size={14} aria-hidden />Thêm tuần
            </button>
          )}
        </div>
      </DndContext>
      {curItem && c && (
        <ItemDialog it={curItem} weekNo={curNo} weeks={allWeeks.map((x, i) => ({ no: i + 1, name: x.w.name }))} onChange={patch} onMove={moveTo} onClose={close} readOnly={readOnly}
          onDelete={() => { setStages((a) => a.map((s, i) => (i === c.si ? { ...s, weeks: s.weeks.map((w, j) => (j === c.wi ? { ...w, items: w.items.filter((_, k) => k !== c.ii) } : w)) } : s))); setOpen(null); }}
          forms={forms} reload={reload} onNewForm={onNewForm} err={err} base={`structure.stages.${c.si}.weeks.${c.wi}.items.${c.ii}`} />
      )}
    </div>
  );
}
