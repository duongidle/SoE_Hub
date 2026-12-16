import { sql } from "drizzle-orm";
import type { Actor } from "@soe/shared";
import { AppError, toActorRef } from "@soe/shared";
import { enqueueOutbox } from "@soe/db";
import type { Db, Executor } from "@soe/db";
import { AccessContext, PrincipalLoader } from "../../auth/access";
import type { HandlerCtx } from "../../core/types";
import { createSection } from "../workspace/folders";
import { CreateListInput, cancelOpenTasks, createList, updateList } from "../workspace/lists";
import { onTaskStatus } from "../workspace/events";
import { CreateInput, createTask, setContent } from "../workspace/tasks";
import { addDays, ds, loadPerson, planFrom, type PlanRow } from "./shared";

/**
 * Onboarding as a view of Workhub (design module10 5.2). The plan stays the template; every occurrence of an item becomes ONE Workhub task
 * (`source_module = onboarding`, `source_ref` = the occurrence id, `human_only`) in the team list "Onboarding – <name>". `onb_occurrences`
 * keeps only the calendar (which dates exist, so the totals of a plan are known before a task is made); the state of an occurrence is the state of
 * its task. Tasks are made 7 days ahead by `materializePlan` (job and on assign); a tick of a later one makes its task first.
 */
type Ctx = HandlerCtx<Actor>;
export const SOURCE = "onboarding";
export const HORIZON_DAYS = 7;

const WORKER: Actor = { userId: "00000000-0000-0000-0000-000000000000", via: "worker", connectionId: null, automationId: null, sessionId: null, scopes: [], ip: null, userAgent: "soe-onboarding" };

/** A context that acts as `userId` (the giver of the plan) with the ordinary Workhub rules: the same checks as when the Leader makes the task by hand. */
export function actAs(db: Executor, userId: string, requestId = "onboarding"): Ctx {
  const actor: Actor = { ...WORKER, userId };
  return { db, actor, requestId, audit: () => undefined, access: new AccessContext(actor, db, new PrincipalLoader(db)) } as unknown as Ctx;
}

/** The giver of the tasks: the direct Leader of the person, else their Manager (design 5.2). */
export async function giverOf(db: Executor, plan: Pick<PlanRow, "staffId" | "treeId">): Promise<string> {
  const [m] = (await db.execute(sql`/*scope:system*/ SELECT leader_id, manager_id FROM org_memberships WHERE user_id = ${plan.staffId}::uuid AND valid_to IS NULL`)).rows as { leader_id: string | null; manager_id: string | null }[];
  return m?.leader_id ?? m?.manager_id ?? plan.treeId;
}

/**
 * Locks the plan row for the rest of the caller's transaction and reads its followers and list as they are now. The `plan` object a caller holds may
 * be stale (loaded before the lock), and `writeFollowers` locks the same row FOR UPDATE: so a follower removed by `plan.followers.set` is never put back
 * on the list from an old copy. FOR NO KEY UPDATE (the lock an UPDATE of the row takes) and not FOR SHARE: callers update the plan row later in the same
 * transaction (`list_id` below, `touch`), and two FOR SHARE holders that both upgrade would deadlock.
 * Lock order: every path that changes the occurrences or tasks of a plan takes this lock (or a stronger one on the plan row) BEFORE it touches them
 * (`plan.save`, `plan.week_break`, `taskOfOccurrence`, the job, `writeFollowers`, `plan.assign` by its UPDATE), so two of them never wait on each other in a circle.
 */
export async function lockPlanTeam(db: Executor, planId: string): Promise<{ followers: string[]; listId: string | null }> {
  const [r] = (await db.execute(sql`/*scope:system*/ SELECT followers, list_id FROM onb_plans WHERE id = ${planId}::uuid FOR NO KEY UPDATE`)).rows as { followers: string[] | null; list_id: string | null }[];
  return { followers: r?.followers ?? [], listId: r?.list_id ?? null };
}

/** The team list of a running plan: made on first use, its team follows the plan (Leader manages, the person is a Member, followers follow). */
export async function ensureList(db: Executor, plan: PlanRow, requestId?: string): Promise<{ listId: string; giverId: string }> {
  // Fresh followers and list, not the caller's copy (see `lockPlanTeam`); also keeps two runs from both making a list.
  const team = await lockPlanTeam(db, plan.id);
  const giverId = await giverOf(db, plan);
  const staffId = plan.staffId!;
  let listId = team.listId;
  if (listId) {
    const ok = await db.execute(sql`/*scope:system*/ SELECT 1 FROM ws_lists WHERE id = ${listId}::uuid AND deleted_at IS NULL`);
    if (!ok.rows.length) listId = null;
  }
  if (!listId) {
    const [u] = (await db.execute(sql`/*scope:system*/ SELECT full_name FROM users WHERE id = ${staffId}::uuid`)).rows as { full_name: string }[];
    const base = `Onboarding – ${u?.full_name ?? "nhân sự"}`.slice(0, 110);
    const gctx = actAs(db, giverId, requestId);
    for (let n = 1; n <= 20 && !listId; n++) {
      const name = n === 1 ? base : `${base} (${n})`;
      try {
        listId = (await createList(gctx, CreateListInput.parse({ name, kind: "team", approval: "none", goal: "Việc trong lộ trình onboarding, tạo từ lộ trình." }))).id;
      } catch (e) {
        if (!(e instanceof AppError) || (e.details as { reason?: string } | undefined)?.reason !== "name_taken") throw e;
      }
    }
    if (!listId) throw new AppError("conflict", "Không đặt được tên list onboarding.", { reason: "onboarding_list_name" });
    await db.execute(sql`/*scope:system*/ UPDATE onb_plans SET list_id = ${listId}::uuid WHERE id = ${plan.id}::uuid`);
  }
  await putMember(db, listId, giverId, "manager");
  if (staffId !== giverId) await putMember(db, listId, staffId, "member");
  for (const f of team.followers) if (f !== giverId && f !== staffId) await putMember(db, listId, f, "follower");
  return { listId, giverId };
}

/** One person into the team of a plan's list: direct SQL (no "added to list" notice for something the system does), never lowering a Manager or a Member. */
const putMember = (db: Executor, listId: string, userId: string, role: "manager" | "member" | "follower") => db.execute(sql`INSERT INTO ws_list_members (list_id, user_id, role) VALUES (${listId}::uuid, ${userId}::uuid, ${role}) /*scope:system*/
    ON CONFLICT (list_id, user_id) DO UPDATE SET role = CASE WHEN ws_list_members.role = 'manager' OR EXCLUDED.role = 'manager' THEN 'manager' WHEN EXCLUDED.role = 'member' THEN 'member' ELSE ws_list_members.role END`);

/**
 * The followers of a plan changed (`plan.followers.set`, `plan.save`): its live list follows at once (module10 5.2). Followers join as Theo dõi with the
 * same rule as `ensureList`; a removed follower leaves the list only where their role there is Theo dõi (a Manager or Member row stays, so does the giver
 * and the person on the plan). No list yet: nothing to do, `ensureList` adds `plan.followers` when it makes the list. Tasks of the plan carry no
 * followers of their own (`makeTasks` sets none), so nothing else to take away.
 */
export async function syncListFollowers(db: Executor, plan: PlanRow, before: readonly string[], after: readonly string[]): Promise<void> {
  if (!plan.listId || !plan.staffId) return;
  const live = await db.execute(sql`/*scope:system*/ SELECT 1 FROM ws_lists WHERE id = ${plan.listId}::uuid AND deleted_at IS NULL`);
  if (!live.rows.length) return;
  const keep = new Set([await giverOf(db, plan), plan.staffId]);
  const removed = before.filter((f) => !after.includes(f) && !keep.has(f));
  // Every current follower is put again (the upsert is idempotent), so a list that missed one catches up.
  for (const f of after) if (!keep.has(f)) await putMember(db, plan.listId, f, "follower");
  if (removed.length) {
    await db.execute(sql`DELETE FROM ws_list_members WHERE /*scope:system*/ list_id = ${plan.listId}::uuid AND role = 'follower' AND user_id = ANY(${`{${removed.join(",")}}`}::uuid[])`);
  }
}

interface Todo {
  id: string;
  on_date: unknown;
  due_at: string | null;
  name: string;
  description: string | null;
  link: string | null;
  due_time: string | null;
  week_no: number;
  week_name: string | null;
  position: number;
}

async function sectionFor(gctx: Ctx, listId: string, cache: Map<string, string>, weekNo: number, weekName: string | null): Promise<string> {
  const name = `Tuần ${weekNo}${weekName ? `: ${weekName}` : ""}`.slice(0, 120);
  const hit = cache.get(name);
  if (hit) return hit;
  const [s] = (await gctx.db.execute(sql`/*scope:system*/ SELECT id FROM ws_sections WHERE list_id = ${listId}::uuid AND name = ${name} AND deleted_at IS NULL LIMIT 1`)).rows as { id: string }[];
  const id = s?.id ?? (await createSection(gctx, { list_id: listId, name })).id;
  cache.set(name, id);
  return id;
}

const description = (t: Todo): { text: string; json: unknown } | null => {
  const text = [t.description, t.link ? `Liên kết: ${t.link}` : null].filter(Boolean).join("\n");
  return text ? { text, json: { type: "doc", content: text.split("\n").map((l) => ({ type: "paragraph", content: [{ type: "text", text: l }] })) } } : null;
};

/** Makes the tasks of the given occurrences (all of one plan). */
async function makeTasks(db: Executor, plan: PlanRow, todo: Todo[], requestId?: string): Promise<number> {
  if (!todo.length || !plan.staffId) return 0;
  const { listId, giverId } = await ensureList(db, plan, requestId);
  const gctx = actAs(db, giverId, requestId);
  const sections = new Map<string, string>();
  let made = 0;
  for (const t of todo) {
    const date = ds(t.on_date)!;
    const sectionId = await sectionFor(gctx, listId, sections, t.week_no, t.week_name);
    const task = await createTask(gctx, CreateInput.parse({
      name: t.name, assignee_id: plan.staffId, list_id: listId, section_id: sectionId, priority: "medium", due_date: date, due_time: t.due_time ?? undefined,
      human_only: true, approval: "none", source_module: SOURCE, source_ref: t.id,
    }));
    const d = description(t);
    if (d) await setContent(gctx, { id: task.id, region: "description", text: d.text, json: d.json });
    await db.execute(sql`/*scope:system*/ UPDATE onb_occurrences SET task_id = ${task.id}::uuid WHERE id = ${t.id}::uuid`);
    made++;
  }
  return made;
}

const SELECT_TODO = sql`o.id, o.on_date, o.due_at, i.name, i.description, i.link, i.due_time, i.week_no, w.name AS week_name, i.position
  FROM onb_occurrences o JOIN onb_items i ON i.id = o.item_id LEFT JOIN onb_weeks w ON w.plan_id = o.plan_id AND w.week_no = i.week_no`;

/**
 * Brings the tasks of one plan up to date inside the caller's transaction: every occurrence dated within 7 days (or past, not made yet) of a running plan.
 * Safe to run twice (`task_id` is the marker; the rows are locked, so two runs never both make one).
 */
export async function materializePlan(db: Executor, plan: PlanRow, now = new Date(), requestId?: string): Promise<number> {
  if (!plan.staffId) return 0;
  const horizon = addDays(new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10), HORIZON_DAYS);
  const active = plan.status === "active";
  const rows = (await db.execute(sql`/*scope:system*/ SELECT ${SELECT_TODO} WHERE o.plan_id = ${plan.id}::uuid AND o.task_id IS NULL
    AND (${active ? sql`true` : sql`false`} AND o.on_date <= ${horizon}::date) ORDER BY o.on_date, i.position FOR UPDATE OF o SKIP LOCKED`)).rows as unknown as Todo[];
  return makeTasks(db, plan, rows, requestId);
}

/** The task of one occurrence, made now when it does not exist yet (a tick or an open of a later one). */
export async function taskOfOccurrence(db: Executor, plan: PlanRow, occurrenceId: string, requestId?: string): Promise<string | null> {
  // The plan row before the occurrence row, as every other path (the job, plan.save, week_break): `ensureList` locks the plan, so the reverse order could deadlock.
  await lockPlanTeam(db, plan.id);
  const [cur] = (await db.execute(sql`/*scope:system*/ SELECT task_id FROM onb_occurrences WHERE id = ${occurrenceId}::uuid`)).rows as { task_id: string | null }[];
  if (cur?.task_id) return cur.task_id;
  const rows = (await db.execute(sql`/*scope:system*/ SELECT ${SELECT_TODO} WHERE o.id = ${occurrenceId}::uuid AND o.task_id IS NULL FOR UPDATE OF o`)).rows as unknown as Todo[];
  if (!rows.length) return null;
  await makeTasks(db, plan, rows, requestId);
  const [after] = (await db.execute(sql`/*scope:system*/ SELECT task_id FROM onb_occurrences WHERE id = ${occurrenceId}::uuid`)).rows as { task_id: string | null }[];
  return after?.task_id ?? null;
}

/** The job: every running plan in its own transaction. Returns how many tasks were made. */
export async function runOnboardingMaterialize(db: Db, now = new Date()): Promise<number> {
  const horizon = addDays(new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10), HORIZON_DAYS);
  const ids = (await db.execute(sql`/*scope:system*/ SELECT DISTINCT p.id FROM onb_plans p JOIN onb_occurrences o ON o.plan_id = p.id
    WHERE p.staff_id IS NOT NULL AND o.task_id IS NULL AND p.status = 'active' AND o.on_date <= ${horizon}::date`)).rows as { id: string }[];
  let n = 0;
  for (const { id } of ids) {
    n += await db.transaction(async (tx) => {
      // Locked like `writeFollowers` does, so the list never gets back a follower removed while the job ran.
      const [r] = (await tx.execute(sql`/*scope:system*/ SELECT * FROM onb_plans WHERE id = ${id}::uuid FOR UPDATE`)).rows as Record<string, unknown>[];
      if (!r) return 0;
      return materializePlan(tx, planFrom(r), now);
    });
  }
  return n;
}

/** A plan template was changed: the tasks follow the occurrences. An untouched open task (version 1, still Cần làm) takes the new name and day; a changed one stays as the person left it. */
export async function syncTasks(db: Executor, plan: PlanRow): Promise<void> {
  if (!plan.staffId) return;
  await db.execute(sql`/*scope:system*/ UPDATE ws_tasks t SET name = i.name, due_date = o.on_date, due_at = o.due_at, updated_at = now()
    FROM onb_occurrences o JOIN onb_items i ON i.id = o.item_id
    WHERE o.plan_id = ${plan.id}::uuid AND t.id = o.task_id AND t.version = 1 AND t.status = 'todo' AND t.deleted_at IS NULL
      AND (t.name <> i.name OR t.due_date IS DISTINCT FROM o.on_date OR t.due_at IS DISTINCT FROM o.due_at)`);
}

/**
 * The plan ended (stopped or finished): its list goes to Xong and the open tasks are kept (design 5.2: the Leader chooses "huỷ hết" or "giữ" afterwards, in the
 * notice or with `onboarding.plan.cancel_open_tasks`). Returns the list and how many tasks are still open.
 */
export async function closePlanList(ctx: Ctx, plan: PlanRow): Promise<{ listId: string | null; open: number }> {
  if (!plan.listId) return { listId: null, open: 0 };
  const [l] = (await ctx.db.execute(sql`/*scope:system*/ SELECT status, version FROM ws_lists WHERE id = ${plan.listId}::uuid AND deleted_at IS NULL`)).rows as { status: string; version: number }[];
  if (!l) return { listId: null, open: 0 };
  const [c] = (await ctx.db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM ws_tasks WHERE list_id = ${plan.listId}::uuid AND deleted_at IS NULL AND status IN ('todo', 'doing', 'review')`)).rows as { n: number }[];
  if (l.status !== "done") await updateList(ctx, { id: plan.listId, version: l.version, status: "done", open_tasks: "keep" });
  return { listId: plan.listId, open: c?.n ?? 0 };
}

/** The one told about the open tasks of an ended plan: the direct Leader (else the Manager), unless they ended it themselves. */
export async function noticeTo(ctx: Ctx, plan: PlanRow): Promise<string | null> {
  const p = await loadPerson(ctx.db, plan.staffId!);
  const to = p?.leaderId ?? p?.managerId ?? null;
  return to === ctx.actor.userId ? null : to;
}

/** "Huỷ hết": the open tasks of the ended plan's list are cancelled. */
export async function cancelPlanTasks(ctx: Ctx, plan: PlanRow): Promise<number> {
  return plan.listId ? cancelOpenTasks(ctx, plan.listId, "Lộ trình onboarding đã kết thúc") : 0;
}

/** SQL of the state of an occurrence `o` read from its task `wt` (join `LEFT JOIN ws_tasks wt ON wt.id = o.task_id`). */
export const DONE_AT = sql`CASE WHEN wt.status = 'done' AND wt.deleted_at IS NULL THEN coalesce(wt.completed_at, wt.updated_at) END`;
export const TASK_JOIN = sql`LEFT JOIN ws_tasks wt ON wt.id = o.task_id`;

/** A tick in Workhub or on the Onboarding page is the same Báo xong: it folds into the Leader's daily summary (event `onboarding.item.ticked`). */
onTaskStatus(async (ctx, t, from) => {
  if (t.sourceModule !== SOURCE || t.status !== "done" || from === "done") return;
  const [o] = (await ctx.db.execute(sql`/*scope:system*/ SELECT plan_id FROM onb_occurrences WHERE task_id = ${t.id}::uuid`)).rows as { plan_id: string }[];
  if (!o || !t.assigneeId) return;
  await enqueueOutbox(ctx.db, { event: "onboarding.item.ticked", eventVersion: 1, aggregateType: "onboarding_plan", aggregateId: o.plan_id, payload: { plan_id: o.plan_id, staff_id: t.assigneeId, notify_id: t.assignerId }, actor: toActorRef(ctx.actor), requestId: ctx.requestId });
});
