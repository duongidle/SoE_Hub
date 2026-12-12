import { AlarmClock, BookOpen, Bot, BriefcaseBusiness, ClipboardList, Database, GraduationCap, Handshake, Megaphone, MessageSquare, Sunrise, UserRound, Bell, type LucideIcon } from "lucide-react";

/** Pure parts of the Notifications page: the icon of a group, the button a row carries, the times of "Nhắc lại sau". */

export const CATEGORY_ICON: Record<string, LucideIcon> = {
  account: UserRound,
  datahub: Database,
  ai: Bot,
  deal: Handshake,
  reminder: AlarmClock,
  digest: Sunrise,
  announcement: Megaphone,
  feedback: MessageSquare,
  workhub: BriefcaseBusiness,
  form: ClipboardList,
  library: BookOpen,
  onboarding: GraduationCap,
};
export const categoryIcon = (category: string): LucideIcon => CATEGORY_ICON[category] ?? Bell;

export interface ActionRow {
  type: string;
  link: string | null;
  object_type?: string | null;
  action_state?: string | null;
}

/** The button on a row that needs action: the one step that handles it. Types not listed here are opened by clicking the row (their link). */
const ACTION_LABEL: Record<string, string> = {
  "form.grade.pending": "Chấm bài",
  "workspace.task.review": "Duyệt việc",
  "workspace.due_request.requested": "Xem yêu cầu dời hạn",
  "post.pending": "Duyệt bài",
  "ai.connection.requested": "Duyệt kết nối",
};

/** An unpaid instalment goes to the tool Ghép tiền về (the same place as "Xác nhận tiền về" on the instalment list); only a person who may write payments has it. */
export const PAYMENT_MATCH_HREF = "/quan-ly-deal/thanh-toan?tab=match";

export function rowAction(n: ActionRow, canConfirmPayment: boolean): { label: string; href: string } | null {
  if (n.action_state !== "open") return null;
  if (n.type === "deal.due" && n.object_type === "deal_payment") return canConfirmPayment ? { label: "Xác nhận tiền về", href: PAYMENT_MATCH_HREF } : null;
  const label = ACTION_LABEL[n.type];
  return label && n.link ? { label, href: n.link } : null;
}

export type SnoozeKind = "1h" | "afternoon" | "tomorrow";
export const SNOOZE_LABEL: Record<SnoozeKind, string> = { "1h": "1 giờ nữa", afternoon: "Chiều nay", tomorrow: "Sáng mai" };

const VN_OFFSET_MS = 7 * 3_600_000;
const vnParts = (d: Date) => {
  const v = new Date(d.getTime() + VN_OFFSET_MS);
  return { y: v.getUTCFullYear(), m: v.getUTCMonth() + 1, d: v.getUTCDate(), h: v.getUTCHours() };
};
const at = (y: number, m: number, d: number, hh: number, mm: number) => new Date(Date.UTC(y, m - 1, d, hh, mm) - VN_OFFSET_MS);

/** The moment a snooze ends (Vietnam time): 1 hour from now, 14:00 today, 08:30 tomorrow. "Chiều nay" is not offered once it is 14:00 or later (null). */
export function snoozeUntil(kind: SnoozeKind, now = new Date()): Date | null {
  const p = vnParts(now);
  if (kind === "1h") return new Date(now.getTime() + 3_600_000);
  if (kind === "afternoon") return p.h < 14 ? at(p.y, p.m, p.d, 14, 0) : null;
  const next = vnParts(new Date(now.getTime() + 86_400_000));
  return at(next.y, next.m, next.d, 8, 30);
}
