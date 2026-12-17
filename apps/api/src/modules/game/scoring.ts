import type { HandlerCtx } from "../../core/types";
import type { RoomRow } from "./state";

/**
 * Scores the question that is being revealed (design module14 3, 6.7): marks each answer right or wrong, adds the points, the streak and the
 * right count to the players. 14A has no answers yet (`game.answer.submit` is 14B), so this does nothing; 14B fills it in, called by
 * `game.room.reveal` inside the same transaction as the state change. ONE place scores a question.
 */
export async function scoreQuestion(_ctx: HandlerCtx, _room: RoomRow, _index: number): Promise<void> {
  // 14B.
}
