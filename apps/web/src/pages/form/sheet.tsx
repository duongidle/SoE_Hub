// The form sheet of the editor (design module12 2, module7 2): each block drawn as the person filling will see it (not filled in),
// the "+" insert bar between blocks and the type picker it opens. A block moves by its handle (drag), the arrows of the chosen block, or its "•••" menu (7S-1).
import { useDraggable } from "@dnd-kit/core";
import { ArrowDown, ArrowUp, Copy, GripHorizontal, MoreHorizontal, Paperclip, Plus, Star, Trash2 } from "lucide-react";
import { createContext, useContext, useState } from "react";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { Popover } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { BLOCK_NAME, DOT_CLS, metaOf, PICKER_GROUPS, TONE_CLS } from "./kinds";
import { type Block, type DropTarget, kindLabel, type Question } from "./model";
import { NO_TITLE } from "./names";
import { ResultFace } from "./result-face";

const FAKE = "rounded-[9px] border border-border bg-card px-3 py-2 text-sm text-faint";
const TILE_CLS = "inline-flex size-8 shrink-0 items-center justify-center rounded-lg";

/** A control of a question, drawn but not usable. */
/** Whether the form has a place for the answers: without one no question is "not linked". */
export const HasTableContext = createContext(true);

function FakeInput({ q }: { q: Question }) {
  const opts = q.options ?? [];
  if (q.options_from) return <div className={FAKE}>Chọn từ nguồn dữ liệu</div>;
  switch (q.input) {
    case "long_text": return <div className={cn(FAKE, "h-20")}>{q.hint || "Nhập câu trả lời"}</div>;
    case "single_select": case "multi_select":
      return (
        <div className="flex flex-col gap-2">
          {opts.map((o, i) => <div key={o.id ?? i} className="flex items-center gap-2.5 rounded-[9px] border border-border bg-card px-3 py-2 text-sm"><span aria-hidden className={cn("size-4 shrink-0 border-2 border-faint", q.input === "single_select" ? "rounded-full" : "rounded-[4px]")} />{o.label || <span className="text-faint">(lựa chọn trống)</span>}</div>)}
        </div>
      );
    case "checkbox": return <div className="flex items-center gap-2.5 text-sm"><span aria-hidden className="size-4 rounded border border-border" />{q.hint || "Đồng ý"}</div>;
    case "rating": return <div className="flex gap-1 text-faint" aria-hidden>{[1, 2, 3, 4, 5].map((n) => <Star key={n} size={22} />)}</div>;
    case "scale": {
      const min = q.scale?.min ?? 1, max = q.scale?.max ?? 5;
      const steps = Array.from({ length: Math.max(0, Math.min(11, max - min + 1)) }, (_, i) => min + i);
      return (
        <div className="w-fit max-w-full">
          <div className="flex flex-wrap gap-2" aria-hidden>{steps.map((n) => <span key={n} className="inline-flex size-9 items-center justify-center rounded-full border border-border text-sm text-muted-foreground">{n}</span>)}</div>
          {(q.scale?.min_label || q.scale?.max_label) && <div className="mt-1 flex justify-between gap-3 text-xs text-muted-foreground"><span>{q.scale?.min_label}</span><span>{q.scale?.max_label}</span></div>}
        </div>
      );
    }
    case "attachment": return <div className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-4 text-sm text-faint"><Paperclip size={16} aria-hidden /> Chọn tệp để đính kèm</div>;
    case "date": return <div className={FAKE}>dd/mm/yyyy</div>;
    case "datetime": return <div className={FAKE}>dd/mm/yyyy hh:mm</div>;
    case "user": return <div className={FAKE}>Chọn người</div>;
    case "relation": return <div className={FAKE}>Chọn dòng liên kết</div>;
    default: return <div className={FAKE}>{q.hint || "Nhập câu trả lời"}</div>;
  }
}

/** What one block looks like on the sheet. The title text sits alone in `block-title` (the label, no star). */
function Face({ b }: { b: Block }) {
  const hasTable = useContext(HasTableContext);
  if (b.type === "question") {
    const q = b as Question;
    if ((q as { fill_self?: boolean }).fill_self) {
      return (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-soft bg-workspace px-4 py-3">
          <div className="flex items-center gap-3">
            <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground">NĐ</span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5"><span className="text-sm font-medium" data-testid="block-title">{q.label || "Người điền"}</span><span className="rounded bg-muted px-1.5 text-xs font-medium text-muted-foreground">Trường hệ thống</span></div>
              <span className="block text-xs text-muted-foreground">Tự động ghi nhận tài khoản nội bộ đang đăng nhập</span>
            </div>
          </div>
          <span className="rounded-full border border-ok-border bg-ok-bg px-2.5 py-0.5 text-xs font-medium text-ok">Tự động nhận diện</span>
        </div>
      );
    }
    return (
      <div className={cn("flex flex-col gap-1.5", q.hidden && "opacity-60")}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{kindLabel(q.input)}</span>
          {q.hidden && <span className="rounded border border-warn-border bg-warn-bg px-1.5 text-xs font-medium text-warn">Trường ẩn</span>}
          {hasTable && !q.column_id && !q.param_only && <span className="rounded bg-warn-bg px-1.5 text-xs font-medium text-warn">Chưa nối cột</span>}
          {q.param_only && <span className="rounded bg-muted px-1.5 text-xs font-medium text-muted-foreground">Chỉ để lọc</span>}
          {q.autofill && <span className="rounded bg-ai-bg px-1.5 text-xs font-medium text-ai">Tự điền</span>}
        </div>
        <p className="pr-24 text-base font-semibold leading-snug [overflow-wrap:anywhere]"><span data-testid="block-title" className={q.label ? undefined : "text-faint"}>{q.label || NO_TITLE}</span>{q.required && <span className="ml-1 font-medium text-bad" aria-label="bắt buộc">*</span>}</p>
        {q.description && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{q.description}</p>}
        <div className="mt-1.5"><FakeInput q={q} /></div>
      </div>
    );
  }
  if (b.type === "result") return <ResultFace b={b} />;
  if (b.type === "heading") return <p className="text-xl font-semibold [overflow-wrap:anywhere]" data-testid="block-title">{String(b.text ?? "") || BLOCK_NAME.heading}</p>;
  if (b.type === "text") return <p className="whitespace-pre-line text-sm text-muted-foreground [overflow-wrap:anywhere]" data-testid="block-title">{String(b.text ?? "") || BLOCK_NAME.text}</p>;
  if (b.type === "image") return b.url ? <img src={String(b.url)} alt={String(b.alt ?? "")} className="max-h-60 rounded-lg object-contain" /> : <div className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-faint" data-testid="block-title">Ảnh (chưa có địa chỉ)</div>;
  if (b.type === "divider") return <div className="py-2"><hr className="border-border" /><span className="sr-only" data-testid="block-title">Đường kẻ</span></div>;
  if (b.type === "page_break") return <div className="flex items-center gap-3 text-xs text-muted-foreground"><span className="h-px flex-1 border-t border-dashed border-border" /><span data-testid="block-title">Ngắt trang</span><span className="h-px flex-1 border-t border-dashed border-border" /></div>;
  return <div className="flex items-center gap-3"><span className="inline-flex items-center gap-2 rounded-lg border border-primary-border bg-primary-soft px-3 py-1 text-xs font-medium text-primary"><span aria-hidden className="size-2 rounded-full bg-primary" /><span data-testid="block-title">{String(b.title ?? "") || BLOCK_NAME.group}</span></span><span aria-hidden className="h-px flex-1 bg-border" /></div>;
}

const ICON_BTN = "inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-primary-soft hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:size-11";

/** A line of the "•••" menu of a block: moves that put the block beside another or into another column (design module7 7S-1). */
export interface BlockMenuItem { key: string; label: string; icon: React.ComponentType<{ size?: number; "aria-hidden"?: boolean }>; target: DropTarget; /** The block that moves when it is not the chosen one (the whole row). */ move?: string }

/**
 * One block on the sheet. The chosen one shows its tools (copy, move, "•••", delete); the handle at the top left (shown on hover, when chosen and always on a touch screen)
 * drags it. A group holds its children below its own title. `compact` is a block inside a column of a row: a narrower card, the tools float over its border.
 */
export function BlockCard({ b, selected, issue, canUp, canDown, compact, menu, onMenu, onSelect, onMove, onClone, onDelete, children }: {
  b: Block; selected: boolean; issue: boolean; canUp: boolean; canDown: boolean; compact?: boolean; menu?: BlockMenuItem[]; onMenu?: (m: BlockMenuItem) => void;
  onSelect: () => void; onMove: (d: -1 | 1) => void; onClone: () => void; onDelete: () => void; children?: React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: b.id });
  return (
    <div data-block={b.id} data-item={b.id} data-kind={b.type} data-source={b.type === "result" ? String(b.source_id ?? "") : undefined} data-testid="canvas-block" className={cn("group/card relative rounded-[14px] border transition-colors", compact ? "px-3 py-3" : "px-5 py-4", isDragging && "opacity-40", selected ? "border-primary bg-primary-soft/40 shadow-sm" : issue ? "border-bad" : "border-transparent [&:hover:not(:has([data-block]:hover))]:border-border", "[&:hover:not(:has([data-block]:hover))>[data-handle]]:opacity-100")}>
      <button type="button" ref={setNodeRef} {...attributes} {...listeners} aria-label="Kéo để đổi chỗ khối" data-testid="block-drag" data-handle
        className={cn("absolute -top-2.5 left-3 z-10 inline-flex h-5 w-8 cursor-grab touch-none items-center justify-center rounded-md border border-border bg-card text-muted-foreground shadow-xs transition-opacity hover:text-primary focus-visible:opacity-100 active:cursor-grabbing [@media(hover:none)]:h-8 [@media(hover:none)]:w-11 [@media(hover:none)]:opacity-100", selected ? "opacity-100" : "opacity-0")}>
        <GripHorizontal size={14} aria-hidden />
      </button>
      {selected && (
        <div className={cn("z-10 flex items-center gap-1 rounded-lg border border-border bg-card px-1.5 py-0.5 shadow-xs", compact ? "mb-2 ml-auto w-fit max-w-full flex-wrap justify-end" : "absolute right-3 top-2.5")} role="toolbar" aria-label="Thao tác với khối đang chọn">
          <button type="button" className={ICON_BTN} aria-label="Nhân bản" onClick={onClone} data-testid="block-clone"><Copy size={13} aria-hidden /></button>
          <button type="button" className={ICON_BTN} aria-label="Lên" disabled={!canUp} onClick={() => onMove(-1)} data-testid="block-up"><ArrowUp size={13} aria-hidden /></button>
          <button type="button" className={ICON_BTN} aria-label="Xuống" disabled={!canDown} onClick={() => onMove(1)} data-testid="block-down"><ArrowDown size={13} aria-hidden /></button>
          {menu && menu.length > 0 && (
            <Menu trigger={<button type="button" className={ICON_BTN} aria-label="Thêm thao tác" data-testid="block-more"><MoreHorizontal size={13} aria-hidden /></button>}>
              {menu.map((m) => <MenuItem key={m.key} data-testid={`block-menu-${m.key}`} onSelect={() => onMenu?.(m)}><m.icon size={14} aria-hidden />{m.label}</MenuItem>)}
            </Menu>
          )}
          <span aria-hidden className="mx-0.5 h-3.5 w-px bg-border" />
          <button type="button" className={cn(ICON_BTN, "hover:!bg-bad-bg hover:!text-bad")} aria-label="Xoá khối" onClick={onDelete} data-testid="block-delete"><Trash2 size={13} aria-hidden /></button>
        </div>
      )}
      <button type="button" className="block w-full cursor-pointer text-left" onClick={onSelect} data-testid="block-select" aria-pressed={selected}><Face b={b} /></button>
      {children}
    </div>
  );
}

/** Three columns of groups (Văn bản + Ngày, Số + Lựa chọn, Dữ liệu + Bố cục), one low row per type: about 380px high, so it fits a 800px screen without scrolling. */
const PICKER_COLUMNS = [["Văn bản", "Ngày"], ["Số", "Lựa chọn"], ["Dữ liệu", "Bố cục"]];
/** The type picker: groups by color, an icon per type. `inGroup` hides the blocks that cannot live inside a group or a column of a row. */
export function TypePicker({ trigger, onPick, inGroup }: { trigger: React.ReactNode; onPick: (type: string) => void; inGroup?: boolean }) {
  const [open, setOpen] = useState(false);
  const pick = (t: string) => { setOpen(false); onPick(t); };
  return (
    <Popover open={open} onOpenChange={setOpen} trigger={trigger} label="Chọn loại câu hỏi" width="w-[min(38rem,calc(100vw-1rem))]" className="p-3">
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-3" data-testid="type-picker">
        {PICKER_COLUMNS.map((col, ci) => (
          <div key={ci} className="flex flex-col gap-2.5">
            {col.map((title) => {
              const g = PICKER_GROUPS.find((x) => x.title === title)!;
              const items = g.items.filter((i) => !(inGroup && (i === "block:group" || i === "block:page_break")));
              if (items.length === 0) return null;
              return (
                <section key={g.title} aria-label={g.title}>
                  <h3 className="mb-0.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><span aria-hidden className={cn("size-2 rounded-full", DOT_CLS[g.tone])} />{g.title}</h3>
                  <div className="flex flex-col">
                    {items.map((i) => {
                      const block = i.startsWith("block:");
                      const key = block ? i.slice(6) : i;
                      const meta = metaOf(block ? key : "question", block ? undefined : key);
                      const Icon = meta.icon;
                      return (
                        <button key={i} type="button" onClick={() => pick(block ? key : "q:" + key)} data-testid={block ? "add-block-" + key : "add-" + key} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-1.5 py-0.5 text-left text-sm hover:bg-primary-soft sm:min-h-8">
                          <span className={cn(TILE_CLS, "size-6", TONE_CLS[meta.tone])}><Icon size={15} aria-hidden /></span>
                          <span className="min-w-0 truncate">{block ? BLOCK_NAME[key] : kindLabel(key)}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        ))}
      </div>
    </Popover>
  );
}

/**
 * The line between two blocks. The "+" shows when the mouse is over it, always on touch screens, and as soon as the keyboard reaches it.
 * Inside a group it says "Chèn câu vào nhóm": on a touch screen the last line of a group and the line after the group show one under the other,
 * and the two labels tell apart "into the group" from "after the group".
 */
export function InsertBar({ onPick, inGroup, inColumn, testid, className }: { onPick: (type: string) => void; inGroup?: boolean; /** Inside a column of a row: a shorter label, the type picker hides the group and the page break. */ inColumn?: boolean; testid: string; className?: string }) {
  return (
    <div className={cn("group/ins relative -my-1 flex h-[18px] items-center justify-center [@media(hover:none)]:my-0 [@media(hover:none)]:h-9", className)}>
      <span aria-hidden className="absolute inset-x-5 top-1/2 h-px bg-primary-border opacity-0 transition-opacity group-hover/ins:opacity-100 group-focus-within/ins:opacity-100 [@media(hover:none)]:opacity-100" />
      <TypePicker inGroup={inGroup || inColumn} onPick={onPick} trigger={
        <button type="button" aria-label={inColumn ? "Chèn câu hỏi vào cột, tại đây" : inGroup ? "Chèn câu hỏi vào nhóm, tại đây" : "Chèn câu hỏi vào đây"} data-testid={testid} className="relative z-10 inline-flex h-5 cursor-pointer items-center gap-1 rounded-full bg-primary px-2.5 text-xs font-medium text-primary-foreground opacity-0 shadow-sm transition-opacity hover:bg-primary-hover focus-visible:opacity-100 group-hover/ins:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:h-8 [@media(hover:none)]:opacity-100">
          <Plus size={12} aria-hidden />{inColumn ? "Chèn vào cột" : inGroup ? "Chèn câu vào nhóm" : "Chèn câu hỏi tại đây"}
        </button>
      } />
    </div>
  );
}
