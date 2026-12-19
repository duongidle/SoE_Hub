import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { formatDateTime, formatRelative } from "@soe/shared";
import { CornerDownRight, Download, Ellipsis, Paperclip, Pencil, Trash2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { Button, ConfirmDialog, Textarea } from "@/components/ui/form";
import { PersonChip, PersonOption } from "@/components/ui/person";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Tip } from "@/components/ui/tooltip";
import { ApiError, api } from "@/lib/api";
import { uploadFile } from "@/lib/datahub/api";
import { uploadError } from "@/pages/datahub/attachment-field";
import { notify } from "@/components/ui/toast";
import { ANCHOR_STATE_LABEL } from "@/components/rich-editor/anchors";
import type { PersonInfo } from "@/lib/people";
import { useMe } from "@/lib/session";
import { cn } from "@/lib/utils";
import { del, mentionable, patch, post, put, useAct, useComments, usePeopleByIds } from "./api";
import { activeMentions, mentionQuery, splitMentions, threadsOf, type Mentioned } from "./comment-model";
import type { AnchorRegion, CommentFile, CommentItem, CommentTarget } from "./types";

const MAX_FILES = 5;
const sizeText = (b: number): string => (b >= 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);

const NOUN: Record<CommentTarget["type"], string> = { task: "việc", list: "list", row: "dòng" };

/** The box to write or edit one comment: "@" opens the people of the tree, Ctrl+Enter sends. The server refuses a mention of someone who cannot see the object; the box says who. */
export function CommentBox({ target, parentId, editId, initial = "", initialPicks = [], initialFiles = [], submitLabel, placeholder, autoFocus, prepare, rollback, onConflict, onDone, onCancel }: {
  target: CommentTarget; parentId?: string; editId?: string; initial?: string; initialPicks?: Mentioned[]; initialFiles?: CommentFile[]; submitLabel: string; placeholder: string; autoFocus?: boolean;
  /** A comment on a piece of text: `prepare` puts the mark in the saved content and gives the anchor (null: stop); `rollback` takes the mark off when the comment is refused. */
  prepare?: () => Promise<Record<string, unknown> | null>;
  rollback?: () => void | Promise<void>;
  /** The content under a comment on a piece of text moved (another version): the caller reloads it. */
  onConflict?: () => void;
  onDone: () => void; onCancel?: () => void;
}) {
  const act = useAct();
  const [files, setFiles] = useState<CommentFile[]>(initialFiles);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const attach = async (list: FileList | null) => {
    setUploading(true);
    try {
      for (const f of Array.from(list ?? []).slice(0, MAX_FILES - files.length)) {
        try {
          const up = await uploadFile(f);
          setFiles((cur) => (cur.length >= MAX_FILES ? cur : [...cur, { file_id: up.id, filename: up.filename, content_type: up.content_type, size_bytes: up.size_bytes }]));
        } catch (e) {
          notify.error(uploadError(e, f.name));
        }
      }
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };
  const [text, setText] = useState(initial);
  const [picks, setPicks] = useState<Mentioned[]>(initialPicks);
  const [caret, setCaret] = useState(initial.length);
  // The highlighted person belongs to one search word; a new word starts again at the top.
  const [mark, setMark] = useState({ i: 0, term: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  // After a person is picked the caret goes behind the inserted name; set once the new text is in the box (typing right away must not jump).
  const caretAt = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (caretAt.current === null) return;
    area.current?.focus();
    area.current?.setSelectionRange(caretAt.current, caretAt.current);
    caretAt.current = null;
  }, [text]);
  const mq = mentionQuery(text, caret);
  const [term, setTerm] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setTerm(mq?.query ?? ""), 150);
    return () => clearTimeout(t);
  }, [mq?.query]);
  // "@" alone already asks (an empty word = the first people of the tree); typing on filters, and the old list stays until the new one comes (no flicker).
  const meId = useMe().data?.user.id;
  const found = useQuery({ queryKey: ["ws-mentionable", target.type, target.id, term], enabled: !!mq, placeholderData: keepPreviousData, queryFn: () => mentionable(target, term) });
  // Escape closes the suggestions first (not the box, not the panel); a new "@" opens them again.
  const [dismissed, setDismissed] = useState<number | null>(null);
  const shown = !!mq && dismissed !== mq.start;
  const list = (found.data ?? []).filter((p) => p.id !== meId).concat((found.data ?? []).filter((p) => p.id === meId)); // me last
  // While the new word is still being fetched the old list stays, narrowed by the word typed so far (no flicker, no wrong first row).
  const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").toLowerCase();
  const options: (PersonInfo & { will_watch?: boolean })[] = shown ? list.filter((p) => !mq || plain(p.full_name).includes(plain(mq.query))).slice(0, 6) : [];
  const nobody = shown && found.isSuccess && !found.isPlaceholderData && list.length === 0;
  // The list opens up when there is not room below (the box is pinned at the foot of the panel), and stays inside the window.
  const wrap = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  useLayoutEffect(() => {
    if (!shown) return;
    const r = wrap.current?.getBoundingClientRect();
    if (!r) return;
    const need = Math.min(options.length || 1, 6) * 44 + 12;
    const below = window.innerHeight - r.bottom;
    setUp(below < need && r.top > below);
  }, [shown, options.length]);
  const hi = mark.term === term ? Math.min(mark.i, Math.max(0, options.length - 1)) : 0;
  const setHi = (f: (h: number) => number) => setMark({ i: f(hi), term });

  const pick = (p: PersonInfo) => {
    if (!mq) return;
    const insert = `@${p.full_name} `;
    const next = text.slice(0, mq.start) + insert + text.slice(caret);
    const at = mq.start + insert.length;
    setText(next);
    setPicks((cur) => [...cur.filter((x) => x.id !== p.id), { id: p.id, name: p.full_name }]);
    setCaret(at);
    setError(null);
    caretAt.current = at;
  };

  const [askPublic, setAskPublic] = useState(false);
  const submit = async (confirmed = false) => {
    const body = text.trim();
    if (!body || busy) return;
    const mentions = activeMentions(body, picks);
    // A private task becomes public when another person is named: ask first, the text stays in the box when cancelled.
    if (target.type === "task" && target.isPrivate && !confirmed && mentions.some((m) => m.id !== meId)) { setAskPublic(true); return; }
    const file_ids = files.map((f) => f.file_id);
    setBusy(true);
    setError(null);
    let more: Record<string, unknown> | null = {};
    if (prepare) {
      try { more = await prepare(); } catch (e) { setError(e instanceof Error ? e.message : "Không lưu được nội dung."); more = null; }
      if (!more) { setBusy(false); return; }
    }
    let failed = false;
    const r = await act(
      () => (editId ? patch(`/workspace/comments/${editId}`, { body, mentions: mentions.map((m) => m.id), file_ids, confirm_public: confirmed || undefined }) : post("/workspace/comments", { object_type: target.type, object_id: target.id, table_id: target.tableId, body, mentions: mentions.map((m) => m.id), parent_id: parentId, file_ids, confirm_public: confirmed || undefined, ...more })),
      (e) => {
        if (e instanceof ApiError && e.details?.reason === "mention_cannot_see") {
          const ids = (e.details.user_ids as string[] | undefined) ?? [];
          const names = ids.map((id) => picks.find((p) => p.id === id)?.name).filter(Boolean);
          setError(`${names.length ? names.join(", ") : "Có người được nhắc"} không xem được ${NOUN[target.type]} này. Bỏ nhắc tên hoặc chọn người khác.`);
        } else if (e instanceof ApiError && e.code === "conflict") {
          setError("Nội dung vừa được người khác sửa. Đã tải lại. Chọn lại đoạn rồi bình luận.");
          onConflict?.();
        } else setError(e instanceof Error ? e.message : "Không gửi được bình luận.");
        failed = true;
        return true;
      },
    );
    if (failed) await rollback?.();
    setBusy(false);
    if (r !== undefined) { setText(""); setPicks([]); setFiles([]); onDone(); }
  };

  return (
    <div className="flex flex-col gap-2" data-testid="comment-box">
      <div ref={wrap} className="relative flex items-end gap-1 rounded-[10px] bg-muted px-3 py-1">
        <Textarea
          ref={area}
          rows={1}
          className="!min-h-7 max-h-32 min-w-0 flex-1 resize-none !border-0 !bg-transparent !px-0 !py-1 !shadow-none !ring-0 [field-sizing:content]"
          value={text}
          autoFocus={autoFocus}
          maxLength={4000}
          placeholder={placeholder}
          aria-label={placeholder}
          aria-invalid={!!error}
          onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); setError(null); if (!mentionQuery(e.target.value, e.target.selectionStart)) setDismissed(null); }}
          onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart)}
          onKeyDown={(e) => {
            if (options.length > 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setHi((h) => (h + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length); return; }
            if (options.length > 0 && (e.key === "Enter" || e.key === "Tab") && !e.ctrlKey && !e.metaKey) { e.preventDefault(); pick(options[hi]!); return; }
            if (e.key === "Escape" && shown) { e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setDismissed(mq!.start); return; }
            if (e.key === "Escape" && onCancel) { e.stopPropagation(); onCancel(); return; }
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); }
          }}
        />
        {options.length > 0 && (
          <ul role="listbox" aria-label="Người được nhắc" data-testid="mention-list" className={cn("absolute inset-x-0 z-20 max-h-56 overflow-y-auto rounded-pop bg-card p-1 shadow-pop", up ? "bottom-full mb-1" : "top-full mt-1")}>
            {options.map((p, i) => (
              <li key={p.id} role="option" aria-selected={i === hi}>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)} className={cn("flex min-h-11 w-full items-center rounded-lg px-2 text-left sm:min-h-9", i === hi && "bg-primary-soft")}><PersonOption person={p} />{p.will_watch && <span className="ml-auto shrink-0 pl-2 text-xs text-muted-foreground">Thêm vào theo dõi</span>}</button>
              </li>
            ))}
          </ul>
        )}
        {nobody && <p role="status" data-testid="mention-none" className={cn("absolute inset-x-0 z-20 rounded-pop bg-card px-3 py-2 text-xs text-muted-foreground shadow-pop", up ? "bottom-full mb-1" : "top-full mt-1")}>Không tìm thấy người phù hợp</p>}
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => void attach(e.target.files)} data-testid="comment-file-input" />
        {files.length < MAX_FILES && <button type="button" className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-card hover:text-foreground disabled:opacity-50" disabled={uploading} onClick={() => fileInput.current?.click()} aria-label="Đính file vào bình luận" title="Đính file"><Paperclip size={15} aria-hidden /></button>}
        {onCancel && <Button variant="ghost" className="!h-7 !min-h-7 !px-2 text-xs" onClick={onCancel}>Huỷ</Button>}
        {(text.trim() || !!onCancel) && <Button loading={busy} disabled={!text.trim()} className="!h-7 !min-h-7 !px-3 text-xs" onClick={() => void submit()} data-testid="comment-send">{submitLabel}</Button>}
      </div>
      {askPublic && <ConfirmDialog title={`Thêm ${(() => { const n = activeMentions(text.trim(), picks).filter((m) => m.id !== meId).map((m) => m.name); return n.length >= 4 ? `${n.slice(0, 2).join(", ")} và ${n.length - 2} người khác` : n.join(", "); })()} theo dõi việc này`} message={null} confirmLabel="Thêm và gửi" cancelLabel="Huỷ" onClose={() => setAskPublic(false)} onConfirm={() => { setAskPublic(false); void submit(true); }} />}
      {error && <p role="alert" className="text-xs text-bad" data-testid="comment-error">{error}</p>}
      {files.length > 0 && (
        <ul className="flex flex-col gap-1" data-testid="comment-draft-files">
          {files.map((f) => (
            <li key={f.file_id} className="flex min-h-9 items-center gap-2 rounded-lg border border-border-soft bg-card px-2.5 text-sm">
              <Paperclip size={14} className="shrink-0 text-muted-foreground" aria-hidden /><span className="min-w-0 flex-1 truncate" title={f.filename}>{f.filename}</span><span className="shrink-0 text-xs tabular-nums text-muted-foreground">{sizeText(f.size_bytes)}</span>
              <button type="button" aria-label={`Bỏ file ${f.filename}`} className="grid size-7 place-items-center rounded-full hover:bg-muted" onClick={() => setFiles((cur) => cur.filter((x) => x.file_id !== f.file_id))}><X size={13} aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The files of a comment: name, size and a download (the link is made on demand, after the server checks who sees the object). */
function CommentFiles({ c }: { c: CommentItem }) {
  if (!c.files?.length) return null;
  const download = async (f: CommentFile) => {
    try {
      const r = await api<{ url: string }>("GET", `/workspace/comments/${c.id}/files/${f.file_id}/download-url`);
      window.open(r.url, "_blank", "noopener");
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Không tải được file.");
    }
  };
  return (
    <ul className="flex flex-col gap-1" data-testid="comment-files">
      {c.files.map((f) => (
        <li key={f.file_id} className="flex min-h-9 items-center gap-2 rounded-lg border border-border-soft bg-card px-2.5 text-sm">
          <Paperclip size={14} className="shrink-0 text-muted-foreground" aria-hidden /><span className="min-w-0 flex-1 truncate" title={f.filename}>{f.filename}</span><span className="shrink-0 text-xs tabular-nums text-muted-foreground">{sizeText(f.size_bytes)}</span>
          <Button variant="ghost" className="!px-2" aria-label={`Tải về ${f.filename}`} onClick={() => void download(f)}><Download size={15} aria-hidden /></Button>
        </li>
      ))}
    </ul>
  );
}

function Body({ c, names }: { c: CommentItem; names: string[] }) {
  return (
    <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
      {splitMentions(c.body, names).map((p, i) => (p.mention ? <span key={i} className="rounded bg-primary-soft px-0.5 font-medium text-primary">{p.text}</span> : <span key={i}>{p.text}</span>))}
    </p>
  );
}

function CommentView({ c, target, me, people, canWrite, reply, onReply }: { c: CommentItem; target: CommentTarget; me: string; people: Map<string, PersonInfo>; canWrite: boolean; reply: boolean; onReply?: () => void }) {
  const act = useAct();
  const [mode, setMode] = useState<"view" | "edit" | "delete">("view");
  const mentionNames = c.mentions.map((id) => people.get(id)?.full_name).filter((x): x is string => !!x);
  const mine = c.author_id === me;
  return (
    <div className="flex flex-col gap-1" data-testid={reply ? "comment-reply" : "comment"}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
        <span className="inline-flex min-w-0 items-center font-medium">{c.author_id ? <PersonChip person={{ id: c.author_id, full_name: c.author_name ?? "Một người" }} /> : "Một người"}</span>
        <span className="text-xs text-muted-foreground">
          <Tip label={formatDateTime(c.created_at)}><time dateTime={c.created_at}>{formatRelative(c.created_at)}</time></Tip>
          {c.edited_at && !c.deleted && <Tip label={formatDateTime(c.edited_at)}><span> · đã sửa</span></Tip>}
        </span>
      </div>
      {c.deleted ? (
        <p className="text-sm italic text-muted-foreground" data-testid="comment-deleted">Đã xoá{c.deleted_by_name ? ` bởi ${c.deleted_by_name}` : ""}{c.deleted_at ? ` lúc ${formatDateTime(c.deleted_at)}` : ""}</p>
      ) : mode === "edit" ? (
        <CommentBoxEdit c={c} target={target} people={people} onClose={() => setMode("view")} />
      ) : (
        <>
          <Body c={c} names={mentionNames} />
          <CommentFiles c={c} />
        </>
      )}
      {!c.deleted && mode !== "edit" && canWrite && (
        <div className="-ml-2 flex flex-wrap items-center gap-1 text-xs">
          {!reply && onReply && <Button variant="ghost" className="!min-h-8 !px-2 text-xs" onClick={onReply}><CornerDownRight size={12} className="mr-1" aria-hidden />Trả lời</Button>}
          {mine && mode === "view" && (
            <Menu align="start" onCloseAutoFocus={(e) => e.preventDefault()} trigger={<Button variant="ghost" className="!min-h-8 !min-w-8 !px-2 text-xs max-sm:!min-h-11 max-sm:!min-w-11" aria-label="Thêm" data-testid="comment-more"><Ellipsis size={16} aria-hidden /></Button>}>
              <MenuItem onSelect={() => setMode("edit")} data-testid="comment-edit"><Pencil size={14} aria-hidden />Sửa</MenuItem>
              <MenuItem danger onSelect={() => setMode("delete")} data-testid="comment-delete"><Trash2 size={14} aria-hidden />Xoá</MenuItem>
            </Menu>
          )}
          {mode === "delete" && (
            <span className="flex items-center gap-1" role="group" aria-label="Xoá bình luận?">
              <span className="text-muted-foreground">Xoá bình luận này?</span>
              <Button variant="danger" className="!min-h-8 !px-2 text-xs" onClick={() => void act(() => del(`/workspace/comments/${c.id}`)).then(() => setMode("view"))}>Xoá</Button>
              <Button variant="ghost" className="!min-h-8 !px-2 text-xs" onClick={() => setMode("view")}>Giữ lại</Button>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function CommentBoxEdit({ c, target, people, onClose }: { c: CommentItem; target: CommentTarget; people: Map<string, PersonInfo>; onClose: () => void }) {
  const picks = c.mentions.map((id) => ({ id, name: people.get(id)?.full_name ?? "" })).filter((p) => p.name);
  return <CommentBox target={target} editId={c.id} initial={c.body} initialPicks={picks} initialFiles={c.files ?? []} submitLabel="Lưu" placeholder="Sửa bình luận" autoFocus onDone={onClose} onCancel={onClose} />;
}

/** One thread: the root, its replies (two levels) and the box to answer. Used by the comments of the whole object and by the comments of a piece of text. */
function Thread({ root, replies, target, me, people, canWrite, replyTo, setReplyTo }: { root: CommentItem; replies: CommentItem[]; target: CommentTarget; me: string; people: Map<string, PersonInfo>; canWrite: boolean; replyTo: string | null; setReplyTo: (id: string | null) => void }) {
  return (
    <>
      <CommentView c={root} target={target} me={me} people={people} canWrite={canWrite} reply={false} onReply={() => setReplyTo(replyTo === root.id ? null : root.id)} />
      {(replies.length > 0 || replyTo === root.id) && (
        <ul className="ml-3 flex flex-col gap-2 border-l-2 border-border-soft pl-3">
          {replies.map((r) => <li key={r.id} data-comment-id={r.id}><CommentView c={r} target={target} me={me} people={people} canWrite={canWrite} reply /></li>)}
          {replyTo === root.id && <li><CommentBox target={target} parentId={root.id} submitLabel="Trả lời" placeholder="Viết trả lời" autoFocus onDone={() => setReplyTo(null)} onCancel={() => setReplyTo(null)} /></li>}
        </ul>
      )}
    </>
  );
}

/** Splits the comments of an object: the threads of the whole object, and the threads hanging on a piece of text (by region). */
export function splitAnchored(items: CommentItem[]): { general: CommentItem[]; anchored: CommentItem[] } {
  const anchoredRoots = new Set(items.filter((c) => c.anchor && !c.parent_id).map((c) => c.id));
  return { general: items.filter((c) => !c.anchor && !(c.parent_id && anchoredRoots.has(c.parent_id))), anchored: items.filter((c) => (c.anchor && !c.parent_id) || (c.parent_id && anchoredRoots.has(c.parent_id))) };
}

/**
 * The comments of a task, a list or a row (design 6): old to new, a reply under its root (two levels), "@" mentions, edit and delete of your own.
 * Who sees them is decided by the server from who sees the object; the screen refreshes on the signal `ws.comment.changed`.
 * Comments on a piece of text are not here: they sit under the region they belong to (`RegionThreads`).
 */
export function Comments({ target, composer }: { target: CommentTarget; /** Where the box to write goes (pinned at the foot of the detail column); undefined: under the list. null: the place is not ready yet. */ composer?: HTMLElement | null }) {
  const meQ = useMe().data;
  const me = meQ?.user.id ?? "";
  const canWrite = !!meQ?.permissions.includes("workspace:task:write");
  const q = useComments(target);
  const items = useMemo(() => splitAnchored(q.data?.items ?? []).general, [q.data]);
  const people = usePeopleByIds(useMemo(() => items.flatMap((c) => c.mentions), [items]));
  const threads = useMemo(() => threadsOf(items), [items]);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const box = <CommentBox target={target} submitLabel="Gửi" placeholder="Viết bình luận, @ để nhắc người" onDone={() => undefined} />;
  const readOnly = <p className="text-xs text-muted-foreground">Bạn chỉ xem được bình luận.</p>;
  if (q.isError && q.data === undefined) return <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được bình luận" />;
  if (q.isLoading) return <div className="flex flex-col gap-2"><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /></div>;
  return (
    <div className="flex flex-col gap-3" data-testid="comments">
      {threads.length === 0 && <p className="text-sm text-muted-foreground">Chưa có bình luận.</p>}
      <ul className="flex flex-col gap-3">
        {threads.map(({ root, replies }) => (
          <li key={root.id} className="flex flex-col gap-2 border-b border-border-soft pb-3 last:border-b-0 last:pb-0" data-comment-id={root.id}>
            <Thread root={root} replies={replies} target={target} me={me} people={people} canWrite={canWrite} replyTo={replyTo} setReplyTo={setReplyTo} />
          </li>
        ))}
      </ul>
      {composer === undefined ? (canWrite ? box : readOnly) : composer ? createPortal(canWrite ? box : readOnly, composer) : null}
    </div>
  );
}

/**
 * The threads on pieces of text of one region (design 6): the words the comment was written on, whether they are still there (ok, changed, removed),
 * resolve and reopen. `focus` is the anchor id the person clicked in the text: its thread opens and scrolls into view.
 */
export function RegionThreads({ target, region, focus }: { target: CommentTarget; region: AnchorRegion; focus: { id: string; n: number } | null }) {
  const meQ = useMe().data;
  const me = meQ?.user.id ?? "";
  const canWrite = !!meQ?.permissions.includes("workspace:task:write");
  const act = useAct();
  const q = useComments(target);
  const mine = useMemo(() => splitAnchored(q.data?.items ?? []).anchored.filter((c) => (c.anchor ? c.anchor.region === region : true)), [q.data, region]);
  const threads = useMemo(() => threadsOf(mine).filter((t) => t.root.anchor?.region === region), [mine, region]);
  const people = usePeopleByIds(useMemo(() => mine.flatMap((c) => c.mentions), [mine]));
  // Clicking a marked piece of text opens the list and shows its thread; the person can still close it.
  const [userOpen, setUserOpen] = useState(false);
  const [closedFocus, setClosedFocus] = useState<number | null>(null);
  const [userDone, setUserDone] = useState(false);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const openCount = threads.filter((t) => !t.root.resolved && !t.root.deleted).length;
  const list = useRef<HTMLUListElement>(null);
  const open = userOpen || (!!focus && closedFocus !== focus.n);
  const focusResolved = !!focus && threads.some((x) => x.root.anchor?.mark_id === focus.id && x.root.resolved);
  const showDone = userDone || focusResolved;
  const focusN = focus?.n;
  const focusId = focus?.id;
  useEffect(() => {
    if (!focusId) return;
    const id = requestAnimationFrame(() => list.current?.querySelector(`[data-anchor="${CSS.escape(focusId)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    return () => cancelAnimationFrame(id);
  }, [focusId, focusN, open]);
  if (threads.length === 0) return null;
  const done = threads.filter((t) => t.root.resolved);
  const live = threads.filter((t) => !t.root.resolved);
  const row = ({ root, replies }: { root: CommentItem; replies: CommentItem[] }) => (
    <li key={root.id} data-comment-id={root.id} data-anchor={root.anchor?.mark_id} className={cn("flex flex-col gap-2 rounded-[10px] border border-border-soft p-2.5", focus?.id === root.anchor?.mark_id && "border-warn-border bg-warn-bg/40")}>
      <div className="flex flex-wrap items-start justify-between gap-2 text-xs">
        <q className="min-w-0 flex-1 [overflow-wrap:anywhere] border-l-2 border-warn-border pl-2 text-muted-foreground not-italic" data-testid="anchor-quote">{root.anchor?.quote}</q>
        <span className="flex shrink-0 items-center gap-1.5">
          {root.anchor_state && root.anchor_state !== "ok" && <span className="rounded-full bg-warn-bg px-2 py-0.5 text-warn" data-testid="anchor-state">{ANCHOR_STATE_LABEL[root.anchor_state]}</span>}
          {canWrite && !root.deleted && <Button variant="ghost" className="!min-h-8 !px-2 text-xs" data-testid="anchor-resolve" onClick={() => void act(() => put(`/workspace/comments/${root.id}/resolved`, { resolved: !root.resolved }))}>{root.resolved ? "Mở lại" : "Đã giải quyết"}</Button>}
        </span>
      </div>
      {root.anchor_state === "removed" && <p className="text-xs text-muted-foreground">Đoạn đã bị xoá khỏi nội dung.</p>}
      <Thread root={root} replies={replies} target={target} me={me} people={people} canWrite={canWrite} replyTo={replyTo} setReplyTo={setReplyTo} />
    </li>
  );
  return (
    <div className="flex flex-col gap-2" data-testid={`region-threads-${region}`}>
      <button type="button" aria-expanded={open} onClick={() => { if (open) { setUserOpen(false); setClosedFocus(focusN ?? null); } else setUserOpen(true); }} className="flex min-h-9 items-center gap-1.5 self-start rounded-md px-1 text-xs font-medium text-muted-foreground hover:text-foreground">
        Bình luận theo đoạn · {openCount} đang mở{done.length > 0 ? `, ${done.length} đã giải quyết` : ""}
      </button>
      {open && (
        <ul ref={list} className="flex flex-col gap-2">
          {live.map(row)}
          {done.length > 0 && <li><button type="button" className="text-xs text-muted-foreground underline" onClick={() => setUserDone(!showDone)}>{showDone ? "Ẩn" : "Xem"} {done.length} bình luận đã giải quyết</button></li>}
          {showDone && done.map(row)}
        </ul>
      )}
    </div>
  );
}