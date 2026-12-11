import { sql, type SQL } from "drizzle-orm";
import type { Actor } from "@soe/shared";
import { computeScope, type AccessContext, type Principal } from "../../auth/access";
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
  return viewerOfPrincipal(ctx.db, await ctx.access.requirePrincipal());
}

/** Same as `viewerOf` for a principal already loaded (the metric engine runs with only a database and an actor, sometimes the owner of a dashboard). */
export async function viewerOfPrincipal(db: Executor, p: Principal): Promise<Viewer> {
  const roles = p.kind === "person" ? p.roles : [];
  const isManager = roles.includes("manager");
  const isLeader = roles.includes("leader");
  const member = isManager || isLeader || roles.includes("user");
  const others = async (role: "manager" | "leader"): Promise<string[]> => {
    const s = await computeScope(db, { ...p, roles: [role] }, "deal");
    return s.all ? [] : s.userIds.filter((id) => id !== p.userId);
  };
  return { userId: p.userId, member, isManager, isLeader, tree: member && isManager ? await others("manager") : [], team: member && isLeader ? await others("leader") : [] };
}

/** The Inbox condition of design 2.1 over the alias `a` of `ws_tasks` (the text of the partial index is repeated so that Postgres uses it). */
export function inboxPred(userId: string, A: SQL): SQL {
  const exact = sql`((${A}.parent_id IS NULL AND ${A}.list_id IS NULL AND ${A}.row_id IS NULL) OR (${A}.kind <> 'meeting' AND ${A}.priority IS NULL) OR ${A}.due_date IS NULL OR ${A}.assignee_id IS NULL)`;
  return sql`${A}.deleted_at IS NULL AND ${A}.status IN ('todo', 'doing', 'review') AND (
    (${A}.assignee_id = ${userId}::uuid AND (${A}.list_id IS NULL OR ${A}.priority IS NULL OR ${A}.due_date IS NULL) AND ${exact})
    OR (${A}.assignee_id IS NULL AND ${A}.created_by = ${userId}::uuid))`;
}

export const uuidArray = (ids: string[]): SQL => sql`${`{${ids.join(",")}}`}::uuid[]`;

/**
 * What the caller asks of the tasks it reads. The filter is pushed INTO every branch of the visibility union, so each branch uses its own index and the
 * union never builds the whole set of tasks a person sees (design 12.2: 500,000 tasks, ~45,000 seen per person). Every field narrows the RESULT tasks;
 * the caller still applies its own exact conditions on top, so a filter here may be weaker than the caller's but never stronger.
 */
export interface TaskFilter {
  ids?: string[];
  assigneeIds?: string[];
  assignerId?: string;
  approverId?: string;
  listIds?: string[];
  parentId?: string;
  createdBy?: string;
  /** Tasks with no receiver. */
  unassigned?: boolean;
  /** `open` (todo, doing, review), `closed` (done, will not do, cancelled), one status, or nothing / `all`. */
  status?: string;
  dueFrom?: string;
  dueTo?: string;
  /** Accent- and case-insensitive substring of the name, the same test as the list filter `contains` (and the same trigram index). */
  nameContains?: string;
  /** Any other narrowing condition, written over the alias it receives (`t`, `p` or `c`). */
  where?: (a: SQL) => SQL;
}

const OPEN_STATUSES = sql`('todo', 'doing', 'review')`;
const CLOSED_STATUSES = sql`('done', 'wont_do', 'cancelled')`;
const likeEscape = (s: string): string => s.replace(/[\\%_]/g, (m) => "\\" + m);

/** The name test of the list filter `contains`: written so the trigram index (`ws_tasks_name_search_idx`) matches it. */
function nameTest(a: SQL, needle: string): SQL {
  return sql`soe_unaccent(lower(${a}.name)) LIKE soe_unaccent(lower(${"%" + likeEscape(needle) + "%"})) ESCAPE '\\'`;
}

/** The conditions of a filter over the alias `a` of `ws_tasks` (it always excludes deleted tasks). */
export function filterConds(f: TaskFilter, a: string): SQL[] {
  const A = sql.raw(a);
  const one = (col: string, ids: string[]): SQL => (ids.length === 1 ? sql`${A}.${sql.raw(col)} = ${ids[0]}::uuid` : sql`${A}.${sql.raw(col)} = ANY(${uuidArray(ids)})`);
  const c: SQL[] = [sql`${A}.deleted_at IS NULL`];
  if (f.ids) c.push(one("id", f.ids));
  if (f.assigneeIds) c.push(one("assignee_id", f.assigneeIds));
  if (f.assignerId) c.push(sql`${A}.assigner_id = ${f.assignerId}::uuid`);
  if (f.approverId) c.push(sql`${A}.current_approver_id = ${f.approverId}::uuid`);
  if (f.listIds) c.push(one("list_id", f.listIds));
  if (f.parentId) c.push(sql`${A}.parent_id = ${f.parentId}::uuid`);
  if (f.createdBy) c.push(sql`${A}.created_by = ${f.createdBy}::uuid`);
  if (f.unassigned) c.push(sql`${A}.assignee_id IS NULL`);
  if (f.status === "open") c.push(sql`${A}.status IN ${OPEN_STATUSES}`);
  else if (f.status === "closed") c.push(sql`${A}.status IN ${CLOSED_STATUSES}`);
  else if (f.status && f.status !== "all") c.push(sql`${A}.status = ${f.status}`);
  if (f.dueFrom) c.push(sql`${A}.due_date >= ${f.dueFrom}::date`);
  if (f.dueTo) c.push(sql`${A}.due_date <= ${f.dueTo}::date`);
  if (f.nameContains) c.push(nameTest(A, f.nameContains));
  if (f.where) c.push(f.where(A));
  return c;
}
const and = (c: SQL[]): SQL => sql.join(c, sql` AND `);

/**
 * `SELECT id` of the tasks the viewer sees, narrowed by `filter` (an array is an OR of filters, each one pushed into its own branches).
 * No filter: the whole set (only for a caller that really needs it). `ids` is the point lookup of a single-task command.
 * `disjoint`: the filters of an array never select the same task (different statuses, say), so no duplicate has to be removed.
 * `columns`: more columns of `ws_tasks` to return next to `id` (a caller that aggregates reads them from here instead of joining the tasks again).
 * When the filter already implies a role on the task (receiver or giver is the viewer or a person of their team or tree, or the viewer is the approver),
 * the branches that cannot add anything are dropped: the answer is the viewer's own private tasks plus the public ones the filter selects.
 * A name search (`nameContains`) uses the "candidates first" form: the trigram index selects the tasks whose name matches, then each of them is checked
 * against the rules of design 4 written as one condition (`visiblePred`). The OR is over that small set, never over the whole table (Opus 10/12, question 32).
 */
export function taskVisibleSql(v: Viewer, filter: TaskFilter | TaskFilter[] = {}, opts: { columns?: string[]; disjoint?: boolean } = {}): SQL {
  if (!v.member) return sql`/*scope*/ SELECT NULL::uuid AS id${sql.join((opts.columns ?? []).map((c) => sql`, NULL AS ${sql.raw(c)}`), sql``)} WHERE false`;
  const alts = Array.isArray(filter) ? filter : [filter];
  const groups = alts.map((f) => {
    const g = branchesOf(v, f, opts.columns ?? []);
    return sql`(${sql.join(g.branches.map((b) => sql`(${b})`), g.disjoint ? sql` UNION ALL ` : sql` UNION `)})`;
  });
  return sql`/*scope*/ ${sql.join(groups, opts.disjoint ? sql` UNION ALL ` : sql` UNION `)}`;
}

export function impliesRole(v: Viewer, f: TaskFilter): boolean {
  const allowed = new Set([v.userId, ...v.team, ...v.tree]);
  if (f.assigneeIds && f.assigneeIds.length > 0 && f.assigneeIds.every((x) => allowed.has(x))) return true;
  if (f.assignerId && allowed.has(f.assignerId)) return true;
  return f.approverId === v.userId;
}

function branchesOf(v: Viewer, f: TaskFilter, columns: string[]): { branches: SQL[]; disjoint: boolean } {
  const u = v.userId;
  const rel = sql.raw("ws_tasks");
  const cols = (a: string): SQL => sql.raw(["id", ...columns].map((c) => `${a}.${c}`).join(", "));
  const live = (a: string): SQL => and(filterConds(f, a));
  if (!impliesRole(v, f) && f.nameContains) {
    return { disjoint: true, branches: [sql`SELECT ${cols("t")} FROM ws_tasks t WHERE ${live("t")} AND ${visiblePred(v, "t")}`] };
  }
  if (impliesRole(v, f)) {
    return {
      disjoint: true,
      branches: [
        // A private task has the same giver and receiver: with receivers that are not the viewer (the staff page) there is none to read.
        ...(f.assigneeIds && !f.assigneeIds.includes(u) ? [] : [sql`SELECT ${cols("t")} FROM ${rel} t WHERE ${live("t")} AND t.is_private AND t.assigner_id = ${u}::uuid`]),
        sql`SELECT ${cols("t")} FROM ${rel} t WHERE ${live("t")} AND NOT t.is_private`,
      ],
    };
  }
  return {
    disjoint: false,
    branches: [
      ...ownBranches(v, live("t"), rel, cols("t")),
      // 4. The receiver of a sub-task sees the parent.
      sql`SELECT ${cols("p")} FROM ws_tasks c JOIN ${rel} p ON p.id = c.parent_id
        WHERE c.assignee_id = ${u}::uuid AND c.deleted_at IS NULL AND NOT p.is_private AND ${live("p")}`,
      // 6. Whoever sees the parent through rules 1-3 and 5 sees ALL its public sub-tasks, in full (Opus 09/12). One level, and NOT through rule 4: the receiver of
      // one sub-task sees the parent, but not its other sub-tasks. The parents looked at are only those of the sub-tasks the filter selects.
      sql`SELECT ${cols("c")} FROM ${rel} c WHERE ${live("c")} AND NOT c.is_private AND c.parent_id IS NOT NULL
        AND c.parent_id IN (${sql.join(ownBranches(v, sql`t.deleted_at IS NULL AND t.id IN (SELECT k.parent_id FROM ${rel} k WHERE k.parent_id IS NOT NULL AND NOT k.is_private AND ${live("k")})`, sql.raw("ws_tasks"), sql.raw("t.id")), sql` UNION `)})`,
    ],
  };
}

/**
 * The rules of design 4 as ONE condition over the alias `a` of `ws_tasks` (the same rules as the UNION branches below). Only for a set of tasks already
 * narrowed by an index (a name search): over the whole table this OR measured 4-5 times slower than the UNION.
 */
function ownPred(v: Viewer, a: string): SQL {
  const A = sql.raw(a);
  const u = v.userId;
  const parts: SQL[] = [
    sql`${A}.assigner_id = ${u}::uuid`,
    sql`${A}.assignee_id = ${u}::uuid`,
    sql`${A}.current_approver_id = ${u}::uuid`,
    sql`EXISTS (SELECT 1 FROM ws_task_watchers w WHERE w.task_id = ${A}.id AND w.user_id = ${u}::uuid)`,
    sql`EXISTS (SELECT 1 FROM ws_list_members m WHERE m.list_id = ${A}.list_id AND m.user_id = ${u}::uuid AND m.role = 'manager')`,
    sql`EXISTS (SELECT 1 FROM ws_list_members m WHERE m.list_id = ${A}.list_id AND m.user_id = ${u}::uuid AND m.role IN ('member', 'follower')
      AND NOT EXISTS (SELECT 1 FROM ws_list_permissions p WHERE p.list_id = m.list_id AND p.role = m.role AND p.permission = 'see_others' AND NOT p.allowed))`,
  ];
  const people = [...new Set([...v.team, ...v.tree])];
  if (people.length > 0) parts.push(sql`${A}.assigner_id = ANY(${uuidArray(people)})`, sql`${A}.assignee_id = ANY(${uuidArray(people)})`);
  return sql`((${A}.is_private AND ${A}.assigner_id = ${u}::uuid) OR (NOT ${A}.is_private AND (${sql.join(parts, sql` OR `)})))`;
}

/** Rules 1-6 of design 4 as one condition over the alias `a` (a task that is not deleted). `false` for a person with no Workhub rights. */
export function visiblePred(v: Viewer, a: string): SQL {
  if (!v.member) return sql`false`;
  const A = sql.raw(a);
  const u = v.userId;
  // The marker tells the query guard that the visibility rules are applied (also when the caller selects only a few columns).
  return sql`(/*scope*/ ${ownPred(v, a)}
    OR (NOT ${A}.is_private AND ${A}.id IN (SELECT c.parent_id FROM ws_tasks c WHERE c.assignee_id = ${u}::uuid AND c.deleted_at IS NULL AND c.parent_id IS NOT NULL))
    OR (NOT ${A}.is_private AND ${A}.parent_id IS NOT NULL AND EXISTS (SELECT 1 FROM ws_tasks p WHERE p.id = ${A}.parent_id AND p.deleted_at IS NULL AND ${ownPred(v, "p")})))`;
}

/** Rules 1, 2, 3 and 5 of design 4 (everything but the rules about sub-tasks), each one a `SELECT` of `out` over `rel t` (the tasks table, or the tasks of a name search) narrowed by `live`. */
function ownBranches(v: Viewer, live: SQL, rel: SQL, out: SQL): SQL[] {
  const u = v.userId;
  const branches: SQL[] = [
    // 1. A private task: only its owner (the giver, who is also the receiver).
    sql`SELECT ${out} FROM ${rel} t WHERE ${live} AND t.is_private AND t.assigner_id = ${u}::uuid`,
    // 2. Roles on the task itself.
    sql`SELECT ${out} FROM ${rel} t WHERE ${live} AND NOT t.is_private AND t.assigner_id = ${u}::uuid`,
    sql`SELECT ${out} FROM ${rel} t WHERE ${live} AND NOT t.is_private AND t.assignee_id = ${u}::uuid`,
    sql`SELECT ${out} FROM ${rel} t WHERE ${live} AND NOT t.is_private AND t.current_approver_id = ${u}::uuid`,
    sql`SELECT ${out} FROM ws_task_watchers w JOIN ${rel} t ON t.id = w.task_id WHERE w.user_id = ${u}::uuid AND ${live} AND NOT t.is_private`,
    // 3. The person who manages the list sees every task of it; members and followers when the "see others" switch is on (no row = on).
    sql`SELECT ${out} FROM ws_list_members m JOIN ${rel} t ON t.list_id = m.list_id WHERE m.user_id = ${u}::uuid AND m.role = 'manager' AND ${live} AND NOT t.is_private`,
    sql`SELECT ${out} FROM ws_list_members m JOIN ${rel} t ON t.list_id = m.list_id
      WHERE m.user_id = ${u}::uuid AND m.role IN ('member', 'follower') AND ${live} AND NOT t.is_private
        AND NOT EXISTS (SELECT 1 FROM ws_list_permissions p WHERE p.list_id = m.list_id AND p.role = m.role AND p.permission = 'see_others' AND NOT p.allowed)`,
  ];
  // 5. Leader (team) and Manager (tree): public tasks whose giver or receiver is one of their people.
  const people = [...new Set([...v.team, ...v.tree])];
  if (people.length > 0) {
    branches.push(sql`SELECT ${out} FROM ${rel} t WHERE ${live} AND NOT t.is_private AND t.assigner_id = ANY(${uuidArray(people)})`);
    branches.push(sql`SELECT ${out} FROM ${rel} t WHERE ${live} AND NOT t.is_private AND t.assignee_id = ANY(${uuidArray(people)})`);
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