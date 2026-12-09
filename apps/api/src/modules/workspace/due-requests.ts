import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { newId, versionedUpdate, wsDueRequests, wsTasks } from "@soe/db";
import { systemScope } from "../../auth/access";
import { emitDueRequest, emitTaskUpdated } from "./events";
import { dueAtOf, diff, isOpen, loadTask, logHistory, rightsOf, TRACKED, type Ctx, type TaskRow } from "./tasks";
import { taskVisibleSql, viewerOf } from "./visibility";

/** Asking to move the deadline (design module10 3.6): the receiver asks, the giver's side accepts or refuses. One open request per task. */
const invalid = (reason: string, message: string, details: Record<string, unknown> = {}): AppError => new AppError("validation_error", message, { reason, ...details });
type ReqRow = typeof wsDueRequests.$inferSelect;
/** A deadline without a time is the end of that day (Vietnam). */
const instant = (date: string, at: Date | null): number => (at ?? new Date(`${date}T23:59:59+07:00`)).getTime();

export const CreateDueRequestInput = z.object({
  id: z.uuid(),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày dạng YYYY-MM-DD."),
  due_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Giờ dạng HH:MM.").nullish(),
  reason: z.string().trim().min(1, "Cần ghi lý do xin dời hạn.").max(500),
});

export const DueRequestOut = z.object({
  id: z.uuid(), task_id: z.uuid(), requested_by: z.uuid(), old_due_date: z.string().nullable(), new_due_date: z.string(), new_due_at: z.string().nullable(), reason: z.string(),
  status: z.string(), decided_by: z.uuid().nullable(), decided_at: z.string().nullable(), decision_note: z.string().nullable(), created_at: z.string(),
});
export const dueRequestOut = (r: ReqRow): z.infer<typeof DueRequestOut> => ({
  id: r.id, task_id: r.taskId, requested_by: r.requestedBy, old_due_date: r.oldDueDate, new_due_date: r.newDueDate, new_due_at: r.newDueAt ? r.newDueAt.toISOString() : null, reason: r.reason, status: r.status,
  decided_by: r.decidedBy, decided_at: r.decidedAt ? r.decidedAt.toISOString() : null, decision_note: r.decisionNote, created_at: r.createdAt.toISOString(),
});

async function openRequest(ctx: Ctx, taskId: string): Promise<ReqRow | null> {
  const [r] = await ctx.db.select().from(wsDueRequests).where(and(systemScope(), eq(wsDueRequests.taskId, taskId), eq(wsDueRequests.status, "open"))).limit(1);
  return r ?? null;
}

export async function openDueRequest(ctx: Ctx, taskId: string): Promise<z.infer<typeof DueRequestOut> | null> {
  const r = await openRequest(ctx, taskId);
  return r ? dueRequestOut(r) : null;
}

export async function createDueRequest(ctx: Ctx, i: z.output<typeof CreateDueRequestInput>): Promise<z.infer<typeof DueRequestOut>> {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  const r = await rightsOf(ctx, v, t);
  if (!r.isAssignee || r.self) throw new AppError("forbidden", "Chỉ người nhận (không phải việc tự giao) xin dời hạn.", { reason: "not_assignee" });
  if (!isOpen(t.status)) throw invalid("task_closed", "Việc đã đóng.");
  if (t.kind === "meeting") throw invalid("meeting_due_derived", "Hạn của Họp tính từ giờ kết thúc: nhờ người giao đổi giờ.");
  if (!t.dueDate) throw invalid("no_due", "Việc chưa có thời hạn: bạn tự đặt được.");
  const newAt = dueAtOf(i.due_date, i.due_time);
  if (instant(i.due_date, newAt) <= instant(t.dueDate, t.dueAt)) throw invalid("not_later", "Hạn mới phải sau hạn hiện tại.");
  if (t.parentId) {
    const [p] = (await ctx.db.execute(sql`SELECT due_date::text AS d FROM ws_tasks WHERE /*scope:system*/ id = ${t.parentId}::uuid`)).rows as { d: string | null }[];
    if (p?.d && i.due_date > p.d) throw invalid("due_after_parent", "Hạn việc con không được sau hạn việc cha.", { parent_due_date: p.d });
  }
  if (await openRequest(ctx, t.id)) throw new AppError("conflict", "Việc này đã có một yêu cầu dời hạn đang chờ.", { reason: "due_request_open" });
  const [row] = await ctx.db.insert(wsDueRequests).values({ id: newId(), taskId: t.id, requestedBy: v.userId, oldDueDate: t.dueDate, oldDueAt: t.dueAt, newDueDate: i.due_date, newDueAt: newAt, reason: i.reason }).returning();
  await logHistory(ctx, t.id, [{ field: "due_request", old: null, new: { new_due_date: i.due_date, state: "requested" } }]);
  ctx.audit({ type: "ws_task", id: t.id, details: { action: "due_request" } });
  await emitDueRequest(ctx, t, row!, "requested");
  return dueRequestOut(row!);
}

export const DecideDueInput = z.object({
  id: z.uuid(),
  decision: z.enum(["accept", "reject"]),
  /** Required when refusing (design 3.6: "kèm bình luận"). */
  note: z.string().trim().max(500).optional(),
  version: z.coerce.number().int().min(1).optional(),
});

/** The giver's side answers. Accepting moves the deadline (counts as a move) and keeps the sub-task rule. */
export async function decideDueRequest(ctx: Ctx, i: z.output<typeof DecideDueInput>): Promise<{ request: z.infer<typeof DueRequestOut>; task: TaskRow }> {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  const r = await rightsOf(ctx, v, t);
  const req = await openRequest(ctx, t.id);
  if (!req) throw invalid("no_open_request", "Không có yêu cầu dời hạn nào đang chờ.");
  if (!r.full || req.requestedBy === v.userId) throw new AppError("forbidden", "Chỉ người giao (hoặc người quản lý) quyết định dời hạn.", { reason: "not_giver" });
  if (i.decision === "reject" && !i.note) throw invalid("reject_note_required", "Không đồng ý cần ghi bình luận.");
  let task = t;
  if (i.decision === "accept") {
    if (!isOpen(t.status)) throw invalid("task_closed", "Việc đã đóng.");
    if (t.parentId) {
      const [p] = (await ctx.db.execute(sql`SELECT due_date::text AS d FROM ws_tasks WHERE /*scope:system*/ id = ${t.parentId}::uuid`)).rows as { d: string | null }[];
      if (p?.d && req.newDueDate > p.d) throw invalid("due_after_parent", "Hạn việc con không được sau hạn việc cha.", { parent_due_date: p.d });
    }
    task = (await versionedUpdate(ctx.db, wsTasks, {
      id: t.id, expectedVersion: i.version ?? t.version, set: { dueDate: req.newDueDate, dueAt: req.newDueAt, dueChangeCount: t.dueChangeCount + 1 },
      actor: { userId: ctx.actor.userId, via: ctx.actor.via, connectionId: ctx.actor.connectionId, automationId: ctx.actor.automationId },
      where: sql`${wsTasks.id} IN (${taskVisibleSql(v, { ids: [t.id] })})`,
    })) as unknown as TaskRow;
  }
  const [done] = await ctx.db.update(wsDueRequests).set({ status: i.decision === "accept" ? "accepted" : "rejected", decidedBy: v.userId, decidedAt: new Date(), decisionNote: i.note ?? null }).where(and(systemScope(), eq(wsDueRequests.id, req.id))).returning();
  const changes = [{ field: "due_request", old: { state: "requested" }, new: { new_due_date: req.newDueDate, state: done!.status } }, ...diff(t, task, TRACKED)];
  await logHistory(ctx, t.id, changes);
  ctx.audit({ type: "ws_task", id: t.id, details: { action: "due_request_decide", decision: i.decision } });
  if (i.decision === "accept") await emitTaskUpdated(ctx, task, changes);
  await emitDueRequest(ctx, task, done!, done!.status === "accepted" ? "accepted" : "rejected");
  return { request: dueRequestOut(done!), task };
}

/** The receiver takes the request back. */
export async function withdrawDueRequest(ctx: Ctx, i: { id: string }): Promise<z.infer<typeof DueRequestOut>> {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  const req = await openRequest(ctx, t.id);
  if (!req) throw invalid("no_open_request", "Không có yêu cầu dời hạn nào đang chờ.");
  if (req.requestedBy !== v.userId) throw new AppError("forbidden", "Chỉ người xin rút lại được yêu cầu.", { reason: "not_requester" });
  const [done] = await ctx.db.update(wsDueRequests).set({ status: "withdrawn", decidedBy: v.userId, decidedAt: new Date() }).where(and(systemScope(), eq(wsDueRequests.id, req.id))).returning();
  await logHistory(ctx, t.id, [{ field: "due_request", old: { state: "requested" }, new: { state: "withdrawn" } }]);
  await emitDueRequest(ctx, t, done!, "withdrawn");
  return dueRequestOut(done!);
}

/** The requests of a task, newest first (whoever sees the task). */
export async function listDueRequests(ctx: Ctx, id: string) {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, id);
  const rows = await ctx.db.select().from(wsDueRequests).where(and(systemScope(), eq(wsDueRequests.taskId, t.id))).orderBy(desc(wsDueRequests.createdAt)).limit(50);
  return { items: rows.map(dueRequestOut) };
}
