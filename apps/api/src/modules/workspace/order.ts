import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { loadList } from "./lists";
import { checkSection, type Ctx } from "./tasks";
import { taskVisibleSql, uuidArray } from "./visibility";

/**
 * A person's own order of the tasks inside one group of a list (design 9.4, "thứ tự xếp riêng của người xem"; Opus 10/12). Stored on the server so it
 * follows the person to every device. Nobody else reads or writes it: every row is keyed by the caller. The order only keeps ids of tasks the caller may
 * see in the list; an id that later leaves the group or the list is ignored by the screen.
 */
const Id = z.uuid();
export const MAX_ORDER = 1000;

export const OrderGetInput = z.object({ list_id: Id });
export const OrderSetInput = z.object({ list_id: Id, section_id: Id.nullish(), task_ids: z.array(Id).max(MAX_ORDER, "Một nhóm giữ thứ tự tối đa " + MAX_ORDER + " việc.") });
export const OrderOut = z.object({
  list_id: Id,
  orders: z.array(z.object({ section_id: Id.nullable(), task_ids: z.array(Id), updated_at: z.string() })),
});

async function ordersOf(ctx: Ctx, userId: string, listId: string): Promise<z.infer<typeof OrderOut>> {
  const r = await ctx.db.execute(sql`SELECT section_key, task_ids, updated_at FROM ws_task_order WHERE /*scope:system*/ user_id = ${userId}::uuid AND list_id = ${listId}::uuid ORDER BY section_key`);
  return {
    list_id: listId,
    orders: (r.rows as { section_key: string; task_ids: string[]; updated_at: Date }[]).map((x) => ({ section_id: x.section_key === "" ? null : x.section_key, task_ids: x.task_ids, updated_at: new Date(x.updated_at).toISOString() })),
  };
}

/** The caller's own orders of this list, one entry per group they ordered. A list the caller cannot open is not_found. */
export async function getOrder(ctx: Ctx, i: z.output<typeof OrderGetInput>): Promise<z.infer<typeof OrderOut>> {
  const a = await loadList(ctx, i.list_id, "open");
  return ordersOf(ctx, a.v.userId, i.list_id);
}

/** Replaces the caller's order of one group (no section_id = tasks without a group). Ids of tasks the caller does not see in this list are dropped. */
export async function setOrder(ctx: Ctx, i: z.output<typeof OrderSetInput>): Promise<z.infer<typeof OrderOut>> {
  const a = await loadList(ctx, i.list_id, "open");
  const me = a.v.userId;
  if (i.section_id) {
    await checkSection(ctx.db, i.list_id, i.section_id).catch(() => {
      throw new AppError("validation_error", "Nhóm không thuộc list này.", { reason: "section_invalid" });
    });
  }
  const wanted = [...new Set(i.task_ids)];
  let kept: string[] = [];
  if (wanted.length > 0) {
    const ok = await ctx.db.execute(sql`SELECT t.id FROM ws_tasks t /*scope:system*/ WHERE t.id = ANY(${uuidArray(wanted)}) AND t.list_id = ${i.list_id}::uuid AND t.deleted_at IS NULL
      AND t.id IN (${taskVisibleSql(a.v, { ids: wanted })})`);
    const good = new Set((ok.rows as { id: string }[]).map((x) => x.id));
    kept = wanted.filter((x) => good.has(x));
  }
  const key = i.section_id ?? "";
  if (kept.length === 0) await ctx.db.execute(sql`DELETE FROM ws_task_order WHERE /*scope:system*/ user_id = ${me}::uuid AND list_id = ${i.list_id}::uuid AND section_key = ${key}`);
  else {
    await ctx.db.execute(sql`INSERT INTO ws_task_order (user_id, list_id, section_key, task_ids, updated_at) /*scope:system*/ VALUES (${me}::uuid, ${i.list_id}::uuid, ${key}, ${uuidArray(kept)}, now())
      ON CONFLICT (user_id, list_id, section_key) DO UPDATE SET task_ids = EXCLUDED.task_ids, updated_at = now()`);
  }
  return ordersOf(ctx, me, i.list_id);
}
