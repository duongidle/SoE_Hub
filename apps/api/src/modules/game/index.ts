import { registerOwnedTable } from "../../auth/query-guard";
import { roomOperations } from "./rooms";

export { GAME_CHANNEL } from "./state";

/** Module 14 (Stage 14A): game rooms, players, the live state. */
export function gameOperations() {
  return [...roomOperations];
}

for (const t of ["game_rooms", "game_players", "game_answers"]) registerOwnedTable(t);
