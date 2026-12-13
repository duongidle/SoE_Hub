import { useQuery } from "@tanstack/react-query";
import { TopNavLink } from "@/components/ui/top-action";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { ChevronDown, Plus, Sparkles, Tag } from "lucide-react";
import { useMemo, useState } from "react";
import { Button, buttonClass, ErrorText, PageTitle } from "@/components/ui/form";
import { Menu, MenuCheckItem } from "@/components/ui/dropdown";
import { cn } from "@/lib/utils";
import { ReviewLink } from "../review/review-link";
import { EmptyState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { can, useMe } from "@/lib/session";
import { useUrlState } from "@/lib/use-url-state";
import { FilterCard, FilterSpacer } from "@/components/ui/filter-bar";
import { ChipTabs, CLIENT_LABEL, GROUP_LABEL, SearchBox, Snippet } from "../library/common";
import { SkillDrawer } from "./detail";
import { SkillUploadDialog } from "./upload";
import { UpdatedFilter, updatedParams, WeekBlock } from "../library/updated-filter";
import { formatRelative } from "@soe/shared";

interface SkillCard {
  id: string;
  name: string;
  display_name: string | null;
  description: string;
  tags: string[];
  group: string | null;
  clients: string[];
  version: string | null;
  author: { name: string };
  download_count: number;
  updated_at: string | null;
  snippet?: string;
}
const TONES = ["bg-primary-soft text-primary", "bg-ok-bg text-ok", "bg-ai-bg text-ai", "bg-warn-bg text-warn"];
const DEFAULTS = { q: "", group: "", client: "", tag: "", sort: "relevance", upd: "" };
const SORT_LABEL: Record<string, string> = { relevance: "Độ khớp", updated_desc: "Mới cập nhật", updated_asc: "Cũ nhất", downloads_desc: "Tải nhiều" };
/** `newest` and `downloads` are the old URL values. */
const sortOf = (f: typeof DEFAULTS) => (f.sort === "newest" ? "updated_desc" : f.sort === "downloads" ? "downloads_desc" : !f.q && f.sort === "relevance" ? "updated_desc" : f.sort);
const shortDay = (iso: string) => new Date(iso).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });

/** The library of skills. `openId` (the /ai-hub/$id route) opens the drawer of that skill over the same list, so the filters stay. */
export function AiHubPage({ openId, upload }: { openId?: string; /** The old /ai-hub/tai-len[/$id] routes: the list with the upload dialog open. */ upload?: { id?: string } }) {
  const me = useMe().data;
  const [uploading, setUploading] = useState<{ id?: string } | null>(upload ?? null);
  const nav = useNavigate();
  const [f, set] = useUrlState(DEFAULTS);
  const [text, setText] = useState(f.tag ? `#${f.tag}` : f.q);
  const p = new URLSearchParams({ limit: "50", sort: sortOf(f), ...updatedParams(f.upd) });
  for (const k of ["q", "group", "client", "tag"] as const) if (f[k]) p.set(k, f[k]);
  const q = useQuery({ queryKey: ["aihub", "search", p.toString()], queryFn: () => api<SkillCard[]>("GET", `/aihub/search?${p}`) });
  const showBlocks = !f.q && !f.tag && !f.group && !f.client && !f.upd;
  const week = useQuery({ queryKey: ["aihub", "week"], enabled: showBlocks, queryFn: () => api<SkillCard[]>("GET", "/aihub/search?limit=6&sort=updated_desc&updated_within=7d") });
  const top = useQuery({ queryKey: ["aihub", "top"], enabled: showBlocks, queryFn: () => api<SkillCard[]>("GET", "/aihub/search?limit=6&sort=downloads_desc") });
  const popular = useMemo(() => {
    const n = new Map<string, number>();
    for (const s of q.data ?? []) for (const t of s.tags) n.set(t, (n.get(t) ?? 0) + 1);
    const top = [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8).map(([t]) => t);
    return f.tag && !top.includes(f.tag) ? [f.tag, ...top] : top;
  }, [q.data, f.tag]);
  const submit = () => {
    const t = text.trim();
    if (t.startsWith("#")) set({ q: "", tag: t.slice(1).trim().toLowerCase() });
    else set({ q: t, tag: "" });
  };
  const goto = (id: string | null) => void (nav as (o: unknown) => Promise<void>)(id ? { to: "/ai-hub/$id", params: { id }, search: (s: unknown) => s } : { to: "/ai-hub", search: (s: unknown) => s });
  const tagMenu = popular.length > 0 && (
    <Menu trigger={<Button variant="ghost" data-testid="popular-tags" aria-label={f.tag ? `Thẻ: #${f.tag}` : "Lọc theo thẻ"}><Tag size={14} aria-hidden /> {f.tag ? `#${f.tag}` : "Thẻ"}</Button>}>
      {popular.map((x) => <MenuCheckItem key={x} checked={f.tag === x} onSelect={() => { const v = f.tag === x ? "" : x; setText(v ? `#${v}` : ""); set({ tag: v, q: "" }); }}>#{x}</MenuCheckItem>)}
    </Menu>
  );
  const sortNow = sortOf(f);
  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        actions={
          <>
            <ReviewLink kind="skill" />
            {can(me, "aihub:skill:post") && (
              <>
                <TopNavLink to="/ai-hub/cua-toi">Skill của tôi</TopNavLink>
                <button type="button" className={buttonClass()} data-testid="upload-skill" onClick={() => setUploading({})}><Plus size={14} aria-hidden />Tải lên skill</button>
              </>
            )}
          </>
        }
      >
        AI Hub
      </PageTitle>
      <FilterCard>
        <ChipTabs label="Dùng với" value={f.client} onChange={(v) => set({ client: v })} items={[{ value: "", label: "Tất cả" }, ...Object.entries(CLIENT_LABEL).map(([value, label]) => ({ value, label }))]} />
        <FilterSpacer />
        <div className="w-64 shrink-0"><SearchBox value={text} onChange={setText} onSubmit={submit} label="Tìm skill" placeholder="Tìm skill" testid="ah-search" /></div>
        <div className="flex shrink-0 items-center gap-1">
          <UpdatedFilter value={f.upd} onChange={(v) => set({ upd: v })} />
          {tagMenu}
          <Menu trigger={<Button variant="ghost" aria-label="Nhóm">{f.group ? GROUP_LABEL[f.group] : "Mọi nhóm"}<ChevronDown size={14} aria-hidden /></Button>}>
            <MenuCheckItem checked={!f.group} onSelect={() => set({ group: "" })}>Nhóm: tất cả</MenuCheckItem>
            {Object.entries(GROUP_LABEL).map(([k, v]) => <MenuCheckItem key={k} checked={f.group === k} onSelect={() => set({ group: k })}>{v}</MenuCheckItem>)}
          </Menu>
          <Menu trigger={<Button variant="ghost" className="shrink-0 !gap-1.5 !px-2" aria-label="Sắp xếp"><span className="font-normal text-muted-foreground">Sắp xếp</span> <span className="font-semibold">{SORT_LABEL[sortNow] ?? "Mới cập nhật"}</span> <ChevronDown size={14} aria-hidden className="text-muted-foreground" /></Button>}>
            {Object.entries(SORT_LABEL).filter(([k]) => k !== "relevance" || f.q).map(([k, l]) => <MenuCheckItem key={k} checked={sortNow === k} onSelect={() => set({ sort: k })}>{l}</MenuCheckItem>)}
          </Menu>
        </div>
      </FilterCard>
      {showBlocks && <WeekBlock cards={<Sparkles size={16} strokeWidth={1.8} />} title="Mới trong tuần" testid="ah-week" to="/ai-hub/$id" items={week.data?.map((s) => ({ id: s.id, title: s.display_name || s.name, desc: s.description, meta: `v${s.version ?? "?"} · cập nhật ${formatRelative(s.updated_at ?? "")}` }))} />}
      {showBlocks && <WeekBlock cards={<Sparkles size={16} strokeWidth={1.8} />} title="Dùng nhiều" testid="ah-top" to="/ai-hub/$id" items={top.data?.filter((s) => s.download_count > 0).map((s) => ({ id: s.id, title: s.display_name || s.name, desc: s.description, meta: `${s.download_count} lượt tải · v${s.version ?? "?"}` }))} />}
      <ErrorText error={q.error} />
      {q.data?.length === 0 && <EmptyState title="Chưa có skill nào" hint="Đổi bộ lọc, hoặc tải lên skill đầu tiên." icon={Sparkles} />}
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="skill-list">
        {q.data?.map((s, n) => (
          <li key={s.id} className="relative flex flex-col gap-2.5 rounded-card bg-card p-[18px] shadow-surface transition-shadow hover:shadow-surface-hover" data-testid="skill-card">
            <div className="flex items-center gap-3">
              <span aria-hidden className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-[10px]", TONES[n % TONES.length])}><Sparkles size={18} strokeWidth={1.8} /></span>
              <div className="min-w-0">
                <Link to="/ai-hub/$id" params={{ id: s.id }} search={(x: unknown) => x as never} className="block text-sm font-semibold text-foreground [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-card hover:text-primary">{s.display_name || s.name}</Link>
                {s.display_name && <span className="block truncate font-mono text-[11px] text-muted-foreground" data-testid="skill-slug">{s.name}</span>}
                <span className="text-xs text-muted-foreground">{s.download_count} lượt tải · v{s.version}{s.group ? ` · ${GROUP_LABEL[s.group] ?? s.group}` : ""}{s.updated_at ? ` · cập nhật ${shortDay(s.updated_at)}` : ""}</span>
              </div>
            </div>
            <div className="line-clamp-2 min-h-10 text-[13px] leading-5 text-muted-foreground [overflow-wrap:anywhere]">{s.snippet ? <Snippet html={s.snippet} /> : s.description}</div>
          </li>
        ))}
      </ul>
      {uploading && <SkillUploadDialog id={uploading.id} onClose={() => { setUploading(null); if (upload) void nav({ to: "/ai-hub" }); }} />}
      {openId && <SkillDrawer key={openId} id={openId} onClose={() => goto(null)} />}
    </div>
  );
}

/** The routes /ai-hub/tai-len and /ai-hub/tai-len/$id: the library with the upload dialog open. */
export function UploadRoute() {
  const { id } = useParams({ strict: false }) as { id?: string };
  return <AiHubPage key={id ?? "new"} upload={{ id }} />;
}

/** The route /ai-hub/$id: the library with this skill's drawer open. */
export function SkillRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <AiHubPage openId={id} />;
}
