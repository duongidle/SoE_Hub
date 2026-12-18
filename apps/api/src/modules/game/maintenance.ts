import { sql } from "drizzle-orm";
import type { Executor } from "@soe/db";

/** Rooms that ended or were cancelled are kept this long for the history, then deleted with their players and answers (design module14 5). */
export const ROOM_KEEP_DAYS = 60;
/** A trial room that is over stays this long so the players read their last screen, then it is deleted. */
export const TRIAL_KEEP_MINUTES = 10;
/** A room that has had no move for this long is closed (the host left the page and never came back). */
export const ROOM_IDLE_HOURS = 6;

/**
 * Cleans the rooms (the `game-rooms-sweep` job, every hour): (1) deletes finished rooms older than `ROOM_KEEP_DAYS`; (2) a trial room that has had no
 * move for `ROOM_IDLE_HOURS` is deleted; (3) any other room with no move for that long becomes `ended` (it stops holding its PIN and shows in the
 * history). The last move of a room is the latest of its creation, the start of its question and its deadline.
 */
export async function sweepGameRooms(db: Executor): Promise<{ deleted: number; closed: number }> {
  const old = await db.execute(sql`/*scope:system*/ DELETE FROM game_rooms WHERE status IN ('ended', 'cancelled') AND coalesce(ended_at, created_at) < now() - make_interval(days => ${ROOM_KEEP_DAYS}::int)`);
  const idle = sql`status NOT IN ('ended', 'cancelled') AND greatest(created_at, coalesce(answers_open_at, created_at), coalesce(deadline, created_at)) < now() - make_interval(hours => ${ROOM_IDLE_HOURS}::int)`;
  const trial = await db.execute(sql`/*scope:system*/ DELETE FROM game_rooms WHERE trial AND (${idle} OR (status IN ('ended', 'cancelled') AND coalesce(ended_at, created_at) < now() - make_interval(mins => ${TRIAL_KEEP_MINUTES}::int)))`);
  const closed = await db.execute(sql`/*scope:system*/ UPDATE game_rooms SET status = 'ended', ended_at = now(), seq = seq + 1 WHERE ${idle}`);
  return { deleted: (old.rowCount ?? 0) + (trial.rowCount ?? 0), closed: closed.rowCount ?? 0 };
}
