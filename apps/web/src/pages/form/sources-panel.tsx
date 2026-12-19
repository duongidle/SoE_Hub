// The "Nguồn" tab of the right panel of the Design step (design module7 2.6, 7S-3): the sources of the form, each opening to its fields. A field is dragged onto the
// sheet (a new block of results, a result block of the same source, a question), or added with a double click or Enter. Only the owner adds, edits or removes a source.
import { useDraggable } from "@dnd-kit/core";
import { ChevronDown, GripVertical, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog, Modal } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { metaOf, TONE_CLS } from "./kinds";
import type { FormConfig, Question, SourceDef } from "./model";
import { questionTitle } from "./names";
import { Hint } from "./panel-parts";
import { autofillFits, choiceFits, fieldId, kindOfField, usage } from "./source-model";


function FieldRow({ s, f, type, onAdd }: { s: SourceDef; f: SourceDef["fields"][number]; type: string; onAdd: () => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: fieldId(s.id, f.key), data: { label: f.label || f.key } });
  const meta = metaOf("question", kindOfField(type));
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} role="button" aria-label={"Trường " + (f.label || f.key) + ". Kéo vào form, hoặc bấm đúp."} data-testid="source-field" data-key={f.key} data-source={s.id}
      onDoubleClick={onAdd} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onAdd(); } }}
      className={cn("flex min-h-9 cursor-grab touch-none select-none items-center gap-2 rounded-lg border border-border-soft bg-card px-2 py-1 text-sm outline-none hover:border-primary-border focus-visible:ring-2 focus-visible:ring-primary active:cursor-grabbing", isDragging && "opacity-40")}>
      <GripVertical size={14} className="shrink-0 text-faint" aria-hidden />
      <span className={cn("inline-flex size-6 shrink-0 items-center justify-center rounded-md", TONE_CLS[meta.tone])}><meta.icon size={13} aria-hidden /></span>
      <span className="min-w-0 flex-1 truncate">{f.label || f.key}</span>
    </div>
  );
}

export function SourcesPanel({ cfg, owner, types, issues, onEdit, onAdd, onRemove, onAddField }: {
  cfg: FormConfig; owner: boolean; types: Map<string, string>; issues: Set<string>;
  onEdit: (id: string) => void; onAdd: () => void; onRemove: (id: string) => void; onAddField: (sid: string, key: string) => void;
}) {
  const sources = cfg.sources ?? [];
  // A source is open until the person closes it, so a new one shows its fields at once.
  const [closed, setClosed] = useState<Set<string>>(() => new Set(sources.slice(1).map((s) => s.id)));
  const [del, setDel] = useState<SourceDef | null>(null);
  const toggle = (id: string) => setClosed((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const used = del ? usage(cfg, del.id) : { blocks: 0, questions: 0 };
  return (
    <div className="flex flex-col gap-3 px-5 py-4" data-testid="sources-panel">
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 text-sm font-semibold">Nguồn dữ liệu</h3>
        {owner && <button type="button" className="flex min-h-9 cursor-pointer items-center gap-1 text-sm font-medium text-primary hover:underline" onClick={onAdd} data-testid="source-add"><Plus size={14} aria-hidden />Thêm nguồn</button>}
      </div>
      {sources.length === 0 && <p className="m-0 rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground" data-testid="sources-empty">Chưa có nguồn dữ liệu.</p>}
      {sources.map((s) => {
        const on = !closed.has(s.id);
        return (
          <section key={s.id} className="rounded-xl border border-border-soft" data-testid="source-item" data-source={s.id}>
            <div className="flex items-center gap-1 pr-1.5">
              <button type="button" aria-expanded={on} onClick={() => toggle(s.id)} className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
                <ChevronDown size={14} aria-hidden className={cn("shrink-0 text-muted-foreground transition-transform", !on && "-rotate-90")} />
                <span className="min-w-0 flex-1 truncate text-sm font-semibold" data-testid="source-name-label">{s.name}</span>
                {issues.has(s.id) && <Badge tone="bad">Cần sửa</Badge>}
                <Badge>{s.kind === "datahub" ? "Bảng" : s.kind === "external" ? "API" : "Bài"}</Badge>
              </button>
              {owner && (
                <>
                  <button type="button" aria-label={"Sửa nguồn " + s.name} onClick={() => onEdit(s.id)} data-testid="source-edit" className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"><Pencil size={14} aria-hidden /></button>
                  <button type="button" aria-label={"Xoá nguồn " + s.name} onClick={() => setDel(s)} data-testid="source-delete" className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-bad-bg hover:text-bad"><Trash2 size={14} aria-hidden /></button>
                </>
              )}
            </div>
            {on && (
              <div className="flex flex-col gap-1.5 border-t border-border-soft p-2.5">
                {s.fields.length === 0 ? <Hint>Nguồn chưa có trường.</Hint> : s.fields.map((f) => <FieldRow key={f.key} s={s} f={f} type={types.get(s.id + ":" + f.key) ?? "text"} onAdd={() => onAddField(s.id, f.key)} />)}
              </div>
            )}
          </section>
        );
      })}
      {del && (
        <ConfirmDialog title="Xoá nguồn" confirmLabel="Xoá nguồn" onClose={() => setDel(null)} onConfirm={() => { onRemove(del.id); setDel(null); }}
          message={used.blocks + used.questions > 0 ? "Nguồn " + del.name + " đang dùng ở " + used.blocks + " khối kết quả và " + used.questions + " câu hỏi. Xoá nguồn thì các khối kết quả bị xoá, các câu hỏi quay về như thường." : "Xoá nguồn " + del.name + "?"} />
      )}
    </div>
  );
}

/** What to do with a field dropped onto a question: its choices, or the answer filled from a chosen result. Only what fits the kind of the question is offered. */
export function FieldAsk({ q, label, type, onChoice, onFill, onClose }: { q: Question; label: string; type: string; onChoice: () => void; onFill: () => void; onClose: () => void }) {
  const choice = choiceFits(q, type);
  const fill = autofillFits(q, type);
  return (
    <Modal title={"Dùng trường " + label} open onClose={onClose} maxWidth="max-w-md">
      <div className="flex flex-col gap-2" data-testid="field-ask">
        <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">Câu hỏi: {questionTitle(q)}</p>
        {choice && <button type="button" className="min-h-11 cursor-pointer rounded-xl border border-border bg-card px-4 py-2 text-left text-sm font-medium hover:border-primary hover:bg-primary-soft" onClick={onChoice} data-testid="ask-choice">Lấy làm lựa chọn</button>}
        {fill && <button type="button" className="min-h-11 cursor-pointer rounded-xl border border-border bg-card px-4 py-2 text-left text-sm font-medium hover:border-primary hover:bg-primary-soft" onClick={onFill} data-testid="ask-fill">Tự điền câu này</button>}
        {!choice && !fill && <p className="m-0 text-sm text-warn" data-testid="ask-none">Trường này không hợp với kiểu câu hỏi này.</p>}
      </div>
    </Modal>
  );
}
