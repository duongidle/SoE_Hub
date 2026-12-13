import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Briefcase, ChevronDown, Code2, Database, FileText, Globe, Layers, Monitor, Sparkles, Tag, Terminal, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Button, ErrorText, PageTitle } from "@/components/ui/form";
import { Menu, MenuCheckItem } from "@/components/ui/dropdown";
import { useReviewQueue } from "../review/review-link";
import { ACTION_OPS } from "@/components/ui/action-icons";
import { useCollapsed } from "../datahub/side-nav";
import { LibrarySide } from "../library/lib-side";
import { EmptyState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { can, useMe } from "@/lib/session";
import { useUrlState } from "@/lib/use-url-state";
import { CLIENT_LABEL, GROUP_LABEL } from "../library/common";
import { LibCard } from "../library/lib-card";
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
  const review = useReviewQueue("skill");
  const canPost = can(me, "aihub:skill:post");
  const [collapsed, setCollapsed] = useCollapsed("soe.aihub.sidenav.collapsed");
  const CLIENT_ICON: Record<string, LucideIcon> = { claude_code: Terminal, claude_desktop: Monitor, claude_ai: Globe, other: Layers };
  const GROUP_ICON: Record<string, LucideIcon> = { sales: Briefcase, data: Database, docs: FileText, dev: Code2, other: Layers };
  return (
    <div className="flex min-h-0 flex-1 flex-col max-lg:overflow-y-auto lg:flex-row lg:overflow-hidden">
      <PageTitle>AI Hub</PageTitle>
      <LibrarySide
        collapsed={collapsed} setCollapsed={setCollapsed} label="Nền tảng và nhóm"
        action={canPost ? { label: "Tải lên skill", testid: "upload-skill", onClick: () => setUploading({}) } : null}
        search={{ value: text, onChange: setText, label: "Tìm skill", testid: "ah-search", onSubmit: submit }}
        groups={[
          { title: "Nền tảng", items: [
            { key: "all", icon: Sparkles, label: "Tất cả", active: !f.client, onClick: () => set({ client: "" }), testid: "ah-client-all" },
            ...Object.entries(CLIENT_LABEL).map(([v, l]) => ({ key: v, icon: CLIENT_ICON[v] ?? Layers, label: l, active: f.client === v, onClick: () => set({ client: f.client === v ? "" : v }) })),
          ] },
          { title: "Nhóm", items: Object.entries(GROUP_LABEL).map(([v, l]) => ({ key: v, icon: GROUP_ICON[v] ?? Layers, label: l, active: f.group === v, onClick: () => set({ group: f.group === v ? "" : v }) })) },
          { title: "Của tôi", items: [
            ...(canPost ? [{ key: "mine", icon: FileText, label: "Skill của tôi", to: "/ai-hub/cua-toi", testid: "ah-mine" }] : []),
            ...(review.allowed ? [{ key: "review", icon: ACTION_OPS.review.icon, label: "Duyệt skill", badge: review.n, to: "/duyet", search: { kind: "skill" }, testid: "open-review" }] : []),
          ] },
        ]}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-4 px-4 py-6 sm:px-6 lg:min-h-0 lg:overflow-y-auto">
      {showBlocks && <WeekBlock cards={<Sparkles size={16} strokeWidth={1.8} />} title="Mới trong tuần" testid="ah-week" to="/ai-hub/$id" items={week.data?.map((s) => ({ id: s.id, title: s.display_name || s.name, desc: s.description, meta: `v${s.version ?? "?"} · cập nhật ${formatRelative(s.updated_at ?? "")}` }))} />}
      {showBlocks && <WeekBlock cards={<Sparkles size={16} strokeWidth={1.8} />} title="Dùng nhiều" testid="ah-top" to="/ai-hub/$id" items={top.data?.filter((s) => s.download_count > 0).map((s) => ({ id: s.id, title: s.display_name || s.name, desc: s.description, meta: `${s.download_count} lượt tải · v${s.version ?? "?"}` }))} />}
      <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1" data-testid="ah-tools">
        <UpdatedFilter value={f.upd} onChange={(v) => set({ upd: v })} />
        {tagMenu}
        <Menu trigger={<Button variant="ghost" className="shrink-0 !gap-1.5 !px-2" aria-label="Sắp xếp"><span className="font-normal text-muted-foreground">Sắp xếp</span> <span className="font-semibold">{SORT_LABEL[sortNow] ?? "Mới cập nhật"}</span> <ChevronDown size={14} aria-hidden className="text-muted-foreground" /></Button>}>
          {Object.entries(SORT_LABEL).filter(([k]) => k !== "relevance" || f.q).map(([k, l]) => <MenuCheckItem key={k} checked={sortNow === k} onSelect={() => set({ sort: k })}>{l}</MenuCheckItem>)}
        </Menu>
      </div>
      <ErrorText error={q.error} />
      {q.data?.length === 0 && <EmptyState title="Chưa có skill nào" hint="Đổi bộ lọc, hoặc tải lên skill đầu tiên." icon={Sparkles} />}
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="skill-list">
        {q.data?.map((s) => (
          <LibCard key={s.id} testid="skill-card" to="/ai-hub/$id" params={{ id: s.id }} slug={s.name} lines={2} icon={<Sparkles size={16} strokeWidth={1.8} />} title={s.display_name || s.name} desc={s.description} snippet={s.snippet}
            meta={`${s.download_count} lượt tải · v${s.version}${s.group ? ` · ${GROUP_LABEL[s.group] ?? s.group}` : ""}${s.updated_at ? ` · cập nhật ${shortDay(s.updated_at)}` : ""}`} />
        ))}
      </ul>
      </div>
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
