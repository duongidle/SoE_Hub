import { sql } from "drizzle-orm";
import { z } from "zod";
import { enqueueOutbox, type Executor } from "@soe/db";
import { toActorRef, type Actor } from "@soe/shared";
import type { Db } from "@soe/db";
import type { EventDef } from "../../core/events";
import type { Audience } from "../../core/events";
import { rowAudience } from "../datahub/access";
import type { TaskRow } from "./tasks";

/**
 * Events of Workhub (design module10 5, 10). One event per command and per task it changes, written to the outbox in the SAME transaction as the
 * command. The payload carries the whole picture of the task AFTER the change (people, place, deadline, status, privacy), so that the consumers
 * (10B notifications and deadline reminders, 10C live refresh, 10D the "next task" column of a Datahub row by `row_table_id` + `row_id`) never
 * read the task again. A consumer must skip `is_private` tasks: nobody but the owner may be told about them.
 *
 * They are written with `enqueueOutbox` and not with `ctx.emit` because `createTask` runs inside the commands of OTHER modules (design 5.6), whose
 * `emits` list cannot name Workhub events.
 */
const Id = z.uuid();
const Change = z.object({ field: z.string(), old: z.unknown(), new: z.unknown() });

export const CommentEvent = z.object({
  comment_id: Id,
  object_type: z.enum(["task", "list", "row"]),
  object_id: Id,
  table_id: Id.nullable(),
  object_label: z.string(),
  link: z.string(),
  state: z.enum(["created", "updated", "deleted"]),
  author_id: Id,
  parent_id: Id.nullable(),
  /** The author of the comment answered (not already named), told as a reply. */
  reply_to_id: Id.nullable(),
  /** The people named (on an edit: only the ones newly named). */
  mention_ids: z.array(Id),
  /** Task: giver, receiver, followers; list: its managers; row: nobody. Never holds the author, the named or the answered. */
  audience_ids: z.array(Id),
  excerpt: z.string(),
  is_private: z.boolean(),
});

/** People newly named with "@" in a Description, a Result or the note of a list (design module10 3.2, 7). Carries ids and the object's name, never the text. */
export const ContentMentionEvent = z.object({
  object_type: z.enum(["task", "list"]),
  object_id: Id,
  region: z.enum(["description", "result", "note"]),
  object_label: z.string(),
  link: z.string(),
  author_id: Id,
  mention_ids: z.array(Id),
  is_private: z.boolean(),
});

export const TaskEventBase = z.object({
  task_id: Id,
  name: z.string(),
  kind: z.string(),
  status: z.string(),
  parent_id: Id.nullable(),
  list_id: Id.nullable(),
  section_id: Id.nullable(),
  row_table_id: Id.nullable(),
  row_id: Id.nullable(),
  assigner_id: Id,
  assignee_id: Id.nullable(),
  current_approver_id: Id.nullable(),
  watcher_ids: z.array(Id),
  priority: z.string().nullable(),
  due_date: z.string().nullable(),
  due_at: z.string().nullable(),
  is_private: z.boolean(),
  version: z.number().int(),
  /** Who did it (null for the system). */
  actor_id: Id.nullable(),
});
export type TaskEventBaseT = z.infer<typeof TaskEventBase>;

const ListChange = ["created", "updated", "status_changed", "kind_changed", "deleted", "restored", "members_changed", "permissions_changed", "sections_changed", "documents_changed"] as const;

/** People who may see a task, for the SSE signal (design module1 10: only those who may see the object). A private task: its owner. */
async function taskAudience(p: TaskEventBaseT, db: Db): Promise<Audience | null> {
  if (p.is_private) return { users: [p.assigner_id] };
  const users = new Set<string>([p.assigner_id, ...p.watcher_ids]);
  if (p.assignee_id) users.add(p.assignee_id);
  if (p.current_approver_id) users.add(p.current_approver_id);
  const people = [p.assigner_id, p.assignee_id].filter((x): x is string => !!x);
  // Leader and Manager of the giver and the receiver see their tasks (design 4, rule 5).
  const chain = await db.execute(sql`SELECT leader_id, manager_id FROM org_memberships WHERE /*scope:system*/ user_id = ANY(${`{${people.join(",")}}`}::uuid[]) AND valid_to IS NULL`);
  for (const r of chain.rows as { leader_id: string | null; manager_id: string | null }[]) {
    if (r.leader_id) users.add(r.leader_id);
    if (r.manager_id) users.add(r.manager_id);
  }
  if (p.list_id) {
    const ms = await db.execute(sql`SELECT m.user_id FROM ws_list_members m WHERE /*scope:system*/ m.list_id = ${p.list_id}::uuid
      AND (m.role = 'manager' OR NOT EXISTS (SELECT 1 FROM ws_list_permissions x WHERE x.list_id = m.list_id AND x.role = m.role AND x.permission = 'see_others' AND NOT x.allowed))`);
    for (const r of ms.rows as { user_id: string }[]) users.add(r.user_id);
  }
  return { users: [...users] };
}

/** Who sees the object a comment is on (design module1 10: only those who may see the object): the audience of the task, the list, or the row. A private task: its owner. */
async function commentAudience(p: z.infer<typeof CommentEvent>, db: Db): Promise<Audience | null> {
  if (p.object_type === "row") return p.table_id ? { users: await rowAudience(db, p.table_id, [p.object_id]) } : null;
  if (p.object_type === "list") {
    const [l] = (await db.execute(sql`SELECT owner_id, kind, tree_id FROM ws_lists WHERE /*scope:system*/ id = ${p.object_id}::uuid`)).rows as { owner_id: string; kind: string; tree_id: string | null }[];
    if (!l) return null;
    const users = new Set<string>([l.owner_id]);
    if (l.kind === "team") {
      for (const r of (await db.execute(sql`SELECT user_id FROM ws_list_members WHERE /*scope:system*/ list_id = ${p.object_id}::uuid`)).rows as { user_id: string }[]) users.add(r.user_id);
      if (l.tree_id) users.add(l.tree_id);
    }
    return { users: [...users] };
  }
  const [t] = (await db.execute(sql`SELECT assigner_id, assignee_id, current_approver_id, list_id, is_private FROM ws_tasks WHERE /*scope:system*/ id = ${p.object_id}::uuid`)).rows as {
    assigner_id: string; assignee_id: string | null; current_approver_id: string | null; list_id: string | null; is_private: boolean;
  }[];
  if (!t) return null;
  const watchers = (await db.execute(sql`SELECT user_id FROM ws_task_watchers WHERE /*scope:system*/ task_id = ${p.object_id}::uuid`)).rows as { user_id: string }[];
  return taskAudience({ ...t, watcher_ids: watchers.map((w) => w.user_id) } as TaskEventBaseT, db);
}

export const workspaceEvents: EventDef[] = [
  {
    name: "ws.task.created",
    version: 1,
    description: "Một việc mới được tạo (kể cả việc con, Họp, việc do module khác tạo qua `createTask`).",
    schema: TaskEventBase.extend({ plan_start: z.string().nullable(), source_module: z.string().nullable(), source_ref: z.string().nullable(), recurrence_id: Id.nullable(), recurrence_seq: z.number().int().nullable() }),
    audience: taskAudience,
  },
  {
    name: "ws.task.updated",
    version: 1,
    description: "Một việc đổi trường (tên, người, list, nhóm, hạn, ưu tiên, giờ, người theo dõi, nội dung, riêng tư). `changes` là danh sách trường đổi kèm giá trị cũ và mới; nội dung Mô tả/Kết quả chỉ ghi tên vùng.",
    schema: TaskEventBase.extend({ changed: z.array(z.string()), changes: z.array(Change) }),
    audience: taskAudience,
  },
  {
    name: "ws.task.status_changed",
    version: 1,
    description: "Trạng thái của một việc đổi (Cần làm, Đang làm, Xong, Huỷ, Không làm, mở lại). Việc con đóng cùng việc cha có sự kiện riêng.",
    schema: TaskEventBase.extend({ from: z.string(), to: z.string(), reason: z.string().nullable() }),
    audience: taskAudience,
  },
  {
    name: "ws.task.due_request",
    version: 1,
    description: "Yêu cầu dời hạn của người nhận: requested (mới xin), accepted, rejected (kèm `decision_note`), withdrawn. Việc riêng tư không có yêu cầu dời hạn.",
    schema: z.object({
      request_id: Id, task_id: Id, name: z.string(), state: z.enum(["requested", "accepted", "rejected", "withdrawn"]), requested_by: Id, assigner_id: Id, assignee_id: Id.nullable(),
      old_due_date: z.string().nullable(), new_due_date: z.string(), reason: z.string(), decision_note: z.string().nullable(), due_change_count: z.number().int(), is_private: z.boolean(), actor_id: Id.nullable(),
    }),
    audience: async (p: { assigner_id: string; assignee_id: string | null; is_private: boolean }) => ({ users: [p.assigner_id, ...(p.assignee_id ? [p.assignee_id] : [])] }),
  },
  {
    name: "ws.list.changed",
    version: 1,
    description: "Một list đổi (tạo, sửa, trạng thái, loại, xoá mềm, khôi phục, đội ngũ, công tắc quyền, nhóm công việc).",
    schema: z.object({
      list_id: Id, tree_id: Id.nullable(), owner_id: Id, kind: z.string(), name: z.string(), change: z.enum(ListChange), actor_id: Id.nullable(),
      /** For `members_changed` by one person: who, what happened to them, and their role after it. */
      member_id: Id.nullable(), member_op: z.enum(["added", "role_changed", "removed"]).nullable(), member_role: z.string().nullable(),
    }),
    audience: async (p: { list_id: string; owner_id: string; kind: string; tree_id: string | null }, db: Db) => {
      const users = new Set<string>([p.owner_id]);
      if (p.kind === "team") {
        const ms = await db.execute(sql`SELECT user_id FROM ws_list_members WHERE /*scope:system*/ list_id = ${p.list_id}::uuid`);
        for (const r of ms.rows as { user_id: string }[]) users.add(r.user_id);
        if (p.tree_id) users.add(p.tree_id);
      }
      return { users: [...users] };
    },
  },
  {
    name: "ws.comment.changed",
    version: 1,
    description: "Một bình luận được viết, sửa hoặc xoá (việc, list hoặc dòng Datahub). Mang người cần báo; nội dung chỉ là đoạn trích. Tín hiệu SSE tới những người xem được đối tượng, để ngăn đang mở tải lại luồng bình luận.",
    schema: CommentEvent,
    audience: commentAudience,
  },
  {
    name: "ws.content.mention",
    version: 1,
    description: "Có người mới được nhắc tên (@) trong Mô tả, Kết quả của một việc hoặc ghi chú của một list (so với bản lưu trước). Chỉ mang người cần báo, không mang nội dung. Chỉ để thông báo, không có tín hiệu SSE.",
    schema: ContentMentionEvent,
    audience: () => null,
  },
  {
    name: "ws.next_task.refill",
    version: 1,
    description: "Một bảng Datahub vừa có cột Việc tiếp theo hoặc Hạn việc tiếp theo: worker điền giá trị từ các việc đã gắn dòng. Chỉ để worker nghe, không có tín hiệu SSE.",
    schema: z.object({ table_id: Id }),
    audience: () => null,
  },
  {
    name: "ws.folder.changed",
    version: 1,
    description: "Một thư mục đổi (tạo, sửa, xoá, sắp xếp, đổi list bên trong). Thư mục riêng chỉ báo chủ.",
    schema: z.object({ scope: z.enum(["shared", "personal"]), tree_id: Id.nullable(), owner_id: Id.nullable(), folder_id: Id.nullable(), change: z.string(), actor_id: Id.nullable() }),
    audience: async (p: { scope: string; owner_id: string | null; tree_id: string | null }, db: Db) => {
      if (p.scope === "personal") return p.owner_id ? { users: [p.owner_id] } : null;
      if (!p.tree_id) return null;
      const r = await db.execute(sql`SELECT user_id FROM org_memberships WHERE /*scope:system*/ manager_id = ${p.tree_id}::uuid AND valid_to IS NULL`);
      return { users: [p.tree_id, ...(r.rows as { user_id: string }[]).map((x) => x.user_id)] };
    },
  },
  {
    name: "ws.calendar.changed",
    version: 1,
    description: "Lịch Google của một người đổi trong bộ đệm (SoE ghi, hoặc đồng bộ lại thấy khác). Tín hiệu chỉ báo màn Lịch và Lịch của Workhub của người đó tải lại; không mang dữ liệu sự kiện.",
    schema: z.object({ user_id: Id }),
    audience: (p: { user_id: string }) => ({ users: [p.user_id] }),
    coalesce: true,
  },
  {
    name: "ws.calendar.sync_requested",
    version: 1,
    description: "Một người mở màn Lịch mà lần đồng bộ lịch Google của họ đã cũ hơn khoảng 1 phút: worker đọc lại lịch của người đó ở nền (10U). Không có người nhận tín hiệu; khi đồng bộ thấy khác thì worker phát ws.calendar.changed.",
    schema: z.object({ user_id: Id }),
    coalesce: true,
  },
  {
    name: "ws.gcal.auto_requested",
    version: 1,
    description: "Một người bật \"Đồng bộ Workhub vào Google Calendar\" (10V): worker ghi các việc đủ điều kiện của họ vào Google Calendar theo lô; `after` là mã việc cuối của lô trước (lô kế tiếp do chính worker xếp). Không có người nhận tín hiệu.",
    schema: z.object({ user_id: Id, after: Id.nullable() }),
  },
  {
    name: "ws.gcal.auto_off",
    version: 1,
    description: "Một người tắt \"Đồng bộ Workhub vào Google Calendar\" và chọn \"Gỡ các việc đã tự ghi\" (10V): worker xoá các sự kiện tự ghi của họ trên Google theo lô (không đụng việc ghi tay). Không có người nhận tín hiệu.",
    schema: z.object({ user_id: Id }),
  },
];

const defOf = (name: string): EventDef => workspaceEvents.find((e) => e.name === name)!;

interface EmitCtx {
  db: Executor;
  actor: Actor;
  requestId: string | null;
}

async function write(ctx: EmitCtx, name: string, aggregateType: string, aggregateId: string, payload: Record<string, unknown>): Promise<void> {
  const def = defOf(name);
  await enqueueOutbox(ctx.db, { event: name, eventVersion: def.version, aggregateType, aggregateId, payload: def.schema.parse(payload) as Record<string, unknown>, actor: toActorRef(ctx.actor), requestId: ctx.requestId, coalesce: def.coalesce });
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/** The state of a task after a change, as the shared part of every task event. `watchers` is read again when not given (one cheap lookup). */
export async function taskEventBase(ctx: EmitCtx, t: TaskRow, watchers?: string[]): Promise<TaskEventBaseT> {
  const w = watchers ?? ((await ctx.db.execute(sql`SELECT user_id FROM ws_task_watchers WHERE /*scope:system*/ task_id = ${t.id}::uuid ORDER BY created_at, user_id`)).rows as { user_id: string }[]).map((x) => x.user_id);
  return {
    task_id: t.id, name: t.name, kind: t.kind, status: t.status, parent_id: t.parentId, list_id: t.listId, section_id: t.sectionId, row_table_id: t.rowTableId, row_id: t.rowId,
    assigner_id: t.assignerId, assignee_id: t.assigneeId, current_approver_id: t.currentApproverId, watcher_ids: w, priority: t.priority, due_date: t.dueDate, due_at: iso(t.dueAt),
    is_private: t.isPrivate, version: t.version, actor_id: ctx.actor.userId,
  };
}

export async function emitTaskCreated(ctx: EmitCtx, t: TaskRow, watchers: string[]): Promise<void> {
  await write(ctx, "ws.task.created", "ws_task", t.id, { ...(await taskEventBase(ctx, t, watchers)), plan_start: iso(t.planStart), source_module: t.sourceModule, source_ref: t.sourceRef, recurrence_id: t.recurrenceId, recurrence_seq: t.recurrenceSeq });
}

export async function emitTaskUpdated(ctx: EmitCtx, t: TaskRow, changes: { field: string; old: unknown; new: unknown }[]): Promise<void> {
  if (changes.length === 0) return;
  await write(ctx, "ws.task.updated", "ws_task", t.id, { ...(await taskEventBase(ctx, t)), changed: changes.map((c) => c.field), changes: changes.map((c) => ({ field: c.field, old: c.old ?? null, new: c.new ?? null })) });
}

/** A module that must hear of every status change of the tasks it made (Onboarding: a tick folds into the Leader's daily summary). Called inside the same transaction. */
export type StatusHook = (ctx: EmitCtx, t: TaskRow, from: string) => Promise<void>;
const statusHooks: StatusHook[] = [];
export function onTaskStatus(hook: StatusHook): void {
  statusHooks.push(hook);
}

export async function emitTaskStatus(ctx: EmitCtx, t: TaskRow, from: string, reason?: string): Promise<void> {
  await write(ctx, "ws.task.status_changed", "ws_task", t.id, { ...(await taskEventBase(ctx, t)), from, to: t.status, reason: reason ?? t.cancelReason });
  for (const hook of statusHooks) await hook(ctx, t, from);
}

export async function emitComment(ctx: EmitCtx, p: z.infer<typeof CommentEvent>): Promise<void> {
  await write(ctx, "ws.comment.changed", "ws_comment", p.comment_id, p);
}

export async function emitContentMention(ctx: EmitCtx, p: z.infer<typeof ContentMentionEvent>): Promise<void> {
  await write(ctx, "ws.content.mention", "ws_" + p.object_type, p.object_id, p);
}

export async function emitDueRequest(
  ctx: EmitCtx,
  t: TaskRow,
  r: { id: string; requestedBy: string; oldDueDate: string | null; newDueDate: string; reason: string; decisionNote: string | null },
  state: "requested" | "accepted" | "rejected" | "withdrawn",
): Promise<void> {
  await write(ctx, "ws.task.due_request", "ws_task", t.id, {
    request_id: r.id, task_id: t.id, name: t.name, state, requested_by: r.requestedBy, assigner_id: t.assignerId, assignee_id: t.assigneeId, old_due_date: r.oldDueDate, new_due_date: r.newDueDate,
    reason: r.reason, decision_note: r.decisionNote, due_change_count: t.dueChangeCount, is_private: t.isPrivate, actor_id: ctx.actor.userId,
  });
}

export async function emitList(
  ctx: EmitCtx,
  l: { id: string; treeId: string | null; ownerId: string; kind: string; name?: string },
  change: (typeof ListChange)[number],
  member?: { userId: string; op: "added" | "role_changed" | "removed"; role: string | null },
): Promise<void> {
  await write(ctx, "ws.list.changed", "ws_list", l.id, {
    list_id: l.id, tree_id: l.treeId, owner_id: l.ownerId, kind: l.kind, name: l.name ?? "", change, actor_id: ctx.actor.userId,
    member_id: member?.userId ?? null, member_op: member?.op ?? null, member_role: member?.role ?? null,
  });
}

/** The calendar of this person changed (10U): every screen of theirs that shows it reloads. `coalesce`: a burst of writes sends one signal. */
export async function emitCalendarChanged(ctx: EmitCtx, userId: string): Promise<void> {
  await write(ctx, "ws.calendar.changed", "ws_calendar", userId, { user_id: userId });
}

/** Asks the worker to read this person's Google calendars again, off the request (the screen does not wait). Several asks while one waits make one. */
export async function emitCalendarSyncRequested(ctx: EmitCtx, userId: string): Promise<void> {
  await write(ctx, "ws.calendar.sync_requested", "ws_calendar", userId, { user_id: userId });
}

/** The automatic Google write (10V) of one person, a batch at a time: `after` is the last task id of the batch before (null for the first). Not coalesced: every batch is its own event. */
export async function emitGcalAutoRequested(ctx: EmitCtx, userId: string, after: string | null): Promise<void> {
  await write(ctx, "ws.gcal.auto_requested", "ws_calendar", userId, { user_id: userId, after });
}
/** Asks the worker to delete the events the automatic write made for this person. */
export async function emitGcalAutoOff(ctx: EmitCtx, userId: string): Promise<void> {
  await write(ctx, "ws.gcal.auto_off", "ws_calendar", userId, { user_id: userId });
}

export async function emitFolder(ctx: EmitCtx, f: { scope: "shared" | "personal"; treeId: string | null; ownerId: string | null; id: string | null }, change: string): Promise<void> {
  await write(ctx, "ws.folder.changed", "ws_folder", f.id ?? f.treeId ?? ctx.actor.userId, { scope: f.scope, tree_id: f.treeId, owner_id: f.ownerId, folder_id: f.id, change, actor_id: ctx.actor.userId });
}
