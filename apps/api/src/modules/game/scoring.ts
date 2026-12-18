import { sql } from "drizzle-orm";
import type { HandlerCtx } from "../../core/types";
import { isRightAnswer } from "../form/quiz";
import type { RoomRow, SnapQuestion } from "./state";

/** An answer inside this many milliseconds of the start keeps the full points (design module14 3). */
export const FULL_POINTS_MS = 500;

/**
 * Points of a right answer (design module14 3): `round(points x (1 - (elapsed / time_limit) / 2))`. In the first half second the full points;
 * at the end of the time half of them. The time is the server's (`elapsed_ms` was taken from the server clock when the answer arrived).
 */
export function gamePoints(pointsMode: number, timeLimitSec: number, elapsedMs: number): number {
  if (pointsMode <= 0) return 0;
  if (elapsedMs <= FULL_POINTS_MS) return pointsMode;
  const ratio = Math.min(1, Math.max(0, elapsedMs / (timeLimitSec * 1000)));
  return Math.round(pointsMode * (1 - ratio / 2));
}

/** Is this answer right for the question? Same judge as the quiz of a form (`isRightAnswer`); a poll has no right answer. */
export function gameAnswerRight(q: SnapQuestion, given: unknown): boolean | null {
  if (q.answer === null) return null;
  return isRightAnswer({ input: q.input, options: q.options, answer: q.answer }, given);
}

/**
 * Scores the question that is being revealed (design module14 3, 6.7): marks each answer right or wrong, adds the points, the streak and the
 * right count to the players. Called by `game.room.reveal` (and the automatic reveal when everybody answered) inside the same transaction as the
 * state change. ONE place scores a question. A skipped question is never scored; an answer that already has a verdict is never scored twice.
 * A player who did not answer a graded question loses the streak (Kahoot); a poll changes nothing. The streak is only shown, it adds no points.
 */
export async function scoreQuestion(ctx: Pick<HandlerCtx, "db">, room: RoomRow, index: number): Promise<void> {
  const q = room.questions[index];
  if (!q || room.skipped.includes(index) || q.answer === null) return;
  const r = await ctx.db.execute(sql`/*scope:system*/ SELECT player_id, answer, elapsed_ms FROM game_answers WHERE room_id = ${room.id}::uuid AND question_index = ${index}::int AND correct IS NULL`);
  const rows = r.rows as { player_id: string; answer: unknown; elapsed_ms: number }[];
  if (rows.length > 0) {
    const verdicts = rows.map((a) => {
      const right = gameAnswerRight(q, a.answer) === true;
      return { player_id: a.player_id, right, points: right ? gamePoints(q.points_mode, q.time_limit, a.elapsed_ms) : 0 };
    });
    const ids = `{${verdicts.map((v) => v.player_id).join(",")}}`;
    const rights = `{${verdicts.map((v) => v.right).join(",")}}`;
    const pts = `{${verdicts.map((v) => v.points).join(",")}}`;
    await ctx.db.execute(sql`/*scope:system*/ UPDATE game_answers a SET correct = v.r, points = v.p
      FROM unnest(${ids}::uuid[], ${rights}::boolean[], ${pts}::int[]) AS v(u, r, p)
      WHERE a.room_id = ${room.id}::uuid AND a.question_index = ${index}::int AND a.player_id = v.u`);
    await ctx.db.execute(sql`/*scope:system*/ UPDATE game_players p SET score = p.score + v.p, streak = CASE WHEN v.r THEN p.streak + 1 ELSE 0 END, correct_count = p.correct_count + CASE WHEN v.r THEN 1 ELSE 0 END
      FROM unnest(${ids}::uuid[], ${rights}::boolean[], ${pts}::int[]) AS v(u, r, p)
      WHERE p.room_id = ${room.id}::uuid AND p.id = v.u`);
  }
  // Nobody to score for the ones who did not answer: their streak ends.
  await ctx.db.execute(sql`/*scope:system*/ UPDATE game_players p SET streak = 0 WHERE p.room_id = ${room.id}::uuid AND p.streak > 0
    AND NOT EXISTS (SELECT 1 FROM game_answers a WHERE a.room_id = p.room_id AND a.question_index = ${index}::int AND a.player_id = p.id)`);
}
