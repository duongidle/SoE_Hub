import { z } from "zod";
import { AppError } from "@soe/shared";
import { setTaskFields } from "./fields";
import { taskTagAdd, taskTagRemove } from "./tags";
import { changeStatus, loadTask, rightsOf, updateTask, UpdateInput, type Ctx } from "./tasks";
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

/** The status a bulk change moves every task to; each task follows ITS OWN rules (who may, the open sub-tasks, the approval chain: "done" of a task that needs approval goes to review). */
export const BULK_STATUSES = ["todo", "doing", "done", "wont_do", "cancelled", "reopen"] as const;

export const BulkInput = z
  .object({
    ids: z.array(Id).min(1).max(MAX_BULK, `Tối đa ${MAX_BULK} việc một lần.`),
    changes: BulkChanges.optional(),
    field_values: z.record(z.string(), z.unknown()).optional().describe("Một hoặc nhiều trường tuỳ chỉnh (mã hoặc tên trường -> giá trị), áp cho mọi việc."),
    add_tag_ids: z.array(Id).max(10).optional().describe("Gắn các tag này lên mọi việc (tag chung: cần quyền gắn tag chung của từng việc)."),
    remove_tag_ids: z.array(Id).max(10).optional().describe("Gỡ các tag này khỏi mọi việc."),
    status: z.enum(BULK_STATUSES).optional().describe("Đổi trạng thái: todo, doing (đổi tiếp), done (tick xong / báo xong), wont_do (việc tự giao), cancelled (huỷ, cần reason), reopen (mở lại việc đã đóng). Làm sau các thay đổi khác."),
    reason: z.string().trim().min(1).max(500).optional().describe("Lý do huỷ (bắt buộc khi status là cancelled)."),
  })
  .refine((i) => Object.values(i.changes ?? {}).some((x) => x !== undefined) || Object.keys(i.field_values ?? {}).length > 0 || (i.add_tag_ids?.length ?? 0) > 0 || (i.remove_tag_ids?.length ?? 0) > 0 || i.status !== undefined, { message: "Cần ít nhất một thay đổi." })
  .refine((i) => i.status !== "cancelled" || !!i.reason, { message: "Huỷ cần lý do (reason).", path: ["reason"] });

export const BulkOut = z.object({
  ok: z.number().int(),
  failed: z.number().int(),
  results: z.array(z.object({ id: Id, ok: z.boolean(), version: z.number().int().nullable(), error: z.object({ code: z.string(), message: z.string(), reason: z.string().nullable() }).nullable() })),
});

function statusCall(id: string, s: (typeof BULK_STATUSES)[number], reason?: string): Parameters<typeof changeStatus>[1] {
  switch (s) {
    case "todo":
    case "doing":
      return { id, action: "set", status: s };
    case "done":
      return { id, action: "complete" };
    case "wont_do":
      return { id, action: "wont_do" };
    case "cancelled":
      return { id, action: "cancel", reason: reason!, recurrence: "stop" };
    case "reopen":
      return { id, action: "reopen" };
  }
}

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
        for (const tag of i.add_tag_ids ?? []) await taskTagAdd(c, { id, tag_id: tag });
        for (const tag of i.remove_tag_ids ?? []) await taskTagRemove(c, { id, tag_id: tag });
        // The status goes last: a closed task no longer takes the other changes.
        if (i.status) t = await changeStatus(c, statusCall(id, i.status, i.reason));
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
  ctx.audit({ type: "ws_task", id: ids[0]!, details: { action: "bulk_update", count: ids.length, ok, fields: [...Object.keys(changes), ...Object.keys(i.field_values ?? {}).map(() => "custom_field"), ...(i.add_tag_ids?.length || i.remove_tag_ids?.length ? ["tags"] : []), ...(i.status ? ["status"] : [])] } });
  return { ok, failed: results.length - ok, results };
}
