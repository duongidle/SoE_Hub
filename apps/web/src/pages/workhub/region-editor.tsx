import { useQueryClient } from "@tanstack/react-query";
import { Bold, CheckSquare, Italic, List, ListOrdered } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLatest } from "@/components/rich-editor/latest";
import { MarkdownButtons, NotionEditorView, useNotionEditor } from "@/components/rich-editor/shell";
import { Button, Modal } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { ApiError, apiList, qs } from "@/lib/api";
import { useReportSave, type SaveState } from "@/lib/save-status";
import { cn } from "@/lib/utils";
import { CommentBox, RegionThreads } from "./comments";
import { mentionable, WS } from "./api";
import type { AnchorRegion, CommentTarget, Task } from "./types";
import { VersionHistoryButton } from "./version-history";

const toolBtn = "grid size-9 place-items-center rounded-md text-muted-foreground hover:bg-primary-soft hover:text-foreground aria-pressed:bg-primary-soft aria-pressed:text-primary sm:size-6";

export interface RegionEditorProps {
  object: { type: "task" | "list"; id: string };
  region: AnchorRegion;
  label: string;
  testid: string;
  content: unknown;
  /** The version the content has now (the guard against overwriting). */
  version: number;
  editable: boolean;
  /** Sends the document and resolves the new version; a refused overwrite throws an ApiError `conflict` with `details.current_version`. */
  save: (json: unknown, text: string, version: number) => Promise<number>;
  /** The content and version on the server now. */
  reload: () => Promise<{ content: unknown; version: number }>;
  hints?: string[];
  /** Files go to the object and the text names them (tasks only). */
  attach?: { upload: (f: File) => Promise<{ id: string; filename: string; size_bytes: number }>; download: (id: string) => Promise<void> };
  /** The version comes from the screen's data (a list's version moves with any change of the list); taken when there is nothing unsent. */
  followVersion?: boolean;
  onSaved?: () => void;
  minHeight?: string;
  /** A heading for the region: the small format bar then sits at its right (Module 12 V1-B) instead of on top of the text. */
  title?: string;
  /** Replaces the row under the text: gets the history button so the page can put it first in a row of its own buttons (task panel: files and Drive). */
  footer?: (history: ReactNode) => ReactNode;
}

/**
 * One saved rich text of Workhub (a task's Mô tả and Kết quả, the note of a list): the shared editor, saved by itself 1 s after typing stops and when it
 * loses focus, with the overwrite guard (design module10 3.2), the version history (3.8) and the comments on pieces of text (6).
 */
export function RegionEditor(p: RegionEditorProps) {
  const qc = useQueryClient();
  const version = useRef(p.version);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [state, setState] = useState<SaveState>("idle");
  const [conflict, setConflict] = useState<number | null>(null);
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const [commenting, setCommenting] = useState<{ from: number; to: number; quote: string } | null>(null);
  useReportSave(`ws-content-${p.region}`, state);
  const target: CommentTarget = { type: p.object.type, id: p.object.id };

  useEffect(() => { if (p.followVersion && !dirty.current && state !== "saving") version.current = p.version; }, [p.version, p.followVersion, state]);

  const { editor, view } = useNotionEditor({
    content: p.content,
    editable: p.editable,
    deps: [p.object.id, p.region],
    attributes: { class: "tiptap-doc !max-w-none px-3 py-2 text-sm", style: `min-height:${p.minHeight ?? "4.5rem"}`, "aria-label": p.label, "data-testid": p.testid },
    ctx: {
      searchPeople: async (q) => (await mentionable(target, q)).map((x) => ({ id: x.id, label: x.full_name })),
      searchTasks: async (q) => {
        if (!q.trim()) return [];
        const r = await apiList<Task>(`/workspace/tasks${qs({ filter: { field: "name", op: "contains", value: q.trim() }, status: "all", limit: 8 })}`);
        return r.data.map((t) => ({ id: t.id, label: t.name }));
      },
      attachFile: p.attach?.upload,
      downloadFile: p.attach?.download,
      onAnchorClick: (id) => setFocus({ id, n: Date.now() }),
    },
    // Anyone who sees the text comments on a piece of it, also a person who only reads this region: the server puts the mark in (design module10 6).
    onComment: (ed) => {
      const { from, to } = ed.state.selection;
      const quote = from === to ? "" : ed.state.doc.textBetween(from, to, " ").trim().slice(0, 500);
      if (quote) setCommenting({ from, to, quote });
    },
  });

  const save = async (force?: number): Promise<boolean> => {
    if (!editor || !dirty.current) return true;
    clearTimeout(timer.current);
    setState("saving");
    try {
      version.current = await p.save(editor.getJSON(), editor.getText(), force ?? version.current);
      dirty.current = false;
      setConflict(null);
      setState("saved");
      p.onSaved?.();
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code === "conflict" && typeof e.details?.current_version === "number") {
        setConflict(e.details.current_version);
        setState("error");
      } else {
        setState("error");
        notify.error(e instanceof Error ? e.message : "Không lưu được.");
      }
      return false;
    }
  };
  const later = () => { if (!p.editable) return; dirty.current = true; clearTimeout(timer.current); timer.current = setTimeout(() => void save(), 1000); };
  const handlers = useLatest({ later, save });
  useEffect(() => {
    if (!editor) return;
    const onUpdate = () => handlers.current.later();
    const onBlur = () => void handlers.current.save();
    editor.on("update", onUpdate);
    editor.on("blur", onBlur);
    return () => { editor.off("update", onUpdate); editor.off("blur", onBlur); };
  }, [editor, handlers]);
  useEffect(() => { editor?.setEditable(p.editable, false); }, [editor, p.editable]);
  // Leaving the panel with a change not yet sent: send it.
  useEffect(() => () => { clearTimeout(timer.current); void handlers.current.save(); }, [handlers]);
  useEffect(() => {
    const dom = editor?.view.dom;
    if (!dom) return;
    dom.querySelectorAll(".comment-anchor.is-active").forEach((el) => el.classList.remove("is-active"));
    if (focus) dom.querySelectorAll(`[data-comment-anchor="${CSS.escape(focus.id)}"]`).forEach((el) => el.classList.add("is-active"));
  }, [editor, focus]);

  const load = async () => {
    const fresh = await p.reload();
    version.current = fresh.version;
    dirty.current = false;
    editor?.commands.setContent((fresh.content as object | null) ?? "");
    setConflict(null);
    setState("idle");
  };

  const bar = (extra: string) => p.editable && editor && (
          <div className={cn("flex flex-wrap items-center gap-0.5", extra)} role="toolbar" aria-label={`Định dạng ${p.label}`}>
            <button type="button" className={toolBtn} aria-pressed={editor.isActive("bold")} aria-label="In đậm" onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={14} aria-hidden /></button>
            <button type="button" className={toolBtn} aria-pressed={editor.isActive("italic")} aria-label="In nghiêng" onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={14} aria-hidden /></button>
            <button type="button" className={toolBtn} aria-pressed={editor.isActive("bulletList")} aria-label="Danh sách chấm" onClick={() => editor.chain().focus().toggleBulletList().run()}><List size={14} aria-hidden /></button>
            <button type="button" className={toolBtn} aria-pressed={editor.isActive("orderedList")} aria-label="Danh sách số" onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered size={14} aria-hidden /></button>
            <button type="button" className={toolBtn} aria-pressed={editor.isActive("taskList")} aria-label="Checklist" onClick={() => editor.chain().focus().toggleTaskList().run()}><CheckSquare size={14} aria-hidden /></button>
            <span className="ml-auto flex items-center gap-0.5"><MarkdownButtons editor={editor} name={p.label} className={toolBtn} /></span>
          </div>
  );

  return (
    <div className="flex flex-col gap-1.5">
      {p.title && <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">{p.title}</h3>{bar("")}</div>}
      <div className={cn("rounded-[10px] border border-border bg-card", !p.editable && "bg-muted/40")}>
        {!p.title && bar("border-b border-border-soft px-1.5 py-1")}
        <NotionEditorView editor={editor} view={view} hints={p.editable ? p.hints : undefined} />
        {conflict !== null && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 border-t border-warn-border bg-warn-bg p-3 text-sm">
            <span>Phần này vừa được người khác sửa.</span>
            <span className="flex gap-2"><Button variant="secondary" onClick={() => void load()}>Lấy bản mới</Button><Button onClick={() => void save(conflict)}>Giữ bản của tôi</Button></span>
          </div>
        )}
      </div>
      {(() => {
        const history = (
        <VersionHistoryButton
          target={{ objectType: p.object.type, objectId: p.object.id, region: p.region }}
          editable={p.editable}
          flush={() => save()}
          currentText={() => editor?.getText() ?? ""}
          getVersion={() => version.current}
          onRestored={() => { void load(); void qc.invalidateQueries({ queryKey: [WS] }); }}
        />
        );
        return p.footer ? p.footer(history) : <div className="flex justify-end">{history}</div>;
      })()}
      <RegionThreads target={target} region={p.region} focus={focus} />
      {commenting && editor && (
        <AnchorCommentDialog
          target={target}
          region={p.region}
          range={commenting}
          flush={() => save()}
          getVersion={() => version.current}
          reload={load}
          onClose={() => setCommenting(null)}
        />
      )}
    </div>
  );
}

/**
 * The box that opens when text is selected and the comment button pressed. The editor sends the range and the version of the content it shows; the SERVER puts the mark
 * into the saved content together with the comment (so a person who only reads the region comments the same way). Unsent typing is saved first so the positions match.
 */
function AnchorCommentDialog({ target, region, range, flush, getVersion, reload, onClose }: { target: CommentTarget; region: AnchorRegion; range: { from: number; to: number; quote: string }; flush: () => Promise<boolean>; getVersion: () => number; reload: () => Promise<void>; onClose: () => void }) {
  const prepare = async () => {
    if (!(await flush())) throw new Error("Không lưu được nội dung. Nếu có báo \"vừa được người khác sửa\", lấy bản mới rồi bình luận lại.");
    return { anchor_range: { region, from: range.from, to: range.to, quote: range.quote, content_version: getVersion() } };
  };
  return (
    <Modal title="Bình luận về đoạn đã chọn" open onClose={onClose}>
      <blockquote className="mb-3 border-l-2 border-warn-border pl-3 text-sm text-muted-foreground [overflow-wrap:anywhere]" data-testid="anchor-draft-quote">{range.quote}</blockquote>
      <CommentBox
        target={target}
        submitLabel="Bình luận"
        placeholder="Viết bình luận về đoạn này, @ để nhắc người"
        autoFocus
        prepare={prepare}
        onConflict={() => void reload()}
        onDone={() => { void reload(); onClose(); }}
        onCancel={onClose}
      />
    </Modal>
  );
}
