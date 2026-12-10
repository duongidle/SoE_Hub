import { sql, type SQL } from "drizzle-orm";
import { listPage, type FieldMap } from "@soe/db";
import { AppError, type FilterNode } from "@soe/shared";
import type { ListOutput } from "../../core/types";
import { approvalDetail } from "./approval";
import { attachmentsOf } from "./attachments";
import { depsOfTask } from "./deps";
import { canFillRegion, cfFieldMap, cfPushdown, cfRefs, fieldsOfTask, loadCfDefs } from "./fields";
import { openDueRequest } from "./due-requests";
import { tagsOf } from "./tags";
import { canReopen, isOpen, loadTask, loadTaskAccess, rightsOf, taskOut, watcherIds, type Ctx } from "./tasks";
import { impliesRole, taskVisibleSql, viewerOf, visiblePred, type TaskFilter, type Viewer } from "./visibility";

export const taskFields: FieldMap = {
  id: { type: "uuid", expr: sql`t.id` },
  name: { type: "text", expr: sql`t.name` },
  kind: { type: "enum", expr: sql`t.kind`, values: ["task", "meeting"] },
  list_id: { type: "uuid", expr: sql`t.list_id` },
  section_id: { type: "uuid", expr: sql`t.section_id` },
  parent_id: { type: "uuid", expr: sql`t.parent_id` },
  row_table_id: { type: "uuid", expr: sql`t.row_table_id` },
  row_id: { type: "uuid", expr: sql`t.row_id` },
  is_private: { type: "boolean", expr: sql`t.is_private` },
  human_only: { type: "boolean", expr: sql`t.human_only` },
  assigner_id: { type: "uuid", expr: sql`t.assigner_id` },
  assignee_id: { type: "uuid", expr: sql`t.assignee_id` },
  assigner_name: { type: "text", expr: sql`(SELECT /*scope:system*/ u.full_name FROM users u WHERE u.id = t.assigner_id)`, sortable: false },
  assignee_name: { type: "text", expr: sql`(SELECT /*scope:system*/ u.full_name FROM users u WHERE u.id = t.assignee_id)`, sortable: false },
  priority: { type: "enum", expr: sql`t.priority`, values: ["high", "medium", "low"], sortExpr: sql`CASE t.priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 END` },
  due_date: { type: "date", expr: sql`t.due_date` },
  due_at: { type: "datetime", expr: sql`t.due_at` },
  plan_start: { type: "datetime", expr: sql`t.plan_start` },
  plan_end: { type: "datetime", expr: sql`t.plan_end` },
  status: { type: "enum", expr: sql`t.status`, values: ["todo", "doing", "review", "done", "wont_do", "cancelled"] },
  estimate_min: { type: "number", expr: sql`t.estimate_min` },
  due_change_count: { type: "number", expr: sql`t.due_change_count` },
  completed_at: { type: "datetime", expr: sql`t.completed_at` },
  cancel_reason: { type: "text", expr: sql`t.cancel_reason`, sortable: false },
  source_module: { type: "text", expr: sql`t.source_module`, sortable: false },
  current_approver_id: { type: "uuid", expr: sql`t.current_approver_id` },
  approval: { type: "enum", expr: sql`t.approval`, values: ["required", "none"], sortable: false },
  recurrence_id: { type: "uuid", expr: sql`t.recurrence_id` },
  child_total: { type: "number", expr: sql`(SELECT count(*)::int FROM ws_tasks c WHERE /*scope:system*/ c.parent_id = t.id AND c.deleted_at IS NULL)`, sortable: false },
  child_done: { type: "number", expr: sql`(SELECT count(*)::int FROM ws_tasks c WHERE /*scope:system*/ c.parent_id = t.id AND c.deleted_at IS NULL AND c.status = 'done')`, sortable: false },
  version: { type: "number", expr: sql`t.version` },
  created_at: { type: "datetime", expr: sql`t.created_at` },
  updated_at: { type: "datetime", expr: sql`t.updated_at` },
};
// The names are scalar sub-queries, not joins: they run for the rows of the page only, after the sort and the limit.
const from = sql`ws_tasks t`;
const OPEN_SQL = sql`t.status IN ('todo', 'doing', 'review')`;

/**
 * The Inbox of one person (design 2.1): open tasks they receive, or created by them with no receiver, that miss a place (list or attached row; a sub-task
 * follows its parent), a priority (a meeting needs none), a deadline or a receiver. The loose condition repeats the text of the partial index so that
 * Postgres uses it; the exact condition follows.
 */
export function inboxCond(userId: string): SQL {
  const exact = sql`((t.parent_id IS NULL AND t.list_id IS NULL AND t.row_id IS NULL) OR (t.kind <> 'meeting' AND t.priority IS NULL) OR t.due_date IS NULL OR t.assignee_id IS NULL)`;
  return sql`t.deleted_at IS NULL AND ${OPEN_SQL} AND (
    (t.assignee_id = ${userId}::uuid AND (t.list_id IS NULL OR t.priority IS NULL OR t.due_date IS NULL) AND ${exact})
    OR (t.assignee_id IS NULL AND t.created_by = ${userId}::uuid))`;
}

interface ListParams {
  filter?: FilterNode | null;
  sort?: string | null;
  fields?: string | null;
  limit?: number;
  cursor?: string | null;
  include_total?: boolean;
}

export interface TaskListFilters {
  assignee_id?: string;
  assigner_id?: string;
  list_id?: string;
  parent_id?: string;
  kind?: string;
  status?: string;
  in_inbox?: boolean;
  /** Tasks waiting for this person's approval ("Chờ tôi duyệt"). */
  approver_id?: string;
  /** A shared tag of the tree, or the caller's own personal tag. Someone else's personal tag matches nothing. */
  tag_id?: string;
  due_from?: string;
  due_to?: string;
}

/** The text of a top-level `name contains <text>` condition of a list filter (alone or inside an `and`), to push into the visibility branches (trigram index). */
function nameNeedle(f: FilterNode | null | undefined): string | undefined {
  if (!f) return undefined;
  if ("and" in f) {
    for (const x of f.and) {
      const n = nameNeedle(x);
      if (n) return n;
    }
    return undefined;
  }
  if ("or" in f) return undefined;
  return f.field === "name" && f.op === "contains" && typeof f.value === "string" && f.value.trim() !== "" ? f.value : undefined;
}

/** Every read of tasks goes through here: the visibility function is part of the base condition. */
/** `extra`: conditions of the caller inside the module (the staff page), added to the base condition. */
/** `opts.filter`: more narrowing pushed into the visibility branches (the staff page). The exact conditions stay in `extra`. */
/** `opts.visible`: a `SELECT id` that replaces the shared visibility function, for the one path that opens tasks from a Datahub row (design 4, rule 7; `rows.ts`). */
export async function listTasks(ctx: Ctx, i: TaskListFilters & ListParams, v: Viewer, extra: SQL[] = [], opts: { visible?: SQL; filter?: TaskFilter } = {}): Promise<ListOutput> {
  if (!v.member) throw new AppError("forbidden", "Bạn không dùng được Workhub.");
  // The same narrowing as the exact conditions below, pushed into every branch of the visibility function.
  const kind = i.kind;
  const needle = opts.visible ? undefined : nameNeedle(i.filter);
  // Custom fields named by the filter or the sort (`cf_<id>`): their conditions are pushed into every branch like the others, the exact ones stay in the list filter.
  const cfDefs = await loadCfDefs(ctx, cfRefs(i.filter, i.sort));
  const cfPush = cfPushdown(i.filter, cfDefs);
  const wheres: ((a: SQL) => SQL)[] = [];
  if (kind) wheres.push((a: SQL) => sql`${a}.kind = ${kind}`);
  if (cfPush) wheres.push(cfPush);
  if (opts.filter?.where) wheres.push(opts.filter.where);
  const push: TaskFilter = {
    ...(i.assignee_id ? { assigneeIds: [i.assignee_id] } : {}),
    ...(i.assigner_id ? { assignerId: i.assigner_id } : {}),
    ...(i.approver_id ? { approverId: i.approver_id } : {}),
    ...(i.list_id ? { listIds: [i.list_id] } : {}),
    ...(i.parent_id ? { parentId: i.parent_id } : {}),
    status: i.status ?? "open",
    ...(i.due_from ? { dueFrom: i.due_from } : {}),
    ...(i.due_to ? { dueTo: i.due_to } : {}),
    ...(needle ? { nameContains: needle } : {}),
    ...opts.filter,
    ...(wheres.length > 0 ? { where: (a: SQL) => sql.join(wheres.map((w) => w(a)), sql` AND `) } : {}),
  };
  const inbox: TaskFilter[] = [
    { ...push, ...(push.assigneeIds ? {} : { assigneeIds: [v.userId] }), where: (a) => (push.where ? sql`(${a}.list_id IS NULL OR ${a}.priority IS NULL OR ${a}.due_date IS NULL) AND ${push.where(a)}` : sql`(${a}.list_id IS NULL OR ${a}.priority IS NULL OR ${a}.due_date IS NULL)`) },
    { ...push, unassigned: true, createdBy: v.userId },
  ];
  // A name search checks the rules on the tasks the trigram index selects ("candidates first", see `visiblePred`); every other read pushes its filter into the UNION.
  const seen = opts.visible ? sql`t.id IN (${opts.visible})` : needle && !i.in_inbox && !impliesRole(v, push) ? visiblePred(v, "t") : sql`t.id IN (${taskVisibleSql(v, i.in_inbox ? inbox : push)})`;
  const conds: SQL[] = [sql`t.deleted_at IS NULL`, seen];
  if (i.assignee_id) conds.push(sql`t.assignee_id = ${i.assignee_id}::uuid`);
  if (i.assigner_id) conds.push(sql`t.assigner_id = ${i.assigner_id}::uuid`);
  if (i.list_id) conds.push(sql`t.list_id = ${i.list_id}::uuid`);
  if (i.parent_id) conds.push(sql`t.parent_id = ${i.parent_id}::uuid`);
  if (i.kind) conds.push(sql`t.kind = ${i.kind}`);
  const st = i.status ?? "open";
  if (st === "open") conds.push(OPEN_SQL);
  else if (st === "closed") conds.push(sql`t.status IN ('done', 'wont_do', 'cancelled')`);
  else if (st !== "all") conds.push(sql`t.status = ${st}`);
  conds.push(...extra);
  if (i.in_inbox) conds.push(inboxCond(v.userId));
  if (i.approver_id) conds.push(sql`t.current_approver_id = ${i.approver_id}::uuid`);
  if (i.tag_id) conds.push(sql`EXISTS (SELECT 1 FROM ws_task_tags x JOIN ws_tags g ON g.id = x.tag_id /*scope:system*/ WHERE x.task_id = t.id AND x.tag_id = ${i.tag_id}::uuid AND (g.scope = 'shared' OR g.owner_id = ${v.userId}::uuid))`);
  if (i.due_from) conds.push(sql`t.due_date >= ${i.due_from}::date`);
  if (i.due_to) conds.push(sql`t.due_date <= ${i.due_to}::date`);
  return listPage(ctx.db, {
    from,
    fields: cfDefs.length > 0 ? { ...taskFields, ...cfFieldMap(cfDefs, sql`t`) } : taskFields,
    baseWhere: sql.join(conds.map((c) => sql`(${c})`), sql` AND `),
    filter: i.filter,
    sort: i.sort,
    defaultSort: [{ field: i.in_inbox ? "created_at" : "due_date", dir: i.in_inbox ? "desc" : "asc" }, { field: "id", dir: "asc" }],
    select: i.fields,
    limit: i.limit,
    cursor: i.cursor,
    includeTotal: i.include_total,
  });
}

/** One task for its detail pane: the task, followers, sub-tasks (name, receiver, status), Description and Result, and what the caller may do. */
export async function getTask(ctx: Ctx, id: string, rowId?: string) {
  const v = await viewerOf(ctx);
  const { row: t, viaRow } = await loadTaskAccess(ctx, v, id, rowId);
  const r = await rightsOf(ctx, v, t);
  const open = isOpen(t.status);
  const kids = await ctx.db.execute(sql`SELECT c.id, c.name, c.status, c.version, c.assignee_id, u.full_name AS assignee_name, c.due_date::text AS due_date FROM ws_tasks c LEFT JOIN users u ON u.id = c.assignee_id
    WHERE /*scope:system*/ c.parent_id = ${t.id}::uuid AND c.deleted_at IS NULL ORDER BY c.created_at, c.id`);
  const contents = await ctx.db.execute(sql`SELECT region, content, text, version FROM ws_task_contents WHERE /*scope:system*/ task_id = ${t.id}::uuid`);
  const names = await ctx.db.execute(sql`SELECT id, full_name FROM users WHERE id = ANY(${`{${[t.assignerId, t.assigneeId, ...(await watcherIds(ctx.db, t.id))].filter(Boolean).join(",")}}`}::uuid[])`);
  const nameOf = new Map((names.rows as { id: string; full_name: string }[]).map((x) => [x.id, x.full_name]));
  const watchers = await watcherIds(ctx.db, t.id);
  const own = (r.full || r.self) && open;
  const [tags, attachments, due_request, approval, fields, deps] = await Promise.all([tagsOf(ctx.db, t.id, v.userId), attachmentsOf(ctx.db, t.id), openDueRequest(ctx, t.id), approvalDetail(ctx, t.id, rowId), fieldsOfTask(ctx, v, t, r, { readOnly: viaRow }), viaRow ? Promise.resolve({ before: [], after: [] }) : depsOfTask(ctx, v, t)]);
  return {
    ...taskOut(t),
    assigner_name: nameOf.get(t.assignerId) ?? null,
    assignee_name: t.assigneeId ? (nameOf.get(t.assigneeId) ?? null) : null,
    watchers: watchers.map((w) => ({ user_id: w, full_name: nameOf.get(w) ?? null })),
    children: (kids.rows as { id: string; name: string; status: string; version: number; assignee_id: string | null; assignee_name: string | null; due_date: string | null }[]).map((c) => ({ id: c.id, name: c.name, status: c.status, version: c.version, assignee_id: c.assignee_id, assignee_name: c.assignee_name, due_date: c.due_date })),
    contents: (contents.rows as { region: string; content: unknown; text: string; version: number }[]).map((c) => ({ region: c.region, content: c.content, text: c.text, version: c.version })),
    tags,
    attachments,
    due_request,
    approval_info: approval,
    fields,
    /** Finish-to-start dependencies: `before` = tasks this one waits for, `after` = tasks waiting for it; only tasks the caller sees, each with its `warning` (or null). */
    deps,
    // Opened only through its row: read-only, whatever the rights above say.
    can: viaRow ? { decide: false, request_due: false, set_approval: false, edit_all: false, edit_assignee_fields: false, complete: false, cancel: false, reopen: false, watch: false, fill_description_fields: false, fill_result_fields: false, fill_review_fields: false } : {
      fill_description_fields: canFillRegion("description", v, t, r),
      fill_result_fields: canFillRegion("result", v, t, r),
      fill_review_fields: canFillRegion("review", v, t, r),
      decide: approval.can_decide,
      request_due: open && r.isAssignee && !r.self && t.kind !== "meeting" && !!t.dueDate && !due_request,
      set_approval: open && r.full,
      edit_all: own,
      edit_assignee_fields: open && (r.isAssignee || own),
      complete: open && r.isAssignee,
      cancel: open && r.full,
      reopen: !open && canReopen(t, r),
      watch: open,
    },
  };
}

export async function taskHistory(ctx: Ctx, id: string, rowId?: string) {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, id, rowId);
  // `field:<id>` (review: `field:<id>:<round>`) is a custom field: the name is the field's current name (a hidden field keeps its name).
  const r = await ctx.db.execute(sql`SELECT h.id, h.created_at, h.actor_id, u.full_name AS actor_name, h.via, h.connection_name, h.field, h.old_value, h.new_value, d.name AS field_name, d.type AS field_type
    FROM ws_task_history h LEFT JOIN users u ON u.id = h.actor_id
    LEFT JOIN ws_field_defs d ON h.field LIKE 'field:%' AND d.id::text = split_part(h.field, ':', 2)
    WHERE /*scope:system*/ h.task_id = ${t.id}::uuid ORDER BY h.created_at, h.id`);
  return {
    items: (r.rows as { id: string; created_at: Date; actor_id: string | null; actor_name: string | null; via: string; connection_name: string | null; field: string; old_value: unknown; new_value: unknown; field_name: string | null; field_type: string | null }[]).map((h) => ({
      id: h.id, at: new Date(h.created_at).toISOString(), actor_id: h.actor_id, actor_name: h.actor_name, via: h.via, connection_name: h.connection_name, field: h.field, old: h.old_value, new: h.new_value,
      ...(h.field_name ? { field_name: h.field_name, field_type: h.field_type } : {}),
    })),
  };
}

