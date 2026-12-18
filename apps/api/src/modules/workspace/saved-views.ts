import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, FilterSchema, type FilterNode } from "@soe/shared";
import { newId } from "@soe/db";
import { advFromInput } from "./filters";
import { loadList, nameKey } from "./lists";
import type { Ctx } from "./tasks";
import { viewerOf, type Viewer } from "./visibility";

/**
 * Saved views of one person (design module10 9.2, 9.5, 10L): name, where it applies (a list or the whole Workhub), the kind of view (none = a saved FILTER that
 * works in every view and shows in the sidebar like a smart list), the filter (the stored form of `filters.ts`), group, sort and the columns of the Table.
 * Private: nobody reads another person's views. The filter is checked and stored in its prepared form (names became ids) by `advFromInput`.
 */
const Id = z.uuid();
export const MAX_SAVED_VIEWS = 100;
export const VIEW_TYPES = ["list", "board", "table", "gantt", "matrix"] as const;
export const ViewType = z.preprocess((v) => (v === "calendar" ? "gantt" : v), z.enum(VIEW_TYPES)); // an old "calendar" is written as "gantt" (Dương 18/12)

export const SavedViewOut = z.object({
  id: Id,
  name: z.string(),
  scope: z.enum(["list", "all"]),
  list_id: Id.nullable(),
  /** null = a saved filter (any view). */
  view_type: ViewType.nullable(),
  filter: z.unknown().nullable(),
  group_by: z.string().nullable(),
  sort: z.string().nullable(),
  columns: z.array(z.string()).nullable(),
  position: z.number().int(),
  version: z.number().int(),
});
type Out = z.infer<typeof SavedViewOut>;

interface Row {
  id: string; name: string; scope_kind: string; list_id: string | null; view_type: string | null; filter: unknown; group_by: string | null; sort: string | null; columns: unknown; position: number; version: number;
}
const COLS = sql.raw("v.id, v.name, v.scope_kind, v.list_id, v.view_type, v.filter, v.group_by, v.sort, v.columns, v.position, v.version");
const out = (r: Row): Out => ({ id: r.id, name: r.name, scope: r.scope_kind as "list" | "all", list_id: r.list_id, view_type: r.view_type as Out["view_type"], filter: r.filter ?? null, group_by: r.group_by, sort: r.sort, columns: (r.columns as string[] | null) ?? null, position: r.position, version: r.version });
const invalid = (reason: string, message: string): AppError => new AppError("validation_error", message, { reason });

const Shared = {
  view_type: ViewType.nullish(),
  filter: FilterSchema.nullish().describe("Bộ lọc dạng cây (và/hoặc, một cấp nhóm)."),
  filter_expr: z.string().max(2000).optional().describe("Bộ lọc viết bằng biểu thức; thay cho filter."),
  group_by: z.string().max(100).nullish(),
  sort: z.string().max(300).nullish(),
  columns: z.array(z.string().max(100)).max(60).nullish(),
};
const NameField = z.string().trim().min(1, "Tên không được để trống.").max(80);

export const CreateViewInput = z.object({ name: NameField, scope: z.enum(["list", "all"]).default("all"), list_id: Id.optional(), ...Shared });
export const UpdateViewInput = z.object({ id: Id, name: NameField.optional(), ...Shared });

async function prepared(ctx: Ctx, v: Viewer, i: { filter?: FilterNode | null | undefined; filter_expr?: string | undefined }): Promise<FilterNode | null | undefined> {
  if (i.filter === null) return null;
  const p = await advFromInput(ctx, v, { adv: i.filter ?? undefined, adv_expr: i.filter_expr });
  return p ? p.tree : undefined;
}

async function nameTaken(ctx: Ctx, v: Viewer, name: string, listId: string | null, exceptId?: string): Promise<boolean> {
  const r = await ctx.db.execute(sql`SELECT 1 FROM ws_saved_views /*scope:system*/ WHERE owner_id = ${v.userId}::uuid AND deleted_at IS NULL AND list_id IS NOT DISTINCT FROM ${listId}::uuid
    AND soe_unaccent(lower(name)) = soe_unaccent(lower(${name}))${exceptId ? sql` AND id <> ${exceptId}::uuid` : sql``}`);
  return r.rows.length > 0;
}

export async function createView(ctx: Ctx, i: z.output<typeof CreateViewInput>): Promise<Out> {
  const v = await viewerOf(ctx);
  if (!v.member) throw new AppError("forbidden", "Bạn không dùng được Workhub.");
  if (i.scope === "list") {
    if (!i.list_id) throw invalid("list_required", "View của một list cần list_id.");
    await loadList(ctx, i.list_id, "open");
  } else if (i.list_id) throw invalid("list_not_allowed", "View toàn Workhub không có list_id.");
  const [c] = (await ctx.db.execute(sql`SELECT count(*)::int AS n, coalesce(max(position), -1)::int + 1 AS next FROM ws_saved_views /*scope:system*/ WHERE owner_id = ${v.userId}::uuid AND deleted_at IS NULL`)).rows as { n: number; next: number }[];
  if ((c?.n ?? 0) >= MAX_SAVED_VIEWS) throw invalid("too_many_views", `Tối đa ${MAX_SAVED_VIEWS} view đã lưu.`);
  const listId = i.scope === "list" ? i.list_id! : null;
  const name = i.name.normalize("NFC").trim();
  if (await nameTaken(ctx, v, name, listId)) throw invalid("view_name_taken", "Tên này đã có.");
  const filter = await prepared(ctx, v, i);
  const id = newId();
  const r = await ctx.db.execute(sql`INSERT INTO ws_saved_views (id, created_by, updated_by, owner_id, name, scope_kind, list_id, view_type, filter, group_by, sort, columns, position) /*scope:system*/
    VALUES (${id}::uuid, ${v.userId}::uuid, ${v.userId}::uuid, ${v.userId}::uuid, ${name}, ${i.scope}, ${listId}::uuid, ${i.view_type ?? null}, ${filter ? JSON.stringify(filter) : null}::jsonb, ${i.group_by ?? null}, ${i.sort ?? null}, ${i.columns ? JSON.stringify(i.columns) : null}::jsonb, ${c?.next ?? 0})
    RETURNING id, name, scope_kind, list_id, view_type, filter, group_by, sort, columns, position, version`);
  ctx.audit({ type: "ws_saved_view", id, details: { action: "create" } });
  return out(r.rows[0] as unknown as Row);
}

async function loadOwn(ctx: Ctx, v: Viewer, id: string): Promise<Row> {
  const r = await ctx.db.execute(sql`SELECT ${COLS} FROM ws_saved_views v /*scope:system*/ WHERE v.id = ${id}::uuid AND v.owner_id = ${v.userId}::uuid AND v.deleted_at IS NULL`);
  const row = r.rows[0] as unknown as Row | undefined;
  if (!row) throw new AppError("not_found", "Không tìm thấy view này.");
  return row;
}

export async function updateView(ctx: Ctx, i: z.output<typeof UpdateViewInput>): Promise<Out> {
  const v = await viewerOf(ctx);
  const row = await loadOwn(ctx, v, i.id);
  const set: ReturnType<typeof sql>[] = [];
  if (i.name !== undefined) {
    const name = i.name.normalize("NFC").trim();
    if (await nameTaken(ctx, v, name, row.list_id, row.id)) throw invalid("view_name_taken", "Tên này đã có.");
    set.push(sql`name = ${name}`);
  }
  if (i.view_type !== undefined) set.push(sql`view_type = ${i.view_type}`);
  if (i.filter !== undefined || i.filter_expr !== undefined) {
    const filter = await prepared(ctx, v, i);
    set.push(sql`filter = ${filter ? JSON.stringify(filter) : null}::jsonb`);
  }
  if (i.group_by !== undefined) set.push(sql`group_by = ${i.group_by}`);
  if (i.sort !== undefined) set.push(sql`sort = ${i.sort}`);
  if (i.columns !== undefined) set.push(sql`columns = ${i.columns ? JSON.stringify(i.columns) : null}::jsonb`);
  if (set.length === 0) return out(row);
  const r = await ctx.db.execute(sql`UPDATE ws_saved_views SET ${sql.join(set, sql`, `)}, updated_at = now(), updated_by = ${v.userId}::uuid, version = version + 1 /*scope:system*/ WHERE id = ${row.id}::uuid
    RETURNING id, name, scope_kind, list_id, view_type, filter, group_by, sort, columns, position, version`);
  ctx.audit({ type: "ws_saved_view", id: row.id, details: { action: "update" } });
  return out(r.rows[0] as unknown as Row);
}

export async function deleteView(ctx: Ctx, i: { id: string }): Promise<{ id: string }> {
  const v = await viewerOf(ctx);
  const row = await loadOwn(ctx, v, i.id);
  await ctx.db.execute(sql`UPDATE ws_saved_views SET deleted_at = now(), deleted_by = ${v.userId}::uuid, version = version + 1 /*scope:system*/ WHERE id = ${row.id}::uuid`);
  ctx.audit({ type: "ws_saved_view", id: row.id, details: { action: "delete" } });
  return { id: row.id };
}

/** The caller's views, in their order: the views of the whole Workhub, and of the lists they can still open (all lists, or one with `list_id`). */
export async function listViews(ctx: Ctx, i: { list_id?: string | undefined }): Promise<{ items: Out[] }> {
  const v = await viewerOf(ctx);
  if (!v.member) throw new AppError("forbidden", "Bạn không dùng được Workhub.");
  const r = await ctx.db.execute(sql`SELECT ${COLS} FROM ws_saved_views v LEFT JOIN ws_lists l ON l.id = v.list_id /*scope:system*/
    WHERE v.owner_id = ${v.userId}::uuid AND v.deleted_at IS NULL AND (v.list_id IS NULL OR l.deleted_at IS NULL)
      ${i.list_id ? sql`AND (v.list_id IS NULL OR v.list_id = ${i.list_id}::uuid)` : sql``} ORDER BY v.position, v.id`);
  return { items: (r.rows as unknown as Row[]).map(out) };
}

export async function reorderViews(ctx: Ctx, i: { ids: string[] }): Promise<{ ids: string[] }> {
  const v = await viewerOf(ctx);
  const ids = [...new Set(i.ids)];
  const own = (await ctx.db.execute(sql`SELECT id FROM ws_saved_views /*scope:system*/ WHERE owner_id = ${v.userId}::uuid AND deleted_at IS NULL AND id = ANY(${`{${ids.join(",")}}`}::uuid[])`)).rows as { id: string }[];
  if (own.length !== ids.length) throw new AppError("not_found", "Có view không tìm thấy.");
  for (const [n, id] of ids.entries()) await ctx.db.execute(sql`UPDATE ws_saved_views SET position = ${n}, updated_at = now() /*scope:system*/ WHERE id = ${id}::uuid`);
  return { ids };
}

void nameKey;
