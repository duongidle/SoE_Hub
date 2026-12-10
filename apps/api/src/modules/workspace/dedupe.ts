import { sql } from "drizzle-orm";
import { z } from "zod";
import { DateStr, type Ctx } from "./tasks";
import { nameKey } from "./lists";
import { taskVisibleSql, viewerOf } from "./visibility";

/**
 * Content duplicate of a task made by AI (design module10 10, Stage 10J). An open task with the same name (case and accents ignored), the same receiver and the same
 * deadline day, made by the same person in the last 24 hours, is the same request told twice (a retry without request_id, the same minutes pasted again). Only the MCP
 * tool `tasks_save` asks; the commands and the web never block a repeat. The tasks are read through the shared visibility function, narrowed to the caller's own makings.
 */
export const DUPLICATE_WINDOW_HOURS = 24;

export const FindDuplicateInput = z.object({
  name: z.string().trim().min(1).max(200),
  assignee_id: z.uuid().nullish(),
  due_date: DateStr.nullish(),
  /** The Idempotency-Key the caller is about to use for the create: when it was already used, the call is a replay and is not a duplicate. */
  replay_key: z.string().max(200).nullish(),
});

export async function findDuplicateTask(ctx: Ctx, i: z.output<typeof FindDuplicateInput>): Promise<{ duplicate_of: string | null }> {
  const v = await viewerOf(ctx);
  if (!v.member) return { duplicate_of: null };
  if (i.replay_key) {
    const seen = await ctx.db.execute(sql`SELECT 1 FROM idempotency_keys WHERE /*scope:system*/ scope = ${v.userId} AND key = ${i.replay_key} AND command = 'workspace.task.create' LIMIT 1`);
    if (seen.rows.length > 0) return { duplicate_of: null };
  }
  const assignee = i.assignee_id ?? null;
  const due = i.due_date ?? null;
  const rows = (await ctx.db.execute(sql`SELECT t.id, t.name FROM ws_tasks t /*scope:system*/
    WHERE t.id IN (${taskVisibleSql(v, {
      createdBy: v.userId,
      status: "open",
      where: (a) => sql`${a}.kind = 'task' AND ${a}.parent_id IS NULL AND ${a}.created_at > now() - make_interval(hours => ${DUPLICATE_WINDOW_HOURS})
        AND ${a}.assignee_id IS NOT DISTINCT FROM ${assignee}::uuid AND ${a}.due_date IS NOT DISTINCT FROM ${due}::date`,
    })})
    ORDER BY t.created_at DESC, t.id LIMIT 50`)).rows as { id: string; name: string }[];
  const key = nameKey(i.name);
  return { duplicate_of: rows.find((r) => nameKey(r.name) === key)?.id ?? null };
}
