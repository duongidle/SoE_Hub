import { BubbleMenu, EditorContent, useEditor, type Editor, type JSONContent } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import { Bold, Code, Copy, Download, GripVertical, Italic, Link2, MessageSquarePlus, MoveDown, MoveUp, Strikethrough, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Latest, useLatest } from "./latest";
import { Button, Input, Modal } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { buildExtensions, type CtxRef, type EditorCtx } from "./extensions";
import { isDriveLink } from "@/lib/google";
import { pasteDriveLink } from "./drive-paste";
import { looksLikeMarkdown, markdownToHtml, toMarkdown } from "./markdown";

type Ask = "image" | "card" | "link" | null;

export interface NotionOptions {
  content: unknown;
  editable: boolean;
  ctx?: Omit<EditorCtx, "request" | "onComment">;
  /** The comment button of the selection bar; given the editor. */
  onComment?: (editor: Editor) => void;
  attributes: Record<string, string>;
  onUpdate?: (editor: Editor) => void;
  onBlur?: () => void;
  /** The editor is rebuilt when one of these changes. */
  deps?: unknown[];
}

export interface NotionView { ctxRef: CtxRef; ask: Ask; setAsk: (a: Ask) => void; /** Set by the view: opens the file picker. */ openFile: Latest<(() => void) | null>; canComment: boolean }

/** The shared editor of Workhub and Knowledge (design module10 3.2): blocks, "/" menu, checklists, toggles, callouts, tables, code, mentions, markdown in and out. */
export function useNotionEditor(o: NotionOptions): { editor: Editor | null; view: NotionView } {
  const [ask, setAsk] = useState<Ask>(null);
  const [openFile] = useState(() => new Latest<(() => void) | null>(null));
  const [editorBox] = useState(() => new Latest<Editor | null>(null));
  const ctxBox = useLatest<EditorCtx>({
    ...o.ctx,
    request: (k) => { if (k === "file") openFile.current?.(); else setAsk(k); },
    onComment: o.onComment ? () => { const e = editorBox.current; if (e) o.onComment?.(e); } : undefined,
  });
  const cb = useLatest(o);
  const editor = useEditor(
    {
      extensions: buildExtensions(ctxBox),
      content: (o.content as JSONContent | null) ?? "",
      editable: o.editable,
      onUpdate: () => { const e = editorBox.current; if (e) cb.current.onUpdate?.(e); },
      onBlur: () => cb.current.onBlur?.(),
      editorProps: {
        attributes: o.attributes,
        handlePaste: (view, event) => {
          const dt = event.clipboardData;
          if (!dt || !view.editable || dt.getData("text/html")) return false;
          const text = dt.getData("text/plain");
          if (isDriveLink(text) && editorBox.current) { void pasteDriveLink(editorBox.current, text.trim()); return true; }
          if (!looksLikeMarkdown(text)) return false;
          editorBox.current?.chain().focus().insertContent(markdownToHtml(text)).run();
          return true;
        },
        handleClick: (_v, _p, event) => {
          const task = (event.target as HTMLElement | null)?.closest?.("[data-type=taskMention]")?.getAttribute("data-id");
          if (task) { window.open(`/workhub?viec=${encodeURIComponent(task)}`, "_blank", "noopener"); return true; }
          const id = (event.target as HTMLElement | null)?.closest?.("[data-comment-anchor]")?.getAttribute("data-comment-anchor");
          if (id) ctxBox.current.onAnchorClick?.(id);
          return false;
        },
      },
    },
    o.deps ?? [],
  );
  useEffect(() => editorBox.set(editor), [editor, editorBox]);
  return { editor, view: { ctxRef: ctxBox, ask, setAsk, openFile, canComment: !!o.onComment } };
}

// ---- address dialog ----------------------------------------------------------------------------------------------------------------------------

const safeUrl = (u: string): boolean => /^https?:\/\/\S+$/i.test(u);
const TITLES: Record<Exclude<Ask, null>, string> = { image: "Chèn ảnh", card: "Chèn link thẻ", link: "Gắn link" };

function UrlDialog({ editor, kind, onClose }: { editor: Editor; kind: Exclude<Ask, null>; onClose: () => void }) {
  const [url, setUrl] = useState(kind === "link" ? ((editor.getAttributes("link").href as string | undefined) ?? "") : "");
  const [title, setTitle] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const apply = () => {
    const u = url.trim();
    if (kind === "link" && !u) { editor.chain().focus().extendMarkRange("link").unsetLink().run(); onClose(); return; }
    if (!safeUrl(u)) { setErr("Địa chỉ phải bắt đầu bằng http:// hoặc https://"); return; }
    const c = editor.chain().focus();
    if (kind === "image") c.setImage({ src: u }).run();
    else if (kind === "card") c.insertContent({ type: "linkCard", attrs: { href: u, title: title.trim() } }).run();
    else c.extendMarkRange("link").setLink({ href: u }).run();
    onClose();
  };
  return (
    <Modal title={TITLES[kind]} open onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); apply(); }}>
        <Input autoFocus aria-label="Địa chỉ" placeholder="https://..." value={url} onChange={(e) => { setUrl(e.target.value); setErr(null); }} aria-invalid={!!err} />
        {kind === "card" && <Input aria-label="Tiêu đề thẻ" placeholder="Tiêu đề (không bắt buộc)" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />}
        {err && <span role="alert" className="text-xs text-bad">{err}</span>}
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Đóng</Button><Button type="submit">{kind === "link" ? "Gắn" : "Chèn"}</Button></div>
      </form>
    </Modal>
  );
}

// ---- block handle ------------------------------------------------------------------------------------------------------------------------------

/** Swaps the top-level block at `pos` with its neighbour. */
export function moveBlock(editor: Editor, pos: number, dir: -1 | 1): boolean {
  const { state } = editor;
  const kids: { size: number; pos: number }[] = [];
  state.doc.forEach((n, p) => kids.push({ size: n.nodeSize, pos: p }));
  const i = kids.findIndex((k) => k.pos === pos);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= kids.length) return false;
  const me = state.doc.nodeAt(pos);
  if (!me) return false;
  const tr = state.tr.delete(pos, pos + me.nodeSize);
  tr.insert(dir === -1 ? kids[j]!.pos : pos + kids[j]!.size, me);
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

/** Starts dragging the block at `pos`: ProseMirror moves the selected block where it is dropped. */
function beginBlockDrag(editor: Editor, pos: number, e: React.DragEvent): void {
  const { view } = editor;
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
  view.dragging = { slice: view.state.selection.content(), move: true };
  e.dataTransfer.effectAllowed = "copyMove";
  e.dataTransfer.setData("text/plain", "");
  const dom = view.nodeDOM(pos);
  if (dom instanceof HTMLElement) e.dataTransfer.setDragImage(dom, 0, 0);
}

function BlockHandle({ editor, wrap }: { editor: Editor; wrap: React.RefObject<HTMLDivElement | null> }) {
  const [at, setAt] = useState<{ pos: number; top: number } | null>(null);
  const [menu, setMenu] = useState(false);
  const place = (pos: number) => {
    const dom = editor.view.nodeDOM(pos) as HTMLElement | null;
    const w = wrap.current;
    if (!dom || !w || !(dom instanceof HTMLElement)) return;
    setAt({ pos, top: dom.getBoundingClientRect().top - w.getBoundingClientRect().top + 2 });
  };
  const blockAt = (inside: number): number | null => {
    const $p = editor.state.doc.resolve(Math.min(inside, editor.state.doc.content.size));
    return $p.depth >= 1 ? $p.before(1) : $p.nodeAfter ? $p.pos : null;
  };
  useEffect(() => {
    const w = wrap.current;
    if (!w) return;
    const move = (e: MouseEvent) => {
      if (menu) return;
      const r = editor.view.dom.getBoundingClientRect();
      const hit = editor.view.posAtCoords({ left: r.left + 12, top: e.clientY });
      if (!hit) return;
      const p = blockAt(hit.inside >= 0 ? hit.inside : hit.pos);
      if (p !== null) place(p);
    };
    const sel = () => { if (!menu && editor.isFocused) { const p = blockAt(editor.state.selection.from); if (p !== null) place(p); } };
    w.addEventListener("mousemove", move);
    editor.on("selectionUpdate", sel);
    editor.on("focus", sel);
    return () => { w.removeEventListener("mousemove", move); editor.off("selectionUpdate", sel); editor.off("focus", sel); };
  }, [editor, wrap, menu]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest("[data-block-menu]")) setMenu(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);
  if (!at || at.pos > editor.state.doc.content.size) return null;
  const node = editor.state.doc.nodeAt(at.pos);
  if (!node) return null;
  const run = (f: () => void) => { f(); setMenu(false); };
  const item = "flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-primary-soft sm:min-h-8";
  return (
    <div className="absolute left-0 z-10" style={{ top: at.top }} data-block-menu data-testid="block-handle">
      <button
        type="button"
        draggable
        aria-label="Khối: kéo để đổi chỗ, bấm để mở menu"
        title="Kéo để đổi chỗ, bấm để mở menu"
        className="grid h-7 w-5 cursor-grab place-items-center rounded text-faint hover:bg-muted hover:text-foreground"
        onClick={() => setMenu((m) => !m)}
        onDragStart={(e) => beginBlockDrag(editor, at.pos, e)}
      ><GripVertical size={14} aria-hidden /></button>
      {menu && (
        <div role="menu" aria-label="Khối" className="absolute left-5 top-0 z-20 w-40 rounded-[10px] border border-border bg-card p-1 shadow-lg">
          <button type="button" role="menuitem" className={item} onClick={() => run(() => moveBlock(editor, at.pos, -1))}><MoveUp size={14} aria-hidden />Lên trên</button>
          <button type="button" role="menuitem" className={item} onClick={() => run(() => moveBlock(editor, at.pos, 1))}><MoveDown size={14} aria-hidden />Xuống dưới</button>
          <button type="button" role="menuitem" className={item} onClick={() => run(() => editor.chain().insertContentAt(at.pos + node.nodeSize, node.toJSON()).run())}><Copy size={14} aria-hidden />Nhân đôi</button>
          <button type="button" role="menuitem" className={cn(item, "text-bad")} onClick={() => run(() => editor.chain().deleteRange({ from: at.pos, to: at.pos + node.nodeSize }).run())}><Trash2 size={14} aria-hidden />Xoá khối</button>
        </div>
      )}
    </div>
  );
}

// ---- markdown menu -----------------------------------------------------------------------------------------------------------------------------

/** "Xuất markdown" downloads the text as a .md file; "Nhập markdown" reads a .md file and puts it at the caret. */
export function MarkdownButtons({ editor, name, className }: { editor: Editor; name: string; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const exportMd = () => {
    const blob = new Blob([toMarkdown(editor.getJSON())], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${name.replace(/[^\p{L}\p{N}_-]+/gu, "-") || "noi-dung"}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const importMd = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 1_000_000) { notify.error("File markdown quá lớn."); return; }
    editor.chain().focus().insertContent(markdownToHtml(await f.text())).run();
  };
  return (
    <>
      <button type="button" className={className} aria-label="Xuất markdown" title="Xuất markdown" onClick={exportMd}><Download size={14} aria-hidden /></button>
      <button type="button" className={className} aria-label="Nhập markdown" title="Nhập markdown" onClick={() => input.current?.click()}><Upload size={14} aria-hidden /></button>
      <input ref={input} type="file" accept=".md,.markdown,text/markdown,text/plain" hidden onChange={(e) => { void importMd(e.target.files?.[0]); e.target.value = ""; }} data-testid="markdown-input" />
    </>
  );
}

// ---- the view ----------------------------------------------------------------------------------------------------------------------------------

const bubbleBtn = "grid size-9 place-items-center rounded-md text-foreground hover:bg-primary-soft aria-pressed:bg-primary-soft aria-pressed:text-primary sm:size-8";

/** The page of the editor: handle, selection bar, hints while empty, the address dialog and the file picker. No border: the caller draws the card. */
export function NotionEditorView({ editor, view, hints, className }: { editor: Editor | null; view: NotionView; hints?: string[]; className?: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const { openFile } = view;
  useEffect(() => { openFile.set(() => picker.current?.click()); return () => openFile.set(null); }, [openFile]);
  if (!editor) return null;
  const editable = editor.isEditable;
  const pickFile = async (f: File | undefined) => {
    const attach = view.ctxRef.current.attachFile;
    if (!f || !attach) return;
    try {
      const r = await attach(f);
      editor.chain().focus().insertContent({ type: "fileBlock", attrs: { fileId: r.id, filename: r.filename, size: r.size_bytes } }).run();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Không tải được file.");
    }
  };
  return (
    <div ref={wrap} className={cn("relative", className)}>
      {(editable || view.canComment) && (
        <BubbleMenu
          editor={editor}
          tippyOptions={{ duration: 100, maxWidth: "calc(100vw - 16px)", placement: "top" }}
          shouldShow={({ editor: e, state }) => (e.isEditable || view.canComment) && !state.selection.empty && !(state.selection as { node?: unknown }).node && !e.isActive("codeBlock")}
        >
          <div role="toolbar" aria-label={editable ? "Định dạng chữ đã chọn" : "Chữ đã chọn"} className="flex max-w-[calc(100vw-16px)] flex-wrap items-center gap-0.5 rounded-[10px] border border-border bg-card p-1 shadow-lg" data-testid="bubble-menu" onMouseDown={(e) => e.preventDefault()}>
            {editable && (
              <>
                <button type="button" className={bubbleBtn} aria-pressed={editor.isActive("bold")} aria-label="In đậm" onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={15} aria-hidden /></button>
                <button type="button" className={bubbleBtn} aria-pressed={editor.isActive("italic")} aria-label="In nghiêng" onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={15} aria-hidden /></button>
                <button type="button" className={bubbleBtn} aria-pressed={editor.isActive("strike")} aria-label="Gạch ngang" onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough size={15} aria-hidden /></button>
                <button type="button" className={bubbleBtn} aria-pressed={editor.isActive("code")} aria-label="Code" onClick={() => editor.chain().focus().toggleCode().run()}><Code size={15} aria-hidden /></button>
                <button type="button" className={bubbleBtn} aria-pressed={editor.isActive("link")} aria-label="Gắn link" onClick={() => view.setAsk("link")}><Link2 size={15} aria-hidden /></button>
              </>
            )}
            {view.canComment && <button type="button" className={bubbleBtn} aria-label="Bình luận về đoạn này" data-testid="bubble-comment" onClick={() => view.ctxRef.current.onComment?.()}><MessageSquarePlus size={15} aria-hidden /></button>}
          </div>
        </BubbleMenu>
      )}
      {editable && <BlockHandle editor={editor} wrap={wrap} />}
      <div className={cn(editable && "pl-5")}><EditorContent editor={editor} /></div>
      {editable && editor.isEmpty && hints && hints.length > 0 && (
        <div aria-hidden className={cn("pointer-events-none absolute top-0 left-5 right-3 px-3 py-2 text-sm text-faint")} data-testid="editor-hints">
          {hints.map((h) => <p key={h} className="leading-[1.7]">{h}</p>)}
        </div>
      )}
      {view.ask && <UrlDialog editor={editor} kind={view.ask} onClose={() => view.setAsk(null)} />}
      <input ref={picker} type="file" hidden onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ""; }} data-testid="editor-file-input" />
    </div>
  );
}
