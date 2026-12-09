import { sql, type SQL } from "drizzle-orm";
import type { Actor } from "@soe/shared";
import { computeScope, type AccessContext } from "../../auth/access";
import type { Executor } from "@soe/db";

/**
 * Who sees which task (design module10 4.0, order of rules). ONE function builds the SQL for every read of tasks (lists, search, Inbox, AI,
 * metric sources): the branches are joined by UNION. Never fold them into one OR condition: measured 4-5 times slower at 500,000 tasks (design 12.2).
 * The branch "can open the attached row" is NOT here: it only applies when a task is opened from its row (10D).
 */
export const MEMBER_ROLES = ["manager", "leader", "user"] as const;
export const LIST_ROLES = ["manager", "member", "follower"] as const;
export type ListRole = (typeof LIST_ROLES)[number];

export interface Viewer {
  userId: string;
  /** Holds a role that may use Workhub (Manager, Leader, User). Admin and Guest see nothing. */
  member: boolean;
  isManager: boolean;
  isLeader: boolean;
  /** People of the Manager's tree, without the Manager. Empty unless the Manager role is held. */
  tree: string[];
  /** People of the Leader's team, without the Leader. */
  team: string[];
}

type Ctx = { access: AccessContext; db: Executor; actor?: Actor };

/** The viewer of a call, from the org-tree helper of Module 1 (`computeScope`). The Admin role never widens the view. */
export async function viewerOf(ctx: Ctx): Promise<Viewer> {
  const p = await ctx.access.requirePrincipal();
  const roles = p.kind === "person" ? p.roles : [];
  const isManager = roles.includes("manager");
  const isLeader = roles.includes("leader");
  const member = isManager || isLeader || roles.includes("user");
  const others = async (role: "manager" | "leader"): Promise<string[]> => {
    const s = await computeScope(ctx.db, { ...p, roles: [role] }, "deal");
    return s.all ? [] : s.userIds.filter((id) => id !== p.userId);
  };
  return { userId: p.userId, member, isManager, isLeader, tree: member && isManager ? await others("manager") : [], team: member && isLeader ? await others("leader") : [] };
}

export const uuidArray = (ids: string[]): SQL => sql`${`{${ids.join(",")}}`}::uuid[]`;

/**
 * `SELECT id` of the tasks the viewer sees. `ids` narrows every branch to those tasks (a point lookup), which is how a single-task command checks access
 * in a millisecond instead of evaluating the whole union.
 */
export function taskVisibleSql(v: Viewer, opts: { ids?: string[] } = {}): SQL {
  if (!v.member) return sql`/*scope*/ SELECT NULL::uuid AS id WHERE false`;
  const u = v.userId;
  const only = opts.ids ? sql` AND t.id = ANY(${uuidArray(opts.ids)})` : sql``;
  const branches: SQL[] = [
    ...ownBranches(v, sql`t.deleted_at IS NULL${only}`),
    // 4. The receiver of a sub-task sees the parent.
    sql`SELECT p.id FROM ws_tasks c JOIN ws_tasks p ON p.id = c.parent_id
      WHERE c.assignee_id = ${u}::uuid AND c.deleted_at IS NULL AND p.deleted_at IS NULL AND NOT p.is_private${opts.ids ? sql` AND p.id = ANY(${uuidArray(opts.ids)})` : sql``}`,
    // 6. Whoever sees the parent through rules 1-3 and 5 sees ALL its public sub-tasks, in full (Opus 09/12). One level, and NOT through rule 4: the receiver of
    // one sub-task sees the parent, but not its other sub-tasks. With `ids` the parents are looked up from the asked tasks, so it stays a point lookup.
    sql`SELECT c.id FROM ws_tasks c WHERE c.deleted_at IS NULL AND NOT c.is_private${opts.ids ? sql` AND c.id = ANY(${uuidArray(opts.ids)})` : sql``}
      AND c.parent_id IN (${sql.join(ownBranches(v, opts.ids ? sql`t.deleted_at IS NULL AND t.id IN (SELECT parent_id FROM ws_tasks WHERE id = ANY(${uuidArray(opts.ids)}) AND parent_id IS NOT NULL)` : sql`t.deleted_at IS NULL`), sql` UNION `)})`,
  ];
  return sql`/*scope*/ ${sql.join(branches, sql` UNION `)}`;
}

/** Rules 1, 2, 3 and 5 of design 4 (everything but the rules about sub-tasks), each one a `SELECT id` over `ws_tasks t` narrowed by `live`. */
function ownBranches(v: Viewer, live: SQL): SQL[] {
  const u = v.userId;
  const branches: SQL[] = [
    // 1. A private task: only its owner (the giver, who is also the receiver).
    sql`SELECT t.id FROM ws_tasks t WHERE ${live} AND t.is_private AND t.assigner_id = ${u}::uuid`,
    // 2. Roles on the task itself.
    sql`SELECT t.id FROM ws_tasks t WHERE ${live} AND NOT t.is_private AND t.assigner_id = ${u}::uuid`,
    sql`SELECT t.id FROM ws_tasks t WHERE ${live} AND NOT t.is_private AND t.assignee_id = ${u}::uuid`,
    sql`SELECT t.id FROM ws_tasks t WHERE ${live} AND NOT t.is_private AND t.current_approver_id = ${u}::uuid`,
    sql`SELECT t.id FROM ws_task_watchers w JOIN ws_tasks t ON t.id = w.task_id WHERE w.user_id = ${u}::uuid AND ${live} AND NOT t.is_private`,
    // 3. The person who manages the list sees every task of it; members and followers when the "see others" switch is on (no row = on).
    sql`SELECT t.id FROM ws_list_members m JOIN ws_tasks t ON t.list_id = m.list_id WHERE m.user_id = ${u}::uuid AND m.role = 'manager' AND ${live} AND NOT t.is_private`,
    sql`SELECT t.id FROM ws_list_members m JOIN ws_tasks t ON t.list_id = m.list_id
      WHERE m.user_id = ${u}::uuid AND m.role IN ('member', 'follower') AND ${live} AND NOT t.is_private
        AND NOT EXISTS (SELECT 1 FROM ws_list_permissions p WHERE p.list_id = m.list_id AND p.role = m.role AND p.permission = 'see_others' AND NOT p.allowed)`,
  ];
  // 5. Leader (team) and Manager (tree): public tasks whose giver or receiver is one of their people.
  const people = [...new Set([...v.team, ...v.tree])];
  if (people.length > 0) {
    branches.push(sql`SELECT t.id FROM ws_tasks t WHERE ${live} AND NOT t.is_private AND t.assigner_id = ANY(${uuidArray(people)})`);
    branches.push(sql`SELECT t.id FROM ws_tasks t WHERE ${live} AND NOT t.is_private AND t.assignee_id = ANY(${uuidArray(people)})`);
  }
  return branches;
}

/** The condition of design 4.0 for a task without a parent, as SQL over the alias `t` of `ws_tasks`: the task is private. Same text for the recompute and for the tests. */
export const PRIVATE_COND = sql`(
  t.assignee_id IS NOT NULL AND t.assigner_id = t.assignee_id
  AND NOT EXISTS (SELECT 1 FROM ws_task_watchers w WHERE w.task_id = t.id)
  AND (t.list_id IS NULL OR EXISTS (SELECT 1 FROM ws_lists l WHERE l.id = t.list_id AND l.kind = 'personal' AND l.owner_id = t.assigner_id))
  AND (t.row_id IS NULL OR NOT EXISTS (SELECT 1 FROM dh_tables dt JOIN dh_datahubs dd ON dd.id = dt.datahub_id WHERE dt.id = t.row_table_id AND dd.system_key = 'deal'))
)`;

/**
 * Recomputes `is_private` for these tasks or for every task of a list, in the caller's transaction. Call it after ANY change of giver, receiver,
 * followers, list or attached row (design 4.0). Returns the tasks whose flag changed, with the new value.
 */
export async function recomputePrivacy(db: Executor, target: { ids?: string[]; listId?: string }): Promise<{ id: string; isPrivate: boolean }[]> {
  if (target.ids && target.ids.length === 0) return [];
  const which = target.ids ? sql`t.id = ANY(${uuidArray(target.ids)})` : sql`t.list_id = ${target.listId}::uuid`;
  // Maintenance of a derived flag on rows the caller already may change: no user scope applies.
  // Tasks without a parent follow design 4.0; a sub-task is private exactly when its parent is (Opus 09/12), so it is set in a second step from the parent's new flag.
  const top = await db.execute(sql`UPDATE ws_tasks t SET is_private = ${PRIVATE_COND}
    WHERE /*scope:system*/ t.deleted_at IS NULL AND t.parent_id IS NULL AND ${which} AND t.is_private IS DISTINCT FROM ${PRIVATE_COND}
    RETURNING t.id, t.is_private`);
  const childWhich = target.ids ? sql`(c.id = ANY(${uuidArray(target.ids)}) OR c.parent_id = ANY(${uuidArray(target.ids)}))` : sql`c.list_id = ${target.listId}::uuid`;
  const kids = await db.execute(sql`UPDATE ws_tasks c SET is_private = p.is_private FROM ws_tasks p
    WHERE /*scope:system*/ p.id = c.parent_id AND c.deleted_at IS NULL AND ${childWhich} AND c.is_private IS DISTINCT FROM p.is_private
    RETURNING c.id, c.is_private`);
  return [...top.rows, ...kids.rows].map((x) => ({ id: (x as { id: string }).id, isPrivate: (x as { is_private: boolean }).is_private }));
}