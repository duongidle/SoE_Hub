import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, toActorRef } from "@soe/shared";
import { newId, versionedUpdate, wsApprovalSteps, wsTasks, wsTaskWatchers, type Executor } from "@soe/db";
import { emitTaskUpdated } from "./events";
import { assertRequiredFilled, setTaskFields } from "./fields";
import { generateNext } from "./recurrence";
import { applyStatus, assertHumanAllowed, assertPeople, diff, isOpen, loadTask, logHistory, MAX_WATCHERS, rightsOf, TRACKED, watcherIds, type Ctx, type TaskRow } from "./tasks";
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

/** An approver named in advance (default approver, configured chain) must be an active person who uses Workhub; anyone else is skipped. */
const USABLE_APPROVER = sql`kind = 'person' AND status = 'active' AND roles && ARRAY['manager','leader','user']::text[]`;

/** Who approves first: the default approver of the section, then of the list, then the giver. Never the receiver; a person who left Workhub is skipped. */
export async function approverOf(db: Executor, t: Pick<TaskRow, "assignerId" | "assigneeId" | "listId" | "sectionId">): Promise<{ id: string; source: "section" | "list" | "giver" }> {
  const cands: { id: string | null; source: "section" | "list" }[] = [];
  if (t.sectionId) cands.push({ id: ((await db.execute(sql`SELECT default_approver_id AS id FROM ws_sections WHERE /*scope:system*/ id = ${t.sectionId}::uuid`)).rows[0] as { id: string | null } | undefined)?.id ?? null, source: "section" });
  if (t.listId) cands.push({ id: ((await db.execute(sql`SELECT default_approver_id AS id FROM ws_lists WHERE /*scope:system*/ id = ${t.listId}::uuid`)).rows[0] as { id: string | null } | undefined)?.id ?? null, source: "list" });
  for (const c of cands) {
    if (!c.id || c.id === t.assigneeId) continue;
    const ok = await db.execute(sql`SELECT 1 FROM users WHERE id = ${c.id}::uuid AND ${USABLE_APPROVER}`);
    if (ok.rows.length > 0) return { id: c.id, source: c.source };
  }
  return { id: t.assignerId, source: "giver" };
}

/** The ids among `ids` that are active people who use Workhub (the same test `approverOf` applies to a default approver). */
async function usableApprovers(db: Executor, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const r = await db.execute(sql`SELECT id FROM users WHERE id = ANY(${`{${[...new Set(ids)].join(",")}}`}::uuid[]) AND ${USABLE_APPROVER}`);
  return new Set((r.rows as { id: string }[]).map((x) => x.id));
}

/**
 * The approvers after the first one, for a task reported done now (design 3.9 "Chuỗi duyệt cấu hình sẵn theo list"): the list's `next_approver_ids` in order, without
 * the receiver, people who are not active Workhub users, the first approver and duplicates. The chain lives on the list only: a section with its own default approver
 * changes approver #1, never the next ones. Computed ONCE, at "Báo xong" (`changeStatus` complete), and stored on the task as `pending_approver_ids`; a later change of
 * the list affects the next report only. Like `approverOf`, no org-scope test here: the list manager named these people (checked then), and a person leaving the tree
 * is handed over by the transfer (`transfer.ts`).
 */
export async function approvalChainOf(db: Executor, t: Pick<TaskRow, "assigneeId" | "listId">, firstApproverId: string): Promise<string[]> {
  if (!t.listId) return [];
  const [l] = (await db.execute(sql`SELECT next_approver_ids AS ids FROM ws_lists WHERE /*scope:system*/ id = ${t.listId}::uuid`)).rows as { ids: string[] | null }[];
  const ids = l?.ids ?? [];
  const ok = await usableApprovers(db, ids);
  const out: string[] = [];
  for (const id of ids) if (ok.has(id) && id !== t.assigneeId && id !== firstApproverId && !out.includes(id)) out.push(id);
  return out;
}

/**
 * The pending approvers that would still get the task, in order, with their place in `pending_approver_ids`: skips the receiver, the current approver (the person who
 * decides now), people no longer active in Workhub, and people who already approved in this round (a manual forward may have reached a configured person early).
 */
async function chainAhead(db: Executor, t: Pick<TaskRow, "id" | "assigneeId" | "currentApproverId" | "pendingApproverIds">, round: number): Promise<{ id: string; at: number }[]> {
  const ids = t.pendingApproverIds ?? [];
  if (ids.length === 0) return [];
  const ok = await usableApprovers(db, ids);
  const done = new Set(((await db.execute(sql`SELECT DISTINCT actor_id AS id FROM ws_approval_steps WHERE /*scope:system*/ task_id = ${t.id}::uuid AND round = ${round} AND kind IN ('approve', 'approve_forward') AND actor_id IS NOT NULL`)).rows as { id: string }[]).map((x) => x.id));
  const out: { id: string; at: number }[] = [];
  ids.forEach((id, at) => {
    if (ok.has(id) && id !== t.assigneeId && id !== t.currentApproverId && !done.has(id) && !out.some((x) => x.id === id)) out.push({ id, at });
  });
  return out;
}

async function turnsOf(db: Executor, taskId: string, round: number): Promise<number> {
  const [n] = (await db.execute(sql`SELECT count(*)::int AS n FROM ws_approval_steps WHERE /*scope:system*/ task_id = ${taskId}::uuid AND round = ${round} AND kind IN ('submit', 'forward', 'approve_forward')`)).rows as { n: number }[];
  return n?.n ?? 0;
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
  if (r.isAssignee && !r.isAssigner) throw new AppError("forbidden", "Người nhận không đổi được cài đặt duyệt.", { reason: "assignee_cannot_set_approval" });
  if (!r.full) throw new AppError("forbidden", "Chỉ người giao hoặc người quản lý đổi được cài đặt duyệt.", { reason: "field_forbidden", field: "approval" });
  if (t.approval === i.approval) return t;
  const upd = (await versionedUpdate(ctx.db, wsTasks, {
    id: t.id, expectedVersion: i.version ?? t.version, set: { approval: i.approval },
    actor: toActorRef(ctx.actor),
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
  // A configured chain (design 3.9): "Duyệt" hands the task to the next usable approver, recorded as "Duyệt và chuyển tiếp". Only the security-relevant tests of a manual
  // forward apply (an active Workhub person, never the receiver, never oneself, already done by `chainAhead`); the org-scope test of `assertForwardTarget` does not:
  // the list manager chose these people. When the chain already has MAX_CHAIN_TURNS turns, "Duyệt" ends it as usual (the rest is dropped) instead of failing.
  const ahead = await chainAhead(ctx.db, t, round);
  if (ahead.length > 0 && (await turnsOf(ctx.db, t.id, round)) < MAX_CHAIN_TURNS) {
    const next = ahead[0]!;
    return forwardTo(ctx, v, t, i.version, round, "approve_forward", next.id, i.note ?? null, (t.pendingApproverIds ?? []).slice(next.at + 1));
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
  if (r.isAssignee && !r.isAssigner) throw new AppError("forbidden", "Người nhận không đổi được người duyệt.", { reason: "assignee_cannot_reassign" });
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
  if ((await turnsOf(ctx.db, t.id, round)) >= MAX_CHAIN_TURNS) throw new AppError("validation_error", `Chuỗi duyệt tối đa ${MAX_CHAIN_TURNS} lượt.`, { reason: "chain_limit", limit: MAX_CHAIN_TURNS });
}

/**
 * Forward and approve-and-forward: the task stays in `review`, the holder changes, the new holder follows the task and is told (notify.ts listens to `current_approver_id`).
 * `pending`: the configured approvers left after this step (only when the step advances the configured chain); a manual forward or a reassign keeps them as they are.
 */
async function forwardTo(ctx: Ctx, v: Awaited<ReturnType<typeof viewerOf>>, t: TaskRow, version: number | undefined, round: number, kind: "forward" | "approve_forward" | "reassign", to: string, note: string | null, pending?: string[]): Promise<TaskRow> {
  const before = await watcherIds(ctx.db, t.id);
  const watchers = before.includes(to) ? before : [...before, to];
  if (!before.includes(to)) {
    if (before.length >= MAX_WATCHERS) throw new AppError("validation_error", `Tối đa ${MAX_WATCHERS} người theo dõi.`, { reason: "too_many_watchers" });
    await ctx.db.insert(wsTaskWatchers).values({ taskId: t.id, userId: to });
  }
  const flipped = await recomputePrivacy(ctx.db, { ids: [t.id] });
  const upd = (await versionedUpdate(ctx.db, wsTasks, {
    id: t.id, expectedVersion: version ?? t.version, set: { currentApproverId: to, ...(pending ? { pendingApproverIds: pending } : {}) },
    actor: toActorRef(ctx.actor),
    where: sql`${wsTasks.id} IN (${taskVisibleSql(v, { ids: [t.id] })})`,
  })) as unknown as TaskRow;
  const changes = [
    ...diff(t, upd, TRACKED),
    ...(before.length !== watchers.length ? [{ field: "watchers", old: before, new: watchers }] : []),
    ...flipped.map((c) => ({ field: "is_private", old: t.isPrivate, new: c.isPrivate })),
  ];
  await logHistory(ctx, t.id, changes);
  await addStep(ctx, t.id, round, kind, to, note);
  ctx.audit({ type: "ws_task", id: t.id, details: { action: kind, to, ...(pending ? { chain: true } : {}) } });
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
  // The approvers after the current one: while in review, the snapshot taken at "Báo xong" (as "Duyệt" will walk it); before that, for an open task that needs
  // approval, what the list would give now; none for a closed task or one that needs no approval (nobody is still to come).
  const nextIds =
    t.status === "review" ? (await chainAhead(ctx.db, t, await currentRound(ctx.db, t.id))).map((x) => x.id)
    : isOpen(t.status) && info.value === "required" ? await approvalChainOf(ctx.db, t, first.id)
    : [];
  const names = nextIds.length > 0 ? new Map(((await ctx.db.execute(sql`SELECT id, full_name FROM users WHERE id = ANY(${`{${nextIds.join(",")}}`}::uuid[])`)).rows as { id: string; full_name: string | null }[]).map((x) => [x.id, x.full_name])) : new Map<string, string | null>();
  return {
    own: t.approval,
    effective: info.value,
    source: info.source,
    first_approver_id: first.id,
    first_approver_source: first.source,
    current_approver_id: t.currentApproverId,
    /** The configured approvers still to come after the current one, in order (design 3.9), e.g. "Tiếp theo: B → C". */
    next_approvers: nextIds.map((id) => ({ id, name: names.get(id) ?? null })),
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

/**
 * Validates the next approvers of a list (design 3.9; the count is capped by the input schema at MAX_LIST_APPROVERS - 1): no duplicate, never the default approver,
 * only when the list has a default approver (`defaultApproverId` is the value the list will have after the change), and the people test of the default approver for
 * the people ADDED now. `kept`: the chain stored before the change; its people were tested when they were added, so reordering or removing others still works when
 * one of them has since left Workhub or is outside the tree of the list manager who edits now (`chainAhead` skips people who left).
 */
export async function checkNextApprovers(ctx: Ctx, ids: string[], defaultApproverId: string | null, kept: readonly string[] = []): Promise<void> {
  if (ids.length === 0) return;
  const bad = (reason: string, message: string) => new AppError("validation_error", message, { reason });
  if (!defaultApproverId) throw bad("next_approvers_need_default", "Chọn người duyệt mặc định trước khi thêm người duyệt tiếp theo.");
  if (new Set(ids).size !== ids.length) throw bad("next_approver_duplicate", "Một người chỉ có một chỗ trong chuỗi duyệt.");
  if (ids.includes(defaultApproverId)) throw bad("next_approver_is_default", "Người duyệt mặc định đã là người duyệt đầu tiên của chuỗi.");
  await assertPeople(ctx, ids.filter((x) => !kept.includes(x)));
}

