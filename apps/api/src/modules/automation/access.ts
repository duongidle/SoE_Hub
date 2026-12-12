import { and, eq, isNull, or, type SQL } from "drizzle-orm";
import { AppError, type Actor } from "@soe/shared";
import { automations, type AutomationRow } from "@soe/db";
import { systemScope } from "../../auth/access";
import type { HandlerCtx } from "../../core/types";

/** Who may touch which automation (design module13 3): ONE place, used by the commands of the model (`index.ts`) and of the runs (`run-ops.ts`). */
export type Ctx = HandlerCtx<Actor>;

export interface Who {
  userId: string;
  admin: boolean;
  /** The Manager at the root of a tree: the owner of the automations of that tree. */
  treeOwner: boolean;
}
export async function who(ctx: Ctx): Promise<Who> {
  const p = await ctx.access.requirePrincipal();
  return { userId: p.userId, admin: p.roles.includes("admin"), treeOwner: p.roles.includes("manager") && p.managerId === p.userId };
}
/** Tree automation: Admin or the owner of that tree. Personal: only its owner (Admin included: no business access). */
export function canManage(w: Who, a: Pick<AutomationRow, "kind" | "ownerUserId" | "treeManagerId">): boolean {
  return a.kind === "personal" ? a.ownerUserId === w.userId : w.admin || (w.treeOwner && a.treeManagerId === w.userId);
}
/** SQL of the rows a person may see (the same rule as `canManage`). */
export function visibleSql(w: Who): SQL {
  const mine = and(eq(automations.kind, "personal"), eq(automations.ownerUserId, w.userId))!;
  if (w.admin) return or(mine, eq(automations.kind, "tree"))!;
  if (w.treeOwner) return or(mine, and(eq(automations.kind, "tree"), eq(automations.treeManagerId, w.userId)))!;
  return mine;
}
export async function load(ctx: Ctx, id: string, w?: Who): Promise<{ row: AutomationRow; who: Who }> {
  const me = w ?? (await who(ctx));
  const [row] = await ctx.db.select().from(automations).where(and(systemScope(), eq(automations.id, id), isNull(automations.deletedAt))).limit(1);
  // The same answer for "not there" and "not yours": no hint that it exists.
  if (!row || !canManage(me, row)) throw new AppError("not_found", "Không tìm thấy automation này.");
  return { row, who: me };
}

