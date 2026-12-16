import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TopAction } from "@/components/ui/top-action";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import type { JSONContent } from "@tiptap/react";
import { Eye, MoreHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/person";
import { Button, ConfirmDialog, ErrorText, Input, PageTitle } from "@/components/ui/form";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { CATEGORY_LABEL, headingsOf, RichView, StateBadge, TagChips, TYPE_LABEL } from "../library/common";
import { shortDate, type ArticleCard } from "./home";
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
  working: { version: number; status: string } | null;
  attachments: { id: string; filename: string; size_bytes: number }[];
}

/** The article as a reader sees it (badges, title, summary, "Nắm nhanh", body, examples, FAQ, tags). The reading page and the editor's preview both draw it; `meta` and `foot` are the page's own extras (author line, attachments). Empty blocks are not drawn. */
export function ArticleView({ content: c, state, meta, foot }: { content: ArticleDetail["content"]; state: string; meta?: React.ReactNode; foot?: React.ReactNode }) {
  const b = blocksOf(c);
  return (
    <div className="mx-auto max-w-[720px]">
      <div className="flex flex-wrap items-center gap-1.5">
        {c.category && <Badge tone="primary">{CATEGORY_LABEL[c.category] ?? c.category}</Badge>}
        {c.type && <Badge tone="info">{TYPE_LABEL[c.type] ?? c.type}</Badge>}
        {c.for_sale && <Badge tone="ai">Cho sale</Badge>}
        {state !== "published" && <StateBadge state={state} />}
      </div>
      <h1 className="mt-3 text-2xl leading-tight font-bold tracking-tight [overflow-wrap:anywhere] sm:text-[32px]" data-testid="article-title">{c.title}</h1>
      {meta}
      {c.summary && <p className="mt-5 text-base leading-[1.75] text-muted-foreground [overflow-wrap:anywhere]">{c.summary}</p>}
      <KeyFactsView facts={b.key_facts} note={b.facts_note} />
      <div className="mt-6"><RichView doc={c.body} /></div>
      <ExamplesView items={b.examples} />
      <FaqView items={b.faq} />
      {c.tags.length > 0 && <div className="mt-6"><TagChips tags={c.tags} /></div>}
      {foot}
    </div>
  );
}

/** Reading time in minutes (about 200 words a minute), counted from the text of the body. */
function readMinutes(doc: JSONContent | null): number {
  let words = 0;
  const walk = (n: JSONContent) => { if (n.text) words += n.text.trim().split(/\s+/).filter(Boolean).length; n.content?.forEach(walk); };
  if (doc) walk(doc);
  return Math.max(1, Math.round(words / 200));
}

interface Feedback { mine: { helpful: boolean; reason: string | null } | null; summary: { yes: number; no: number; reasons: { reason: string; at: string }[] } | null }

/** "Bài này có hữu ích không?": Có / Chưa (Chưa opens a one line reason). The author and reviewers see the totals and the reasons, never the names. */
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
  return (
    <section className="flex flex-col gap-3" data-testid="article-feedback" aria-label="Góp ý bài">
      {!isAuthor && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="w-full text-sm">Bài này có hữu ích không?</span>
          <div className="flex gap-2">
            <Button variant="secondary" aria-pressed={mine?.helpful === true} className={cn(mine?.helpful === true && "border-primary-border bg-primary-soft text-primary")} loading={send.isPending && send.variables?.helpful === true} onClick={() => send.mutate({ helpful: true })} data-testid="fb-yes">Có</Button>
            <Button variant="secondary" aria-pressed={mine?.helpful === false} className={cn(mine?.helpful === false && "border-primary-border bg-primary-soft text-primary")} onClick={() => { setAsking(true); setReason(mine?.reason ?? ""); }} data-testid="fb-no">Chưa</Button>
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
        <div className="text-sm" data-testid="fb-summary">
          <p className="text-muted-foreground"><span className="num">{sum.yes}</span> người thấy hữu ích, <span className="num">{sum.no}</span> người thấy chưa.</p>
          {sum.reasons.length > 0 && <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 [overflow-wrap:anywhere]">{sum.reasons.slice(0, 10).map((r, n) => <li key={n}>{r.reason}</li>)}</ul>}
        </div>
      )}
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
  const heads = [
    ...(b.key_facts.length || b.facts_note ? [{ level: 2, text: BLOCK_HEADS.facts }] : []),
    ...headingsOf(c.body),
    ...(b.examples.length ? [{ level: 2, text: BLOCK_HEADS.examples }] : []),
    ...(b.faq.length ? [{ level: 2, text: BLOCK_HEADS.faq }] : []),
  ];
  const goto = (text: string) => [...document.querySelectorAll(TOC_SELECTOR)].find((e) => tocText(e) === text)?.scrollIntoView({ behavior: "smooth", block: "start" });
  return (
    <div className="mx-auto max-w-[1210px]">
      <PageTitle actions={<>
        <TopAction op="copyLink" onClick={() => { void navigator.clipboard?.writeText(window.location.href).then(() => notify.ok("Đã sao chép link")); }} testid="copy-link" />
        {a.is_author && <TopAction op="edit" label="Sửa bài" to={`/knowledge/soan/${id}`} />}
        {(a.can_review || a.is_author) && (
          <Menu trigger={<Button variant="ghost" aria-label="Thao tác khác" className="!px-2"><MoreHorizontal size={18} aria-hidden /></Button>}>
            {a.can_review && <MenuItem onSelect={() => setConfirm("unpublish")} data-testid="unpublish">Gỡ xuất bản</MenuItem>}
            <MenuItem onSelect={() => setConfirm("archive")} data-testid="archive">Lưu trữ</MenuItem>
          </Menu>
        )}
      </>}>{c.category ? (CATEGORY_LABEL[c.category] ?? "Bài viết") : "Bài viết"}</PageTitle>
      <article className="grid items-start gap-10 lg:grid-cols-[minmax(0,800px)_260px] lg:justify-between">
        <div className="min-w-0 rounded-card bg-card px-5 py-6 shadow-surface sm:px-10 sm:py-8">
          <ArticleView
            content={c}
            state={a.state}
            meta={
              <div className="mt-4 flex min-w-0 items-center gap-3" data-testid="article-meta">
                <Avatar name={a.author.name} size="md" className="!size-8 shrink-0" />
                <span className="flex min-w-0 flex-col leading-snug"><span className="text-sm font-semibold [overflow-wrap:anywhere]">{a.author.name}</span><span className="text-[13px] text-muted-foreground">{a.updated_at ?? a.published_at ? `Cập nhật ${shortDate(a.updated_at ?? a.published_at)}, ` : ""}{readMinutes(c.body)} phút đọc</span></span>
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
        </div>
        <aside className="flex flex-col gap-5 rounded-card bg-card p-5 text-sm shadow-surface lg:sticky lg:top-2">
          {heads.length >= 3 && (
            <nav aria-label="Mục lục" data-testid="toc" className="flex flex-col gap-2 border-b border-border-soft pb-5">
              <h2 className="text-xs font-medium text-muted-foreground">Trong bài</h2>
              <ul className="flex flex-col border-l border-border-soft">{heads.map((h, n) => <li key={n}><button type="button" aria-current={activeHead === h.text ? "location" : undefined} className={cn("-ml-px min-h-[30px] w-full border-l-2 py-1 text-left leading-snug hover:text-primary", h.level === 3 ? "pl-6" : "pl-3", activeHead === h.text ? "border-primary font-medium text-primary" : "border-transparent text-muted-foreground")} onClick={() => goto(h.text)}>{h.text}</button></li>)}</ul>
            </nav>
          )}
          <div className="flex flex-col gap-2 text-muted-foreground"><span className="inline-flex items-center gap-2"><Eye size={16} aria-hidden strokeWidth={1.8} />{a.view_count} lượt xem</span></div>
          <AskAiCard prompt={b.ai_prompt} />
          <FeedbackBox id={id} isAuthor={a.is_author} />
          <UsedBySkills items={a.used_by_skills ?? []} plain />
          {!!rel.data?.items.length && (
            <section data-testid="related" className="flex flex-col gap-2 border-t border-border-soft pt-5">
              <h2 className="text-xs font-medium text-muted-foreground">Bài liên quan</h2>
              <ul className="flex flex-col gap-2">{rel.data.items.map((r) => <li key={r.id}><Link to="/knowledge/$id" params={{ id: r.id }} className="[overflow-wrap:anywhere] text-foreground hover:text-primary">{r.title}</Link></li>)}</ul>
            </section>
          )}
        </aside>
      </article>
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
