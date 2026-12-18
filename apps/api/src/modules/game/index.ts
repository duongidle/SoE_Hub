import { registerOwnedTable } from "../../auth/query-guard";
import { roomOperations } from "./rooms";
import { answerOperations } from "./answers";
import { gameExportOperations } from "./export";
import type { Config } from "../../config";
import type { StorageDriver } from "../../storage/types";

export { GAME_CHANNEL } from "./state";
export { sweepGameRooms } from "./maintenance";

/** Module 14 (Stage 14A): game rooms, players, the live state. */
export function gameOperations(cfg: Config, storage: StorageDriver) {
  return [...roomOperations(cfg), ...answerOperations(cfg, storage), ...gameExportOperations];
}

for (const t of ["game_rooms", "game_players", "game_answers"]) registerOwnedTable(t);
