import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Route, Bookmark, BookOpen, Bot, Check, CheckSquare, ChevronDown, Eye, FileText, FolderOpen, Flame, ListChecks, Tag } from "lucide-react";
import { useState } from "react";
import { Button, ErrorText, PageTitle } from "@/components/ui/form";
import { ACTION_OPS } from "@/components/ui/action-icons";
import { Avatar } from "@/components/ui/person";
import { useReviewQueue } from "../review/review-link";
import { useCollapsed } from "../datahub/side-nav";
import { LibrarySide } from "../library/lib-side";
import { Menu, MenuCheckItem } from "@/components/ui/dropdown";
import { MineList } from "./mine";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { can, useMe } from "@/lib/session";
import { canManageLib } from "../library/manage";
import { useUrlState } from "@/lib/use-url-state";
import { CATEGORY_LABEL, Snippet, TYPE_LABEL } from "../library/common";
import { UpdatedFilter, updatedParams } from "../library/updated-filter";
import { ArticleCover, CAT_ICON, catStyle } from "./cover";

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
  saved?: boolean;
  words?: number;
  /** Reading time in minutes, counted by the server (200 words a minute). */
  minutes?: number;
  approved_by?: { id: string; name: string; at: string; self: boolean } | null;
}

/** The reading path of the viewer (`knowledge.path.mine`): stages with their state, the next article to read. */
export interface PathStage { index: number; name: string; total: number; read: number; state: "done" | "reading" | "todo"; articles: { id: string; title: string; minutes: number; read: boolean }[] }
export interface MyPath { id: string; name: string; description: string; total: number; read: number; done: boolean; current_stage: number; stages: PathStage[]; next: { id: string; title: string; stage: string } | null }

const DEFAULTS = { q: "", category: "", type: "", tag: "", sort: "relevance", muc: "", upd: "", all: "" };
/** `newest` is the old URL value of `updated_desc`. */
const sortOf = (s: Search) => (s.muc === "da-luu" ? "saved_desc" : s.sort === "newest" ? "updated_desc" : !s.q && s.sort === "relevance" ? "updated_desc" : s.sort);
type Search = typeof DEFAULTS;
/** Without a search text "độ khớp" means nothing: the list is the newest first. */
const qs = (s: Search, limit: number) => {
  const p = new URLSearchParams({ limit: String(limit), sort: sortOf(s), ...updatedParams(s.upd) });
  if (s.q) p.set("q", s.q);
  if (s.category) p.set("category", s.category);
  if (s.type) p.set("type", s.type);
  if (s.tag) p.set("tag", s.tag);
  if (s.muc === "da-luu") p.set("saved", "true");
  return p.toString();
};
export const shortDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" }) : "");
const dayKey = (d: Date) => d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate();
/** "Hôm nay", "Hôm qua", else "14/12" (with the year when it is not this year). */
export function dayLabel(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  if (dayKey(d) === dayKey(now)) return "Hôm nay";
  if (dayKey(d) === dayKey(new Date(now.getTime() - 86_400_000))) return "Hôm qua";
  const dm = d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });
  return d.getFullYear() === now.getFullYear() ? dm : `${dm}/${d.getFullYear()}`;
}
const when = (a: ArticleCard) => dayLabel(a.updated_at ?? a.published_at);

const TitleLink = ({ a, className }: { a: ArticleCard; className?: string }) => (
  <Link to="/knowledge/$id" params={{ id: a.id }} className={cn("text-foreground [overflow-wrap:anywhere] hover:text-primary", className)}>{a.title}</Link>
);
/** "Ứng dụng Base · Hướng dẫn · Cho sale": the category in its colour, the type in grey, the "Cho sale" chip. */
const CategoryLabel = ({ a, className }: { a: ArticleCard; className?: string }) => (
  <p className={cn("flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs", className)}>
    {a.category && <span className={cn("font-medium", catStyle(a.category).text)}>{CATEGORY_LABEL[a.category] ?? a.category}</span>}
    {a.type && <span className="text-muted-foreground">{TYPE_LABEL[a.type] ?? a.type}</span>}
    {a.for_sale && <span className="rounded-md bg-teal-bg px-1.5 font-medium text-teal">Cho sale</span>}
  </p>
);

/** One row of the list "Bài mới": category icon tile, label line, title, one line of summary, author · day · views. */
export function ArticleItem({ a }: { a: ArticleCard }) {
  const I = (a.category && CAT_ICON[a.category]) || FileText;
  return (
    <li className="flex gap-4 px-5 py-4" data-testid="article-card">
      <span aria-hidden className={cn("mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl", catStyle(a.category).tile)}><I size={20} strokeWidth={1.7} /></span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <CategoryLabel a={a} />
        <TitleLink a={a} className="line-clamp-2 text-base leading-snug font-semibold" />
        {a.snippet ? <Snippet html={a.snippet} /> : <p className="line-clamp-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">{a.summary}</p>}
        <p className="mt-0.5 flex min-w-0 items-center gap-x-2 whitespace-nowrap text-xs text-muted-foreground">
          <Avatar name={a.author.name} id={a.author.id} size="sm" className="!size-5 shrink-0" />
          <span className="min-w-0 truncate" title={a.author.name}>{a.author.name}</span>
          <span className="shrink-0">{when(a)}</span>
          <span className="flex shrink-0 items-center gap-1 tabular-nums"><Eye size={13} aria-hidden />{a.view_count}<span className="sr-only"> lượt xem</span></span>
        </p>
      </div>
    </li>
  );
}

/** The dark strip "Lộ trình cho sale mới": the stages (done, being read, not started) and the button to the next article. Not drawn when the viewer has no path. */
function PathBanner({ path }: { path: MyPath }) {
  return (
    <section aria-label={path.name} className="rounded-card bg-foreground p-6 text-background" data-testid="kn-path">
      <div className="flex flex-wrap items-center gap-4">
        <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-background/10"><ListChecks size={22} /></span>
        <div className="min-w-0 flex-1 basis-56">
          <h2 className="text-lg font-semibold">{path.name}</h2>
          <p className="text-sm text-background/70">{path.description || `${path.total} bài, đọc theo thứ tự.`} Bạn đã đọc {path.read}/{path.total}.</p>
        </div>
        {path.next && (
          <Link to="/knowledge/$id" params={{ id: path.next.id }} className="inline-flex min-h-10 items-center gap-2 rounded-[10px] bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover" data-testid="kn-path-next">
            Đọc tiếp bài {path.read + 1}<ArrowRight size={16} aria-hidden />
          </Link>
        )}
      </div>
      <ol className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {path.stages.map((st) => {
          const cur = st.state === "reading";
          return (
            <li key={st.index} className={cn("flex min-w-0 flex-col gap-2 rounded-xl p-4", cur ? "bg-background text-foreground" : "bg-background/10")}>
              <span className={cn("flex items-center gap-2 text-xs", cur ? "text-muted-foreground" : "text-background/70")}>
                <span aria-hidden className={cn("flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold", st.state === "done" ? "bg-ok-dot text-white" : cur ? "bg-primary text-primary-foreground" : "bg-background/15")}>
                  {st.state === "done" ? <Check size={13} /> : st.index + 1}
                </span>
                {st.total} bài{st.state === "done" ? " · xong" : cur ? " · đang đọc" : ""}
              </span>
              <span className="text-base leading-snug font-semibold [overflow-wrap:anywhere]">{st.name}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** One line "Hôm nay · 7 phút đọc". */
const readLine = (a: ArticleCard) => `${when(a)}${a.minutes ? ` · ${a.minutes} phút đọc` : ""}`;

/** "Nổi bật tuần này": one large card (cover with the category label, title, summary, author) and three horizontal cards. */
function Featured({ lead, next, onAll }: { lead: ArticleCard; next: ArticleCard[]; onAll: () => void }) {
  return (
    <section aria-label="Bài nổi bật" data-testid="kn-featured-block">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-semibold">Nổi bật tuần này</h2>
        <button type="button" onClick={onAll} className="cursor-pointer text-sm font-medium text-primary hover:underline">Xem tất cả</button>
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <article className="flex min-w-0 flex-col gap-3 rounded-card bg-card p-3 shadow-surface transition-shadow hover:shadow-surface-hover" data-testid="kn-featured">
          <Link to="/knowledge/$id" params={{ id: lead.id }} tabIndex={-1} aria-hidden aria-label={lead.title} className="relative block overflow-hidden rounded-xl">
            <ArticleCover url={lead.cover_url} category={lead.category} eager iconSize={44} className="!aspect-[5/2] rounded-xl" />
            <span className="absolute top-3 left-3 rounded-lg bg-card/90 px-2.5 py-1 text-xs font-medium">
              <span className={catStyle(lead.category).text}>{lead.category ? CATEGORY_LABEL[lead.category] ?? lead.category : ""}</span>{lead.type && <span className={catStyle(lead.category).text}> · {TYPE_LABEL[lead.type] ?? lead.type}</span>}
            </span>
          </Link>
          <div className="flex flex-col gap-2 px-2 pb-2">
            <TitleLink a={lead} className="text-2xl leading-tight font-bold" />
            <p className="line-clamp-3 text-base leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{lead.summary}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <Avatar name={lead.author.name} id={lead.author.id} size="sm" className="!size-6 shrink-0" />
              <span className="min-w-0 font-medium text-foreground [overflow-wrap:anywhere]">{lead.author.name}</span>
              <span>· {readLine(lead)}</span>
              <span className="flex-1" />
              {lead.for_sale && <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-bg px-2.5 py-0.5 text-xs font-medium text-teal"><span aria-hidden className="size-1.5 rounded-full bg-teal-dot" />Dành cho sale</span>}
            </div>
          </div>
        </article>
        {next.length > 0 && (
          <ol className="flex min-w-0 flex-col gap-3" data-testid="kn-next">
            {next.map((a) => (
              <li key={a.id} className="flex min-w-0 items-center gap-4 rounded-card bg-card p-3 shadow-surface transition-shadow hover:shadow-surface-hover" data-testid="article-card">
                <Link to="/knowledge/$id" params={{ id: a.id }} tabIndex={-1} aria-hidden aria-label={a.title} className="w-36 shrink-0 overflow-hidden rounded-lg"><ArticleCover url={a.cover_url} category={a.category} iconSize={20} className="rounded-lg" /></Link>
                <div className="flex min-w-0 flex-col gap-1">
                  <p className={cn("text-xs font-medium", catStyle(a.category).text)}>{a.category ? CATEGORY_LABEL[a.category] ?? a.category : ""}</p>
                  <TitleLink a={a} className="line-clamp-2 text-base leading-snug font-semibold" />
                  <p className="truncate text-xs text-muted-foreground" title={a.author.name}>{a.author.name}{a.minutes ? ` · ${a.minutes} phút đọc` : ""}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

const SideBox = ({ title, testid, icon, children }: { title: string; testid: string; icon?: React.ReactNode; children: React.ReactNode }) => (
  <section aria-label={title} data-testid={testid} className="flex flex-col gap-3 rounded-card bg-card p-5 shadow-surface">
    <h2 className="flex items-center justify-between text-base font-semibold text-foreground">{title}{icon}</h2>
    {children}
  </section>
);

const SORT_LABEL: Record<string, string> = { relevance: "Độ khớp", updated_desc: "Mới cập nhật", updated_asc: "Cũ nhất", views: "Xem nhiều", saved_desc: "Lưu gần nhất" };
interface Counts { total: number; by_category: Record<string, number>; by_type: Record<string, number>; for_sale: number; saved?: number; mine: { total: number } }
const monthAgo = () => new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);

export function KnowledgeHomePage() {
  const [collapsed, setCollapsed] = useCollapsed("soe.knowledge.sidenav.collapsed");
  const review = useReviewQueue("article");
  const me = useMe().data;
  const [s, set] = useUrlState(DEFAULTS);
  const mine = s.muc === "cua-toi";
  const saved = s.muc === "da-luu";
  const [text, setText] = useState(s.tag ? `#${s.tag}` : s.q);
  const res = useQuery({ queryKey: ["knowledge", "search", s], enabled: !mine, queryFn: () => api<ArticleCard[]>("GET", `/knowledge/search?${qs(s, 30)}`) });
  const tags = useQuery({ queryKey: ["knowledge", "tags", "popular"], queryFn: () => api<{ items: { tag: string; count: number }[] }>("GET", "/knowledge/tags?limit=8") });
  const counts = useQuery({ queryKey: ["knowledge", "counts"], queryFn: () => api<Counts>("GET", "/knowledge/counts") });
  const canPost = can(me, "knowledge:article:post");
  const submit = () => {
    const t = text.trim();
    if (t.startsWith("#")) set({ q: "", tag: t.slice(1).trim().toLowerCase(), muc: "", all: "" });
    else set({ q: t, tag: "", sort: t ? "relevance" : s.sort, muc: "", all: "" });
  };
  const pickTag = (t: string) => { setText(t ? `#${t}` : ""); set({ tag: t, q: "", muc: "", all: "" }); };
  const c = counts.data;
  const all = !mine && !saved && !s.category && !s.type;
  const showHome = !mine && !saved && !s.q && !s.tag && !s.category && !s.type && !s.upd;
  const landing = showHome && !s.all && sortOf(s) === "updated_desc";
  const path = useQuery({ queryKey: ["knowledge", "path"], enabled: landing, queryFn: () => api<{ path: MyPath | null }>("GET", "/knowledge/paths/mine") });
  const viewed = useQuery({ queryKey: ["knowledge", "viewed", "month"], enabled: landing, queryFn: () => api<ArticleCard[]>("GET", `/knowledge/search?limit=5&sort=views&updated_within=custom&updated_from=${monthAgo()}`) });
  const total = res.data?.length;
  const items = res.data ?? [];
  const lead = landing ? items[0] : undefined;
  const next = landing ? items.slice(1, 4) : [];
  const rows = landing ? items.slice(lead ? 4 : 0, lead ? 10 : 6) : items;
  const tagList = (tags.data?.items ?? []).map((x) => x.tag);
  const toAll = () => set({ all: "1" });
  return (
    <div className="flex min-h-0 flex-1 flex-col max-lg:overflow-y-auto lg:flex-row lg:overflow-hidden">
      <PageTitle>Knowledge</PageTitle>
      <LibrarySide
        collapsed={collapsed} setCollapsed={setCollapsed} label="Danh mục"
        action={canPost ? { label: "Viết bài", testid: "new-article", to: "/knowledge/soan" } : null}
        search={{ value: text, onChange: setText, label: "Tìm bài", testid: "kn-search", onSubmit: submit }}
        groups={[
          { title: "Danh mục", items: [
            { key: "all", icon: BookOpen, label: "Tất cả bài viết", count: c?.total, active: all, onClick: () => set({ category: "", type: "", muc: "", all: "" }), testid: "kn-tree-all" },
            ...Object.entries(CATEGORY_LABEL).map(([v, l]) => ({ key: v, icon: CAT_ICON[v] ?? CheckSquare, label: l, count: c?.by_category[v] ?? 0, active: !mine && !saved && s.category === v && !s.type, onClick: () => set({ category: v, type: "", muc: "", all: "" }) })),
          ] },
          { title: "Loại bài", items: Object.entries(TYPE_LABEL).map(([v, l]) => ({ key: v, icon: CAT_ICON[v] ?? CheckSquare, label: l, count: c?.by_type[v] ?? 0, active: !mine && !saved && s.type === v && !s.category, onClick: () => set({ type: v, category: "", muc: "", all: "" }) })) },
          { title: "Của tôi", items: [
            ...(canPost ? [{ key: "mine", icon: FileText, label: "Bài viết của tôi", count: c?.mine.total, active: mine, onClick: () => set({ muc: "cua-toi", q: "", tag: "", all: "" }), testid: "kn-tree-mine" }] : []),
            { key: "saved", icon: Bookmark, label: "Đã lưu", count: c?.saved ?? 0, active: saved, onClick: () => set({ muc: "da-luu", q: "", tag: "", category: "", type: "", all: "" }), testid: "kn-tree-saved" },
            ...(review.allowed ? [{ key: "review", icon: ACTION_OPS.review.icon, label: "Duyệt bài", badge: review.n, to: "/duyet", search: { kind: "article" }, testid: "open-review" }] : []),
            ...(canManageLib(me, "article") ? [{ key: "paths", icon: Route, label: "Lộ trình đọc", to: "/knowledge/lo-trinh", testid: "kn-paths" }] : []),
          ] },
        ]}
      />
      <div className="relative flex min-w-0 flex-1 flex-col lg:min-h-0">
        <div className="flex min-w-0 flex-1 flex-col gap-6 px-4 py-6 sm:px-6 lg:min-h-0 lg:overflow-y-auto">
          {mine ? <MineList kind="article" embedded /> : (
            <>
              <ErrorText error={res.error} />
              {landing && path.data?.path && <PathBanner path={path.data.path} />}
              {lead && <Featured lead={lead} next={next} onAll={toAll} />}
              {total === 0 && <EmptyState title={saved ? "Chưa lưu bài nào" : "Không có bài nào khớp"} hint={saved ? "Bấm Lưu ở trang đọc để giữ bài lại đây." : "Thử bỏ bớt bộ lọc hoặc đổi từ khoá."} icon={saved ? Bookmark : FolderOpen} />}
              <div className={cn("grid items-start gap-6", landing && "xl:grid-cols-[minmax(0,1fr)_340px]")}>
                <section aria-label={saved ? "Đã lưu" : "Bài mới"} className="flex min-w-0 flex-col gap-3" data-testid="kn-results">
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1" data-testid="kn-tools">
                    <h2 className="text-lg font-semibold">{saved ? "Đã lưu" : s.q ? `Kết quả cho "${s.q}"` : s.tag ? `Thẻ #${s.tag}` : "Bài mới"}</h2>
                    <span className="flex flex-wrap items-center gap-x-2">
                      {!landing && tagList.length > 0 && (
                        <Menu trigger={<Button variant="ghost" data-testid="popular-tags" aria-label={s.tag ? `Thẻ: #${s.tag}` : "Lọc theo thẻ"}><Tag size={14} aria-hidden /> {s.tag ? `#${s.tag}` : "Thẻ"}</Button>}>
                          {tagList.map((x) => <MenuCheckItem key={x} checked={s.tag === x} onSelect={() => pickTag(s.tag === x ? "" : x)}>#{x}</MenuCheckItem>)}
                        </Menu>
                      )}
                      {!landing && !saved && <span className="shrink-0"><UpdatedFilter value={s.upd} onChange={(v) => set({ upd: v })} /></span>}
                      {saved ? null : (
                        <Menu trigger={<Button variant="ghost" className="shrink-0 !gap-1.5 !px-2" aria-label="Sắp xếp"><span className="font-normal text-muted-foreground">Sắp xếp</span> <span className="font-semibold">{SORT_LABEL[sortOf(s)] ?? "Mới cập nhật"}</span> <ChevronDown size={14} aria-hidden className="text-muted-foreground" /></Button>}>
                          {Object.entries(SORT_LABEL).filter(([k]) => k !== "saved_desc" && (k !== "relevance" || s.q)).map(([k, l]) => <MenuCheckItem key={k} checked={sortOf(s) === k} onSelect={() => set({ sort: k, all: landing ? "" : s.all })}>{l}</MenuCheckItem>)}
                        </Menu>
                      )}
                    </span>
                  </div>
                  {rows.length > 0 && (
                    <div className="overflow-hidden rounded-card bg-card shadow-surface">
                      <ul className="flex flex-col divide-y divide-border-soft" data-testid="kn-list">{rows.map((a) => <ArticleItem key={a.id} a={a} />)}</ul>
                      {landing && c && (
                        <button type="button" onClick={toAll} className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-1.5 border-t border-border-soft text-sm font-medium text-primary hover:bg-muted/40" data-testid="kn-all">
                          Xem tất cả {c.total} bài<ArrowRight size={14} aria-hidden />
                        </button>
                      )}
                    </div>
                  )}
                </section>
                {landing && (
                  <aside className="flex min-w-0 flex-col gap-5" aria-label="Khối bên phải" data-testid="kn-aside">
                    {tagList.length > 0 && (
                      <SideBox title="Chủ đề hot" testid="kn-hot" icon={<Flame size={16} aria-hidden className="text-warn" />}>
                        <div className="flex flex-wrap gap-2">
                          {(tags.data?.items ?? []).map((x) => (
                            <button key={x.tag} type="button" onClick={() => pickTag(x.tag)} className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3 text-sm font-medium text-foreground transition-colors hover:border-primary hover:text-primary">
                              #{x.tag}<span className="num text-xs font-normal text-faint tabular-nums">{x.count}</span>
                            </button>
                          ))}
                        </div>
                      </SideBox>
                    )}
                    {(viewed.data?.length ?? 0) > 0 && (
                      <SideBox title="Xem nhiều trong tháng" testid="kn-viewed">
                        <ol className="flex flex-col">
                          {viewed.data!.map((a, i) => (
                            <li key={a.id} className="flex gap-3 py-2.5 first:pt-0 last:pb-0">
                              <span className="num w-4 shrink-0 text-base text-faint tabular-nums">{i + 1}</span>
                              <TitleLink a={a} className="line-clamp-2 text-base leading-snug font-medium" />
                            </li>
                          ))}
                        </ol>
                      </SideBox>
                    )}
                    <section aria-label="AI của bạn cũng viết được bài" className="flex flex-col gap-2 rounded-card border border-dashed border-ai-border bg-ai-bg p-5" data-testid="kn-ai-card">
                      <h2 className="flex items-center gap-2 text-base font-semibold text-ai"><Bot size={16} aria-hidden />AI của bạn cũng viết được bài</h2>
                      <p className="text-sm leading-5 text-muted-foreground">Bật Kết nối AI, rồi nhờ Claude "soạn bài hướng dẫn từ cuộc họp này" và gửi lên Knowledge. Bài vào hàng chờ duyệt như bài bạn viết.</p>
                      <Link to="/tai-khoan/token" className="inline-flex items-center gap-1 text-sm font-medium text-ai hover:underline">Xem cách bật Kết nối AI<ArrowRight size={14} aria-hidden /></Link>
                    </section>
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
