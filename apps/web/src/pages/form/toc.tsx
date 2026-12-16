// The "Mục lục" tab of the right panel of the Design step (V1.2-F, mockup form-sidebar): every block with the icon of its kind and
// marks (not linked to a column, required, hidden, has logic); the head counts the questions and those not linked yet.
import { EyeOff, GitBranch } from "lucide-react";
import { cn } from "@/lib/utils";
import { BLOCK_NAME, metaOf } from "./kinds";
import { type Block, type FormConfig, flat, type Question } from "./model";

/** Questions that still need a column: no `column_id`, the form has a table, and the server does not skip them (same rule as `checkPublish`). */
export function unlinkedIds(cfg: FormConfig, tableId: string | null, disabled: string[]): Set<string> {
  if (!tableId) return new Set();
  const off = new Set(disabled);
  return new Set(flat(cfg.blocks).map((f) => f.block).filter((b): b is Question => b.type === "question" && !(b as Question).column_id && !off.has(b.id)).map((b) => b.id));
}

const hasLogic = (b: Block) => !!b.show_if || Object.keys((b as Question).reveal ?? {}).length > 0;
export const Dot = ({ className, title }: { className?: string; title?: string }) => <span title={title} aria-hidden={!title} className={cn("inline-block size-1.5 shrink-0 rounded-full bg-warn-dot", className)} />;

function blockText(b: Block): string {
  if (b.type === "question") return (b as Question).label || "(chưa có tiêu đề)";
  if (b.type === "group") return String(b.title ?? "") || BLOCK_NAME.group!;
  if (b.type === "heading" || b.type === "text") return String(b.text ?? "") || BLOCK_NAME[b.type]!;
  return BLOCK_NAME[b.type] ?? b.type;
}

export function FormToc({ cfg, numbers, selected, unlinked, onJump }: { cfg: FormConfig; numbers: Map<string, number>; selected: string | null; unlinked: Set<string>; onJump: (id: string) => void }) {
  const all = flat(cfg.blocks);
  return (
    <nav aria-label="Mục lục câu hỏi" data-testid="block-bar">
      <div className="flex items-center gap-2 px-5 pb-2 pt-3.5 text-xs text-muted-foreground" data-testid="toc-summary">
        <span className="tabular-nums">{numbers.size} câu</span>
        {unlinked.size > 0 && <><span aria-hidden>·</span><span className="flex items-center gap-1.5 text-warn"><Dot />{unlinked.size} chưa nối cột</span></>}
      </div>
      {all.length === 0 && <p className="px-5 py-1 text-xs text-muted-foreground">Chưa có câu nào.</p>}
      <ol className="flex flex-col px-3 pb-4">
        {all.map((f) => {
          const b = f.block;
          const q = b as Question;
          const meta = metaOf(b.type, q.input);
          const isQ = b.type === "question";
          const marks = isQ && (
            <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
              {unlinked.has(b.id) && <Dot title="Chưa nối cột" />}
              {q.hidden && <span title="Trường ẩn"><EyeOff size={14} aria-label="Trường ẩn" /></span>}
              {hasLogic(b) && <span title="Có logic"><GitBranch size={14} aria-label="Có logic" /></span>}
              {q.required && <span className="text-bad" title="Bắt buộc" aria-label="Bắt buộc">*</span>}
            </span>
          );
          return (
            <li key={b.id}>
              <button type="button" onClick={() => onJump(b.id)} aria-current={selected === b.id ? "true" : undefined} data-testid="toc-item"
                className={cn("flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-[9px] py-1.5 pr-2 text-left text-[13px] sm:min-h-9", f.parent ? "pl-7" : "pl-2", selected === b.id ? "bg-primary-soft font-medium text-primary" : "text-foreground hover:bg-muted", b.type === "group" && "font-semibold")}>
                <span className={cn("w-5 shrink-0 text-right text-xs tabular-nums", selected === b.id ? "text-primary" : "text-muted-foreground")}>{isQ ? `${numbers.get(b.id)}.` : ""}</span>
                <span className={cn("flex shrink-0", selected === b.id ? "text-primary" : "text-muted-foreground")}><meta.icon size={14} aria-hidden /></span>
                <span className="min-w-0 flex-1 truncate">{blockText(b)}</span>
                {marks}
              </button>
            </li>
          );
        })}
      </ol>
      {numbers.size > 0 && (
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 border-t border-border-soft px-5 pb-4 pt-3 text-xs text-muted-foreground" aria-label="Chú thích">
          <span className="flex items-center gap-1"><Dot />Chưa nối cột</span>
          <span className="flex items-center gap-1"><EyeOff size={14} aria-hidden />Trường ẩn</span>
          <span className="flex items-center gap-1"><GitBranch size={14} aria-hidden />Có logic</span>
          <span className="flex items-center gap-1"><span className="text-bad" aria-hidden>*</span>Bắt buộc</span>
        </div>
      )}
    </nav>
  );
}
