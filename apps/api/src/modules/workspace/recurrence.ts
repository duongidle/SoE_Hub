import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, type Actor } from "@soe/shared";
import { newId, wsRecurrences, wsTasks, type Executor } from "@soe/db";
import { systemScope } from "../../auth/access";
import type { AuditTarget } from "../../core/types";
import { emitTaskCreated, emitTaskUpdated } from "./events";
import { daysBetween, nextOccurrence, pinRule, RecurrenceRule, type RecurrenceRuleT } from "./recurrence-rule";
import { diff, loadTask, logHistory, rightsOf, TRACKED, vnDate, type Ctx, type TaskRow } from "./tasks";
import { taskVisibleSql, viewerOf } from "./visibility";

/**
 * Recurring tasks (design module10 3.7). Every occurrence is a task of its own; they share one row of `ws_recurrences` (the rule). The next task is made
 * the moment the current one is `done` or `wont_do` (same transaction), and a daily job makes the ones that were missed. The number of the occurrence
 * (`recurrence_seq`) is unique in the chain, so making "the N-th" twice makes nothing new: that is the idempotency key of the design.
 */

/** What generation needs from a call: a command's context, or the one the daily job builds. */
export interface FlowCtx {
  db: Executor;
  actor: Actor;
  requestId: string | null;
  audit(t: AuditTarget): void;
}

const invalid = (reason: string, message: string, details: Record<string, unknown> = {}): AppError => new AppError("validation_error", message, { reason, ...details });

export const RecurrenceInput = z
  .object({
    rule: RecurrenceRule,
    /** `due`: a fixed schedule from the deadline (a late task keeps the schedule). `completion`: count from the day it was done. */
    anchor: z.enum(["due", "completion"]).default("due"),
    end_kind: z.enum(["never", "until", "count"]).default("never"),
    until_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày dạng YYYY-MM-DD.").nullish(),
    max_count: z.number().int().min(1).max(1000).nullish(),
  })
  .superRefine((r, ctx) => {
    if (r.end_kind === "until" && !r.until_date) ctx.addIssue({ code: "custom", message: "Cần ngày kết thúc.", path: ["until_date"] });
    if (r.end_kind === "count" && !r.max_count) ctx.addIssue({ code: "custom", message: "Cần số lần.", path: ["max_count"] });
  });
export type RecurrenceInputT = z.infer<typeof RecurrenceInput>;

export const RecurrenceOut = z.object({
  id: z.uuid(),
  rule: z.unknown(),
  anchor: z.string(),
  end_kind: z.string(),
  until_date: z.string().nullable(),
  max_count: z.number().nullable(),
  made_count: z.number().int(),
  status: z.string(),
  ended_reason: z.string().nullable(),
});
type RecRow = typeof wsRecurrences.$inferSelect;
export const recurrenceOut = (r: RecRow): z.infer<typeof RecurrenceOut> => ({
  id: r.id, rule: r.rule, anchor: r.anchor, end_kind: r.endKind, until_date: r.untilDate, max_count: r.maxCount, made_count: r.madeCount, status: r.status, ended_reason: r.endedReason,
});

async function loadRecurrence(db: Executor, id: string): Promise<RecRow | null> {
  const [r] = await db.select().from(wsRecurrences).where(and(systemScope(), eq(wsRecurrences.id, id), isNull(wsRecurrences.deletedAt))).limit(1);
  return r ?? null;
}

async function endRecurrence(ctx: FlowCtx, id: string, reason: string): Promise<void> {
  await ctx.db.update(wsRecurrences).set({ status: "ended", endedReason: reason, updatedAt: new Date(), version: sql`${wsRecurrences.version} + 1` }).where(and(systemScope(), eq(wsRecurrences.id, id)));
}

const toValues = (i: RecurrenceInputT, dueDate: string | null) => ({
  rule: pinRule(i.rule, dueDate),
  anchor: i.anchor,
  endKind: i.end_kind,
  untilDate: i.end_kind === "until" ? (i.until_date ?? null) : null,
  maxCount: i.end_kind === "count" ? (i.max_count ?? null) : null,
});

/**
 * Makes the next task of the chain of `t` (just closed as `done` or `wont_do`, or skipped). Returns it, or null when nothing is made: no rule, the rule
 * ended, the end condition is reached, the list is closed, or the N-th task already exists. `doneAt` is the moment of completion (the base for `completion`).
 */
export async function generateNext(ctx: FlowCtx, t: TaskRow, doneAt: Date): Promise<TaskRow | null> {
  if (!t.recurrenceId || t.recurrenceSeq === null) return null;
  const rec = await loadRecurrence(ctx.db, t.recurrenceId);
  if (!rec || rec.status !== "active") return null;
  const once = (t.recurrenceOnce ?? null) as { rule?: RecurrenceRuleT; stop?: boolean } | null;
  if (once?.stop) {
    await endRecurrence(ctx, rec.id, "stopped_here");
    return null;
  }
  const rule = RecurrenceRule.parse(once?.rule ?? rec.rule);
  const today = vnDate(doneAt);
  const base = rec.anchor === "completion" || !t.dueDate ? today : t.dueDate;
  const nextDate = nextOccurrence(rule, base);
  if (rec.endKind === "until" && rec.untilDate && nextDate > rec.untilDate) {
    await endRecurrence(ctx, rec.id, "until");
    return null;
  }
  if (rec.endKind === "count" && rec.maxCount !== null && rec.madeCount >= rec.maxCount) {
    await endRecurrence(ctx, rec.id, "count");
    return null;
  }
  if (t.listId) {
    const [l] = (await ctx.db.execute(sql`SELECT status FROM ws_lists WHERE /*scope:system*/ id = ${t.listId}::uuid AND deleted_at IS NULL`)).rows as { status: string }[];
    if (!l || l.status === "done" || l.status === "archived") {
      await endRecurrence(ctx, rec.id, "list_closed");
      return null;
    }
  }
  const shift = t.dueDate ? daysBetween(t.dueDate, nextDate) : null;
  const move = (d: Date | null): Date | null => (d && shift !== null ? new Date(d.getTime() + shift * 86400_000) : d);
  const id = newId();
  const [row] = await ctx.db
    .insert(wsTasks)
    .values({
      id, createdBy: t.createdBy, updatedBy: ctx.actor.userId, name: t.name, kind: t.kind, listId: t.listId, sectionId: t.sectionId, rowTableId: t.rowTableId, rowId: t.rowId,
      isPrivate: t.isPrivate, humanOnly: t.humanOnly, sourceModule: t.sourceModule, sourceRef: t.sourceRef, assignerId: t.assignerId, assigneeId: t.assigneeId, priority: t.priority,
      dueDate: nextDate, dueAt: move(t.dueAt), planStart: move(t.planStart), planEnd: move(t.planEnd), estimateMin: t.estimateMin, approval: t.approval, meeting: t.meeting,
      recurrenceId: rec.id, recurrenceSeq: t.recurrenceSeq + 1,
    })
    .onConflictDoNothing()
    .returning();
  // The N-th task exists already (the command ran twice, or the daily job came after the tick): nothing new.
  if (!row) return null;
  await ctx.db.update(wsRecurrences).set({ madeCount: sql`${wsRecurrences.madeCount} + 1`, updatedAt: new Date(), version: sql`${wsRecurrences.version} + 1` }).where(and(systemScope(), eq(wsRecurrences.id, rec.id)));
  // Each time keeps the Description, the tags, the followers and the Description attachments; Result and approval start empty (design 3.7).
  await ctx.db.execute(sql`INSERT INTO ws_task_contents (id, task_id, region, content, text, version, updated_by) /*scope:system*/
    SELECT gen_random_uuid(), ${id}::uuid, region, content, text, 1, ${ctx.actor.userId}::uuid FROM ws_task_contents WHERE task_id = ${t.id}::uuid AND region = 'description'`);
  await ctx.db.execute(sql`INSERT INTO ws_task_watchers (task_id, user_id) /*scope:system*/ SELECT ${id}::uuid, user_id FROM ws_task_watchers WHERE task_id = ${t.id}::uuid`);
  await ctx.db.execute(sql`INSERT INTO ws_task_tags (task_id, tag_id, added_by) /*scope:system*/ SELECT ${id}::uuid, tag_id, added_by FROM ws_task_tags WHERE task_id = ${t.id}::uuid`);
  await ctx.db.execute(sql`INSERT INTO ws_task_attachments (task_id, file_id, region, added_by) /*scope:system*/ SELECT ${id}::uuid, file_id, region, added_by FROM ws_task_attachments WHERE task_id = ${t.id}::uuid AND region = 'description'`);
  await logHistory(ctx, id, [{ field: "create", old: null, new: { name: t.name, kind: t.kind, source_module: "recurrence", recurrence_seq: t.recurrenceSeq + 1 } }]);
  ctx.audit({ type: "ws_task", id, details: { action: "recurrence_next", from: t.id, seq: t.recurrenceSeq + 1 } });
  const w = await ctx.db.execute(sql`SELECT user_id FROM ws_task_watchers WHERE /*scope:system*/ task_id = ${id}::uuid ORDER BY user_id`);
  await emitTaskCreated(ctx, row, (w.rows as { user_id: string }[]).map((x) => x.user_id));
  return row;
}

/** Every task of the chain the sweep found closed with no successor. Used by the daily job: a safety net for chains missed by the command. */
export async function sweepRecurrences(db: Executor, mkCtx: () => FlowCtx, limit = 500): Promise<number> {
  const r = await db.execute(sql`SELECT t.id FROM ws_tasks t JOIN ws_recurrences r ON r.id = t.recurrence_id /*scope:system*/
    WHERE r.status = 'active' AND r.deleted_at IS NULL AND t.deleted_at IS NULL AND t.status IN ('done', 'wont_do')
      AND t.recurrence_seq = (SELECT max(x.recurrence_seq) FROM ws_tasks x WHERE x.recurrence_id = t.recurrence_id)
    LIMIT ${limit}`);
  let made = 0;
  for (const { id } of r.rows as { id: string }[]) {
    const ctx = mkCtx();
    const [t] = await ctx.db.select().from(wsTasks).where(and(systemScope(), eq(wsTasks.id, id))).limit(1);
    if (t && (await generateNext(ctx, t, t.completedAt ?? new Date()))) made++;
  }
  return made;
}

// ---- set, clear, skip, read -------------------------------------------------------------------------------------------------------------------

/** Puts a rule on a task that has none (also used by `createTask`). The task becomes the first of the chain. */
export async function attachRecurrence(ctx: FlowCtx, t: TaskRow, input: RecurrenceInputT): Promise<RecRow> {
  const id = newId();
  const [rec] = await ctx.db.insert(wsRecurrences).values({ id, createdBy: ctx.actor.userId, updatedBy: ctx.actor.userId, ownerId: t.assignerId, ...toValues(input, t.dueDate) }).returning();
  await ctx.db.update(wsTasks).set({ recurrenceId: id, recurrenceSeq: 1 }).where(and(systemScope(), eq(wsTasks.id, t.id)));
  return rec!;
}

export function assertCanRecur(t: Pick<TaskRow, "parentId" | "dueDate" | "kind">): void {
  if (t.parentId) throw invalid("subtask_no_recurrence", "Việc con không lặp.");
  if (!t.dueDate) throw invalid("recurrence_needs_due", "Việc lặp cần có thời hạn.");
}

export const SetRecurrenceInput = z.object({
  id: z.uuid(),
  /** `null` clears the rule. */
  recurrence: RecurrenceInput.nullable(),
  /** `following`: the shared rule changes for every task made from now on. `this`: only the task made after THIS one uses it, then the shared rule is back. */
  scope: z.enum(["this", "following"]).default("following"),
});

export async function setRecurrence(ctx: Ctx, i: z.output<typeof SetRecurrenceInput>): Promise<{ task: TaskRow; recurrence: z.infer<typeof RecurrenceOut> | null }> {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  const r = await rightsOf(ctx, v, t);
  if (!r.full && !r.self) throw new AppError("forbidden", "Chỉ người giao hoặc người quản lý sửa được quy tắc lặp.", { reason: "field_forbidden", field: "recurrence" });
  if (t.status !== "todo" && t.status !== "doing" && t.status !== "review") throw invalid("task_closed", "Việc đã đóng: không sửa được quy tắc lặp.");
  const before = t;
  let rec: RecRow | null = t.recurrenceId ? await loadRecurrence(ctx.db, t.recurrenceId) : null;
  if (!rec) {
    if (!i.recurrence) return { task: t, recurrence: null };
    assertCanRecur(t);
    rec = await attachRecurrence(ctx, t, i.recurrence);
  } else if (i.scope === "this") {
    // Only the next task of the chain: the rule (or "stop here") rides on this task and is dropped once used.
    const once = i.recurrence ? { rule: pinRule(i.recurrence.rule, t.dueDate) } : { stop: true };
    await ctx.db.update(wsTasks).set({ recurrenceOnce: once, updatedAt: new Date(), updatedBy: ctx.actor.userId, version: sql`${wsTasks.version} + 1` }).where(and(systemScope(), eq(wsTasks.id, t.id)));
  } else if (!i.recurrence) {
    await endRecurrence(ctx, rec.id, "cleared");
    rec = (await loadRecurrence(ctx.db, rec.id))!;
  } else {
    assertCanRecur(t);
    const [u] = await ctx.db.update(wsRecurrences).set({ ...toValues(i.recurrence, t.dueDate), status: "active", endedReason: null, updatedAt: new Date(), updatedBy: ctx.actor.userId, version: sql`${wsRecurrences.version} + 1` }).where(and(systemScope(), eq(wsRecurrences.id, rec.id))).returning();
    rec = u!;
  }
  const [after] = await ctx.db.select().from(wsTasks).where(and(systemScope(), eq(wsTasks.id, t.id))).limit(1);
  const changes = [{ field: "recurrence", old: before.recurrenceId ? { scope: i.scope, id: before.recurrenceId } : null, new: i.recurrence ? { scope: i.scope, rule: pinRule(i.recurrence.rule, t.dueDate).freq, anchor: i.recurrence.anchor } : null }];
  const tracked = diff(before, after!, TRACKED);
  await logHistory(ctx, t.id, changes);
  ctx.audit({ type: "ws_task", id: t.id, details: { action: "recurrence", scope: i.scope, cleared: !i.recurrence } });
  await emitTaskUpdated(ctx, after!, [...changes, ...tracked]);
  return { task: after!, recurrence: rec ? recurrenceOut(rec) : null };
}

/** "Bỏ qua một lần": this occurrence is cancelled with that reason and the next one is made. */
export async function chainOf(ctx: Ctx, id: string) {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, id);
  if (!t.recurrenceId) return { recurrence: null, once: null, occurrences: [] };
  const rec = await loadRecurrence(ctx.db, t.recurrenceId);
  const all = await ctx.db.select({ id: wsTasks.id }).from(wsTasks).where(and(systemScope(), eq(wsTasks.recurrenceId, t.recurrenceId), isNull(wsTasks.deletedAt))).orderBy(sql`${wsTasks.recurrenceSeq} DESC`).limit(200);
  const ids = all.map((x) => x.id);
  const seen =
    ids.length === 0
      ? []
      : await ctx.db.select({ id: wsTasks.id, seq: wsTasks.recurrenceSeq, due: wsTasks.dueDate, status: wsTasks.status, completedAt: wsTasks.completedAt }).from(wsTasks).where(and(systemScope(), inArray(wsTasks.id, ids), sql`${wsTasks.id} IN (${taskVisibleSql(v, { ids })})`)).orderBy(sql`${wsTasks.recurrenceSeq}`);
  return {
    recurrence: rec ? recurrenceOut(rec) : null,
    once: t.recurrenceOnce ?? null,
    occurrences: seen.map((o) => ({ task_id: o.id, seq: o.seq, due_date: o.due, status: o.status, completed_at: o.completedAt ? o.completedAt.toISOString() : null })),
  };
}
