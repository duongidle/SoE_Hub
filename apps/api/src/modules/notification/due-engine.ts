import { sql } from "drizzle-orm";
import { z } from "zod";
import { businessDate } from "@soe/shared";
import type { Db } from "@soe/db";
import { notify, type NotifyContent } from "./notify";

/**
 * The shared parts of the due-date engine (design module6 5.5, 6.4, 6.5; module10 7): milestones counted in days from a due date, the run marker with
 * the 24-hour catch-up, and the "one notification per row, or one grouped notification above 50 rows" send. A SOURCE (Deals and payments in
 * `modules/deal/due.ts`, Workhub tasks in `modules/workspace/due.ts`) only says which rows are due on which dates and who each row is for. Nothing here
 * knows a table.
 */

export interface Milestone<W extends string = string> {
  kind: "before" | "on" | "after";
  days: number;
  to: W[];
}

/** More matching rows than this for one person: one grouped notification (design module6 6.5). */
export const GROUP_OVER = 50;

export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const vnShow = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

/** The due date a milestone fires on when the job runs for `day`. */
export const dueFor = (m: Milestone, day: string): string => (m.kind === "before" ? addDays(day, m.days) : m.kind === "on" ? day : addDays(day, -m.days));

export function whenText(m: Milestone): string {
  return m.kind === "before" ? `còn ${m.days} ngày` : m.kind === "on" ? "đến hạn hôm nay" : `quá ${m.days} ngày`;
}

/** The milestone schema of a source: its own list of people it may name. */
export const milestoneSchema = <W extends readonly [string, ...string[]]>(who: W) =>
  z.strictObject({ kind: z.enum(["before", "on", "after"]), days: z.number().int().min(0).max(365), to: z.array(z.enum(who)).min(1).max(who.length) });

export async function readSetting<T>(db: Db, key: string): Promise<T | null> {
  const r = await db.execute(sql`SELECT value FROM system_settings WHERE key = ${key}`);
  return ((r.rows[0] as { value: T } | undefined)?.value ?? null) as T | null;
}
export async function writeSetting(db: Db, key: string, value: unknown): Promise<void> {
  await db.execute(sql`INSERT INTO system_settings (id, key, value, created_at, updated_at, version) VALUES (gen_random_uuid(), ${key}, ${JSON.stringify(value)}::jsonb, now(), now(), 1)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), version = system_settings.version + 1`);
}

/**
 * Runs `runDay` for today and, when the last run (marker `markerKey` in `system_settings`) missed yesterday, for yesterday too (24-hour catch-up), then moves
 * the marker. Safe to run twice: a day already marked is skipped, and a send is idempotent by its source id. Returns what `runDay` returned, summed.
 */
export async function runCaughtUp(db: Db, markerKey: string, now: Date, runDay: (day: string) => Promise<number>): Promise<number> {
  const today = businessDate(now);
  const last = await readSetting<string>(db, markerKey);
  if (last && last >= today) return 0;
  const from = last ? (addDays(last, 1) > addDays(today, -1) ? addDays(last, 1) : addDays(today, -1)) : today;
  let n = 0;
  for (let d = from; d <= today; d = addDays(d, 1)) n += await runDay(d);
  await writeSetting(db, markerKey, today);
  return n;
}

/**
 * Sends the rows of one milestone: for each person one notification per row, or one grouped notification when they have more than `GROUP_OVER`.
 * `canView` keeps a person from hearing of a row they do not read (grouped: at least one row of the group must be readable).
 */
export async function sendDueByPerson<T extends { id: string }>(
  db: Db,
  o: {
    type: string;
    source: string;
    byPerson: Map<string, T[]>;
    canView?: (userId: string, row: T) => boolean | Promise<boolean>;
    /** "Cần xử lý": each single (not grouped) notification is something to do and is about this object, so its work being handled settles it. */
    actionOf?: (row: T) => { type: string; id: string } | null;
    renderOne: (row: T) => NotifyContent;
    renderGroup: (userId: string, rows: T[]) => NotifyContent;
  },
): Promise<number> {
  const single: { userId: string; key: string; ctx: T }[] = [];
  const grouped: { userId: string; key: string; ctx: T[] }[] = [];
  for (const [userId, list] of o.byPerson) {
    if (list.length > GROUP_OVER) grouped.push({ userId, key: "all", ctx: list });
    else for (const r of list) single.push({ userId, key: r.id, ctx: r });
  }
  let n = 0;
  if (single.length)
    n += await notify.send(db, {
      type: o.type,
      recipients: single,
      sourceEventId: o.source,
      ...(o.actionOf ? { action: true } : {}),
      ...(o.actionOf ? { object: (ctx: unknown) => o.actionOf!(ctx as T) } : {}),
      canView: o.canView ? (u, ctx) => o.canView!(u, ctx as T) : undefined,
      render: (_u, _by, ctx) => o.renderOne(ctx as T),
    });
  if (grouped.length)
    n += await notify.send(db, {
      type: o.type,
      recipients: grouped,
      sourceEventId: o.source,
      canView: o.canView ? async (u, ctx) => (await Promise.all((ctx as T[]).map((r) => o.canView!(u, r)))).some(Boolean) : undefined,
      render: (u, _by, ctx) => o.renderGroup(u, ctx as T[]),
    });
  return n;
}

/**
 * Morning-digest sections (design module10 7): a module adds lines to the 08:00 digest by registering a function that reads its own tables. The digest
 * sender (`runMorningDigest`) asks every section for the people it has something to say to.
 */
export interface DigestPart {
  lines: string[];
  /** Where "open" takes the person when this is all they have. */
  link?: string;
  data?: Record<string, unknown>;
}
export type DigestSection = (db: Db, day: string, userIds: string[]) => Promise<Map<string, DigestPart>>;
const sections: DigestSection[] = [];
export const registerDigestSection = (fn: DigestSection): void => {
  if (!sections.includes(fn)) sections.push(fn);
};

/** What every registered section has to say to each of these people: their lines in registration order, the first link given, and the data of each. */
export async function collectDigest(db: Db, day: string, userIds: string[]): Promise<Map<string, { lines: string[]; link: string | null; data: Record<string, unknown> }>> {
  const out = new Map<string, { lines: string[]; link: string | null; data: Record<string, unknown> }>();
  for (const section of sections)
    for (const [userId, part] of await section(db, day, userIds)) {
      if (part.lines.length === 0) continue;
      const cur = out.get(userId) ?? { lines: [], link: null, data: {} };
      cur.lines.push(...part.lines);
      cur.link ??= part.link ?? null;
      Object.assign(cur.data, part.data ?? {});
      out.set(userId, cur);
    }
  return out;
}
