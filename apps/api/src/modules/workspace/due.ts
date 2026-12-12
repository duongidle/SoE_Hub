import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, BUSINESS_TIMEZONE } from "@soe/shared";
import type { Db } from "@soe/db";
import { defineCommand, defineQuery } from "../../core/registry";
import { NOTIFICATION_TYPES } from "../notification/catalog";
import { notify, stableId } from "../notification/notify";
import { dueFor, milestoneSchema, registerDigestSection, runCaughtUp, sendDueByPerson, vnShow, whenText, type DigestPart, type Milestone } from "../notification/due-engine";
import { inboxCond } from "./queries";
import { taskLink } from "./notify";
import { readTreeSetting, writeTreeSetting } from "./settings";

/**
 * Deadline reminders, meeting / plan-start reminders and the Workhub part of the 08:00 digest (design module10 7).
 *
 * The deadline reminder is the SAME engine as the Deal one (`notification/due-engine.ts`: milestones, run marker with catch-up, one notification per row or one grouped
 * above 50, idempotent by a stable id); only the source differs: here the rows are open tasks of `ws_tasks` of the Manager's tree, and the people a milestone names are the
 * receiver, the giver, the followers. Rules per tree live in `ws_settings` (key `due_rules`, one row per Manager), the Manager edits them; the run marker stays in `system_settings` like the Deal rules.
 * A task in Chờ duyệt is not reminded (the receiver reported it; the approver has the review notification) and neither is a meeting (it has its own reminder).
 */
export const WS_WHO = ["assignee", "assigner", "watchers"] as const;
export type WsWho = (typeof WS_WHO)[number];
export const MAX_WS_MILESTONES = 5;

export interface WsDueRules {
  enabled: boolean;
  milestones: Milestone<WsWho>[];
}

/** Design module10 7: 1 day before and on the day (08:30; a task with a time is reminded 1 hour before), 1 day over (receiver), 3 days over (receiver and giver). */
export const DEFAULT_WS_RULES: WsDueRules = {
  enabled: true,
  milestones: [
    { kind: "before", days: 1, to: ["assignee"] },
    { kind: "on", days: 0, to: ["assignee"] },
    { kind: "after", days: 1, to: ["assignee"] },
    { kind: "after", days: 3, to: ["assignee", "assigner"] },
  ],
};

export const WsRulesSchema = z.strictObject({ enabled: z.boolean(), milestones: z.array(milestoneSchema(WS_WHO)).max(MAX_WS_MILESTONES) });

const lastRunKey = (managerId: string) => `workspace.due_rules.last_run:${managerId}`;

export async function wsRulesOf(db: Db, managerId: string): Promise<WsDueRules> {
  return (await readTreeSetting<WsDueRules>(db, managerId, "due_rules")) ?? DEFAULT_WS_RULES;
}

// ---- daily rules -------------------------------------------------------------------------------------------------------------------------------

interface DueTask {
  id: string;
  name: string;
  due: string;
  timed: boolean;
  assignee: string;
  assigneeName: string;
  assigner: string;
  watchers: string[];
}

/** One SQL for one tree and one day: the open tasks of the tree's people whose deadline is one of the wanted dates. Index `ws_tasks_assignee_open_idx` (receiver, deadline). */
async function tasksDue(db: Db, people: string[], dates: string[]): Promise<DueTask[]> {
  const rows = (await db.execute(sql`SELECT t.id, t.name, t.due_date::text AS due, t.due_at IS NOT NULL AS timed, t.assignee_id AS assignee, u.full_name AS assignee_name, t.assigner_id AS assigner,
      coalesce((SELECT array_agg(w.user_id) FROM ws_task_watchers w WHERE w.task_id = t.id), '{}') AS watchers
    FROM ws_tasks t JOIN users u ON u.id = t.assignee_id
    WHERE /*scope:system*/ t.deleted_at IS NULL AND t.status IN ('todo', 'doing') AND t.kind = 'task' AND t.source_module IS DISTINCT FROM 'onboarding' AND t.assignee_id = ANY(${`{${people.join(",")}}`}::uuid[]) AND t.due_date = ANY(${`{${dates.join(",")}}`}::date[])`)).rows as
    { id: string; name: string; due: string; timed: boolean; assignee: string; assignee_name: string | null; assigner: string; watchers: string[] }[];
  return rows.map((r) => ({ id: r.id, name: r.name, due: r.due, timed: r.timed, assignee: r.assignee, assigneeName: r.assignee_name ?? "", assigner: r.assigner, watchers: r.watchers }));
}

const whenTitle = (m: Milestone): string => (m.kind === "after" ? `quá hạn ${m.days} ngày` : m.kind === "on" ? "đến hạn hôm nay" : `còn ${m.days} ngày đến hạn`);

async function sendMilestone(db: Db, m: Milestone<WsWho>, day: string, rows: DueTask[]): Promise<number> {
  const byPerson = new Map<string, DueTask[]>();
  for (const r of rows) {
    const to = new Set<string>();
    for (const w of m.to) {
      if (w === "assignee") to.add(r.assignee);
      else if (w === "assigner") to.add(r.assigner);
      else r.watchers.forEach((u) => to.add(u));
    }
    for (const u of to) byPerson.set(u, [...(byPerson.get(u) ?? []), r]);
  }
  return sendDueByPerson(db, {
    type: NOTIFICATION_TYPES.workspaceDue,
    source: stableId("workspace.due", `${m.kind}:${m.days}`, day),
    byPerson,
    actionOf: (r) => ({ type: "ws_task", id: r.id }),
    renderOne: (r) => ({ title: `Việc "${r.name}" ${whenTitle(m)}`, body: `Việc "${r.name}" hạn ngày ${vnShow(r.due)} (${whenText(m)}).`, link: taskLink(r.id), data: { task_id: r.id, kind: m.kind, days: m.days } }),
    renderGroup: (_u, list) => ({ title: `${list.length} việc ${whenTitle(m)}`, body: `Bạn có ${list.length} việc ${whenTitle(m)}. Mở danh sách để xem.`, link: "/workhub", data: { count: list.length, kind: m.kind, days: m.days } }),
  });
}

async function runTreeDay(db: Db, people: string[], rules: WsDueRules, day: string): Promise<number> {
  if (!rules.enabled || rules.milestones.length === 0 || people.length === 0) return 0;
  const rows = await tasksDue(db, people, [...new Set(rules.milestones.map((m) => dueFor(m, day)))]);
  let n = 0;
  for (const m of rules.milestones) {
    const due = dueFor(m, day);
    // A task with a time is reminded one hour before (runTimedReminders), not at 08:30 of its day.
    const mine = rows.filter((r) => r.due === due && !(m.kind === "on" && r.timed));
    if (mine.length) n += await sendMilestone(db, m, day, mine);
  }
  return n;
}

/**
 * The 08:30 job: every tree, for today and, when the last run was missed, yesterday (24-hour catch-up). A tree is a Manager and the people placed under them.
 * Safe to run twice (run marker, and a stable id per milestone, day and task). Returns the notifications made.
 */
export async function runWorkspaceDueRules(db: Db, now = new Date()): Promise<number> {
  const trees = (await db.execute(sql`SELECT manager_id, array_agg(user_id) AS people FROM org_memberships WHERE /*scope:system*/ valid_to IS NULL AND manager_id IS NOT NULL GROUP BY manager_id`)).rows as { manager_id: string; people: string[] }[];
  let n = 0;
  for (const t of trees) {
    const rules = await wsRulesOf(db, t.manager_id);
    n += await runCaughtUp(db, lastRunKey(t.manager_id), now, (day) => runTreeDay(db, t.people, rules, day));
  }
  return n;
}

// ---- reminders by the clock (every 5 minutes) ----------------------------------------------------------------------------------------------------

export const DUE_HOUR_MIN = 60;
export const MEETING_SOON_MIN = 15;
export const PLAN_SOON_MIN = 10;

const hhmm = (d: Date | string): string => new Intl.DateTimeFormat("vi-VN", { timeZone: BUSINESS_TIMEZONE, hour: "2-digit", minute: "2-digit" }).format(new Date(d));

interface Soon {
  id: string;
  name: string;
  at: Date;
  assignee: string | null;
  watchers: string[];
}

async function soon(db: Db, o: { column: "due_at" | "plan_start"; kind: "task" | "meeting"; minutes: number; now: Date }): Promise<Soon[]> {
  const col = sql.raw(o.column);
  const rows = (await db.execute(sql`SELECT t.id, t.name, t.${col} AS at, t.assignee_id AS assignee, coalesce((SELECT array_agg(w.user_id) FROM ws_task_watchers w WHERE w.task_id = t.id), '{}') AS watchers
    FROM ws_tasks t WHERE /*scope:system*/ t.deleted_at IS NULL AND t.status IN ('todo', 'doing') AND t.kind = ${o.kind} AND t.source_module IS DISTINCT FROM 'onboarding' AND t.${col} > ${o.now.toISOString()}::timestamptz
      AND t.${col} <= ${new Date(o.now.getTime() + o.minutes * 60_000).toISOString()}::timestamptz`)).rows as { id: string; name: string; at: Date; assignee: string | null; watchers: string[] }[];
  return rows.map((r) => ({ ...r, at: new Date(r.at) }));
}

/**
 * Every 5 minutes: a task with a deadline time is reminded within the hour before it; a meeting 15 minutes before it starts (receiver and the people taking part);
 * a task with a planned start ("Lịch làm") 10 minutes before. Idempotent by (task, time), so a late or repeated run sends nothing twice; a moved time is a new reminder.
 */
export async function runTimedReminders(db: Db, now = new Date()): Promise<number> {
  let n = 0;
  for (const t of await soon(db, { column: "due_at", kind: "task", minutes: DUE_HOUR_MIN, now })) {
    if (!t.assignee) continue;
    n += await notify.send(db, {
      type: NOTIFICATION_TYPES.workspaceDue,
      recipients: [t.assignee],
      object: { type: "ws_task", id: t.id },
      sourceEventId: stableId("workspace.due.hour", t.id, t.at.toISOString()),
      render: () => ({ title: `Việc "${t.name}" đến hạn lúc ${hhmm(t.at)}`, body: `Việc "${t.name}" hạn lúc ${hhmm(t.at)} hôm nay.`, link: taskLink(t.id), data: { task_id: t.id, kind: "hour" } }),
    });
  }
  for (const t of await soon(db, { column: "plan_start", kind: "meeting", minutes: MEETING_SOON_MIN, now })) {
    n += await notify.send(db, {
      type: NOTIFICATION_TYPES.workspaceMeetingSoon,
      recipients: [...new Set([...(t.assignee ? [t.assignee] : []), ...t.watchers])],
      object: { type: "ws_task", id: t.id },
      sourceEventId: stableId("workspace.meeting", t.id, t.at.toISOString()),
      render: () => ({ title: `Họp "${t.name}" lúc ${hhmm(t.at)}`, body: `Buổi họp "${t.name}" bắt đầu lúc ${hhmm(t.at)}.`, link: taskLink(t.id), data: { task_id: t.id } }),
    });
  }
  for (const t of await soon(db, { column: "plan_start", kind: "task", minutes: PLAN_SOON_MIN, now })) {
    if (!t.assignee) continue;
    n += await notify.send(db, {
      type: NOTIFICATION_TYPES.workspacePlanSoon,
      recipients: [t.assignee],
      object: { type: "ws_task", id: t.id },
      sourceEventId: stableId("workspace.plan", t.id, t.at.toISOString()),
      render: () => ({ title: `Sắp đến giờ làm "${t.name}"`, body: `Việc "${t.name}" lên lịch làm từ ${hhmm(t.at)}.`, link: taskLink(t.id), data: { task_id: t.id } }),
    });
  }
  return n;
}

// ---- morning digest part ---------------------------------------------------------------------------------------------------------------------

export interface WsDigestCounts {
  today: number;
  overdue: number;
  to_approve: number;
  due_requests: number;
  inbox: number;
  meetings: number;
}

const arr = (ids: string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;

/** The Workhub numbers of each person for the 08:00 digest: the tasks they receive (open, not waiting for approval), their approvals, the due requests on tasks they gave, their Inbox, their meetings today. */
export async function workspaceDigestCounts(db: Db, day: string, ids: string[]): Promise<Map<string, WsDigestCounts>> {
  const out = new Map<string, WsDigestCounts>(ids.map((id) => [id, { today: 0, overdue: 0, to_approve: 0, due_requests: 0, inbox: 0, meetings: 0 }]));
  if (ids.length === 0) return out;
  const start = new Date(Date.parse(`${day}T00:00:00+07:00`));
  const end = new Date(start.getTime() + 86_400_000);
  const own = (await db.execute(sql`SELECT assignee_id AS u, count(*) FILTER (WHERE due_date = ${day}::date)::int AS today, count(*) FILTER (WHERE due_date < ${day}::date)::int AS overdue
    FROM ws_tasks WHERE /*scope:system*/ deleted_at IS NULL AND status IN ('todo', 'doing') AND kind = 'task' AND assignee_id = ANY(${arr(ids)}) AND due_date <= ${day}::date GROUP BY assignee_id`)).rows as { u: string; today: number; overdue: number }[];
  for (const r of own) Object.assign(out.get(r.u)!, { today: r.today, overdue: r.overdue });
  const approve = (await db.execute(sql`SELECT current_approver_id AS u, count(*)::int AS n FROM ws_tasks WHERE /*scope:system*/ deleted_at IS NULL AND status = 'review' AND current_approver_id = ANY(${arr(ids)}) GROUP BY current_approver_id`)).rows as { u: string; n: number }[];
  for (const r of approve) out.get(r.u)!.to_approve = r.n;
  const reqs = (await db.execute(sql`SELECT t.assigner_id AS u, count(*)::int AS n FROM ws_due_requests r JOIN ws_tasks t ON t.id = r.task_id
    WHERE /*scope:system*/ r.status = 'open' AND t.deleted_at IS NULL AND t.assigner_id = ANY(${arr(ids)}) GROUP BY t.assigner_id`)).rows as { u: string; n: number }[];
  for (const r of reqs) out.get(r.u)!.due_requests = r.n;
  const meet = (await db.execute(sql`SELECT u, count(DISTINCT id)::int AS n FROM (
      SELECT assignee_id AS u, id FROM ws_tasks WHERE /*scope:system*/ deleted_at IS NULL AND kind = 'meeting' AND status IN ('todo', 'doing') AND plan_start >= ${start.toISOString()}::timestamptz AND plan_start < ${end.toISOString()}::timestamptz AND assignee_id = ANY(${arr(ids)})
      UNION ALL SELECT w.user_id, t.id FROM ws_tasks t JOIN ws_task_watchers w ON w.task_id = t.id WHERE /*scope:system*/ t.deleted_at IS NULL AND t.kind = 'meeting' AND t.status IN ('todo', 'doing') AND t.plan_start >= ${start.toISOString()}::timestamptz AND t.plan_start < ${end.toISOString()}::timestamptz AND w.user_id = ANY(${arr(ids)})
    ) x WHERE u IS NOT NULL GROUP BY u`)).rows as { u: string; n: number }[];
  for (const r of meet) out.get(r.u)!.meetings = r.n;
  // The Inbox is the one condition of the Inbox screen (`inboxCond`), counted per person.
  for (const id of ids) {
    const [r] = (await db.execute(sql`SELECT count(*)::int AS n FROM ws_tasks t WHERE /*scope:system*/ ${inboxCond(id)}`)).rows as { n: number }[];
    out.get(id)!.inbox = r?.n ?? 0;
  }
  return out;
}

const digestLines = (c: WsDigestCounts): string[] => {
  const lines: string[] = [];
  if (c.today) lines.push(`${c.today} việc đến hạn hôm nay.`);
  if (c.overdue) lines.push(`${c.overdue} việc đã quá hạn.`);
  if (c.to_approve) lines.push(`${c.to_approve} việc chờ bạn duyệt.`);
  if (c.due_requests) lines.push(`${c.due_requests} yêu cầu dời hạn chờ bạn quyết định.`);
  if (c.meetings) lines.push(`${c.meetings} buổi họp hôm nay.`);
  // The Inbox count alone is not worth a notification: it only rides along when there is something else to say (Opus 09/12).
  if (c.inbox && lines.length) lines.push(`${c.inbox} việc còn trong Inbox.`);
  return lines;
};

registerDigestSection(async (db, day, ids) => {
  const parts = new Map<string, DigestPart>();
  for (const [id, c] of await workspaceDigestCounts(db, day, ids)) {
    const lines = digestLines(c);
    if (lines.length) parts.set(id, { lines, link: "/workhub", data: { workhub: c } });
  }
  return parts;
});

// ---- the Manager's rules ---------------------------------------------------------------------------------------------------------------------

const RulesOut = z.object({ rules: WsRulesSchema, can_edit: z.boolean() });

export const dueRuleOperations = [
  defineQuery({
    name: "workspace.due_rules.get",
    summary: "Quy tắc nhắc hạn việc của cây: bật/tắt và các mốc (trước, đúng ngày, quá hạn) kèm người nhận.",
    description: "Mốc: `before` (trước N ngày), `on` (đúng ngày, 08:30; việc có giờ nhắc trước 1 giờ), `after` (quá N ngày); người nhận: `assignee`, `assigner`, `watchers`. Chỉ Manager của cây sửa.",
    permission: "workspace:task:read",
    aiAllowed: true,
    input: z.object({}),
    output: RulesOut,
    http: { method: "GET", path: "/workspace/due-rules" },
    handler: async (ctx) => {
      const p = await ctx.access.requirePrincipal();
      if (!p.managerId) return { rules: DEFAULT_WS_RULES, can_edit: false };
      return { rules: await wsRulesOf(ctx.db, p.managerId), can_edit: p.managerId === p.userId && p.roles.includes("manager") };
    },
  }),
  defineCommand({
    name: "workspace.due_rules.set",
    summary: "Manager của cây bật/tắt và sửa các mốc nhắc hạn việc.",
    description: "Gửi cả bộ quy tắc mới. Tối đa 5 mốc; mốc `on` luôn là 0 ngày. Cuối mỗi ngày không nhắc việc đã Xong, Huỷ, Không làm hoặc đang Chờ duyệt.",
    permission: "workspace:task:write",
    aiAllowed: true,
    audit: "write",
    input: z.object({ rules: WsRulesSchema }),
    output: RulesOut,
    http: { method: "PUT", path: "/workspace/due-rules" },
    handler: async (ctx, i) => {
      const p = await ctx.access.requirePrincipal();
      if (!p.managerId || p.managerId !== p.userId || !p.roles.includes("manager")) throw new AppError("forbidden", "Chỉ Manager của cây sửa quy tắc nhắc hạn.");
      const rules: WsDueRules = { enabled: i.rules.enabled, milestones: i.rules.milestones.map((m) => (m.kind === "on" ? { ...m, days: 0 } : m)) };
      await writeTreeSetting(ctx.db, p.managerId, "due_rules", rules, p.userId);
      return { rules, can_edit: true };
    },
  }),
];
