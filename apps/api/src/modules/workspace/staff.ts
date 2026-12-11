import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { AppError, listParamsShape } from "@soe/shared";
import type { ListOutput } from "../../core/types";
import { listTasks, type TaskListFilters } from "./queries";
import { taskVisibleSql, viewerOf, type Viewer } from "./visibility";
import type { Ctx } from "./tasks";

/**
 * "Nhân viên của tôi" (design 4.2): the one place that decides who is "my staff" and what the numbers mean. A Leader's staff is their team
 * (`leader_id` is them), a Manager's is the whole tree, both from the org-tree helper of Module 1 (`viewerOf`). Tasks go through the visibility
 * function (`taskVisibleSql`), so a private task is never counted or listed. The web only shows these results.
 */
export const STAFF_KINDS = ["open", "late", "review", "closed"] as const;
export type StaffKind = (typeof STAFF_KINDS)[number];
const DEFAULT_DAYS = 30;

const OPEN = sql`t.status IN ('todo', 'doing', 'review')`;
const TODAY = sql`(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;

/** The condition of each kind of number. `closed` is a task closed (done, will not do, cancelled) in the last `days` days. */
function kindCond(kind: StaffKind, days: number): SQL {
  switch (kind) {
    case "open": return OPEN;
    case "late": return sql`(${OPEN} AND t.due_date < ${TODAY})`;
    case "review": return sql`t.status = 'review'`;
    case "closed": return sql`(t.status IN ('done', 'wont_do', 'cancelled') AND coalesce(t.completed_at, t.updated_at) >= now() - make_interval(days => ${days}))`;
  }
}

/** The people under the caller. A caller who is neither Leader nor Manager (including Admin and Guest) gets `forbidden`. */
export async function staffOf(ctx: Ctx): Promise<{ v: Viewer; people: { id: string; full_name: string; roles: string[] }[] }> {
  const v = await viewerOf(ctx);
  if (!v.member || (!v.isLeader && !v.isManager)) throw new AppError("forbidden", "Chỉ Leader và Manager xem được nhân viên của mình.");
  const ids = [...new Set([...v.team, ...v.tree])].filter((id) => id !== v.userId);
  if (ids.length === 0) return { v, people: [] };
  const r = await ctx.db.execute(sql`SELECT id, full_name, roles FROM users WHERE /*scope:system*/ id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND kind = 'person' AND status = 'active'
    AND NOT (roles && ARRAY['guest', 'admin']::text[]) ORDER BY full_name, id`);
  return { v, people: r.rows as unknown as { id: string; full_name: string; roles: string[] }[] };
}

export const StaffOverviewInput = z.object({ days: z.coerce.number().int().min(1).max(365).default(DEFAULT_DAYS) });
export const StaffPerson = z.object({ id: z.uuid(), full_name: z.string(), roles: z.array(z.string()), open: z.number().int(), late: z.number().int(), review: z.number().int(), closed: z.number().int() });
export const StaffOverviewOut = z.object({ days: z.number().int(), people: z.array(StaffPerson) });

/** Per person: open, overdue, waiting for review and closed in the period, counting only the tasks they receive and the caller may see. */
export async function staffOverview(ctx: Ctx, i: z.output<typeof StaffOverviewInput>): Promise<z.infer<typeof StaffOverviewOut>> {
  const { v, people } = await staffOf(ctx);
  if (people.length === 0) return { days: i.days, people: [] };
  const ids = people.map((p) => p.id);
  // Only the tasks the numbers can count: the open ones and the ones closed in the period. The visibility function returns the columns the numbers need,
  // with that filter pushed into its branches, so the tasks are read once.
  const closedInPeriod = (a: SQL): SQL => sql`coalesce(${a}.completed_at, ${a}.updated_at) >= now() - make_interval(days => ${i.days})`;
  const visible = taskVisibleSql(v, [{ assigneeIds: ids, status: "open" }, { assigneeIds: ids, status: "closed", where: closedInPeriod }], { columns: ["assignee_id", "status", "due_date", "completed_at", "updated_at"], disjoint: true });
  const r = await ctx.db.execute(sql`SELECT t.assignee_id AS id,
      count(*) FILTER (WHERE ${kindCond("open", i.days)})::int AS open, count(*) FILTER (WHERE ${kindCond("late", i.days)})::int AS late,
      count(*) FILTER (WHERE ${kindCond("review", i.days)})::int AS review, count(*) FILTER (WHERE ${kindCond("closed", i.days)})::int AS closed
    FROM (${visible}) t GROUP BY t.assignee_id`);
  const n = new Map((r.rows as unknown as { id: string; open: number; late: number; review: number; closed: number }[]).map((x) => [x.id, x]));
  return { days: i.days, people: people.map((p) => ({ id: p.id, full_name: p.full_name, roles: p.roles, open: n.get(p.id)?.open ?? 0, late: n.get(p.id)?.late ?? 0, review: n.get(p.id)?.review ?? 0, closed: n.get(p.id)?.closed ?? 0 })) };
}

export const StaffTasksInput = z.object({
  ...listParamsShape,
  person_id: z.uuid(),
  kind: z.enum(STAFF_KINDS).default("open"),
  days: z.coerce.number().int().min(1).max(365).default(DEFAULT_DAYS),
  list_id: z.uuid().optional(),
});

/** One page of one person's tasks of a kind (the same condition as the number above). Somebody who is not the caller's staff gives `not_found`. */
export async function staffTasks(ctx: Ctx, i: z.output<typeof StaffTasksInput>): Promise<ListOutput> {
  const { v, people } = await staffOf(ctx);
  if (!people.some((p) => p.id === i.person_id)) throw new AppError("not_found", "Không tìm thấy nhân viên.");
  const { person_id, kind, days, ...rest } = i;
  const f: TaskListFilters = { ...rest, assignee_id: person_id, status: "all" };
  // The kind narrows by status in every branch of the visibility function too (late = open, the date test stays exact in `extra`).
  const status = kind === "closed" ? "closed" : kind === "review" ? "review" : "open";
  return listTasks(ctx, f, v, [kindCond(kind, days)], { filter: { status } });
}
