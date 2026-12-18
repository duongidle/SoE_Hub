import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { BAR_COLUMNS, barOf, DEP_KINDS, depWarning, DepWarning, type BarSource, type DepKind } from "./deps";
import { loadList } from "./lists";
import { canSetPriority, loadTask, rightsFrom, vnDate, type Ctx } from "./tasks";
import { taskVisibleSql, uuidArray, viewerOf, type ListRole, type Viewer } from "./visibility";

/**
 * The data of the Gantt and of the Eisenhower matrix of a list (design 9.2, 9.4). Both read tasks through the shared visibility function, narrowed
 * to the list, and nothing else: no view has a data source of its own.
 */
const Id = z.uuid();
export const MAX_GANTT_TASKS = 2000;
/** "Gấp" (urgent): the deadline is within this many days from today (Vietnam time), overdue included. */
export const URGENT_DAYS = 2;

const ViewStatus = z.enum(["open", "closed", "all"]).default("open");
export const ViewInput = z.object({ id: Id, status: ViewStatus.describe("open (mặc định), closed hoặc all") });

const statusSql = (s: "open" | "closed" | "all"): SQL => (s === "open" ? sql` AND t.status IN ('todo', 'doing', 'review')` : s === "closed" ? sql` AND t.status IN ('done', 'wont_do', 'cancelled')` : sql``);

// ---- Gantt ---------------------------------------------------------------------------------------------------------------------------------------

const Iso = z.string();
export const GanttTask = z.object({
  id: Id,
  name: z.string(),
  kind: z.string(),
  status: z.string(),
  priority: z.string().nullable(),
  section_id: Id.nullable(),
  parent_id: Id.nullable(),
  assignee_id: Id.nullable(),
  assignee_name: z.string().nullable(),
  due_date: z.string().nullable(),
  due_at: Iso.nullable(),
  plan_start: Iso.nullable(),
  plan_end: Iso.nullable(),
  /** The bar: Lịch làm, else from the creation to the deadline. `planned`: the bar comes from Lịch làm (the screen can drag it). `bar_end` null: no end at all (a point). */
  bar_start: Iso,
  bar_end: Iso.nullable(),
  planned: z.boolean(),
  version: z.number().int(),
});
export const GanttGroup = z.object({
  /** null: the tasks without a group. */
  section_id: Id.nullable(),
  name: z.string().nullable(),
  position: z.number().int(),
  /** Deadline of the group (the diamond), if it has one. */
  due_date: z.string().nullable(),
  task_count: z.int(),
  /** The summary bar: earliest start and latest end of its tasks; null with no task. */
  bar_start: Iso.nullable(),
  bar_end: Iso.nullable(),
});
export const GanttDep = z.object({ before_id: Id, after_id: Id, kind: z.enum(DEP_KINDS), warning: DepWarning.nullable() });
export const GanttOut = z.object({ list_id: Id, tasks: z.array(GanttTask), groups: z.array(GanttGroup), deps: z.array(GanttDep), truncated: z.boolean() });

interface GanttRow extends BarSource {
  id: string; name: string; kind: string; status: string; priority: string | null; section_id: string | null; parent_id: string | null;
  assignee_id: string | null; assignee_name: string | null; version: number;
}
const iso = (d: Date | string | null): string | null => (d === null ? null : new Date(d).toISOString());

/** Tasks of a list (the ones the caller sees), the groups with their summary bars, and the dependencies between those tasks, in one answer. */
export async function listGantt(ctx: Ctx, i: z.output<typeof ViewInput>): Promise<z.infer<typeof GanttOut>> {
  const a = await loadList(ctx, i.id, "open");
  const r = await ctx.db.execute(sql`SELECT t.id, t.name, t.kind, t.status, t.priority, t.section_id, t.parent_id, t.assignee_id, u.full_name AS assignee_name, t.version, ${BAR_COLUMNS}
    FROM ws_tasks t LEFT JOIN users u ON u.id = t.assignee_id /*scope:system*/
    WHERE t.list_id = ${i.id}::uuid AND t.deleted_at IS NULL${statusSql(i.status)} AND t.id IN (${taskVisibleSql(a.v, { listIds: [i.id], status: i.status })})
    ORDER BY coalesce(t.plan_start, t.created_at), t.id LIMIT ${MAX_GANTT_TASKS + 1}`);
  const all = r.rows as unknown as GanttRow[];
  const truncated = all.length > MAX_GANTT_TASKS;
  const rows = truncated ? all.slice(0, MAX_GANTT_TASKS) : all;
  const bars = new Map(rows.map((x) => [x.id, barOf(x)]));
  const tasks = rows.map((x) => {
    const b = bars.get(x.id)!;
    return {
      id: x.id, name: x.name, kind: x.kind, status: x.status, priority: x.priority, section_id: x.section_id, parent_id: x.parent_id, assignee_id: x.assignee_id, assignee_name: x.assignee_name,
      due_date: x.due_date, due_at: iso(x.due_at), plan_start: iso(x.plan_start), plan_end: iso(x.plan_end),
      bar_start: b.start.toISOString(), bar_end: b.end ? b.end.toISOString() : null, planned: b.planned, version: x.version,
    };
  });
  const secs = await ctx.db.execute(sql`SELECT id, name, position, due_date::text AS due_date FROM ws_sections /*scope:system*/ WHERE list_id = ${i.id}::uuid AND deleted_at IS NULL ORDER BY position, id`);
  const summary = (ids: string | null) => {
    const own = tasks.filter((x) => x.section_id === ids);
    let start: string | null = null;
    let end: string | null = null;
    for (const x of own) {
      if (start === null || x.bar_start < start) start = x.bar_start;
      const e = x.bar_end ?? x.bar_start;
      if (end === null || e > end) end = e;
    }
    return { task_count: own.length, bar_start: start, bar_end: end };
  };
  const groups = (secs.rows as { id: string; name: string; position: number; due_date: string | null }[]).map((s) => ({ section_id: s.id as string | null, name: s.name as string | null, position: s.position, due_date: s.due_date, ...summary(s.id) }));
  const loose = summary(null);
  if (loose.task_count > 0) groups.push({ section_id: null, name: null, position: -1, due_date: null, ...loose });
  // Dependencies whose two ends are both in the answer: both are seen by the caller, so nothing leaks.
  const deps: z.infer<typeof GanttDep>[] = [];
  if (rows.length > 0) {
    const ids = rows.map((x) => x.id);
    const d = await ctx.db.execute(sql`SELECT before_id, after_id, kind FROM ws_task_deps /*scope:system*/ WHERE before_id = ANY(${uuidArray(ids)}) AND after_id = ANY(${uuidArray(ids)}) ORDER BY created_at, before_id, after_id`);
    const byId = new Map(rows.map((x) => [x.id, x]));
    for (const x of d.rows as { before_id: string; after_id: string; kind: DepKind }[]) deps.push({ before_id: x.before_id, after_id: x.after_id, kind: x.kind, warning: depWarning(byId.get(x.before_id)!, byId.get(x.after_id)!, x.kind) });
  }
  return { list_id: i.id, tasks, groups, deps, truncated };
}

// ---- Eisenhower matrix -------------------------------------------------------------------------------------------------------------------------

export const CELLS = ["q1", "q2", "q3", "q4"] as const;
export const MatrixTask = z.object({
  id: Id,
  name: z.string(),
  status: z.string(),
  priority: z.string().nullable(),
  due_date: z.string().nullable(),
  assignee_id: Id.nullable(),
  assignee_name: z.string().nullable(),
  assigner_id: Id,
  list_id: Id.nullable(),
  section_id: Id.nullable(),
  version: z.number().int(),
  /** Quan trọng: priority is high. */
  important: z.boolean(),
  /** Gấp: the deadline is within 2 days, unless the caller placed the task by hand (`overridden`). */
  urgent: z.boolean(),
  overridden: z.boolean(),
  /** The caller may change the priority of this task: without it a drag across the Quan trọng axis is refused before anything is sent. */
  can_priority: z.boolean(),
  /** q1 = important and urgent, q2 = important only, q3 = urgent only, q4 = neither. */
  cell: z.enum(CELLS),
});
export const MatrixOut = z.object({ list_id: Id, today: z.string(), urgent_days: z.number().int(), tasks: z.array(MatrixTask), truncated: z.boolean() });
/** The matrix of "Việc của tôi": tasks of many lists, each with the name of its list (null when it has none or the caller may not know it). */
export const MyMatrixTask = MatrixTask.extend({ list_name: z.string().nullable() });
export const MyMatrixOut = z.object({ today: z.string(), urgent_days: z.number().int(), tasks: z.array(MyMatrixTask), truncated: z.boolean() });

export const cellOf = (important: boolean, urgent: boolean): (typeof CELLS)[number] => (important ? (urgent ? "q1" : "q2") : urgent ? "q3" : "q4");

function addDaysIso(day: string, n: number): string {
  return new Date(new Date(`${day}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
}

/** What the matrix reads of a task: select these columns from `matrixFrom`. */
export const MATRIX_COLUMNS = sql`t.id, t.name, t.status, t.priority, t.due_date::text AS due_date, t.assignee_id, t.assigner_id, t.is_private, t.list_id, u.full_name AS assignee_name, t.section_id, t.version, o.urgent AS override`;
export const matrixFrom = (userId: string): SQL => sql`ws_tasks t LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN ws_matrix_overrides o ON o.task_id = t.id AND o.user_id = ${userId}::uuid /*scope:system*/`;
export const MATRIX_ORDER = sql`ORDER BY t.due_date NULLS LAST, t.created_at, t.id`;
export interface MatrixRow {
  id: string; name: string; status: string; priority: string | null; due_date: string | null; assignee_id: string | null; assigner_id: string; is_private: boolean; list_id: string | null;
  assignee_name: string | null; section_id: string | null; version: number; override: boolean | null;
}

/**
 * The one place that puts tasks into cells, for the matrix of a list and the matrix of Việc của tôi: important = priority high, urgent = deadline within 2 days
 * (the caller's own placement replaces it), and whether the caller may change the priority (the same rule as `updateTask`, from `rightsFrom`).
 */
export async function matrixTasks(ctx: Ctx, v: Viewer, rows: MatrixRow[], today: string): Promise<z.infer<typeof MatrixTask>[]> {
  const limit = addDaysIso(today, URGENT_DAYS);
  const listIds = [...new Set(rows.map((x) => x.list_id).filter((x): x is string => !!x))];
  const roles = new Map<string, ListRole>();
  if (listIds.length > 0) {
    const m = await ctx.db.execute(sql`SELECT list_id, role FROM ws_list_members /*scope:system*/ WHERE user_id = ${v.userId}::uuid AND list_id = ANY(${uuidArray(listIds)})`);
    for (const x of m.rows as { list_id: string; role: ListRole }[]) roles.set(x.list_id, x.role);
  }
  return rows.map((x) => {
    const important = x.priority === "high";
    const urgent = x.override ?? (x.due_date !== null && x.due_date <= limit);
    const rights = rightsFrom(v, { assignerId: x.assigner_id, assigneeId: x.assignee_id, isPrivate: x.is_private, listId: x.list_id }, x.list_id ? (roles.get(x.list_id) ?? null) : null, false);
    return { id: x.id, name: x.name, status: x.status, priority: x.priority, due_date: x.due_date, assignee_id: x.assignee_id, assignee_name: x.assignee_name, assigner_id: x.assigner_id, list_id: x.list_id, section_id: x.section_id, version: x.version, important, urgent, overridden: x.override !== null, can_priority: canSetPriority(rights), cell: cellOf(important, urgent) };
  });
}

/** The cell of every task of a list for the caller: important = priority high, urgent = deadline within 2 days (the caller's own placement replaces it). */
export async function listMatrix(ctx: Ctx, i: z.output<typeof ViewInput>): Promise<z.infer<typeof MatrixOut>> {
  const a = await loadList(ctx, i.id, "open");
  const today = vnDate(new Date());
  const r = await ctx.db.execute(sql`SELECT ${MATRIX_COLUMNS}
    FROM ${matrixFrom(a.v.userId)}
    WHERE t.list_id = ${i.id}::uuid AND t.deleted_at IS NULL${statusSql(i.status)} AND t.id IN (${taskVisibleSql(a.v, { listIds: [i.id], status: i.status })})
    ${MATRIX_ORDER} LIMIT ${MAX_GANTT_TASKS + 1}`);
  const all = r.rows as unknown as MatrixRow[];
  const truncated = all.length > MAX_GANTT_TASKS;
  return { list_id: i.id, today, urgent_days: URGENT_DAYS, tasks: await matrixTasks(ctx, a.v, truncated ? all.slice(0, MAX_GANTT_TASKS) : all, today), truncated };
}

export const MatrixSetInput = z.object({ id: Id, urgent: z.boolean() });

/** The caller's own "Gấp" placement of a task they see (a person who may not change the deadline drags along this axis). Nobody else reads it. */
export async function setMatrixCell(ctx: Ctx, i: z.output<typeof MatrixSetInput>): Promise<{ id: string; urgent: boolean }> {
  const { v, t } = await seen(ctx, i.id);
  await ctx.db.execute(sql`INSERT INTO ws_matrix_overrides (user_id, task_id, urgent, updated_at) /*scope:system*/ VALUES (${v.userId}::uuid, ${t.id}::uuid, ${i.urgent}, now())
    ON CONFLICT (user_id, task_id) DO UPDATE SET urgent = EXCLUDED.urgent, updated_at = now()`);
  return { id: t.id, urgent: i.urgent };
}

/** Removes the caller's own placement: the cell follows the deadline again. Removing nothing is fine. */
export async function clearMatrixCell(ctx: Ctx, i: { id: string }): Promise<{ id: string }> {
  const { v, t } = await seen(ctx, i.id);
  await ctx.db.execute(sql`DELETE FROM ws_matrix_overrides /*scope:system*/ WHERE user_id = ${v.userId}::uuid AND task_id = ${t.id}::uuid`);
  return { id: t.id };
}

/** A task the caller sees (a private task is seen by its owner only: the visibility function decides), or not_found. */
async function seen(ctx: Ctx, id: string) {
  const v = await viewerOf(ctx);
  return { v, t: await loadTask(ctx, v, id) };
}
