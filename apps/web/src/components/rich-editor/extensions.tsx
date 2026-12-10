import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import Image from "@tiptap/extension-image";
import Link2 from "@tiptap/extension-link";
import Mention from "@tiptap/extension-mention";
import Table from "@tiptap/extension-table";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import TableRow from "@tiptap/extension-table-row";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { Extension, Mark, mergeAttributes, Node, NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type Editor, type Extensions, type NodeViewProps } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion from "@tiptap/suggestion";
import { common, createLowlight } from "lowlight";
import { AtSign, CheckSquare, ChevronRight, Code2, FileUp, Heading1, Heading2, Heading3, ImageIcon, Info, Link2 as LinkIcon, List, ListOrdered, Minus, Paperclip, Pilcrow, Quote, SquareArrowOutUpRight, Table2, ToggleRight } from "lucide-react";
import type { MenuItem } from "./suggest";
import { suggestionRender } from "./suggest";

/** What the editor needs from the screen around it. Every part is optional: Knowledge has no tasks to name, a read-only view needs nothing. */
export interface EditorCtx {
  searchPeople?: (q: string) => Promise<{ id: string; label: string }[]>;
  searchTasks?: (q: string) => Promise<{ id: string; label: string }[]>;
  /** Uploads a file and attaches it to the object; resolves what the file block shows. */
  attachFile?: (file: File) => Promise<{ id: string; filename: string; size_bytes: number }>;
  downloadFile?: (fileId: string) => Promise<void>;
  /** Selecting text and pressing the comment button. */
  onComment?: () => void;
  onAnchorClick?: (id: string) => void;
  /** Set by the editor itself: asks for a link or image address, or a file. */
  request?: (kind: "image" | "card" | "file") => void;
}
export type CtxRef = { readonly current: EditorCtx };

const lowlight = createLowlight(common);

// ---- nodes and marks ---------------------------------------------------------------------------------------------------------------------------

/** A tinted block (a note to the reader). */
export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,
  parseHTML: () => [{ tag: "div[data-callout]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes({ "data-callout": "", class: "callout" }, HTMLAttributes), 0],
});

function ToggleView({ node, updateAttributes }: NodeViewProps) {
  const open = node.attrs.open !== false;
  return (
    <NodeViewWrapper className="toggle" data-open={open ? "true" : "false"} data-toggle="">
      <button type="button" contentEditable={false} className="toggle-btn" aria-expanded={open} aria-label={open ? "Gập" : "Mở"} onClick={() => updateAttributes({ open: !open })}><ChevronRight size={16} aria-hidden /></button>
      <NodeViewContent className="toggle-body" />
    </NodeViewWrapper>
  );
}

/** A block that folds: the first line is the title, the rest hides when it is closed. */
export const Toggle = Node.create({
  name: "toggle",
  group: "block",
  content: "block+",
  defining: true,
  addAttributes: () => ({ open: { default: true, parseHTML: (el) => el.getAttribute("data-open") !== "false", renderHTML: (a) => ({ "data-open": a.open === false ? "false" : "true" }) } }),
  parseHTML: () => [{ tag: "div[data-toggle]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes({ "data-toggle": "" }, HTMLAttributes), 0],
  addNodeView: () => ReactNodeViewRenderer(ToggleView),
});

const hostOf = (href: string): string => {
  try { return new URL(href).hostname || href; } catch { return href; }
};

/** A link shown as a card: its title and its host. */
export const LinkCard = Node.create({
  name: "linkCard",
  group: "block",
  atom: true,
  draggable: true,
  priority: 1000,
  addAttributes: () => ({ href: { default: "" }, title: { default: "" } }),
  parseHTML: () => [{ tag: "a[data-link-card]", getAttrs: (el) => ({ href: (el as HTMLElement).getAttribute("href") ?? "", title: (el as HTMLElement).getAttribute("data-title") ?? "" }) }],
  renderHTML: ({ node }) => [
    "a",
    { "data-link-card": "", class: "link-card", href: node.attrs.href, "data-title": node.attrs.title, target: "_blank", rel: "noopener noreferrer nofollow" },
    ["span", { class: "link-card-title" }, node.attrs.title || hostOf(String(node.attrs.href))],
    ["span", { class: "link-card-host" }, hostOf(String(node.attrs.href))],
  ],
});

function FileView({ node, extension }: NodeViewProps) {
  const ctx = (extension.options as { ctx: CtxRef }).ctx;
  const size = Number(node.attrs.size ?? 0);
  const sizeText = size >= 1_048_576 ? `${(size / 1_048_576).toFixed(1)} MB` : size >= 1024 ? `${Math.round(size / 1024)} KB` : size ? `${size} B` : "";
  return (
    <NodeViewWrapper className="file-block" data-file-block="">
      <button type="button" contentEditable={false} className="file-block-btn" aria-label={`Tải về ${node.attrs.filename}`} onClick={() => void ctx.current.downloadFile?.(String(node.attrs.fileId))}>
        <Paperclip size={14} aria-hidden className="shrink-0" /><span className="min-w-0 truncate">{String(node.attrs.filename)}</span>{sizeText && <span className="shrink-0 text-xs text-muted-foreground">{sizeText}</span>}
      </button>
    </NodeViewWrapper>
  );
}

/** A file of the object, named in the text; clicking downloads it. */
export const FileBlock = Node.create<{ ctx: CtxRef }>({
  name: "fileBlock",
  group: "block",
  atom: true,
  draggable: true,
  addOptions: () => ({ ctx: { current: {} } }),
  addAttributes: () => ({
    fileId: { default: "", parseHTML: (el) => el.getAttribute("data-file-id") ?? "", renderHTML: (a) => ({ "data-file-id": a.fileId }) },
    filename: { default: "", parseHTML: (el) => el.getAttribute("data-filename") ?? "", renderHTML: (a) => ({ "data-filename": a.filename }) },
    size: { default: 0, parseHTML: (el) => Number(el.getAttribute("data-size") ?? 0), renderHTML: (a) => ({ "data-size": String(a.size) }) },
  }),
  parseHTML: () => [{ tag: "div[data-file-block]" }],
  renderHTML: ({ node, HTMLAttributes }) => ["div", mergeAttributes({ "data-file-block": "" }, HTMLAttributes), String(node.attrs.filename)],
  addNodeView() { return ReactNodeViewRenderer(FileView); },
});

/** A piece of text a comment hangs on (design 6). Marks may overlap, so several comments can share words. */
export const CommentAnchor = Mark.create({
  name: "commentAnchor",
  excludes: "",
  inclusive: false,
  addAttributes: () => ({ id: { default: null, parseHTML: (el) => el.getAttribute("data-comment-anchor"), renderHTML: (a) => ({ "data-comment-anchor": a.id }) } }),
  parseHTML: () => [{ tag: "span[data-comment-anchor]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", mergeAttributes({ class: "comment-anchor" }, HTMLAttributes), 0],
});

/** Takes the mark with this id off every piece of text that has it. */
export function removeAnchor(editor: Editor, id: string): void {
  const { state } = editor;
  const type = state.schema.marks.commentAnchor;
  if (!type) return;
  const tr = state.tr;
  state.doc.descendants((node, pos) => {
    if (!node.isText) return;
    const m = node.marks.find((x) => x.type === type && x.attrs.id === id);
    if (m) tr.removeMark(pos, pos + node.nodeSize, m);
  });
  if (tr.docChanged) editor.view.dispatch(tr);
}

// ---- the "/" menu ------------------------------------------------------------------------------------------------------------------------------

const plain = (s: string): string => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/đ/g, "d").toLowerCase();
const ic = (I: typeof Pilcrow) => <I size={16} />;

interface Slash extends MenuItem { words: string; needs?: keyof EditorCtx; run: (e: Editor, ctx: EditorCtx) => void }

const SLASH: Slash[] = [
  { key: "p", title: "Đoạn văn", words: "doan van text paragraph", icon: ic(Pilcrow), run: (e) => e.chain().focus().setParagraph().run() },
  { key: "h1", title: "Tiêu đề 1", words: "tieu de heading h1", icon: ic(Heading1), run: (e) => e.chain().focus().setHeading({ level: 1 }).run() },
  { key: "h2", title: "Tiêu đề 2", words: "tieu de heading h2", icon: ic(Heading2), run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
  { key: "h3", title: "Tiêu đề 3", words: "tieu de heading h3", icon: ic(Heading3), run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
  { key: "ul", title: "Danh sách chấm", words: "danh sach cham bullet list", icon: ic(List), run: (e) => e.chain().focus().toggleBulletList().run() },
  { key: "ol", title: "Danh sách số", words: "danh sach so number ordered", icon: ic(ListOrdered), run: (e) => e.chain().focus().toggleOrderedList().run() },
  { key: "task", title: "Checklist", hint: "Danh sách có ô tick", words: "checklist viec tick todo task", icon: ic(CheckSquare), run: (e) => e.chain().focus().toggleTaskList().run() },
  { key: "toggle", title: "Toggle", hint: "Khối gập lại được", words: "toggle gap collapse", icon: ic(ToggleRight), run: (e) => e.chain().focus().toggleWrap("toggle").run() },
  { key: "quote", title: "Trích dẫn", words: "trich dan quote", icon: ic(Quote), run: (e) => e.chain().focus().toggleBlockquote().run() },
  { key: "callout", title: "Callout", hint: "Khối nổi để lưu ý", words: "callout luu y note", icon: ic(Info), run: (e) => e.chain().focus().toggleWrap("callout").run() },
  { key: "hr", title: "Đường kẻ", words: "duong ke divider hr", icon: ic(Minus), run: (e) => e.chain().focus().setHorizontalRule().run() },
  { key: "table", title: "Bảng", words: "bang table", icon: ic(Table2), run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { key: "code", title: "Khối code", hint: "Tô màu cú pháp", words: "code khoi", icon: ic(Code2), run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { key: "image", title: "Ảnh", hint: "Dán địa chỉ ảnh", words: "anh image hinh", icon: ic(ImageIcon), run: (_e, c) => c.request?.("image") },
  { key: "file", title: "File", hint: "Tải file lên và đính vào việc", words: "file tep dinh kem upload", icon: ic(FileUp), needs: "attachFile", run: (_e, c) => c.request?.("file") },
  { key: "card", title: "Link thẻ", hint: "Link hiện như một thẻ", words: "link the card url", icon: ic(LinkIcon), run: (_e, c) => c.request?.("card") },
  { key: "mention", title: "Nhắc người", hint: "@tên", words: "nhac nguoi mention at", icon: ic(AtSign), needs: "searchPeople", run: (e) => e.chain().focus().insertContent("@").run() },
  { key: "tref", title: "Nhắc việc", hint: "[[tên việc]]", words: "nhac viec task link", icon: ic(SquareArrowOutUpRight), needs: "searchTasks", run: (e) => e.chain().focus().insertContent("[[").run() },
];

/** The blocks the "/" menu offers for a query (accents ignored), only those the screen supports. */
export function slashItems(query: string, ctx: EditorCtx): Slash[] {
  const q = plain(query.trim());
  return SLASH.filter((s) => (!s.needs || ctx[s.needs]) && (!q || plain(s.title).includes(q) || s.words.includes(q)));
}

const SlashMenu = (ctx: CtxRef) =>
  Extension.create({
    name: "slashMenu",
    addProseMirrorPlugins() {
      return [
        Suggestion<Slash, Slash>({
          editor: this.editor,
          char: "/",
          pluginKey: new PluginKey("slashMenu"),
          allowSpaces: false,
          startOfLine: false,
          items: ({ query }) => slashItems(query, ctx.current),
          command: ({ editor, range, props }) => {
            editor.chain().focus().deleteRange(range).run();
            props.run(editor, ctx.current);
          },
          render: suggestionRender as never,
        }),
      ];
    },
  });

// ---- "@" people and "[[" tasks ----------------------------------------------------------------------------------------------------------------

function mentionExtension(name: "mention" | "taskMention", char: string, search: (ctx: EditorCtx) => ((q: string) => Promise<{ id: string; label: string }[]>) | undefined, ctx: CtxRef) {
  return Mention.extend({
    name,
    renderText: ({ node }) => (name === "mention" ? `@${node.attrs.label ?? node.attrs.id}` : `[[${node.attrs.label ?? node.attrs.id}]]`),
  }).configure({
    HTMLAttributes: { class: name === "mention" ? "mention" : "mention task-mention" },
    renderLabel: ({ node }) => (name === "mention" ? `@${node.attrs.label ?? node.attrs.id}` : String(node.attrs.label ?? node.attrs.id)),
    suggestion: {
      char,
      pluginKey: new PluginKey(name + "Suggest"),
      items: async ({ query }: { query: string }) => {
        const f = search(ctx.current);
        if (!f) return [];
        const found = await f(query);
        return found.slice(0, 8).map((p) => ({ key: p.id, title: p.label, id: p.id, label: p.label }));
      },
      render: suggestionRender as never,
    },
  });
}

// ---- the whole set ------------------------------------------------------------------------------------------------------------------------------

/** The extensions of the shared editor (design module10 3.2). `ctx` carries the screen's parts; without it the set still reads and shows every block. */
export function buildExtensions(ctx: CtxRef = { current: {} }): Extensions {
  return [
    StarterKit.configure({ heading: { levels: [1, 2, 3] }, codeBlock: false }),
    CodeBlockLowlight.configure({ lowlight, defaultLanguage: null }),
    Link2.configure({ openOnClick: false, autolink: true }),
    Image,
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    TaskList,
    TaskItem.configure({ nested: true }),
    Callout,
    Toggle,
    LinkCard,
    FileBlock.configure({ ctx }),
    CommentAnchor,
    mentionExtension("mention", "@", (c) => c.searchPeople, ctx),
    mentionExtension("taskMention", "[[", (c) => c.searchTasks, ctx),
    SlashMenu(ctx),
  ];
}
