import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import type { JSONContent } from "@tiptap/react";
import { Eye } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { PersonChip } from "@/components/ui/person";
import { Button, ConfirmDialog, ErrorText, Input } from "@/components/ui/form";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api, ApiError, fmtTime } from "@/lib/api";
import { cn } from "@/lib/utils";
import { CATEGORY_LABEL, headingsOf, RichView, StateBadge, TagChips, TYPE_LABEL } from "../library/common";
import type { ArticleCard } from "./home";

export interface ArticleDetail {
  id: string;
  state: string;
  author: { id: string; name: string };
  published_at: string | null;
  updated_at: string | null;
  view_count: number;
  content: { title: string; summary: string; body: JSONContent | null; category: string | null; type: string | null; tags: string[]; for_sale: boolean };
  is_author: boolean;
  can_review: boolean;
  working: { version: number; status: string } | null;
  attachments: { id: string; filename: string; size_bytes: number }[];
}

/** The article as a reader sees it (badges, title, summary, tags, body). The reading page and the editor's preview both draw it; `meta` and `foot` are the page's own extras (author line, attachments). */
export function ArticleView({ content: c, state, meta, foot }: { content: ArticleDetail["content"]; state: string; meta?: React.ReactNode; foot?: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-[720px]">
      <div className="flex flex-wrap items-center gap-1.5">
        {c.category && <Badge tone="primary">{CATEGORY_LABEL[c.category] ?? c.category}</Badge>}
        {c.type && <Badge tone="info">{TYPE_LABEL[c.type] ?? c.type}</Badge>}
        {c.for_sale && <Badge tone="ai">Cho sale</Badge>}
        {state !== "published" && <StateBadge state={state} />}
      </div>
      <h1 className="mt-3 text-2xl leading-tight font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-3xl" data-testid="article-title">{c.title}</h1>
      {meta}
      <p className="mt-4 text-[15px] leading-[1.75] text-muted-foreground [overflow-wrap:anywhere]">{c.summary}</p>
      <div className="mt-3"><TagChips tags={c.tags} /></div>
      <div className="mt-5 border-t border-border-soft pt-5"><RichView doc={c.body} /></div>
      {foot}
    </div>
  );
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
    <section className="mt-8 flex flex-col gap-3 border-t border-border-soft pt-5" data-testid="article-feedback" aria-label="Góp ý bài">
      {!isAuthor && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium">Bài này có hữu ích không?</span>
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

/** The heading of the body that is being read (the last one above the upper part of the screen), for the table of contents. */
function useActiveHeading(ready: boolean): string | null {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    let io: IntersectionObserver | null = null;
    const t = setTimeout(() => {
      const hs = [...document.querySelectorAll("[data-testid=rich-view] h2, [data-testid=rich-view] h3")];
      if (!hs.length) return;
      const seen = new Set<Element>();
      io = new IntersectionObserver((entries) => {
        for (const e of entries) { if (e.isIntersecting) seen.add(e.target); else seen.delete(e.target); }
        const first = hs.find((h) => seen.has(h));
        if (first) setActive(first.textContent);
        else {
          const above = hs.filter((h) => h.getBoundingClientRect().top < 120);
          if (above.length) setActive(above[above.length - 1]!.textContent);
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
  const heads = headingsOf(c.body);
  return (
    <div className="mx-auto max-w-[1100px]">
      <article className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="min-w-0 rounded-card border border-border bg-card p-5 shadow-sm sm:p-8">
          <ArticleView
            content={c}
            state={a.state}
            meta={
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground" data-testid="article-meta">
                <PersonChip person={{ id: a.author.id, full_name: a.author.name }} />
                {a.published_at && <span>Xuất bản {fmtTime(a.published_at)}</span>}
                {a.updated_at && <span>Cập nhật {fmtTime(a.updated_at)}</span>}
                <span className="inline-flex items-center gap-1"><Eye size={14} aria-hidden />{a.view_count} lượt xem</span>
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
          <div className="mx-auto max-w-[720px]"><FeedbackBox id={id} isAuthor={a.is_author} /></div>
        </div>
        <aside className="flex flex-col gap-4 text-sm lg:sticky lg:top-2">
          {(a.is_author || a.can_review) && (
            <div className="flex flex-wrap gap-2">
              {a.is_author && <Link to="/knowledge/soan/$id" params={{ id }} className="inline-flex min-h-9 items-center rounded-md border border-border bg-card px-3 font-medium hover:bg-primary-soft">Sửa</Link>}
              {a.can_review && <Button variant="secondary" onClick={() => setConfirm("unpublish")} data-testid="unpublish">Gỡ xuất bản</Button>}
              <Button variant="secondary" onClick={() => setConfirm("archive")} data-testid="archive">Lưu trữ</Button>
            </div>
          )}
          {heads.length >= 3 && (
            <nav aria-label="Mục lục" data-testid="toc" className="rounded-card border border-border bg-card p-4 shadow-sm">
              <h2 className="mb-1 font-semibold">Mục lục</h2>
              <ul className="flex flex-col gap-0.5">{heads.map((h, n) => <li key={n} className={h.level === 3 ? "pl-3" : ""}><button type="button" aria-current={activeHead === h.text ? "location" : undefined} className={cn("min-h-8 text-left hover:text-primary", activeHead === h.text ? "font-medium text-primary" : "text-muted-foreground")} onClick={() => [...document.querySelectorAll("[data-testid=rich-view] h2, [data-testid=rich-view] h3")].find((e) => e.textContent === h.text)?.scrollIntoView({ behavior: "smooth" })}>{h.text}</button></li>)}</ul>
            </nav>
          )}
          {!!rel.data?.items.length && (
            <section data-testid="related" className="rounded-card border border-border bg-card p-4 shadow-sm">
              <h2 className="mb-1 font-semibold">Bài liên quan</h2>
              <ul className="flex flex-col gap-1.5">{rel.data.items.map((r) => <li key={r.id}><Link to="/knowledge/$id" params={{ id: r.id }} className="[overflow-wrap:anywhere] text-primary hover:underline">{r.title}</Link></li>)}</ul>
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
