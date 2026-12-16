import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { loadTask, rightsOf, type Ctx, type TaskRow } from "./tasks";
import { taskVisibleSql, uuidArray, viewerOf, type Viewer } from "./visibility";

/**
 * Dependencies between tasks (design 9.2, Gantt), one kind per pair in `ws_task_deps`: `fs` finish-to-start (the default: `before_id` ends before `after_id` starts),
 * `ss` start-to-start (`after_id` starts no earlier than `before_id`), `ff` finish-to-finish (`after_id` ends no earlier than `before_id`).
 * A dependency is created by someone who edits BOTH tasks (a list manager edits every task of the list), the tasks share a list or an attached row,
 * and it may not close a cycle (whatever the kinds). Breaking the kind is a WARNING that is computed on every read (never stored, never a block), from the bars
 * of `barOf`: a start is Lịch làm, else the creation; an end is Lịch làm cuối, else the deadline; a task with no end gives no end-based warning.
 * A reader sees a dependency only when the visibility function (design 4) shows it BOTH tasks.
 */
export const MAX_DEPS = 50;
export const DEP_KINDS = ["fs", "ss", "ff"] as const;
export type DepKind = (typeof DEP_KINDS)[number];
export const WARNING_STARTS_BEFORE_END = "starts_before_predecessor_ends";
export const WARNING_STARTS_BEFORE_START = "starts_before_predecessor_starts";
export const WARNING_ENDS_BEFORE_END = "ends_before_predecessor_ends";

const Id = z.uuid();
const Kind = z.enum(DEP_KINDS);
/** `kind` left out: a new pair is `fs`, a pair already linked keeps its kind (so "link A to B" again never resets an ss or ff pair). */
export const DepInput = z.object({ before_id: Id, after_id: Id, kind: Kind.optional().describe("fs: kết thúc-trước-bắt-đầu, ss: bắt đầu-bắt đầu, ff: kết thúc-kết thúc. Bỏ trống: cặp mới là fs, cặp đã nối giữ kiểu cũ") });
export const DepRemoveInput = z.object({ before_id: Id, after_id: Id });
/** `predecessor_at` / `successor_at`: the two times compared (fs: end of the earlier task and start of the later; ss: both starts; ff: both ends). */
export const DepWarning = z.object({ code: z.enum([WARNING_STARTS_BEFORE_END, WARNING_STARTS_BEFORE_START, WARNING_ENDS_BEFORE_END]), predecessor_at: z.string(), successor_at: z.string() });
export const DepOut = z.object({ before_id: Id, after_id: Id, kind: Kind, warning: DepWarning.nullable() });
export type DepWarningT = z.infer<typeof DepWarning>;

/** The columns of a task the bar and the warning read. `due_date` is the plain date text; the other times are Date or ISO text. */
export interface BarSource {
  plan_start: Date | string | null;
  plan_end: Date | string | null;
  due_at: Date | string | null;
  due_date: string | null;
  created_at: Date | string;
}
export const BAR_COLUMNS = sql.raw("t.plan_start, t.plan_end, t.due_at, t.due_date::text AS due_date, t.created_at");
const asDate = (d: Date | string | null): Date | null => (d === null ? null : d instanceof Date ? d : new Date(d));

/** The start and the end of a task as a bar: Lịch làm, else from the creation to the deadline (a date-only deadline ends at the end of that day, Vietnam time). */
export function barOf(t: BarSource): { start: Date; end: Date | null; planned: boolean } {
  const start = asDate(t.plan_start) ?? new Date(asDate(t.created_at)!);
  const due = asDate(t.due_at) ?? (t.due_date ? new Date(new Date(`${t.due_date}T00:00:00+07:00`).getTime() + 86_400_000) : null);
  return { start, end: asDate(t.plan_end) ?? due, planned: t.plan_start !== null };
}

/** The warning of one dependency of a kind, or null (also when a compared end does not exist: the task has no Lịch làm and no deadline). */
export function depWarning(before: BarSource, after: BarSource, kind: DepKind = "fs"): DepWarningT | null {
  const b = barOf(before);
  const a = barOf(after);
  const [pred, succ, code] =
    kind === "ss" ? [b.start, a.start, WARNING_STARTS_BEFORE_START] as const : kind === "ff" ? [b.end, a.end, WARNING_ENDS_BEFORE_END] as const : [b.end, a.start, WARNING_STARTS_BEFORE_END] as const;
  if (!pred || !succ || succ.getTime() >= pred.getTime()) return null;
  return { code, predecessor_at: pred.toISOString(), successor_at: succ.toISOString() };
}

/** The ids among `ids` that the caller sees (the shared visibility function, narrowed to these ids). */
export async function visibleAmong(ctx: Ctx, v: Viewer, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const r = await ctx.db.execute(sql`SELECT t.id FROM ws_tasks t /*scope:system*/ WHERE t.id = ANY(${uuidArray(ids)}) AND t.deleted_at IS NULL AND t.id IN (${taskVisibleSql(v, { ids })})`);
  return new Set((r.rows as { id: string }[]).map((x) => x.id));
}

const invalid = (code: string, message: string, extra: Record<string, unknown> = {}) => new AppError("validation_error", message, { reason: code, ...extra });

/** Does `target` come after `from` through the dependencies (from -> ... -> target)? Used before adding the link target -> from. */
async function reaches(ctx: Ctx, from: string, target: string): Promise<boolean> {
  const r = await ctx.db.execute(sql`WITH RECURSIVE r(id) AS (SELECT ${from}::uuid UNION SELECT d.after_id FROM ws_task_deps d JOIN r ON d.before_id = r.id /*scope:system*/)
    SELECT 1 FROM r WHERE id = ${target}::uuid LIMIT 1`);
  return r.rows.length > 0;
}

async function loadEditable(ctx: Ctx, v: Viewer, id: string): Promise<TaskRow> {
  const t = await loadTask(ctx, v, id);
  const r = await rightsOf(ctx, v, t);
  if (!(r.full || r.self)) throw new AppError("forbidden", "Bạn cần sửa được cả hai việc để nối hoặc bỏ phụ thuộc.", { reason: "deps_forbidden" });
  return t;
}

const sameRow = (a: TaskRow, b: TaskRow): boolean => a.rowId !== null && a.rowId === b.rowId && a.rowTableId === b.rowTableId;

const barRowOf = (t: TaskRow): BarSource => ({ plan_start: t.planStart, plan_end: t.planEnd, due_at: t.dueAt, due_date: t.dueDate, created_at: t.createdAt });

export async function addDep(ctx: Ctx, i: z.output<typeof DepInput>): Promise<z.infer<typeof DepOut>> {
  const v = await viewerOf(ctx);
  if (i.before_id === i.after_id) throw invalid("dep_self", "Một việc không phụ thuộc chính nó.");
  const before = await loadEditable(ctx, v, i.before_id);
  const after = await loadEditable(ctx, v, i.after_id);
  if (!((before.listId !== null && before.listId === after.listId) || sameRow(before, after))) throw invalid("dep_place", "Hai việc phải cùng list hoặc cùng dòng gắn.");
  const old = (await ctx.db.execute(sql`SELECT kind FROM ws_task_deps /*scope:system*/ WHERE before_id = ${i.before_id}::uuid AND after_id = ${i.after_id}::uuid`)).rows[0] as { kind: DepKind } | undefined;
  const kind: DepKind = i.kind ?? old?.kind ?? "fs";
  if (old && old.kind !== kind) {
    // One kind per pair: naming the pair again with another kind changes the kind (the rights were checked above; the pair already passed the cycle test).
    await ctx.db.execute(sql`UPDATE ws_task_deps /*scope:system*/ SET kind = ${kind} WHERE before_id = ${i.before_id}::uuid AND after_id = ${i.after_id}::uuid`);
    ctx.audit({ type: "ws_task", id: i.after_id, details: { action: "dep_kind", before_id: i.before_id, from: old.kind, to: kind } });
  }
  if (!old) {
    if (await reaches(ctx, i.after_id, i.before_id)) throw invalid("dep_cycle", "Nối như vậy tạo vòng: việc trước lại phụ thuộc việc sau.");
    const n = await ctx.db.execute(sql`SELECT (SELECT count(*)::int FROM ws_task_deps /*scope:system*/ WHERE after_id = ${i.after_id}::uuid) AS a, (SELECT count(*)::int FROM ws_task_deps /*scope:system*/ WHERE before_id = ${i.before_id}::uuid) AS b`);
    const c = n.rows[0] as { a: number; b: number };
    if (c.a >= MAX_DEPS || c.b >= MAX_DEPS) throw invalid("dep_limit", `Một việc có tối đa ${MAX_DEPS} phụ thuộc mỗi phía.`);
    await ctx.db.execute(sql`INSERT INTO ws_task_deps (before_id, after_id, created_by, kind) /*scope:system*/ VALUES (${i.before_id}::uuid, ${i.after_id}::uuid, ${v.userId}::uuid, ${kind})`);
    ctx.audit({ type: "ws_task", id: i.after_id, details: { action: "dep_add", before_id: i.before_id, kind } });
  }
  return { before_id: i.before_id, after_id: i.after_id, kind, warning: depWarning(barRowOf(before), barRowOf(after), kind) };
}

export async function removeDep(ctx: Ctx, i: z.output<typeof DepRemoveInput>): Promise<{ before_id: string; after_id: string }> {
  const v = await viewerOf(ctx);
  await loadEditable(ctx, v, i.before_id);
  await loadEditable(ctx, v, i.after_id);
  const r = await ctx.db.execute(sql`DELETE FROM ws_task_deps /*scope:system*/ WHERE before_id = ${i.before_id}::uuid AND after_id = ${i.after_id}::uuid RETURNING 1`);
  if (r.rows.length === 0) throw new AppError("not_found", "Không có phụ thuộc này.");
  ctx.audit({ type: "ws_task", id: i.after_id, details: { action: "dep_remove", before_id: i.before_id } });
  return { before_id: i.before_id, after_id: i.after_id };
}

export const DepTaskOut = z.object({ task_id: Id, name: z.string(), status: z.string(), kind: Kind, warning: DepWarning.nullable() });

/** The dependencies of one task for its detail pane: the tasks it waits for (`before`) and the tasks waiting for it (`after`), only those the caller sees. */
export async function depsOfTask(ctx: Ctx, v: Viewer, t: TaskRow): Promise<{ before: z.infer<typeof DepTaskOut>[]; after: z.infer<typeof DepTaskOut>[] }> {
  const r = await ctx.db.execute(sql`SELECT d.before_id, d.after_id, d.kind, o.id AS other_id, o.name, o.status, o.plan_start, o.plan_end, o.due_at, o.due_date::text AS due_date, o.created_at
    FROM ws_task_deps d JOIN ws_tasks o ON o.id = CASE WHEN d.after_id = ${t.id}::uuid THEN d.before_id ELSE d.after_id END /*scope:system*/
    WHERE (d.after_id = ${t.id}::uuid OR d.before_id = ${t.id}::uuid) AND o.deleted_at IS NULL ORDER BY o.created_at, o.id`);
  const rows = r.rows as unknown as (BarSource & { before_id: string; after_id: string; kind: DepKind; other_id: string; name: string; status: string })[];
  const seen = await visibleAmong(ctx, v, rows.map((x) => x.other_id));
  const me = barRowOf(t);
  const out = { before: [] as z.infer<typeof DepTaskOut>[], after: [] as z.infer<typeof DepTaskOut>[] };
  for (const x of rows) {
    if (!seen.has(x.other_id)) continue;
    const isBefore = x.after_id === t.id;
    const warning = isBefore ? depWarning(x, me, x.kind) : depWarning(me, x, x.kind);
    (isBefore ? out.before : out.after).push({ task_id: x.other_id, name: x.name, status: x.status, kind: x.kind, warning });
  }
  return out;
}

