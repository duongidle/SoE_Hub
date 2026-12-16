import { BarChart3, Star, Calculator, Code2, FileSpreadsheet, FileText, Handshake, Mail, MessageSquare, PenTool, Presentation, Search, Sparkles, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { CLIENT_LABEL } from "../library/common";

/** The icons an author can pick for a skill (same list as the server, aihub/kind.ts SKILL_ICONS). No icon = sparkles. */
export const SKILL_ICON: Record<string, { icon: LucideIcon; label: string }> = {
  sparkles: { icon: Sparkles, label: "Chung" },
  handshake: { icon: Handshake, label: "Khách hàng" },
  calculator: { icon: Calculator, label: "Tính toán" },
  "file-spreadsheet": { icon: FileSpreadsheet, label: "Bảng tính" },
  presentation: { icon: Presentation, label: "Slide" },
  mail: { icon: Mail, label: "Email" },
  "pen-tool": { icon: PenTool, label: "Soạn thảo" },
  "bar-chart": { icon: BarChart3, label: "Báo cáo" },
  "file-text": { icon: FileText, label: "Tài liệu" },
  "message-square": { icon: MessageSquare, label: "Tin nhắn" },
  search: { icon: Search, label: "Tìm kiếm" },
  code: { icon: Code2, label: "Lập trình" },
};

/** Tile colours by group, from the theme tokens (light and dark). */
export const GROUP_TONE: Record<string, string> = {
  sales: "bg-primary-soft text-primary",
  data: "bg-teal-bg text-teal",
  docs: "bg-warn-bg text-warn",
  dev: "bg-gray-bg text-gray",
  other: "bg-pink-bg text-pink",
};

/** The square tile of a skill: its icon on the colour of its group. */
export function SkillIcon({ icon, group, size = 40, className }: { icon: string | null | undefined; group?: string | null; size?: number; className?: string }) {
  const I = (icon && SKILL_ICON[icon]?.icon) || Sparkles;
  return (
    <span aria-hidden className={cn("flex shrink-0 items-center justify-center", size >= 48 ? "rounded-[16px]" : "rounded-[12px]", (group && GROUP_TONE[group]) || GROUP_TONE.sales, className)} style={{ width: size, height: size }}>
      <I size={size >= 36 ? 20 : 16} strokeWidth={1.8} />
    </span>
  );
}

export const TeamPickBadge = () => <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-warn-bg px-1.5 py-px text-xs font-medium text-warn" data-testid="team-pick"><Star size={12} aria-hidden fill="currentColor" />Team chọn</span>;

/** The chip row of clients (small grey chips). */
export const ClientChips = ({ clients }: { clients: string[] }) => (
  <span className="flex flex-wrap gap-1.5">{clients.map((c) => <span key={c} className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">{CLIENT_LABEL[c] ?? c}</span>)}</span>
);

