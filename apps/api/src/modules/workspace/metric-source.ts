import { sql } from "drizzle-orm";
import { AppError } from "@soe/shared";
import type { MColumn, MTable } from "@soe/metrics";
import type { Executor } from "@soe/db";
import type { Actor } from "@soe/shared";
import { loadPrincipal } from "../../auth/access";
import { z } from "zod";
import { defineQuery } from "../../core/registry";
import { taskVisibleSql, viewerOfPrincipal, visiblePred } from "./visibility";

/**
 * The tasks of Workhub as a source of the metric engine (design module10 5.5, Opus 11/12). A system table that is not a Datahub table: `resolveSource` turns the reserved name
 * `workhub:tasks` into this `MTable`. Its `rel` is a sub-query over `ws_tasks` that holds ONLY the public tasks the reader sees (the same `taskVisibleSql` as every other read of tasks,
 * so the filter is pushed into the branches; a private task never enters), shaped like a Datahub row: `id`, dates, people and a `data` object that holds the cells. Joins onto other tables are not
 * offered. Cache: `scopeKey` holds the reader; the worker clears `WORKHUB_TABLE_ID` when a task or a list changes (`metrics/invalidate.ts`).
 */
export const WORKHUB_SOURCE = "workhub:tasks";
/** Fixed id of the virtual table (the cache and the invalidation message are keyed by table id). */
export const WORKHUB_TABLE_ID = "00000000-0000-4000-8000-0000000000a1";

export const isWorkhubSource = (ref: string): boolean => ref.trim().toLowerCase() === WORKHUB_SOURCE;

const STATUS_OPTIONS = [
  { id: "todo", name: "Cần làm" },
  { id: "doing", name: "Đang làm" },
  { id: "review", name: "Chờ duyệt" },
  { id: "done", name: "Xong" },
  { id: "wont_do", name: "Không làm" },
  { id: "cancelled", name: "Huỷ" },
];
const KIND_OPTIONS = [{ id: "task", name: "Việc" }, { id: "meeting", name: "Họp" }];
const PRIORITY_OPTIONS = [{ id: "high", name: "Cao" }, { id: "medium", name: "Trung bình" }, { id: "low", name: "Thấp" }];

/** `read` of a column that is not a plain key of `data`: the sub-select runs only when a metric uses the column. */
const lazy = (sqlOf: (id: string) => string) => (data: string, as: "text" | "json") => sql.raw(as === "json" ? sqlOf(`(${data}->>'id')::uuid`) : `(${sqlOf(`(${data}->>'id')::uuid`)})::text`);

const COLUMNS: MColumn[] = [
  { key: "name", name: "Tên việc", kind: "text", typeLabel: "Văn bản" },
  { key: "type", name: "Loại", kind: "enum", options: KIND_OPTIONS, typeLabel: "Loại việc" },
  { key: "status", name: "Trạng thái", kind: "enum", options: STATUS_OPTIONS, typeLabel: "Trạng thái" },
  { key: "assigner", name: "Người giao", kind: "uuid", typeLabel: "Người" },
  { key: "assignee", name: "Người nhận", kind: "uuid", typeLabel: "Người" },
  { key: "list", name: "List", kind: "text", typeLabel: "Tên list" },
  { key: "row", name: "Dòng gắn", kind: "uuid", typeLabel: "Mã dòng (deal)" },
  { key: "priority", name: "Ưu tiên", kind: "enum", options: PRIORITY_OPTIONS, typeLabel: "Ưu tiên" },
  { key: "due", name: "Thời hạn", kind: "date", typeLabel: "Ngày" },
  { key: "completed", name: "Ngày xong", kind: "datetime", typeLabel: "Ngày giờ" },
  { key: "overdue", name: "Quá hạn", kind: "boolean", typeLabel: "Có/không" },
  { key: "due_changes", name: "Số lần dời hạn", kind: "number", typeLabel: "Số" },
  { key: "est_h", name: "Giờ ước lượng", kind: "number", typeLabel: "Số giờ" },
  { key: "start", name: "Giờ bắt đầu", kind: "datetime", typeLabel: "Ngày giờ" },
  { key: "end", name: "Giờ kết thúc", kind: "datetime", typeLabel: "Ngày giờ" },
  { key: "guest", name: "Khách họp", kind: "text", typeLabel: "Văn bản" },
  { key: "meeting_h", name: "Giờ họp", kind: "number", typeLabel: "Số giờ" },
  {
    key: "focus_h", name: "Giờ Focus", kind: "number", typeLabel: "Số giờ",
    read: lazy((id) => `(SELECT coalesce(sum(s.active_sec), 0)::numeric / 3600 FROM ws_focus_sessions s WHERE s.task_id = ${id} AND s.state = 'ended' AND s.deleted_at IS NULL)`),
  },
  {
    key: "tag", name: "Tag chung", kind: "set", typeLabel: "Nhiều tag",
    read: lazy((id) => `(SELECT coalesce(jsonb_agg(g.name ORDER BY g.name), '[]'::jsonb) FROM ws_task_tags tt JOIN ws_tags g ON g.id = tt.tag_id WHERE tt.task_id = ${id} AND g.scope = 'shared' AND g.deleted_at IS NULL)`),
  },
  { key: "_created_at", name: "Ngày tạo", kind: "datetime", meta: "created_at", typeLabel: "Ngày giờ" },
  { key: "_updated_at", name: "Ngày sửa", kind: "datetime", meta: "updated_at", typeLabel: "Ngày giờ" },
];

const TODAY = `(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;

/** The cells of one row (design 5.5), each one the SQL of its key in `data`. `t` is the fenced inner query of `workhubTable`. */
function dataCells(): Record<string, string> {
  return {
    id: "t.id", name: "t.name", type: "t.kind", status: "t.status", assigner: "t.assigner_id", assignee: "t.assignee_id",
    list: "CASE WHEN t.l_kind = 'team' OR t.l_owner_id = __ME__ THEN t.l_name END", row: "t.row_id", priority: "t.priority", due: "t.due_date", completed: "t.completed_at",
    overdue: `(t.status IN ('todo', 'doing') AND t.due_date IS NOT NULL AND t.due_date < ${TODAY})`, due_changes: "t.due_change_count",
    est_h: "t.estimate_min::numeric / 60", start: "CASE WHEN t.kind = 'meeting' THEN t.plan_start END", end: "CASE WHEN t.kind = 'meeting' THEN t.plan_end END",
    guest: "CASE WHEN t.kind = 'meeting' THEN nullif(t.meeting->>'guest', '') END",
    meeting_h: "CASE WHEN t.kind = 'meeting' AND t.plan_start IS NOT NULL AND t.plan_end IS NOT NULL THEN extract(epoch FROM (t.plan_end - t.plan_start)) / 3600 END",
  };
}

/** The JSON of one row with ONLY the keys the metric reads (see `workhubTable`): building all 17 cells for 480k tasks was the cost of a cold chart (3.5 s for a Manager at 500k tasks, 10P-B). */
function dataSql(used: Set<string>): string {
  const cells = dataCells();
  return `jsonb_build_object(${Object.keys(cells).filter((k) => used.has(k)).map((k) => `'${k}', ${cells[k]}`).join(", ")})`;
}

type Ctx = { db: Executor; actor: Actor };

/** The metric table of the tasks the person behind `ctx.actor` sees. A person with no Workhub rights (Admin, Guest) gets an empty table. */
export async function workhubTable(ctx: Ctx): Promise<MTable> {
  const p = await loadPrincipal(ctx.db, ctx.actor.userId);
  if (!p) throw new AppError("not_found", "Không tìm thấy người dùng.");
  const v = await viewerOfPrincipal(ctx.db, p);
  // A person who sees through the tree or the team reads (nearly) the whole table: one condition on each task (the first branch of it is true for almost all) beats the union of nine branches that sorts 960k ids to remove the duplicates (10P-B).
  const whole = v.tree.length > 0 || v.team.length > 0;
  const visible = taskVisibleSql(v, { where: (a) => sql`NOT ${a}.is_private` });
  // The JSON of a row holds only the cells the metric reads: `read` of each column notes its key while the engine builds the statement, and the text of `data` is written when the statement is rendered.
  const used = new Set<string>();
  const data = { getSQL: () => sql.raw(dataSql(used).replace("__ME__", `'${v.userId}'::uuid`)) };
  const columns = COLUMNS.map((c) => (c.read ? { ...c, read: (d: string, as: "text" | "json") => { used.add("id"); return c.read!(d, as); } } : c.key in dataCells() ? { ...c, read: (d: string, as: "text" | "json") => { used.add(c.key); return sql.raw(`${d}${as === "text" ? "->>" : "->"}'${c.key}'`); } } : c));
  // The visible tasks are picked in an inner query fenced by OFFSET 0: the JSON of the row (many expressions) is built only for the rows that survive the join, never for every task of the table
  // (10P-B: for a person who sees 13k of 480k tasks the planner hashed the whole table and built the JSON of all of it first, 2.6 s).
  const rel = sql`(SELECT t.id, 0::bigint AS row_no, t.created_at, t.updated_at, t.created_by, t.updated_by, NULL::timestamptz AS deleted_at, ${sql.raw(`'${WORKHUB_TABLE_ID}'::uuid`)} AS table_id, ${data} AS data
    FROM (SELECT t.id, t.name, t.kind, t.status, t.assigner_id, t.assignee_id, t.row_id, t.priority, t.due_date, t.completed_at, t.due_change_count, t.estimate_min, t.plan_start, t.plan_end, t.meeting,
        t.created_at, t.updated_at, t.created_by, t.updated_by, l.kind AS l_kind, l.owner_id AS l_owner_id, l.name AS l_name
      FROM ws_tasks t LEFT JOIN ws_lists l ON l.id = t.list_id
      WHERE t.deleted_at IS NULL AND NOT t.is_private AND ${whole ? visiblePred(v, "t") : sql`t.id IN (${visible})`} ${whole ? sql`` : sql`OFFSET 0`}) t)`;
  return {
    id: WORKHUB_TABLE_ID,
    name: "Việc (Workhub)",
    columns,
    scope: (alias) => sql`/*scope:rows*/ ${sql.raw(alias)}.table_id = ${sql.raw(`'${WORKHUB_TABLE_ID}'::uuid`)}`,
    rel,
    // Who sees which tasks depends on the reader; the statement itself carries the reader's id and people, this key keeps one reader's cached answer from another's.
    scopeKey: `workhub:${v.member ? v.userId : "none"}`,
  };
}

/**
 * The columns of the source for the chart builder of the web (one list, the same `COLUMNS` the engine reads): the web cannot ask a Datahub table for them.
 * Needs the same right as reading tasks; the numbers themselves still follow `taskVisibleSql`.
 */
export const workspaceMetricSourceOperations = [
  defineQuery({
    name: "workspace.metric_source.get",
    summary: "Cột của nguồn chỉ số `workhub:tasks` (các việc công mình thấy): tên, loại giá trị, lựa chọn. Dùng để dựng biểu đồ và chỉ số từ việc Workhub.",
    description: "Đặt `source: \"workhub:tasks\"` ở chỉ số (`metrics.query`, biểu đồ); gọi cột bằng đúng tên trong danh sách này. Không ghép bảng khác.",
    permission: "workspace:task:read",
    aiAllowed: true,
    input: z.object({}),
    output: z.object({
      source: z.string(),
      name: z.string(),
      columns: z.array(z.object({ key: z.string(), name: z.string(), kind: z.string(), type_label: z.string().nullable(), options: z.array(z.object({ id: z.string(), name: z.string() })).nullable() })),
    }),
    http: { method: "GET", path: "/workspace/metric-source" },
    handler: async () => ({
      source: WORKHUB_SOURCE,
      name: "Việc (Workhub)",
      columns: COLUMNS.map((c) => ({ key: c.key, name: c.name, kind: c.kind as string, type_label: c.typeLabel ?? null, options: c.options ?? null })),
    }),
  }),
];
