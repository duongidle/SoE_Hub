import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Eye, FolderOpen, PenLine } from "lucide-react";
import { useState } from "react";
import { buttonClass, ErrorText, PageTitle, Select } from "@/components/ui/form";
import { MineList } from "./mine";
import { cn } from "@/lib/utils";
import { ReviewLink } from "../review/review-link";
import { PersonChip } from "@/components/ui/person";
import { EmptyState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { can, useMe } from "@/lib/session";
import { useUrlState } from "@/lib/use-url-state";
import { CATEGORY_LABEL, ColorChip, SearchBox, Snippet, TagStrip, TYPE_LABEL } from "../library/common";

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

const CAT_COLOR: Record<string, string> = { base_app: "blue", business: "green" };
const TYPE_COLOR: Record<string, string> = { guide: "purple", use_case: "orange" };
const PILL = "rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground";

export function ArticleItem({ a }: { a: ArticleCard }) {
  return (
    <li className="flex flex-col gap-2 rounded-card border border-border bg-card p-4 shadow-2xs transition-shadow hover:shadow-md" data-testid="article-card">
      <div className="flex flex-wrap items-center gap-1.5">
        {a.category && <ColorChip index={0} color={CAT_COLOR[a.category]}>{CATEGORY_LABEL[a.category] ?? a.category}</ColorChip>}
        {a.type && <ColorChip index={1} color={TYPE_COLOR[a.type]}>{TYPE_LABEL[a.type] ?? a.type}</ColorChip>}
        {a.for_sale && <ColorChip index={2} color="teal">Cho sale</ColorChip>}
      </div>
      <Link to="/knowledge/$id" params={{ id: a.id }} className="line-clamp-2 text-base leading-snug font-semibold text-foreground [overflow-wrap:anywhere] hover:text-primary">{a.title}</Link>
      {a.snippet ? <Snippet html={a.snippet} /> : <p className="line-clamp-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{a.summary}</p>}
      {a.tags.length > 0 && <div className="flex flex-wrap gap-1">{a.tags.slice(0, 4).map((t) => <span key={t} className={PILL}>#{t}</span>)}</div>}
      <div className="mt-auto flex items-center justify-between gap-3 border-t border-border-soft pt-2 text-[11px] text-muted-foreground">
        <span className="flex min-w-0 items-center gap-1.5 [&_button>span:last-child]:truncate [&_button>span:last-child]:[overflow-wrap:normal] [&_button]:text-[11px]"><PersonChip className="min-w-0" person={{ id: a.author.id, full_name: a.author.name }} />{a.published_at && <span className="shrink-0">· {shortDate(a.published_at)}</span>}</span>
        <span className="flex shrink-0 items-center gap-1 tabular-nums"><Eye size={14} aria-hidden />{a.view_count}</span>
      </div>
    </li>
  );
}

/** "Xem nhiều": the most viewed articles, under the category tree. */
function TopViewed() {
  const q = useQuery({ queryKey: ["knowledge", "top"], queryFn: () => api<ArticleCard[]>("GET", "/knowledge/search?limit=5&sort=views") });
  if (!q.data?.length) return null;
  return (
    <section className="flex flex-col gap-2 border-t border-border-soft pt-4" data-testid="kn-top" aria-label="Xem nhiều">
      <h2 className="px-2 text-xs font-medium text-muted-foreground">Xem nhiều</h2>
      <ol className="flex flex-col gap-2.5">
        {q.data.map((a, n) => (
          <li key={a.id} className="flex gap-2.5 px-2">
            <span className="num mt-0.5 w-4 shrink-0 text-xs text-faint">{n + 1}</span>
            <div className="min-w-0">
              <Link to="/knowledge/$id" params={{ id: a.id }} className="line-clamp-2 text-[13px] leading-snug [overflow-wrap:anywhere] hover:text-primary">{a.title}</Link>
              <div className="truncate text-xs text-muted-foreground">{a.view_count} lượt xem</div>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

interface Counts { total: number; by_category: Record<string, number>; by_type: Record<string, number>; for_sale: number; mine: { total: number } }

/** The newest article as a dark card above the list. */
function Featured({ a }: { a: ArticleCard }) {
  return (
    <Link to="/knowledge/$id" params={{ id: a.id }} className="flex flex-col gap-2 rounded-card bg-foreground p-5 text-background transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-primary" data-testid="kn-featured">
      <span className="text-xs opacity-70">Mới nhất{a.published_at ? ` · ${shortDate(a.published_at)}` : ""}</span>
      <span className="line-clamp-2 text-lg font-semibold leading-snug [overflow-wrap:anywhere]">{a.title}</span>
      {a.summary && <span className="line-clamp-2 text-[13px] leading-relaxed opacity-80 [overflow-wrap:anywhere]">{a.summary}</span>}
      <span className="mt-1 flex items-center gap-3 text-xs opacity-70"><span>{a.author.name}</span><span className="flex items-center gap-1 tabular-nums"><Eye size={13} aria-hidden />{a.view_count}</span></span>
    </Link>
  );
}

function TreeItem({ label, count, active, onClick, testid }: { label: string; count?: number; active: boolean; onClick: () => void; testid?: string }) {
  return (
    <button type="button" onClick={onClick} aria-current={active ? "true" : undefined} data-testid={testid}
      className={cn("flex min-h-9 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-[13px] transition-colors", active ? "bg-primary-soft font-medium text-primary" : "text-foreground hover:bg-muted")}>
      <span className="truncate">{label}</span>
      {count != null && <span className={cn("num text-xs tabular-nums", active ? "text-primary" : "text-faint")}>{count}</span>}
    </button>
  );
}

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
  return (
    <div className="flex flex-col gap-4">
      <PageTitle actions={<><ReviewLink kind="article" />{canPost && <Link to="/knowledge/soan" className={buttonClass()} data-testid="new-article"><PenLine size={14} aria-hidden />Viết bài</Link>}</>}>Knowledge</PageTitle>
      <div className="grid items-start gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
        <aside className="flex flex-col gap-4 lg:sticky lg:top-2" data-testid="kn-tree">
          <nav aria-label="Danh mục" className="flex flex-col gap-0.5">
            <TreeItem label="Tất cả bài viết" count={c?.total} active={all} onClick={() => set({ category: "", type: "", muc: "" })} testid="kn-tree-all" />
            {Object.entries(CATEGORY_LABEL).map(([v, l]) => <TreeItem key={v} label={l} count={c?.by_category[v] ?? 0} active={!mine && s.category === v && !s.type} onClick={() => set({ category: v, type: "", muc: "" })} />)}
            {Object.entries(TYPE_LABEL).map(([v, l]) => <TreeItem key={v} label={l} count={c?.by_type[v] ?? 0} active={!mine && s.type === v && !s.category} onClick={() => set({ type: v, category: "", muc: "" })} />)}
            {canPost && (
              <>
                <span className="mt-2 border-t border-border-soft" aria-hidden />
                <TreeItem label="Bài viết của tôi" count={c?.mine.total} active={mine} onClick={() => set({ muc: "cua-toi", q: "", tag: "" })} testid="kn-tree-mine" />
              </>
            )}
          </nav>
          <TopViewed />
        </aside>
        <div className="flex min-w-0 flex-col gap-4">
          {mine ? <MineList kind="article" embedded /> : (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1 basis-72"><SearchBox value={text} onChange={setText} onSubmit={submit} label="Tìm bài" placeholder="Tìm bài viết hoặc gõ #thẻ" testid="kn-search" /></div>
                <Select className="h-9 min-h-9 w-auto text-xs sm:min-h-9" aria-label="Sắp xếp" value={s.sort} onChange={(e) => set({ sort: e.target.value })}>
                  <option value="relevance">Sắp xếp: Độ khớp</option>
                  <option value="newest">Sắp xếp: Mới nhất</option>
                  <option value="views">Sắp xếp: Xem nhiều</option>
                </Select>
              </div>
              <TagStrip tags={(tags.data?.items ?? []).map((t) => t.tag)} active={s.tag} onPick={pickTag} />
              <ErrorText error={res.error} />
              {total === 0 && <EmptyState title="Không có bài nào khớp" hint="Thử bỏ bớt bộ lọc hoặc đổi từ khoá." icon={FolderOpen} />}
              {featured && <Featured a={featured} />}
              <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="kn-results">{rest?.map((a) => <ArticleItem key={a.id} a={a} />)}</ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
