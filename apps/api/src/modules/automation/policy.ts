import type { Operation } from "../../core/types";
import { MENU_LABELS, type MenuRef } from "../../core/ai-policy";

/**
 * What an automation may call (design module13 3, "Luật cứng"). ONE function: `publish_check` uses it to refuse a flow that calls a closed
 * operation, the node catalog uses it to list the operations a "Gọi thao tác" node offers, and the runner (13A-2) uses it again before every call.
 *
 * Closed to automations, the same as to an AI connection plus the automation module itself:
 * - `aiAllowed: false` (this covers the big operations: close or reopen a period, adjust commission, template edits, column role change, publish...);
 * - an operation no menu declares (`ai` is null): closed by default;
 * - the forbidden groups of AI (`hard`, org, guest grant, transfer, settings, audit log): the Admin switch for AI does not open them for automations;
 * - `automation.*`: an automation never edits automations.
 * A task marked `human_only` cannot be changed by an automation either; that depends on the task, so the executor refuses it at run time.
 */
export type AutomationDenial = "ai_not_allowed" | "no_menu" | "forbidden_group" | "automation_module" | "not_listed";

/**
 * The operations an automation may call (13J-E): a list made on purpose, one place. Business work a flow needs (tasks, rows of a deal, form answers, onboarding, payment schedule);
 * not configuration or admin (lists, columns, views, dashboards, sharing, accounts), not deleting a structure, not what only a screen reads (menus, counts, suggestions),
 * not what a step kind already does (add or edit a row, notify, comment, confirm a payment...). The value is the short label people read.
 */
export const AUTOMATION_OPERATIONS: Readonly<Record<string, string>> = {
  "datahub.export.create": "Xuất bảng ra file",
  "metrics.query": "Tính một chỉ số",
  "file.download.url": "Lấy link tải file",
  "reminder.create": "Đặt nhắc hẹn",
  "form.response.list": "Danh sách phản hồi của form",
  "form.response.get": "Xem một phản hồi của form",
  "form.response.summary": "Tóm tắt phản hồi của form",
  "form.response.submit": "Gửi phản hồi vào form",
  "onboarding.plan.assign": "Giao lộ trình cho nhân sự",
  "onboarding.plan.stop": "Dừng lộ trình của nhân sự",
  "onboarding.progress.get": "Xem tiến độ onboarding",
  "knowledge.article.search": "Tìm bài Knowledge",
  "knowledge.article.get": "Đọc một bài Knowledge",
  "workspace.task.update": "Sửa việc",
  "workspace.task.complete": "Hoàn thành việc",
  "workspace.task.cancel": "Huỷ việc",
  "workspace.task.reopen": "Mở lại việc",
  "workspace.task.watcher.add": "Thêm người theo dõi việc",
  "workspace.task.watcher.remove": "Bỏ người theo dõi việc",
  "workspace.task.content.set": "Ghi mô tả việc",
  "workspace.task.fields.set": "Điền trường tuỳ chỉnh của việc",
  "workspace.task.tag.add": "Gắn tag vào việc",
  "workspace.task.tag.remove": "Gỡ tag khỏi việc",
  "workspace.task.bulk_update": "Sửa nhiều việc cùng lúc",
  "workspace.task.get": "Xem một việc",
  "workspace.task.list": "Danh sách việc",
  "workspace.row.tasks": "Việc gắn một dòng dữ liệu",
  "workspace.deal.tasks": "Việc theo deal",
  "workspace.comment.list": "Danh sách bình luận",
};

export type AutomationAccess = { allowed: true } | { allowed: false; reason: AutomationDenial; message: string };

export function isOperationAllowedForAutomation(op: Pick<Operation, "name" | "aiAllowed" | "ai"> | undefined): AutomationAccess {
  if (!op) return { allowed: false, reason: "no_menu", message: "Thao tác không tồn tại." };
  if (/^automation\./.test(op.name)) return { allowed: false, reason: "automation_module", message: "Automation không gọi thao tác của chính Automation." };
  if (!op.aiAllowed) return { allowed: false, reason: "ai_not_allowed", message: `Thao tác ${op.name} chỉ người thật được làm, automation không gọi được.` };
  if (!op.ai) return { allowed: false, reason: "no_menu", message: `Thao tác ${op.name} chưa mở cho automation.` };
  if (op.ai.forbidden) return { allowed: false, reason: "forbidden_group", message: `Thao tác ${op.name} thuộc nhóm bị cấm với automation.` };
  return { allowed: true };
}

/**
 * What a "Gọi thao tác" step may call (13J-E): the hard rules above AND the list. The catalog, `publish_check` and the step itself use this one; the step kinds
 * (add a row, create a task...) call their own operations through the runner with the hard rules only.
 */
export function isOperationOfferedToAutomation(op: Pick<Operation, "name" | "aiAllowed" | "ai"> | undefined): AutomationAccess {
  const hard = isOperationAllowedForAutomation(op);
  if (!hard.allowed) return hard;
  if (!(op!.name in AUTOMATION_OPERATIONS)) return { allowed: false, reason: "not_listed", message: "Thao tác này không còn dùng trong automation." };
  return hard;
}

/**
 * The name of an operation as people read it in "Gọi thao tác" (13F-C): the first clause of its summary, before a colon, a bracket or the first full stop, cut at 70 characters.
 * "Sửa biểu đồ (gửi lại cả JSON mới…). Chỉ chủ datahub." reads "Sửa biểu đồ". One place, so no screen invents its own.
 */
export function operationLabel(summary: string): string {
  const first = (summary.split(/\.(?:\s|$)|[:(—]/)[0] ?? "").trim().replace(/[.,;`]+$/, "");
  const cut = first.length > 70 ? `${first.slice(0, 69).trimEnd()}…` : first;
  return cut ? cut[0]!.toUpperCase() + cut.slice(1) : summary.slice(0, 70);
}
/** The group of an operation = the menu it belongs to ("Quản lý Deal", "Datahub", "Workspace"…). */
/**
 * The "app" of an operation in the step picker (13J-D): the group of the step kinds when the menu is the same thing under another name (Quản lý Deal, Dữ liệu, Workhub, Thông báo),
 * otherwise the menu itself (Knowledge, AI Hub, Onboarding...). One place, so the picker only groups by `app`.
 */
const MENU_APP: Partial<Record<MenuRef, { key: string; label: string }>> = {
  deal: { key: "deal", label: "Quản lý Deal" },
  datahub: { key: "data", label: "Dữ liệu" },
  by_target: { key: "data", label: "Dữ liệu" },
  workspace: { key: "workhub", label: "Workhub" },
  notify: { key: "notify", label: "Thông báo" },
};
export const operationApp = (menu: MenuRef): { key: string; label: string } => MENU_APP[menu] ?? { key: menu, label: operationGroupLabel(menu) };
export const operationGroupLabel = (menu: MenuRef): string => (menu === "none" ? "Khác" : menu === "by_target" ? MENU_LABELS.datahub : MENU_LABELS[menu]);
