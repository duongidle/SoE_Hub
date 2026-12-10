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

/** `parent_id`: the tag above (`#khách/ngân-hàng` is the parent of `kỳ-1`); `path`: the names from the top, joined by "/". */
export const TagOut = z.object({ id: Id, scope: z.enum(["shared", "personal"]), name: z.string(), color: z.string().nullable(), parent_id: Id.nullable().optional(), path: z.string().optional(), used: z.number().int().optional() });
const tagOut = (t: TagRow, used?: number, path?: string): z.infer<typeof TagOut> => ({ id: t.id, scope: t.scope as "shared" | "personal", name: t.name, color: t.color, parent_id: t.parentId, path: path ?? t.name, ...(used !== undefined ? { used } : {}) });
const cleanName = (n: string): string => n.normalize("NFC").trim().replace(/\s+/g, " ");
/** One name of the tree: no "/" (it separates the levels in a path). */
const NameField = z.string().trim().min(1, "Tên tag không được để trống.").max(60).refine((n) => !n.includes("/"), "Tên tag không chứa dấu \"/\" (dấu này ngăn các tầng).");
export const MAX_TAG_DEPTH = 6;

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

/** The names of a tag from the top, joined by "/": a correlated sub-query over the column `idCol` of a tag. */
const pathOf = (idCol: string) => sql.raw(`(WITH RECURSIVE up AS (SELECT pg.id, pg.parent_id, pg.name, 1 AS n FROM ws_tags pg WHERE pg.id = ${idCol} UNION ALL SELECT p.id, p.parent_id, p.name, up.n + 1 FROM ws_tags p JOIN up ON p.id = up.parent_id) SELECT string_agg(name, '/' ORDER BY n DESC) FROM up)`);

/** The tags and all their descendants (a filter by a parent tag includes the children, design 9.5). Deleted tags are skipped. */
export async function tagWithDescendants(db: Executor, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const r = await db.execute(sql`WITH RECURSIVE d AS (SELECT id FROM ws_tags WHERE /*scope:system*/ id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND deleted_at IS NULL
      UNION SELECT c.id FROM ws_tags c JOIN d ON c.parent_id = d.id WHERE c.deleted_at IS NULL) SELECT id FROM d`);
  return (r.rows as { id: string }[]).map((x) => x.id);
}

/** Depth of a tag (1 = top) and the height of the subtree under it (0 = no child). */
async function depthOf(db: Executor, id: string): Promise<number> {
  const r = await db.execute(sql`WITH RECURSIVE up AS (SELECT id, parent_id, 1 AS n FROM ws_tags WHERE /*scope:system*/ id = ${id}::uuid UNION ALL SELECT p.id, p.parent_id, up.n + 1 FROM ws_tags p JOIN up ON p.id = up.parent_id) SELECT max(n)::int AS n FROM up`);
  return (r.rows[0] as { n: number | null }).n ?? 1;
}
async function heightUnder(db: Executor, id: string): Promise<number> {
  const r = await db.execute(sql`WITH RECURSIVE d AS (SELECT id, 0 AS n FROM ws_tags WHERE /*scope:system*/ id = ${id}::uuid UNION ALL SELECT c.id, d.n + 1 FROM ws_tags c JOIN d ON c.parent_id = d.id WHERE c.deleted_at IS NULL) SELECT max(n)::int AS n FROM d`);
  return (r.rows[0] as { n: number | null }).n ?? 0;
}

async function siblingTaken(ctx: Ctx, o: { scope: string; treeId: string; ownerId: string; parentId: string | null; norm: string; exceptId?: string }): Promise<boolean> {
  const owner = o.scope === "shared" ? sql`tree_id = ${o.treeId}::uuid` : sql`owner_id = ${o.ownerId}::uuid`;
  const r = await ctx.db.execute(sql`SELECT 1 FROM ws_tags WHERE /*scope:system*/ scope = ${o.scope} AND ${owner} AND parent_id IS NOT DISTINCT FROM ${o.parentId}::uuid AND name_norm = ${o.norm} AND deleted_at IS NULL
    ${o.exceptId ? sql`AND id <> ${o.exceptId}::uuid` : sql``}`);
  return r.rows.length > 0;
}

/** The parent of a new or moved tag: a tag the caller may use, of the same scope, not too deep. */
async function checkParent(ctx: Ctx, parentId: string, scope: string, below = 0): Promise<TagRow> {
  const { tag: parent } = await loadTag(ctx, parentId);
  if (parent.scope !== scope) throw invalid("tag_parent_scope", "Tag cha phải cùng loại (chung hoặc riêng).");
  if ((await depthOf(ctx.db, parent.id)) + 1 + below > MAX_TAG_DEPTH) throw invalid("tag_too_deep", `Tag tối đa ${MAX_TAG_DEPTH} tầng.`);
  return parent;
}

export const CreateTagInput = z.object({ name: NameField, scope: z.enum(["shared", "personal"]).default("personal"), color: z.string().max(30).nullish(), parent_id: Id.nullish() });

export async function createTag(ctx: Ctx, i: z.output<typeof CreateTagInput>): Promise<z.infer<typeof TagOut>> {
  const { v, treeId } = await who(ctx);
  if (i.scope === "shared" && !(await canManageShared(ctx, v, treeId))) throw new AppError("forbidden", "Chỉ Manager, Leader hoặc Quản lý list tạo được tag chung.");
  const parent = i.parent_id ? await checkParent(ctx, i.parent_id, i.scope) : null;
  const name = cleanName(i.name);
  const norm = nameKey(name);
  if (await siblingTaken(ctx, { scope: i.scope, treeId, ownerId: v.userId, parentId: parent?.id ?? null, norm })) throw invalid("tag_name_taken", "Tag này đã có.");
  const [row] = await ctx.db.insert(wsTags).values({ id: newId(), createdBy: v.userId, updatedBy: v.userId, scope: i.scope, treeId: i.scope === "shared" ? treeId : null, ownerId: i.scope === "personal" ? v.userId : null, name, nameNorm: norm, color: i.color ?? null, parentId: parent?.id ?? null }).returning();
  ctx.audit({ type: "ws_tag", id: row!.id, details: { action: "create", scope: i.scope } });
  return tagOut(row!);
}

/** Splits `khách/ngân hàng/kỳ 1` into clean names (empty parts dropped). */
export function splitTagPath(path: string): string[] {
  return path.split("/").map(cleanName).filter((x) => x !== "");
}

export const EnsureTagInput = z.object({ path: z.string().trim().min(1).max(400), scope: z.enum(["shared", "personal"]).default("personal"), color: z.string().max(30).nullish() });

/** The tag at a path, making the levels that are missing (`#a/b/c` of the quick add). A path that already exists changes nothing and needs no right to make tags. */
export async function ensureTagPath(ctx: Ctx, i: z.output<typeof EnsureTagInput>): Promise<z.infer<typeof TagOut> & { created: number }> {
  const parts = splitTagPath(i.path);
  if (parts.length === 0) throw invalid("tag_path_empty", "Đường dẫn tag trống.");
  if (parts.length > MAX_TAG_DEPTH) throw invalid("tag_too_deep", `Tag tối đa ${MAX_TAG_DEPTH} tầng.`);
  for (const p of parts) NameField.parse(p);
  const { v, treeId } = await who(ctx);
  let parentId: string | null = null;
  let created = 0;
  let last: TagRow | null = null;
  for (const name of parts) {
    const norm = nameKey(name);
    const owner = i.scope === "shared" ? sql`tree_id = ${treeId}::uuid` : sql`owner_id = ${v.userId}::uuid`;
    const [hit] = (await ctx.db.execute(sql`SELECT * FROM ws_tags WHERE /*scope:system*/ scope = ${i.scope} AND ${owner} AND parent_id IS NOT DISTINCT FROM ${parentId}::uuid AND name_norm = ${norm} AND deleted_at IS NULL`)).rows as { id: string }[];
    if (hit) {
      parentId = hit.id;
      continue;
    }
    last = await createTagRow(ctx, { name, scope: i.scope, parentId, color: null }, v, treeId);
    parentId = last.id;
    created++;
  }
  if (last && i.color) await ctx.db.update(wsTags).set({ color: i.color }).where(and(systemScope(), eq(wsTags.id, last.id)));
  const [leaf] = await ctx.db.select().from(wsTags).where(and(systemScope(), eq(wsTags.id, parentId!))).limit(1);
  return { ...tagOut(leaf!, undefined, parts.join("/")), path: await pathText(ctx.db, leaf!.id), created };
}

async function createTagRow(ctx: Ctx, o: { name: string; scope: "shared" | "personal"; parentId: string | null; color: string | null }, v: Viewer, treeId: string): Promise<TagRow> {
  if (o.scope === "shared" && !(await canManageShared(ctx, v, treeId))) throw new AppError("forbidden", "Chỉ Manager, Leader hoặc Quản lý list tạo được tag chung.");
  const [row] = await ctx.db.insert(wsTags).values({ id: newId(), createdBy: v.userId, updatedBy: v.userId, scope: o.scope, treeId: o.scope === "shared" ? treeId : null, ownerId: o.scope === "personal" ? v.userId : null, name: o.name, nameNorm: nameKey(o.name), color: o.color, parentId: o.parentId }).returning();
  ctx.audit({ type: "ws_tag", id: row!.id, details: { action: "create", scope: o.scope } });
  return row!;
}

async function pathText(db: Executor, id: string): Promise<string> {
  const r = await db.execute(sql`SELECT ${pathOf("g.id")} AS path FROM ws_tags g /*scope:system*/ WHERE g.id = ${id}::uuid`);
  return (r.rows[0] as { path: string }).path;
}

export const UpdateTagInput = z.object({ id: Id, name: NameField.optional(), color: z.string().max(30).nullable().optional(), parent_id: Id.nullable().optional() });

export async function updateTag(ctx: Ctx, i: z.output<typeof UpdateTagInput>): Promise<z.infer<typeof TagOut>> {
  const { tag, v, treeId } = await loadTag(ctx, i.id);
  if (tag.scope === "shared" && !(await canManageShared(ctx, v, treeId))) throw new AppError("forbidden", "Chỉ Manager, Leader hoặc Quản lý list sửa được tag chung.");
  const set: Record<string, unknown> = {};
  let parentId = tag.parentId;
  if (i.parent_id !== undefined && i.parent_id !== tag.parentId) {
    if (i.parent_id !== null) {
      // The new parent must not be the tag itself or one of its descendants (a cycle), and the whole subtree must still fit.
      if ((await tagWithDescendants(ctx.db, [tag.id])).includes(i.parent_id)) throw invalid("tag_cycle", "Không đặt tag vào chính nó hay tag con của nó.");
      await checkParent(ctx, i.parent_id, tag.scope, await heightUnder(ctx.db, tag.id));
    }
    parentId = i.parent_id;
    set.parentId = parentId;
  }
  const norm = i.name !== undefined ? nameKey(cleanName(i.name)) : tag.nameNorm;
  if ((i.name !== undefined && norm !== tag.nameNorm) || set.parentId !== undefined) {
    if (await siblingTaken(ctx, { scope: tag.scope, treeId, ownerId: v.userId, parentId, norm, exceptId: tag.id })) throw invalid("tag_name_taken", "Tag này đã có.");
  }
  if (i.name !== undefined) {
    set.name = cleanName(i.name);
    set.nameNorm = norm;
  }
  if (i.color !== undefined) set.color = i.color;
  const [row] = await ctx.db.update(wsTags).set({ ...set, updatedAt: new Date(), updatedBy: v.userId, version: sql`${wsTags.version} + 1` }).where(and(systemScope(), eq(wsTags.id, tag.id))).returning();
  ctx.audit({ type: "ws_tag", id: tag.id, details: { action: "update", fields: Object.keys(set) } });
  return tagOut(row!, undefined, await pathText(ctx.db, tag.id));
}

/**
 * Deleting a tag removes it from every task; its children move up to the parent of the deleted tag (nothing under it is lost). A tag in use asks first
 * (`conflict` `tag_in_use`, with the count of tasks and of children); then call again with `confirm`.
 */
export async function deleteTag(ctx: Ctx, i: { id: string; confirm?: boolean }): Promise<{ id: string; removed_from: number; children_moved: number }> {
  const { tag, v, treeId } = await loadTag(ctx, i.id);
  if (tag.scope === "shared" && !(await canManageShared(ctx, v, treeId))) throw new AppError("forbidden", "Chỉ Manager, Leader hoặc Quản lý list xoá được tag chung.");
  const [c] = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM ws_task_tags WHERE /*scope:system*/ tag_id = ${tag.id}::uuid`)).rows as { n: number }[];
  const n = c?.n ?? 0;
  const kids = (await ctx.db.execute(sql`SELECT id, name_norm FROM ws_tags WHERE /*scope:system*/ parent_id = ${tag.id}::uuid AND deleted_at IS NULL`)).rows as { id: string; name_norm: string }[];
  if (n > 0 && !i.confirm) throw new AppError("conflict", `Tag đang gắn ở ${n} việc: xoá thì gỡ khỏi các việc đó.`, { reason: "tag_in_use", tasks: n, children: kids.length });
  // The children go up one level: a name that already exists there stops the delete (nothing is changed).
  for (const k of kids) {
    if (await siblingTaken(ctx, { scope: tag.scope, treeId, ownerId: v.userId, parentId: tag.parentId, norm: k.name_norm, exceptId: tag.id })) throw invalid("tag_name_taken", "Tag con trùng tên một tag ở tầng trên: đổi tên trước khi xoá.");
  }
  if (tag.scope === "shared" && n > 0) {
    await ctx.db.execute(sql`INSERT INTO ws_task_history (id, task_id, actor_id, via, connection_name, field, old_value) /*scope:system*/
      SELECT gen_random_uuid(), task_id, ${v.userId}::uuid, ${ctx.actor.via}, ${ctx.actor.connectionName ?? null}, 'tag_removed', jsonb_build_object('tag_id', ${tag.id}::text, 'name', ${tag.name}::text) FROM ws_task_tags WHERE tag_id = ${tag.id}::uuid`);
  }
  if (kids.length > 0) await ctx.db.execute(sql`UPDATE ws_tags SET parent_id = ${tag.parentId}::uuid, updated_at = now(), version = version + 1 WHERE /*scope:system*/ parent_id = ${tag.id}::uuid AND deleted_at IS NULL`);
  await ctx.db.execute(sql`DELETE FROM ws_task_tags WHERE /*scope:system*/ tag_id = ${tag.id}::uuid`);
  await ctx.db.execute(sql`DELETE FROM ws_tags WHERE /*scope:system*/ id = ${tag.id}::uuid`);
  ctx.audit({ type: "ws_tag", id: tag.id, details: { action: "delete", scope: tag.scope, removed_from: n, children_moved: kids.length } });
  return { id: tag.id, removed_from: n, children_moved: kids.length };
}

/** The tags the caller may use, with their path; `q` finds without accents in the whole path (`khach/ngan` finds `khách/ngân-hàng`). Parents come before their children. */
export async function listTags(ctx: Ctx, i: { q?: string }) {
  const { v, treeId } = await who(ctx);
  const q = i.q ? i.q.split("/").map(nameKey).join("/") : null;
  const usable = (a: string) => sql`${sql.raw(a)}.deleted_at IS NULL AND ((${sql.raw(a)}.scope = 'shared' AND ${sql.raw(a)}.tree_id = ${treeId}::uuid) OR (${sql.raw(a)}.scope = 'personal' AND ${sql.raw(a)}.owner_id = ${v.userId}::uuid))`;
  const r = await ctx.db.execute(sql`WITH RECURSIVE t AS (
      SELECT g.id, g.scope, g.name, g.color, g.parent_id, g.name AS path, g.name_norm AS path_norm FROM ws_tags g /*scope:system*/ WHERE g.parent_id IS NULL AND ${usable("g")}
      UNION ALL
      SELECT c.id, c.scope, c.name, c.color, c.parent_id, t.path || '/' || c.name, t.path_norm || '/' || c.name_norm FROM ws_tags c JOIN t ON c.parent_id = t.id WHERE ${usable("c")})
    SELECT t.id, t.scope, t.name, t.color, t.parent_id, t.path, (SELECT count(*)::int FROM ws_task_tags x WHERE x.tag_id = t.id) AS used FROM t
    ${q ? sql`WHERE t.path_norm LIKE ${"%" + q.replace(/[%_\\]/g, "\\$&") + "%"}` : sql``} ORDER BY t.scope DESC, t.path_norm LIMIT 500`);
  return { items: r.rows as { id: string; scope: string; name: string; color: string | null; parent_id: string | null; path: string; used: number }[] };
}

/** The tag a quick-add `#name` or `#a/b/c` means, among the tags the caller may use: a path matches the whole path, a single name matches the highest tag of that name (personal before shared). */
export async function findTagByPath(ctx: Ctx, v: Viewer, treeId: string | null, text: string): Promise<{ id: string; scope: "personal" | "shared" } | null> {
  const key = splitTagPath(text).map(nameKey).join("/");
  if (key === "") return null;
  const usable = (a: string) => sql`${sql.raw(a)}.deleted_at IS NULL AND ((${sql.raw(a)}.scope = 'shared' AND ${sql.raw(a)}.tree_id = ${treeId}::uuid) OR (${sql.raw(a)}.scope = 'personal' AND ${sql.raw(a)}.owner_id = ${v.userId}::uuid))`;
  const r = await ctx.db.execute(sql`WITH RECURSIVE t AS (
      SELECT g.id, g.scope, g.name_norm AS path_norm, g.name_norm, 1 AS depth FROM ws_tags g /*scope:system*/ WHERE g.parent_id IS NULL AND ${usable("g")}
      UNION ALL
      SELECT c.id, c.scope, t.path_norm || '/' || c.name_norm, c.name_norm, t.depth + 1 FROM ws_tags c JOIN t ON c.parent_id = t.id WHERE ${usable("c")})
    SELECT id, scope FROM t WHERE ${key.includes("/") ? sql`path_norm = ${key}` : sql`name_norm = ${key}`} ORDER BY depth, (scope = 'personal') DESC LIMIT 1`);
  return (r.rows[0] as { id: string; scope: "personal" | "shared" } | undefined) ?? null;
}

/** The tags of a task the viewer sees: the shared ones, and the viewer's own. */
export async function tagsOf(db: Executor, taskId: string, viewerId: string): Promise<z.infer<typeof TagOut>[]> {
  const r = await db.execute(sql`SELECT t.id, t.scope, t.name, t.color, t.parent_id, ${pathOf("t.id")} AS path FROM ws_task_tags x JOIN ws_tags t ON t.id = x.tag_id /*scope:system*/
    WHERE x.task_id = ${taskId}::uuid AND (t.scope = 'shared' OR t.owner_id = ${viewerId}::uuid) ORDER BY t.scope DESC, t.name_norm`);
  return (r.rows as { id: string; scope: "shared" | "personal"; name: string; color: string | null; parent_id: string | null; path: string }[]).map((x) => ({ id: x.id, scope: x.scope, name: x.name, color: x.color, parent_id: x.parent_id, path: x.path }));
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
