import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BookOpen, CheckSquare, Eye, FileText, FolderOpen, ChevronDown, Tag } from "lucide-react";
import { useState } from "react";
import { Button, ErrorText, PageTitle } from "@/components/ui/form";
import { ACTION_OPS } from "@/components/ui/action-icons";
import { useReviewQueue } from "../review/review-link";
import { useCollapsed } from "../datahub/side-nav";
import { LibrarySide } from "../library/lib-side";
import { Menu, MenuCheckItem } from "@/components/ui/dropdown";
import { MineList } from "./mine";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { can, useMe } from "@/lib/session";
import { useUrlState } from "@/lib/use-url-state";
import { formatRelative } from "@soe/shared";
import { CATEGORY_LABEL, Snippet, TYPE_LABEL } from "../library/common";
import { UpdatedFilter, updatedParams, WeekBlock } from "../library/updated-filter";
import { ArticleCover, CAT_ICON } from "./cover";

export interface ArticleCard {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  category: string | null;
  type: string | null;
  for_sale: boolean;
  author: { id: string; name: string };
  published_at: string | null;
  updated_at: string | null;
  view_count: number;
  snippet?: string;
  /** Cover image address (the chosen file, else the first image of the body); null = the web draws one from the category. */
  cover_url: string | null;
}
/** Tile colours of the category row, from the theme tokens (light and dark). */
const CAT_TONE = ["bg-primary-soft text-primary", "bg-teal-bg text-teal", "bg-warn-bg text-warn", "bg-pink-bg text-pink", "bg-ok-bg text-ok", "bg-gray-bg text-gray"];
const DEFAULTS = { q: "", category: "", type: "", tag: "", sort: "relevance", muc: "", upd: "" };
/** `newest` is the old URL value of `updated_desc`. */
const sortOf = (s: Search) => (s.sort === "newest" ? "updated_desc" : !s.q && s.sort === "relevance" ? "updated_desc" : s.sort);
type Search = typeof DEFAULTS;
/** Without a search text "độ khớp" means nothing: the list is the newest first. */
const qs = (s: Search, limit: number) => {
  const p = new URLSearchParams({ limit: String(limit), sort: sortOf(s), ...updatedParams(s.upd) });
  if (s.q) p.set("q", s.q);
  if (s.category) p.set("category", s.category);
  if (s.type) p.set("type", s.type);
  if (s.tag) p.set("tag", s.tag);
  return p.toString();
};
export const shortDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" }) : "");

const when = (a: ArticleCard) => formatRelative(a.updated_at ?? a.published_at ?? "");
const Meta = ({ a, className }: { a: ArticleCard; className?: string }) => (
  <p className={cn("flex min-w-0 items-center gap-x-1.5 whitespace-nowrap text-xs text-muted-foreground", className)}>
    <span className="min-w-0 truncate font-medium text-foreground/80" title={a.author.name}>{a.author.name}</span><span aria-hidden className="shrink-0">·</span><span className="shrink-0">{when(a)}</span><span aria-hidden className="shrink-0">·</span>
    <span className="flex shrink-0 items-center gap-1 tabular-nums"><Eye size={13} aria-hidden />{a.view_count}<span className="sr-only"> lượt xem</span></span>
  </p>
);
const TitleLink = ({ a, className }: { a: ArticleCard; className?: string }) => (
  <Link to="/knowledge/$id" params={{ id: a.id }} className={cn("text-foreground [overflow-wrap:anywhere] hover:text-primary", className)}>{a.title}</Link>
);
const CategoryLabel = ({ a }: { a: ArticleCard }) => (
  <p className="flex flex-wrap items-center gap-x-2 text-[11px] font-semibold tracking-wide text-primary uppercase">
    {a.category && <span>{CATEGORY_LABEL[a.category] ?? a.category}</span>}
    {a.type && <span className="font-medium text-muted-foreground normal-case">{TYPE_LABEL[a.type] ?? a.type}</span>}
    {a.for_sale && <span className="font-medium text-teal normal-case">Cho sale</span>}
  </p>
);

/** One row of the list: small cover on the left, category label above the title, summary in two lines, author · time · views. */
export function ArticleItem({ a }: { a: ArticleCard }) {
  return (
    <li className="flex gap-4 rounded-card bg-card p-4 shadow-surface transition-shadow hover:shadow-surface-hover" data-testid="article-card">
      <Link to="/knowledge/$id" params={{ id: a.id }} tabIndex={-1} aria-hidden aria-label={a.title} className="w-28 shrink-0 self-start overflow-hidden rounded-lg sm:w-52"><ArticleCover url={a.cover_url} category={a.category} iconSize={22} className="rounded-lg" /></Link>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <CategoryLabel a={a} />
        <TitleLink a={a} className="line-clamp-2 text-base leading-snug font-semibold" />
        {a.snippet ? <Snippet html={a.snippet} /> : <p className="line-clamp-2 text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{a.summary}</p>}
        <Meta a={a} className="mt-auto pt-0.5" />
      </div>
    </li>
  );
}

/** The top block of the home page: the featured article (large cover, bold title, summary) and the next few as title + time. */
function Featured({ lead, next }: { lead: ArticleCard; next: ArticleCard[] }) {
  return (
    <section aria-label="Bài nổi bật" className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" data-testid="kn-featured-block">
      <article className="flex min-w-0 flex-col gap-3 rounded-card bg-card p-4 shadow-surface transition-shadow hover:shadow-surface-hover" data-testid="kn-featured">
        <Link to="/knowledge/$id" params={{ id: lead.id }} tabIndex={-1} aria-hidden aria-label={lead.title} className="overflow-hidden rounded-lg"><ArticleCover url={lead.cover_url} category={lead.category} eager iconSize={44} className="rounded-lg" /></Link>
        <CategoryLabel a={lead} />
        <TitleLink a={lead} className="text-[22px] leading-tight font-bold sm:text-[26px]" />
        <p className="line-clamp-3 text-[15px] leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{lead.summary}</p>
        <Meta a={lead} />
      </article>
      {next.length > 0 && (
        <ol className="flex min-w-0 flex-col divide-y divide-border-soft self-start rounded-card bg-card px-4 shadow-surface" data-testid="kn-next">
          {next.map((a) => (
            <li key={a.id} className="flex min-w-0 flex-col gap-1 py-3.5" data-testid="article-card">
              <TitleLink a={a} className="line-clamp-2 text-[15px] leading-snug font-semibold" />
              <p className="truncate text-xs text-muted-foreground" title={a.author.name}>{when(a)} · {a.author.name}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

const SideBox = ({ title, testid, children }: { title: string; testid: string; children: React.ReactNode }) => (
  <section aria-label={title} data-testid={testid} className="flex flex-col gap-2.5 rounded-card bg-card p-4 shadow-surface">
    <h2 className="text-[13px] font-semibold text-foreground">{title}</h2>
    {children}
  </section>
);


const SORT_LABEL: Record<string, string> = { relevance: "Độ khớp", updated_desc: "Mới cập nhật", updated_asc: "Cũ nhất", views: "Xem nhiều" };
interface Counts { total: number; by_category: Record<string, number>; by_type: Record<string, number>; for_sale: number; mine: { total: number } }

export function KnowledgeHomePage() {
  const [collapsed, setCollapsed] = useCollapsed("soe.knowledge.sidenav.collapsed");
  const review = useReviewQueue("article");
  const me = useMe().data;
  const [s, set] = useUrlState(DEFAULTS);
  const mine = s.muc === "cua-toi";
  const [text, setText] = useState(s.tag ? `#${s.tag}` : s.q);
  const res = useQuery({ queryKey: ["knowledge", "search", s], enabled: !mine, queryFn: () => api<ArticleCard[]>("GET", `/knowledge/search?${qs(s, 30)}`) });
  const tags = useQuery({ queryKey: ["knowledge", "tags", "popular"], queryFn: () => api<{ items: { tag: string; count: number }[] }>("GET", "/knowledge/tags?limit=8") });
  const counts = useQuery({ queryKey: ["knowledge", "counts"], queryFn: () => api<Counts>("GET", "/knowledge/counts") });
  const canPost = can(me, "knowledge:article:post");
  const submit = () => {
    const t = text.trim();
    if (t.startsWith("#")) set({ q: "", tag: t.slice(1).trim().toLowerCase(), muc: "" });
    else set({ q: t, tag: "", sort: t ? "relevance" : s.sort, muc: "" });
  };
  const pickTag = (t: string) => { setText(t ? `#${t}` : ""); set({ tag: t, q: "", muc: "" }); };
  const c = counts.data;
  const all = !mine && !s.category && !s.type;
  const showWeek = !mine && !s.q && !s.tag && !s.category && !s.type && !s.upd;
  const week = useQuery({ queryKey: ["knowledge", "week"], enabled: showWeek, queryFn: () => api<ArticleCard[]>("GET", "/knowledge/search?limit=6&sort=updated_desc&updated_within=7d") });
  const landing = showWeek && sortOf(s) === "updated_desc";
  const viewed = useQuery({ queryKey: ["knowledge", "viewed"], enabled: landing, queryFn: () => api<ArticleCard[]>("GET", "/knowledge/search?limit=5&sort=views") });
  const total = res.data?.length;
  const items = res.data ?? [];
  const lead = landing ? items[0] : undefined;
  const next = landing ? items.slice(1, 5) : [];
  const rows = landing ? items.slice(lead ? 5 : 0) : items;
  const tagList = (tags.data?.items ?? []).map((x) => x.tag);
  return (
    <div className="flex min-h-0 flex-1 flex-col max-lg:overflow-y-auto lg:flex-row lg:overflow-hidden">
      <PageTitle>Knowledge</PageTitle>
      <LibrarySide
        collapsed={collapsed} setCollapsed={setCollapsed} label="Danh mục"
        action={canPost ? { label: "Viết bài", testid: "new-article", to: "/knowledge/soan" } : null}
        search={{ value: text, onChange: setText, label: "Tìm bài", testid: "kn-search", onSubmit: submit }}
        groups={[
          { title: "Danh mục", items: [
            { key: "all", icon: BookOpen, label: "Tất cả bài viết", count: c?.total, active: all, onClick: () => set({ category: "", type: "", muc: "" }), testid: "kn-tree-all" },
            ...Object.entries(CATEGORY_LABEL).map(([v, l]) => ({ key: v, icon: CAT_ICON[v] ?? CheckSquare, label: l, count: c?.by_category[v] ?? 0, active: !mine && s.category === v && !s.type, onClick: () => set({ category: v, type: "", muc: "" }) })),
          ] },
          { title: "Loại bài", items: Object.entries(TYPE_LABEL).map(([v, l]) => ({ key: v, icon: CAT_ICON[v] ?? CheckSquare, label: l, count: c?.by_type[v] ?? 0, active: !mine && s.type === v && !s.category, onClick: () => set({ type: v, category: "", muc: "" }) })) },
          { title: "Của tôi", items: [
            ...(canPost ? [{ key: "mine", icon: FileText, label: "Bài viết của tôi", count: c?.mine.total, active: mine, onClick: () => set({ muc: "cua-toi", q: "", tag: "" }), testid: "kn-tree-mine" }] : []),
            ...(review.allowed ? [{ key: "review", icon: ACTION_OPS.review.icon, label: "Duyệt bài", badge: review.n, to: "/duyet", search: { kind: "article" }, testid: "open-review" }] : []),
          ] },
        ]}
      />
      <div className="relative flex min-w-0 flex-1 flex-col lg:min-h-0">
        <div className={cn("flex min-w-0 flex-1 flex-col gap-4 px-4 py-6 sm:px-6 lg:min-h-0 lg:overflow-y-auto")}>
          {mine ? <MineList kind="article" embedded /> : (
            <>
              <ErrorText error={res.error} />
              {total === 0 && <EmptyState title="Không có bài nào khớp" hint="Thử bỏ bớt bộ lọc hoặc đổi từ khoá." icon={FolderOpen} />}
              <div className={cn("grid items-start gap-6", landing && "xl:grid-cols-[minmax(0,1fr)_300px]")}>
                <div className="flex min-w-0 flex-col gap-6" data-testid="kn-results">
                  {lead && <Featured lead={lead} next={next} />}
                  {landing && c && (
                    <section aria-label="Đọc theo danh mục" className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6" data-testid="kn-cats">
                      {Object.entries(CATEGORY_LABEL).filter(([v]) => (c.by_category[v] ?? 0) > 0).map(([v, l], i) => {
                        const I = CAT_ICON[v] ?? CheckSquare;
                        return (
                          <button key={v} type="button" onClick={() => set({ category: v, type: "", muc: "" })} className="flex min-w-0 cursor-pointer items-center gap-3 rounded-xl border border-border-soft bg-card p-3 text-left transition-colors hover:bg-muted/40" data-testid="kn-cat">
                            <span aria-hidden className={cn("flex size-9 shrink-0 items-center justify-center rounded-[10px]", CAT_TONE[i % CAT_TONE.length])}><I size={16} strokeWidth={1.8} /></span>
                            <span className="min-w-0"><span className="block truncate text-[13px] font-semibold">{l}</span><span className="num block text-xs text-muted-foreground">{c.by_category[v]} bài</span></span>
                          </button>
                        );
                      })}
                    </section>
                  )}
                  <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1" data-testid="kn-tools">
                {tagList.length > 0 && (
                  <Menu trigger={<Button variant="ghost" data-testid="popular-tags" aria-label={s.tag ? `Thẻ: #${s.tag}` : "Lọc theo thẻ"}><Tag size={14} aria-hidden /> {s.tag ? `#${s.tag}` : "Thẻ"}</Button>}>
                    {tagList.map((x) => <MenuCheckItem key={x} checked={s.tag === x} onSelect={() => pickTag(s.tag === x ? "" : x)}>#{x}</MenuCheckItem>)}
                  </Menu>
                )}
                <span className="shrink-0"><UpdatedFilter value={s.upd} onChange={(v) => set({ upd: v })} /></span>
                <Menu trigger={<Button variant="ghost" className="shrink-0 !gap-1.5 !px-2" aria-label="Sắp xếp"><span className="font-normal text-muted-foreground">Sắp xếp</span> <span className="font-semibold">{SORT_LABEL[sortOf(s)] ?? "Mới cập nhật"}</span> <ChevronDown size={14} aria-hidden className="text-muted-foreground" /></Button>}>
                  {Object.entries(SORT_LABEL).filter(([k]) => k !== "relevance" || s.q).map(([k, l]) => <MenuCheckItem key={k} checked={sortOf(s) === k} onSelect={() => set({ sort: k })}>{l}</MenuCheckItem>)}
                </Menu>
                  </div>
                  {rows.length > 0 && <ul className="flex flex-col gap-3" data-testid="kn-list">{rows.map((a) => <ArticleItem key={a.id} a={a} />)}</ul>}
                </div>
                {landing && (
                  <aside className="flex min-w-0 flex-col gap-4" aria-label="Khối bên phải" data-testid="kn-aside">
                    {tagList.length > 0 && (
                      <SideBox title="Chủ đề hot" testid="kn-hot">
                        <div className="flex flex-wrap gap-1.5">
                          {(tags.data?.items ?? []).map((x) => (
                            <button key={x.tag} type="button" onClick={() => pickTag(x.tag)} className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:border-primary hover:text-primary">
                              #{x.tag}<span className="num text-faint tabular-nums">{x.count}</span>
                            </button>
                          ))}
                        </div>
                      </SideBox>
                    )}
                    <WeekBlock title="Mới trong tuần" testid="kn-week" to="/knowledge/$id" single items={week.data?.map((a) => ({ id: a.id, title: a.title, meta: `${a.author.name} · ${a.updated_at && a.published_at && new Date(a.updated_at).getTime() - new Date(a.published_at).getTime() > 60_000 ? "Cập nhật" : "Mới"} ${formatRelative(a.updated_at ?? a.published_at ?? "")}` }))} />
                    {(viewed.data?.length ?? 0) > 0 && (
                      <SideBox title="Xem nhiều" testid="kn-viewed">
                        <ol className="flex flex-col">
                          {viewed.data!.map((a, i) => (
                            <li key={a.id} className="flex gap-3 border-b border-border-soft py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                              <span className="num w-4 shrink-0 text-[15px] font-bold text-primary tabular-nums">{i + 1}</span>
                              <span className="flex min-w-0 flex-col gap-0.5">
                                <TitleLink a={a} className="line-clamp-2 text-[13px] leading-snug font-medium" />
                                <span className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums"><Eye size={12} aria-hidden />{a.view_count} lượt xem</span>
                              </span>
                            </li>
                          ))}
                        </ol>
                      </SideBox>
                    )}
                  </aside>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
