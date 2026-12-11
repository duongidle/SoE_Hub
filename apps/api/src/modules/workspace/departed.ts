import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import type { Actor } from "@soe/shared";
import { defineQuery } from "../../core/registry";
import type { HandlerCtx } from "../../core/types";
import { taskVisibleSql, viewerOf } from "./visibility";

type Ctx = HandlerCtx<Actor>;
const Id = z.uuid();

/**
 * "Việc của người đã rời" (design module10 4.2, 11): the OPEN tasks a Leader or Manager can see whose receiver no longer works in the tree. The task keeps the name
 * of the person who left; this page lets the Leader or Manager give it to someone else with `workspace.task.bulk_update` (`changes.assignee_id`, each task through the
 * rules of `workspace.task.update`). "Left" is ONE test, `departedCond`: the receiver is locked or not a person who may use Workhub (reason `locked`), or is no longer
 * placed under a Manager (the org record ended, reason `left_tree`; a Manager needs no record). Private tasks never appear (the receiver is the giver).
 */
export const departedCond = (a: SQL): SQL => sql`(${a}.assignee_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM users u WHERE u.id = ${a}.assignee_id AND u.kind = 'person' AND u.status = 'active' AND u.roles && ARRAY['manager','leader','user']::text[]
    AND (u.roles @> ARRAY['manager']::text[] OR EXISTS (SELECT 1 FROM org_memberships m WHERE m.user_id = u.id AND m.valid_to IS NULL))))`;

const PersonOut = z.object({ user_id: Id, full_name: z.string().nullable(), reason: z.enum(["locked", "left_tree"]), open_tasks: z.number().int() });
const ItemOut = z.object({
  id: Id, name: z.string(), status: z.string(), priority: z.string().nullable(), due_date: z.string().nullable(), due_at: z.string().nullable(), overdue: z.boolean(),
  assignee_id: Id, assignee_name: z.string().nullable(), assignee_reason: z.enum(["locked", "left_tree"]),
  assigner_id: Id, assigner_name: z.string().nullable(), list_id: Id.nullable(), list_name: z.string().nullable(),
});
const DepartedOut = z.object({ items: z.array(ItemOut), total: z.number().int(), page: z.number().int(), page_size: z.number().int(), people: z.array(PersonOut) });
const DepartedIn = z.object({
  assignee_id: Id.optional().describe("Chỉ việc của một người đã rời."),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(50).describe("Tối đa 200 = số việc `workspace.task.bulk_update` nhận một lần."),
});

const reasonSql = sql`CASE WHEN u.status = 'active' AND u.kind = 'person' AND u.roles && ARRAY['manager','leader','user']::text[] THEN 'left_tree' ELSE 'locked' END`;

/** Tasks of people who left, for a Leader or a Manager only (the rest of people have nobody to hand over for). */
export async function departedTasks(ctx: Ctx, i: z.infer<typeof DepartedIn>): Promise<z.infer<typeof DepartedOut>> {
  const v = await viewerOf(ctx);
  if (!v.isLeader && !v.isManager) throw new AppError("forbidden", "Chỉ Leader hoặc Manager xem việc của người đã rời.");
  const cols = ["name", "status", "priority", "due_date", "due_at", "assignee_id", "assigner_id", "list_id"];
  const vis = taskVisibleSql(v, { status: "open", assigneeIds: undefined, where: (a) => sql`${a}.is_private = false AND ${departedCond(a)}${i.assignee_id ? sql` AND ${a}.assignee_id = ${i.assignee_id}::uuid` : sql``}` }, { columns: cols });
  const people = (await ctx.db.execute(sql`SELECT v.assignee_id AS user_id, u.full_name, ${reasonSql} AS reason, count(*)::int AS open_tasks
    FROM (${vis}) v JOIN users u ON u.id = v.assignee_id GROUP BY v.assignee_id, u.full_name, u.status, u.kind, u.roles ORDER BY u.full_name NULLS LAST, v.assignee_id`)).rows as z.infer<typeof PersonOut>[];
  const total = people.reduce((n, p) => n + p.open_tasks, 0);
  const rows = (await ctx.db.execute(sql`SELECT v.id, v.name, v.status, v.priority, v.due_date::text AS due_date, to_char(v.due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS due_at,
      (v.due_date IS NOT NULL AND v.due_date < (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) AS overdue,
      v.assignee_id, au.full_name AS assignee_name, ${reasonSql} AS assignee_reason, v.assigner_id, gu.full_name AS assigner_name, v.list_id, l.name AS list_name
    FROM (${vis}) v JOIN users u ON u.id = v.assignee_id JOIN users au ON au.id = v.assignee_id JOIN users gu ON gu.id = v.assigner_id LEFT JOIN ws_lists l ON l.id = v.list_id /*scope:system*/
    ORDER BY (v.due_date IS NULL), v.due_date, v.id LIMIT ${i.page_size} OFFSET ${(i.page - 1) * i.page_size}`)).rows as z.infer<typeof ItemOut>[];
  return { items: rows, total, page: i.page, page_size: i.page_size, people };
}

export const workspaceDepartedOperations = [
  defineQuery({
    name: "workspace.departed.list",
    summary: "Việc của người đã rời (Leader, Manager): việc mở tôi thấy mà người nhận đã bị khoá hoặc không còn trong cây. Giao lại bằng workspace.task.bulk_update với changes.assignee_id.",
    description: "`people` gom theo người đã rời (lý do `locked` hoặc `left_tree`, số việc mở); `items` là các việc, hạn gần trước, tối đa 200 một trang, `total` là số việc mở của cả danh sách. Việc riêng tư không bao giờ có ở đây.",
    permission: "workspace:task:read",
    aiAllowed: true,
    input: DepartedIn,
    output: DepartedOut,
    http: { method: "GET", path: "/workspace/departed-tasks" },
    handler: async (ctx, i) => departedTasks(ctx, i),
  }),
];
