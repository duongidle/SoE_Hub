import { sql } from "drizzle-orm";
import { businessDate } from "@soe/shared";
import type { Actor } from "@soe/shared";
import type { HandlerCtx } from "../../core/types";
import { isConnectionActor } from "../../core/ai-gate";
import { changeStatus } from "./tasks";

/**
 * Handing in a form finishes the onboarding task that asks for it (design module10 5.2), as the person who handed it in. Called by the form module right after a response
 * of a person is saved, in the same transaction. ONE task per response: the one due today, else the oldest one that is late, else the nearest one still to come; a task that
 * is already done is never touched, so a replayed response (same attempt) does nothing. A response sent through a token or an AI connection finishes nothing (the task is for a real person).
 * Returns the id of the task it finished, or null.
 */
export async function completeTaskByForm(ctx: HandlerCtx<Actor>, formId: string, userId: string, now = new Date()): Promise<string | null> {
  if (isConnectionActor(ctx.actor) || ctx.actor.userId !== userId) return null;
  const today = businessDate(now);
  const r = await ctx.db.execute(sql`/*scope:system*/ SELECT t.id FROM onb_occurrences o JOIN onb_items i ON i.id = o.item_id JOIN onb_plans p ON p.id = o.plan_id JOIN ws_tasks t ON t.id = o.task_id
    WHERE i.form_id = ${formId}::uuid AND p.staff_id = ${userId}::uuid AND p.status = 'active' AND t.assignee_id = ${userId}::uuid AND t.deleted_at IS NULL AND t.status IN ('todo', 'doing')
    ORDER BY (o.on_date = ${today}::date) DESC, (o.on_date > ${today}::date), o.on_date, t.id LIMIT 1`);
  const id = (r.rows[0] as { id: string } | undefined)?.id;
  if (!id) return null;
  await changeStatus(ctx, { id, action: "complete", byForm: true });
  return id;
}
