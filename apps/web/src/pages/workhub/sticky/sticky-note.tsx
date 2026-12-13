import { idToPath } from "@soe/shared";
import { ChevronsDownUp, ChevronsUpDown, Minus, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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

const SAVE_AFTER_MS = 800;

/**
 * Text typed freely into a note: the whole text of a free note, or the "Ghi chú riêng" of a note tied to a task (design 9.6; kept in the note, only its owner reads it).
 * Saved a moment after the last key and when the cursor leaves; a text the server refused stays on screen, with a line saying so, and goes again with the next key or blur.
 */
function NoteText({ note, testid, label, placeholder, className }: { note: Sticky; testid: string; label: string; placeholder: string; className?: string }) {
  const a = useStickyActions();
  const [text, setText] = useState(note.content);
  const [failed, setFailed] = useState(false);
  const saved = useRef(note.content); // what the server holds, as far as this note knows
  const latest = useRef(text);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const save = async () => {
    clearTimeout(timer.current);
    const sent = latest.current;
    if (sent === saved.current) return;
    const ok = await a.update(note.id, { content: sent });
    if (ok) saved.current = sent;
    setFailed(!ok);
  };
  const saveRef = useRef(save);
  useEffect(() => { saveRef.current = save; });
  // The text on the server changed (saved on another device): show it, unless something typed here is not saved yet.
  useEffect(() => {
    if (latest.current !== saved.current) return;
    saved.current = note.content;
    if (note.content !== latest.current) { latest.current = note.content; setText(note.content); }
  }, [note.version, note.content]);
  // Leaving the screen with an unsaved text: send it.
  useEffect(() => () => { void saveRef.current(); }, []);
  return (
    <div className="flex min-h-0 w-full flex-1 flex-col gap-1">
      <textarea value={text} maxLength={5000}
        onChange={(e) => { latest.current = e.target.value; setText(e.target.value); clearTimeout(timer.current); timer.current = setTimeout(() => void saveRef.current(), SAVE_AFTER_MS); }}
        onBlur={() => void save()} aria-label={label} data-testid={testid} placeholder={placeholder}
        style={{ fontSize: note.font_size }} className={cn("min-h-24 w-full flex-1 resize-none bg-transparent leading-snug outline-none placeholder:text-foreground/40", className)} />
      {failed && <p className="text-xs text-bad" role="status" data-testid="sticky-save-failed">Chưa lưu được, chữ vẫn còn đây. Sẽ lưu lại khi bạn gõ tiếp.</p>}
    </div>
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
  if (!note.task) return <NoteText note={note} testid="sticky-text" label="Nội dung note" placeholder="Viết gì đó…" />;
  if (note.task.state === "unavailable") return <p className="text-sm" data-testid="sticky-gone">Việc này không còn xem được.</p>;
  const t = note.task;
  return (
    <div className="flex min-w-0 flex-col gap-2" style={{ fontSize: note.font_size }} data-testid="sticky-task">
      {!linkTask && <div className="flex min-w-0 items-start gap-1"><span className="min-w-0 flex-1 break-words font-semibold leading-snug" data-testid="sticky-task-name">{t.name}</span></div>}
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
      <div className="flex min-h-20 flex-1 flex-col border-t border-foreground/10 pt-1">
        <NoteText note={note} testid="sticky-private" label="Ghi chú riêng" placeholder="Ghi chú riêng (chỉ bạn thấy)…" className="!min-h-16" />
      </div>
    </div>
  );
}

/** A note as a card on the Sticky screen. The top bar folds the note to one line when double-clicked. */
export function StickyCard({ note, floating, onFloat, onUnfloat }: { note: Sticky; floating: boolean; onFloat?: () => void; onUnfloat: () => void }) {
  const a = useStickyActions();
  const [sure, setSure] = useState(false);
  const c = colorOf(note.color);
  return (
    <article className={cn("flex min-w-0 flex-col overflow-hidden rounded-2xl border text-foreground shadow-sm", c.box)} data-testid="sticky-note" data-color={note.color} data-collapsed={note.collapsed} data-floating={floating}>
      <div className={cn("flex min-h-[34px] cursor-default select-none items-center gap-1 px-3", c.head)} onDoubleClick={() => void a.update(note.id, { collapsed: !note.collapsed })} data-testid="sticky-bar" title="Nhấp đúp để thu gọn">
        <span className="min-w-0 flex-1 truncate text-xs font-semibold" data-testid="sticky-title">{noteTitle(note)}</span>
        {note.task?.state === "ok" && note.task.checklist.length > 0 && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{checklistCount(note.task.checklist)}</span>}
        {note.task?.state === "ok" && <a href={`/workhub?viec=${idToPath(note.task.id)}`} aria-label="Mở việc" className="shrink-0 text-xs text-muted-foreground hover:text-foreground">Mở việc</a>}
        {note.collapsed && <button type="button" aria-label="Mở rộng" data-testid="sticky-unfold" onClick={() => void a.update(note.id, { collapsed: false })} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-foreground/10"><ChevronsUpDown size={14} aria-hidden /></button>}
      </div>
      {!note.collapsed && (
        <>
          <div className="flex min-h-[110px] flex-col gap-2 px-3 py-2.5">
            {floating ? <p className="text-sm text-muted-foreground" data-testid="sticky-floating-hint">Đang nổi ở cửa sổ riêng.</p> : <StickyBody note={note} linkTask />}
          </div>
          <div className="flex flex-wrap items-center gap-1 border-t border-foreground/10 px-2 py-1.5">
            <StickyTools note={note} extra={<span className="ml-auto flex items-center gap-1">
              {floating
                ? <button type="button" onClick={onUnfloat} data-testid="sticky-unfloat" className="rounded-md px-2 py-1 text-xs hover:bg-foreground/10">Đưa về</button>
                : onFloat && <button type="button" onClick={onFloat} data-testid="sticky-float" className="rounded-md px-2 py-1 text-xs hover:bg-foreground/10">Cửa sổ nổi</button>}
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
