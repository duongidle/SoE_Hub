import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import type { Executor } from "@soe/db";
import { defineCommand, defineQuery } from "../../core/registry";
import { DateStr, type Ctx } from "./tasks";
import { staffOf } from "./staff";
import { taskVisibleSql, uuidArray, viewerOf, type Viewer } from "./visibility";
import { addDays, alikeValues, dayCapacity, dayFigures, defaultMinutes, meetingMinutesOnDay, median, nameEstimateMin, placeTasks, remainingMin, stripEstimate, suggestMoves, vnDate, type MoveCand, type MoveDay, type Segment, type Block, type PlaceTask } from "./workload-calc";
import { loadWorkloadConfig, type Shift, type WorkloadConfig } from "./workload-settings";

/**
 * Workload (design module10 8.1, Stage 10N): computed when it is read, ONE place (`computeWorkload`); the web and the reminder job only show it.
 * Who sees whom: the person themselves; a Leader the staff of their team, a Manager everyone in the tree (`staffOf`). The tasks of a person are read
 * through the shared visibility function; the PRIVATE tasks of the person (design 4.0) are read apart and only their HOURS leave this file for somebody else
 * (a line "Việc riêng: X giờ", never a name). The meetings the person only attends (watcher) are read the same way: a block of time, no name.
 * The hours of a task, top tier wins: (1) typed (estimate field, or at the end of the name); (2) median Focus of the tasks of the same kind of name that
 * the person finished (similarity of names, `pg_trgm`); (3) the table of default hours (`defaultMinutes`). Only what is left is planned.
 */
export const MAX_TASKS = 3000;
/** The most finished tasks of a person looked at for the Focus median (the newest ones), and the most task names compared against them. */
export const HISTORY_TASKS = 800;
/** The most distinct task names looked up in the Focus history per call (the ones due soonest); the rest use the default hours. */
export const MEDIAN_NAMES = 60;
/** Only tasks due up to this many days past the end of the range are looked up in the Focus history. */
export const MEDIAN_REACH_DAYS = 7;
export const MAX_DAYS = 31;
export const DEFAULT_DAYS = 14;
/** Tasks due after the range still reach into it when they are big: look this many days past its end. */
const REACH_DAYS = 60;
const PRIORITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

export const TaskSource = z.enum(["estimate", "name", "focus", "default", "plan"]);
const Id = z.uuid();

export const WorkloadTask = z.object({
  id: Id,
  /** Null for a private task of somebody else, and for a meeting the person only attends. */
  name: z.string().nullable(),
  minutes: z.number().int(),
  /** Where the hours come from: `estimate` typed, `name` typed in the name, `focus` median Focus, `default` table of default hours, `plan` the block of "Lịch làm". */
  source: TaskSource,
  /** False for `default`: the label "chưa có giờ dự kiến". */
  estimated: z.boolean(),
  priority: z.string().nullable(),
  /** Null for a task that has a Lịch làm but no deadline (it counts on the day of its block). */
  due_date: z.string().nullable(),
  private: z.boolean(),
});
export const WorkloadDay = z.object({
  date: z.string(),
  working: z.boolean(),
  /** The capacity of the day: min(capacity hours, minutes of the shift without lunch); 0 on a day off. The same for today at any hour: the hours already gone are NOT taken off. */
  capacity_min: z.number().int(),
  /** All the meetings inside the shift of the day, the ones already over today too; a declined one is not here. */
  meeting_min: z.number().int(),
  planned_min: z.number().int(),
  private_min: z.number().int(),
  /** max(0, capacity - planned - meetings). */
  free_min: z.number().int(),
  /** (planned + meetings) / capacity as a percent, at most 100. */
  fill_pct: z.number().int(),
  overloaded: z.boolean(),
  /** max(0, planned + meetings - capacity): what the tasks and meetings of the day pass the capacity by (no margin). `overloaded` = over_min > 0. */
  over_min: z.number().int(),
  tasks: z.array(WorkloadTask),
  /** `source`: a Workhub meeting (`task`) or an event of the person's Google Calendar (`google`, id always null; the name only for the person themself). */
  meetings: z.array(z.object({ id: Id.nullable(), name: z.string().nullable(), start: z.string(), end: z.string(), source: z.enum(["task", "google"]) })),
});
export const WorkloadOut = z.object({
  person_id: Id,
  /** Whether this person's Google Calendar is linked (so its meetings are taken off the capacity). Null when somebody else is viewed: Leader and Manager only see the hours. */
  calendar_linked: z.boolean().nullable(),
  from: z.string(),
  to: z.string(),
  shift: z.object({ start: z.string(), end: z.string(), is_default: z.boolean() }),
  days: z.array(WorkloadDay),
  /** Open tasks of the person with no deadline: not planned, counted apart ("chưa xử lý"). */
  unscheduled: z.number().int(),
  /** Tasks with minutes in the range that are counted by the default hours ("chưa có giờ dự kiến"). */
  no_estimate: z.number().int(),
  overdue: z.number().int(),
  overloaded_days: z.number().int(),
  total_planned_min: z.number().int(),
  total_capacity_min: z.number().int(),
  /** More tasks than `MAX_TASKS`: the numbers cover the first ones by deadline. */
  truncated: z.boolean(),
  /** Moves that end an over day (Dương 18/12): the WHOLE task goes to the earliest day with room and a real free slot; `plan_start`/`plan_end` are the Lịch làm to write. */
  suggestions: z.array(z.object({ task_id: Id, name: z.string().nullable(), from_date: z.string(), to_date: z.string(), minutes: z.number().int(), plan_start: z.string(), plan_end: z.string() })),
  /** Over days that cannot be moved all the way, one line per day: `meetings` the meetings alone pass the capacity, `partial` still over after the suggestions, `none` nothing can move. */
  stuck: z.array(z.object({ date: z.string(), over_min: z.number().int(), reason: z.enum(["meetings", "partial", "none"]), meeting_min: z.number().int() })),
});
export type WorkloadResult = z.infer<typeof WorkloadOut>;

interface TRow {
  id: string;
  name: string;
  kind: "task" | "meeting";
  due_date: string | null;
  plan_start: Date | string | null;
  plan_end: Date | string | null;
  estimate_min: number | null;
  list_id: string | null;
  priority: string | null;
  /** The Google event a meeting was made from (its id, or for an older one the id of the cache row); null when it was not. */
  source_ref: string | null;
  status: string;
  due_at: Date | string | null;
  list_default: number | null;
}
const COLS = ["name", "kind", "plan_start", "plan_end", "estimate_min", "list_id", "priority", "source_ref", "status", "due_at"];
const asDate = (d: Date | string | null): Date | null => (d ? new Date(d) : null);

/** The shift of a person: their own row, or the default of the settings. */
export async function shiftOf(db: Executor, userId: string, cfg: WorkloadConfig): Promise<{ shift: Shift; isDefault: boolean }> {
  const r = (await db.execute(sql`SELECT shift_start, shift_end FROM ws_user_shifts /*scope:system*/ WHERE user_id = ${userId}::uuid`)).rows[0] as { shift_start: string; shift_end: string } | undefined;
  return r ? { shift: { start: r.shift_start, end: r.shift_end }, isDefault: false } : { shift: cfg.defaultShift, isDefault: true };
}

interface CalEvent { title: string; start: Date; end: Date; eventId: string; rowId: string }
interface PersonData {
  /** Busy events of the person's Google Calendar (hours and title; Leader and Manager never get the title). */
  cal: CalEvent[];
  calendarLinked: boolean;
  pub: TRow[];
  priv: TRow[];
  attend: TRow[];
  unscheduled: number;
  truncated: boolean;
}
const emptyData = (): PersonData => ({ cal: [], calendarLinked: false, pub: [], priv: [], attend: [], unscheduled: 0, truncated: false });
const OPEN_SQL = sql`('todo', 'doing', 'review')`;
const ROW_COLS = sql`t.id, t.name, t.kind, t.due_date::text AS due_date, t.plan_start, t.plan_end, t.estimate_min, t.list_id, t.priority, t.source_ref, t.status, t.due_at`;

/**
 * The open tasks of a GROUP of people that Workload counts, plus their private ones and the meetings they only attend (hours only), each in ONE query for the
 * whole group (the staff page reads a page of people at once). A parent task that still has an open sub-task is NOT counted: its sub-tasks are (Opus 11/12).
 */
async function readPeople(db: Executor, v: Viewer, ids: string[], from: string, to: string): Promise<Map<string, PersonData>> {
  const out = new Map<string, PersonData>(ids.map((id) => [id, emptyData()]));
  if (ids.length === 0) return out;
  const horizon = addDays(to, REACH_DAYS);
  const visible = taskVisibleSql(v, { assigneeIds: ids, status: "open", where: (a) => sql`NOT ${a}.is_private AND (${a}.due_date IS NULL OR ${a}.due_date <= ${horizon}::date OR ${a}.kind = 'meeting')` }, { columns: ["assignee_id", "due_date", ...COLS] });
  const noOpenChild = (a: string): SQL => sql`NOT EXISTS (SELECT 1 FROM ws_tasks c /*scope:system*/ WHERE c.parent_id = ${sql.raw(a)}.id AND c.deleted_at IS NULL AND c.status IN ${OPEN_SQL})`;
  const pub = (await db.execute(sql`SELECT * FROM (SELECT ${ROW_COLS}, t.assignee_id AS pid, l.default_est_min AS list_default,
        row_number() OVER (PARTITION BY t.assignee_id ORDER BY t.due_date NULLS LAST, t.id) AS rn
      FROM (${visible}) t LEFT JOIN ws_lists l /*scope:system*/ ON l.id = t.list_id WHERE ${noOpenChild("t")}) x WHERE x.rn <= ${MAX_TASKS + 1}`)).rows as unknown as (TRow & { pid: string; rn: number })[];
  // Private tasks of the people: authorised by "the caller is this person or their Leader/Manager"; only hours leave (names are dropped by the caller).
  const priv = (await db.execute(sql`SELECT * FROM (SELECT ${ROW_COLS}, t.assignee_id AS pid, l.default_est_min AS list_default, row_number() OVER (PARTITION BY t.assignee_id ORDER BY t.due_date, t.id) AS rn
      FROM ws_tasks t LEFT JOIN ws_lists l ON l.id = t.list_id /*scope:system*/
      WHERE t.deleted_at IS NULL AND t.is_private AND t.assignee_id = ANY(${uuidArray(ids)}) AND t.status IN ${OPEN_SQL} AND ((t.due_date IS NOT NULL AND t.due_date <= ${horizon}::date) OR (t.due_date IS NULL AND t.plan_start IS NOT NULL AND t.plan_end IS NOT NULL)) AND ${noOpenChild("t")}) x WHERE x.rn <= ${MAX_TASKS}`)).rows as unknown as (TRow & { pid: string })[];
  const attend = (await db.execute(sql`SELECT ${ROW_COLS}, w.user_id AS pid, NULL::int AS list_default
    FROM ws_task_watchers w JOIN ws_tasks t ON t.id = w.task_id /*scope:system*/
    WHERE w.user_id = ANY(${uuidArray(ids)}) AND t.deleted_at IS NULL AND t.kind = 'meeting' AND NOT t.is_private AND t.status IN ('todo', 'doing') AND t.assignee_id IS DISTINCT FROM w.user_id
      AND t.plan_start >= ${from}::date - 1 AND t.plan_start < ${to}::date + 2`)).rows as unknown as (TRow & { pid: string })[];
  const privNoDue = (await db.execute(sql`SELECT t.assignee_id AS pid, count(*)::int AS n FROM ws_tasks t /*scope:system*/ WHERE t.deleted_at IS NULL AND t.is_private AND t.assignee_id = ANY(${uuidArray(ids)})
    AND t.status IN ${OPEN_SQL} AND t.due_date IS NULL AND t.kind = 'task' AND ${noOpenChild("t")} GROUP BY t.assignee_id`)).rows as { pid: string; n: number }[];
  for (const r of pub) {
    const d = out.get(r.pid)!;
    if (r.rn > MAX_TASKS) d.truncated = true;
    else d.pub.push(r);
  }
  // Google Calendar cache of these people: busy events I did not decline (Google counts a declined one as free) around the range (the capacity is cut by the hours of each day).
  const cal = (await db.execute(sql`SELECT id::text AS row_id, event_id, user_id, title, starts_at, ends_at FROM ws_calendar_events /*scope:system*/
    WHERE user_id = ANY(${uuidArray(ids)}) AND busy AND self_response IS DISTINCT FROM 'declined' AND starts_at < (${to}::date + 2)::timestamptz AND ends_at > (${from}::date - 1)::timestamptz ORDER BY starts_at LIMIT 20000`)).rows as { row_id: string; event_id: string; user_id: string; title: string; starts_at: Date; ends_at: Date }[];
  const linked = (await db.execute(sql`SELECT user_id FROM ws_google_links /*scope:system*/ WHERE user_id = ANY(${uuidArray(ids)}) AND calendar_on AND status = 'ok'`)).rows as { user_id: string }[];
  for (const r of linked) out.get(r.user_id)!.calendarLinked = true;
  for (const r of priv) out.get(r.pid)!.priv.push(r);
  for (const r of attend) out.get(r.pid)?.attend.push(r);
  // Who answered "no" counts for nothing: a Workhub meeting made from (or written to) a Google event that THIS person declined is left out for this person, and a Google event
  // that is also a Workhub meeting of the same person is counted once (the Workhub one).
  const declined = (await db.execute(sql`SELECT id::text AS row_id, event_id, user_id FROM ws_calendar_events /*scope:system*/
    WHERE user_id = ANY(${uuidArray(ids)}) AND self_response = 'declined' AND starts_at < (${to}::date + 2)::timestamptz AND ends_at > (${from}::date - 1)::timestamptz`)).rows as { row_id: string; event_id: string; user_id: string }[];
  const links = (await db.execute(sql`SELECT user_id, task_id::text AS task_id, event_id FROM ws_task_gcal /*scope:system*/ WHERE user_id = ANY(${uuidArray(ids)})`)).rows as { user_id: string; task_id: string; event_id: string }[];
  const noKeys = new Map<string, Set<string>>();
  for (const r of declined) { const s = noKeys.get(r.user_id) ?? new Set<string>(); s.add(r.event_id); s.add(r.row_id); noKeys.set(r.user_id, s); }
  const eventOfTask = new Map(links.map((l) => [`${l.user_id}|${l.task_id}`, l.event_id]));
  const refsOf = (uid: string, t: TRow): string[] => [t.source_ref, eventOfTask.get(`${uid}|${t.id}`)].filter((x): x is string => !!x);
  const declinedBy = (uid: string, t: TRow): boolean => t.kind === "meeting" && refsOf(uid, t).some((k) => noKeys.get(uid)?.has(k));
  for (const [uid, d] of out) {
    d.pub = d.pub.filter((t) => !declinedBy(uid, t));
    d.priv = d.priv.filter((t) => !declinedBy(uid, t));
    d.attend = d.attend.filter((t) => !declinedBy(uid, t));
  }
  const seen = new Map<string, Set<string>>();
  for (const [uid, d] of out) { const s = new Set<string>(); for (const t of [...d.pub, ...d.priv, ...d.attend]) if (t.kind === "meeting") for (const k of refsOf(uid, t)) s.add(k); seen.set(uid, s); }
  for (const r of cal) if (!seen.get(r.user_id)?.has(r.event_id) && !seen.get(r.user_id)?.has(r.row_id)) out.get(r.user_id)?.cal.push({ title: r.title, start: new Date(r.starts_at), end: new Date(r.ends_at), eventId: r.event_id, rowId: r.row_id });
  for (const d of out.values()) d.unscheduled = d.pub.filter((t) => t.kind === "task" && !t.due_date).length;
  for (const r of privNoDue) out.get(r.pid)!.unscheduled += r.n;
  return out;
}

/** Seconds of Focus each person did on each of these tasks (the part already done, to be taken off the hours): person -> task -> seconds. */
async function focusDone(db: Executor, personIds: string[], taskIds: string[]): Promise<Map<string, Map<string, number>>> {
  const out = new Map<string, Map<string, number>>();
  if (taskIds.length === 0) return out;
  const r = await db.execute(sql`SELECT s.user_id, s.task_id, sum(s.active_sec)::int AS sec FROM ws_focus_sessions s /*scope:system*/
    WHERE s.user_id = ANY(${uuidArray(personIds)}) AND s.state = 'ended' AND s.deleted_at IS NULL AND s.task_id = ANY(${uuidArray(taskIds)}) GROUP BY s.user_id, s.task_id`);
  for (const x of r.rows as { user_id: string; task_id: string; sec: number }[]) {
    if (!out.has(x.user_id)) out.set(x.user_id, new Map());
    out.get(x.user_id)!.set(x.task_id, x.sec);
  }
  return out;
}

type History = { name: string; value: number }[];
/**
 * The Focus history for tier 2 of a group of people in ONE query: per person the newest `HISTORY_TASKS` finished tasks with at least one minute of Focus, as
 * (name without hours, total seconds). The names are compared by `alikeValues` (the similarity of `pg_trgm`; the SQL `similarity()` over all pairs cost about
 * 80 ms per person).
 */
async function focusHistory(db: Executor, ids: string[]): Promise<Map<string, History>> {
  const out = new Map<string, History>(ids.map((id) => [id, []]));
  const r = await db.execute(sql`WITH hist AS (
      SELECT s.user_id, s.task_id, sum(s.active_sec)::int AS sec, row_number() OVER (PARTITION BY s.user_id ORDER BY max(s.started_at) DESC) AS rn
      FROM ws_focus_sessions s /*scope:system*/
      WHERE s.user_id = ANY(${uuidArray(ids)}) AND s.state = 'ended' AND s.deleted_at IS NULL AND s.task_id IS NOT NULL AND s.active_sec >= 60 GROUP BY s.user_id, s.task_id)
    SELECT h.user_id, t.name, h.sec FROM hist h JOIN ws_tasks t ON t.id = h.task_id /*scope:system*/ WHERE h.rn <= ${HISTORY_TASKS} AND t.deleted_at IS NULL AND t.status = 'done'`);
  for (const x of r.rows as { user_id: string; name: string; sec: number }[]) out.get(x.user_id)!.push({ name: stripEstimate(x.name), value: x.sec });
  return out;
}

/** Tier 2 for one person: the median (minutes) of the Focus totals of the finished tasks with an alike name. */
export function focusMedians(history: History, names: string[], pct: number): Map<string, { minutes: number; n: number }> {
  const out = new Map<string, { minutes: number; n: number }>();
  const targets = [...new Set(names)].filter((n) => n.length >= 3);
  if (targets.length === 0 || history.length === 0) return out;
  for (const [name, secs] of alikeValues(targets, history, pct / 100)) out.set(name, { minutes: Math.max(1, Math.round(median(secs)! / 60)), n: secs.length });
  return out;
}

async function tagsOf(db: Executor, ids: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (ids.length === 0) return out;
  const r = await db.execute(sql`SELECT tt.task_id, g.name_norm FROM ws_task_tags tt JOIN ws_tags g ON g.id = tt.tag_id /*scope:system*/ WHERE tt.task_id = ANY(${uuidArray(ids)}) AND g.deleted_at IS NULL`);
  for (const x of r.rows as { task_id: string; name_norm: string }[]) out.set(x.task_id, [...(out.get(x.task_id) ?? []), x.name_norm]);
  return out;
}

interface Hours {
  minutes: number;
  source: z.infer<typeof TaskSource>;
}

/** What one read of a group of people needs, fetched once for all of them. */
interface Pre {
  shifts: Map<string, { shift: Shift; isDefault: boolean }>;
  data: Map<string, PersonData>;
  history: Map<string, History>;
  done: Map<string, Map<string, number>>;
  tags: Map<string, string[]>;
}

/** Tiers 1 to 3 for a set of tasks (design 8.1), then the part already done is taken off. Pure over `Pre`. */
function hoursOf(pre: Pre, personId: string, rows: TRow[], cfg: WorkloadConfig, reach: string): Map<string, Hours> {
  const out = new Map<string, Hours>();
  const rest: TRow[] = [];
  for (const t of rows) {
    if (t.estimate_min != null && t.estimate_min > 0) out.set(t.id, { minutes: t.estimate_min, source: "estimate" });
    else {
      const n = nameEstimateMin(t.name);
      if (n != null && n > 0) out.set(t.id, { minutes: n, source: "name" });
      else rest.push(t);
    }
  }
  // Only the names of the tasks due soonest are looked up (`MEDIAN_NAMES`): the comparison against the history is the costly part, and a task due far away
  // reaches into the range only when it is huge.
  const names = new Set<string>();
  for (const t of rest.filter((x) => x.kind === "task" && (x.due_date ?? "9999") <= reach).sort((a, b) => (a.due_date ?? "9999") < (b.due_date ?? "9999") ? -1 : 1)) {
    if (names.size >= MEDIAN_NAMES) break;
    names.add(stripEstimate(t.name));
  }
  const med = focusMedians(pre.history.get(personId) ?? [], [...names], cfg.params.name_similarity_pct);
  const left: TRow[] = [];
  for (const t of rest) {
    const m = t.kind === "task" ? med.get(stripEstimate(t.name)) : undefined;
    if (m) out.set(t.id, { minutes: m.minutes, source: "focus" });
    else left.push(t);
  }
  for (const t of left) out.set(t.id, { minutes: defaultMinutes(cfg.hours, { kind: t.kind, name: t.name, tags: pre.tags.get(t.id) ?? [], listDefault: t.list_default }).minutes, source: "default" });
  const done = pre.done.get(personId);
  for (const t of rows) {
    const h = out.get(t.id);
    if (h && t.kind === "task") out.set(t.id, { ...h, minutes: remainingMin(h.minutes, done?.get(t.id) ?? 0, cfg.params.overrun_min) });
  }
  return out;
}

/** Everything the Workload of these people needs from the database, in a fixed number of queries whatever the number of people. */
async function prefetch(db: Executor, v: Viewer, ids: string[], from: string, to: string, cfg: WorkloadConfig): Promise<Pre> {
  const sr = await db.execute(sql`SELECT user_id, shift_start, shift_end FROM ws_user_shifts /*scope:system*/ WHERE user_id = ANY(${uuidArray(ids)})`);
  const own = new Map((sr.rows as { user_id: string; shift_start: string; shift_end: string }[]).map((r) => [r.user_id, r]));
  const shifts = new Map(ids.map((id) => [id, own.has(id) ? { shift: { start: own.get(id)!.shift_start, end: own.get(id)!.shift_end }, isDefault: false } : { shift: cfg.defaultShift, isDefault: true }]));
  const data = await readPeople(db, v, ids, from, to);
  const history = await focusHistory(db, ids);
  const all = [...data.values()].flatMap((d) => [...d.pub, ...d.priv, ...d.attend]);
  const done = await focusDone(db, ids, [...new Set(all.filter((t) => t.kind === "task").map((t) => t.id))]);
  // Tags only matter for a task with no hours typed (the others never reach tier 3); fetching them for those is one query for the group.
  const tags = await tagsOf(db, [...new Set(all.filter((t) => !(t.estimate_min && t.estimate_min > 0)).map((t) => t.id))]);
  return { shifts, data, history, done, tags };
}

export interface WorkloadOpts {
  from: string;
  days: number;
  now: Date;
  cfg: WorkloadConfig;
  /** Names and tasks per day, and the suggestions. Off: only the numbers of each day. */
  detail: boolean;
}

/** The Workload of one person. The caller has already checked that the viewer may look at this person. */
export async function computeWorkload(db: Executor, v: Viewer, personId: string, o: WorkloadOpts): Promise<WorkloadResult> {
  return (await computeWorkloads(db, v, [personId], o)).get(personId)!;
}

/** The Workload of a group of people, read together (a fixed number of queries); each result is exactly what `computeWorkload` gives for that person. */
export async function computeWorkloads(db: Executor, v: Viewer, ids: string[], o: WorkloadOpts): Promise<Map<string, WorkloadResult>> {
  const today = vnDate(o.now);
  const from = o.from < today ? today : o.from;
  const to = addDays(from, o.days - 1);
  const out = new Map<string, WorkloadResult>();
  if (ids.length === 0) return out;
  const pre = await prefetch(db, v, ids, from, to, o.cfg);
  for (const id of ids) out.set(id, workloadFor(v, id, o, pre));
  return out;
}

function workloadFor(v: Viewer, personId: string, o: WorkloadOpts, pre: Pre): WorkloadResult {
  const { cfg } = o;
  const today = vnDate(o.now);
  const from = o.from < today ? today : o.from;
  const days = Array.from({ length: o.days }, (_, k) => addDays(from, k));
  const to = days[days.length - 1]!;
  const self = v.userId === personId;
  const { shift, isDefault } = pre.shifts.get(personId)!;
  const data = pre.data.get(personId)!;
  const isWorking = (d: string): boolean => cfg.workDays.includes(new Date(`${d}T00:00:00Z`).getUTCDay() || 7) && !cfg.holidays.includes(d) && d >= today;

  // A task with a Lịch làm but no deadline (just dragged from the tray into the calendar) counts too, on the day of its block; it stays out of "Việc chưa có hạn".
  const tasksRows = [...data.pub.filter((t) => t.kind === "task" && (t.due_date || (t.plan_start && t.plan_end))), ...data.priv.filter((t) => t.kind === "task")];
  const meetingRows = [...data.pub.filter((t) => t.kind === "meeting" && t.plan_start), ...data.priv.filter((t) => t.kind === "meeting" && t.plan_start), ...data.attend.filter((t) => t.plan_start)];
  const hours = hoursOf(pre, personId, [...tasksRows, ...meetingRows.filter((m) => !m.plan_end && !(m.estimate_min ?? 0))], cfg, addDays(to, MEDIAN_REACH_DAYS));

  // Meetings as blocks of time.
  const meetings: { row: { id: string | null; name: string }; start: Date; end: Date; hidden: boolean; source: "task" | "google" }[] = meetingRows.map((m) => {
    const start = asDate(m.plan_start)!;
    const end = asDate(m.plan_end) ?? new Date(start.getTime() + (m.estimate_min && m.estimate_min > 0 ? m.estimate_min : (hours.get(m.id)?.minutes ?? 120)) * 60000);
    return { row: m, start, end, hidden: data.attend.includes(m) || (data.priv.includes(m) && !self), source: "task" as const };
  });
  // Google events are blocks of time like a Workhub meeting: two at the same time (or a Workhub meeting made from one) count once in `dayCapacity`, an all-day
  // event covers the whole working window of its days, and an event marked "free" in Google is not in `cal` at all (`busy`).
  for (const e of data.cal) meetings.push({ row: { id: null, name: e.title }, start: e.start, end: e.end, hidden: !self, source: "google" });

  const place: PlaceTask[] = [];
  const by = new Map(tasksRows.map((t) => [t.id, t]));
  for (const t of tasksRows) {
    const h = hours.get(t.id)!;
    const ps = asDate(t.plan_start);
    const pe = asDate(t.plan_end);
    const block: Block | null = ps && pe && pe > ps ? { start: ps, end: pe } : null;
    place.push({ id: t.id, due: t.due_date ?? vnDate(ps ?? new Date(0)), minutes: h.minutes, block });
  }
  const segs = placeTasks(place, days, isWorking, cfg.params.per_task_day_min, cfg.lunch);
  const privIds = new Set(data.priv.map((t) => t.id));

  const out: WorkloadResult["days"] = days.map((date) => {
    // The meetings of the day that are inside the working hours (the ones outside them are neither counted nor listed); the same list feeds the hours and the detail.
    const mt = meetings.filter((m) => meetingMinutesOnDay({ start: m.start, end: m.end }, date, shift, cfg.lunch) > 0);
    const cap = dayCapacity({ date, shift, lunch: cfg.lunch, params: cfg.params, workDays: cfg.workDays, holidays: cfg.holidays, now: o.now, meetings: mt.map((m) => ({ start: m.start, end: m.end })) });
    const mine = segs.filter((s) => s.date === date);
    const planned = mine.reduce((n, s) => n + s.minutes, 0);
    const private_min = mine.filter((s) => privIds.has(s.taskId)).reduce((n, s) => n + s.minutes, 0);
    const fig = dayFigures(cap, planned, cfg.params.capacity_hours);
    return {
      date, working: cap.working, capacity_min: fig.capacity_min, meeting_min: fig.meeting_min, planned_min: planned, private_min,
      free_min: fig.free_min, fill_pct: fig.fill_pct, overloaded: fig.overloaded, over_min: fig.over_min,
      tasks: o.detail
        ? mine
            .map((s) => {
              const t = by.get(s.taskId)!;
              const h = hours.get(s.taskId)!;
              const isPriv = privIds.has(s.taskId);
              return { id: t.id, name: isPriv && !self ? null : t.name, minutes: s.minutes, source: (s.fixed ? "plan" : h.source) as Hours["source"], estimated: s.fixed || h.source !== "default", priority: t.priority, due_date: t.due_date, private: isPriv };
            })
            .sort((a, b) => (PRIORITY_RANK[a.priority ?? ""] ?? 3) - (PRIORITY_RANK[b.priority ?? ""] ?? 3) || b.minutes - a.minutes || a.id.localeCompare(b.id))
        : [],
      meetings: o.detail
        ? mt.map((m) => ({ id: m.hidden ? null : m.row.id, name: m.hidden ? null : m.row.name, start: m.start.toISOString(), end: m.end.toISOString(), source: m.source }))
        : [],
    };
  });

  const touched = new Set(segs.map((s) => s.taskId));
  const fixedIds = new Set(segs.filter((s) => s.fixed).map((s) => s.taskId));
  const no_estimate = [...touched].filter((id) => !fixedIds.has(id) && hours.get(id)?.source === "default").length;
  const overdue = data.pub.concat(data.priv).filter((t) => t.kind === "task" && t.due_date && t.due_date < today).length;
  const sug = o.detail ? moveSuggestions({ days, out, segs, by, tasksRows, meetings, shift, cfg, today, now: o.now, privIds, self }) : { moves: [], stuck: [] };
  const suggestions = sug.moves.map((m) => ({ ...m, name: by.get(m.task_id)?.name ?? null }));
  return {
    person_id: personId, calendar_linked: self ? data.calendarLinked : null, from, to, shift: { ...shift, is_default: isDefault }, days: out, unscheduled: data.unscheduled, no_estimate, overdue,
    overloaded_days: out.filter((d) => d.overloaded).length, total_planned_min: out.reduce((n, d) => n + d.planned_min, 0), total_capacity_min: out.reduce((n, d) => n + d.capacity_min, 0),
    truncated: data.truncated, suggestions, stuck: sug.stuck,
  };
}

const minOfDay = (d: Date): number => { const v = new Date(d.getTime() + 7 * 3600_000); return v.getUTCHours() * 60 + v.getUTCMinutes(); };
const toMin = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** The time of a block inside one day (minutes of the day), or null when it does not touch the day. */
function clipToDay(start: Date, end: Date, date: string): [number, number] | null {
  const d0 = new Date(`${date}T00:00:00+07:00`).getTime();
  const s = Math.max(0, Math.round((start.getTime() - d0) / 60000));
  const e = Math.min(1440, Math.round((end.getTime() - d0) / 60000));
  return e > s ? [s, e] : null;
}

interface MoveInput {
  days: string[];
  out: WorkloadResult["days"];
  segs: Segment[];
  by: Map<string, TRow>;
  tasksRows: TRow[];
  meetings: { start: Date; end: Date }[];
  shift: Shift;
  cfg: WorkloadConfig;
  today: string;
  now: Date;
  privIds: Set<string>;
  self: boolean;
}
/** The suggested moves of one person, from the numbers already computed for the days (the chart's) and the tasks that may move. */
function moveSuggestions(i: MoveInput) {
  const blocks = i.tasksRows.filter((t) => t.plan_start && t.plan_end).map((t) => ({ start: new Date(t.plan_start!), end: new Date(t.plan_end!) }));
  const days: MoveDay[] = i.out.map((d) => ({
    date: d.date, working: d.working, capacity_min: d.capacity_min, planned_min: d.planned_min, meeting_min: d.meeting_min,
    shift_start: toMin(i.shift.start), shift_end: toMin(i.shift.end), lunch_start: toMin(i.cfg.lunch.start), lunch_end: toMin(i.cfg.lunch.end),
    busy: [...i.meetings, ...blocks].map((b) => clipToDay(b.start, b.end, d.date)).filter((x): x is [number, number] => x !== null),
    ...(d.date === i.today ? { now_min: minOfDay(i.now) } : {}),
  }));
  const cands: MoveCand[] = [];
  for (const t of i.tasksRows) {
    // Only what nobody placed: no Lịch làm, a deadline not yet past, to do or doing; the person's own private task only for them; all its minutes on ONE day.
    if (t.plan_start || t.plan_end || !t.due_date || t.due_date < i.today || (t.status !== "todo" && t.status !== "doing")) continue;
    if (i.privIds.has(t.id) && !i.self) continue;
    const mine = i.segs.filter((s) => s.taskId === t.id);
    if (mine.length !== 1 || mine[0]!.fixed) continue;
    const dueAt = asDate(t.due_at);
    cands.push({ taskId: t.id, date: mine[0]!.date, minutes: mine[0]!.minutes, due: t.due_date, due_min: dueAt && vnDate(dueAt) === t.due_date ? minOfDay(dueAt) : null, priority: t.priority });
  }
  return suggestMoves(days, cands);
}

// ---- commands --------------------------------------------------------------------------------------------------------------------------------

const READ = "workspace:task:read" as const;
const WRITE = "workspace:task:write" as const;

const Range = z.object({ from: DateStr.optional(), days: z.coerce.number().int().min(1).max(MAX_DAYS).default(DEFAULT_DAYS) });
export const WorkloadInput = Range.extend({ person_id: Id.optional() });
export const STAFF_PAGE_SIZE = 20;
export const WorkloadStaffInput = Range.extend({ page: z.coerce.number().int().min(1).default(1) });
export const WorkloadStaffOut = z.object({
  from: z.string(),
  to: z.string(),
  /** People of the caller, all pages (sorted by name); `people` is the page asked for, `STAFF_PAGE_SIZE` (20) at most. */
  total: z.number().int(),
  page: z.number().int(),
  page_size: z.number().int(),
  people: z.array(z.object({
    id: Id, full_name: z.string(), shift: z.object({ start: z.string(), end: z.string(), is_default: z.boolean() }),
    planned_min: z.number().int(), capacity_min: z.number().int(), private_min: z.number().int(), overloaded_days: z.number().int(), no_estimate: z.number().int(), unscheduled: z.number().int(), overdue: z.number().int(), truncated: z.boolean(),
    /** Every day of the range (same days and numbers as `workspace.workload.get`): the staff heat map reads these, it does not recompute. `overloaded` is the flag counted by `overloaded_days`. */
    days: z.array(z.object({ date: z.string(), planned_minutes: z.number().int(), capacity_minutes: z.number().int(), overloaded: z.boolean() })),
  })),
});

/** The clock of a call: the database's `now()`, so a test and a server agree. */
async function dbNow(db: Executor): Promise<Date> {
  return new Date(((await db.execute(sql`SELECT now() AS n`)).rows[0] as { n: Date | string }).n);
}

export async function workloadOf(ctx: Ctx, i: z.output<typeof WorkloadInput>): Promise<WorkloadResult> {
  const v = await viewerOf(ctx);
  if (!v.member) throw new AppError("forbidden", "Bạn không dùng được Workhub.");
  const person = i.person_id ?? v.userId;
  if (person !== v.userId) {
    const { people } = await staffOf(ctx);
    if (!people.some((p) => p.id === person)) throw new AppError("not_found", "Không tìm thấy nhân viên.");
  }
  const now = await dbNow(ctx.db);
  return computeWorkload(ctx.db, v, person, { from: i.from ?? vnDate(now), days: i.days, now, cfg: await loadWorkloadConfig(ctx.db), detail: true });
}

export async function workloadStaff(ctx: Ctx, i: z.output<typeof WorkloadStaffInput>): Promise<z.infer<typeof WorkloadStaffOut>> {
  const { v, people } = await staffOf(ctx);
  const now = await dbNow(ctx.db);
  const cfg = await loadWorkloadConfig(ctx.db);
  const from = i.from ?? vnDate(now);
  const pageIds = people.slice((i.page - 1) * STAFF_PAGE_SIZE, i.page * STAFF_PAGE_SIZE);
  const all = await computeWorkloads(ctx.db, v, pageIds.map((p) => p.id), { from, days: i.days, now, cfg, detail: false });
  const rows: z.infer<typeof WorkloadStaffOut>["people"] = [];
  const today = vnDate(now);
  const first = from < today ? today : from;
  const range = { from: first, to: addDays(first, i.days - 1) };
  for (const p of pageIds) {
    const w = all.get(p.id)!;
    rows.push({ id: p.id, full_name: p.full_name, shift: w.shift, planned_min: w.total_planned_min + w.days.reduce((n, d) => n + d.meeting_min, 0), capacity_min: w.total_capacity_min, private_min: w.days.reduce((n, d) => n + d.private_min, 0), overloaded_days: w.overloaded_days, no_estimate: w.no_estimate, unscheduled: w.unscheduled, overdue: w.overdue, truncated: w.truncated, days: w.days.map((d) => ({ date: d.date, planned_minutes: d.planned_min + d.meeting_min, capacity_minutes: d.capacity_min, overloaded: d.overloaded })) });
  }
  return { ...range, total: people.length, page: i.page, page_size: STAFF_PAGE_SIZE, people: rows };
}

export const ConfigOut = z.object({
  params: z.object({ capacity_hours: z.number(), overrun_min: z.number(), per_task_day_min: z.number(), name_similarity_pct: z.number() }),
  shifts: z.array(z.object({ start: z.string(), end: z.string() })),
  default_shift: z.object({ start: z.string(), end: z.string() }),
  lunch: z.object({ start: z.string(), end: z.string() }),
  work_days: z.array(z.number().int()),
  holidays: z.array(z.string()),
  hours: z.array(z.object({ name: z.string(), kind: z.enum(["meeting", "task", "any"]), keywords: z.array(z.string()), tags: z.array(z.string()), minutes: z.number().int() })),
  my_shift: z.object({ start: z.string(), end: z.string(), is_default: z.boolean() }),
});

export async function workloadConfig(ctx: Ctx): Promise<z.infer<typeof ConfigOut>> {
  const v = await viewerOf(ctx);
  if (!v.member) throw new AppError("forbidden", "Bạn không dùng được Workhub.");
  const c = await loadWorkloadConfig(ctx.db);
  const s = await shiftOf(ctx.db, v.userId, c);
  return { params: c.params, shifts: c.shifts, default_shift: c.defaultShift, lunch: c.lunch, work_days: c.workDays, holidays: c.holidays, hours: c.hours, my_shift: { ...s.shift, is_default: s.isDefault } };
}

export const SetShiftInput = z.object({ user_id: Id, shift: z.object({ start: z.string(), end: z.string() }).nullable() });

/** A Leader sets the shift of their staff, a Manager of everyone in the tree (and their own). `shift` must be one of the shifts of the settings; null = the default. */
export async function setShift(ctx: Ctx, i: z.output<typeof SetShiftInput>): Promise<{ user_id: string; shift: { start: string; end: string; is_default: boolean } }> {
  const v = await viewerOf(ctx);
  if (!v.member) throw new AppError("forbidden", "Bạn không dùng được Workhub.");
  const cfg = await loadWorkloadConfig(ctx.db);
  if (!(v.isManager && i.user_id === v.userId)) {
    const { people } = await staffOf(ctx);
    if (!people.some((p) => p.id === i.user_id)) throw new AppError("forbidden", "Chỉ Leader gán ca cho nhân viên của mình, Manager cho mọi người trong cây.");
  }
  if (!i.shift) {
    await ctx.db.execute(sql`DELETE FROM ws_user_shifts /*scope:system*/ WHERE user_id = ${i.user_id}::uuid`);
    return { user_id: i.user_id, shift: { ...cfg.defaultShift, is_default: true } };
  }
  if (!cfg.shifts.some((s) => s.start === i.shift!.start && s.end === i.shift!.end)) throw new AppError("validation_error", "Ca này không có trong danh sách ca của hệ thống.", { reason: "shift_not_allowed" });
  await ctx.db.execute(sql`INSERT INTO ws_user_shifts (user_id, shift_start, shift_end, updated_by) /*scope:system*/ VALUES (${i.user_id}::uuid, ${i.shift.start}, ${i.shift.end}, ${v.userId}::uuid)
    ON CONFLICT (user_id) DO UPDATE SET shift_start = EXCLUDED.shift_start, shift_end = EXCLUDED.shift_end, updated_by = EXCLUDED.updated_by, updated_at = now()`);
  return { user_id: i.user_id, shift: { ...i.shift, is_default: false } };
}

export const workspaceWorkloadOperations = [
  defineQuery({
    name: "workspace.workload.get",
    summary: "Workload của tôi (hoặc của một nhân viên, Leader/Manager): từng ngày trong `days` ngày từ `from` (mặc định hôm nay, 14 ngày): sức chứa của ngày (8h), giờ họp (kể cả họp đã xong hôm nay, không tính họp đã từ chối), giờ việc đã xếp, giờ vượt (việc + họp quá sức chứa), việc theo ưu tiên kèm nguồn giờ, đề xuất dời Lịch làm.",
    description: "Tính lúc đọc từ cấu hình hệ thống (nhóm `workload.*` ở cài đặt hệ thống). Giờ của việc theo ba tầng: giờ nhập (ô giờ dự kiến hoặc giờ cuối tên), trung vị giờ Focus của việc tên giống đã xong, giờ mặc định theo loại hoặc list (`source`, `estimated`). Chỉ tính phần còn lại sau giờ Focus. Việc riêng tư của nhân viên chỉ có giờ (`private_min`, tên null). Người không phải nhân viên của mình: not_found.",
    permission: READ,
    aiAllowed: true,
    input: WorkloadInput,
    output: WorkloadOut,
    http: { method: "GET", path: "/workspace/workload" },
    handler: async (ctx, i) => workloadOf(ctx, i),
  }),
  defineQuery({
    name: "workspace.workload.staff",
    summary: "Workload của từng nhân viên của tôi (Leader, Manager): giờ việc + họp so với sức chứa trong khoảng ngày, số ngày vượt, số việc chưa có giờ dự kiến, chưa có hạn, quá hạn. Phân trang 20 người mỗi trang (`page` từ 1; `total` là tổng số người, sắp theo tên).",
    permission: READ,
    aiAllowed: true,
    input: WorkloadStaffInput,
    output: WorkloadStaffOut,
    http: { method: "GET", path: "/workspace/workload/staff" },
    handler: async (ctx, i) => workloadStaff(ctx, i),
  }),
  defineQuery({
    name: "workspace.workload.config",
    summary: "Cấu hình Workload đang dùng (sức chứa, ca, nghỉ trưa, ngày làm việc, ngày nghỉ lễ, bảng giờ mặc định) và ca của tôi. Admin sửa ở cài đặt hệ thống (`system.setting.set`, khoá `workload.*`).",
    permission: READ,
    aiAllowed: true,
    input: z.object({}),
    output: ConfigOut,
    http: { method: "GET", path: "/workspace/workload/config" },
    handler: async (ctx) => workloadConfig(ctx),
  }),
  defineCommand({
    name: "workspace.workload.shift.set",
    summary: "Gán ca làm cho một người: Leader cho nhân viên của mình, Manager cho mọi người trong cây. `shift` phải là một ca trong danh sách ca của hệ thống; null = ca mặc định.",
    permission: WRITE,
    aiAllowed: true,
    input: SetShiftInput,
    output: z.object({ user_id: Id, shift: z.object({ start: z.string(), end: z.string(), is_default: z.boolean() }) }),
    http: { method: "PUT", path: "/workspace/workload/shift" },
    handler: async (ctx, i) => setShift(ctx, i),
  }),
];

