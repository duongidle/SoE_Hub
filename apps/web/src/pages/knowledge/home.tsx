import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BookOpen, Briefcase, CheckSquare, Eye, FileText, FolderOpen, ListFilter, PenLine, RefreshCw, Sparkles, Tag, Users, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Button, buttonClass, ErrorText, PageTitle } from "@/components/ui/form";
import { Menu, MenuCheckItem } from "@/components/ui/dropdown";
import { MineList } from "./mine";
import { cn } from "@/lib/utils";
import { ReviewLink } from "../review/review-link";
import { Avatar } from "@/components/ui/person";
import { EmptyState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { can, useMe } from "@/lib/session";
import { useUrlState } from "@/lib/use-url-state";
import { formatRelative } from "@soe/shared";
import { CATEGORY_LABEL, ColorChip, SearchBox, Snippet, TYPE_LABEL } from "../library/common";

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
  view_count: number;
  snippet?: string;
}
const DEFAULTS = { q: "", category: "", type: "", tag: "", sort: "relevance", muc: "" };
type Search = typeof DEFAULTS;
/** Without a search text "độ khớp" means nothing: the list is the newest first. */
const qs = (s: Search, limit: number) => {
  const p = new URLSearchParams({ limit: String(limit), sort: s.q ? s.sort : s.sort === "relevance" ? "newest" : s.sort });
  if (s.q) p.set("q", s.q);
  if (s.category) p.set("category", s.category);
  if (s.type) p.set("type", s.type);
  if (s.tag) p.set("tag", s.tag);
  return p.toString();
};
export const shortDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" }) : "");

const shortDateShort = (iso: string) => new Date(iso).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });
const CAT_COLOR: Record<string, string> = { base_app: "blue", business: "green", changelog: "purple" };
const TYPE_COLOR: Record<string, string> = { guide: "purple", use_case: "orange" };
export function ArticleItem({ a }: { a: ArticleCard }) {
  return (
    <li className="flex flex-col gap-2.5 rounded-card bg-card p-[18px] shadow-surface transition-shadow hover:shadow-surface-hover" data-testid="article-card">
      <div className="flex flex-wrap items-center gap-1.5">
        {a.category && <ColorChip index={0} color={CAT_COLOR[a.category]}>{CATEGORY_LABEL[a.category] ?? a.category}</ColorChip>}
        {a.type && <ColorChip index={1} color={TYPE_COLOR[a.type]}>{TYPE_LABEL[a.type] ?? a.type}</ColorChip>}
        {a.for_sale && <ColorChip index={2} color="teal">Cho sale</ColorChip>}
      </div>
      <Link to="/knowledge/$id" params={{ id: a.id }} className="line-clamp-2 text-base leading-snug font-semibold text-foreground [overflow-wrap:anywhere] hover:text-primary">{a.title}</Link>
      {a.snippet ? <Snippet html={a.snippet} /> : <p className="line-clamp-2 text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{a.summary}</p>}
      <div className="mt-auto flex items-center justify-between gap-3 pt-1.5 text-xs text-muted-foreground">
        <span className="flex min-w-0 items-center gap-2" title={a.author.name}><Avatar name={a.author.name} /><span className="sr-only">{a.author.name}</span>{a.published_at && <span className="shrink-0">{shortDateShort(a.published_at)}</span>}</span>
        <span className="flex shrink-0 items-center gap-1 tabular-nums"><Eye size={14} aria-hidden />{a.view_count} lượt xem</span>
      </div>
    </li>
  );
}


const SORT_LABEL: Record<string, string> = { relevance: "Độ khớp", newest: "Mới nhất", views: "Xem nhiều" };
interface Counts { total: number; by_category: Record<string, number>; by_type: Record<string, number>; for_sale: number; mine: { total: number } }

/** The newest article as a dark card, two columns wide on desktop; the next card sits beside it. */
function Featured({ a }: { a: ArticleCard }) {
  return (
    <li className="xl:col-span-2">
      <Link to="/knowledge/$id" params={{ id: a.id }} className="flex h-full min-h-56 flex-col justify-end gap-2 rounded-card bg-foreground p-6 text-background transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-primary" data-testid="kn-featured">
        <span className="text-xs opacity-70">Mới cập nhật</span>
        <span className="line-clamp-2 text-[22px] font-semibold leading-snug [overflow-wrap:anywhere]">{a.title}</span>
        {a.summary && <span className="line-clamp-2 text-sm leading-relaxed opacity-80 [overflow-wrap:anywhere]">{a.summary}</span>}
        <span className="mt-1 flex min-w-0 items-center gap-2 text-xs opacity-80"><Avatar name={a.author.name} className="shrink-0 bg-card text-primary" /><span className="min-w-0 [overflow-wrap:anywhere]">{a.author.name}{a.published_at ? `, ${formatRelative(a.published_at)}` : ""}</span><span className="ml-auto flex items-center gap-1 tabular-nums"><Eye size={13} aria-hidden />{a.view_count}</span></span>
      </Link>
    </li>
  );
}

function TreeItem({ label, count, active, onClick, testid, icon: Icon }: { label: string; count?: number; active: boolean; onClick: () => void; testid?: string; icon: LucideIcon }) {
  return (
    <button type="button" onClick={onClick} aria-current={active ? "true" : undefined} data-testid={testid}
      className={cn("flex min-h-[34px] w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left text-[13px] transition-colors", active ? "bg-primary-soft font-semibold text-primary" : "text-foreground hover:bg-muted")}>
      <Icon size={16} aria-hidden strokeWidth={1.8} className={active ? "text-primary" : "text-foreground"} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count != null && <span className={cn("num text-xs tabular-nums", active ? "text-primary" : "text-faint")}>{count}</span>}
    </button>
  );
}

const CAT_ICON: Record<string, LucideIcon> = { base_app: CheckSquare, business: Briefcase, changelog: Sparkles, guide: RefreshCw, use_case: Users };

export function KnowledgeHomePage() {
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
  const featured = !mine && !s.q && !s.tag && s.sort !== "views" && !s.category && !s.type ? res.data?.[0] : undefined;
  const rest = featured ? res.data!.slice(1) : res.data;
  const total = res.data?.length;
  const tagList = (tags.data?.items ?? []).map((x) => x.tag);
  return (
    <div className="flex flex-col gap-4">
      <PageTitle actions={<>{canPost && <Link to="/knowledge" search={{ muc: "cua-toi" } as never} className={buttonClass({ variant: "ghost" })} data-testid="kn-mine-link">Bài viết của tôi</Link>}<ReviewLink kind="article" />{canPost && <Link to="/knowledge/soan" className={buttonClass()} data-testid="new-article"><PenLine size={14} aria-hidden />Viết bài</Link>}</>}>Knowledge</PageTitle>
      <div className="grid items-start gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="flex flex-col gap-4 lg:sticky lg:top-2" data-testid="kn-tree">
          <nav aria-label="Danh mục" className="flex flex-col gap-0.5">
            <TreeItem icon={BookOpen} label="Tất cả bài viết" count={c?.total} active={all} onClick={() => set({ category: "", type: "", muc: "" })} testid="kn-tree-all" />
            {canPost && <TreeItem icon={FileText} label="Bài viết của tôi" count={c?.mine.total} active={mine} onClick={() => set({ muc: "cua-toi", q: "", tag: "" })} testid="kn-tree-mine" />}
            {Object.entries(CATEGORY_LABEL).map(([v, l]) => <TreeItem key={v} icon={CAT_ICON[v] ?? CheckSquare} label={l} count={c?.by_category[v] ?? 0} active={!mine && s.category === v && !s.type} onClick={() => set({ category: v, type: "", muc: "" })} />)}
            {Object.entries(TYPE_LABEL).map(([v, l]) => <TreeItem key={v} icon={CAT_ICON[v] ?? CheckSquare} label={l} count={c?.by_type[v] ?? 0} active={!mine && s.type === v && !s.category} onClick={() => set({ type: v, category: "", muc: "" })} />)}
          </nav>
        </aside>
        <div className="flex min-w-0 flex-col gap-4">
          {mine ? <MineList kind="article" embedded /> : (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1 basis-72 lg:max-w-[420px]"><SearchBox value={text} onChange={setText} onSubmit={submit} label="Tìm bài" placeholder="Tìm bài viết, câu hỏi, từ khoá" testid="kn-search" /></div>
                {tagList.length > 0 && (
                  <Menu trigger={<Button variant="ghost" data-testid="popular-tags" aria-label={s.tag ? `Thẻ: #${s.tag}` : "Lọc theo thẻ"}><Tag size={14} aria-hidden /> {s.tag ? `#${s.tag}` : "Thẻ"}</Button>}>
                    {tagList.map((x) => <MenuCheckItem key={x} checked={s.tag === x} onSelect={() => pickTag(s.tag === x ? "" : x)}>#{x}</MenuCheckItem>)}
                  </Menu>
                )}
                <Menu trigger={<Button variant="ghost" className="ml-auto" aria-label="Sắp xếp"><ListFilter size={14} aria-hidden /> {SORT_LABEL[!s.q && s.sort === "relevance" ? "newest" : s.sort] ?? "Mới nhất"}</Button>}>
                  {Object.entries(SORT_LABEL).map(([k, l]) => <MenuCheckItem key={k} checked={(!s.q && s.sort === "relevance" ? "newest" : s.sort) === k} onSelect={() => set({ sort: k })}>{l}</MenuCheckItem>)}
                </Menu>
              </div>
              <ErrorText error={res.error} />
              {total === 0 && <EmptyState title="Không có bài nào khớp" hint="Thử bỏ bớt bộ lọc hoặc đổi từ khoá." icon={FolderOpen} />}
              <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="kn-results">{featured && <Featured a={featured} />}{rest?.map((a) => <ArticleItem key={a.id} a={a} />)}</ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
