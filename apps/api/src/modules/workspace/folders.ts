import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import type { Actor } from "@soe/shared";
import { newId, versionedUpdate, wsFolders, wsSections, wsTasks, type Executor } from "@soe/db";
import { systemScope, type Principal } from "../../auth/access";
import type { HandlerCtx } from "../../core/types";
import { checkApprover } from "./approval";
import { emitFolder, emitList, emitTaskUpdated } from "./events";
import { loadList, openableListSql, permissionMatrix, roleAllows, who } from "./lists";
import { logHistory, type Change } from "./tasks";
import type { Viewer } from "./visibility";

type Ctx = HandlerCtx<Actor>;
const Id = z.uuid();
const invalid = (reason: string, message: string, details: Record<string, unknown> = {}): AppError => new AppError("validation_error", message, { reason, ...details });
const actorRef = (ctx: Ctx) => ({ userId: ctx.actor.userId, via: ctx.actor.via, connectionId: ctx.actor.connectionId, automationId: ctx.actor.automationId });

/** Folders may nest, but not without limit (a tree of this depth is already hard to read). */
export const MAX_FOLDER_DEPTH = 5;

// ---- folders (design 2.2) ---------------------------------------------------------------------------------------------------------------------

export const FolderOut = z.object({
  id: Id,
  name: z.string(),
  scope: z.enum(["shared", "personal"]),
  parent_id: Id.nullable(),
  icon: z.string().nullable(),
  color: z.string().nullable(),
  position: z.number().int(),
  version: z.number().int(),
});

interface FolderRow {
  id: string;
  name: string;
  scope: "shared" | "personal";
  owner_id: string | null;
  tree_id: string | null;
  parent_id: string | null;
  icon: string | null;
  color: string | null;
  position: number;
  version: number;
}
const folderOut = (f: FolderRow): z.infer<typeof FolderOut> => ({ id: f.id, name: f.name, scope: f.scope, parent_id: f.parent_id, icon: f.icon, color: f.color, position: f.position, version: f.version });

/** Shared folders: Manager and Leader of the tree change them; personal folders: only their owner. Anybody else gets `not_found`. */
function canChangeFolder(v: Viewer, p: Principal, f: FolderRow): boolean {
  if (f.scope === "personal") return f.owner_id === v.userId;
  return (v.isManager || v.isLeader) && f.tree_id === p.managerId;
}

async function loadFolder(ctx: Ctx, id: string): Promise<{ f: FolderRow; v: Viewer; p: Principal }> {
  const { v, p } = await who(ctx);
  const r = await ctx.db.execute(sql`SELECT id, name, scope, owner_id, tree_id, parent_id, icon, color, position, version FROM ws_folders WHERE /*scope:system*/ id = ${id}::uuid AND deleted_at IS NULL`);
  const f = r.rows[0] as unknown as FolderRow | undefined;
  const mine = !!f && (f.scope === "personal" ? f.owner_id === v.userId : f.tree_id === p.managerId);
  if (!f || !mine) throw new AppError("not_found", "Không tìm thấy thư mục này.");
  if (!canChangeFolder(v, p, f)) throw new AppError("forbidden", "Chỉ Manager hoặc Leader sửa được thư mục chung.");
  return { f, v, p };
}

/** Depth of a folder from the root (a root folder is 1); also how the cycle check finds the ancestors. */
async function ancestors(db: Executor, id: string | null): Promise<string[]> {
  const out: string[] = [];
  let cur = id;
  while (cur && out.length <= MAX_FOLDER_DEPTH + 1) {
    out.push(cur);
    const r = await db.execute(sql`SELECT parent_id FROM ws_folders WHERE /*scope:system*/ id = ${cur}::uuid AND deleted_at IS NULL`);
    cur = (r.rows[0] as { parent_id: string | null } | undefined)?.parent_id ?? null;
  }
  return out;
}

async function checkParent(ctx: Ctx, scope: "shared" | "personal", owner: { treeId: string | null; ownerId: string }, parentId: string, selfId?: string): Promise<void> {
  const r = await ctx.db.execute(sql`SELECT scope, owner_id, tree_id FROM ws_folders WHERE /*scope:system*/ id = ${parentId}::uuid AND deleted_at IS NULL`);
  const p = r.rows[0] as { scope: string; owner_id: string | null; tree_id: string | null } | undefined;
  const same = !!p && p.scope === scope && (scope === "personal" ? p.owner_id === owner.ownerId : p.tree_id === owner.treeId);
  if (!same) throw invalid("parent_invalid", "Thư mục cha không hợp lệ.");
  const chain = await ancestors(ctx.db, parentId);
  if (selfId && chain.includes(selfId)) throw invalid("folder_cycle", "Không đặt thư mục vào chính nó hoặc thư mục con của nó.");
  if (chain.length >= MAX_FOLDER_DEPTH) throw invalid("folder_too_deep", `Thư mục lồng tối đa ${MAX_FOLDER_DEPTH} cấp.`);
}

export const CreateFolderInput = z.object({
  name: z.string().trim().min(1, "Tên thư mục không được để trống.").max(120),
  scope: z.enum(["shared", "personal"]).default("shared"),
  parent_id: Id.nullish(),
  icon: z.string().max(60).nullish(),
  color: z.string().max(30).nullish(),
});

export async function createFolder(ctx: Ctx, i: z.output<typeof CreateFolderInput>): Promise<z.infer<typeof FolderOut>> {
  const { v, p } = await who(ctx);
  if (!p.managerId) throw invalid("no_tree", "Bạn chưa thuộc cây tổ chức nào.");
  if (i.scope === "shared" && !v.isManager && !v.isLeader) throw new AppError("forbidden", "Chỉ Manager hoặc Leader tạo được thư mục chung.");
  if (i.parent_id) await checkParent(ctx, i.scope, { treeId: p.managerId, ownerId: v.userId }, i.parent_id);
  const [pos] = (await ctx.db.execute(sql`SELECT coalesce(max(position), -1) + 1 AS n FROM ws_folders WHERE /*scope:system*/ deleted_at IS NULL AND scope = ${i.scope}
    AND parent_id IS NOT DISTINCT FROM ${i.parent_id ?? null}::uuid AND ${i.scope === "personal" ? sql`owner_id = ${v.userId}::uuid` : sql`tree_id = ${p.managerId}::uuid`}`)).rows as { n: number }[];
  const id = newId();
  const r = await ctx.db.execute(sql`INSERT INTO ws_folders (id, name, scope, owner_id, tree_id, parent_id, icon, color, position, created_by, updated_by) /*scope:system*/
    VALUES (${id}::uuid, ${i.name}, ${i.scope}, ${v.userId}::uuid, ${p.managerId}::uuid, ${i.parent_id ?? null}::uuid, ${i.icon ?? null}, ${i.color ?? null}, ${pos?.n ?? 0}, ${v.userId}::uuid, ${v.userId}::uuid)
    RETURNING id, name, scope, owner_id, tree_id, parent_id, icon, color, position, version`);
  ctx.audit({ type: "ws_folder", id, details: { action: "create", scope: i.scope } });
  await emitFolder(ctx, { scope: i.scope, treeId: p.managerId, ownerId: v.userId, id }, "created");
  return folderOut(r.rows[0] as unknown as FolderRow);
}

export const UpdateFolderInput = z.object({
  id: Id,
  version: z.coerce.number().int().min(1),
  name: z.string().trim().min(1).max(120).optional(),
  parent_id: Id.nullable().optional(),
  icon: z.string().max(60).nullable().optional(),
  color: z.string().max(30).nullable().optional(),
});

export async function updateFolder(ctx: Ctx, i: z.output<typeof UpdateFolderInput>): Promise<z.infer<typeof FolderOut>> {
  const { f, v, p } = await loadFolder(ctx, i.id);
  const set: Record<string, unknown> = {};
  if (i.name !== undefined) set.name = i.name;
  if (i.icon !== undefined) set.icon = i.icon;
  if (i.color !== undefined) set.color = i.color;
  if (i.parent_id !== undefined && i.parent_id !== f.parent_id) {
    if (i.parent_id) await checkParent(ctx, f.scope, { treeId: p.managerId, ownerId: v.userId }, i.parent_id, f.id);
    set.parentId = i.parent_id;
  }
  const row = (await versionedUpdate(ctx.db, wsFolders, { id: f.id, expectedVersion: i.version, set, actor: actorRef(ctx), where: systemScope() })) as unknown as Record<string, unknown>;
  ctx.audit({ type: "ws_folder", id: f.id, details: { action: "update", fields: Object.keys(set) } });
  await emitFolder(ctx, { scope: f.scope, treeId: f.tree_id, ownerId: f.owner_id, id: f.id }, "updated");
  return folderOut({ ...f, name: row.name as string, parent_id: row.parentId as string | null, icon: row.icon as string | null, color: row.color as string | null, version: row.version as number });
}

/** Deleting a folder never deletes a list: its lists go to the root, its sub-folders move up to its parent (design 2.2). */
export async function deleteFolder(ctx: Ctx, i: { id: string }): Promise<{ id: string; lists_released: number }> {
  const { f } = await loadFolder(ctx, i.id);
  let released = 0;
  if (f.scope === "shared") {
    const r = await ctx.db.execute(sql`UPDATE ws_lists SET folder_id = NULL, updated_at = now(), version = version + 1 WHERE /*scope:system*/ folder_id = ${f.id}::uuid RETURNING id`);
    released = r.rows.length;
  } else {
    const r = await ctx.db.execute(sql`DELETE FROM ws_list_folder_links WHERE /*scope:system*/ folder_id = ${f.id}::uuid RETURNING list_id`);
    released = r.rows.length;
  }
  await ctx.db.execute(sql`UPDATE ws_folders SET parent_id = ${f.parent_id}::uuid, updated_at = now(), version = version + 1 WHERE /*scope:system*/ parent_id = ${f.id}::uuid AND deleted_at IS NULL`);
  await ctx.db.execute(sql`DELETE FROM ws_folders WHERE /*scope:system*/ id = ${f.id}::uuid`);
  ctx.audit({ type: "ws_folder", id: f.id, details: { action: "delete", lists_released: released } });
  await emitFolder(ctx, { scope: f.scope, treeId: f.tree_id, ownerId: f.owner_id, id: f.id }, "deleted");
  return { id: f.id, lists_released: released };
}

/** Puts the sibling folders under one parent in the given order (design 2.2: the order is the person's own). */
export async function reorderFolders(ctx: Ctx, i: { scope: "shared" | "personal"; parent_id?: string | null; ids: string[] }): Promise<{ ids: string[] }> {
  const { v, p } = await who(ctx);
  if (i.scope === "shared" && !v.isManager && !v.isLeader) throw new AppError("forbidden", "Chỉ Manager hoặc Leader sắp xếp được thư mục chung.");
  const own = i.scope === "personal" ? sql`owner_id = ${v.userId}::uuid` : sql`tree_id = ${p.managerId}::uuid`;
  const r = await ctx.db.execute(sql`SELECT id FROM ws_folders WHERE /*scope:system*/ deleted_at IS NULL AND scope = ${i.scope} AND ${own} AND parent_id IS NOT DISTINCT FROM ${i.parent_id ?? null}::uuid`);
  const have = new Set((r.rows as { id: string }[]).map((x) => x.id));
  if (new Set(i.ids).size !== i.ids.length || i.ids.some((x) => !have.has(x))) throw invalid("reorder_invalid", "Danh sách thư mục không khớp với các thư mục cùng cấp.");
  for (const [n, id] of i.ids.entries()) await ctx.db.execute(sql`UPDATE ws_folders SET position = ${n}, version = version + 1, updated_at = now() WHERE /*scope:system*/ id = ${id}::uuid`);
  await emitFolder(ctx, { scope: i.scope, treeId: p.managerId, ownerId: v.userId, id: null }, "reordered");
  return { ids: i.ids };
}

/**
 * The folders of the caller (shared ones of the tree, their own) with the lists they may see in each. A folder never grants access: a list the caller
 * cannot open is not shown, and a shared folder left with no visible list (itself and below) is hidden, except for Manager and Leader who manage them.
 */
export async function listFolders(ctx: Ctx) {
  const { v, p } = await who(ctx);
  const fr = await ctx.db.execute(sql`SELECT id, name, scope, owner_id, tree_id, parent_id, icon, color, position, version FROM ws_folders WHERE /*scope:system*/ deleted_at IS NULL
    AND ((scope = 'personal' AND owner_id = ${v.userId}::uuid) OR (scope = 'shared' AND tree_id = ${p.managerId ?? null}::uuid)) ORDER BY position, id`);
  const folders = fr.rows as unknown as FolderRow[];
  const shared = await ctx.db.execute(sql`SELECT l.id, l.folder_id FROM ws_lists l LEFT JOIN ws_list_members m ON m.list_id = l.id AND m.user_id = ${v.userId}::uuid
    WHERE l.deleted_at IS NULL AND l.folder_id IS NOT NULL AND ${openableListSql(v, p)}`);
  const mine = await ctx.db.execute(sql`SELECT l.id, fl.folder_id FROM ws_list_folder_links fl JOIN ws_lists l ON l.id = fl.list_id LEFT JOIN ws_list_members m ON m.list_id = l.id AND m.user_id = ${v.userId}::uuid
    WHERE fl.user_id = ${v.userId}::uuid AND l.deleted_at IS NULL AND ${openableListSql(v, p)}`);
  const lists = new Map<string, string[]>();
  for (const r of [...(shared.rows as { id: string; folder_id: string }[]), ...(mine.rows as { id: string; folder_id: string }[])]) lists.set(r.folder_id, [...(lists.get(r.folder_id) ?? []), r.id]);
  const children = new Map<string, string[]>();
  for (const f of folders) if (f.parent_id) children.set(f.parent_id, [...(children.get(f.parent_id) ?? []), f.id]);
  const hasLists = (id: string): boolean => (lists.get(id)?.length ?? 0) > 0 || (children.get(id) ?? []).some(hasLists);
  const manages = v.isManager || v.isLeader;
  const items = folders.filter((f) => f.scope === "personal" || manages || hasLists(f.id)).map((f) => ({ ...folderOut(f), list_ids: lists.get(f.id) ?? [], can_change: canChangeFolder(v, p, f) }));
  return { items };
}

/** The caller's own placement of a list in one of their personal folders (any list they can open; `null` takes it out). */
export async function setPersonalFolder(ctx: Ctx, i: { list_id: string; folder_id: string | null }): Promise<{ list_id: string; folder_id: string | null }> {
  const a = await loadList(ctx, i.list_id, "open");
  if (i.folder_id) {
    const r = await ctx.db.execute(sql`SELECT 1 FROM ws_folders WHERE /*scope:system*/ id = ${i.folder_id}::uuid AND scope = 'personal' AND owner_id = ${a.v.userId}::uuid AND deleted_at IS NULL`);
    if (r.rows.length === 0) throw invalid("folder_invalid", "Thư mục riêng không có.");
    await ctx.db.execute(sql`INSERT INTO ws_list_folder_links (user_id, list_id, folder_id) VALUES (${a.v.userId}::uuid, ${i.list_id}::uuid, ${i.folder_id}::uuid) /*scope:system*/
      ON CONFLICT (user_id, list_id) DO UPDATE SET folder_id = EXCLUDED.folder_id`);
  } else await ctx.db.execute(sql`DELETE FROM ws_list_folder_links WHERE /*scope:system*/ user_id = ${a.v.userId}::uuid AND list_id = ${i.list_id}::uuid`);
  await emitFolder(ctx, { scope: "personal", treeId: null, ownerId: a.v.userId, id: i.folder_id }, "list_placed");
  return { list_id: i.list_id, folder_id: i.folder_id };
}

/** Pins (or unpins) a list for the caller only: it goes to the top of their sidebar. */
export async function pinList(ctx: Ctx, i: { list_id: string; pinned: boolean }): Promise<{ list_id: string; pinned: boolean }> {
  const a = await loadList(ctx, i.list_id, "open");
  if (i.pinned) await ctx.db.execute(sql`INSERT INTO ws_list_pins (user_id, list_id) VALUES (${a.v.userId}::uuid, ${i.list_id}::uuid) /*scope:system*/ ON CONFLICT DO NOTHING`);
  else await ctx.db.execute(sql`DELETE FROM ws_list_pins WHERE /*scope:system*/ user_id = ${a.v.userId}::uuid AND list_id = ${i.list_id}::uuid`);
  return { list_id: i.list_id, pinned: i.pinned };
}

// ---- sections (design 2.4) --------------------------------------------------------------------------------------------------------------------

const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày dạng YYYY-MM-DD.");
export const SectionOut = z.object({ id: Id, list_id: Id, name: z.string(), description: z.string().nullable(), due_date: z.string().nullable(), position: z.number().int(), approval: z.string().nullable(), default_approver_id: Id.nullable(), version: z.number().int() });
type SectionRow = typeof wsSections.$inferSelect;
const sectionOut = (s: SectionRow): z.infer<typeof SectionOut> => ({ id: s.id, list_id: s.listId, name: s.name, description: s.description, due_date: s.dueDate, position: s.position, approval: s.approval, default_approver_id: s.defaultApproverId, version: s.version });

/** Who edits the sections of a list: Quản lý list, Manager of the tree, and a role the matrix turns on (design 2.4, 4.1). */
async function canEditSections(ctx: Ctx, listId: string) {
  const a = await loadList(ctx, listId, "open");
  if (!a.canManage && !roleAllows(await permissionMatrix(ctx.db, listId), a.role, "edit_sections")) throw new AppError("forbidden", "Bạn không sửa được nhóm công việc của list này.");
  return a;
}

export const CreateSectionInput = z.object({ list_id: Id, name: z.string().trim().min(1, "Tên nhóm không được để trống.").max(120), description: z.string().max(500).nullish(), due_date: DateStr.nullish(), approval: z.enum(["required", "none"]).nullish(), default_approver_id: Id.nullish() });

export async function createSection(ctx: Ctx, i: z.output<typeof CreateSectionInput>): Promise<z.infer<typeof SectionOut>> {
  const a = await canEditSections(ctx, i.list_id);
  await checkApprover(ctx, i.default_approver_id);
  const [pos] = (await ctx.db.execute(sql`SELECT coalesce(max(position), -1) + 1 AS n FROM ws_sections WHERE /*scope:system*/ list_id = ${i.list_id}::uuid AND deleted_at IS NULL`)).rows as { n: number }[];
  const [row] = await ctx.db.insert(wsSections).values({ id: newId(), createdBy: a.v.userId, updatedBy: a.v.userId, listId: i.list_id, name: i.name, description: i.description ?? null, dueDate: i.due_date ?? null, position: pos?.n ?? 0, approval: i.approval ?? null, defaultApproverId: i.default_approver_id ?? null }).returning();
  ctx.audit({ type: "ws_list", id: i.list_id, details: { action: "section_create" } });
  await emitList(ctx, a.list, "sections_changed");
  return sectionOut(row!);
}

async function loadSection(ctx: Ctx, id: string): Promise<{ s: SectionRow; a: Awaited<ReturnType<typeof canEditSections>> }> {
  const [s] = await ctx.db.select().from(wsSections).where(and(systemScope(), eq(wsSections.id, id), isNull(wsSections.deletedAt))).limit(1);
  if (!s) throw new AppError("not_found", "Không tìm thấy nhóm này.");
  return { s, a: await canEditSections(ctx, s.listId) };
}

export const UpdateSectionInput = z.object({
  id: Id,
  version: z.coerce.number().int().min(1),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(500).nullable().optional(),
  due_date: DateStr.nullable().optional(),
  /** `null` = follow the list. */
  approval: z.enum(["required", "none"]).nullable().optional(),
  default_approver_id: Id.nullable().optional(),
});

export async function updateSection(ctx: Ctx, i: z.output<typeof UpdateSectionInput>): Promise<z.infer<typeof SectionOut>> {
  const { s, a } = await loadSection(ctx, i.id);
  const set: Record<string, unknown> = {};
  if (i.name !== undefined) set.name = i.name;
  if (i.description !== undefined) set.description = i.description;
  if (i.due_date !== undefined) set.dueDate = i.due_date;
  if (i.approval !== undefined) set.approval = i.approval;
  if (i.default_approver_id !== undefined) {
    await checkApprover(ctx, i.default_approver_id);
    set.defaultApproverId = i.default_approver_id;
  }
  const row = (await versionedUpdate(ctx.db, wsSections, { id: s.id, expectedVersion: i.version, set, actor: actorRef(ctx), where: systemScope() })) as unknown as SectionRow;
  ctx.audit({ type: "ws_list", id: s.listId, details: { action: "section_update", fields: Object.keys(set) } });
  await emitList(ctx, a.list, "sections_changed");
  return sectionOut(row);
}

/** Deleting a section never deletes a task: its tasks (and their sub-tasks) go to "Không có nhóm". */
export async function deleteSection(ctx: Ctx, i: { id: string }): Promise<{ id: string; tasks_released: number }> {
  const { s, a } = await loadSection(ctx, i.id);
  const rows = await ctx.db
    .update(wsTasks)
    .set({ sectionId: null, updatedAt: new Date(), updatedBy: ctx.actor.userId, version: sql`${wsTasks.version} + 1` })
    .where(and(systemScope(), eq(wsTasks.sectionId, s.id), isNull(wsTasks.deletedAt)))
    .returning();
  for (const t of rows) {
    const ch: Change[] = [{ field: "section_id", old: s.id, new: null }];
    await logHistory(ctx, t.id, ch);
    await emitTaskUpdated(ctx, t, ch);
  }
  await ctx.db.update(wsSections).set({ deletedAt: new Date(), deletedBy: ctx.actor.userId, updatedAt: new Date(), updatedBy: ctx.actor.userId, version: sql`${wsSections.version} + 1` }).where(and(systemScope(), eq(wsSections.id, s.id)));
  ctx.audit({ type: "ws_list", id: s.listId, details: { action: "section_delete", tasks_released: rows.length } });
  await emitList(ctx, a.list, "sections_changed");
  return { id: s.id, tasks_released: rows.length };
}

export async function reorderSections(ctx: Ctx, i: { list_id: string; ids: string[] }): Promise<{ ids: string[] }> {
  const a = await canEditSections(ctx, i.list_id);
  const r = await ctx.db.execute(sql`SELECT id FROM ws_sections WHERE /*scope:system*/ list_id = ${i.list_id}::uuid AND deleted_at IS NULL`);
  const have = new Set((r.rows as { id: string }[]).map((x) => x.id));
  if (new Set(i.ids).size !== i.ids.length || i.ids.length !== have.size || i.ids.some((x) => !have.has(x))) throw invalid("reorder_invalid", "Danh sách nhóm phải gồm đủ các nhóm của list.");
  for (const [n, id] of i.ids.entries()) await ctx.db.execute(sql`UPDATE ws_sections SET position = ${n}, version = version + 1, updated_at = now() WHERE /*scope:system*/ id = ${id}::uuid`);
  await emitList(ctx, a.list, "sections_changed");
  return { ids: i.ids };
}
