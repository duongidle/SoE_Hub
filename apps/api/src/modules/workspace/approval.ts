import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { newId, versionedUpdate, wsApprovalSteps, wsTasks, wsTaskWatchers, type Executor } from "@soe/db";
import { emitTaskUpdated } from "./events";
import { assertRequiredFilled, setTaskFields } from "./fields";
import { generateNext } from "./recurrence";
import { applyStatus, assertHumanAllowed, assertPeople, diff, loadTask, logHistory, MAX_WATCHERS, rightsOf, TRACKED, watcherIds, type Ctx, type TaskRow } from "./tasks";
import { recomputePrivacy, taskVisibleSql, viewerOf } from "./visibility";

/**
 * Approval of a result (design module10 3.5, 3.9), wave 2: a chain. The receiver reports done, the first approver holds it, and the holder does one of four things: approve (task is `done`, chain ends),
 * forward (the holder changes, nobody is recorded as having approved), approve and forward (recorded as approved, the task stays `review`) or return (task goes
 * back to `doing`, reason required, chain closes; the next report starts round + 1). Rules are computed in ONE place, here.
 */
export type ApprovalValue = "required" | "none";
export type ApprovalSource = "task" | "parent" | "section" | "list" | "self" | "meeting" | "default";
export interface ApprovalInfo {
  value: ApprovalValue;
  source: ApprovalSource;
}

/** Does this task need approval, and which level said so? Task, then its parent (sub-task), then the section, then the list. Self-assigned tasks and meetings never do. */
export async function approvalOf(db: Executor, t: Pick<TaskRow, "kind" | "assignerId" | "assigneeId" | "approval" | "parentId" | "listId" | "sectionId">): Promise<ApprovalInfo> {
  if (t.kind === "meeting") return { value: "none", source: "meeting" };
  if (t.assigneeId !== null && t.assignerId === t.assigneeId) return { value: "none", source: "self" };
  if (t.approval === "required" || t.approval === "none") return { value: t.approval, source: "task" };
  if (t.parentId) {
    const [p] = (await db.execute(sql`SELECT approval FROM ws_tasks WHERE /*scope:system*/ id = ${t.parentId}::uuid`)).rows as { approval: string | null }[];
    if (p?.approval === "required" || p?.approval === "none") return { value: p.approval, source: "parent" };
  }
  if (t.sectionId) {
    const [s] = (await db.execute(sql`SELECT approval FROM ws_sections WHERE /*scope:system*/ id = ${t.sectionId}::uuid`)).rows as { approval: string | null }[];
    if (s?.approval === "required" || s?.approval === "none") return { value: s.approval, source: "section" };
  }
  if (t.listId) {
    const [l] = (await db.execute(sql`SELECT approval FROM ws_lists WHERE /*scope:system*/ id = ${t.listId}::uuid`)).rows as { approval: string }[];
    return { value: l?.approval === "none" ? "none" : "required", source: "list" };
  }
  return { value: "required", source: "default" };
}

/** Who approves first: the default approver of the section, then of the list, then the giver. Never the receiver; a person who left Workhub is skipped. */
export async function approverOf(db: Executor, t: Pick<TaskRow, "assignerId" | "assigneeId" | "listId" | "sectionId">): Promise<{ id: string; source: "section" | "list" | "giver" }> {
  const cands: { id: string | null; source: "section" | "list" }[] = [];
  if (t.sectionId) cands.push({ id: ((await db.execute(sql`SELECT default_approver_id AS id FROM ws_sections WHERE /*scope:system*/ id = ${t.sectionId}::uuid`)).rows[0] as { id: string | null } | undefined)?.id ?? null, source: "section" });
  if (t.listId) cands.push({ id: ((await db.execute(sql`SELECT default_approver_id AS id FROM ws_lists WHERE /*scope:system*/ id = ${t.listId}::uuid`)).rows[0] as { id: string | null } | undefined)?.id ?? null, source: "list" });
  for (const c of cands) {
    if (!c.id || c.id === t.assigneeId) continue;
    const ok = await db.execute(sql`SELECT 1 FROM users WHERE id = ${c.id}::uuid AND kind = 'person' AND status = 'active' AND roles && ARRAY['manager','leader','user']::text[]`);
    if (ok.rows.length > 0) return { id: c.id, source: c.source };
  }
  return { id: t.assignerId, source: "giver" };
}

export async function currentRound(db: Executor, taskId: string): Promise<number> {
  const [r] = (await db.execute(sql`SELECT coalesce(max(round), 0)::int AS n FROM ws_approval_steps WHERE /*scope:system*/ task_id = ${taskId}::uuid`)).rows as { n: number }[];
  return r?.n ?? 0;
}

export type StepKind = "submit" | "approve" | "return" | "forward" | "approve_forward" | "reassign";
/** A chain has at most this many turns (the first approver is turn 1, each forward adds one), design 3.5. */
export const MAX_CHAIN_TURNS = 10;

export async function addStep(ctx: Pick<Ctx, "db" | "actor">, taskId: string, round: number, kind: StepKind, approverId: string | null, note: string | null): Promise<void> {
  await ctx.db.insert(wsApprovalSteps).values({ id: newId(), taskId, round, kind, actorId: ctx.actor.userId, approverId, note });
}

// ---- commands -------------------------------------------------------------------------------------------------------------------------------

export const SetApprovalInput = z.object({ id: z.uuid(), approval: z.enum(["required", "none"]).nullable(), version: z.coerce.number().int().min(1).optional() });

/** The giver (or who edits the task) sets `required` / `none` / back to inherit (null). A task already waiting for approval keeps its state (design 3.5). */
export async function setApproval(ctx: Ctx, i: z.output<typeof SetApprovalInput>): Promise<TaskRow> {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  const r = await rightsOf(ctx, v, t);
  if (!r.full) throw new AppError("forbidden", "Chỉ người giao hoặc người quản lý đổi được cài đặt duyệt.", { reason: "field_forbidden", field: "approval" });
  if (t.approval === i.approval) return t;
  const upd = (await versionedUpdate(ctx.db, wsTasks, {
    id: t.id, expectedVersion: i.version ?? t.version, set: { approval: i.approval },
    actor: { userId: ctx.actor.userId, via: ctx.actor.via, connectionId: ctx.actor.connectionId, automationId: ctx.actor.automationId },
    where: sql`${wsTasks.id} IN (${taskVisibleSql(v, { ids: [t.id] })})`,
  })) as unknown as TaskRow;
  const changes = diff(t, upd, TRACKED);
  await logHistory(ctx, t.id, changes);
  ctx.audit({ type: "ws_task", id: t.id, details: { action: "approval", value: i.approval } });
  await emitTaskUpdated(ctx, upd, changes);
  return upd;
}

export const DecideInput = z.object({
  id: z.uuid(),
  decision: z.enum(["approve", "return", "forward", "approve_forward"]),
  /** Required when returning (design 3.5: the reason). For forward: the note to the next approver. */
  note: z.string().trim().max(2000).optional(),
  /** forward, approve_forward: the person who holds the approval next. */
  forward_to: z.uuid().optional(),
  /** The "phiếu duyệt": values of the Review fields, by field id or name. A required Review field blocks both Duyệt and Trả lại (design 3.3). */
  fields: z.record(z.string(), z.unknown()).optional(),
  version: z.coerce.number().int().min(1).optional(),
});

export async function decideApproval(ctx: Ctx, i: z.output<typeof DecideInput>): Promise<TaskRow> {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  assertHumanAllowed(ctx.actor, t);
  if (t.status !== "review") throw new AppError("validation_error", "Việc không ở trạng thái Chờ duyệt.", { reason: "not_in_review" });
  if (t.assigneeId === v.userId) throw new AppError("forbidden", "Người nhận không tự duyệt việc của mình.", { reason: "assignee_cannot_approve" });
  if (t.currentApproverId !== v.userId) throw new AppError("forbidden", "Bạn không phải người duyệt hiện tại của việc này.", { reason: "not_current_approver" });
  const round = await currentRound(ctx.db, t.id);
  if (i.decision === "return" && !i.note) throw new AppError("validation_error", "Trả lại cần ghi lý do.", { reason: "return_note_required" });
  const forwarding = i.decision === "forward" || i.decision === "approve_forward";
  if (forwarding) await assertForwardTarget(ctx, t, v.userId, round, i.forward_to);
  // A plain forward carries a note only: no review slip (design 3.5).
  if (i.decision !== "forward") {
    if (i.fields && Object.keys(i.fields).length > 0) await setTaskFields(ctx, v, t, await rightsOf(ctx, v, t), i.fields);
    await assertRequiredFilled(ctx, t, "review", round);
  }
  if (forwarding) return forwardTo(ctx, v, t, i.version, round, i.decision as "forward" | "approve_forward", i.forward_to!, i.note ?? null);
  if (i.decision === "return") {
    const upd = await applyStatus(ctx, v, t, i.version, { status: "doing", currentApproverId: null }, { reason: i.note });
    await addStep(ctx, t.id, round, "return", v.userId, i.note ?? null);
    return upd;
  }
  const upd = await applyStatus(ctx, v, t, i.version, { status: "done", completedAt: new Date(), currentApproverId: null });
  await addStep(ctx, t.id, round, "approve", v.userId, i.note ?? null);
  if (upd.recurrenceId) await generateNext(ctx, upd, upd.completedAt ?? new Date());
  return upd;
}

export const ReassignInput = z.object({ id: z.uuid(), approver_id: z.uuid(), note: z.string().trim().max(2000).optional(), version: z.coerce.number().int().min(1).optional() });

/**
 * The giver (or who edits the task, design 3.5) changes the current approver of a task in `review` when that person is away. Not an approval: the receiver cannot do it,
 * the new holder follows the task and is told, the step is recorded (kind `reassign`, not counted as a turn), the status stays `review`.
 */
export async function reassignApprover(ctx: Ctx, i: z.output<typeof ReassignInput>): Promise<TaskRow> {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  assertHumanAllowed(ctx.actor, t);
  if (t.status !== "review") throw new AppError("validation_error", "Việc không ở trạng thái Chờ duyệt.", { reason: "not_in_review" });
  const r = await rightsOf(ctx, v, t);
  if (r.isAssignee && !r.full) throw new AppError("forbidden", "Người nhận không đổi được người duyệt.", { reason: "assignee_cannot_reassign" });
  if (!r.full) throw new AppError("forbidden", "Chỉ người giao hoặc người quản lý đổi được người duyệt.", { reason: "field_forbidden", field: "current_approver_id" });
  if (i.approver_id === t.assigneeId) throw new AppError("validation_error", "Người nhận việc không làm người duyệt.", { reason: "forward_to_assignee" });
  if (i.approver_id === t.currentApproverId) throw new AppError("validation_error", "Người này đang là người duyệt hiện tại.", { reason: "same_approver" });
  await assertPeople(ctx, [i.approver_id]);
  return forwardTo(ctx, v, t, i.version, await currentRound(ctx.db, t.id), "reassign", i.approver_id, i.note ?? null);
}

/** Who can get the approval next: an active person who is not the receiver and not the holder; the chain has room for one more turn. */
async function assertForwardTarget(ctx: Ctx, t: TaskRow, me: string, round: number, to: string | undefined): Promise<void> {
  if (!to) throw new AppError("validation_error", "Chọn người nhận quyền duyệt.", { reason: "forward_to_required" });
  if (to === t.assigneeId) throw new AppError("validation_error", "Không chuyển tiếp cho người nhận việc.", { reason: "forward_to_assignee" });
  if (to === me) throw new AppError("validation_error", "Không chuyển tiếp cho chính mình.", { reason: "forward_to_self" });
  await assertPeople(ctx, [to]);
  const [n] = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM ws_approval_steps WHERE /*scope:system*/ task_id = ${t.id}::uuid AND round = ${round} AND kind IN ('submit', 'forward', 'approve_forward')`)).rows as { n: number }[];
  if ((n?.n ?? 0) >= MAX_CHAIN_TURNS) throw new AppError("validation_error", `Chuỗi duyệt tối đa ${MAX_CHAIN_TURNS} lượt.`, { reason: "chain_limit", limit: MAX_CHAIN_TURNS });
}

/** Forward and approve-and-forward: the task stays in `review`, the holder changes, the new holder follows the task and is told (notify.ts listens to `current_approver_id`). */
async function forwardTo(ctx: Ctx, v: Awaited<ReturnType<typeof viewerOf>>, t: TaskRow, version: number | undefined, round: number, kind: "forward" | "approve_forward" | "reassign", to: string, note: string | null): Promise<TaskRow> {
  const before = await watcherIds(ctx.db, t.id);
  const watchers = before.includes(to) ? before : [...before, to];
  if (!before.includes(to)) {
    if (before.length >= MAX_WATCHERS) throw new AppError("validation_error", `Tối đa ${MAX_WATCHERS} người theo dõi.`, { reason: "too_many_watchers" });
    await ctx.db.insert(wsTaskWatchers).values({ taskId: t.id, userId: to });
  }
  const flipped = await recomputePrivacy(ctx.db, { ids: [t.id] });
  const upd = (await versionedUpdate(ctx.db, wsTasks, {
    id: t.id, expectedVersion: version ?? t.version, set: { currentApproverId: to },
    actor: { userId: ctx.actor.userId, via: ctx.actor.via, connectionId: ctx.actor.connectionId, automationId: ctx.actor.automationId },
    where: sql`${wsTasks.id} IN (${taskVisibleSql(v, { ids: [t.id] })})`,
  })) as unknown as TaskRow;
  const changes = [
    ...diff(t, upd, TRACKED),
    ...(before.length !== watchers.length ? [{ field: "watchers", old: before, new: watchers }] : []),
    ...flipped.map((c) => ({ field: "is_private", old: t.isPrivate, new: c.isPrivate })),
  ];
  await logHistory(ctx, t.id, changes);
  await addStep(ctx, t.id, round, kind, to, note);
  ctx.audit({ type: "ws_task", id: t.id, details: { action: kind, to } });
  await emitTaskUpdated(ctx, { ...upd, isPrivate: flipped[0]?.isPrivate ?? upd.isPrivate }, changes);
  return upd;
}

export async function approvalDetail(ctx: Ctx, id: string, rowId?: string) {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, id, rowId);
  const [info, first, steps] = await Promise.all([
    approvalOf(ctx.db, t),
    approverOf(ctx.db, t),
    ctx.db.execute(sql`SELECT s.round, s.kind, s.actor_id, a.full_name AS actor_name, s.approver_id, s.note, s.created_at FROM ws_approval_steps s LEFT JOIN users a ON a.id = s.actor_id
      WHERE /*scope:system*/ s.task_id = ${t.id}::uuid ORDER BY s.created_at, s.id`),
  ]);
  return {
    own: t.approval,
    effective: info.value,
    source: info.source,
    first_approver_id: first.id,
    first_approver_source: first.source,
    current_approver_id: t.currentApproverId,
    max_turns: MAX_CHAIN_TURNS,
    can_decide: t.status === "review" && t.currentApproverId === v.userId && t.assigneeId !== v.userId,
    steps: (steps.rows as { round: number; kind: string; actor_id: string | null; actor_name: string | null; approver_id: string | null; note: string | null; created_at: Date }[]).map((s) => ({
      round: s.round, kind: s.kind, actor_id: s.actor_id, actor_name: s.actor_name, approver_id: s.approver_id, note: s.note, at: new Date(s.created_at).toISOString(),
    })),
  };
}

/** Validates the people named as default approvers of a list or section. */
export async function checkApprover(ctx: Ctx, id: string | null | undefined): Promise<void> {
  if (id) await assertPeople(ctx, [id]);
}

