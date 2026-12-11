import { idToPath } from "@soe/shared";
import { ChevronsDownUp, ChevronsUpDown, ExternalLink, Minus, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { checklistCount, COLORS, colorOf, noteTitle, stepFont, type ChecklistItem, type Sticky } from "./sticky-model";
import { useStickyActions } from "./use-stickies";

/** The colour dots, the font size and the fold of a note. Shared by the card on the page and the floating window. */
export function StickyTools({ note, extra }: { note: Sticky; extra?: React.ReactNode }) {
  const a = useStickyActions();
  return (
    <div className="flex flex-wrap items-center gap-1" data-testid="sticky-tools">
      <div className="flex items-center gap-0.5" role="group" aria-label="Màu note">
        {COLORS.map((c) => (
          <button key={c.value} type="button" aria-label={`Màu ${c.label}`} aria-pressed={note.color === c.value} data-testid={`sticky-color-${c.value}`} onClick={() => void a.update(note.id, { color: c.value })}
            className={cn("grid size-6 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
            <span className={cn("size-3.5 rounded-full border border-foreground/20", c.dot, note.color === c.value && "ring-2 ring-foreground/60 ring-offset-1 ring-offset-transparent")} />
          </button>
        ))}
      </div>
      <button type="button" aria-label="Chữ nhỏ hơn" data-testid="sticky-font-down" onClick={() => void a.update(note.id, { font_size: stepFont(note.font_size, -1) })} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-foreground/10"><Minus size={14} aria-hidden /></button>
      <span className="text-xs tabular-nums text-muted-foreground" aria-label="Cỡ chữ" data-testid="sticky-font">{note.font_size}</span>
      <button type="button" aria-label="Chữ to hơn" data-testid="sticky-font-up" onClick={() => void a.update(note.id, { font_size: stepFont(note.font_size, 1) })} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-foreground/10"><Plus size={14} aria-hidden /></button>
      <button type="button" aria-label="Thu gọn" data-testid="sticky-fold" onClick={() => void a.update(note.id, { collapsed: true })} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-foreground/10"><ChevronsDownUp size={14} aria-hidden /></button>
      {extra}
    </div>
  );
}

/** The text of a free note: saved when the cursor leaves it. */
function FreeText({ note }: { note: Sticky }) {
  const a = useStickyActions();
  const [text, setText] = useState(note.content);
  // The text on the server changed (saved here, or on another device): show it.
  const [seen, setSeen] = useState(note.version);
  if (seen !== note.version) { setSeen(note.version); setText(note.content); }
  return (
    <textarea value={text} onChange={(e) => setText(e.target.value)} onBlur={() => { if (text !== note.content) void a.update(note.id, { content: text }); }} aria-label="Nội dung note" data-testid="sticky-text" placeholder="Viết gì đó…"
      style={{ fontSize: note.font_size }} className="min-h-24 w-full flex-1 resize-none bg-transparent leading-snug outline-none placeholder:text-foreground/40" />
  );
}

/** What a note shows: a task (name, checklist, the start of the Description) or free text. */
export function StickyBody({ note, linkTask }: { note: Sticky; /** The link back to the task: only where the page can open it. */ linkTask?: boolean }) {
  const a = useStickyActions();
  // A tick shows at once and is dropped when the server has answered (then the server's own state shows, refused or not).
  const [pending, setPending] = useState<Record<number, boolean>>({});
  const tick = async (taskId: string, item: ChecklistItem, checked: boolean) => {
    setPending((p) => ({ ...p, [item.index]: checked }));
    await a.tick(taskId, item, checked);
    setPending((p) => { const n = { ...p }; delete n[item.index]; return n; });
  };
  if (!note.task) return <FreeText note={note} />;
  if (note.task.state === "unavailable") return <p className="text-sm" data-testid="sticky-gone">Việc này không còn xem được.</p>;
  const t = note.task;
  return (
    <div className="flex min-w-0 flex-col gap-2" style={{ fontSize: note.font_size }} data-testid="sticky-task">
      <div className="flex min-w-0 items-start gap-1">
        <span className="min-w-0 flex-1 break-words font-semibold leading-snug" data-testid="sticky-task-name">{t.name}</span>
        {linkTask && <a href={`/workhub?viec=${idToPath(t.id)}`} aria-label="Mở việc" title="Mở việc" className="mt-0.5 shrink-0 text-muted-foreground hover:text-foreground"><ExternalLink size={13} aria-hidden /></a>}
      </div>
      {t.checklist.length > 0 && (
        <ul className="flex flex-col gap-1" aria-label={`Checklist ${checklistCount(t.checklist)}`} data-testid="sticky-checklist">
          {t.checklist.map((i) => (
            <li key={i.index}>
              <label className={cn("flex min-h-7 items-start gap-2 leading-snug", !t.can_tick && "opacity-70")}>
                <input type="checkbox" className="mt-[0.2em] size-4 shrink-0" checked={pending[i.index] ?? i.checked} disabled={!t.can_tick} data-testid="sticky-tick" onChange={(e) => void tick(t.id, i, e.target.checked)} />
                <span className={cn("min-w-0 break-words", (pending[i.index] ?? i.checked) && "line-through opacity-60")}>{i.text}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {t.description_excerpt && <p className="line-clamp-4 whitespace-pre-line text-[0.85em] opacity-75" data-testid="sticky-excerpt">{t.description_excerpt}</p>}
    </div>
  );
}

/** A note as a card on the Sticky screen. The top bar folds the note to one line when double-clicked. */
export function StickyCard({ note, floating, onFloat, onUnfloat }: { note: Sticky; floating: boolean; onFloat?: () => void; onUnfloat: () => void }) {
  const a = useStickyActions();
  const [sure, setSure] = useState(false);
  const c = colorOf(note.color);
  return (
    <article className={cn("flex min-w-0 flex-col rounded-card border text-foreground shadow-card", c.box)} data-testid="sticky-note" data-color={note.color} data-collapsed={note.collapsed} data-floating={floating}>
      <div className="flex min-h-9 cursor-default select-none items-center gap-1 px-3" onDoubleClick={() => void a.update(note.id, { collapsed: !note.collapsed })} data-testid="sticky-bar" title="Nhấp đúp để thu gọn">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold" data-testid="sticky-title">{noteTitle(note)}</span>
        {note.task?.state === "ok" && note.task.checklist.length > 0 && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{checklistCount(note.task.checklist)}</span>}
        {note.collapsed && <button type="button" aria-label="Mở rộng" data-testid="sticky-unfold" onClick={() => void a.update(note.id, { collapsed: false })} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-foreground/10"><ChevronsUpDown size={14} aria-hidden /></button>}
      </div>
      {!note.collapsed && (
        <>
          <div className="flex min-h-36 flex-col gap-2 px-3 pb-2">
            {floating ? <p className="text-sm text-muted-foreground" data-testid="sticky-floating-hint">Đang nổi ở cửa sổ riêng.</p> : <StickyBody note={note} linkTask />}
          </div>
          <div className="flex flex-wrap items-center gap-1 border-t border-foreground/10 px-2 py-1">
            <StickyTools note={note} extra={<span className="ml-auto flex items-center gap-1">
              {floating
                ? <button type="button" onClick={onUnfloat} data-testid="sticky-unfloat" className="rounded-md px-2 py-1 text-xs hover:bg-foreground/10">Đưa về</button>
                : onFloat && <button type="button" onClick={onFloat} data-testid="sticky-float" className="rounded-md px-2 py-1 text-xs hover:bg-foreground/10">Nổi</button>}
              {sure
                ? <><button type="button" onClick={() => { setSure(false); void a.remove(note.id); }} data-testid="sticky-delete-ok" className="rounded-md px-2 py-1 text-xs font-medium text-bad hover:bg-foreground/10">Xoá hẳn</button><button type="button" onClick={() => setSure(false)} className="rounded-md px-2 py-1 text-xs hover:bg-foreground/10">Giữ</button></>
                : <button type="button" aria-label="Xoá note" data-testid="sticky-delete" onClick={() => setSure(true)} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-foreground/10"><Trash2 size={14} aria-hidden /></button>}
            </span>} />
          </div>
        </>
      )}
    </article>
  );
}
