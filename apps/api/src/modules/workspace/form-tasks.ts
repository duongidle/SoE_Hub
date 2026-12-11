import { sql } from "drizzle-orm";
import { AppError, businessDate, type Actor } from "@soe/shared";
import type { Executor } from "@soe/db";
import { AccessContext, PrincipalLoader } from "../../auth/access";
import type { FormOptions } from "../form/shared";
import { CreateInput, createTask, loadTask, updateTask, type Ctx } from "./tasks";
import { viewerOf } from "./visibility";

/**
 * "Mỗi phiếu gửi tạo một việc" (design module10 5.3). A response of a form makes ONE Workhub task, given by the owner of the form to the person the owner chose,
 * attached to the response row (so the row shows the state of the task). One response, one task: `ws_form_tasks` is keyed by the response, so a replay
 * makes nothing. Each form makes at most `daily_cap` tasks a day (default 50); the next phiếu of the day are gathered into ONE task "N phiếu mới: <form>" whose number
 * goes up. It never fails the submit (Opus 11/12): everything runs in its own transaction after the response is saved; when it fails the form owner is told and
 * the failure is logged by the caller.
 */
export const DEFAULT_DAILY_CAP = 50;
const WORKER: Actor = { userId: "00000000-0000-0000-0000-000000000000", via: "form", connectionId: null, automationId: null, sessionId: null, scopes: [], ip: null, userAgent: "soe-form-tasks" };

/** The name of the task from the template: `{Tên ô}` is the answer of the question with that label (case does not matter); an unknown or empty one gives nothing. */
export function renderTaskName(template: string | undefined, values: { label: string; value: string }[], formName: string): string {
  const t = (template ?? "").trim() || "Phiếu mới: {" + (values[0]?.label ?? "") + "}";
  const by = new Map(values.map((v) => [v.label.trim().toLowerCase(), v.value]));
  const name = t.replace(/\{([^{}]+)\}/g, (_m, k: string) => by.get(k.trim().toLowerCase()) ?? "").replace(/\s+/g, " ").replace(/[:\-–]\s*$/, "").trim();
  return (name || `Phiếu mới: ${formName}`).slice(0, 200);
}
export const overflowName = (n: number, formName: string): string => `${n} phiếu mới: ${formName}`.slice(0, 200);

export type FormTaskResult = { task_id: string | null; replayed: boolean; overflow: boolean; failed?: undefined } | { failed: { reason: string }; task_id?: undefined };

interface FormInfo { id: string; name: string; ownerId: string; tableId: string | null; options: FormOptions }
interface Response { id: string; rowId: string | null; values: { label: string; value: string }[] }

const actAs = (db: Executor, userId: string, requestId: string): Ctx => {
  const actor: Actor = { ...WORKER, userId };
  return { db, actor, requestId, audit: () => undefined, access: new AccessContext(actor, db, new PrincipalLoader(db)) } as unknown as Ctx;
};

export async function taskFromResponse(db: Executor, f: FormInfo, r: Response, requestId: string, now = new Date()): Promise<FormTaskResult | null> {
  const o = f.options.tasks;
  if (!o?.enabled) return null;
  try {
    return await db.transaction(async (tx) => {
      const ex = tx as unknown as Executor;
      const day = businessDate(now);
      const claim = await ex.execute(sql`INSERT INTO ws_form_tasks (response_id, form_id, day) /*scope:system*/ VALUES (${r.id}::uuid, ${f.id}::uuid, ${day}::date) ON CONFLICT DO NOTHING RETURNING response_id`);
      if (claim.rows.length === 0) return { task_id: null, replayed: true, overflow: false };
      // Taking the row of the day (a no-op update) serialises the phiếu of one form on one day, so the count is exact.
      const d = (await ex.execute(sql`INSERT INTO ws_form_task_days (form_id, day) /*scope:system*/ VALUES (${f.id}::uuid, ${day}::date)
        ON CONFLICT (form_id, day) DO UPDATE SET created = ws_form_task_days.created RETURNING created, overflow, overflow_task_id`)).rows[0] as { created: number; overflow: number; overflow_task_id: string | null };
      const gctx = actAs(ex, f.ownerId, requestId);
      const base = { assignee_id: o.assignee_id, ...(o.list_id ? { list_id: o.list_id } : {}), ...(f.tableId && r.rowId ? { row_table_id: f.tableId, row_id: r.rowId } : {}), source_module: "form", source_ref: r.id };
      if (d.created < (o.daily_cap ?? DEFAULT_DAILY_CAP)) {
        const t = await createTask(gctx, CreateInput.parse({ ...base, name: renderTaskName(o.name_template, r.values, f.name) }));
        await ex.execute(sql`UPDATE ws_form_task_days SET created = created + 1 /*scope:system*/ WHERE form_id = ${f.id}::uuid AND day = ${day}::date`);
        await ex.execute(sql`UPDATE ws_form_tasks SET task_id = ${t.id}::uuid, kind = 'task' /*scope:system*/ WHERE response_id = ${r.id}::uuid`);
        return { task_id: t.id, replayed: false, overflow: false };
      }
      const n = d.overflow + 1;
      let taskId = d.overflow_task_id;
      if (taskId) {
        // The task of the day is renamed with the new number; one that was closed meanwhile is left alone and a fresh one starts (the count goes on).
        const v = await viewerOf(gctx);
        const cur = await loadTask(gctx, v, taskId).catch(() => null);
        if (cur && (cur.status === "todo" || cur.status === "doing")) await updateTask(gctx, { id: taskId, version: cur.version, name: overflowName(n, f.name) });
        else taskId = null;
      }
      if (!taskId) taskId = (await createTask(gctx, CreateInput.parse({ ...base, name: overflowName(n, f.name) }))).id;
      await ex.execute(sql`UPDATE ws_form_task_days SET overflow = ${n}, overflow_task_id = ${taskId}::uuid /*scope:system*/ WHERE form_id = ${f.id}::uuid AND day = ${day}::date`);
      await ex.execute(sql`UPDATE ws_form_tasks SET task_id = ${taskId}::uuid, kind = 'overflow' /*scope:system*/ WHERE response_id = ${r.id}::uuid`);
      return { task_id: taskId, replayed: false, overflow: true };
    });
  } catch (e) {
    return { failed: { reason: e instanceof AppError ? e.message : "Lỗi hệ thống." } };
  }
}
