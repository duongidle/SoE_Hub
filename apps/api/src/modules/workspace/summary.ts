import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { dayAfter, dayStart } from "./focus";
import { staffOf } from "./staff";
import { requireMember, vnDate, type Ctx } from "./tasks";
import { DateStr } from "./task-consts";
import { taskVisibleSql, uuidArray, viewerOf, type Viewer } from "./visibility";

/**
 * Summary (design module10 9.7, Stage 10M): what one person did in a period, and the same per staff member for a Leader or Manager. ONE place computes the numbers;
 * the text to copy into a weekly report is made here from those numbers, so the page and the text never disagree. Every read of tasks goes through the shared visibility
 * function, filtered by receiver and by what the number counts, so the page counts only the tasks the caller may see and a private task never reaches a staff number.
 *
 * Definitions (Opus may change, see design/module10-quyet-dinh-khi-code.md 10M-A):
 * - done: tasks the person receives with status `done` and `completed_at` inside the period (a task not needing approval is done when ticked; one needing approval, when approved);
 * - overdue: tasks the person receives that are still open now with a deadline on or before the END of the period and before today;
 * - Focus: ended sessions of the person that STARTED inside the period, in the seconds of focus; by task, by list of the task, by tag (a task with two tags counts in both);
 * - estimate vs real: tasks done in the period with an estimate and at least one Focus session of the person; the real time is all of that person's Focus on the task;
 * - moved deadlines: moves of a deadline to a LATER date, written in the history of the person's tasks inside the period (the same rule that raises `due_change_count`).
 */
export const RANGES = ["day", "week", "month", "custom"] as const;
export const MAX_CUSTOM_DAYS = 366;
const TOP = 10;
const MAX_FOCUS_TASKS = 500;

export const SummaryInput = z.object({
  range: z.enum(RANGES).default("week"),
  date: DateStr.optional().describe("Một ngày nằm trong kỳ (mặc định hôm nay): ngày đó, tuần (thứ Hai-Chủ nhật) hoặc tháng chứa nó."),
  from: DateStr.optional(),
  to: DateStr.optional(),
});
export const StaffSummaryInput = SummaryInput;

const Period = z.object({ range: z.enum(RANGES), from: z.string(), to: z.string(), days: z.number().int() });
export const SummaryOut = z.object({
  period: Period,
  done: z.object({ total: z.number().int(), private: z.number().int() }),
  overdue: z.object({ total: z.number().int(), private: z.number().int() }),
  focus: z.object({
    total_sec: z.number().int(),
    sessions: z.number().int(),
    /** Focus not tied to any task. */
    no_task_sec: z.number().int(),
    by_task: z.array(z.object({ task_id: z.uuid(), name: z.string().nullable(), is_private: z.boolean(), sec: z.number().int() })),
    by_list: z.array(z.object({ list_id: z.uuid().nullable(), name: z.string().nullable(), sec: z.number().int() })),
    by_tag: z.array(z.object({ tag_id: z.uuid(), name: z.string(), sec: z.number().int() })),
  }),
  estimate: z.object({ tasks: z.number().int(), estimate_min: z.number().int(), actual_min: z.number().int() }),
  due_moves: z.number().int(),
  /** A short paragraph to copy into a report. */
  text: z.string(),
});
export const StaffSummaryOut = z.object({
  period: Period,
  people: z.array(z.object({
    id: z.uuid(),
    full_name: z.string(),
    done: z.number().int(),
    overdue: z.number().int(),
    due_moves: z.number().int(),
    /** Done tasks with an estimate and some Focus on them: the estimate, and the total Focus on those tasks (the task total, as the task page shows it). */
    estimate: z.object({ tasks: z.number().int(), estimate_min: z.number().int(), actual_min: z.number().int() }),
  })),
  text: z.string(),
});

const D = 86400_000;
const parse = (s: string): Date => new Date(s + "T00:00:00Z");
const fmt = (d: Date): string => d.toISOString().slice(0, 10);

/** The period of an input: week = Monday to Sunday, month = the calendar month, custom = `from` to `to` (at most one year). */
export function periodOf(i: z.output<typeof SummaryInput>, today: string): z.infer<typeof Period> {
  const anchor = i.date ?? today;
  let from: string;
  let to: string;
  if (i.range === "custom") {
    if (!i.from || !i.to) throw new AppError("validation_error", "Kỳ tuỳ chọn cần `from` và `to`.", { reason: "range_required" });
    from = i.from;
    to = i.to;
  } else if (i.range === "day") {
    from = to = anchor;
  } else if (i.range === "week") {
    const d = parse(anchor);
    const back = (d.getUTCDay() + 6) % 7;
    from = fmt(new Date(d.getTime() - back * D));
    to = fmt(new Date(d.getTime() + (6 - back) * D));
  } else {
    const d = parse(anchor);
    from = fmt(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)));
    to = fmt(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
  }
  const days = Math.round((parse(to).getTime() - parse(from).getTime()) / D) + 1;
  if (days < 1) throw new AppError("validation_error", "Ngày kết thúc phải từ ngày bắt đầu trở đi.", { reason: "range_invalid" });
  if (days > MAX_CUSTOM_DAYS) throw new AppError("validation_error", `Kỳ tối đa ${MAX_CUSTOM_DAYS} ngày.`, { reason: "range_too_long" });
  return { range: i.range, from, to, days };
}

const inPeriod = (col: SQL, p: { from: string; to: string }): SQL => sql`(${col} >= ${dayStart(p.from)} AND ${col} < ${dayAfter(p.to)})`;
const dm = (s: string): string => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
const dmy = (s: string): string => `${dm(s)}/${s.slice(0, 4)}`;
const hm = (sec: number): string => {
  const m = Math.round(sec / 60);
  const h = Math.floor(m / 60);
  return h > 0 ? (m % 60 ? `${h} giờ ${m % 60} phút` : `${h} giờ`) : `${m} phút`;
};
const minText = (min: number): string => hm(min * 60);
function titleOf(p: z.infer<typeof Period>): string {
  if (p.range === "day") return `Ngày ${dmy(p.from)}`;
  if (p.range === "week") return `Tuần ${dm(p.from)}-${dmy(p.to)}`;
  if (p.range === "month") return `Tháng ${p.from.slice(5, 7)}/${p.from.slice(0, 4)}`;
  return `Từ ${dmy(p.from)} đến ${dmy(p.to)}`;
}
const today = (): string => vnDate(new Date());
/** Latest deadline that counts as overdue inside the period: the end of the period, but never today or later. */
const overdueUntil = (p: { to: string }, t: string): string => { const y = fmt(new Date(parse(t).getTime() - D)); return p.to < y ? p.to : y; };

/** Tasks whose history holds a later deadline inside the period: the filter pushed into the visibility function (the history is read by the caller on top of it). */
const movedWhere = (p: { from: string; to: string }) => (a: SQL): SQL => sql`EXISTS (SELECT 1 FROM ws_task_history h /*scope:system*/ WHERE h.task_id = ${a}.id AND h.field = 'due_date' AND ${inPeriod(sql`h.created_at`, p)})`;
const MOVED = sql`h.field = 'due_date' AND h.old_value IS NOT NULL AND h.new_value IS NOT NULL AND (h.new_value #>> '{}') > (h.old_value #>> '{}')`;

export async function summaryMine(ctx: Ctx, i: z.output<typeof SummaryInput>): Promise<z.infer<typeof SummaryOut>> {
  const v = await viewerOf(ctx);
  requireMember(v);
  const p = periodOf(i, today());
  const me = v.userId;
  const cols = ["status", "is_private", "estimate_min"];
  const mine = taskVisibleSql(v, [{ assigneeIds: [me], status: "done", where: (a) => inPeriod(sql`${a}.completed_at`, p) }, { assigneeIds: [me], status: "open", dueTo: overdueUntil(p, today()) }], { columns: cols, disjoint: true });
  const [c] = (await ctx.db.execute(sql`SELECT count(*) FILTER (WHERE t.status = 'done')::int AS done, count(*) FILTER (WHERE t.status = 'done' AND t.is_private)::int AS done_private,
      count(*) FILTER (WHERE t.status <> 'done')::int AS overdue, count(*) FILTER (WHERE t.status <> 'done' AND t.is_private)::int AS overdue_private FROM (${mine}) t`)).rows as { done: number; done_private: number; overdue: number; overdue_private: number }[];

  // Estimate against the real time: done tasks with an estimate that the person also focused on.
  const [e] = (await ctx.db.execute(sql`SELECT count(*)::int AS tasks, coalesce(sum(t.estimate_min), 0)::int AS est, coalesce(sum(f.sec), 0)::int AS sec
    FROM (${mine}) t JOIN (SELECT s.task_id, sum(s.active_sec) AS sec FROM ws_focus_sessions s /*scope:system*/ WHERE s.user_id = ${me}::uuid AND s.state = 'ended' AND s.deleted_at IS NULL AND s.task_id IS NOT NULL GROUP BY s.task_id) f ON f.task_id = t.id
    WHERE t.status = 'done' AND t.estimate_min IS NOT NULL AND f.sec > 0`)).rows as { tasks: number; est: number; sec: number }[];

  const [mv] = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM ws_task_history h /*scope:system*/ WHERE ${MOVED} AND ${inPeriod(sql`h.created_at`, p)}
    AND h.task_id IN (${taskVisibleSql(v, { assigneeIds: [me], where: movedWhere(p) })})`)).rows as { n: number }[];

  const focus = await focusBreakdown(ctx, v, p);
  const out = {
    period: p,
    done: { total: c?.done ?? 0, private: c?.done_private ?? 0 },
    overdue: { total: c?.overdue ?? 0, private: c?.overdue_private ?? 0 },
    focus,
    estimate: { tasks: e?.tasks ?? 0, estimate_min: e?.est ?? 0, actual_min: Math.round((e?.sec ?? 0) / 60) },
    due_moves: mv?.n ?? 0,
    text: "",
  };
  out.text = summaryText(out);
  return out;
}

async function focusBreakdown(ctx: Ctx, v: Viewer, p: { from: string; to: string }): Promise<z.infer<typeof SummaryOut>["focus"]> {
  const rows = (await ctx.db.execute(sql`SELECT s.task_id, sum(s.active_sec)::int AS sec, count(*)::int AS n FROM ws_focus_sessions s /*scope:system*/
    WHERE s.user_id = ${v.userId}::uuid AND s.state = 'ended' AND s.deleted_at IS NULL AND ${inPeriod(sql`s.started_at`, p)} GROUP BY s.task_id ORDER BY sum(s.active_sec) DESC`)).rows as { task_id: string | null; sec: number; n: number }[];
  const total = rows.reduce((a, r) => a + r.sec, 0);
  const sessions = rows.reduce((a, r) => a + r.n, 0);
  const noTask = rows.find((r) => r.task_id === null)?.sec ?? 0;
  const tasks = rows.filter((r) => r.task_id !== null).slice(0, MAX_FOCUS_TASKS) as { task_id: string; sec: number }[];
  const ids = tasks.map((t) => t.task_id);
  const info = new Map<string, { name: string; list_id: string | null; is_private: boolean }>();
  const listNames = new Map<string, string>();
  const tagsOf = new Map<string, { id: string; name: string }[]>();
  if (ids.length > 0) {
    const r = await ctx.db.execute(sql`SELECT t.id, t.name, t.list_id, t.is_private FROM ws_tasks t WHERE t.id IN (${taskVisibleSql(v, { ids })})`);
    for (const x of r.rows as { id: string; name: string; list_id: string | null; is_private: boolean }[]) info.set(x.id, x);
    const listIds = [...new Set([...info.values()].map((x) => x.list_id).filter((x): x is string => !!x))];
    if (listIds.length > 0) for (const l of (await ctx.db.execute(sql`SELECT id, name FROM ws_lists /*scope:system*/ WHERE id = ANY(${uuidArray(listIds)})`)).rows as { id: string; name: string }[]) listNames.set(l.id, l.name);
    const seen = [...info.keys()];
    if (seen.length > 0) {
      const tg = await ctx.db.execute(sql`SELECT x.task_id, g.id, g.name FROM ws_task_tags x JOIN ws_tags g ON g.id = x.tag_id /*scope:system*/ WHERE x.task_id = ANY(${uuidArray(seen)}) AND g.deleted_at IS NULL AND (g.scope = 'shared' OR g.owner_id = ${v.userId}::uuid)`);
      for (const x of tg.rows as { task_id: string; id: string; name: string }[]) tagsOf.set(x.task_id, [...(tagsOf.get(x.task_id) ?? []), { id: x.id, name: x.name }]);
    }
  }
  const byList = new Map<string | null, number>();
  const byTag = new Map<string, { name: string; sec: number }>();
  for (const t of tasks) {
    const k = info.get(t.task_id);
    if (!k) continue;
    byList.set(k.list_id, (byList.get(k.list_id) ?? 0) + t.sec);
    for (const g of tagsOf.get(t.task_id) ?? []) byTag.set(g.id, { name: g.name, sec: (byTag.get(g.id)?.sec ?? 0) + t.sec });
  }
  return {
    total_sec: total,
    sessions,
    no_task_sec: noTask,
    by_task: tasks.slice(0, TOP).map((t) => ({ task_id: t.task_id, name: info.get(t.task_id)?.name ?? null, is_private: info.get(t.task_id)?.is_private ?? false, sec: t.sec })),
    by_list: [...byList].map(([id, sec]) => ({ list_id: id, name: id ? (listNames.get(id) ?? null) : null, sec })).sort((a, b) => b.sec - a.sec).slice(0, TOP),
    by_tag: [...byTag].map(([id, g]) => ({ tag_id: id, name: g.name, sec: g.sec })).sort((a, b) => b.sec - a.sec).slice(0, TOP),
  };
}

function summaryText(s: Omit<z.infer<typeof SummaryOut>, "text"> & { text?: string }): string {
  const parts: string[] = [];
  parts.push(`xong ${s.done.total} việc${s.done.private ? ` (${s.done.private} việc riêng)` : ""}`);
  parts.push(s.overdue.total ? `còn ${s.overdue.total} việc quá hạn` : "không có việc quá hạn");
  let out = `${titleOf(s.period)}: ${parts.join(", ")}.`;
  if (s.focus.total_sec > 0) {
    const top = s.focus.by_task.find((t) => t.name && !t.is_private);
    out += ` Focus ${hm(s.focus.total_sec)} trong ${s.focus.sessions} phiên${top ? `, nhiều nhất ở "${top.name}" (${hm(top.sec)})` : ""}.`;
  }
  if (s.estimate.tasks > 0) out += ` Giờ dự kiến ${minText(s.estimate.estimate_min)} so với giờ thực tế ${minText(s.estimate.actual_min)} (${s.estimate.tasks} việc có cả hai).`;
  if (s.due_moves > 0) out += ` Dời hạn ${s.due_moves} lần.`;
  return out;
}

/** The staff page: the same period, one line per person of the caller's staff. Private tasks never appear (a staff member's private task is not visible to the caller). */
export async function summaryStaff(ctx: Ctx, i: z.output<typeof StaffSummaryInput>): Promise<z.infer<typeof StaffSummaryOut>> {
  const { v, people } = await staffOf(ctx);
  const p = periodOf(i, today());
  if (people.length === 0) return { period: p, people: [], text: `${titleOf(p)}: chưa có nhân viên.` };
  const ids = people.map((x) => x.id);
  const mine = taskVisibleSql(v, [{ assigneeIds: ids, status: "done", where: (a) => inPeriod(sql`${a}.completed_at`, p) }, { assigneeIds: ids, status: "open", dueTo: overdueUntil(p, today()) }], { columns: ["assignee_id", "status", "estimate_min"], disjoint: true });
  const counts = (await ctx.db.execute(sql`SELECT t.assignee_id AS id, count(*) FILTER (WHERE t.status = 'done')::int AS done, count(*) FILTER (WHERE t.status <> 'done')::int AS overdue FROM (${mine}) t GROUP BY t.assignee_id`)).rows as { id: string; done: number; overdue: number }[];
  // The total Focus of a task (all people) is what the task page shows to whoever sees the task: that is all a Leader reads here, never a session.
  const est = (await ctx.db.execute(sql`SELECT t.assignee_id AS id, count(*)::int AS tasks, coalesce(sum(t.estimate_min), 0)::int AS est, coalesce(sum(f.sec), 0)::int AS sec
    FROM (${mine}) t JOIN (SELECT s.task_id, sum(s.active_sec) AS sec FROM ws_focus_sessions s /*scope:system*/ WHERE s.state = 'ended' AND s.deleted_at IS NULL AND s.task_id IN (SELECT m.id FROM (${mine}) m WHERE m.status = 'done' AND m.estimate_min IS NOT NULL) GROUP BY s.task_id) f ON f.task_id = t.id
    WHERE t.status = 'done' AND t.estimate_min IS NOT NULL AND f.sec > 0 GROUP BY t.assignee_id`)).rows as { id: string; tasks: number; est: number; sec: number }[];
  const moved = (await ctx.db.execute(sql`SELECT t.assignee_id AS id, count(*)::int AS n FROM ws_task_history h /*scope:system*/ JOIN (${taskVisibleSql(v, { assigneeIds: ids, where: movedWhere(p) }, { columns: ["assignee_id"] })}) t ON t.id = h.task_id
    WHERE ${MOVED} AND ${inPeriod(sql`h.created_at`, p)} GROUP BY t.assignee_id`)).rows as { id: string; n: number }[];
  const c = new Map(counts.map((x) => [x.id, x]));
  const e = new Map(est.map((x) => [x.id, x]));
  const m = new Map(moved.map((x) => [x.id, x.n]));
  const rows = people.map((x) => ({
    id: x.id, full_name: x.full_name, done: c.get(x.id)?.done ?? 0, overdue: c.get(x.id)?.overdue ?? 0, due_moves: m.get(x.id) ?? 0,
    estimate: { tasks: e.get(x.id)?.tasks ?? 0, estimate_min: e.get(x.id)?.est ?? 0, actual_min: Math.round((e.get(x.id)?.sec ?? 0) / 60) },
  }));
  const lines = rows.map((r) => `${r.full_name}: xong ${r.done}, quá hạn ${r.overdue}${r.due_moves ? `, dời hạn ${r.due_moves} lần` : ""}`);
  return { period: p, people: rows, text: `${titleOf(p)} - nhân viên của tôi:\n${lines.join("\n")}` };
}
