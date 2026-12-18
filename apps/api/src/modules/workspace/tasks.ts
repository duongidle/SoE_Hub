import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, toActorRef } from "@soe/shared";
import { newId, versionedUpdate, wsSections, wsTaskContents, wsTaskHistory, wsTasks, wsTaskWatchers, type Executor } from "@soe/db";
import type { Actor } from "@soe/shared";
import { scopeIncludes, systemScope } from "../../auth/access";
import { isHumanOnlyBlockedActor } from "../../core/ai-gate";
import { formOfTask } from "./form-gate";
import type { HandlerCtx } from "../../core/types";
import { assertRowSeen } from "./row-access";
import { addStep, approvalChainOf, approvalOf, approverOf, currentRound } from "./approval";
import { applyFieldDefaults, assertRequiredFilled, setTaskFields } from "./fields";
import { emitTaskCreated, emitTaskStatus, emitTaskUpdated } from "./events";
import { activeChain, attachRecurrence, assertCanRecur, endRecurrence, generateNext } from "./recurrence";
import { RecurrenceInput } from "./recurrence-rule";
import { notifyContentMentions } from "./comments";
import { recordVersion } from "./content-versions";
import { attachTags } from "./tags";
import { recomputePrivacy, taskVisibleSql, viewerOf, type ListRole, type Viewer } from "./visibility";

import { DateStr, IsoTime, KINDS, OPEN_STATUSES, PRIORITIES, Priority, STATUSES, TimeStr } from "./task-consts";
export { DateStr, IsoTime, KINDS, OPEN_STATUSES, PRIORITIES, Priority, STATUSES, TimeStr };

export type Ctx = HandlerCtx<Actor>;
export type TaskRow = typeof wsTasks.$inferSelect;

export const MAX_CHILDREN = 50;
export const MAX_WATCHERS = 20;
/** A meeting without an end time lasts this long (design 3.12, 8.1: 2 hours; the per-type table of design 8.1 comes with Workload). */
export const MEETING_DEFAULT_MIN = 120;
export const isOpen = (s: string): boolean => (OPEN_STATUSES as readonly string[]).includes(s);

const Uuid = z.uuid();
const MeetingInfo = z.object({ guest: z.string().max(200).optional(), place: z.string().max(300).optional(), link: z.string().max(500).optional() });

export const TaskOut = z.object({
  id: Uuid,
  name: z.string(),
  kind: z.string(),
  status: z.string(),
  list_id: Uuid.nullable(),
  section_id: Uuid.nullable(),
  parent_id: Uuid.nullable(),
  row_table_id: Uuid.nullable(),
  row_id: Uuid.nullable(),
  is_private: z.boolean(),
  human_only: z.boolean(),
  assigner_id: Uuid,
  assignee_id: Uuid.nullable(),
  priority: z.string().nullable(),
  due_date: z.string().nullable(),
  due_at: z.string().nullable(),
  plan_start: z.string().nullable(),
  plan_end: z.string().nullable(),
  estimate_min: z.number().nullable(),
  due_change_count: z.number(),
  completed_at: z.string().nullable(),
  cancel_reason: z.string().nullable(),
  meeting: z.unknown().nullable(),
  source_module: z.string().nullable(),
  source_ref: z.string().nullable(),
  approval: z.string().nullable(),
  current_approver_id: Uuid.nullable(),
  recurrence_id: Uuid.nullable(),
  recurrence_seq: z.number().nullable(),
  version: z.number().int(),
  created_at: z.string(),
  updated_at: z.string(),
});

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);
export function taskOut(r: TaskRow): z.infer<typeof TaskOut> {
  return {
    id: r.id, name: r.name, kind: r.kind, status: r.status, list_id: r.listId, section_id: r.sectionId, parent_id: r.parentId,
    row_table_id: r.rowTableId, row_id: r.rowId, is_private: r.isPrivate, human_only: r.humanOnly, assigner_id: r.assignerId, assignee_id: r.assigneeId,
    priority: r.priority, due_date: r.dueDate, due_at: iso(r.dueAt), plan_start: iso(r.planStart), plan_end: iso(r.planEnd), estimate_min: r.estimateMin,
    due_change_count: r.dueChangeCount, completed_at: iso(r.completedAt), cancel_reason: r.cancelReason, meeting: r.meeting ?? null,
    source_module: r.sourceModule, source_ref: r.sourceRef, approval: r.approval, current_approver_id: r.currentApproverId, recurrence_id: r.recurrenceId, recurrence_seq: r.recurrenceSeq, version: r.version, created_at: r.createdAt.toISOString(), updated_at: r.updatedAt.toISOString(),
  };
}

// ---- dates (Vietnam time, +07:00, no daylight saving) -------------------------------------------------------------------------------------------

const VN_OFFSET_MS = 7 * 3600_000;
export const vnDate = (d: Date): string => new Date(d.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
export const dueAtOf = (date: string, time: string | null | undefined): Date | null => (time ? new Date(`${date}T${time}:00+07:00`) : null);
const invalid = (reason: string, message: string, details: Record<string, unknown> = {}): AppError => new AppError("validation_error", message, { reason, ...details });

// ---- history ------------------------------------------------------------------------------------------------------------------------------------

export interface Change {
  field: string;
  old: unknown;
  new: unknown;
}

/** Appends one history row per changed field (design 3.8). Content of Description / Result never goes through here: only the region and its version. */
export async function logHistory(ctx: Pick<Ctx, "db" | "actor">, taskId: string, changes: Change[]): Promise<void> {
  if (changes.length === 0) return;
  await ctx.db.insert(wsTaskHistory).values(
    changes.map((c) => ({ id: newId(), taskId, actorId: ctx.actor.userId, via: ctx.actor.via, connectionName: ctx.actor.connectionName ?? null, field: c.field, oldValue: c.old ?? null, newValue: c.new ?? null })),
  );
}

const norm = (v: unknown): unknown => (v instanceof Date ? v.toISOString() : v === undefined ? null : v);
export function diff(before: TaskRow, after: TaskRow, fields: [string, keyof TaskRow][]): Change[] {
  const out: Change[] = [];
  for (const [name, key] of fields) {
    const a = norm(before[key]);
    const b = norm(after[key]);
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ field: name, old: a, new: b });
  }
  return out;
}
export const TRACKED: [string, keyof TaskRow][] = [
  ["name", "name"], ["status", "status"], ["list_id", "listId"], ["section_id", "sectionId"], ["row_table_id", "rowTableId"], ["row_id", "rowId"], ["assigner_id", "assignerId"], ["assignee_id", "assigneeId"],
  ["priority", "priority"], ["due_date", "dueDate"], ["due_at", "dueAt"], ["plan_start", "planStart"], ["plan_end", "planEnd"], ["estimate_min", "estimateMin"],
  ["cancel_reason", "cancelReason"], ["completed_at", "completedAt"], ["meeting", "meeting"], ["is_private", "isPrivate"], ["approval", "approval"], ["current_approver_id", "currentApproverId"],
];

// ---- loading and rights -------------------------------------------------------------------------------------------------------------------------

export function requireMember(v: Viewer): void {
  if (!v.member) throw new AppError("forbidden", "Bạn không dùng được Workhub.");
}

/** A task the caller sees, or `not_found` (no hint that it exists). Goes through the shared visibility function, narrowed to this id. */
export async function loadTask(ctx: Ctx, v: Viewer, id: string, rowId?: string): Promise<TaskRow> {
  return (await loadTaskAccess(ctx, v, id, rowId)).row;
}

/**
 * Like `loadTask`, and says whether the task was opened only THROUGH its row (`viaRow`). `rowId` is the "open from a row" path (design module10 4, rule 7): the
 * caller names the row, the row is checked ONCE with the Datahub row rule, and the task must be attached to exactly that row and must not be private. That
 * path only reads: the caller has no role on the task, so every edit still goes through the normal rules (and fails).
 */
export async function loadTaskAccess(ctx: Ctx, v: Viewer, id: string, rowId?: string): Promise<{ row: TaskRow; viaRow: boolean }> {
  requireMember(v);
  const [row] = await ctx.db
    .select()
    .from(wsTasks)
    .where(and(eq(wsTasks.id, id), isNull(wsTasks.deletedAt), sql`${wsTasks.id} IN (${taskVisibleSql(v, { ids: [id] })})`))
    .limit(1);
  if (row) return { row, viaRow: false };
  if (rowId) {
    const [open] = await ctx.db.select().from(wsTasks).where(and(systemScope(), eq(wsTasks.id, id), isNull(wsTasks.deletedAt), eq(wsTasks.isPrivate, false), eq(wsTasks.rowId, rowId))).limit(1);
    if (open?.rowTableId) {
      await assertRowSeen(ctx, open.rowTableId, rowId); // not_found when the row is not seen: the same answer as a missing task
      return { row: open, viaRow: true };
    }
  }
  throw new AppError("not_found", "Không tìm thấy việc này.");
}

export interface Rights {
  /** Private task of this person. */
  owner: boolean;
  isAssigner: boolean;
  isAssignee: boolean;
  isWatcher: boolean;
  listRole: ListRole | null;
  /** Edits every field (design 4: giver, list manager, Manager of the tree, Leader on a task with no list or in a list they manage). On a task someone else gave them, a list manager or a Leader only has the rights of the receiver (Dương 18/12/2026); the Manager of the tree keeps this, except the approval settings. */
  full: boolean;
  /** Self-assigned (giver = receiver): every field, like the giver. */
  self: boolean;
}

export async function rightsOf(ctx: Ctx, v: Viewer, t: TaskRow): Promise<Rights> {
  const me = v.userId;
  let listRole: ListRole | null = null;
  if (t.listId) {
    const r = await ctx.db.execute(sql`SELECT role FROM ws_list_members WHERE /*scope:system*/ list_id = ${t.listId}::uuid AND user_id = ${me}::uuid`);
    listRole = ((r.rows[0] as { role: ListRole } | undefined)?.role ?? null) as ListRole | null;
  }
  const w = await ctx.db.execute(sql`SELECT 1 FROM ws_task_watchers WHERE /*scope:system*/ task_id = ${t.id}::uuid AND user_id = ${me}::uuid`);
  return rightsFrom(v, t, listRole, w.rows.length > 0);
}

/** The rights of a viewer on a task from what is already known (the role in its list, whether they watch it): one place for the rule, `rightsOf` and the views that read many tasks call it. */
export function rightsFrom(v: Viewer, t: Pick<TaskRow, "assignerId" | "assigneeId" | "isPrivate" | "listId">, listRole: ListRole | null, isWatcher: boolean): Rights {
  const me = v.userId;
  const isAssigner = t.assignerId === me;
  const isAssignee = t.assigneeId === me;
  const inSet = (ids: string[]) => ids.includes(t.assignerId) || (!!t.assigneeId && ids.includes(t.assigneeId));
  const owner = t.isPrivate && isAssigner;
  const lm = listRole === "manager";
  const full =
    owner ||
    (!t.isPrivate && (isAssigner || (lm && !isAssignee) || (v.isManager && inSet(v.tree)) || (v.isLeader && !isAssignee && inSet(v.team) && (!t.listId || lm))));
  return { owner, isAssigner, isAssignee, isWatcher, listRole, full, self: isAssigner && isAssignee };
}

/** Every channel of the AI (MCP, personal connection) is refused on a task that only a real person may tick (design 5.2). */
export function assertHumanAllowed(actor: Actor, t: TaskRow): void {
  if (t.humanOnly && isHumanOnlyBlockedActor(actor)) throw new AppError("ai_not_allowed", "Việc này chỉ người thật được đổi trạng thái.", { reason: "human_only" });
}

/** Giver and receiver are people of the actor's tree who may use Workhub (not a Guest, not locked). */
export async function assertPeople(ctx: Ctx, ids: string[]): Promise<void> {
  const uniq = [...new Set(ids)];
  if (uniq.length === 0) return;
  const scope = await ctx.access.scope("org");
  const r = await ctx.db.execute(sql`SELECT id FROM users WHERE id = ANY(${`{${uniq.join(",")}}`}::uuid[]) AND kind = 'person' AND status = 'active' AND roles && ARRAY['manager','leader','user']::text[]`);
  const ok = new Set((r.rows as { id: string }[]).map((x) => x.id));
  for (const id of uniq) {
    if (!ok.has(id) || !scopeIncludes(scope, id)) throw invalid("person_not_allowed", "Người này không có trong cây của bạn hoặc không dùng được Workhub.", { user_id: id });
  }
}

interface ListRow {
  id: string;
  kind: string;
  owner_id: string;
  tree_id: string | null;
  status: string;
}

/**
 * The list a task goes into: the person must be allowed to add tasks there (Manager of the tree, list manager, member; the owner of a personal
 * list). A list the person cannot see is `not_found`. A personal list takes only the owner's own tasks (design 2.3).
 */
export async function checkListForTask(ctx: Ctx, v: Viewer, listId: string, o: { assignerId: string; assigneeId: string | null }): Promise<ListRow> {
  const p = await ctx.access.requirePrincipal();
  const r = await ctx.db.execute(sql`SELECT l.id, l.kind, l.owner_id, l.tree_id, l.status, m.role AS my_role FROM ws_lists l
    LEFT JOIN ws_list_members m ON m.list_id = l.id AND m.user_id = ${v.userId}::uuid
    WHERE /*scope:system*/ l.id = ${listId}::uuid AND l.deleted_at IS NULL`);
  const l = r.rows[0] as (ListRow & { my_role: string | null }) | undefined;
  const treeManager = v.isManager && !!l && l.tree_id === p.managerId;
  const allowed = !!l && (l.kind === "personal" ? l.owner_id === v.userId : l.tree_id === p.managerId && (treeManager || l.my_role === "manager" || l.my_role === "member"));
  if (!l || !allowed) throw new AppError("not_found", "Không tìm thấy list này.");
  if (l.status === "done" || l.status === "archived") throw invalid("list_closed", "List đã xong hoặc lưu trữ, không nhận việc mới.");
  if (l.kind === "personal" && (o.assigneeId !== v.userId || o.assignerId !== v.userId)) throw invalid("personal_list_self_only", "List cá nhân chỉ chứa việc bạn tự giao cho mình.");
  return l;
}

export async function checkSection(db: Executor, listId: string, sectionId: string): Promise<void> {
  const [s] = await db.select({ id: wsSections.id }).from(wsSections).where(and(systemScope(), eq(wsSections.id, sectionId), eq(wsSections.listId, listId), isNull(wsSections.deletedAt))).limit(1);
  if (!s) throw invalid("section_invalid", "Nhóm không thuộc list này.");
}

// ---- create -------------------------------------------------------------------------------------------------------------------------------------

export const CreateInput = z.object({
  name: z.string().trim().min(1, "Tên việc không được để trống.").max(200),
  kind: z.enum(KINDS).default("task"),
  assignee_id: Uuid.nullish(),
  /** Only the system account may name another giver (modules that create tasks on behalf of someone, design 5.6). */
  assigner_id: Uuid.optional(),
  list_id: Uuid.nullish(),
  section_id: Uuid.nullish(),
  parent_id: Uuid.nullish(),
  /** The attached Datahub row (design 5.1): both or neither. The caller must see the row. A sub-task follows its parent. */
  row_table_id: Uuid.nullish(),
  row_id: Uuid.nullish(),
  priority: Priority.nullish(),
  due_date: DateStr.nullish(),
  due_time: TimeStr.nullish(),
  plan_start: IsoTime.nullish(),
  plan_end: IsoTime.nullish(),
  estimate_min: z.number().int().min(5).max(60 * 999).refine((n) => n % 5 === 0, "Giờ dự kiến theo bước 5 phút.").nullish(),
  watcher_ids: z.array(Uuid).max(MAX_WATCHERS).default([]),
  meeting: MeetingInfo.nullish(),
  human_only: z.boolean().default(false),
  /** `required` | `none` | empty (follow the section, then the list; design 3.5). */
  approval: z.enum(["required", "none"]).nullish(),
  /** A recurrence rule (design 3.7); the task needs a deadline. */
  recurrence: RecurrenceInput.nullish(),
  /** Tags to put on the task (shared tags of the tree, or the caller's own). */
  tag_ids: z.array(Uuid).max(30).default([]),
  source_module: z.string().max(60).nullish(),
  source_ref: z.string().max(500).nullish(),
});
export type CreateInputT = z.infer<typeof CreateInput>;

/** Time fields shared by create and update: a meeting's deadline comes from its time; a task's from the giver. */
function meetingDue(start: Date, end: Date | null): { dueAt: Date; dueDate: string } {
  const at = end ?? new Date(start.getTime() + MEETING_DEFAULT_MIN * 60_000);
  return { dueAt: at, dueDate: vnDate(at) };
}

/**
 * Creates a task. Also the function other modules call to put a task into Workhub (design 5.6): they call it with their own handler context, so
 * it runs in their transaction, and the command `workspace.task.create` carries the Idempotency-Key. Missing information is fine: the task
 * then sits in the Inbox (design 2.1).
 */
export async function createTask(ctx: Ctx, i: CreateInputT): Promise<TaskRow> {
  const v = await viewerOf(ctx);
  requireMember(v);
  const p = await ctx.access.requirePrincipal();
  const me = v.userId;
  const assignerId = i.assigner_id ?? me;
  if (assignerId !== me && p.kind !== "system") throw invalid("assigner_forbidden", "Chỉ hệ thống mới giao thay người khác.");
  const assigneeId = i.assignee_id ?? null;

  let parent: TaskRow | null = null;
  let listId = i.list_id ?? null;
  let sectionId = i.section_id ?? null;
  let rowTableId: string | null = null;
  let rowId: string | null = null;
  if (i.parent_id) {
    parent = await loadTask(ctx, v, i.parent_id);
    if (parent.parentId) throw invalid("subtask_depth", "Việc con không có việc con.");
    const pr = await rightsOf(ctx, v, parent);
    if (!pr.full && !pr.isAssignee) throw new AppError("forbidden", "Bạn không thêm được việc con cho việc này.");
    if (!isOpen(parent.status)) throw invalid("parent_closed", "Việc cha đã đóng.");
    const [c] = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM ws_tasks WHERE /*scope:system*/ parent_id = ${parent.id}::uuid AND deleted_at IS NULL`)).rows as { n: number }[];
    if ((c?.n ?? 0) >= MAX_CHILDREN) throw invalid("too_many_children", `Một việc có tối đa ${MAX_CHILDREN} việc con.`);
    if (parent.isPrivate && (assigneeId !== me || assignerId !== me)) throw invalid("private_parent_self_only", "Việc con của việc riêng tư chỉ giao cho chính chủ.");
    // The place, the list and the row follow the parent (design 3.11).
    listId = parent.listId;
    sectionId = parent.sectionId;
    rowTableId = parent.rowTableId;
    rowId = parent.rowId;
    if (i.due_date && parent.dueDate && i.due_date > parent.dueDate) throw invalid("due_after_parent", "Hạn việc con không được sau hạn việc cha.", { parent_due_date: parent.dueDate });
  }
  if (assigneeId) await assertPeople(ctx, [assigneeId, ...(assignerId !== me ? [assignerId] : [])]);
  else if (assignerId !== me) await assertPeople(ctx, [assignerId]);
  const watchers = [...new Set(i.watcher_ids)].filter((w) => w !== assigneeId);
  if (watchers.length > MAX_WATCHERS) throw invalid("too_many_watchers", `Tối đa ${MAX_WATCHERS} người theo dõi.`);
  await assertPeople(ctx, watchers);
  if (!parent && listId) {
    await checkListForTask(ctx, v, listId, { assignerId, assigneeId });
    if (sectionId) await checkSection(ctx.db, listId, sectionId);
  } else if (!listId) sectionId = null;
  if (i.row_id || i.row_table_id) {
    if (!i.row_id || !i.row_table_id) throw invalid("row_pair", "Dòng gắn gồm cả mã bảng và mã dòng.");
    if (parent) throw invalid("subtask_follows_parent", "Việc con đi theo dòng gắn của việc cha.");
    // A module that makes tasks for the system (Deal, Onboarding) names rows it owns; a person may only attach a row they see.
    if (p.kind !== "system") await assertRowSeen(ctx, i.row_table_id, i.row_id);
    rowTableId = i.row_table_id;
    rowId = i.row_id;
  }

  // Times.
  let planStart = i.plan_start ? new Date(i.plan_start) : null;
  const planEnd = i.plan_end ? new Date(i.plan_end) : null;
  let dueDate = i.due_date ?? null;
  let dueAt: Date | null = i.due_date ? dueAtOf(i.due_date, i.due_time) : null;
  if (i.due_time && !i.due_date) throw invalid("due_time_without_date", "Có giờ hạn thì phải có ngày hạn.");
  if (planStart && planEnd && planEnd < planStart) throw invalid("plan_range", "Lịch làm kết thúc trước khi bắt đầu.");
  if (i.kind === "meeting") {
    if (!planStart) throw invalid("meeting_start_required", "Họp phải có giờ bắt đầu.");
    if (i.due_date || i.due_time) throw invalid("meeting_due_derived", "Hạn của Họp tính từ giờ kết thúc, không đặt riêng.");
    if (planEnd && planEnd <= planStart) throw invalid("plan_range", "Giờ kết thúc phải sau giờ bắt đầu.");
    ({ dueAt, dueDate } = meetingDue(planStart, planEnd));
    if (parent?.dueDate && dueDate! > parent.dueDate) throw invalid("due_after_parent", "Hạn việc con không được sau hạn việc cha.", { parent_due_date: parent.dueDate });
  } else if (i.meeting) throw invalid("meeting_only", "Chỉ việc Họp có thông tin họp.");
  planStart = planStart ?? null;

  const id = newId();
  const [row] = await ctx.db
    .insert(wsTasks)
    .values({
      id, createdBy: me, updatedBy: me, name: i.name, kind: i.kind, listId, sectionId, parentId: parent?.id ?? null, rowTableId, rowId,
      humanOnly: i.human_only, approval: i.approval ?? null, sourceModule: i.source_module ?? null, sourceRef: i.source_ref ?? null, assignerId, assigneeId, priority: i.priority ?? null,
      dueDate, dueAt, planStart, planEnd, estimateMin: i.estimate_min ?? null, meeting: i.meeting ?? null,
    })
    .returning();
  if (watchers.length) await ctx.db.insert(wsTaskWatchers).values(watchers.map((userId) => ({ taskId: id, userId })));
  const changed = await recomputePrivacy(ctx.db, { ids: [id] });
  await applyFieldDefaults(ctx, row!);
  if (i.recurrence) {
    assertCanRecur(row!);
    await attachRecurrence({ db: ctx.db, actor: ctx.actor, requestId: ctx.requestId, audit: ctx.audit }, row!, i.recurrence);
    const [rr] = await ctx.db.select().from(wsTasks).where(and(systemScope(), eq(wsTasks.id, id))).limit(1);
    Object.assign(row!, rr);
  }
  if (i.tag_ids.length > 0) await attachTags(ctx, v, row!, i.tag_ids);
  await logHistory(ctx, id, [{ field: "create", old: null, new: { name: i.name, kind: i.kind, source_module: i.source_module ?? null } }]);
  ctx.audit({ type: "ws_task", id, details: { action: "create", kind: i.kind } });
  const made = { ...row!, isPrivate: changed.find((c) => c.id === id)?.isPrivate ?? row!.isPrivate };
  await emitTaskCreated(ctx, made, watchers);
  return made;
}

// ---- update -------------------------------------------------------------------------------------------------------------------------------------

export const UpdateInput = z.object({
  id: Uuid,
  version: z.coerce.number().int().min(1),
  name: z.string().trim().min(1).max(200).optional(),
  assignee_id: Uuid.nullable().optional(),
  assigner_id: Uuid.optional(),
  list_id: Uuid.nullable().optional(),
  section_id: Uuid.nullable().optional(),
  /** The attached Datahub row: both together; both `null` detaches. */
  row_table_id: Uuid.nullable().optional(),
  row_id: Uuid.nullable().optional(),
  priority: Priority.nullable().optional(),
  due_date: DateStr.nullable().optional(),
  due_time: TimeStr.nullable().optional(),
  plan_start: IsoTime.nullable().optional(),
  plan_end: IsoTime.nullable().optional(),
  estimate_min: z.number().int().min(5).max(60 * 999).refine((n) => n % 5 === 0, "Giờ dự kiến theo bước 5 phút.").nullable().optional(),
  meeting: MeetingInfo.nullable().optional(),
});
export type UpdateInputT = z.infer<typeof UpdateInput>;

/** Fields the receiver changes alone (design 4): status is separate, these are priority, planning time, estimate. */
const ASSIGNEE_FIELDS = new Set(["priority", "plan_start", "plan_end", "estimate_min"]);
/** Whether the person may change the priority of the task (the rule of `updateTask` below, written once: the matrix tells the screen before a drag). */
export const canSetPriority = (r: Rights): boolean => r.full || r.self || (r.isAssignee && ASSIGNEE_FIELDS.has("priority"));
/** Fields the receiver may fill only while the giver left them empty (Inbox sorting). */
const ASSIGNEE_IF_EMPTY = new Set(["list_id", "section_id", "due_date", "due_time", "row_table_id", "row_id"]);

export async function updateTask(ctx: Ctx, i: UpdateInputT): Promise<TaskRow> {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  const r = await rightsOf(ctx, v, t);
  const { id: _id, version, ...patch } = i;
  void _id;
  const keys = Object.keys(patch).filter((k) => (patch as Record<string, unknown>)[k] !== undefined);
  if (keys.length === 0) return t;
  // Who may change which field.
  const allowed = (k: string): boolean => {
    if (r.full || r.self) return true;
    if (r.isAssignee && ASSIGNEE_FIELDS.has(k)) return true;
    // A list manager who is the receiver still sorts tasks between the groups of their list (not a change of the task's content), never to another list.
    if (r.isAssignee && r.listRole === "manager" && k === "section_id" && t.listId !== null && (i.list_id === undefined || i.list_id === t.listId)) return true;
    if (r.isAssignee && ASSIGNEE_IF_EMPTY.has(k)) {
      if (k === "list_id") return t.listId === null;
      if (k === "section_id") return t.sectionId === null;
      if (k === "row_table_id" || k === "row_id") return t.rowId === null;
      return t.dueDate === null;
    }
    return false;
  };
  for (const k of keys) if (!allowed(k)) throw new AppError("forbidden", "Bạn không sửa được trường này của việc.", { reason: "field_forbidden", field: k });
  if (!isOpen(t.status) && keys.some((k) => k !== "name")) throw invalid("task_closed", "Việc đã đóng: mở lại trước khi sửa.");

  const set: Record<string, unknown> = {};
  if (i.name !== undefined) set.name = i.name;
  if (i.priority !== undefined) set.priority = i.priority;
  if (i.estimate_min !== undefined) set.estimateMin = i.estimate_min;
  if (i.meeting !== undefined) {
    if (t.kind !== "meeting") throw invalid("meeting_only", "Chỉ việc Họp có thông tin họp.");
    set.meeting = i.meeting;
  }

  // People.
  const parent = t.parentId ? await loadParent(ctx, t.parentId) : null;
  const newAssignee = i.assignee_id !== undefined ? i.assignee_id : t.assigneeId;
  const newAssigner = i.assigner_id !== undefined ? i.assigner_id : t.assignerId;
  if (i.assignee_id !== undefined) {
    if (i.assignee_id) await assertPeople(ctx, [i.assignee_id]);
    set.assigneeId = i.assignee_id;
  }
  if (i.assigner_id !== undefined) {
    await assertPeople(ctx, [i.assigner_id]);
    set.assignerId = i.assigner_id;
  }
  if (parent?.isPrivate && (newAssignee !== parent.assigneeId || newAssigner !== parent.assignerId)) throw invalid("private_parent_self_only", "Việc con của việc riêng tư chỉ giao cho chính chủ.");

  // List: a sub-task takes the list of its parent, so it cannot move alone.
  let listChanged = false;
  if (i.list_id !== undefined || i.section_id !== undefined) {
    if (t.parentId) throw invalid("subtask_follows_parent", "Việc con đi theo nơi chứa của việc cha: đổi ở việc cha.");
    const newList = i.list_id !== undefined ? i.list_id : t.listId;
    if (newList) {
      if (i.list_id !== undefined && i.list_id !== t.listId) await checkListForTask(ctx, v, newList, { assignerId: newAssigner, assigneeId: newAssignee });
      const sec = i.section_id !== undefined ? i.section_id : i.list_id !== undefined && i.list_id !== t.listId ? null : t.sectionId;
      if (sec) await checkSection(ctx.db, newList, sec);
      set.sectionId = sec;
    } else {
      if (i.section_id) throw invalid("section_invalid", "Nhóm thuộc về một list.");
      set.sectionId = null;
    }
    if (i.list_id !== undefined) {
      set.listId = i.list_id;
      listChanged = i.list_id !== t.listId;
    }
  } else if ((i.assignee_id !== undefined || i.assigner_id !== undefined) && t.listId) {
    // Moving a task of a personal list to someone else would break the "own tasks only" rule of that list.
    const [l] = (await ctx.db.execute(sql`SELECT kind FROM ws_lists WHERE /*scope:system*/ id = ${t.listId}::uuid`)).rows as { kind: string }[];
    if (l?.kind === "personal" && (newAssignee !== t.assignerId || newAssigner !== t.assignerId)) throw invalid("personal_list_self_only", "List cá nhân chỉ chứa việc bạn tự giao cho mình.");
  }

  // A receiver who is not the giver cannot drop the approval by moving the task to a list or section that does not need it (design module10 3.5):
  // the result they had before is pinned on the task itself (the history shows it).
  if (r.isAssignee && !r.isAssigner && (set.listId !== undefined || set.sectionId !== undefined)) {
    const next = { ...t, listId: (set.listId !== undefined ? set.listId : t.listId) as string | null, sectionId: (set.sectionId !== undefined ? set.sectionId : t.sectionId) as string | null };
    if ((await approvalOf(ctx.db, t)).value === "required" && (await approvalOf(ctx.db, next)).value === "none") set.approval = "required";
  }

  // The attached row (design 5.1): both fields together; the caller must see the row they attach; a sub-task follows its parent.
  let rowChanged = false;
  if (i.row_id !== undefined || i.row_table_id !== undefined) {
    if (i.row_id === undefined || i.row_table_id === undefined || (i.row_id === null) !== (i.row_table_id === null)) throw invalid("row_pair", "Dòng gắn gồm cả mã bảng và mã dòng.");
    if (t.parentId) throw invalid("subtask_follows_parent", "Việc con đi theo dòng gắn của việc cha: đổi ở việc cha.");
    rowChanged = i.row_id !== t.rowId || i.row_table_id !== t.rowTableId;
    if (rowChanged && i.row_id && i.row_table_id && (await ctx.access.requirePrincipal()).kind !== "system") await assertRowSeen(ctx, i.row_table_id, i.row_id);
    set.rowTableId = i.row_table_id;
    set.rowId = i.row_id;
  }

  // Times.
  const planStart = i.plan_start !== undefined ? (i.plan_start ? new Date(i.plan_start) : null) : t.planStart;
  const planEnd = i.plan_end !== undefined ? (i.plan_end ? new Date(i.plan_end) : null) : t.planEnd;
  if (i.plan_start !== undefined) set.planStart = planStart;
  if (i.plan_end !== undefined) set.planEnd = planEnd;
  if (planStart && planEnd && planEnd < planStart) throw invalid("plan_range", "Lịch làm kết thúc trước khi bắt đầu.");
  let dueDate = t.dueDate;
  let dueAt = t.dueAt;
  if (t.kind === "meeting") {
    if (i.due_date !== undefined || i.due_time !== undefined) throw invalid("meeting_due_derived", "Hạn của Họp tính từ giờ kết thúc, không đặt riêng.");
    if (i.plan_start === null) throw invalid("meeting_start_required", "Họp phải có giờ bắt đầu.");
    if (planStart && planEnd && planEnd <= planStart) throw invalid("plan_range", "Giờ kết thúc phải sau giờ bắt đầu.");
    if (i.plan_start !== undefined || i.plan_end !== undefined) ({ dueAt, dueDate } = meetingDue(planStart!, planEnd));
  } else if (i.due_date !== undefined || i.due_time !== undefined) {
    if (i.due_date === null) {
      dueDate = null;
      dueAt = null;
    } else {
      const date = i.due_date ?? t.dueDate;
      if (!date) throw invalid("due_time_without_date", "Có giờ hạn thì phải có ngày hạn.");
      dueDate = date;
      const time = i.due_time !== undefined ? i.due_time : i.due_date !== undefined ? null : t.dueAt ? hhmm(t.dueAt) : null;
      dueAt = dueAtOf(date, time);
    }
  }
  if (dueDate !== t.dueDate || dueAt?.getTime() !== t.dueAt?.getTime()) {
    set.dueDate = dueDate;
    set.dueAt = dueAt;
    if (t.dueDate && dueDate && dueDate > t.dueDate) set.dueChangeCount = t.dueChangeCount + 1;
  }
  if (dueDate && parent?.dueDate && dueDate > parent.dueDate) throw invalid("due_after_parent", "Hạn việc con không được sau hạn việc cha.", { parent_due_date: parent.dueDate });
  if (dueDate && !t.parentId) {
    const [c] = (await ctx.db.execute(sql`SELECT max(due_date)::text AS d FROM ws_tasks WHERE /*scope:system*/ parent_id = ${t.id}::uuid AND deleted_at IS NULL`)).rows as { d: string | null }[];
    if (c?.d && c.d > dueDate) throw invalid("due_before_child", "Có việc con hạn sau hạn mới của việc cha.", { child_due_date: c.d });
  }

  if (Object.keys(set).length === 0) return t;
  // The optimistic update; the where narrows it to the tasks the caller sees (point lookup).
  const upd = (await versionedUpdate(ctx.db, wsTasks, {
    id: t.id, expectedVersion: version, set, actor: toActorRef(ctx.actor),
    where: sql`${wsTasks.id} IN (${taskVisibleSql(v, { ids: [t.id] })})`,
  })) as unknown as TaskRow;

  // The list of a parent carries over to its sub-tasks; privacy follows every change of people or list.
  let touched = [t.id];
  let kidIds: string[] = [];
  if (listChanged || rowChanged) {
    const kids = await ctx.db.execute(sql`UPDATE ws_tasks SET ${listChanged ? sql`list_id = ${i.list_id ?? null}, section_id = ${(set.sectionId as string | null | undefined) ?? null},` : sql``}
      ${rowChanged ? sql`row_table_id = ${i.row_table_id ?? null}, row_id = ${i.row_id ?? null},` : sql``} updated_at = now(), updated_by = ${ctx.actor.userId}::uuid, version = version + 1
      WHERE /*scope:system*/ parent_id = ${t.id}::uuid AND deleted_at IS NULL RETURNING id`);
    kidIds = (kids.rows as { id: string }[]).map((x) => x.id);
    touched = [t.id, ...kidIds];
  }
  const flipped = listChanged || rowChanged || i.assignee_id !== undefined || i.assigner_id !== undefined ? await recomputePrivacy(ctx.db, { ids: touched }) : [];
  const [fresh] = await ctx.db.select().from(wsTasks).where(and(eq(wsTasks.id, t.id), sql`${wsTasks.id} IN (${taskVisibleSql(v, { ids: [t.id] })})`)).limit(1);
  const after = fresh ?? upd;
  const changes = diff(t, after, TRACKED);
  await logHistory(ctx, t.id, changes);
  ctx.audit({ type: "ws_task", id: t.id, details: { action: "update", fields: keys } });
  await emitTaskUpdated(ctx, after, changes);
  // The sub-tasks followed their parent to the new list (and may have changed privacy with it): each one is a changed task for the consumers.
  if (kidIds.length > 0) {
    const kids = await ctx.db.select().from(wsTasks).where(and(systemScope(), inArray(wsTasks.id, kidIds)));
    for (const k of kids) {
      const kc: Change[] = [];
      if (listChanged) kc.push({ field: "list_id", old: t.listId, new: k.listId }, { field: "section_id", old: t.sectionId, new: k.sectionId });
      if (rowChanged) kc.push({ field: "row_table_id", old: t.rowTableId, new: k.rowTableId }, { field: "row_id", old: t.rowId, new: k.rowId });
      const f = flipped.find((x) => x.id === k.id);
      if (f) kc.push({ field: "is_private", old: !f.isPrivate, new: f.isPrivate });
      await emitTaskUpdated(ctx, k, kc);
    }
  }
  return after;
}

const hhmm = (d: Date): string => new Date(d.getTime() + VN_OFFSET_MS).toISOString().slice(11, 16);

async function loadParent(ctx: Ctx, id: string): Promise<TaskRow | null> {
  const [p] = await ctx.db.select().from(wsTasks).where(and(systemScope(), eq(wsTasks.id, id), isNull(wsTasks.deletedAt))).limit(1);
  return p ?? null;
}

// ---- status -------------------------------------------------------------------------------------------------------------------------------------

const hist = (ctx: Ctx) => (toActorRef(ctx.actor));

/**
 * The one writer of a status change. A task that leaves `review`, or loses its current approver, drops the configured approvers still to come (design 3.9): the next
 * "Báo xong" takes a fresh snapshot from approver #1.
 */
export async function applyStatus(ctx: Ctx, v: Viewer, t: TaskRow, version: number | undefined, set: Record<string, unknown>, o: { reason?: string } = {}): Promise<TaskRow> {
  if (((set.status !== undefined && set.status !== "review") || set.currentApproverId === null) && set.pendingApproverIds === undefined) set = { ...set, pendingApproverIds: [] };
  const upd = (await versionedUpdate(ctx.db, wsTasks, {
    id: t.id, expectedVersion: version ?? t.version, set, actor: hist(ctx), where: sql`${wsTasks.id} IN (${taskVisibleSql(v, { ids: [t.id] })})`,
  })) as unknown as TaskRow;
  await logHistory(ctx, t.id, diff(t, upd, TRACKED));
  ctx.audit({ type: "ws_task", id: t.id, details: { action: "status", from: t.status, to: upd.status } });
  await emitTaskStatus(ctx, upd, t.status, o.reason);
  return upd;
}

/**
 * Who reopens a closed task: the giver (the receiver for Không làm). One exception (Opus 10/12, câu 22 của 10E): the person an onboarding task is for
 * un-ticks it themselves, as in Module 9; only tasks made by the onboarding plan (`source_module = onboarding`) and only by their receiver.
 */
export const canReopen = (t: Pick<TaskRow, "status" | "sourceModule">, r: Pick<Rights, "full" | "isAssignee">): boolean =>
  t.status === "wont_do" ? r.isAssignee : r.full || (t.sourceModule === "onboarding" && r.isAssignee);

export type StatusAction = "set" | "complete" | "cancel" | "wont_do" | "reopen" | "skip";

export async function changeStatus(
  ctx: Ctx,
  i: { id: string; version?: number; byForm?: boolean; action: StatusAction; status?: "todo" | "doing"; reason?: string; children?: "complete" | "keep"; recurrence?: "continue" | "stop"; fields?: Record<string, unknown> },
): Promise<TaskRow> {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  assertHumanAllowed(ctx.actor, t);
  const r = await rightsOf(ctx, v, t);
  const open = isOpen(t.status);
  const deny = (m: string) => new AppError("forbidden", m);
  switch (i.action) {
    case "set": {
      if (!r.isAssignee && !r.full) throw deny("Chỉ người nhận hoặc người giao đổi được trạng thái.");
      if (!open) throw invalid("task_closed", "Việc đã đóng: mở lại trước.");
      if (t.status === "review") throw invalid("in_review", "Việc đang Chờ duyệt: người duyệt Duyệt hoặc Trả lại.");
      return applyStatus(ctx, v, t, i.version, { status: i.status });
    }
    case "complete": {
      // Tick is "done": in 10A1 no task needs approval, so it goes straight to `done` (10B adds `review`).
      if (!r.isAssignee) throw deny("Chỉ người nhận tick xong được.");
      if (!open) throw invalid("task_closed", "Việc đã đóng.");
      // An onboarding task with a form is done by handing in the form (design 5.2): a tick is refused and says which form to open.
      if (!i.byForm) {
        const form = await formOfTask(ctx.db, t);
        if (form) throw new AppError("conflict", `Việc này có form "${form.name}": mở form và nộp phiếu thì việc tự Xong.`, { reason: "form_required", form_id: form.id, form_code: form.code, form_name: form.name });
      }
      if (t.status === "review") throw invalid("already_review", "Việc đã báo xong, đang Chờ duyệt.");
      const kids = (await ctx.db.execute(sql`SELECT id FROM ws_tasks WHERE /*scope:system*/ parent_id = ${t.id}::uuid AND deleted_at IS NULL AND status IN ('todo', 'doing', 'review')`)).rows as { id: string }[];
      if (kids.length > 0 && !i.children) throw new AppError("conflict", `Còn ${kids.length} việc con đang mở.`, { reason: "open_children", open_children: kids.length });
      // "Báo xong": the Result fields given now are saved, then every required Result field must have a value (design 3.3).
      if (i.fields && Object.keys(i.fields).length > 0) await setTaskFields(ctx, v, t, r, i.fields);
      await assertRequiredFilled(ctx, t, "result");
      if (kids.length > 0 && i.children === "complete") {
        const closed = await ctx.db
          .update(wsTasks)
          .set({ status: "done", completedAt: new Date(), pendingApproverIds: [], updatedAt: new Date(), updatedBy: ctx.actor.userId, version: sql`${wsTasks.version} + 1` })
          .where(and(systemScope(), inArray(wsTasks.id, kids.map((k) => k.id))))
          .returning();
        for (const k of closed) {
          await logHistory(ctx, k.id, [{ field: "status", old: "open", new: "done" }]);
          await emitTaskStatus(ctx, k, "open");
        }
      }
      const ap = await approvalOf(ctx.db, t);
      if (ap.value === "required") {
        const first = await approverOf(ctx.db, t);
        const upd = await applyStatus(ctx, v, t, i.version, { status: "review", currentApproverId: first.id, pendingApproverIds: await approvalChainOf(ctx.db, t, first.id) });
        await addStep(ctx, t.id, (await currentRound(ctx.db, t.id)) + 1, "submit", first.id, null);
        return upd;
      }
      const now = new Date();
      const upd = await applyStatus(ctx, v, t, i.version, { status: "done", completedAt: now });
      if (upd.recurrenceId) await generateNext(ctx, upd, now);
      return upd;
    }
    case "cancel": {
      if (!r.full) throw deny("Chỉ người giao (hoặc người quản lý) huỷ được việc.");
      if (!open) throw invalid("task_closed", "Việc đã đóng.");
      const chain = t.recurrenceId ? await activeChain(ctx.db, t.recurrenceId) : false;
      if (chain && !i.recurrence) throw new AppError("conflict", "Việc này lặp: tiếp tục chuỗi hay dừng?", { reason: "recurrence_choice" });
      const upd = await applyStatus(ctx, v, t, i.version, { status: "cancelled", cancelReason: i.reason, currentApproverId: null });
      if (chain && i.recurrence === "continue") await generateNext(ctx, upd, new Date());
      if (chain && i.recurrence === "stop") await endRecurrence(ctx, t.recurrenceId!, "cancelled");
      return upd;
    }
    case "skip": {
      if (!t.recurrenceId) throw invalid("not_recurring", "Việc này không lặp.");
      if (!r.full && !r.isAssignee && !r.self) throw deny("Chỉ người nhận hoặc người giao bỏ qua được một lần lặp.");
      if (!open) throw invalid("task_closed", "Việc đã đóng.");
      const upd = await applyStatus(ctx, v, t, i.version, { status: "cancelled", cancelReason: "Bỏ qua một lần", currentApproverId: null });
      await generateNext(ctx, upd, new Date());
      return upd;
    }
    case "wont_do": {
      if (!r.self) throw deny("Chỉ việc tự giao mới chuyển sang Không làm.");
      if (!open) throw invalid("task_closed", "Việc đã đóng.");
      const upd = await applyStatus(ctx, v, t, i.version, { status: "wont_do", completedAt: new Date() });
      if (upd.recurrenceId) await generateNext(ctx, upd, new Date());
      return upd;
    }
    case "reopen": {
      if (open) throw invalid("task_open", "Việc chưa đóng.");
      if (!canReopen(t, r)) throw deny(t.status === "wont_do" ? "Chỉ người nhận mở lại việc Không làm." : "Chỉ người giao mở lại được việc.");
      return applyStatus(ctx, v, t, i.version, { status: "doing", completedAt: null, cancelReason: null, currentApproverId: null });
    }
  }
}

// ---- followers ----------------------------------------------------------------------------------------------------------------------------------

export async function addWatcher(ctx: Ctx, i: { id: string; user_id: string }): Promise<{ watchers: string[]; is_private: boolean }> {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  const r = await rightsOf(ctx, v, t);
  const self = i.user_id === v.userId;
  // Anyone who sees the task follows it themselves; adding another person: the receiver or someone who edits the task.
  if (!self && !r.full && !r.isAssignee) throw new AppError("forbidden", "Bạn không thêm người theo dõi được.");
  if (!isOpen(t.status)) throw invalid("task_closed", "Việc đã đóng.");
  if (!self) await assertPeople(ctx, [i.user_id]);
  return insertWatcher(ctx, t, i.user_id, await watcherIds(ctx.db, t.id), {});
}

/**
 * The core of adding one follower (history, privacy, audit, the task-updated event), used by `addWatcher` and by a comment that names a person who is not in the task (`quiet`: no task-updated
 * notification, the comment's own notification is the only one the person gets). The caller has checked who may add whom. Already following: nothing changes; 20 followers: `too_many_watchers`.
 */
export async function insertWatcher(ctx: Ctx, t: TaskRow, userId: string, cur: string[], opts: { quiet?: boolean }): Promise<{ watchers: string[]; is_private: boolean }> {
  if (cur.includes(userId)) return { watchers: cur, is_private: t.isPrivate };
  if (cur.length >= MAX_WATCHERS) throw invalid("too_many_watchers", `Tối đa ${MAX_WATCHERS} người theo dõi.`);
  await ctx.db.insert(wsTaskWatchers).values({ taskId: t.id, userId });
  const next = [...cur, userId];
  const changed = await recomputePrivacy(ctx.db, { ids: [t.id] });
  const wchanges = [{ field: "watchers", old: cur, new: next }, ...changed.map((c) => ({ field: "is_private", old: t.isPrivate, new: c.isPrivate }))];
  await logHistory(ctx, t.id, wchanges);
  ctx.audit({ type: "ws_task", id: t.id, details: { action: "watcher_add" } });
  if (!opts.quiet) await emitTaskUpdated(ctx, { ...t, isPrivate: changed[0]?.isPrivate ?? t.isPrivate }, wchanges);
  return { watchers: next, is_private: changed[0]?.isPrivate ?? t.isPrivate };
}

export async function removeWatcher(ctx: Ctx, i: { id: string; user_id: string }): Promise<{ watchers: string[]; is_private: boolean }> {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  const r = await rightsOf(ctx, v, t);
  if (i.user_id !== v.userId && !r.full) throw new AppError("forbidden", "Bạn không bỏ người theo dõi được.");
  const cur = await watcherIds(ctx.db, t.id);
  if (!cur.includes(i.user_id)) return { watchers: cur, is_private: t.isPrivate };
  await ctx.db.execute(sql`DELETE FROM ws_task_watchers WHERE /*scope:system*/ task_id = ${t.id}::uuid AND user_id = ${i.user_id}::uuid`);
  const next = cur.filter((x) => x !== i.user_id);
  const changed = await recomputePrivacy(ctx.db, { ids: [t.id] });
  const wchanges = [{ field: "watchers", old: cur, new: next }, ...changed.map((c) => ({ field: "is_private", old: t.isPrivate, new: c.isPrivate }))];
  await logHistory(ctx, t.id, wchanges);
  ctx.audit({ type: "ws_task", id: t.id, details: { action: "watcher_remove" } });
  await emitTaskUpdated(ctx, { ...t, isPrivate: changed[0]?.isPrivate ?? t.isPrivate }, wchanges);
  return { watchers: next, is_private: changed[0]?.isPrivate ?? t.isPrivate };
}

export async function watcherIds(db: Executor, taskId: string): Promise<string[]> {
  const r = await db.execute(sql`SELECT user_id FROM ws_task_watchers WHERE /*scope:system*/ task_id = ${taskId}::uuid ORDER BY created_at, user_id`);
  return (r.rows as { user_id: string }[]).map((x) => x.user_id);
}

// ---- Description and Result ---------------------------------------------------------------------------------------------------------------------

export const REGIONS = ["description", "result"] as const;

/**
 * Saves the Description or the Result. Who: Description = the giver's side (edits every field); Result = the receiver, the followers and the giver's side
 * (design 3 and 4). The audit log gets the region and the version, never the text (design 3.8).
 */
export async function setContent(ctx: Ctx, i: { id: string; region: (typeof REGIONS)[number]; text: string; json?: unknown; version?: number; restoredFrom?: string }): Promise<{ region: string; version: number }> {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  const r = await rightsOf(ctx, v, t);
  const ok = i.region === "description" ? r.full || r.self : r.full || r.isAssignee || r.isWatcher || r.self;
  if (!ok) throw new AppError("forbidden", "Bạn không sửa được phần này của việc.", { reason: "field_forbidden", field: i.region });
  const [cur] = (await ctx.db.execute(sql`SELECT version, content FROM ws_task_contents WHERE /*scope:system*/ task_id = ${t.id}::uuid AND region = ${i.region}`)).rows as { version: number; content: unknown }[];
  if (cur && i.version !== undefined && i.version !== cur.version) throw new AppError("conflict", undefined, { current_version: cur.version, sent_version: i.version });
  const next = (cur?.version ?? 0) + 1;
  if (cur) {
    await ctx.db.execute(sql`UPDATE ws_task_contents SET content = ${JSON.stringify(i.json ?? null)}::jsonb, text = ${i.text}, version = ${next}, updated_at = now(), updated_by = ${ctx.actor.userId}::uuid
      WHERE /*scope:system*/ task_id = ${t.id}::uuid AND region = ${i.region}`);
  } else {
    await ctx.db.insert(wsTaskContents).values({ taskId: t.id, region: i.region, content: i.json ?? null, text: i.text, version: next, updatedBy: ctx.actor.userId });
  }
  await recordVersion(ctx.db, { objectType: "task", objectId: t.id, region: i.region, content: i.json ?? null, text: i.text, version: next, userId: ctx.actor.userId, restoredFrom: i.restoredFrom });
  await logHistory(ctx, t.id, [{ field: `content:${i.region}`, old: { version: cur?.version ?? 0 }, new: { version: next } }]);
  ctx.audit({ type: "ws_task", id: t.id, details: { action: i.restoredFrom ? "content_restore" : "content", region: i.region, version: next } });
  await emitTaskUpdated(ctx, t, [{ field: `content:${i.region}`, old: { version: cur?.version ?? 0 }, new: { version: next } }]);
  await notifyContentMentions(ctx, { type: "task", id: t.id, region: i.region, before: cur?.content ?? null, after: i.json ?? null });
  return { region: i.region, version: next };
}

/**
 * Puts a comment anchor mark into the saved content of a region for a comment written by ANY viewer (design module10 6; the caller has checked they see the task). `apply`
 * returns the document with the mark (the words are the same). The content's version goes up by one so that an editor still holding the old version is asked to reload, but no
 * version of the history is recorded and the audit log is not written (the comment is). Another version than `version`: `conflict`.
 */
export async function addContentAnchor(ctx: Ctx, taskId: string, region: (typeof REGIONS)[number], version: number, apply: (doc: unknown) => unknown): Promise<void> {
  const [cur] = (await ctx.db.execute(sql`SELECT version, content FROM ws_task_contents WHERE /*scope:system*/ task_id = ${taskId}::uuid AND region = ${region} FOR UPDATE`)).rows as { version: number; content: unknown }[];
  if (!cur) throw new AppError("validation_error", "Vùng này chưa có nội dung để bình luận.", { reason: "anchor_range_invalid" });
  if (cur.version !== version) throw new AppError("conflict", undefined, { current_version: cur.version, sent_version: version });
  const next = apply(cur.content);
  await ctx.db.execute(sql`UPDATE ws_task_contents SET content = ${JSON.stringify(next)}::jsonb, version = version + 1 WHERE /*scope:system*/ task_id = ${taskId}::uuid AND region = ${region}`);
}
