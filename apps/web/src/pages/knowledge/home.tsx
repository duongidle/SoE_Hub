import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BookOpen, CheckSquare, Eye, FileText, FolderOpen, ChevronDown, PanelLeftOpen, Plus, Search, Tag, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, buttonClass, ErrorText, PageTitle } from "@/components/ui/form";
import { ACTION_OPS } from "@/components/ui/action-icons";
import { useReviewQueue } from "../review/review-link";
import { SidePanel } from "@/components/ui/side-panel";
import { SIDE_ICON_CLASS, SIDE_RAIL_CLASS, SideGroupHead, SideSearchRow, sideRowClass, useCollapsed } from "../datahub/side-nav";
import { searchHotkeyProps } from "@/lib/search-hotkey";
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
  <p className={cn("flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground", className)}>
    <span className="max-w-full truncate font-medium text-foreground/80">{a.author.name}</span><span aria-hidden>·</span><span>{when(a)}</span><span aria-hidden>·</span>
    <span className="flex items-center gap-1 tabular-nums"><Eye size={13} aria-hidden />{a.view_count}<span className="sr-only"> lượt xem</span></span>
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
    <li className="flex gap-4 border-b border-border-soft py-4 first:pt-0 last:border-b-0" data-testid="article-card">
      <Link to="/knowledge/$id" params={{ id: a.id }} tabIndex={-1} aria-hidden className="w-28 shrink-0 self-start overflow-hidden rounded-lg sm:w-52"><ArticleCover url={a.cover_url} category={a.category} iconSize={22} className="rounded-lg" /></Link>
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
    <section aria-label="Bài nổi bật" className="grid gap-5 border-b border-border-soft pb-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" data-testid="kn-featured-block">
      <article className="flex min-w-0 flex-col gap-3" data-testid="kn-featured">
        <Link to="/knowledge/$id" params={{ id: lead.id }} tabIndex={-1} aria-hidden className="overflow-hidden rounded-card"><ArticleCover url={lead.cover_url} category={lead.category} eager iconSize={44} className="rounded-card" /></Link>
        <CategoryLabel a={lead} />
        <TitleLink a={lead} className="text-[22px] leading-tight font-bold sm:text-[26px]" />
        <p className="line-clamp-3 text-[15px] leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{lead.summary}</p>
        <Meta a={lead} />
      </article>
      {next.length > 0 && (
        <ol className="flex min-w-0 flex-col divide-y divide-border-soft self-start rounded-card bg-card px-4 shadow-surface" data-testid="kn-next">
          {next.map((a) => (
            <li key={a.id} className="flex flex-col gap-1 py-3.5" data-testid="article-card">
              <TitleLink a={a} className="line-clamp-2 text-[15px] leading-snug font-semibold" />
              <p className="text-xs text-muted-foreground">{when(a)} · {a.author.name}</p>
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

/** One icon of the collapsed panel (the 52px strip of Datahub): the name in the tooltip, the open one tinted, a small number at the corner. */
function RailItem({ icon: Icon, label, active, onClick, to, badge }: { icon: LucideIcon; label: string; active?: boolean; onClick?: () => void; to?: string; badge?: number }) {
  const cls = cn(SIDE_ICON_CLASS, active && "bg-primary-soft text-primary");
  const inner = (
    <>
      <Icon size={16} aria-hidden strokeWidth={1.8} />
      {badge != null && badge > 0 && <span className="num absolute right-0.5 top-0.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground">{badge}</span>}
    </>
  );
  return to ? <Link to={to} search={{ kind: "article" } as never} aria-label={label} title={label} className={cls}>{inner}</Link> : <button type="button" aria-label={label} title={label} aria-current={active ? "true" : undefined} onClick={onClick} className={cls}>{inner}</button>;
}

/** One row of the left panel: the shared row look of Datahub (`sideRowClass`), a 16px icon, a grey count at the right. A `to` makes it a link, otherwise a button. */
function TreeItem({ label, count, badge, active, onClick, to, testid, icon: Icon }: { label: string; count?: number; badge?: number; active?: boolean; onClick?: () => void; to?: string; testid?: string; icon: LucideIcon }) {
  const inner = (
    <>
      <Icon size={16} aria-hidden strokeWidth={1.8} className={cn("shrink-0", active ? "text-primary" : "text-muted-foreground")} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count != null && <span className="num text-xs font-normal tabular-nums text-faint">{count}</span>}
      {badge != null && badge > 0 && <span className="num min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground" data-testid="review-count">{badge}</span>}
    </>
  );
  const cls = sideRowClass(!!active, "w-full text-left");
  return to ? <Link to={to} search={{ kind: "article" } as never} data-testid={testid} className={cls}>{inner}</Link> : <button type="button" onClick={onClick} aria-current={active ? "true" : undefined} data-testid={testid} className={cls}>{inner}</button>;
}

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
  // The search field of the panel submits on Enter and after a short pause (as the old search box did).
  const submitRef = useRef(submit);
  useEffect(() => { submitRef.current = submit; });
  const firstText = useRef(true);
  useEffect(() => {
    if (firstText.current) { firstText.current = false; return; }
    const id = setTimeout(() => submitRef.current(), 300);
    return () => clearTimeout(id);
  }, [text]);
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
      {collapsed && (
        <aside aria-label="Danh mục (thu gọn)" className={cn(SIDE_RAIL_CLASS, "max-lg:hidden")} data-testid="kn-rail">
          <button type="button" aria-label="Mở rộng thanh trái" title="Mở rộng" onClick={() => setCollapsed(false)} className={SIDE_ICON_CLASS} data-testid="side-expand"><PanelLeftOpen size={16} aria-hidden /></button>
          {canPost && <Link to="/knowledge/soan" aria-label="Viết bài" title="Viết bài" className="inline-flex size-9 shrink-0 items-center justify-center rounded-[9px] bg-primary text-primary-foreground shadow-btn-primary hover:bg-primary-hover" data-testid="new-article"><Plus size={16} aria-hidden /></Link>}
          <button type="button" aria-label="Tìm bài" title="Tìm bài" onClick={() => { setCollapsed(false); setTimeout(() => document.querySelector<HTMLInputElement>('[data-testid="kn-search"]')?.focus(), 50); }} className={SIDE_ICON_CLASS}><Search size={16} aria-hidden /></button>
          <span className="my-1 h-px w-6 bg-border-soft" aria-hidden />
          <RailItem icon={BookOpen} label="Tất cả bài viết" active={all} onClick={() => set({ category: "", type: "", muc: "" })} />
          {Object.entries(CATEGORY_LABEL).map(([v, l]) => <RailItem key={v} icon={CAT_ICON[v] ?? CheckSquare} label={l} active={!mine && s.category === v && !s.type} onClick={() => set({ category: v, type: "", muc: "" })} />)}
          <span className="my-1 h-px w-6 bg-border-soft" aria-hidden />
          {Object.entries(TYPE_LABEL).map(([v, l]) => <RailItem key={v} icon={CAT_ICON[v] ?? CheckSquare} label={l} active={!mine && s.type === v && !s.category} onClick={() => set({ type: v, category: "", muc: "" })} />)}
          {(canPost || review.allowed) && <span className="my-1 h-px w-6 bg-border-soft" aria-hidden />}
          {canPost && <RailItem icon={FileText} label="Bài viết của tôi" active={mine} onClick={() => set({ muc: "cua-toi", q: "", tag: "" })} />}
          {review.allowed && <RailItem icon={ACTION_OPS.review.icon} label="Duyệt bài" to="/duyet" badge={review.n} />}
        </aside>
      )}
      <SidePanel className={cn("gap-0.5 max-lg:w-full max-lg:border-b max-lg:border-r-0 max-lg:px-4 max-lg:sm:px-6", collapsed && "lg:hidden")} data-testid="kn-tree">
        {canPost && <Link to="/knowledge/soan" className={buttonClass({ className: "mb-1.5 w-full justify-center !min-h-8 text-[13px]" })} data-testid="new-article"><Plus size={14} aria-hidden />Viết bài</Link>}
        <SideSearchRow value={text} onChange={setText} label="Tìm bài" onCollapse={() => setCollapsed(true)} collapseClass="max-lg:hidden" testid="kn-search" inputProps={searchHotkeyProps} />
        <SideGroupHead title="Danh mục" />
        <nav aria-label="Danh mục" className="flex flex-col gap-px">
          <TreeItem icon={BookOpen} label="Tất cả bài viết" count={c?.total} active={all} onClick={() => set({ category: "", type: "", muc: "" })} testid="kn-tree-all" />
          {Object.entries(CATEGORY_LABEL).map(([v, l]) => <TreeItem key={v} icon={CAT_ICON[v] ?? CheckSquare} label={l} count={c?.by_category[v] ?? 0} active={!mine && s.category === v && !s.type} onClick={() => set({ category: v, type: "", muc: "" })} />)}
        </nav>
        <SideGroupHead title="Loại bài" />
        <nav aria-label="Loại bài" className="flex flex-col gap-px">
          {Object.entries(TYPE_LABEL).map(([v, l]) => <TreeItem key={v} icon={CAT_ICON[v] ?? CheckSquare} label={l} count={c?.by_type[v] ?? 0} active={!mine && s.type === v && !s.category} onClick={() => set({ type: v, category: "", muc: "" })} />)}
        </nav>
        {(canPost || review.allowed) && <SideGroupHead title="Của tôi" />}
        <nav aria-label="Của tôi" className="flex flex-col gap-px">
          {canPost && <TreeItem icon={FileText} label="Bài viết của tôi" count={c?.mine.total} active={mine} onClick={() => set({ muc: "cua-toi", q: "", tag: "" })} testid="kn-tree-mine" />}
          {review.allowed && <TreeItem icon={ACTION_OPS.review.icon} label="Duyệt bài" badge={review.n} to="/duyet" testid="open-review" />}
        </nav>
      </SidePanel>
      <div className="relative flex min-w-0 flex-1 flex-col lg:min-h-0">
        <div className={cn("flex min-w-0 flex-1 flex-col gap-4 px-4 py-6 sm:px-6 lg:min-h-0 lg:overflow-y-auto")}>
          {mine ? <MineList kind="article" embedded /> : (
            <>
              <ErrorText error={res.error} />
              {total === 0 && <EmptyState title="Không có bài nào khớp" hint="Thử bỏ bớt bộ lọc hoặc đổi từ khoá." icon={FolderOpen} />}
              <div className={cn("grid items-start gap-6", landing && "xl:grid-cols-[minmax(0,1fr)_300px]")}>
                <div className="flex min-w-0 flex-col gap-6" data-testid="kn-results">
                  {lead && <Featured lead={lead} next={next} />}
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
                  {rows.length > 0 && <ul className="flex flex-col" data-testid="kn-list">{rows.map((a) => <ArticleItem key={a.id} a={a} />)}</ul>}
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
