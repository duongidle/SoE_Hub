import { sql } from "drizzle-orm";
import { BUSINESS_TIMEZONE } from "@soe/shared";
import { automationRuns, newId, type Db } from "@soe/db";
import { nodeDef } from "./node-catalog";
import { loadActive, type RunTrigger } from "./run-model";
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
