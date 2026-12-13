import { Banknote, BookOpen, Briefcase, Database, FileText, LayoutDashboard, ListChecks, Sparkles, Table2, UserRound, Zap, type LucideIcon } from "lucide-react";

/** The quick filters of Tìm nhanh and the kinds of `home.search` each one asks for (V1-G). "Tất cả" also lists the pages and the commands. */
export interface Chip { id: string; label: string; kinds: string[] }
export const CHIPS: Chip[] = [
  { id: "all", label: "Tất cả", kinds: [] },
  { id: "deal", label: "Deal", kinds: ["deal"] },
  { id: "task", label: "Việc", kinds: ["task"] },
  { id: "article", label: "Bài viết", kinds: ["article", "skill"] },
  { id: "datahub", label: "Datahub", kinds: ["datahub", "table", "dashboard"] },
  { id: "form", label: "Form", kinds: ["form"] },
  { id: "person", label: "Người", kinds: ["person"] },
];
export const chipOfKind = (kind: string): string => CHIPS.find((c) => c.kinds.includes(kind))?.id ?? "all";

/** Icon and colour of the square at the left of a result, by kind. */
export const KIND_STYLE: Record<string, { icon: LucideIcon; tone: string }> = {
  deal: { icon: Briefcase, tone: "bg-primary-soft text-primary" },
  task: { icon: ListChecks, tone: "bg-info-bg text-info" },
  article: { icon: BookOpen, tone: "bg-ai-bg text-ai" },
  skill: { icon: Sparkles, tone: "bg-ai-bg text-ai" },
  datahub: { icon: Database, tone: "bg-muted text-muted-foreground" },
  table: { icon: Table2, tone: "bg-muted text-muted-foreground" },
  form: { icon: FileText, tone: "bg-muted text-muted-foreground" },
  dashboard: { icon: LayoutDashboard, tone: "bg-muted text-muted-foreground" },
  person: { icon: UserRound, tone: "bg-ok-bg text-ok" },
  payment: { icon: Banknote, tone: "bg-warn-bg text-warn" },
  command: { icon: Zap, tone: "bg-ok-bg text-ok" },
  page: { icon: LayoutDashboard, tone: "bg-muted text-muted-foreground" },
};
export const styleOf = (kind: string | undefined) => KIND_STYLE[kind ?? "page"] ?? KIND_STYLE.page!;

/** Where each group stands in the list: what was asked for first, the pages and the commands last. */
export const GROUP_ORDER = ["Gần đây", "Deal", "Việc", "Bài Knowledge", "Skill AI", "Datahub", "Bảng", "Form", "Dashboard", "Người", "Workhub", "Trang", "Lệnh"];
export const groupRank = (g: string): number => { const i = GROUP_ORDER.indexOf(g); return i < 0 ? GROUP_ORDER.length - 2 : i; };
