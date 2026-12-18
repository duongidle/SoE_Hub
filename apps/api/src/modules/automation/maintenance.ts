import { sql } from "drizzle-orm";
import { BUSINESS_TIMEZONE } from "@soe/shared";
import { automationRuns, newId, type Db } from "@soe/db";
import { nodeDef } from "./node-catalog";
import { loadActive, settingsOf, type RunTrigger } from "./run-model";
import { NO_MATCH_REASON } from "./runner";

/** The jobs around the runner (design module13 5, 8.7): schedule triggers and the nightly clean-up. */

// ---- schedule ------------------------------------------------------------------------------------------------------------------------------

interface VnTime {
  /** `2026-12-12T08:30`: the minute slot in Vietnam time (also the trigger key). */
  slot: string;
  hour: number;
  minute: number;
  /** 0 = Sunday ... 6 = Saturday. */
  weekday: number;
  day: number;
  daysInMonth: number;
}
const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: BUSINESS_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" });

export function vnTime(d: Date): VnTime {
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  const year = Number(p.year);
  const month = Number(p.month);
  return {
    slot: `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`, hour: Number(p.hour), minute: Number(p.minute), weekday: WEEKDAYS[p.weekday!] ?? 0, day: Number(p.day),
    daysInMonth: new Date(Date.UTC(year, month, 0)).getUTCDate(),
  };
}

export interface ScheduleConfig {
  frequency: "hourly" | "daily" | "weekly" | "monthly";
  minute?: number;
  time?: string;
  weekday?: number;
  day_of_month?: number;
}

/** Does this minute (Vietnam time) belong to the schedule? A day of the month past the end of a short month means its last day (the 31st in February). */
export function scheduleHits(c: ScheduleConfig, t: VnTime): boolean {
  if (c.frequency === "hourly") return t.minute === (c.minute ?? 0);
  const [h, m] = (c.time ?? "00:00").split(":").map(Number);
  if (t.hour !== h || t.minute !== m) return false;
  if (c.frequency === "daily") return true;
  if (c.frequency === "weekly") return t.weekday === c.weekday;
  return t.day === Math.min(c.day_of_month ?? 1, t.daysInMonth);
}

/** The next minute after `now` that belongs to the schedule (null: none within 400 days, e.g. an impossible config). Vietnam has no daylight saving, so a day is 24 hours of UTC. */
export function nextScheduleRun(c: ScheduleConfig, now = new Date()): Date | null {
  const start = Math.floor(now.getTime() / 60_000) * 60_000 + 60_000;
  if (c.frequency === "hourly") {
    for (let i = 0; i < 61; i++) if (scheduleHits(c, vnTime(new Date(start + i * 60_000)))) return new Date(start + i * 60_000);
    return null;
  }
  const [h, m] = (c.time ?? "00:00").split(":").map(Number);
  const vn = vnTime(new Date(start));
  const first = start - (vn.hour * 60 + vn.minute) * 60_000 + ((h ?? 0) * 60 + (m ?? 0)) * 60_000;
  for (let d = 0; d < 400; d++) {
    const at = first + d * 86_400_000;
    if (at >= start && scheduleHits(c, vnTime(new Date(at)))) return new Date(at);
  }
  return null;
}

/** How far back a missed minute is made up (the worker was down). */
const CATCH_UP_MINUTES = 10;

/**
 * Queues a run for every schedule trigger that has a slot in the last minutes. The key `schedule:<slot>` is unique per automation, so two jobs, a retried job or a catch-up
 * never make the same slot twice. Returns the number of runs made.
 */
export async function runScheduleTick(db: Db, now = new Date()): Promise<number> {
  const schedules = (await loadActive(db)).filter((a) => a.flow.nodes.some((n) => n.type === "trigger.schedule"));
  if (schedules.length === 0) return 0;
  let made = 0;
  for (let back = 0; back <= CATCH_UP_MINUTES; back++) {
    const t = vnTime(new Date(now.getTime() - back * 60_000));
    for (const a of schedules) {
      const node = a.flow.nodes.find((n) => n.type === "trigger.schedule")!;
      const cfg = nodeDef(node.type)!.config.safeParse(node.config);
      if (!cfg.success || !scheduleHits(cfg.data as ScheduleConfig, t)) continue;
      // A slot from before the automation was last changed (published, switched on) is not its: only the current minute counts then.
      if (back > 0 && now.getTime() - back * 60_000 < a.automation.updatedAt.getTime()) continue;
      const trigger: RunTrigger = { kind: "schedule", node_id: node.id, scheduled_at: t.slot };
      const res = await db.insert(automationRuns).values({ id: newId(), automationId: a.automation.id, versionId: a.versionId, triggerKey: `schedule:${t.slot}`, trigger, status: "queued", recordKey: null }).onConflictDoNothing().returning({ id: automationRuns.id });
      made += res.length;
    }
  }
  return made;
}

// ---- date offset -------------------------------------------------------------------------------------------------------------------------------

/** How far back a missed moment is made up: the 24-hour catch-up of the shared due-date engine (`notification/due-engine.ts`, module6 6.4). */
const DATE_CATCH_UP_MS = 24 * 3600_000;
const UNIT_MS = { minute: 60_000, hour: 3_600_000, day: 86_400_000 } as const;
/** A date column has no time: a "day" offset fires at this hour (the hour of the due-date reminders), a minute or hour offset counts from midnight, unless the trigger sets one. */
const DEFAULT_DAY_TIME = "08:00";
const MAX_DATE_ROWS = 5000;

export interface DateOffsetConfig {
  table_id: string;
  column: string;
  direction: "before" | "after";
  amount: number;
  unit: "minute" | "hour" | "day";
  at_time?: string;
  more: { direction: "before" | "after"; amount: number; unit: "minute" | "hour" | "day" }[];
}

/**
 * The trigger "Trước hoặc sau ngày đã chọn" (design module13 5). The source of the shared due-date engine for automations: every minute, the rows of the table whose date column,
 * moved by the offset, fell in the last 24 hours (never before the automation was last published or switched on) get a run. The key `offset:<row>:<moment>` is unique per
 * automation, so a tick, a retried job or the catch-up never makes the same moment twice (the engine's "no double send"); a date edited later is a new moment. Returns the runs made.
 */
export async function runDateOffsetTick(db: Db, now = new Date()): Promise<number> {
  const offsets = (await loadActive(db)).filter((a) => a.flow.nodes.some((n) => n.type === "trigger.date_offset"));
  let made = 0;
  for (const a of offsets) {
    const node = a.flow.nodes.find((n) => n.type === "trigger.date_offset")!;
    const parsed = nodeDef(node.type)!.config.safeParse(node.config);
    if (!parsed.success) continue;
    const c = parsed.data as DateOffsetConfig & { condition?: unknown };
    const ref = c.column.trim();
    const col = (await db.execute(sql`SELECT key, type, config FROM dh_columns WHERE /*scope:system*/ table_id = ${c.table_id}::uuid AND deleted_at IS NULL AND (key = ${ref} OR lower(btrim(name)) = lower(${ref})) ORDER BY (key = ${ref}) DESC LIMIT 1`)).rows[0] as { key: string; type: string; config: { result_type?: string } } | undefined;
    const kind = !col ? null : col.type === "datetime" || (col.type === "formula" && col.config.result_type === "datetime") ? "datetime" : col.type === "date" || (col.type === "formula" && col.config.result_type === "date") ? "date" : null;
    if (!col || !kind) continue;
    const lo = new Date(Math.max(now.getTime() - DATE_CATCH_UP_MS, a.automation.updatedAt.getTime()));
    if (lo >= now) continue;
    const settings = settingsOf(a.automation);
    const moments = [{ direction: c.direction, amount: c.amount, unit: c.unit }, ...(c.more ?? [])];
    for (let idx = 0; idx < moments.length; idx++) {
      const m = moments[idx]!;
      const offset = (m.direction === "before" ? -1 : 1) * m.amount * UNIT_MS[m.unit];
      const time = c.at_time ?? (m.unit === "day" ? DEFAULT_DAY_TIME : "00:00");
      // The moment the date column gives: a date at the hour of the day in Vietnam time, a date and time as it is; then the offset.
      const base = kind === "date" ? sql`((substring(data ->> ${col.key} from 1 for 10)::date + ${time}::time) AT TIME ZONE ${BUSINESS_TIMEZONE})` : sql`(data ->> ${col.key})::timestamptz`;
      const rows = (await db.execute(sql`SELECT id, due FROM (
          SELECT id, (${base}) + make_interval(secs => ${offset / 1000}) AS due FROM dh_rows
          WHERE /*scope:system*/ table_id = ${c.table_id}::uuid AND deleted_at IS NULL AND (data ->> ${col.key}) ~ '^\\d{4}-\\d{2}-\\d{2}') x
        WHERE due > ${lo.toISOString()}::timestamptz AND due <= ${now.toISOString()}::timestamptz ORDER BY due, id LIMIT ${MAX_DATE_ROWS}`)).rows as { id: string; due: Date }[];
      if (rows.length === 0) continue;
      let todo = rows;
      if (!settings.rerun_same_record) {
        const seen = new Set(((await db.execute(sql`SELECT record_key FROM automation_runs WHERE /*scope:system*/ automation_id = ${a.automation.id}::uuid AND record_key = ANY(${`{${rows.map((r) => r.id).join(",")}}`}::text[]) AND status NOT IN ('skipped', 'cancelled')`)).rows as { record_key: string }[]).map((r) => r.record_key));
        todo = rows.filter((r) => !seen.has(r.id));
      }
      for (let i = 0; i < todo.length; i += 200) {
        const values = todo.slice(i, i + 200).map((r) => {
          const dueAt = new Date(r.due).toISOString();
          const trigger: RunTrigger = { kind: "date_offset", node_id: node.id, table_id: c.table_id, row_id: r.id, due_at: dueAt, offset_index: idx, batch: `${idx}:${dueAt}`, needs_match: !!c.condition };
          return { id: newId(), automationId: a.automation.id, versionId: a.versionId, triggerKey: `offset:${r.id}:${idx}:${dueAt}`, trigger, status: "queued", recordKey: r.id };
        });
        made += (await db.insert(automationRuns).values(values).onConflictDoNothing().returning({ id: automationRuns.id })).length;
      }
    }
  }
  return made;
}

// ---- clean-up ---------------------------------------------------------------------------------------------------------------------------------

export const KEEP_DAYS = 30;
export const KEEP_FAILED_DAYS = 90;
export const KEEP_PER_AUTOMATION = 10_000;
const BATCH = 2000;

async function deleteRuns(db: Db, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const list = `{${ids.join(",")}}`;
  await db.execute(sql`DELETE FROM automation_run_steps WHERE /*scope:system*/ run_id = ANY(${list}::uuid[])`);
  const r = await db.execute(sql`DELETE FROM automation_runs WHERE /*scope:system*/ id = ANY(${list}::uuid[])`);
  return r.rowCount ?? 0;
}

/**
 * Nightly (design 8.7): runs older than 30 days go; so do the runs over 10,000 per automation (the oldest first); a failed run nobody handled stays up to 90 days; a
 * "no match" run (the trigger looked at a row and it did not qualify) is only kept one day. In batches, so a big clean-up never holds the table. A run still queued, running or waiting is never deleted.
 */
export async function purgeRuns(db: Db): Promise<number> {
  let total = 0;
  const ended = sql`status IN ('succeeded', 'failed', 'skipped', 'cancelled')`;
  for (;;) {
    const r = await db.execute(sql`SELECT id FROM automation_runs WHERE /*scope:system*/ ${ended} AND (
        (status = 'skipped' AND reason = ${NO_MATCH_REASON} AND created_at < now() - interval '1 day')
        OR (NOT (status = 'failed' AND dismissed_at IS NULL) AND created_at < now() - make_interval(days => ${KEEP_DAYS}))
        OR (status = 'failed' AND dismissed_at IS NULL AND created_at < now() - make_interval(days => ${KEEP_FAILED_DAYS}))) LIMIT ${BATCH}`);
    const n = await deleteRuns(db, (r.rows as { id: string }[]).map((x) => x.id));
    total += n;
    if (r.rows.length < BATCH) break;
  }
  await db.execute(sql`DELETE FROM automation_hour_counters WHERE /*scope:system*/ hour_start < now() - interval '2 days'`);
  const big = await db.execute(sql`SELECT automation_id FROM automation_runs WHERE /*scope:system*/ ${ended} GROUP BY automation_id HAVING count(*) > ${KEEP_PER_AUTOMATION}`);
  for (const { automation_id } of big.rows as { automation_id: string }[]) {
    for (;;) {
      const r = await db.execute(sql`SELECT id FROM automation_runs WHERE /*scope:system*/ automation_id = ${automation_id}::uuid AND ${ended} ORDER BY created_at DESC, id DESC OFFSET ${KEEP_PER_AUTOMATION} LIMIT ${BATCH}`);
      const n = await deleteRuns(db, (r.rows as { id: string }[]).map((x) => x.id));
      total += n;
      if (r.rows.length < BATCH) break;
    }
  }
  return total;
}
