import { sql } from "drizzle-orm";
import { AppError, businessDate, type Actor } from "@soe/shared";
import type { HandlerCtx } from "../../core/types";
import { isHumanOnlyBlockedActor } from "../../core/ai-gate";
import { changeStatus } from "./tasks";

/**
 * Handing in a form finishes the onboarding task that asks for it (design module10 5.2), as the person who handed it in. Called by the form module right after a response
 * of a person is saved. ONE task per response: the one due today, else the oldest one that is late, else the nearest one still to come; a task that
 * is already done is never touched, so a replayed response (same attempt) does nothing. A response sent through a token or an AI connection finishes nothing (the task is for a real person).
 * It NEVER makes the submit fail (Opus 11/12): the task is closed in its own transaction after the response is saved; if that fails (for example a required Result field is
 * empty) the task stays as it was and the answer says which task and why, so the caller tells the person and logs it. Returns `{ done }` (task id or null) or `{ failed }`.
 */
export type CompleteByForm = { done: string | null; failed?: undefined } | { done?: undefined; failed: { task_id: string; task_name: string; reason: string } };

export async function completeTaskByForm(ctx: HandlerCtx<Actor>, formId: string, userId: string, now = new Date()): Promise<CompleteByForm> {
  if (isHumanOnlyBlockedActor(ctx.actor) || ctx.actor.userId !== userId) return { done: null };
  const today = businessDate(now);
  const r = await ctx.db.execute(sql`/*scope:system*/ SELECT t.id, t.name FROM onb_occurrences o JOIN onb_items i ON i.id = o.item_id JOIN onb_plans p ON p.id = o.plan_id JOIN ws_tasks t ON t.id = o.task_id
    WHERE i.form_id = ${formId}::uuid AND p.staff_id = ${userId}::uuid AND p.status = 'active' AND t.assignee_id = ${userId}::uuid AND t.deleted_at IS NULL AND t.status IN ('todo', 'doing')
    ORDER BY (o.on_date = ${today}::date) DESC, (o.on_date > ${today}::date), o.on_date, t.id LIMIT 1`);
  const row = r.rows[0] as { id: string; name: string } | undefined;
  if (!row) return { done: null };
  try {
    await ctx.db.transaction(async (tx) => {
      await changeStatus({ ...ctx, db: tx } as HandlerCtx<Actor>, { id: row.id, action: "complete", byForm: true });
    });
    return { done: row.id };
  } catch (e) {
    const reason = e instanceof AppError ? e.message : "Lỗi hệ thống.";
    ctx.log.error({ err: e, task_id: row.id, form_id: formId }, "form submit could not finish the onboarding task");
    return { failed: { task_id: row.id, task_name: row.name, reason } };
  }
}
