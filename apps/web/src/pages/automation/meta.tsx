import { BookOpen, ShieldCheck, Sparkles, UserPlus, Workflow, Bell, Braces, CalendarClock, ClipboardCheck, ClipboardList, Clock, Code2, Cog, FilePlus2, Filter, Globe, GitBranch, Handshake, ListChecks, ListPlus, MessageSquare, MousePointerClick, PenLine, Play, Plus, Repeat, RefreshCw, Reply, Replace, ScanSearch, BadgeCheck, Search, Table2, Timer, Trash2, UserRoundCog, Users, Variable, Webhook, OctagonX, LayoutTemplate, Banknote, CircleCheckBig, type LucideIcon } from "lucide-react";

/** Colour of each group of steps: a soft tile (tokens only). */
export const GROUP_TONE: Record<string, { dot: string; chip: string; tile: string }> = {
  trigger: { dot: "bg-primary", chip: "bg-primary-soft text-primary", tile: "bg-primary-soft text-primary" },
  logic: { dot: "bg-gray-dot", chip: "bg-gray-bg text-gray", tile: "bg-gray-bg text-gray" },
  data: { dot: "bg-info-dot", chip: "bg-info-bg text-info", tile: "bg-info-bg text-info" },
  deal: { dot: "bg-warn-dot", chip: "bg-warn-bg text-warn", tile: "bg-warn-bg text-warn" },
  workhub: { dot: "bg-ai-dot", chip: "bg-ai-bg text-ai", tile: "bg-ai-bg text-ai" },
  notify: { dot: "bg-ok-dot", chip: "bg-ok-bg text-ok", tile: "bg-ok-bg text-ok" },
  operation: { dot: "bg-teal-dot", chip: "bg-teal-bg text-teal", tile: "bg-teal-bg text-teal" },
  external: { dot: "bg-pink-dot", chip: "bg-pink-bg text-pink", tile: "bg-pink-bg text-pink" },
  code: { dot: "bg-yellow-dot", chip: "bg-yellow-bg text-yellow", tile: "bg-yellow-bg text-yellow" },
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
const APP_ICON: Record<string, LucideIcon> = { form: ClipboardList, knowledge: BookOpen, aihub: Sparkles, onboarding: UserPlus, feedback: MessageSquare, automation: Workflow, admin: ShieldCheck, workspace: ListChecks };
/** The colour of an app: its group's, or one of the free tones picked by its name (the same app is always the same colour). */
const FREE_TONES = ["operation", "workhub", "deal", "external", "data", "notify"] as const;
export const appToneKey = (key: string): string => (GROUP_TONE[key] ? key : FREE_TONES[[...key].reduce((n, c) => n + c.charCodeAt(0), 0) % FREE_TONES.length]!);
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
