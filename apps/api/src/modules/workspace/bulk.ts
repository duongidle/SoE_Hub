import { z } from "zod";
import { AppError } from "@soe/shared";
import { setTaskFields } from "./fields";
import { loadTask, rightsOf, updateTask, UpdateInput, type Ctx } from "./tasks";
import { viewerOf } from "./visibility";

/**
 * One change on many tasks (the Table view, "select several"; design 9.2, 9.7). Each task goes through the SAME rules as `workspace.task.update` and
 * `workspace.task.fields.set`: its own rights, its own checks, its own history and events. A task that fails (no right, closed, not seen) does not stop
 * the others: each one runs in its own savepoint and the answer says ok or the error for each. At most 200 tasks.
 */
export const MAX_BULK = 200;
const Id = z.uuid();

/** The fields of `workspace.task.update` that make sense to set to the same value on many tasks (not the name, the attached row or the meeting info). */
export const BulkChanges = UpdateInput.pick({ assignee_id: true, list_id: true, section_id: true, priority: true, due_date: true, due_time: true, plan_start: true, plan_end: true, estimate_min: true }).strict();

export const BulkInput = z
  .object({
    ids: z.array(Id).min(1).max(MAX_BULK, `Tối đa ${MAX_BULK} việc một lần.`),
    changes: BulkChanges.optional(),
    field_values: z.record(z.string(), z.unknown()).optional().describe("Một hoặc nhiều trường tuỳ chỉnh (mã hoặc tên trường -> giá trị), áp cho mọi việc."),
  })
  .refine((i) => Object.values(i.changes ?? {}).some((x) => x !== undefined) || Object.keys(i.field_values ?? {}).length > 0, { message: "Cần ít nhất một thay đổi." });

export const BulkOut = z.object({
  ok: z.number().int(),
  failed: z.number().int(),
  results: z.array(z.object({ id: Id, ok: z.boolean(), version: z.number().int().nullable(), error: z.object({ code: z.string(), message: z.string(), reason: z.string().nullable() }).nullable() })),
});

export async function bulkUpdate(ctx: Ctx, i: z.output<typeof BulkInput>): Promise<z.infer<typeof BulkOut>> {
  const v = await viewerOf(ctx);
  const ids = [...new Set(i.ids)];
  const changes = Object.fromEntries(Object.entries(i.changes ?? {}).filter(([, x]) => x !== undefined));
  const results: z.infer<typeof BulkOut>["results"] = [];
  for (const id of ids) {
    try {
      const version = await ctx.db.transaction(async (tx) => {
        const c = { ...ctx, db: tx } as Ctx;
        let t = await loadTask(c, v, id);
        if (Object.keys(changes).length > 0) t = await updateTask(c, { id, version: t.version, ...changes });
        if (i.field_values && Object.keys(i.field_values).length > 0) await setTaskFields(c, v, t, await rightsOf(c, v, t), i.field_values);
        return t.version;
      });
      results.push({ id, ok: true, version, error: null });
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      const reason = (e.details as { reason?: unknown } | undefined)?.reason;
      results.push({ id, ok: false, version: null, error: { code: e.code, message: e.message, reason: typeof reason === "string" ? reason : null } });
    }
  }
  const ok = results.filter((r) => r.ok).length;
  ctx.audit({ type: "ws_task", id: ids[0]!, details: { action: "bulk_update", count: ids.length, ok, fields: [...Object.keys(changes), ...Object.keys(i.field_values ?? {}).map(() => "custom_field")] } });
  return { ok, failed: results.length - ok, results };
}
