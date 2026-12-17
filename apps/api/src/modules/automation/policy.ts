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
export type AutomationDenial = "ai_not_allowed" | "no_menu" | "forbidden_group" | "automation_module";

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
