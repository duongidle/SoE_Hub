import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { newId, wsTags, type Executor } from "@soe/db";
import { systemScope } from "../../auth/access";
import { emitTaskUpdated } from "./events";
import { nameKey } from "./lists";
import { loadTask, logHistory, rightsOf, type Ctx, type TaskRow } from "./tasks";
import { viewerOf, type Viewer } from "./visibility";

/**
 * Tags (design module10 9.5), one level: shared tags of a tree (Manager, Leader and list managers make them) and personal tags (only the owner sees,
 * uses and filters by them). A personal tag put on somebody else's task is visible to its owner only: it is never copied into the shared task history
 * or events. Names are NFC, found without accents.
 */
const Id = z.uuid();
type TagRow = typeof wsTags.$inferSelect;
const invalid = (reason: string, message: string, details: Record<string, unknown> = {}): AppError => new AppError("validation_error", message, { reason, ...details });

export const TagOut = z.object({ id: Id, scope: z.enum(["shared", "personal"]), name: z.string(), color: z.string().nullable(), used: z.number().int().optional() });
const tagOut = (t: TagRow, used?: number): z.infer<typeof TagOut> => ({ id: t.id, scope: t.scope as "shared" | "personal", name: t.name, color: t.color, ...(used !== undefined ? { used } : {}) });
const cleanName = (n: string): string => n.normalize("NFC").trim().replace(/\s+/g, " ");
const NameField = z.string().trim().min(1, "Tên tag không được để trống.").max(60);

/** Manager, Leader, or a person who manages some list of the tree makes, renames and deletes shared tags. */
async function canManageShared(ctx: Ctx, v: Viewer, treeId: string): Promise<boolean> {
  if (v.isManager || v.isLeader) return true;
  const r = await ctx.db.execute(sql`SELECT 1 FROM ws_list_members m JOIN ws_lists l ON l.id = m.list_id /*scope:system*/ WHERE m.user_id = ${v.userId}::uuid AND m.role = 'manager' AND l.tree_id = ${treeId}::uuid AND l.deleted_at IS NULL LIMIT 1`);
  return r.rows.length > 0;
}

async function who(ctx: Ctx) {
  const v = await viewerOf(ctx);
  if (!v.member) throw new AppError("forbidden", "Bạn không dùng được Workhub.");
  const p = await ctx.access.requirePrincipal();
  if (!p.managerId) throw invalid("no_tree", "Bạn chưa thuộc cây tổ chức nào.");
  return { v, treeId: p.managerId };
}

/** A tag the caller may use: a shared tag of their tree, or their own. Else `not_found` (no hint that someone else's tag exists). */
async function loadTag(ctx: Ctx, id: string): Promise<{ tag: TagRow; v: Viewer; treeId: string }> {
  const { v, treeId } = await who(ctx);
  const [tag] = await ctx.db.select().from(wsTags).where(and(systemScope(), eq(wsTags.id, id), isNull(wsTags.deletedAt))).limit(1);
  const ok = !!tag && ((tag.scope === "shared" && tag.treeId === treeId) || (tag.scope === "personal" && tag.ownerId === v.userId));
  if (!tag || !ok) throw new AppError("not_found", "Không tìm thấy tag này.");
  return { tag, v, treeId };
}

export const CreateTagInput = z.object({ name: NameField, scope: z.enum(["shared", "personal"]).default("personal"), color: z.string().max(30).nullish() });

export async function createTag(ctx: Ctx, i: z.output<typeof CreateTagInput>): Promise<z.infer<typeof TagOut>> {
  const { v, treeId } = await who(ctx);
  if (i.scope === "shared" && !(await canManageShared(ctx, v, treeId))) throw new AppError("forbidden", "Chỉ Manager, Leader hoặc Quản lý list tạo được tag chung.");
  const name = cleanName(i.name);
  const norm = nameKey(name);
  const dup = i.scope === "shared"
    ? await ctx.db.execute(sql`SELECT 1 FROM ws_tags WHERE /*scope:system*/ scope = 'shared' AND tree_id = ${treeId}::uuid AND name_norm = ${norm} AND deleted_at IS NULL`)
    : await ctx.db.execute(sql`SELECT 1 FROM ws_tags WHERE /*scope:system*/ scope = 'personal' AND owner_id = ${v.userId}::uuid AND name_norm = ${norm} AND deleted_at IS NULL`);
  if (dup.rows.length > 0) throw invalid("tag_name_taken", "Tag này đã có.");
  const [row] = await ctx.db.insert(wsTags).values({ id: newId(), createdBy: v.userId, updatedBy: v.userId, scope: i.scope, treeId: i.scope === "shared" ? treeId : null, ownerId: i.scope === "personal" ? v.userId : null, name, nameNorm: norm, color: i.color ?? null }).returning();
  ctx.audit({ type: "ws_tag", id: row!.id, details: { action: "create", scope: i.scope } });
  return tagOut(row!);
}

export const UpdateTagInput = z.object({ id: Id, name: NameField.optional(), color: z.string().max(30).nullable().optional() });

export async function updateTag(ctx: Ctx, i: z.output<typeof UpdateTagInput>): Promise<z.infer<typeof TagOut>> {
  const { tag, v, treeId } = await loadTag(ctx, i.id);
  if (tag.scope === "shared" && !(await canManageShared(ctx, v, treeId))) throw new AppError("forbidden", "Chỉ Manager, Leader hoặc Quản lý list sửa được tag chung.");
  const set: Record<string, unknown> = {};
  if (i.name !== undefined) {
    const name = cleanName(i.name);
    const norm = nameKey(name);
    if (norm !== tag.nameNorm) {
      const dup = tag.scope === "shared"
        ? await ctx.db.execute(sql`SELECT 1 FROM ws_tags WHERE /*scope:system*/ scope = 'shared' AND tree_id = ${treeId}::uuid AND name_norm = ${norm} AND deleted_at IS NULL AND id <> ${tag.id}::uuid`)
        : await ctx.db.execute(sql`SELECT 1 FROM ws_tags WHERE /*scope:system*/ scope = 'personal' AND owner_id = ${v.userId}::uuid AND name_norm = ${norm} AND deleted_at IS NULL AND id <> ${tag.id}::uuid`);
      if (dup.rows.length > 0) throw invalid("tag_name_taken", "Tag này đã có.");
    }
    set.name = name;
    set.nameNorm = norm;
  }
  if (i.color !== undefined) set.color = i.color;
  const [row] = await ctx.db.update(wsTags).set({ ...set, updatedAt: new Date(), updatedBy: v.userId, version: sql`${wsTags.version} + 1` }).where(and(systemScope(), eq(wsTags.id, tag.id))).returning();
  ctx.audit({ type: "ws_tag", id: tag.id, details: { action: "update", fields: Object.keys(set) } });
  return tagOut(row!);
}

/** Deleting a tag removes it from every task. A tag in use asks first (`conflict` `tag_in_use`, with the count); then call again with `confirm`. */
export async function deleteTag(ctx: Ctx, i: { id: string; confirm?: boolean }): Promise<{ id: string; removed_from: number }> {
  const { tag, v, treeId } = await loadTag(ctx, i.id);
  if (tag.scope === "shared" && !(await canManageShared(ctx, v, treeId))) throw new AppError("forbidden", "Chỉ Manager, Leader hoặc Quản lý list xoá được tag chung.");
  const [c] = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM ws_task_tags WHERE /*scope:system*/ tag_id = ${tag.id}::uuid`)).rows as { n: number }[];
  const n = c?.n ?? 0;
  if (n > 0 && !i.confirm) throw new AppError("conflict", `Tag đang gắn ở ${n} việc: xoá thì gỡ khỏi các việc đó.`, { reason: "tag_in_use", tasks: n });
  if (tag.scope === "shared" && n > 0) {
    await ctx.db.execute(sql`INSERT INTO ws_task_history (id, task_id, actor_id, via, connection_name, field, old_value) /*scope:system*/
      SELECT gen_random_uuid(), task_id, ${v.userId}::uuid, ${ctx.actor.via}, ${ctx.actor.connectionName ?? null}, 'tag_removed', jsonb_build_object('tag_id', ${tag.id}::text, 'name', ${tag.name}::text) FROM ws_task_tags WHERE tag_id = ${tag.id}::uuid`);
  }
  await ctx.db.execute(sql`DELETE FROM ws_task_tags WHERE /*scope:system*/ tag_id = ${tag.id}::uuid`);
  await ctx.db.execute(sql`DELETE FROM ws_tags WHERE /*scope:system*/ id = ${tag.id}::uuid`);
  ctx.audit({ type: "ws_tag", id: tag.id, details: { action: "delete", scope: tag.scope, removed_from: n } });
  return { id: tag.id, removed_from: n };
}

export async function listTags(ctx: Ctx, i: { q?: string }) {
  const { v, treeId } = await who(ctx);
  const q = i.q ? nameKey(i.q) : null;
  const r = await ctx.db.execute(sql`SELECT t.id, t.scope, t.name, t.color, (SELECT count(*)::int FROM ws_task_tags x WHERE x.tag_id = t.id) AS used FROM ws_tags t /*scope:system*/
    WHERE t.deleted_at IS NULL AND ((t.scope = 'shared' AND t.tree_id = ${treeId}::uuid) OR (t.scope = 'personal' AND t.owner_id = ${v.userId}::uuid))
      ${q ? sql`AND t.name_norm LIKE ${"%" + q.replace(/[%_\\]/g, "\\$&") + "%"}` : sql``} ORDER BY t.scope DESC, t.name_norm LIMIT 500`);
  return { items: r.rows as { id: string; scope: string; name: string; color: string | null; used: number }[] };
}

/** The tags of a task the viewer sees: the shared ones, and the viewer's own. */
export async function tagsOf(db: Executor, taskId: string, viewerId: string): Promise<z.infer<typeof TagOut>[]> {
  const r = await db.execute(sql`SELECT t.id, t.scope, t.name, t.color FROM ws_task_tags x JOIN ws_tags t ON t.id = x.tag_id /*scope:system*/
    WHERE x.task_id = ${taskId}::uuid AND (t.scope = 'shared' OR t.owner_id = ${viewerId}::uuid) ORDER BY t.scope DESC, t.name_norm`);
  return (r.rows as { id: string; scope: "shared" | "personal"; name: string; color: string | null }[]).map((x) => ({ id: x.id, scope: x.scope, name: x.name, color: x.color }));
}

/** Who may put or take off a SHARED tag: giver, receiver, list manager, or anyone who edits the task (design 9.5). A personal tag: whoever sees the task. */
async function mayTag(ctx: Ctx, v: Viewer, t: TaskRow, tag: TagRow): Promise<boolean> {
  if (tag.scope === "personal") return true;
  const r = await rightsOf(ctx, v, t);
  return r.full || r.isAssigner || r.isAssignee || r.listRole === "manager";
}

/** Puts tags on a task (create, add). Returns what was newly added. */
export async function attachTags(ctx: Ctx, v: Viewer, t: TaskRow, tagIds: string[]): Promise<void> {
  for (const id of [...new Set(tagIds)]) await addTag(ctx, v, t, id);
}

async function addTag(ctx: Ctx, v: Viewer, t: TaskRow, tagId: string): Promise<boolean> {
  const { tag } = await loadTag(ctx, tagId);
  if (!(await mayTag(ctx, v, t, tag))) throw new AppError("forbidden", "Bạn không gắn được tag chung lên việc này.", { reason: "field_forbidden", field: "tags" });
  const r = await ctx.db.execute(sql`INSERT INTO ws_task_tags (task_id, tag_id, added_by) VALUES (${t.id}::uuid, ${tag.id}::uuid, ${v.userId}::uuid) /*scope:system*/ ON CONFLICT DO NOTHING RETURNING tag_id`);
  if (r.rows.length === 0) return false;
  if (tag.scope === "shared") {
    const ch = [{ field: "tag_added", old: null, new: { tag_id: tag.id, name: tag.name } }];
    await logHistory(ctx, t.id, ch);
    await emitTaskUpdated(ctx, t, ch);
  }
  return true;
}

export async function taskTagAdd(ctx: Ctx, i: { id: string; tag_id: string }) {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  await addTag(ctx, v, t, i.tag_id);
  return { tags: await tagsOf(ctx.db, t.id, v.userId) };
}

export async function taskTagRemove(ctx: Ctx, i: { id: string; tag_id: string }) {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  const { tag } = await loadTag(ctx, i.tag_id);
  if (!(await mayTag(ctx, v, t, tag))) throw new AppError("forbidden", "Bạn không gỡ được tag chung khỏi việc này.", { reason: "field_forbidden", field: "tags" });
  const r = await ctx.db.execute(sql`DELETE FROM ws_task_tags WHERE /*scope:system*/ task_id = ${t.id}::uuid AND tag_id = ${tag.id}::uuid RETURNING tag_id`);
  if (r.rows.length > 0 && tag.scope === "shared") {
    const ch = [{ field: "tag_removed", old: { tag_id: tag.id, name: tag.name }, new: null }];
    await logHistory(ctx, t.id, ch);
    await emitTaskUpdated(ctx, t, ch);
  }
  return { tags: await tagsOf(ctx.db, t.id, v.userId) };
}
