import type { Operation } from "../../core/types";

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
