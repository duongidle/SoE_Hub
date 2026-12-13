import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Code2, Eye, FileText, PenLine, Sparkles, TrendingUp, Upload } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass, ErrorText, PageTitle } from "@/components/ui/form";
import { EmptyState } from "@/components/ui/states";
import { api, fmtTime } from "@/lib/api";
import { cn } from "@/lib/utils";
import { SkillUploadDialog } from "../aihub/upload";
import { CATEGORY_LABEL, ChipTabs, ColorChip, GROUP_LABEL, SearchBox, StateBadge } from "../library/common";

export interface MineItem {
  id: string;
  state: string;
  title: string;
  display_name?: string | null;
  summary: string;
  has_live: boolean;
  live_version: number | null;
  working: { version: number; status: string; return_reason: string | null; warning_count: number } | null;
  view_count: number;
  download_count: number;
  facets: { group?: string; category?: string; version?: string };
  updated_at: string;
}

const STATE_NAME: Record<string, string> = { published: "Đã xuất bản", pending: "Chờ duyệt", returned: "Bị trả lại", draft: "Nháp", archived: "Đã lưu trữ" };
const nf = new Intl.NumberFormat("vi-VN");
const linkBtn = (primary: boolean) => cn("inline-flex h-8 items-center rounded-lg px-3.5 text-[13px] font-medium transition-colors", primary ? "bg-primary-soft text-primary hover:bg-primary-border" : "border border-border bg-card hover:bg-muted");

function StatCard({ label, children, note, tile, icon }: { label: string; children: React.ReactNode; note?: React.ReactNode; tile: string; icon: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-card bg-card px-5 py-4 shadow-surface">
      <div className="min-w-0">
        <div className="text-xs font-medium text-muted-foreground">{label}</div>
        <div className="mt-1.5 flex flex-wrap items-baseline gap-2">{children}{note}</div>
      </div>
      <span className={cn("flex size-11 shrink-0 items-center justify-center rounded-xl", tile)} aria-hidden>{icon}</span>
    </div>
  );
}

/** "Bài của tôi" / "Skill của tôi" (mockup soe_hub_ai_hub_skill_cua_toi): three number cards, state filter with search, one card per item. `kind` picks the commands and the links. */
export function MineList({ kind, embedded }: { kind: "article" | "skill"; embedded?: boolean }) {
  const qc = useQueryClient();
  const isArticle = kind === "article";
  const base = isArticle ? "/knowledge" : "/aihub";
  const q = useQuery({ queryKey: [kind, "mine"], queryFn: () => api<MineItem[]>("GET", `${base}/mine?limit=100`) });
  const act = useMutation({
    mutationFn: (v: { id: string; op: "archive" | "restore" }) => api("POST", `/posts/${v.id}/${v.op}`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: [kind] }),
  });
  const [uploading, setUploading] = useState<{ id?: string; name?: string } | null>(null);
  const [tab, setTab] = useState("");
  const [term, setTerm] = useState("");
  const shownOf = (p: MineItem) => (p.state === "archived" ? "archived" : p.working?.status ?? p.state);
  const all = q.data ?? [];
  const needle = term.trim().toLowerCase();
  const items = all.filter((p) => (!tab || shownOf(p) === tab) && (!needle || `${p.title} ${p.summary}`.toLowerCase().includes(needle)));
  const count = (s: string) => all.filter((p) => shownOf(p) === s).length;
  const statesHere = (["published", "pending", "returned", "draft", "archived"] as const).filter((s) => count(s) > 0);
  const used = (p: MineItem) => p.view_count + (isArticle ? 0 : p.download_count);
  const top = all.reduce<MineItem | null>((m, p) => (used(p) > 0 && (!m || used(p) > used(m)) ? p : m), null);
  const total = all.reduce((n, p) => n + used(p), 0);
  const newBtn = buttonClass();
  const Icon = isArticle ? FileText : Code2;
  return (
    <div className="flex flex-col gap-4">
      {!embedded && <PageTitle actions={isArticle ? <Link to="/knowledge/soan" className={newBtn}><PenLine size={14} aria-hidden />Viết bài</Link> : <button type="button" className={newBtn} onClick={() => setUploading({})}><Upload size={14} aria-hidden />Tải lên skill</button>}>
        {isArticle ? "Bài viết của tôi" : "Skill của tôi"}
      </PageTitle>}
      {embedded && <h2 className="text-[15px] font-semibold">Bài viết của tôi</h2>}
      {all.length > 0 && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3" data-testid="mine-stats">
          <StatCard label={isArticle ? "Bài đang xuất bản" : "Skill đang xuất bản"} tile="bg-primary-soft text-primary" icon={<Sparkles size={20} />}
            note={<Badge tone="ok">Đang hoạt động</Badge>}><span className="num text-[26px] leading-none font-bold">{count("published")}</span></StatCard>
          <StatCard label={isArticle ? "Tổng lượt xem" : "Tổng lượt xem & sử dụng"} tile="bg-ok-bg text-ok" icon={<Eye size={20} />}
            note={<span className="text-xs text-muted-foreground">{isArticle ? "lượt xem" : "lượt toàn đội ngũ"}</span>}><span className="num text-[26px] leading-none font-bold">{nf.format(total)}</span></StatCard>
          <StatCard label={isArticle ? "Bài được xem nhiều nhất" : "Skill được dùng nhiều nhất"} tile="bg-primary-soft text-primary" icon={<TrendingUp size={20} />}
            note={top && <Badge tone="info" title={isArticle ? undefined : `${nf.format(top.view_count)} xem + ${nf.format(top.download_count)} tải`}>{nf.format(used(top))} lượt</Badge>}>
            {top ? <span className={cn("max-w-full truncate text-[15px] font-semibold", !isArticle && "font-mono")} title={top.title}>{top.title}</span> : <span className="text-sm text-muted-foreground">Chưa có lượt nào</span>}
          </StatCard>
        </div>
      )}
      {all.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="rounded-lg border border-border-soft bg-card p-1">
            <ChipTabs label="Trạng thái" value={tab} onChange={setTab} items={[...statesHere.map((s) => ({ value: s as string, label: `${STATE_NAME[s]} (${count(s)})` })), { value: "", label: `Tất cả (${all.length})` }]} />
          </div>
          <div className="w-full sm:w-80"><SearchBox value={term} onChange={setTerm} onSubmit={() => undefined} placeholder={isArticle ? "Tìm tiêu đề, mô tả…" : "Tìm mã skill, mô tả hoặc thẻ…"} label="Tìm trong danh sách" testid="mine-search" /></div>
        </div>
      )}
      <ErrorText error={q.error ?? act.error} />
      {q.data?.length === 0 && <EmptyState title={isArticle ? "Chưa có bài nào" : "Chưa có skill nào"} hint={isArticle ? "Viết bài đầu tiên: bài được kiểm tra tự động rồi gửi duyệt." : "Tải lên gói skill đầu tiên: gói được kiểm tra tự động rồi gửi duyệt."} />}
      <ul className="flex flex-col gap-3">
        {items.map((p) => {
          const shown = shownOf(p);
          const chip = isArticle ? CATEGORY_LABEL[p.facets.category ?? ""] : GROUP_LABEL[p.facets.group ?? ""];
          const ver = isArticle ? (p.live_version ? `v${p.live_version}` : "") : p.facets.version ? `v${p.facets.version}` : "";
          const edit = p.state !== "archived" && p.working?.status !== "pending";
          return (
            <li key={p.id} data-testid="mine-item" className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-card bg-card px-5 py-4 text-sm shadow-surface">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary" aria-hidden><Icon size={18} /></span>
              <div className="min-w-0 flex-1 basis-64">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn("text-[15px] font-semibold [overflow-wrap:anywhere]", !isArticle && "font-mono")}>{p.display_name || p.title || "(chưa có tiêu đề)"}</span>
                  {p.display_name && <span className="block font-mono text-[11px] text-muted-foreground" data-testid="skill-slug">{p.title}</span>}
                  <StateBadge state={shown} />
                  {chip && <ColorChip index={3} color="blue">{chip}</ColorChip>}
                </div>
                {p.summary && <p className="mt-1 line-clamp-1 text-[13px] text-foreground/80">{p.summary}</p>}
                <div className="mt-1 text-xs text-muted-foreground">Cập nhật {fmtTime(p.updated_at)} · {nf.format(p.view_count)} lượt xem{isArticle ? "" : ` · ${nf.format(p.download_count)} lượt tải`}{ver ? ` · ${ver}` : ""}</div>
                {p.working?.status === "returned" && p.working.return_reason && <p className="mt-1.5 rounded-md border border-bad-border bg-bad-bg px-2 py-1 text-bad" data-testid="return-reason">Lý do trả lại: {p.working.return_reason}</p>}
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {p.has_live && <Link to={isArticle ? "/knowledge/$id" : "/ai-hub/$id"} params={{ id: p.id }} className={linkBtn(true)}>Xem</Link>}
                {edit && (isArticle ? <Link to="/knowledge/soan/$id" params={{ id: p.id }} className={linkBtn(false)}>Sửa</Link> : <button type="button" className={linkBtn(false)} onClick={() => setUploading({ id: p.id, name: p.title })}>Sửa</button>)}
                {p.state === "archived" ? <Button variant="secondary" onClick={() => act.mutate({ id: p.id, op: "restore" })}>Bỏ lưu trữ</Button> : <Button variant="secondary" onClick={() => act.mutate({ id: p.id, op: "archive" })}>Lưu trữ</Button>}
              </div>
            </li>
          );
        })}
      </ul>
      {all.length > 0 && items.length === 0 && <EmptyState title="Không có mục nào khớp" hint="Đổi nhóm trạng thái hoặc từ khoá." />}
      {uploading && <SkillUploadDialog id={uploading.id} name={uploading.name} onClose={() => setUploading(null)} />}
    </div>
  );
}
