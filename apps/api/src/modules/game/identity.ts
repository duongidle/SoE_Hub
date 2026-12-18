import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import fastifyCookie from "@fastify/cookie";
import { sql } from "drizzle-orm";
import { AppError, type Actor } from "@soe/shared";
import type { Executor } from "@soe/db";
import type { PlayCredentials } from "../../core/types";
import { canEditForm } from "../form/editors";
import { isLive, type RoomRow } from "./state";

/**
 * Who is who in a room (design module14 14.3). ONE place: the state, the answer, "me", the stream and the join all ask it, so a person with an account
 * and a person without one go through the same code. A person is a PLAYER of the room (a row of `game_players`) found by the account of the session or,
 * for somebody who never signed in, by a secret in the cookie `soe_play_<room>` (only its SHA-256 is stored).
 */

/** Cookies of an anonymous player start with this; the executor hands game operations ONLY these, never the session. */
export const PLAY_COOKIE_PREFIX = "soe_play_";
/** The cookie of one room: a secret that works for that room alone. */
export const playCookieName = (roomId: string): string => `${PLAY_COOKIE_PREFIX}${roomId.replaceAll("-", "")}`;
/** The cookie lives one day: a room never runs longer (an idle one is closed after 6 hours). */
export const PLAY_COOKIE_SECONDS = 24 * 3600;
export const newPlayToken = (): string => randomBytes(32).toString("base64url");
export const hashPlayToken = (token: string): string => createHash("sha256").update(token).digest("hex");
/** The CSRF value of an anonymous player: an HMAC of its secret, so a page of another site, which cannot read the cookie, cannot make it. */
export const csrfOfToken = (secret: string, token: string): string => createHmac("sha256", secret).update(`play-csrf:${token}`).digest("hex");

/** The `soe_play_*` cookies and the CSRF header of a request, for the game operations only (never the session cookie). */
export function playCredentialsOf(headers: { cookie?: string | string[]; [k: string]: unknown }): PlayCredentials {
  const raw = typeof headers.cookie === "string" ? fastifyCookie.parse(headers.cookie) : {};
  const cookies: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) if (v && k.startsWith(PLAY_COOKIE_PREFIX)) cookies[k] = v;
  const csrf = headers["x-csrf-token"];
  return { cookies, csrf: typeof csrf === "string" ? csrf : null };
}

export interface PlayerRef {
  id: string;
  userId: string | null;
  nickname: string;
  kicked: boolean;
  /** Joined without an account (no account is linked to this player). */
  anonymous: boolean;
  /** The secret of the cookie this call came with (null when the person was found by the session). */
  token: string | null;
}

interface PlayCtx {
  db: Executor;
  actor: Actor | null;
  play?: PlayCredentials;
}

/** An AI connection, an automation or the worker never plays or listens to a room. (Sending an answer is stricter: `game.answer.submit` also refuses a token.) */
export function assertPlayChannel(actor: Actor): void {
  if (actor.via === "mcp" || actor.via === "automation" || actor.via === "worker" || actor.via === "form") throw new AppError("forbidden", "Chỉ chơi được trên web, không qua token, kết nối AI hay automation.", { reason: "game_no_ai" });
}

const cookieToken = (ctx: PlayCtx, roomId: string): string | null => ctx.play?.cookies[playCookieName(roomId)] ?? null;

function toRef(x: Record<string, unknown>, token: string | null): PlayerRef {
  return { id: x.id as string, userId: (x.user_id as string | null) ?? null, nickname: x.nickname as string, kicked: !!x.kicked, anonymous: x.user_id === null || x.user_id === undefined, token };
}

/**
 * The player of this call in this room, or null. A signed-in person is found by the account; when they have none yet but the same browser holds the
 * cookie of an anonymous player of this room (they signed in half way), that player becomes theirs: the same person, never two (design module14 14.3).
 */
export async function findPlayer(ctx: PlayCtx, room: RoomRow): Promise<PlayerRef | null> {
  const token = cookieToken(ctx, room.id);
  if (ctx.actor) {
    assertPlayChannel(ctx.actor);
    const mine = (await ctx.db.execute(sql`/*scope:system*/ SELECT id, user_id, nickname, kicked FROM game_players WHERE room_id = ${room.id}::uuid AND user_id = ${ctx.actor.userId}::uuid`)).rows[0] as Record<string, unknown> | undefined;
    if (mine) return toRef(mine, null);
    if (!token || !isLive(room.status)) return null;
    try {
      const c = await ctx.db.execute(sql`/*scope:system*/ UPDATE game_players SET user_id = ${ctx.actor.userId}::uuid WHERE room_id = ${room.id}::uuid AND token_hash = ${hashPlayToken(token)} AND user_id IS NULL AND NOT kicked RETURNING id, user_id, nickname, kicked`);
      return c.rows[0] ? toRef(c.rows[0] as Record<string, unknown>, token) : null;
    } catch (e) {
      if ((e as { code?: string; cause?: { code?: string } }).code === "23505" || (e as { cause?: { code?: string } }).cause?.code === "23505") return null;
      throw e;
    }
  }
  if (!token) return null;
  const p = (await ctx.db.execute(sql`/*scope:system*/ SELECT id, user_id, nickname, kicked FROM game_players WHERE room_id = ${room.id}::uuid AND token_hash = ${hashPlayToken(token)}`)).rows[0] as Record<string, unknown> | undefined;
  return p ? toRef(p, token) : null;
}

export interface Seat {
  role: "host" | "player";
  player: PlayerRef | null;
}

/**
 * What the caller is in this room. The host or an organiser of the game (when they are not playing), or a player who was not sent out. Anybody else is
 * refused; an anonymous caller who is not a player of THIS room just gets "not found" (a code of room A says nothing about room B).
 * `write`: an anonymous player must send the CSRF value of its secret (a signed-in person is already covered by the session CSRF check).
 */
export async function seatIn(ctx: PlayCtx & { secret: string }, room: RoomRow, opts: { write?: boolean } = {}): Promise<Seat> {
  const player = await findPlayer(ctx, room);
  if (ctx.actor) {
    const role = await roleIn(ctx, room, ctx.actor.userId, player);
    return { role, player };
  }
  if (!player) throw new AppError("not_found", "Không tìm thấy phòng.");
  if (player.kicked) throw new AppError("forbidden", "Bạn đã được mời ra khỏi phòng.", { reason: "kicked" });
  if (opts.write) {
    const sent = Buffer.from(ctx.play?.csrf ?? "");
    const want = Buffer.from(csrfOfToken(ctx.secret, player.token!));
    if (sent.length !== want.length || !timingSafeEqual(sent, want)) throw new AppError("csrf_failed");
  }
  return { role: "player", player };
}

/**
 * Who may read a room, and as what: the host, a player who was not sent out, or a person of the game's organisers (its owner and co-organisers,
 * design module14 8a) who is not playing: they see and run the room as the host does. A co-organiser who joined the room as a player plays.
 * `known` = the player row already found for this account (saves a query).
 */
export async function roleIn(ctx: { db: Executor }, room: RoomRow, userId: string, known?: PlayerRef | null): Promise<"host" | "player"> {
  if (room.hostId === userId) return "host";
  let row: { kicked: boolean } | undefined;
  if (known === undefined) row = (await ctx.db.execute(sql`/*scope:system*/ SELECT kicked FROM game_players WHERE room_id = ${room.id}::uuid AND user_id = ${userId}::uuid`)).rows[0] as { kicked: boolean } | undefined;
  else row = known ? { kicked: known.kicked } : undefined;
  if (row?.kicked) throw new AppError("forbidden", "Bạn đã được mời ra khỏi phòng.", { reason: "kicked" });
  if (row) return "player";
  if (await canEditForm(ctx.db, room.formId, userId)) return "host";
  throw new AppError("forbidden", "Bạn chưa vào phòng này.");
}

/** Does this person run the room (the host, or an organiser of the game who is not a player of it)? */
export async function isRoomHost(db: Executor, room: RoomRow, userId: string): Promise<boolean> {
  try {
    return (await roleIn({ db }, room, userId)) === "host";
  } catch {
    return false;
  }
}

/** The host or an organiser of the game: who may read the results, the history and the pictures of a room, and write the results out. */
export async function manages(db: Executor, room: RoomRow, userId: string): Promise<boolean> {
  return room.hostId === userId || (await canEditForm(db, room.formId, userId));
}
