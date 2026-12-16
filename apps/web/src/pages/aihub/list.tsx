import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Briefcase, ChevronDown, Code2, Database, Download, FileText, Globe, Layers, MessageSquare, Monitor, Search, Sparkles, Tag, Terminal, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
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
import { GROUP_TONE, SkillIcon } from "./skill-icon";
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
  icon?: string | null;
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

const STEPS = [
  { icon: Search, title: "Tìm skill hợp việc", text: "Theo nhóm việc hoặc gõ việc cần làm" },
  { icon: Download, title: "Cài một lần", text: "Một lệnh cho Claude Code, hoặc tải zip cho Claude Desktop" },
  { icon: MessageSquare, title: "Nói với AI như câu mẫu", text: "AI làm theo cách đội đã thống nhất" },
];
const GROUP_HINT: Record<string, string> = { sales: "Báo giá, email, chuẩn bị gặp khách", data: "Bảng tính, báo cáo, số liệu", docs: "Tài liệu, slide, biên bản", dev: "Code, kiểm thử, tích hợp", other: "Việc khác" };

/** The library of skills (redesign 16/12): on the landing a short "how it works", the groups with their counts, then the cards with each skill's icon. */
export function AiHubPage() {
  const me = useMe().data;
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
  const groupCount = useMemo(() => {
    const n = new Map<string, number>();
    for (const s of q.data ?? []) if (s.group) n.set(s.group, (n.get(s.group) ?? 0) + 1);
    return n;
  }, [q.data]);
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
        action={canPost ? { label: "Tải lên skill", testid: "upload-skill", onClick: () => void nav({ to: "/ai-hub/tai-len" }) } : null}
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
      {showBlocks && (
        <section className="rounded-card bg-card p-5 shadow-surface sm:p-6" data-testid="ah-hero" aria-label="AI Hub dùng thế nào">
          <h2 className="text-[20px] leading-tight font-semibold">Skill giúp AI làm việc theo cách của đội</h2>
          <p className="mt-1 text-sm text-muted-foreground">Mỗi skill là một cách làm đã thống nhất, đóng gói để Claude của bạn dùng lại.</p>
          <ol className="mt-4 grid gap-3 sm:grid-cols-3">
            {STEPS.map((x, i) => (
              <li key={x.title} className="flex items-start gap-3 rounded-[12px] bg-workspace p-3">
                <span className="num flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-primary-soft text-sm font-semibold text-primary">{i + 1}</span>
                <span className="min-w-0"><span className="flex items-center gap-1.5 text-sm font-medium"><x.icon size={16} aria-hidden className="text-muted-foreground" />{x.title}</span><span className="mt-0.5 block text-xs text-muted-foreground">{x.text}</span></span>
              </li>
            ))}
          </ol>
        </section>
      )}
      {showBlocks && groupCount.size > 0 && (
        <section aria-label="Nhóm việc" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="ah-groups">
          {Object.entries(GROUP_LABEL).filter(([k]) => groupCount.get(k)).map(([k, l]) => {
            const I = GROUP_ICON[k] ?? Layers;
            return (
              <button key={k} type="button" onClick={() => set({ group: k })} className="flex cursor-pointer items-center gap-3 rounded-xl border border-border-soft bg-card p-4 text-left transition-colors hover:bg-muted/40" data-testid="ah-group">
                <span aria-hidden className={cn("flex size-10 shrink-0 items-center justify-center rounded-[12px]", GROUP_TONE[k] ?? GROUP_TONE.other)}><I size={20} strokeWidth={1.8} /></span>
                <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{l}</span><span className="block truncate text-xs text-muted-foreground">{GROUP_HINT[k] ?? ""}</span></span>
                {(q.data?.length ?? 0) < 50 && <span className="num shrink-0 text-sm font-semibold text-muted-foreground">{groupCount.get(k)}</span>}
              </button>
            );
          })}
        </section>
      )}
      {showBlocks && <WeekBlock cards={<Sparkles size={16} strokeWidth={1.8} />} title="Mới trong tuần" testid="ah-week" to="/ai-hub/$id" items={week.data?.map((s) => ({ id: s.id, title: s.display_name || s.name, desc: s.description, tile: <SkillIcon icon={s.icon} group={s.group} size={32} />, meta: `v${s.version ?? "?"} · cập nhật ${formatRelative(s.updated_at ?? "")}` }))} />}
      {showBlocks && <WeekBlock cards={<Sparkles size={16} strokeWidth={1.8} />} title="Dùng nhiều" testid="ah-top" to="/ai-hub/$id" items={top.data?.filter((s) => s.download_count > 0).map((s) => ({ id: s.id, title: s.display_name || s.name, desc: s.description, tile: <SkillIcon icon={s.icon} group={s.group} size={32} />, meta: `${s.download_count} lượt tải · v${s.version ?? "?"}` }))} />}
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
          <LibCard key={s.id} testid="skill-card" to="/ai-hub/$id" params={{ id: s.id }} slug={s.name} lines={2} icon={<Sparkles size={16} strokeWidth={1.8} />} tile={<SkillIcon icon={s.icon} group={s.group} size={32} />} title={s.display_name || s.name} desc={s.description} snippet={s.snippet}
            meta={`${s.download_count} lượt tải · v${s.version}${s.group ? ` · ${GROUP_LABEL[s.group] ?? s.group}` : ""}${s.updated_at ? ` · cập nhật ${shortDay(s.updated_at)}` : ""}`} />
        ))}
      </ul>
      </div>
    </div>
  );
}
