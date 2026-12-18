import { BookOpen, ShieldCheck, Sparkles, UserPlus, Workflow, Bell, Braces, CalendarClock, ClipboardCheck, ClipboardList, Clock, Code2, Cog, FilePlus2, Filter, Globe, GitBranch, Handshake, ListChecks, ListPlus, MessageSquare, MousePointerClick, PenLine, Play, Plus, Repeat, RefreshCw, Reply, Replace, ScanSearch, BadgeCheck, Search, Table2, Timer, Trash2, UserRoundCog, Users, Variable, Webhook, OctagonX, Sheet, Zap, LayoutTemplate, Banknote, CircleCheckBig, type LucideIcon } from "lucide-react";

/** Colour of each group of steps: a soft tile (tokens only). */
export const GROUP_TONE: Record<string, { dot: string; chip: string; tile: string; /** a soft border line and its text colour (the frame of a loop) */ line: string; text: string }> = {
  trigger: { dot: "bg-primary", chip: "bg-primary-soft text-primary", tile: "bg-primary-soft text-primary", line: "border-primary/40", text: "text-primary" },
  logic: { dot: "bg-gray-dot", chip: "bg-gray-bg text-gray", tile: "bg-gray-bg text-gray", line: "border-gray-dot/50", text: "text-gray" },
  data: { dot: "bg-info-dot", chip: "bg-info-bg text-info", tile: "bg-info-bg text-info", line: "border-info-dot/50", text: "text-info" },
  deal: { dot: "bg-warn-dot", chip: "bg-warn-bg text-warn", tile: "bg-warn-bg text-warn", line: "border-warn-dot/50", text: "text-warn" },
  workhub: { dot: "bg-ai-dot", chip: "bg-ai-bg text-ai", tile: "bg-ai-bg text-ai", line: "border-ai-dot/50", text: "text-ai" },
  notify: { dot: "bg-ok-dot", chip: "bg-ok-bg text-ok", tile: "bg-ok-bg text-ok", line: "border-ok-dot/50", text: "text-ok" },
  operation: { dot: "bg-teal-dot", chip: "bg-teal-bg text-teal", tile: "bg-teal-bg text-teal", line: "border-teal-dot/50", text: "text-teal" },
  external: { dot: "bg-pink-dot", chip: "bg-pink-bg text-pink", tile: "bg-pink-bg text-pink", line: "border-pink-dot/50", text: "text-pink" },
  code: { dot: "bg-yellow-dot", chip: "bg-yellow-bg text-yellow", tile: "bg-yellow-bg text-yellow", line: "border-yellow-dot/50", text: "text-yellow" },
};

export const toneOf = (group: string) => GROUP_TONE[group] ?? GROUP_TONE.logic!;

export const GROUP_ICON: Record<string, LucideIcon> = { trigger: Play, logic: GitBranch, data: Table2, deal: Handshake, workhub: ListChecks, notify: Bell, operation: Cog, external: Globe, code: Code2 };

const TYPE_ICON: Record<string, LucideIcon> = {
  "trigger.row.created": FilePlus2,
  "trigger.row.updated": PenLine,
  "trigger.row.changed": RefreshCw,
  "trigger.row.deleted": Trash2,
  "trigger.deal.status_changed": Handshake,
  "trigger.deal.payment_confirmed": Banknote,
  "trigger.deal.participants_changed": Users,
  "trigger.form.submitted": ClipboardCheck,
  "trigger.task.created": ListPlus,
  "trigger.task.status_changed": ListChecks,
  "trigger.task.decided": CircleCheckBig,
  "trigger.date_offset": CalendarClock,
  "trigger.schedule": Clock,
  "trigger.webhook": Webhook,
  "trigger.manual": MousePointerClick,
  "trigger.sheet.row_added": FilePlus2,
  "sheet.row.find_one": Search,
  "sheet.row.create": Plus,
  "sheet.row.update": PenLine,
  "logic.condition": GitBranch,
  "logic.filter": Filter,
  "logic.loop": Repeat,
  "logic.delay": Timer,
  "logic.set_variable": Variable,
  "logic.stop": OctagonX,
  "data.row.find_one": Search,
  "data.row.find_many": ScanSearch,
  "data.row.create": Plus,
  "data.row.update": PenLine,
  "data.row.upsert": Replace,
  "data.row.delete": Trash2,
  "deal.upsert": Handshake,
  "payment.match": ScanSearch,
  "payment.confirm": BadgeCheck,
  "task.create": ListPlus,
  "task.apply_template": LayoutTemplate,
  "task.set_status": RefreshCw,
  "comment.create": MessageSquare,
  "notify.send": Bell,
  "operation.call": UserRoundCog,
  "http.request": Globe,
  "webhook.respond": Reply,
  "code.js": Braces,
};
/** The icon of an app of the step picker: the group icon, or one of its own (Knowledge, AI Hub...). */
const APP_ICON: Record<string, LucideIcon> = { datahub: Table2, google_sheet: Sheet, other: Zap, form: ClipboardList, knowledge: BookOpen, aihub: Sparkles, onboarding: UserPlus, feedback: MessageSquare, automation: Workflow, admin: ShieldCheck, workspace: ListChecks };
/** The colour of an app: its group's, or one of the free tones picked by its name (the same app is always the same colour). */
const FREE_TONES = ["operation", "workhub", "deal", "external", "data", "notify"] as const;
const APP_TONE: Record<string, string> = { datahub: "data", google_sheet: "notify", other: "logic" };
export const appToneKey = (key: string): string => (APP_TONE[key] ?? (GROUP_TONE[key] ? key : FREE_TONES[[...key].reduce((n, c) => n + c.charCodeAt(0), 0) % FREE_TONES.length]!));
/** The icon of an app as an element (a component picked at render time cannot be written inline). */
export function AppIcon({ app, size }: { app: string; size: number }) {
  const Icon = GROUP_ICON[app] ?? APP_ICON[app] ?? Cog;
  return <Icon size={size} />;
}
export const iconOf = (type: string, group?: string): LucideIcon => TYPE_ICON[type] ?? GROUP_ICON[group ?? type.split(".")[0] ?? ""] ?? ClipboardList;

/** The icon of a step type as an element (a component picked at render time cannot be written inline). */
export function NodeIcon({ type, group, size }: { type: string; group?: string; size: number }) {
  const Icon = TYPE_ICON[type] ?? GROUP_ICON[group ?? type.split(".")[0] ?? ""] ?? ClipboardList;
  return <Icon size={size} />;
}

/** What makes an automation start, in one or two words, with its own soft colour (a tone of the step groups): one place for the list and anything else that names the way an automation starts. */
export const TRIGGER_KIND: Record<string, { label: string; tone: string }> = {
  "trigger.schedule": { label: "Định kỳ", tone: "data" },
  "trigger.date_offset": { label: "Trước hoặc sau ngày đã chọn", tone: "data" },
  "trigger.manual": { label: "Thủ công", tone: "logic" },
  "trigger.sheet.row_added": { label: "Dòng mới trong Sheet", tone: "notify" },
  "trigger.row.created": { label: "Dòng mới", tone: "notify" },
  "trigger.row.updated": { label: "Dòng thay đổi", tone: "deal" },
  "trigger.row.changed": { label: "Dòng mới hoặc thay đổi", tone: "operation" },
  "trigger.row.deleted": { label: "Dòng bị xoá", tone: "external" },
  "trigger.webhook": { label: "Webhook", tone: "code" },
  "trigger.form.submitted": { label: "Form gửi", tone: "workhub" },
  "trigger.deal.status_changed": { label: "Deal đổi trạng thái", tone: "deal" },
  "trigger.deal.payment_confirmed": { label: "Tiền về", tone: "deal" },
  "trigger.deal.participants_changed": { label: "Deal đổi người tham gia", tone: "deal" },
  "trigger.task.created": { label: "Việc mới", tone: "workhub" },
  "trigger.task.status_changed": { label: "Việc đổi trạng thái", tone: "workhub" },
  "trigger.task.decided": { label: "Việc được quyết", tone: "workhub" },
};
