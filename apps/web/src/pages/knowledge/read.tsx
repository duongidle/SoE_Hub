import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import type { JSONContent } from "@tiptap/react";
import { Bookmark, Check, Link2, ListChecks, MoreHorizontal, ShieldCheck, ThumbsDown, ThumbsUp } from "lucide-react";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/ui/person";
import { Button, buttonClass, ConfirmDialog, ErrorText, Input, PageTitle } from "@/components/ui/form";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { CATEGORY_LABEL, headingsOf, RichView, StateBadge, TagChips, TYPE_LABEL } from "../library/common";
import { shortDate, type ArticleCard } from "./home";
import { catStyle } from "./cover";
import { AskAiCard, BLOCK_HEADS, blocksOf, ExamplesView, FaqView, KeyFactsView, UsedBySkills, type ArticleBlocks, type UsedBySkill } from "./blocks";

export interface ArticleDetail {
  id: string;
  state: string;
  author: { id: string; name: string };
  published_at: string | null;
  updated_at: string | null;
  view_count: number;
  content: { title: string; summary: string; body: JSONContent | null; category: string | null; type: string | null; tags: string[]; for_sale: boolean; cover?: string | null } & Partial<ArticleBlocks>;
  /** Live skills that name this article as a source. */
  used_by_skills?: UsedBySkill[];
  /** Address of the cover image (the chosen file, else the first image of the body); null = none. */
  cover_url?: string | null;
  is_author: boolean;
  can_review: boolean;
  /** The viewer saved the article / marked it as read. */
  saved?: boolean;
  read?: boolean;
  words?: number;
  minutes?: number;
  approved_by?: { id: string; name: string; at: string; self: boolean; via?: string } | null;
  /** Place of the article in the viewer's reading path (null when it is not in one). */
  path?: { path_id: string; name: string; position: number; total: number; read: number; stage: string; article_read: boolean; next: { id: string; title: string } | null; done: boolean } | null;
  /** Set when the last save came from an AI connection: the fields the AI filled and where it came from. */
  ai?: { fields: string[]; source: { connection: string; at: string; files: string[] } | null } | null;
  working: { version: number; status: string } | null;
  attachments: { id: string; filename: string; size_bytes: number }[];
}

/** The article as a reader sees it (chips, title, author line, summary, "Nắm nhanh", body, examples, FAQ, tags). The reading page and the editor's preview both draw it; `meta` and `foot` are the page's own extras (author line, attachments). Empty blocks are not drawn. */
export function ArticleView({ content: c, state, meta, foot, hideTags }: { content: ArticleDetail["content"]; state: string; meta?: React.ReactNode; foot?: React.ReactNode; /** The page draws the tags itself (the reading page puts them in the side column). */ hideTags?: boolean }) {
  const b = blocksOf(c);
  const chip = "inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-xs font-medium";
  return (
    <div className="mx-auto max-w-[720px]">
      <div className="flex flex-wrap items-center gap-1.5">
        {c.category && <span className={cn(chip, catStyle(c.category).chip)}>{CATEGORY_LABEL[c.category] ?? c.category}</span>}
        {c.type && <span className={cn(chip, "bg-muted text-muted-foreground")}>{TYPE_LABEL[c.type] ?? c.type}</span>}
        {c.for_sale && <span className={cn(chip, "bg-teal-bg text-teal")}><span aria-hidden className="size-1.5 rounded-full bg-teal-dot" />Dành cho sale</span>}
        {state !== "published" && <StateBadge state={state} />}
      </div>
      <h1 className="mt-3 text-2xl leading-tight font-bold tracking-tight [overflow-wrap:anywhere]" data-testid="article-title">{c.title}</h1>
      {meta}
      {c.summary && <p className="mt-4 text-base leading-[1.7] text-muted-foreground [overflow-wrap:anywhere]">{c.summary}</p>}
      <KeyFactsView facts={b.key_facts} note={b.facts_note} />
      <div className="mt-6"><RichView doc={c.body} /></div>
      <ExamplesView items={b.examples} />
      <FaqView items={b.faq} />
      {!hideTags && c.tags.length > 0 && <div className="mt-6"><TagChips tags={c.tags} /></div>}
      {foot}
    </div>
  );
}

interface Feedback { mine: { helpful: boolean; reason: string | null } | null; summary: { yes: number; no: number; reasons: { reason: string; at: string }[] } | null }

/** "Bài này có giúp bạn không?": Có / Chưa rõ (Chưa rõ opens a one line reason). The author and reviewers see the totals and the reasons, never the names. */
function FeedbackBox({ id, isAuthor }: { id: string; isAuthor: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["knowledge", "feedback", id], queryFn: () => api<Feedback>("GET", `/knowledge/articles/${id}/feedback`) });
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const send = useMutation({
    mutationFn: (v: { helpful: boolean; reason?: string }) => api("POST", `/knowledge/articles/${id}/feedback`, v),
    onSuccess: (_d, v) => { setAsking(false); notify.ok(v.helpful ? "Cảm ơn bạn đã góp ý" : "Đã ghi nhận góp ý"); void qc.invalidateQueries({ queryKey: ["knowledge", "feedback", id] }); },
  });
  const mine = q.data?.mine;
  const sum = q.data?.summary;
  const pick = (on: boolean) => cn("!border-0 !bg-transparent !shadow-none", on && "!bg-primary-soft !text-primary");
  return (
    <section className="mt-6 flex flex-col gap-3" data-testid="article-feedback" aria-label="Góp ý bài">
      {!isAuthor && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-base text-muted-foreground">Bài này có giúp bạn không?</span>
          <div className="flex gap-1">
            <Button variant="secondary" aria-pressed={mine?.helpful === true} className={pick(mine?.helpful === true)} loading={send.isPending && send.variables?.helpful === true} onClick={() => send.mutate({ helpful: true })} data-testid="fb-yes"><ThumbsUp size={16} aria-hidden />Có</Button>
            <Button variant="secondary" aria-pressed={mine?.helpful === false} className={pick(mine?.helpful === false)} onClick={() => { setAsking(true); setReason(mine?.reason ?? ""); }} data-testid="fb-no"><ThumbsDown size={16} aria-hidden />Chưa rõ</Button>
          </div>
        </div>
      )}
      {asking && (
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); send.mutate({ helpful: false, reason: reason.trim() || undefined }); }}>
          <Input className="min-w-0 flex-1 basis-64" autoFocus maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Bài còn thiếu gì?" aria-label="Lý do chưa hữu ích" data-testid="fb-reason" />
          <Button type="submit" loading={send.isPending}>Gửi</Button>
          <Button variant="ghost" onClick={() => setAsking(false)}>Bỏ qua</Button>
        </form>
      )}
      <ErrorText error={send.error} />
      {sum && (
        <div className="rounded-card bg-card p-4 text-sm shadow-surface" data-testid="fb-summary">
          <p className="text-muted-foreground"><span className="num">{sum.yes}</span> người thấy hữu ích, <span className="num">{sum.no}</span> người thấy chưa.</p>
          {sum.reasons.length > 0 && <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 [overflow-wrap:anywhere]">{sum.reasons.slice(0, 10).map((r, n) => <li key={n}>{r.reason}</li>)}</ul>}
        </div>
      )}
    </section>
  );
}

/** The bar on top of the page when the article is in the viewer's reading path: the name, "bài N trên M", the progress and how many were read. */
function PathBar({ p }: { p: NonNullable<ArticleDetail["path"]> }) {
  const pct = p.total ? Math.round((p.read / p.total) * 100) : 0;
  return (
    <section aria-label="Lộ trình đọc" className="flex items-center gap-3 rounded-card bg-card px-4 py-3 shadow-surface" data-testid="path-bar">
      <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-foreground text-background"><ListChecks size={18} /></span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm"><span className="font-semibold">{p.name}</span><span className="text-muted-foreground"> · bài {p.position} trên {p.total}</span></p>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Tiến độ lộ trình"><div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} /></div>
      </div>
      <span className="shrink-0 text-xs text-muted-foreground">Đã đọc {p.read} bài</span>
    </section>
  );
}

/** "Tiếp theo trong lộ trình · bài N": marks this article as read, then opens the next one. */
function NextInPath({ id, p }: { id: string; p: NonNullable<ArticleDetail["path"]> }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const go = useMutation({
    mutationFn: async () => { if (!p.article_read) await api("POST", `/knowledge/articles/${id}/read`, {}); },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["knowledge"] }); if (p.next) void nav({ to: "/knowledge/$id", params: { id: p.next.id } }); else notify.ok("Đã đọc bài cuối của lộ trình"); },
  });
  const n = p.position + 1;
  return (
    <section aria-label="Tiếp theo trong lộ trình" className="mt-9 rounded-card bg-foreground px-6 py-5 text-background" data-testid="path-next">
      <p className="text-xs text-background/70">{p.next ? `Tiếp theo trong lộ trình · bài ${n}` : "Bài cuối của lộ trình"}</p>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-4">
        <p className="min-w-0 flex-1 text-lg leading-snug font-semibold [overflow-wrap:anywhere]">{p.next ? p.next.title : p.name}</p>
        <Button loading={go.isPending} onClick={() => go.mutate()} data-testid="path-read"><Check size={16} aria-hidden />{p.next ? (p.article_read ? `Sang bài ${n}` : `Đã đọc, sang bài ${n}`) : p.article_read ? "Đã đọc" : "Đã đọc, hoàn thành lộ trình"}</Button>
      </div>
      <ErrorText error={go.error} />
    </section>
  );
}

/** Headings of the table of contents: those of the body, and the headings of the blocks (marked `data-toc` with their short name). */
const TOC_SELECTOR = "[data-testid=rich-view] h2, [data-testid=rich-view] h3, [data-toc]";
const tocText = (e: Element) => e.getAttribute("data-toc") ?? e.textContent;

/** The heading of the body that is being read (the last one above the upper part of the screen), for the table of contents. */
function useActiveHeading(ready: boolean): string | null {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    let io: IntersectionObserver | null = null;
    const t = setTimeout(() => {
      const hs = [...document.querySelectorAll(TOC_SELECTOR)];
      if (!hs.length) return;
      const seen = new Set<Element>();
      io = new IntersectionObserver((entries) => {
        for (const e of entries) { if (e.isIntersecting) seen.add(e.target); else seen.delete(e.target); }
        const first = hs.find((h) => seen.has(h));
        if (first) setActive(tocText(first));
        else {
          const above = hs.filter((h) => h.getBoundingClientRect().top < 120);
          if (above.length) setActive(tocText(above[above.length - 1]!));
        }
      }, { rootMargin: "-56px 0px -65% 0px" });
      hs.forEach((h) => io!.observe(h));
    }, 200);
    return () => { clearTimeout(t); io?.disconnect(); };
  }, [ready]);
  return active;
}

export function ArticlePage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const nav = useNavigate();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<"unpublish" | "archive" | null>(null);
  const q = useQuery({ queryKey: ["knowledge", "article", id], retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2, queryFn: () => api<ArticleDetail>("GET", `/knowledge/articles/${id}`) });
  const rel = useQuery({ queryKey: ["knowledge", "related", id], queryFn: () => api<{ items: ArticleCard[] }>("GET", `/knowledge/articles/${id}/related`) });
  const act = useMutation({
    mutationFn: (op: "unpublish" | "archive") => api("POST", `/posts/${id}/${op}`, {}),
    onSuccess: (_d, op) => {
      void qc.invalidateQueries({ queryKey: ["knowledge"] });
      notify.ok(op === "unpublish" ? "Đã gỡ xuất bản" : "Đã lưu trữ bài");
      void nav({ to: "/knowledge" });
    },
  });
  const bookmark = useMutation({
    mutationFn: (saved: boolean) => api("POST", `/knowledge/articles/${id}/bookmark`, { saved }),
    onSuccess: (_d, saved) => { notify.ok(saved ? "Đã lưu bài" : "Đã bỏ lưu"); void qc.invalidateQueries({ queryKey: ["knowledge"] }); },
  });
  const download = async (fileId: string) => {
    const r = await api<{ url: string }>("GET", `/posts/${id}/files/${fileId}/download-url`);
    window.open(r.url, "_blank", "noopener");
  };
  const activeHead = useActiveHeading(!!q.data);
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const a = q.data;
  if (!a) return <p className="text-sm text-muted-foreground">Đang tải...</p>;
  const c = a.content;
  const b = blocksOf(c);
  const bodyHeads = headingsOf(c.body);
  const own = (t: string) => !bodyHeads.some((h) => h.text === t);
  const heads = [
    ...(b.key_facts.length || b.facts_note ? [{ level: 2, text: BLOCK_HEADS.facts }] : []),
    ...bodyHeads,
    ...(b.examples.length && own(BLOCK_HEADS.examples) ? [{ level: 2, text: BLOCK_HEADS.examples }] : []),
    ...(b.faq.length && own(BLOCK_HEADS.faq) ? [{ level: 2, text: BLOCK_HEADS.faq }] : []),
  ];
  const goto = (text: string) => [...document.querySelectorAll(TOC_SELECTOR)].find((e) => tocText(e) === text)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const approver = a.approved_by;
  return (
    <div className="mx-auto max-w-[1100px]">
      <PageTitle actions={<>
        {a.state === "published" && (
          <Button variant="ghost" aria-pressed={!!a.saved} loading={bookmark.isPending} onClick={() => bookmark.mutate(!a.saved)} data-testid="bookmark"><Bookmark size={16} aria-hidden className={cn(a.saved && "fill-current text-primary")} />{a.saved ? "Đã lưu" : "Lưu"}</Button>
        )}
        <Button variant="ghost" onClick={() => { void navigator.clipboard?.writeText(window.location.href).then(() => notify.ok("Đã sao chép link")); }} data-testid="copy-link"><Link2 size={16} aria-hidden />Sao chép liên kết</Button>
        {a.is_author && <Link to="/knowledge/soan/$id" params={{ id }} className={buttonClass({ variant: "ghost" })} data-testid="edit-article">Sửa bài</Link>}
        {(a.can_review || a.is_author) && (
          <Menu trigger={<Button variant="ghost" aria-label="Thao tác khác" className="!px-2"><MoreHorizontal size={18} aria-hidden /></Button>}>
            {a.can_review && <MenuItem onSelect={() => setConfirm("unpublish")} data-testid="unpublish">Gỡ xuất bản</MenuItem>}
            <MenuItem onSelect={() => setConfirm("archive")} data-testid="archive">Lưu trữ</MenuItem>
          </Menu>
        )}
      </>}>{c.category ? (CATEGORY_LABEL[c.category] ?? "Bài viết") : "Bài viết"}</PageTitle>
      <div className="grid items-start gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,712px)_272px] lg:justify-center">
        <div className="flex min-w-0 flex-col gap-6">
          {a.path && <PathBar p={a.path} />}
          <ArticleView
            content={c}
            state={a.state}
            hideTags
            meta={
              <div className="mt-4 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid="article-meta">
                <Avatar name={a.author.name} id={a.author.id} size="md" className="!size-8 shrink-0" />
                <span className="font-semibold [overflow-wrap:anywhere]">{a.author.name}</span>
                <span className="text-muted-foreground">{a.updated_at ?? a.published_at ? `Cập nhật ${shortDate(a.updated_at ?? a.published_at).slice(0, 5)} · ` : ""}{a.minutes ?? 1} phút đọc</span>
                {approver && (approver.self
                  ? <span className="inline-flex items-center gap-1 text-muted-foreground">Tác giả tự đăng</span>
                  : <span className="inline-flex items-center gap-1 font-medium text-ok"><ShieldCheck size={14} aria-hidden />{approver.name} đã duyệt</span>)}
              </div>
            }
            foot={
              a.attachments.length > 0 && (
                <section className="mt-6 border-t border-border-soft pt-4">
                  <h2 className="mb-1 text-base font-semibold">File đính kèm</h2>
                  <ul className="text-sm">
                    {a.attachments.map((f) => (
                      <li key={f.id}><button type="button" className="min-h-9 text-primary underline" onClick={() => void download(f.id)}>{f.filename}</button> <span className="text-muted-foreground">({Math.ceil(f.size_bytes / 1024)} KB)</span></li>
                    ))}
                  </ul>
                </section>
              )
            }
          />
          {a.path && <div className="mx-auto w-full max-w-[720px]"><NextInPath id={id} p={a.path} /></div>}
          <div className="mx-auto w-full max-w-[720px]"><FeedbackBox id={id} isAuthor={a.is_author} /></div>
        </div>
        <aside className="flex flex-col gap-5 text-sm lg:sticky lg:top-2" aria-label="Bên phải bài">
          {heads.length >= 3 && (
            <nav aria-label="Mục lục" data-testid="toc" className="flex flex-col gap-2">
              <h2 className="text-xs font-semibold text-muted-foreground">Trong bài này</h2>
              <ul className="flex flex-col border-l border-border-soft">{heads.map((h, n) => <li key={n}><button type="button" aria-current={activeHead === h.text ? "location" : undefined} className={cn("-ml-px min-h-[30px] w-full border-l-2 py-1 text-left leading-snug hover:text-primary", h.level === 3 ? "pl-6" : "pl-3", activeHead === h.text ? "border-primary font-medium text-primary" : "border-transparent text-muted-foreground")} onClick={() => goto(h.text)}>{h.text}</button></li>)}</ul>
            </nav>
          )}
          <AskAiCard prompt={b.ai_prompt} />
          <UsedBySkills items={a.used_by_skills ?? []} />
          {c.tags.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label="Thẻ" data-testid="article-tags">
              {c.tags.map((t) => <li key={t}><Link to="/knowledge" search={{ tag: t } as never} className="inline-flex h-7 items-center rounded-full bg-muted px-2.5 text-xs font-medium text-muted-foreground hover:text-primary">#{t}</Link></li>)}
            </ul>
          )}
          {!!rel.data?.items.length && (
            <section data-testid="related" className="flex flex-col gap-2 border-t border-border-soft pt-5">
              <h2 className="text-xs font-semibold text-muted-foreground">Bài liên quan</h2>
              <ul className="flex flex-col gap-2">{rel.data.items.map((r) => <li key={r.id}><Link to="/knowledge/$id" params={{ id: r.id }} className="[overflow-wrap:anywhere] text-foreground hover:text-primary">{r.title}</Link></li>)}</ul>
            </section>
          )}
        </aside>
      </div>
      <ErrorText error={act.error} />
      {confirm && (
        <ConfirmDialog
          title={confirm === "unpublish" ? "Gỡ xuất bản bài này?" : "Lưu trữ bài này?"}
          message={confirm === "unpublish" ? "Bài về lại nháp của tác giả, người đọc không thấy nữa." : "Bài ẩn khỏi danh sách và tìm kiếm. Có thể khôi phục ở Bài của tôi."}
          confirmLabel={confirm === "unpublish" ? "Gỡ xuất bản" : "Lưu trữ"}
          busy={act.isPending}
          onClose={() => setConfirm(null)}
          onConfirm={() => act.mutate(confirm)}
        />
      )}
    </div>
  );
}
