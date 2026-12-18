import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { AppError } from "@soe/shared";
import type { Executor } from "@soe/db";
import type { SseHub } from "../../http/sse";
import { playCredentialsOf, seatIn } from "./identity";
import { loadRoom, type GameSignal } from "./state";

/**
 * `GET /api/v1/game/rooms/:room_id/stream` (design module14 6.3): the live signals of ONE room. The right to listen is checked once, when the
 * connection opens (the host, or a player who was not sent out); a signal then goes out without another check. "N people answered" goes to the
 * host only. Signals carry the state (never the right answer while a question is open) and `seq`; a client that sees `seq` jump, or that the
 * stream was lost, calls `game.room.state`. When the database listener of this process reconnects every stream sends `reload`.
 */
export function registerGameStream(app: FastifyInstance, deps: { sse: SseHub | null; db: Executor }): void {
  app.get("/api/v1/game/rooms/:room_id/stream", async (req, reply) => {
    if (!deps.sse) throw new AppError("unavailable", "Luồng sự kiện chưa bật.");
    const roomId = String((req.params as { room_id?: string }).room_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(roomId)) throw new AppError("not_found", "Không tìm thấy phòng.");
    const room = await loadRoom(deps.db, sql`id = ${roomId}::uuid`);
    if (!room) throw new AppError("not_found", "Không tìm thấy phòng.");
    // A person with an account (any role, guests too) or an anonymous player of a public game with the cookie of THIS room; nobody else.
    const seat = await seatIn({ db: deps.db, actor: req.actor, play: playCredentialsOf(req.headers), secret: "" }, room);
    const role = seat.role;
    const myId = seat.player?.id ?? null;
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    res.write(`retry: 3000\n`);
    res.write(`event: ready\ndata: ${JSON.stringify({ room_id: room.id, seq: room.seq, role, server_now: new Date().toISOString() })}\n\n`);
    const unsubscribe = deps.sse.subscribeGame((s) => {
      if (res.writableEnded) return;
      if (s === null) {
        res.write(`event: reload\ndata: ${JSON.stringify({ room_id: roomId })}\n\n`);
        return;
      }
      const sig = s as unknown as GameSignal;
      if (sig.room_id !== roomId) return;
      if (sig.audience === "host" && role !== "host") return;
      res.write(`id: ${sig.seq}\nevent: ${sig.kind}\ndata: ${JSON.stringify(sig)}\n\n`);
      if (sig.kind === "kick" && myId !== null && (sig.data as { player_id?: string } | undefined)?.player_id === myId) {
        clearInterval(ping);
        unsubscribe();
        res.end();
      }
    });
    const ping = setInterval(() => res.write(`: ping\n\n`), 25_000);
    req.raw.on("close", () => {
      clearInterval(ping);
      unsubscribe();
    });
  });
}
