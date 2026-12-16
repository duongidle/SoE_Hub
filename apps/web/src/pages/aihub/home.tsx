import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Code2, Download, Sparkles, Upload } from "lucide-react";
import { Button } from "@/components/ui/form";
import { Avatar } from "@/components/ui/person";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { saveBase64 } from "./detail";
import { ClientChips, SkillIcon, TeamPickBadge } from "./skill-icon";

/** What the landing needs from a search card (a subset of list.tsx SkillCard). */
export interface HomeCard {
  id: string;
  name: string;
  display_name: string | null;
  description: string;
  group: string | null;
  clients: string[];
  version: string | null;
  icon?: string | null;
  author: { id?: string; name: string };
  download_count: number;
  updated_at: string | null;
  team_pick?: boolean;
}
interface SkillSet {
  id: string;
  name: string;
  description: string;
  tone: "accent" | "ok" | "warn" | "info";
  icons: string[];
  skill_count: number;
}

const TONE: Record<SkillSet["tone"], string> = { accent: "bg-primary-soft", ok: "bg-ok-bg", warn: "bg-warn-bg", info: "bg-info-bg" };
const TONE_TEXT: Record<SkillSet["tone"], string> = { accent: "text-primary", ok: "text-ok", warn: "text-warn", info: "text-info" };

export const dayLabel = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return "Hôm nay";
  if (days === 1) return "Hôm qua";
  return d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });
};

const HERO_STEPS = [
  ["Chọn skill", "Lọc theo việc bạn làm"],
  ["Cài vào Claude", "Claude Code, Desktop hoặc claude.ai"],
  ["Nhờ bằng lời thường", "Claude tự dùng skill khi hợp"],
] as const;

/** Hero: what the hub is for, with a still picture of Claude Desktop using a skill (an illustration, not live data). */
export function Hero({ summary }: { summary: { skills_total: number; users_total: number } | undefined }) {
  return (
    <section className="grid gap-6 rounded-card bg-card p-5 shadow-surface sm:p-7 lg:grid-cols-2" data-testid="ah-hero" aria-label="AI Hub dùng thế nào">
      <div className="flex min-w-0 flex-col items-start gap-4">
        {summary && <span className="inline-flex items-center gap-1.5 rounded-lg bg-primary-soft px-2.5 py-1 text-xs font-medium text-primary" data-testid="ah-summary"><Sparkles size={12} aria-hidden /><span className="num">{summary.skills_total}</span> skill · <span className="num">{summary.users_total}</span> người đang dùng</span>}
        <h2 className="text-2xl leading-tight font-semibold">Cài một lần, AI của bạn làm đúng cách của team</h2>
        <p className="text-base leading-relaxed text-muted-foreground">Mỗi skill là một gói hướng dẫn và mẫu mà Claude đọc khi cần. Báo giá đúng bảng giá, báo cáo đúng mẫu, không phải dặn lại từ đầu.</p>
        <ol className="flex flex-col gap-3">
          {HERO_STEPS.map(([t, d], i) => (
            <li key={t} className="flex items-start gap-3 text-sm">
              <span className="num flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary">{i + 1}</span>
              <span className="pt-0.5"><b className="font-semibold">{t}</b> <span className="text-muted-foreground">· {d}</span></span>
            </li>
          ))}
        </ol>
      </div>
      <div aria-hidden className="flex min-w-0 flex-col gap-3 rounded-[16px] bg-foreground p-5 text-background max-lg:hidden">
        <div className="flex items-center gap-1.5 text-xs text-background/60"><span className="size-2.5 rounded-full bg-background/20" /><span className="size-2.5 rounded-full bg-background/20" /><span className="size-2.5 rounded-full bg-background/20" /><span className="ml-3">Claude Desktop</span></div>
        <p className="ml-auto max-w-[85%] rounded-[12px] bg-background/10 px-4 py-3 text-sm">Làm báo giá Base Work+ cho Lam Sơn, 60 user, giảm 10% vì gia hạn 2 năm</p>
        <p className="flex items-center gap-2 text-xs text-background/60"><span className="inline-flex items-center gap-1 rounded-md bg-background/10 px-2 py-0.5 text-background"><Sparkles size={12} />bao-gia-base</span>đang dùng skill của team</p>
        <div className="rounded-[12px] bg-background/10 p-4 text-sm">
          <p>Báo giá đã sẵn sàng theo bảng giá 2027:</p>
          <dl className="mt-3 flex flex-col gap-1.5 text-sm">
            <div className="flex justify-between gap-3 text-background/80"><dt>Base Work+ · 60 user × 24 tháng</dt><dd className="num">172.800.000 ₫</dd></div>
            <div className="flex justify-between gap-3 text-background/80"><dt>Chiết khấu gia hạn 2 năm (10%)</dt><dd className="num">-17.280.000 ₫</dd></div>
            <div className="flex justify-between gap-3 font-semibold"><dt>Tổng trước VAT</dt><dd className="num">155.520.000 ₫</dd></div>
          </dl>
          <p className="mt-3 text-xs text-primary-border">bao-gia-lam-son.docx</p>
        </div>
      </div>
    </section>
  );
}

/** "Bộ skill theo vai trò": three tinted cards, "Cài cả bộ" downloads one zip with a folder per skill. */
export function SetsRow() {
  const q = useQuery({ queryKey: ["aihub", "sets"], queryFn: () => api<{ items: SkillSet[] }>("GET", "/aihub/sets") });
  const dl = useMutation({
    mutationFn: (id: string) => api<{ filename: string; content_base64: string }>("POST", `/aihub/sets/${id}/download`, {}),
    onSuccess: (r) => saveBase64(r.filename, r.content_base64),
    onError: (e) => notify.error(e instanceof Error ? e.message : "Không tải được bộ skill"),
  });
  const items = q.data?.items ?? [];
  if (!items.length) return null;
  return (
    <section className="flex flex-col gap-3" data-testid="ah-sets" aria-label="Bộ skill theo vai trò">
      <h2 className="text-lg font-semibold">Bộ skill theo vai trò</h2>
      <ul className="grid gap-4 md:grid-cols-3">
        {items.map((s) => (
          <li key={s.id} className={cn("flex flex-col gap-3 rounded-card p-5", TONE[s.tone])} data-testid="ah-set">
            <span className="flex gap-2">{s.icons.map((i) => <span key={i} className="flex size-9 items-center justify-center rounded-[10px] bg-card shadow-surface"><SkillIcon icon={i} size={32} className={cn("!bg-transparent", TONE_TEXT[s.tone])} /></span>)}</span>
            <div className="min-w-0 flex-1">
              <h3 className="text-base font-semibold">{s.name}</h3>
              <p className="mt-0.5 text-sm text-muted-foreground">{s.description}</p>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className={cn("num text-sm font-medium", TONE_TEXT[s.tone])}>{s.skill_count} skill</span>
              <Button variant="secondary" loading={dl.isPending && dl.variables === s.id} onClick={() => dl.mutate(s.id)} data-testid="set-download"><Download size={16} aria-hidden />Cài cả bộ</Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "Dùng nhiều trong team": a 3-column grid of skill cards. */
export function TopGrid({ items, total, onAll }: { items: HomeCard[] | undefined; total: number | undefined; onAll: () => void }) {
  if (!items?.length) return null;
  return (
    <section className="flex flex-col gap-3" data-testid="ah-top" aria-label="Dùng nhiều trong team">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-semibold">Dùng nhiều trong team</h2>
        <button type="button" onClick={onAll} className="cursor-pointer text-sm font-medium text-primary hover:underline" data-testid="ah-all">Xem tất cả{total ? ` ${total} skill` : ""}</button>
      </div>
      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="skill-list">
        {items.map((s) => (
          <li key={s.id} className="min-w-0" data-testid="skill-card" data-slug={s.name}>
            <Link to="/ai-hub/$id" params={{ id: s.id }} search={(x: unknown) => x as never} className="flex h-full min-w-0 flex-col gap-3 rounded-card border border-border-soft bg-card p-5 transition-colors hover:bg-muted/40">
              <span className="flex items-start gap-3">
                <SkillIcon icon={s.icon} group={s.group} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="text-base font-semibold [overflow-wrap:anywhere]">{s.display_name || s.name}</span>{s.team_pick && <TeamPickBadge />}</span>
                  <span className="block truncate font-mono text-xs text-muted-foreground">{s.name}</span>
                </span>
              </span>
              <span className="line-clamp-2 text-sm leading-5 text-muted-foreground">{s.description}</span>
              <ClientChips clients={s.clients} />
              <span className="mt-auto flex items-center gap-2 border-t border-border-soft pt-3 text-xs text-muted-foreground">
                <Avatar name={s.author.name} id={s.author.id} />
                <span className="truncate">{s.author.name}</span>
                <span className="num">· v{s.version ?? "?"}</span>
                <span className="num ml-auto inline-flex items-center gap-1"><Download size={12} aria-hidden />{s.download_count}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "Mới trong tuần": a list with the day at the right. */
export function WeekList({ items }: { items: HomeCard[] | undefined }) {
  if (!items?.length) return null;
  return (
    <section className="overflow-hidden rounded-card bg-card shadow-surface" data-testid="ah-week" aria-label="Mới trong tuần">
      <h2 className="flex items-center gap-2 px-5 py-4 text-base font-semibold">Mới trong tuần <span className="num rounded-full bg-muted px-2 text-xs text-muted-foreground">{items.length}</span></h2>
      <ul>
        {items.map((s) => (
          <li key={s.id} data-testid="week-item" data-slug={s.name}>
            <Link to="/ai-hub/$id" params={{ id: s.id }} search={(x: unknown) => x as never} className="flex min-h-16 items-center gap-3 border-t border-border-soft px-5 py-3 hover:bg-muted/40">
              <SkillIcon icon={s.icon} group={s.group} size={36} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2"><span className="text-sm font-semibold">{s.display_name || s.name}</span><span className="truncate font-mono text-xs text-muted-foreground">{s.name}</span></span>
                <span className="block truncate text-sm text-muted-foreground"><span className="num">v{s.version ?? "?"}</span> · {s.description}</span>
              </span>
              <span className="num shrink-0 text-sm text-muted-foreground">{dayLabel(s.updated_at)}</span>
              <ChevronRight size={16} aria-hidden className="shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The dashed card: how to send your own skill. */
export function SendCta({ canPost, onUpload }: { canPost: boolean; onUpload: () => void }) {
  return (
    <aside className="flex flex-col gap-3 rounded-card border border-dashed border-primary-border bg-primary-soft/40 p-5" data-testid="ah-cta">
      <h2 className="flex items-center gap-2 text-base font-semibold text-primary"><Code2 size={16} aria-hidden />Có quy trình hay? Đóng gói thành skill</h2>
      <p className="text-sm text-muted-foreground">Tải lên thư mục có SKILL.md, hoặc nhờ AI của bạn gửi thẳng qua Kết nối AI. Hệ thống kiểm cấu trúc trước khi vào hàng chờ duyệt.</p>
      <ol className="flex flex-col gap-2 text-sm">
        {["Viết SKILL.md theo mẫu có sẵn", "Tải lên hoặc gửi qua Kết nối AI", "Người duyệt xem, xuất bản cho cả team"].map((t, i) => (
          <li key={t} className="flex items-center gap-2.5"><span className="num flex size-5 shrink-0 items-center justify-center rounded-full bg-card text-xs font-semibold text-primary">{i + 1}</span>{t}</li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-3">
        {canPost && <Button onClick={onUpload} data-testid="cta-upload"><Upload size={16} aria-hidden />Tải lên</Button>}
        <Link to="/knowledge" className="text-sm font-medium text-primary hover:underline">Xem hướng dẫn</Link>
      </div>
    </aside>
  );
}
