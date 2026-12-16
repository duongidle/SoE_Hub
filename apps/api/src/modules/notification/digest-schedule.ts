import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@soe/db";

/**
 * When the morning digest goes out (design module6 5.5): each person picks a Vietnam time on a 15-minute step and the weekdays. The job runs every
 * 15 minutes and sends to whoever is due: chosen time <= now (Vietnam), today is ticked, and now - chosen time <= `DIGEST_WINDOW_MIN` (a job that was down
 * for a while still catches up, but a digest never comes in the afternoon). Once a day per person (source id `digest.morning:<day>`).
 */
export const DIGEST_DEFAULT_AT = "08:00";
export const DIGEST_ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
/**
 * The catch-up window ends at midnight (Vietnam): "now" and the chosen time are both minutes since today's midnight and the digest is of today, so a time
 * of 22:30 can only be caught up until 23:59 (not until 01:30), and a job down over midnight skips that day's late digest. Any 15-minute time stays allowed.
 */
export const DIGEST_WINDOW_MIN = 180;

const AT_TEXT = "Giờ gửi bản tin buổi sáng (giờ Việt Nam), dạng HH:MM, bước 15 phút. Mặc định 08:00.";
const DAYS_TEXT = "Các ngày trong tuần nhận bản tin: 0 = Chủ nhật ... 6 = Thứ bảy. Ít nhất một ngày; muốn tắt hẳn thì dùng morning_digest.";
export const DigestAt = z
  .string()
  .regex(/^([01]\d|2[0-3]):(00|15|30|45)$/, "Giờ dạng HH:MM, bước 15 phút.")
  .describe(AT_TEXT);
export const DigestDays = z
  .array(z.number().int().min(0).max(6))
  .min(1, "Chọn ít nhất một ngày.")
  .max(7)
  .refine((d) => new Set(d).size === d.length, "Các ngày không được trùng.")
  .describe(DAYS_TEXT);

/** The same two fields as the commands answer them (no input checks, same descriptions). */
export const DigestAtOut = z.string().describe(AT_TEXT);
export const DigestDaysOut = z.array(z.number().int().min(0).max(6)).describe(DAYS_TEXT);

const VN_MS = 7 * 3600_000;

/** Vietnam clock of `now`: minutes since midnight and weekday (0 = Sunday). */
export function vnClock(now: Date): { minutes: number; weekday: number } {
  const local = new Date(now.getTime() + VN_MS);
  return { minutes: local.getUTCHours() * 60 + local.getUTCMinutes(), weekday: local.getUTCDay() };
}

/** Marker in `system_settings` of the people the job checked today and found with nothing to say (`{ day, ids }`): not rebuilt again that day. */
export const DIGEST_CHECKED_KEY = "digest.morning.checked";

/**
 * Adds people to today's marker, in one statement (a marker of another day is replaced). `seen` is the `updated_at` of the person's settings row as the
 * run read it (Postgres text, full precision; null = no row): a person whose settings changed since (a new time, new days, switched on) is not marked, so
 * a change made while the run was working is not undone by it (the change's `forgetDigestChecked` may already have run).
 */
export async function markDigestChecked(db: Db, day: string, people: { id: string; seen: string | null }[]): Promise<void> {
  if (people.length === 0) return;
  const cand = JSON.stringify(people);
  await db.execute(sql`WITH c AS (SELECT x.id, x.seen FROM jsonb_to_recordset(${cand}::jsonb) AS x(id uuid, seen text)),
      ok AS (SELECT coalesce(jsonb_agg(c.id::text), '[]'::jsonb) AS add FROM c LEFT JOIN notification_settings s ON /*scope:system*/ s.user_id = c.id WHERE s.updated_at IS NOT DISTINCT FROM c.seen::timestamptz)
    INSERT INTO system_settings (id, key, value, created_at, updated_at, version) SELECT gen_random_uuid(), ${DIGEST_CHECKED_KEY}, jsonb_build_object('day', ${day}::text, 'ids', ok.add), now(), now(), 1 FROM ok WHERE ok.add <> '[]'::jsonb
    ON CONFLICT (key) DO UPDATE SET value = jsonb_build_object('day', ${day}::text, 'ids', (CASE WHEN system_settings.value ->> 'day' = ${day}::text THEN coalesce(system_settings.value -> 'ids', '[]'::jsonb) ELSE '[]'::jsonb END) || (EXCLUDED.value -> 'ids')),
      updated_at = now(), version = system_settings.version + 1`);
}

/** Takes a person off the marker, in one statement: after they change their digest time, days or switch it on, a later run of today may still send it. */
export async function forgetDigestChecked(db: Db, userId: string): Promise<void> {
  await db.execute(sql`UPDATE system_settings SET value = jsonb_set(value, '{ids}', (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(coalesce(value -> 'ids', '[]'::jsonb)) x WHERE x <> to_jsonb(${userId}::text))),
    updated_at = now(), version = version + 1 WHERE key = ${DIGEST_CHECKED_KEY} AND value -> 'ids' ? ${userId}::text`);
}
