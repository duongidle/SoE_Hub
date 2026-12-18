import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, toActorRef } from "@soe/shared";
import type { Actor } from "@soe/shared";
import { newId, restoreRow, softDelete, versionedUpdate, wsLists, wsListMembers, wsTasks, type Executor } from "@soe/db";
import { systemScope, type Principal } from "../../auth/access";
import type { HandlerCtx } from "../../core/types";
import { checkApprover, checkNextApprovers } from "./approval";
import { MAX_LIST_APPROVERS } from "./task-consts";
import { notifyContentMentions } from "./comments";
import { recordVersion } from "./content-versions";
import { extractText } from "../publish/tiptap";
import { emitList, emitTaskStatus, emitTaskUpdated } from "./events";
import { assertPeople, logHistory, requireMember, type Change, type TaskRow } from "./tasks";
import { healthOf, progressOut } from "./list-health";
import { LIST_ROLES, recomputePrivacy, taskVisibleSql, viewerOf, type ListRole, type Viewer } from "./visibility";

type Ctx = HandlerCtx<Actor>;
export type ListRow = typeof wsLists.$inferSelect;

const Id = z.uuid();
export const LIST_STATUSES = ["active", "paused", "done", "archived"] as const;
export const LIST_VIEWS = ["list", "board", "table", "gantt", "matrix"] as const;
/** An old client or AI that still sends "calendar" (the Lịch view of Workhub is gone, 18/12): it is read as "gantt", never refused. */
export const ViewIn = z.preprocess((v) => (v === "calendar" ? "gantt" : v), z.enum(LIST_VIEWS));
export const LIST_PRIORITIES = ["high", "medium", "low"] as const;
export const LIST_PERMS = ["see_others", "edit_sections", "edit_notes", "view_documents", "upload_documents"] as const;
export type ListPerm = (typeof LIST_PERMS)[number];
const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày dạng YYYY-MM-DD.");
const invalid = (reason: string, message: string, details: Record<string, unknown> = {}): AppError => new AppError("validation_error", message, { reason, ...details });

/** Name folded for the "no duplicate name" rule: no case, no accents, single spaces (design 2.3). */
export function nameKey(name: string): string {
  return name.normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/\s+/g, " ").trim();
}

export const ListOut = z.object({
  id: Id,
  name: z.string(),
  kind: z.string(),
  status: z.string(),
  owner_id: Id,
  tree_id: Id.nullable(),
  folder_id: Id.nullable(),
  icon: z.string().nullable(),
  color: z.string().nullable(),
  goal: z.string().nullable(),
  note: z.unknown().nullable(),
  start_date: z.string().nullable(),
  due_date: z.string().nullable(),
  priority: z.string().nullable(),
  default_view: z.string().nullable(),
  approval: z.string(),
  default_approver_id: Id.nullable(),
  /** The approvers after the default approver, in order (design 3.9): empty when the list has no configured chain. */
  next_approver_ids: z.array(Id),
  /** Hours (in minutes) given to a task of this list that has no estimate (Workload, design 8.1); null = none. */
  default_est_min: z.number().int().nullable(),
  version: z.number().int(),
  created_at: z.string(),
  updated_at: z.string(),
});
export function listOut(l: ListRow): z.infer<typeof ListOut> {
  return {
    id: l.id, name: l.name, kind: l.kind, status: l.status, owner_id: l.ownerId, tree_id: l.treeId, folder_id: l.folderId, icon: l.icon, color: l.color, goal: l.goal, note: l.note ?? null,
    start_date: l.startDate, due_date: l.dueDate, priority: l.priority, default_view: l.defaultView, approval: l.approval, default_approver_id: l.defaultApproverId, next_approver_ids: l.nextApproverIds ?? [], default_est_min: l.defaultEstMin, version: l.version, created_at: l.createdAt.toISOString(), updated_at: l.updatedAt.toISOString(),
  };
}

// ---- the matrix (design 4.1) ----------------------------------------------------------------------------------------------------------------

/** Defaults of the matrix when a list has no row for a role and permission. The Quản lý list column is always on and locked. */
export const MATRIX_DEFAULTS: Record<ListPerm, Record<ListRole, boolean>> = {
  see_others: { manager: true, member: true, follower: true },
  edit_sections: { manager: true, member: false, follower: false },
  edit_notes: { manager: true, member: true, follower: false },
  view_documents: { manager: true, member: true, follower: true },
  upload_documents: { manager: true, member: true, follower: false },
};

export type Matrix = Record<ListPerm, Record<ListRole, boolean>>;
export async function permissionMatrix(db: Executor, listId: string): Promise<Matrix> {
  const m = JSON.parse(JSON.stringify(MATRIX_DEFAULTS)) as Matrix;
  const r = await db.execute(sql`SELECT role, permission, allowed FROM ws_list_permissions WHERE /*scope:system*/ list_id = ${listId}::uuid`);
  for (const x of r.rows as { role: ListRole; permission: ListPerm; allowed: boolean }[]) if (m[x.permission] && x.role !== "manager") m[x.permission][x.role] = x.allowed;
  return m;
}

// ---- access to a list -------------------------------------------------------------------------------------------------------------------------

export interface ListAccess {
  list: ListRow;
  role: ListRole | null;
  /** Manager of the tree the (team) list belongs to. */
  treeManager: boolean;
  isOwner: boolean;
  /** Sees and opens the list: team = a person of its team or the Manager of the tree; personal = only its owner. */
  canOpen: boolean;
  /** Changes the list, its team, its matrix (design 4): Quản lý list, Manager of the tree; the owner of a personal list. */
  canManage: boolean;
}

export async function who(ctx: Ctx): Promise<{ v: Viewer; p: Principal }> {
  const v = await viewerOf(ctx);
  requireMember(v);
  return { v, p: await ctx.access.requirePrincipal() };
}

export async function accessOf(ctx: Ctx, v: Viewer, p: Principal, list: ListRow): Promise<ListAccess> {
  const r = await ctx.db.execute(sql`SELECT role FROM ws_list_members WHERE /*scope:system*/ list_id = ${list.id}::uuid AND user_id = ${v.userId}::uuid`);
  const role = ((r.rows[0] as { role: ListRole } | undefined)?.role ?? null) as ListRole | null;
  const isOwner = list.ownerId === v.userId;
  if (list.kind === "personal") return { list, role, treeManager: false, isOwner, canOpen: isOwner, canManage: isOwner };
  const treeManager = v.isManager && list.treeId !== null && list.treeId === p.managerId;
  return { list, role, treeManager, isOwner, canOpen: role !== null || treeManager, canManage: role === "manager" || treeManager };
}

/** A live list the caller may open (else `not_found`, with no hint that it exists), and with `manage` also change. */
export async function loadList(ctx: Ctx, id: string, need: "open" | "manage" = "open"): Promise<ListAccess & { v: Viewer; p: Principal }> {
  const { v, p } = await who(ctx);
  const [row] = await ctx.db.select().from(wsLists).where(and(systemScope(), eq(wsLists.id, id), isNull(wsLists.deletedAt))).limit(1);
  if (!row) throw new AppError("not_found", "Không tìm thấy list này.");
  const a = await accessOf(ctx, v, p, row);
  if (!a.canOpen) throw new AppError("not_found", "Không tìm thấy list này.");
  if (need === "manage" && !a.canManage) throw new AppError("forbidden", "Chỉ Quản lý list hoặc Manager của cây làm được việc này.");
  return { ...a, v, p };
}

/** The name must be free: a team list inside the tree, a personal list among the owner's own personal lists (a personal name is never probed by others). */
async function assertNameFree(db: Executor, o: { kind: string; treeId: string | null; ownerId: string; name: string; exceptId?: string }): Promise<string> {
  const key = nameKey(o.name);
  if (!key) throw invalid("name_empty", "Tên list không được để trống.");
  const except = o.exceptId ? sql` AND id <> ${o.exceptId}::uuid` : sql``;
  const r =
    o.kind === "personal"
      ? await db.execute(sql`SELECT 1 FROM ws_lists WHERE /*scope:system*/ deleted_at IS NULL AND kind = 'personal' AND owner_id = ${o.ownerId}::uuid AND name_key = ${key}${except} LIMIT 1`)
      : await db.execute(sql`SELECT 1 FROM ws_lists WHERE /*scope:system*/ deleted_at IS NULL AND kind = 'team' AND tree_id = ${o.treeId}::uuid AND name_key = ${key}${except} LIMIT 1`);
  if (r.rows.length > 0) throw invalid("name_taken", "Tên này đã có trong cây.");
  return key;
}

async function assertSharedFolder(db: Executor, treeId: string, folderId: string): Promise<void> {
  const r = await db.execute(sql`SELECT 1 FROM ws_folders WHERE /*scope:system*/ id = ${folderId}::uuid AND scope = 'shared' AND tree_id = ${treeId}::uuid AND deleted_at IS NULL`);
  if (r.rows.length === 0) throw invalid("folder_invalid", "Thư mục không có trong cây này.");
}

const rowOf = async (ctx: Ctx, id: string): Promise<ListRow> => (await ctx.db.select().from(wsLists).where(and(systemScope(), eq(wsLists.id, id))).limit(1))[0]!;
const actorRef = (ctx: Ctx) => (toActorRef(ctx.actor));

// ---- create / update --------------------------------------------------------------------------------------------------------------------------

const Fields = {
  icon: z.string().max(60).nullable().optional(),
  color: z.string().max(30).nullable().optional(),
  goal: z.string().max(5000).nullable().optional(),
  note: z.unknown().optional(),
  start_date: DateStr.nullable().optional(),
  due_date: DateStr.nullable().optional(),
  priority: z.enum(LIST_PRIORITIES).nullable().optional(),
  default_view: ViewIn.nullable().optional(),
  folder_id: Id.nullable().optional(),
  /** Does a task of this list need approval (design 3.5)? The last level of the chain task > section > list. */
  approval: z.enum(["required", "none"]).optional(),
  /** Who approves first when the section names nobody (design 3.9). */
  default_approver_id: Id.nullable().optional(),
  /**
   * The approvers after the default approver, in order (design 3.9 "Chuỗi duyệt cấu hình sẵn theo list"): at most 4 (5 with the default approver), no duplicate, not the
   * default approver, and only with a default approver. Clearing `default_approver_id` clears them. "Duyệt" of one approver hands the task to the next.
   */
  next_approver_ids: z.array(Id).max(MAX_LIST_APPROVERS - 1, `Chuỗi duyệt có tối đa ${MAX_LIST_APPROVERS} người, kể cả người duyệt mặc định.`).optional(),
  /** Default hours of a task of this list without an estimate, in minutes (design 8.1 "Theo list"); null removes it. Set by the list manager. */
  default_est_min: z.number().int().min(1).max(24 * 60).nullable().optional(),
};

export const CreateListInput = z.object({ name: z.string().trim().min(1, "Tên list không được để trống.").max(120), kind: z.enum(["team", "personal"]).default("team"), ...Fields });
export const UpdateListInput = z.object({
  id: Id,
  version: z.coerce.number().int().min(1),
  name: z.string().trim().min(1).max(120).optional(),
  status: z.enum(LIST_STATUSES).optional(),
  /** When the list is closed (Xong, Lưu trữ) while tasks are still open: `cancel` them or `keep` them open (design 2.3). */
  open_tasks: z.enum(["cancel", "keep"]).optional(),
  ...Fields,
});

function checkDates(start: string | null | undefined, due: string | null | undefined): void {
  if (start && due && due < start) throw invalid("list_dates", "Thời hạn của list trước ngày bắt đầu.");
}

export async function createList(ctx: Ctx, i: z.output<typeof CreateListInput>): Promise<ListRow> {
  const { v, p } = await who(ctx);
  if (!p.managerId) throw invalid("no_tree", "Bạn chưa thuộc cây tổ chức nào.");
  checkDates(i.start_date, i.due_date);
  const key = await assertNameFree(ctx.db, { kind: i.kind, treeId: p.managerId, ownerId: v.userId, name: i.name });
  await checkApprover(ctx, i.default_approver_id);
  await checkNextApprovers(ctx, i.next_approver_ids ?? [], i.default_approver_id ?? null);
  if (i.folder_id) {
    if (i.kind === "personal") throw invalid("personal_list_no_shared_folder", "List cá nhân không nằm trong thư mục chung.");
    await assertSharedFolder(ctx.db, p.managerId, i.folder_id);
  }
  const id = newId();
  const [row] = await ctx.db
    .insert(wsLists)
    .values({
      id, createdBy: v.userId, updatedBy: v.userId, name: i.name, nameKey: key, kind: i.kind, treeId: p.managerId, ownerId: v.userId, folderId: i.folder_id ?? null, icon: i.icon ?? null, color: i.color ?? null,
      goal: i.goal ?? null, note: i.note ?? null, startDate: i.start_date ?? null, dueDate: i.due_date ?? null, priority: i.priority ?? null, defaultView: i.default_view ?? null,
      approval: i.approval ?? "required", defaultApproverId: i.default_approver_id ?? null, nextApproverIds: i.next_approver_ids ?? [], defaultEstMin: i.default_est_min ?? null,
    })
    .returning();
  await ctx.db.insert(wsListMembers).values({ listId: id, userId: v.userId, role: "manager" });
  if (i.note) await recordNote(ctx, row!);
  ctx.audit({ type: "ws_list", id, details: { action: "create", kind: i.kind } });
  await emitList(ctx, row!, "created");
  return row!;
}

/** Cancels the open tasks of a list that is being closed (the choice "huỷ hết"). Each one gets its history row and its status event. */
export async function cancelOpenTasks(ctx: Ctx, listId: string, reason: string): Promise<number> {
  const open = and(systemScope(), eq(wsTasks.listId, listId), isNull(wsTasks.deletedAt), sql`${wsTasks.status} IN ('todo', 'doing', 'review')`);
  const before = await ctx.db.select({ id: wsTasks.id, status: wsTasks.status }).from(wsTasks).where(open);
  if (before.length === 0) return 0;
  const was = new Map(before.map((b) => [b.id, b.status]));
  const rows = await ctx.db
    .update(wsTasks)
    .set({ status: "cancelled", cancelReason: reason, pendingApproverIds: [], updatedAt: new Date(), updatedBy: ctx.actor.userId, version: sql`${wsTasks.version} + 1` })
    .where(open)
    .returning();
  for (const t of rows) {
    await logHistory(ctx, t.id, [{ field: "status", old: was.get(t.id) ?? null, new: "cancelled" }, { field: "cancel_reason", old: null, new: reason }]);
    await emitTaskStatus(ctx, t, was.get(t.id) ?? "todo");
  }
  return rows.length;
}

export async function updateList(ctx: Ctx, i: z.output<typeof UpdateListInput>): Promise<ListRow> {
  const a = await loadList(ctx, i.id, "manage");
  const l = a.list;
  const { id: _id, version, open_tasks, ...patch } = i;
  void _id;
  const keys = Object.keys(patch).filter((k) => (patch as Record<string, unknown>)[k] !== undefined);
  if (keys.length === 0) return l;
  const set: Record<string, unknown> = {};
  if (i.name !== undefined && i.name !== l.name) {
    set.name = i.name;
    set.nameKey = await assertNameFree(ctx.db, { kind: l.kind, treeId: l.treeId, ownerId: l.ownerId, name: i.name, exceptId: l.id });
  }
  if (i.icon !== undefined) set.icon = i.icon;
  if (i.color !== undefined) set.color = i.color;
  if (i.goal !== undefined) set.goal = i.goal;
  if (i.note !== undefined) set.note = i.note;
  if (i.priority !== undefined) set.priority = i.priority;
  if (i.default_view !== undefined) set.defaultView = i.default_view;
  if (i.approval !== undefined) set.approval = i.approval;
  if (i.default_approver_id !== undefined) {
    await checkApprover(ctx, i.default_approver_id);
    set.defaultApproverId = i.default_approver_id;
  }
  if (i.default_approver_id !== undefined || i.next_approver_ids !== undefined) {
    // The chain needs approver #1: clearing the default approver clears it; a next approver who becomes the default approver leaves the next ones.
    const first = i.default_approver_id !== undefined ? i.default_approver_id : l.defaultApproverId;
    const old = l.nextApproverIds ?? [];
    let next: string[];
    if (i.next_approver_ids !== undefined) {
      await checkNextApprovers(ctx, i.next_approver_ids, first, old);
      next = i.next_approver_ids;
    } else next = first ? old.filter((x) => x !== first) : [];
    if (i.next_approver_ids !== undefined || next.length !== old.length) set.nextApproverIds = next;
  }
  if (i.default_est_min !== undefined) set.defaultEstMin = i.default_est_min;
  if (i.start_date !== undefined) set.startDate = i.start_date;
  if (i.due_date !== undefined) set.dueDate = i.due_date;
  checkDates(i.start_date !== undefined ? i.start_date : l.startDate, i.due_date !== undefined ? i.due_date : l.dueDate);
  if (i.folder_id !== undefined) {
    if (i.folder_id) {
      if (l.kind === "personal") throw invalid("personal_list_no_shared_folder", "List cá nhân không nằm trong thư mục chung.");
      await assertSharedFolder(ctx.db, l.treeId!, i.folder_id);
    }
    set.folderId = i.folder_id;
  }
  let cancelled = 0;
  const closing = i.status !== undefined && i.status !== l.status && (i.status === "done" || i.status === "archived");
  if (i.status !== undefined) set.status = i.status;
  if (closing) {
    const [c] = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM ws_tasks WHERE /*scope:system*/ list_id = ${l.id}::uuid AND deleted_at IS NULL AND status IN ('todo', 'doing', 'review')`)).rows as { n: number }[];
    if ((c?.n ?? 0) > 0 && !open_tasks) throw new AppError("conflict", `Còn ${c!.n} việc mở: huỷ hết hay giữ?`, { reason: "open_tasks", open_tasks: c!.n });
  }
  const row = (await versionedUpdate(ctx.db, wsLists, { id: l.id, expectedVersion: version, set, actor: actorRef(ctx), where: systemScope() })) as unknown as ListRow;
  if (i.note !== undefined && JSON.stringify(i.note ?? null) !== JSON.stringify(l.note ?? null)) await recordNote(ctx, row);
  if (closing && open_tasks === "cancel") cancelled = await cancelOpenTasks(ctx, l.id, "List đã đóng");
  ctx.audit({ type: "ws_list", id: l.id, details: { action: "update", fields: keys, ...(cancelled ? { cancelled } : {}) } });
  await emitList(ctx, row, i.status !== undefined && i.status !== l.status ? "status_changed" : "updated");
  return row;
}

// ---- kind -------------------------------------------------------------------------------------------------------------------------------------

/** Logs and emits the changed privacy of tasks after `recomputePrivacy`. */
async function emitPrivacy(ctx: Ctx, changed: { id: string; isPrivate: boolean }[]): Promise<void> {
  if (changed.length === 0) return;
  const rows = await ctx.db.select().from(wsTasks).where(and(systemScope(), sql`${wsTasks.id} = ANY(${`{${changed.map((c) => c.id).join(",")}}`}::uuid[])`));
  const flag = new Map(changed.map((c) => [c.id, c.isPrivate]));
  for (const t of rows) {
    const ch: Change[] = [{ field: "is_private", old: !flag.get(t.id), new: !!flag.get(t.id) }];
    await logHistory(ctx, t.id, ch);
    await emitTaskUpdated(ctx, t, ch);
  }
}

export async function setListKind(ctx: Ctx, i: { id: string; kind: "team" | "personal"; confirm?: boolean; version?: number }): Promise<ListRow> {
  const a = await loadList(ctx, i.id, "manage");
  const l = a.list;
  if (l.kind === i.kind) return l;
  if (!a.isOwner) throw new AppError("forbidden", "Chỉ người tạo list đổi được loại list.");
  let row: ListRow;
  if (i.kind === "team") {
    const key = await assertNameFree(ctx.db, { kind: "team", treeId: l.treeId, ownerId: l.ownerId, name: l.name, exceptId: l.id });
    const [c] = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM ws_tasks WHERE /*scope:system*/ list_id = ${l.id}::uuid AND deleted_at IS NULL AND is_private`)).rows as { n: number }[];
    if (!i.confirm) throw new AppError("conflict", `${c?.n ?? 0} việc sẽ thành việc công: Leader và Manager sẽ thấy.`, { reason: "personal_to_team_confirm", becoming_public: c?.n ?? 0 });
    row = (await versionedUpdate(ctx.db, wsLists, { id: l.id, expectedVersion: i.version ?? l.version, set: { kind: "team", nameKey: key }, actor: actorRef(ctx), where: systemScope() })) as unknown as ListRow;
  } else {
    // team -> personal: only the owner may remain, and only the owner's own tasks, none attached to a Quản lý Deal row (design 2.3).
    const others = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM ws_list_members WHERE /*scope:system*/ list_id = ${l.id}::uuid AND user_id <> ${l.ownerId}::uuid`)).rows as { n: number }[];
    if ((others[0]?.n ?? 0) > 0) throw invalid("list_has_members", "List còn người khác trong đội ngũ: bỏ họ trước khi đổi sang list cá nhân.");
    const bad = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM ws_tasks t WHERE /*scope:system*/ t.list_id = ${l.id}::uuid AND t.deleted_at IS NULL
      AND (t.assigner_id <> ${l.ownerId}::uuid OR t.assignee_id IS DISTINCT FROM ${l.ownerId}::uuid
        OR (t.row_id IS NOT NULL AND EXISTS (SELECT 1 FROM dh_tables dt JOIN dh_datahubs dd ON dd.id = dt.datahub_id WHERE dt.id = t.row_table_id AND dd.system_key = 'deal')))`)).rows as { n: number }[];
    if ((bad[0]?.n ?? 0) > 0) throw invalid("list_not_personalizable", "List có việc của người khác hoặc việc gắn dòng Quản lý Deal: không đổi sang list cá nhân được.", { tasks: bad[0]!.n });
    const key = await assertNameFree(ctx.db, { kind: "personal", treeId: l.treeId, ownerId: l.ownerId, name: l.name, exceptId: l.id });
    row = (await versionedUpdate(ctx.db, wsLists, { id: l.id, expectedVersion: i.version ?? l.version, set: { kind: "personal", nameKey: key, folderId: null }, actor: actorRef(ctx), where: systemScope() })) as unknown as ListRow;
    await ctx.db.execute(sql`DELETE FROM ws_list_permissions WHERE /*scope:system*/ list_id = ${l.id}::uuid`);
  }
  await emitPrivacy(ctx, await recomputePrivacy(ctx.db, { listId: l.id }));
  ctx.audit({ type: "ws_list", id: l.id, details: { action: "kind", to: i.kind } });
  await emitList(ctx, row, "kind_changed");
  return row;
}

// ---- delete / restore -------------------------------------------------------------------------------------------------------------------------

export async function deleteList(ctx: Ctx, i: { id: string; version?: number }): Promise<{ id: string }> {
  const a = await loadList(ctx, i.id, "manage");
  const l = a.list;
  if (!a.isOwner && !a.treeManager) throw new AppError("forbidden", "Chỉ người tạo list hoặc Manager của cây xoá được list.");
  const [c] = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM ws_tasks WHERE /*scope:system*/ list_id = ${l.id}::uuid AND deleted_at IS NULL`)).rows as { n: number }[];
  if ((c?.n ?? 0) > 0) throw invalid("list_has_tasks", "List đã có việc: chuyển sang Lưu trữ thay vì xoá.", { tasks: c!.n });
  await softDelete(ctx.db, wsLists, { id: l.id, expectedVersion: i.version ?? l.version, actor: actorRef(ctx), where: systemScope() });
  ctx.audit({ type: "ws_list", id: l.id, details: { action: "delete" } });
  await emitList(ctx, l, "deleted");
  return { id: l.id };
}

export async function restoreList(ctx: Ctx, i: { id: string }): Promise<ListRow> {
  const { v, p } = await who(ctx);
  const [l] = await ctx.db.select().from(wsLists).where(and(systemScope(), eq(wsLists.id, i.id), sql`${wsLists.deletedAt} IS NOT NULL`)).limit(1);
  const treeManager = !!l && v.isManager && l.treeId === p.managerId && l.kind === "team";
  if (!l || !(l.ownerId === v.userId || treeManager)) throw new AppError("not_found", "Không tìm thấy list này.");
  await assertNameFree(ctx.db, { kind: l.kind, treeId: l.treeId, ownerId: l.ownerId, name: l.name, exceptId: l.id });
  await restoreRow(ctx.db, wsLists, { id: l.id, expectedVersion: l.version, actor: actorRef(ctx), where: systemScope() });
  const row = await rowOf(ctx, l.id);
  ctx.audit({ type: "ws_list", id: l.id, details: { action: "restore" } });
  await emitList(ctx, row, "restored");
  return row;
}

// ---- team and matrix --------------------------------------------------------------------------------------------------------------------------

export const MemberOut = z.object({ user_id: Id, full_name: z.string().nullable(), role: z.enum(LIST_ROLES) });

export async function membersOf(db: Executor, listId: string): Promise<z.infer<typeof MemberOut>[]> {
  const r = await db.execute(sql`SELECT m.user_id, u.full_name, m.role FROM ws_list_members m JOIN users u ON u.id = m.user_id WHERE /*scope:system*/ m.list_id = ${listId}::uuid
    ORDER BY CASE m.role WHEN 'manager' THEN 1 WHEN 'member' THEN 2 ELSE 3 END, u.full_name`);
  return r.rows as z.infer<typeof MemberOut>[];
}

async function assertNotLastManager(db: Executor, listId: string, userId: string): Promise<void> {
  const r = await db.execute(sql`SELECT user_id FROM ws_list_members WHERE /*scope:system*/ list_id = ${listId}::uuid AND role = 'manager'`);
  const managers = (r.rows as { user_id: string }[]).map((x) => x.user_id);
  if (managers.length === 1 && managers[0] === userId) throw invalid("last_manager", "List cần ít nhất một Quản lý list.");
}

export async function setMember(ctx: Ctx, i: { list_id: string; user_id: string; role: ListRole }): Promise<{ members: z.infer<typeof MemberOut>[] }> {
  const a = await loadList(ctx, i.list_id, "manage");
  if (a.list.kind === "personal") throw invalid("personal_list_one_person", "List cá nhân chỉ có một người.");
  await assertPeople(ctx, [i.user_id]);
  const cur = (await ctx.db.execute(sql`SELECT role FROM ws_list_members WHERE /*scope:system*/ list_id = ${i.list_id}::uuid AND user_id = ${i.user_id}::uuid`)).rows[0] as { role: ListRole } | undefined;
  if (cur?.role === i.role) return { members: await membersOf(ctx.db, i.list_id) };
  if (cur?.role === "manager" && i.role !== "manager") await assertNotLastManager(ctx.db, i.list_id, i.user_id);
  await ctx.db.execute(sql`INSERT INTO ws_list_members (list_id, user_id, role) VALUES (${i.list_id}::uuid, ${i.user_id}::uuid, ${i.role}) /*scope:system*/
    ON CONFLICT (list_id, user_id) DO UPDATE SET role = EXCLUDED.role`);
  ctx.audit({ type: "ws_list", id: i.list_id, details: { action: "member_set", user_id: i.user_id, role: i.role } });
  await emitList(ctx, a.list, "members_changed", { userId: i.user_id, op: cur ? "role_changed" : "added", role: i.role });
  return { members: await membersOf(ctx.db, i.list_id) };
}

type Loaded = Awaited<ReturnType<typeof loadList>>;

export async function removeMember(ctx: Ctx, i: { list_id: string; user_id: string }): Promise<{ members: z.infer<typeof MemberOut>[]; moved_to_inbox: number }> {
  return dropMember(ctx, await loadList(ctx, i.list_id, "manage"), i.user_id);
}

/** A person leaves a list by themselves (Opus 09/12): any role, unless they are the last Quản lý list. Their open tasks go to their Inbox as when they are removed. */
export async function leaveList(ctx: Ctx, i: { list_id: string }): Promise<{ members: z.infer<typeof MemberOut>[]; moved_to_inbox: number }> {
  const a = await loadList(ctx, i.list_id, "open");
  if (a.role === null) throw invalid("not_member", "Bạn không nằm trong đội ngũ của list này.");
  return dropMember(ctx, a, a.v.userId);
}

async function dropMember(ctx: Ctx, a: Loaded, userId: string): Promise<{ members: z.infer<typeof MemberOut>[]; moved_to_inbox: number }> {
  const i = { list_id: a.list.id, user_id: userId };
  if (a.list.kind === "personal") throw invalid("personal_list_one_person", "List cá nhân chỉ có một người.");
  const cur = (await ctx.db.execute(sql`SELECT role FROM ws_list_members WHERE /*scope:system*/ list_id = ${i.list_id}::uuid AND user_id = ${i.user_id}::uuid`)).rows[0] as { role: ListRole } | undefined;
  if (!cur) return { members: await membersOf(ctx.db, i.list_id), moved_to_inbox: 0 };
  if (cur.role === "manager") await assertNotLastManager(ctx.db, i.list_id, i.user_id);
  await ctx.db.execute(sql`DELETE FROM ws_list_members WHERE /*scope:system*/ list_id = ${i.list_id}::uuid AND user_id = ${i.user_id}::uuid`);
  // The open tasks the person received in this list leave it for their Inbox, with their sub-tasks (design 2.1). Closed tasks keep their list as a record.
  const top = await ctx.db.execute(sql`UPDATE ws_tasks SET list_id = NULL, section_id = NULL, updated_at = now(), updated_by = ${ctx.actor.userId}::uuid, version = version + 1
    WHERE /*scope:system*/ list_id = ${i.list_id}::uuid AND assignee_id = ${i.user_id}::uuid AND parent_id IS NULL AND deleted_at IS NULL AND status IN ('todo', 'doing', 'review') RETURNING id`);
  const ids = (top.rows as { id: string }[]).map((x) => x.id);
  if (ids.length > 0) {
    const k = await ctx.db.execute(sql`UPDATE ws_tasks SET list_id = NULL, section_id = NULL, updated_at = now(), updated_by = ${ctx.actor.userId}::uuid, version = version + 1
      WHERE /*scope:system*/ parent_id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND deleted_at IS NULL RETURNING id`);
    const all = [...ids, ...(k.rows as { id: string }[]).map((x) => x.id)];
    const flipped = await recomputePrivacy(ctx.db, { ids: all });
    const rows = await ctx.db.select().from(wsTasks).where(and(systemScope(), sql`${wsTasks.id} = ANY(${`{${all.join(",")}}`}::uuid[])`));
    for (const t of rows as TaskRow[]) {
      const ch: Change[] = [{ field: "list_id", old: i.list_id, new: null }];
      const f = flipped.find((x) => x.id === t.id);
      if (f) ch.push({ field: "is_private", old: !f.isPrivate, new: f.isPrivate });
      await logHistory(ctx, t.id, ch);
      await emitTaskUpdated(ctx, t, ch);
    }
  }
  ctx.audit({ type: "ws_list", id: i.list_id, details: { action: "member_remove", user_id: i.user_id, moved_to_inbox: ids.length } });
  await emitList(ctx, a.list, "members_changed", { userId: i.user_id, op: "removed", role: cur.role });
  return { members: await membersOf(ctx.db, i.list_id), moved_to_inbox: ids.length };
}

export async function setPermission(ctx: Ctx, i: { list_id: string; role: ListRole; permission: ListPerm; allowed: boolean }): Promise<{ matrix: Matrix }> {
  const a = await loadList(ctx, i.list_id, "manage");
  if (a.list.kind === "personal") throw invalid("personal_list_no_matrix", "List cá nhân không có ma trận phân quyền.");
  if (i.role === "manager" && !i.allowed) throw invalid("manager_locked", "Cột Quản lý list luôn đủ quyền, không tắt được.");
  if (i.role !== "manager") {
    await ctx.db.execute(sql`INSERT INTO ws_list_permissions (list_id, role, permission, allowed) VALUES (${i.list_id}::uuid, ${i.role}, ${i.permission}, ${i.allowed}) /*scope:system*/
      ON CONFLICT (list_id, role, permission) DO UPDATE SET allowed = EXCLUDED.allowed`);
  }
  ctx.audit({ type: "ws_list", id: i.list_id, details: { action: "permission", role: i.role, permission: i.permission, allowed: i.allowed } });
  await emitList(ctx, a.list, "permissions_changed");
  return { matrix: await permissionMatrix(ctx.db, i.list_id) };
}

/** The note of a list is a content with versions (design 3.8): every change of it, from any command, is recorded here. */
async function recordNote(ctx: Ctx, row: ListRow, restoredFrom?: string): Promise<void> {
  await recordVersion(ctx.db, { objectType: "list", objectId: row.id, region: "note", content: row.note ?? null, text: extractText(row.note), version: row.version, userId: ctx.actor.userId, restoredFrom });
}

export const SetNoteInput = z.object({
  id: Id,
  version: z.coerce.number().int().min(1),
  note: z.unknown().optional(),
  goal: z.string().max(5000).nullable().optional(),
});

/**
 * Saves the note (and the goal) of a list for whoever the matrix lets (design 4.1 "Sửa Mục tiêu, Ghi chú": Quản lý list always, Thành viên by default, Người theo dõi
 * when the manager turns it on). Needs the `version` of the list (conflict when it moved). The audit log gets the version, never the text.
 */
export async function setListNote(ctx: Ctx, i: z.output<typeof SetNoteInput>, restoredFrom?: string): Promise<ListRow> {
  const a = await loadList(ctx, i.id, "open");
  if (i.note === undefined && i.goal === undefined) throw invalid("nothing_to_set", "Cần ghi chú hoặc mục tiêu.");
  if (!a.canManage && !roleAllows(await permissionMatrix(ctx.db, i.id), a.role, "edit_notes")) throw new AppError("forbidden", "Bạn không sửa được ghi chú và mục tiêu của list này.", { reason: "edit_notes_off" });
  const set: Record<string, unknown> = {};
  if (i.note !== undefined) set.note = i.note;
  if (i.goal !== undefined) set.goal = i.goal;
  const row = (await versionedUpdate(ctx.db, wsLists, { id: a.list.id, expectedVersion: i.version, set, actor: actorRef(ctx), where: systemScope() })) as unknown as ListRow;
  if (i.note !== undefined && (restoredFrom || JSON.stringify(i.note ?? null) !== JSON.stringify(a.list.note ?? null))) await recordNote(ctx, row, restoredFrom);
  ctx.audit({ type: "ws_list", id: row.id, details: { action: restoredFrom ? "note_restore" : "note", fields: Object.keys(set), version: row.version } });
  await emitList(ctx, row, "updated");
  if (i.note !== undefined) await notifyContentMentions(ctx, { type: "list", id: row.id, region: "note", before: a.list.note ?? null, after: i.note ?? null });
  return row;
}

/**
 * Puts a comment anchor mark into the note of a list for a comment written by ANY viewer (design module10 6; the caller has checked they open the list). `apply` returns the
 * note with the mark (same words). The list's version goes up by one (as for any change of the list) but no content version is recorded. Another version: `conflict`.
 */
export async function addNoteAnchor(ctx: Ctx, listId: string, version: number, apply: (doc: unknown) => unknown): Promise<void> {
  const [cur] = (await ctx.db.execute(sql`SELECT version, note FROM ws_lists WHERE /*scope:system*/ id = ${listId}::uuid FOR UPDATE`)).rows as { version: number; note: unknown }[];
  if (!cur || cur.note === null || cur.note === undefined) throw invalid("anchor_range_invalid", "Ghi chú này chưa có nội dung để bình luận.");
  if (cur.version !== version) throw new AppError("conflict", undefined, { current_version: cur.version, sent_version: version });
  const row = (await versionedUpdate(ctx.db, wsLists, { id: listId, expectedVersion: version, set: { note: apply(cur.note) }, actor: actorRef(ctx), where: systemScope() })) as unknown as ListRow;
  await emitList(ctx, row, "updated");
}

/** Does this person's role in the list carry the permission (for commands outside the module of lists, like sections)? */
export function roleAllows(matrix: Matrix, role: ListRole | null, perm: ListPerm): boolean {
  return role !== null && matrix[perm][role];
}

// ---- reads ------------------------------------------------------------------------------------------------------------------------------------

export async function getList(ctx: Ctx, id: string) {
  const a = await loadList(ctx, id, "open");
  const l = a.list;
  const [members, matrix, sections, pin, link] = await Promise.all([
    membersOf(ctx.db, l.id),
    permissionMatrix(ctx.db, l.id),
    ctx.db.execute(sql`SELECT id, name, description, due_date::text AS due_date, position, approval, default_approver_id, version FROM ws_sections WHERE /*scope:system*/ list_id = ${l.id}::uuid AND deleted_at IS NULL ORDER BY position, id`),
    ctx.db.execute(sql`SELECT 1 FROM ws_list_pins WHERE /*scope:system*/ list_id = ${l.id}::uuid AND user_id = ${a.v.userId}::uuid`),
    ctx.db.execute(sql`SELECT folder_id FROM ws_list_folder_links WHERE /*scope:system*/ list_id = ${l.id}::uuid AND user_id = ${a.v.userId}::uuid`),
  ]);
  const health = (await healthOf(ctx.db, a.v, [{ list: l, canManage: a.canManage }])).get(l.id)!;
  return {
    ...listOut(l),
    my_role: a.role,
    members,
    matrix,
    progress: progressOut(health),
    /** Cờ cần chú ý (design 2.6): chỉ Quản lý list thấy, null với người khác. */
    flags: health.flags,
    idle_days: health.idle_days,
    sections: (sections.rows as Record<string, unknown>[]).map((s) => {
      const h = health.sections.get(s.id as string);
      return { ...s, progress: h ? { total: h.total, done: h.done, open: h.open, pct: h.pct } : { total: 0, done: 0, open: 0, pct: null }, late: h?.late ?? null };
    }),
    pinned: pin.rows.length > 0,
    personal_folder_id: (link.rows[0] as { folder_id: string } | undefined)?.folder_id ?? null,
    can: {
      manage: a.canManage,
      delete: a.canManage && (a.isOwner || a.treeManager),
      change_kind: a.isOwner,
      edit_sections: a.canManage || roleAllows(matrix, a.role, "edit_sections"),
      edit_notes: a.canManage || roleAllows(matrix, a.role, "edit_notes"),
    },
  };
}

/** SQL condition (alias `l`, with `m` the caller's own membership row) of the lists the caller opens. One place for the list-visibility rule of design 2.3. */
export function openableListSql(v: Viewer, p: Principal) {
  const tree = v.isManager && p.managerId ? sql` OR l.tree_id = ${p.managerId}::uuid` : sql``;
  return sql`/*scope*/ ((l.kind = 'personal' AND l.owner_id = ${v.userId}::uuid) OR (l.kind = 'team' AND (m.user_id IS NOT NULL${tree})))`;
}

export async function listLists(ctx: Ctx, i: { kind?: "team" | "personal"; status: string }) {
  const { v, p } = await who(ctx);
  const st = i.status === "all" ? sql`` : i.status === "not_archived" ? sql` AND l.status <> 'archived'` : sql` AND l.status = ${i.status}`;
  const kind = i.kind ? sql` AND l.kind = ${i.kind}` : sql``;
  const r = await ctx.db.execute(sql`SELECT l.id, l.name, l.kind, l.status, l.owner_id, l.tree_id, l.folder_id, l.icon, l.color, l.priority, l.default_view, l.due_date::text AS due_date, l.version,
      m.role AS my_role, (pin.user_id IS NOT NULL) AS pinned, fl.folder_id AS personal_folder_id
    FROM ws_lists l
    LEFT JOIN ws_list_members m ON m.list_id = l.id AND m.user_id = ${v.userId}::uuid
    LEFT JOIN ws_list_pins pin ON pin.list_id = l.id AND pin.user_id = ${v.userId}::uuid
    LEFT JOIN ws_list_folder_links fl ON fl.list_id = l.id AND fl.user_id = ${v.userId}::uuid
    WHERE l.deleted_at IS NULL AND ${openableListSql(v, p)}${st}${kind}
    ORDER BY (pin.user_id IS NOT NULL) DESC, l.name_key, l.id`);
  const rows = r.rows as Record<string, unknown>[];
  // `open_count`: tasks not yet done or cancelled that this person may see (the rule of the task list command, `taskVisibleSql`), per list.
  const ids = rows.map((x) => String(x.id));
  const counts = new Map<string, number>();
  if (ids.length > 0) {
    const c = await ctx.db.execute(sql`SELECT t.list_id, count(*)::int AS n FROM ws_tasks t
      WHERE t.deleted_at IS NULL AND t.status IN ('todo', 'doing', 'review') AND t.list_id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND t.id IN (${taskVisibleSql(v, { listIds: ids })})
      GROUP BY t.list_id`);
    for (const x of c.rows as { list_id: string; n: number }[]) counts.set(x.list_id, x.n);
  }
  return { items: rows.map((x) => ({ ...x, open_count: counts.get(String(x.id)) ?? 0 })) as Record<string, unknown>[], nextCursor: null };
}

/**
 * Names of lists for people who see a task of them but may not open the list (design 4: a Leader sees the name of the list, never the list).
 * A personal list shows its name only to its owner.
 */
export async function listNames(ctx: Ctx, ids: string[]) {
  const { v, p } = await who(ctx);
  if (ids.length === 0) return { items: [] };
  const r = await ctx.db.execute(sql`SELECT l.id, l.name, l.kind, l.status, l.icon, l.color FROM ws_lists l LEFT JOIN ws_list_members m ON m.list_id = l.id AND m.user_id = ${v.userId}::uuid
    WHERE l.deleted_at IS NULL AND l.id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND (${openableListSql(v, p)}
      OR (l.kind = 'team' AND EXISTS (SELECT 1 FROM ws_tasks t WHERE t.list_id = l.id AND t.deleted_at IS NULL AND t.id IN (${taskVisibleSql(v, { listIds: ids })}))))`);
  return { items: r.rows as Record<string, unknown>[] };
}
