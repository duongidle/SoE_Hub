import { useQuery } from "@tanstack/react-query";
import { formatDateTime, formatRelative } from "@soe/shared";
import { CornerDownRight } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button, Textarea } from "@/components/ui/form";
import { PersonChip, PersonOption } from "@/components/ui/person";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Tip } from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api";
import { lookupPeople } from "@/lib/datahub/api";
import type { PersonInfo } from "@/lib/people";
import { useMe } from "@/lib/session";
import { cn } from "@/lib/utils";
import { del, patch, post, useAct, useComments, usePeopleByIds } from "./api";
import { activeMentions, mentionQuery, splitMentions, threadsOf, type Mentioned } from "./comment-model";
import type { CommentItem, CommentTarget } from "./types";

const NOUN: Record<CommentTarget["type"], string> = { task: "việc", list: "list", row: "dòng" };

/** The box to write or edit one comment: "@" opens the people of the tree, Ctrl+Enter sends. The server refuses a mention of someone who cannot see the object; the box says who. */
function CommentBox({ target, parentId, editId, initial = "", initialPicks = [], submitLabel, placeholder, autoFocus, onDone, onCancel }: {
  target: CommentTarget; parentId?: string; editId?: string; initial?: string; initialPicks?: Mentioned[]; submitLabel: string; placeholder: string; autoFocus?: boolean; onDone: () => void; onCancel?: () => void;
}) {
  const act = useAct();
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
  const found = useQuery({ queryKey: ["ws-people", term], enabled: !!mq && term.length > 0, queryFn: () => lookupPeople({ q: term }) });
  const options: PersonInfo[] = mq && term === mq.query ? (found.data ?? []).slice(0, 6) : [];
  const hi = mark.term === term ? mark.i : 0;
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

  const submit = async () => {
    const body = text.trim();
    if (!body || busy) return;
    const mentions = activeMentions(body, picks);
    setBusy(true);
    setError(null);
    const r = await act(
      () => (editId ? patch(`/workspace/comments/${editId}`, { body, mentions: mentions.map((m) => m.id) }) : post("/workspace/comments", { object_type: target.type, object_id: target.id, table_id: target.tableId, body, mentions: mentions.map((m) => m.id), parent_id: parentId })),
      (e) => {
        if (e instanceof ApiError && e.details?.reason === "mention_cannot_see") {
          const ids = (e.details.user_ids as string[] | undefined) ?? [];
          const names = ids.map((id) => picks.find((p) => p.id === id)?.name).filter(Boolean);
          setError(`${names.length ? names.join(", ") : "Có người được nhắc"} không xem được ${NOUN[target.type]} này. Bỏ nhắc tên hoặc chọn người khác.`);
        } else setError(e instanceof Error ? e.message : "Không gửi được bình luận.");
        return true;
      },
    );
    setBusy(false);
    if (r !== undefined) { setText(""); setPicks([]); onDone(); }
  };

  return (
    <div className="flex flex-col gap-2" data-testid="comment-box">
      <div className="relative">
        <Textarea
          ref={area}
          rows={2}
          value={text}
          autoFocus={autoFocus}
          maxLength={4000}
          placeholder={placeholder}
          aria-label={placeholder}
          aria-invalid={!!error}
          onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); setError(null); }}
          onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart)}
          onKeyDown={(e) => {
            if (options.length > 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setHi((h) => (h + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length); return; }
            if (options.length > 0 && (e.key === "Enter" || e.key === "Tab") && !e.ctrlKey && !e.metaKey) { e.preventDefault(); pick(options[hi]!); return; }
            if (e.key === "Escape" && onCancel) { e.stopPropagation(); onCancel(); return; }
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); }
          }}
        />
        {options.length > 0 && (
          <ul role="listbox" aria-label="Người được nhắc" data-testid="mention-list" className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-[10px] border border-border bg-card p-1 shadow-lg">
            {options.map((p, i) => (
              <li key={p.id} role="option" aria-selected={i === hi}>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)} className={cn("flex min-h-11 w-full items-center rounded-lg px-2 text-left sm:min-h-9", i === hi && "bg-primary-soft")}><PersonOption person={p} /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && <p role="alert" className="text-xs text-bad" data-testid="comment-error">{error}</p>}
      <div className="flex justify-end gap-2">
        {onCancel && <Button variant="ghost" onClick={onCancel}>Huỷ</Button>}
        <Button loading={busy} disabled={!text.trim()} onClick={() => void submit()} data-testid="comment-send">{submitLabel}</Button>
      </div>
    </div>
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
        <Body c={c} names={mentionNames} />
      )}
      {!c.deleted && mode !== "edit" && canWrite && (
        <div className="flex flex-wrap items-center gap-1 text-xs">
          {!reply && onReply && <Button variant="ghost" className="!min-h-8 !px-2 text-xs" onClick={onReply}><CornerDownRight size={12} className="mr-1" aria-hidden />Trả lời</Button>}
          {mine && mode === "view" && <Button variant="ghost" className="!min-h-8 !px-2 text-xs" onClick={() => setMode("edit")}>Sửa</Button>}
          {mine && mode === "view" && <Button variant="ghost" className="!min-h-8 !px-2 text-xs" onClick={() => setMode("delete")}>Xoá</Button>}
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
  return <CommentBox target={target} editId={c.id} initial={c.body} initialPicks={picks} submitLabel="Lưu" placeholder="Sửa bình luận" autoFocus onDone={onClose} onCancel={onClose} />;
}

/**
 * The comments of a task, a list or a row (design 6): old to new, a reply under its root (two levels), "@" mentions, edit and delete of your own.
 * Who sees them is decided by the server from who sees the object; the screen refreshes on the signal `ws.comment.changed`.
 */
export function Comments({ target }: { target: CommentTarget }) {
  const meQ = useMe().data;
  const me = meQ?.user.id ?? "";
  const canWrite = !!meQ?.permissions.includes("workspace:task:write");
  const q = useComments(target);
  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const people = usePeopleByIds(useMemo(() => items.flatMap((c) => c.mentions), [items]));
  const threads = useMemo(() => threadsOf(items), [items]);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được bình luận" />;
  if (q.isLoading) return <div className="flex flex-col gap-2"><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /></div>;
  return (
    <div className="flex flex-col gap-3" data-testid="comments">
      {threads.length === 0 && <p className="text-sm text-muted-foreground">Chưa có bình luận.</p>}
      <ul className="flex flex-col gap-3">
        {threads.map(({ root, replies }) => (
          <li key={root.id} className="flex flex-col gap-2 border-b border-border-soft pb-3 last:border-b-0 last:pb-0" data-comment-id={root.id}>
            <CommentView c={root} target={target} me={me} people={people} canWrite={canWrite} reply={false} onReply={() => setReplyTo(replyTo === root.id ? null : root.id)} />
            {(replies.length > 0 || replyTo === root.id) && (
              <ul className="ml-3 flex flex-col gap-2 border-l-2 border-border-soft pl-3">
                {replies.map((r) => <li key={r.id} data-comment-id={r.id}><CommentView c={r} target={target} me={me} people={people} canWrite={canWrite} reply /></li>)}
                {replyTo === root.id && <li><CommentBox target={target} parentId={root.id} submitLabel="Trả lời" placeholder="Viết trả lời" autoFocus onDone={() => setReplyTo(null)} onCancel={() => setReplyTo(null)} /></li>}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {canWrite ? <CommentBox target={target} submitLabel="Gửi" placeholder="Viết bình luận, @ để nhắc người" onDone={() => undefined} /> : <p className="text-xs text-muted-foreground">Bạn chỉ xem được bình luận.</p>}
    </div>
  );
}
