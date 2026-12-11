import { and, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { newId, wsTasks } from "@soe/db";
import { checklistOf, type ChecklistItem } from "./checklist";
import { isOpen, loadTask, requireMember, rightsOf, type Ctx } from "./tasks";
import { taskVisibleSql, viewerOf, type Viewer } from "./visibility";

/**
 * Sticky notes of one person (design module10 9.6, Stage 10M): a note tied to a task (name, checklist, a short Description, by the viewer's own rights over the task) or a free
 * note with its own text. Private: nobody reads another person's notes. A note on a task that the person no longer sees stays, as `unavailable`.
 * Ticking an item is `workspace.task.checklist.tick` (the task's rules), not a change of the note.
 */
export const STICKY_COLORS = ["yellow", "pink", "green", "blue", "purple", "gray"] as const;
export const MAX_STICKIES = 30;
export const MAX_CONTENT = 5000;
const EXCERPT = 300;
const Id = z.uuid();

const TaskPart = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("ok"),
    id: Id,
    name: z.string(),
    status: z.string(),
    /** The Description, shortened to a few lines of plain text. */
    description_excerpt: z.string(),
    checklist: z.array(z.object({ index: z.number().int(), text: z.string(), checked: z.boolean() })),
    /** The caller may tick the items now (open task, receiver or whoever edits every field). */
    can_tick: z.boolean(),
  }),
  z.object({ state: z.literal("unavailable") }),
]);
export const StickyOut = z.object({
  id: Id,
  task_id: Id.nullable(),
  content: z.string(),
  color: z.enum(STICKY_COLORS),
  font_size: z.number().int(),
  collapsed: z.boolean(),
  x: z.number().int(),
  y: z.number().int(),
  w: z.number().int(),
  h: z.number().int(),
  position: z.number().int(),
  version: z.number().int(),
  /** Null for a free note. */
  task: TaskPart.nullable(),
});
type Out = z.infer<typeof StickyOut>;
type Task = z.infer<typeof TaskPart>;

interface Row { id: string; task_id: string | null; content: string; color: Out["color"]; font_size: number; collapsed: boolean; x: number; y: number; w: number; h: number; position: number; version: number }
const COLS = sql.raw("s.id, s.task_id, s.content, s.color, s.font_size, s.collapsed, s.x, s.y, s.w, s.h, s.position, s.version");
const invalid = (reason: string, message: string): AppError => new AppError("validation_error", message, { reason });

/** What each linked note shows, through the shared visibility function (one read for all notes, filtered by id) and the person's rights. */
async function taskParts(ctx: Ctx, v: Viewer, ids: string[]): Promise<Map<string, Task>> {
  const out = new Map<string, Task>();
  if (ids.length === 0) return out;
  const rows = await ctx.db.select().from(wsTasks).where(and(inArray(wsTasks.id, ids), sql`${wsTasks.deletedAt} IS NULL`, sql`${wsTasks.id} IN (${taskVisibleSql(v, { ids })})`));
  const desc = rows.length
    ? ((await ctx.db.execute(sql`SELECT task_id, content, text FROM ws_task_contents /*scope:system*/ WHERE region = 'description' AND task_id = ANY(${`{${rows.map((t) => t.id).join(",")}}`}::uuid[])`)).rows as { task_id: string; content: unknown; text: string }[])
    : [];
  const d = new Map(desc.map((x) => [x.task_id, x]));
  for (const t of rows) {
    const r = await rightsOf(ctx, v, t);
    const c = d.get(t.id);
    const checklist: ChecklistItem[] = c ? checklistOf(c.content) : [];
    out.set(t.id, {
      state: "ok", id: t.id, name: t.name, status: t.status, description_excerpt: (c?.text ?? "").replace(/\s+/g, " ").trim().slice(0, EXCERPT), checklist,
      can_tick: isOpen(t.status) && (r.isAssignee || r.full || r.self),
    });
  }
  for (const id of ids) if (!out.has(id)) out.set(id, { state: "unavailable" });
  return out;
}
async function outs(ctx: Ctx, v: Viewer, rows: Row[]): Promise<Out[]> {
  const parts = await taskParts(ctx, v, [...new Set(rows.map((r) => r.task_id).filter((x): x is string => !!x))]);
  return rows.map((r) => ({ ...r, task: r.task_id ? (parts.get(r.task_id) ?? { state: "unavailable" as const }) : null }));
}

const Look = {
  color: z.enum(STICKY_COLORS).optional(),
  font_size: z.number().int().min(10).max(32).optional(),
  collapsed: z.boolean().optional(),
  x: z.number().int().min(-5000).max(20000).optional(),
  y: z.number().int().min(-5000).max(20000).optional(),
  w: z.number().int().min(120).max(1600).optional(),
  h: z.number().int().min(40).max(1600).optional(),
};
export const CreateStickyInput = z.object({ task_id: Id.optional(), content: z.string().max(MAX_CONTENT).optional(), ...Look });
export const UpdateStickyInput = z.object({ id: Id, version: z.number().int().min(1).optional(), content: z.string().max(MAX_CONTENT).optional(), ...Look });

async function loadOwn(ctx: Ctx, v: Viewer, id: string): Promise<Row> {
  const r = await ctx.db.execute(sql`SELECT ${COLS} FROM ws_stickies s /*scope:system*/ WHERE s.id = ${id}::uuid AND s.owner_id = ${v.userId}::uuid AND s.deleted_at IS NULL`);
  const row = r.rows[0] as unknown as Row | undefined;
  if (!row) throw new AppError("not_found", "Không tìm thấy Sticky note này.");
  return row;
}

/** Makes a note (free, or tied to a task the person sees). A second note on the same task gives back the first one: "open as Sticky" is safe to repeat. */
export async function createSticky(ctx: Ctx, i: z.output<typeof CreateStickyInput>): Promise<Out> {
  const v = await viewerOf(ctx);
  requireMember(v);
  if (i.task_id && i.content !== undefined) throw invalid("sticky_content_with_task", "Note gắn việc không có nội dung riêng.");
  if (i.task_id) {
    await loadTask(ctx, v, i.task_id);
    const had = await ctx.db.execute(sql`SELECT ${COLS} FROM ws_stickies s /*scope:system*/ WHERE s.owner_id = ${v.userId}::uuid AND s.task_id = ${i.task_id}::uuid AND s.deleted_at IS NULL`);
    if (had.rows[0]) return (await outs(ctx, v, [had.rows[0] as unknown as Row]))[0]!;
  }
  const [c] = (await ctx.db.execute(sql`SELECT count(*)::int AS n, coalesce(max(position), -1)::int + 1 AS next FROM ws_stickies /*scope:system*/ WHERE owner_id = ${v.userId}::uuid AND deleted_at IS NULL`)).rows as { n: number; next: number }[];
  if ((c?.n ?? 0) >= MAX_STICKIES) throw invalid("too_many_stickies", `Tối đa ${MAX_STICKIES} Sticky note.`);
  const n = c?.n ?? 0;
  const id = newId();
  const r = await ctx.db.execute(sql`INSERT INTO ws_stickies (id, created_by, updated_by, owner_id, task_id, content, color, font_size, collapsed, x, y, w, h, position) /*scope:system*/
    VALUES (${id}::uuid, ${v.userId}::uuid, ${v.userId}::uuid, ${v.userId}::uuid, ${i.task_id ?? null}::uuid, ${i.content ?? ""}, ${i.color ?? "yellow"}, ${i.font_size ?? 14}, ${i.collapsed ?? false},
      ${i.x ?? 40 + (n % 8) * 28}, ${i.y ?? 80 + (n % 8) * 28}, ${i.w ?? 260}, ${i.h ?? 220}, ${c?.next ?? 0}) RETURNING ${sql.raw("id, task_id, content, color, font_size, collapsed, x, y, w, h, position, version")}`);
  return (await outs(ctx, v, [r.rows[0] as unknown as Row]))[0]!;
}

export async function updateSticky(ctx: Ctx, i: z.output<typeof UpdateStickyInput>): Promise<Out> {
  const v = await viewerOf(ctx);
  const row = await loadOwn(ctx, v, i.id);
  if (i.version !== undefined && i.version !== row.version) throw new AppError("conflict", undefined, { current_version: row.version, sent_version: i.version });
  if (i.content !== undefined && row.task_id) throw invalid("sticky_content_with_task", "Note gắn việc không có nội dung riêng.");
  const set: ReturnType<typeof sql>[] = [];
  const add = (col: string, val: unknown): void => { if (val !== undefined) set.push(sql`${sql.raw(col)} = ${val}`); };
  add("content", i.content); add("color", i.color); add("font_size", i.font_size); add("collapsed", i.collapsed); add("x", i.x); add("y", i.y); add("w", i.w); add("h", i.h);
  if (set.length === 0) return (await outs(ctx, v, [row]))[0]!;
  const r = await ctx.db.execute(sql`UPDATE ws_stickies SET ${sql.join(set, sql`, `)}, updated_at = now(), updated_by = ${v.userId}::uuid, version = version + 1 /*scope:system*/ WHERE id = ${row.id}::uuid
    RETURNING id, task_id, content, color, font_size, collapsed, x, y, w, h, position, version`);
  return (await outs(ctx, v, [r.rows[0] as unknown as Row]))[0]!;
}

export async function deleteSticky(ctx: Ctx, i: { id: string }): Promise<{ id: string }> {
  const v = await viewerOf(ctx);
  const row = await loadOwn(ctx, v, i.id);
  await ctx.db.execute(sql`UPDATE ws_stickies SET deleted_at = now(), deleted_by = ${v.userId}::uuid, version = version + 1 /*scope:system*/ WHERE id = ${row.id}::uuid`);
  return { id: row.id };
}

export async function listStickies(ctx: Ctx): Promise<{ items: Out[] }> {
  const v = await viewerOf(ctx);
  requireMember(v);
  const r = await ctx.db.execute(sql`SELECT ${COLS} FROM ws_stickies s /*scope:system*/ WHERE s.owner_id = ${v.userId}::uuid AND s.deleted_at IS NULL ORDER BY s.position, s.id`);
  return { items: await outs(ctx, v, r.rows as unknown as Row[]) };
}

export async function reorderStickies(ctx: Ctx, i: { ids: string[] }): Promise<{ ids: string[] }> {
  const v = await viewerOf(ctx);
  const ids = [...new Set(i.ids)];
  const own = (await ctx.db.execute(sql`SELECT id FROM ws_stickies /*scope:system*/ WHERE owner_id = ${v.userId}::uuid AND deleted_at IS NULL AND id = ANY(${`{${ids.join(",")}}`}::uuid[])`)).rows as { id: string }[];
  if (own.length !== ids.length) throw new AppError("not_found", "Có Sticky note không tìm thấy.");
  for (const [n, id] of ids.entries()) await ctx.db.execute(sql`UPDATE ws_stickies SET position = ${n}, updated_at = now() /*scope:system*/ WHERE id = ${id}::uuid`);
  return { ids };
}
