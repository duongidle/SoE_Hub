import { randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { newId, type Db } from "@soe/db";
import { defineCommand, defineQuery } from "../../core/registry";
import type { HandlerCtx } from "../../core/types";
import { GAME_DEFAULTS, GAME_FIELD_VALUE_MAX, emptyConfig, gameKindOf, gameQuestions, gameSettingsOf, type GameField, type Question } from "../form/config";
import { createFormIn } from "../form/ops";
import { canEditForm } from "../form/editors";
import type { Config } from "../../config";
import { assertPlayChannel, csrfOfToken, findPlayer, isRoomHost, hashPlayToken, newPlayToken, playCookieName, PLAY_COOKIE_SECONDS, seatIn } from "./identity";
import { assertPinAllowed, recordPinMiss } from "./pin-guard";
import { Id, loadFormRow, versionConfig } from "../form/shared";
import { scoreQuestion } from "./scoring";
import {
  INTRO_MS, LIVE_ROOMS_PER_HOST, effective, GAME_CHANNEL, hostExtras, isLive, loadRoom, notifyRoom, publicState, roomFromDb, type HostExtras, type PublicState, type RoomRow, type SnapQuestion,
} from "./state";

type Ctx = HandlerCtx;
type Raw = Record<string, unknown>;

const HOST = { permission: "form:form:create" as const, aiAllowed: false };
const RoomId = z.object({ room_id: Id });
export const ROOM_ENDED = "game.room.ended";
const Seq = z.number().int().min(0);

export const StateOut = z.object({ state: z.unknown(), host: z.unknown().optional() });

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------

/** The room as the HOST sees it: the public state plus the people and the number of answers. */
async function hostView(ctx: Pick<Ctx, "db">, room: RoomRow): Promise<{ state: PublicState; host: HostExtras }> {
  return { state: await publicState(ctx.db, room), host: await hostExtras(ctx.db, room) };
}

/** A room of the caller as host, locked for the command. `seq` (when given) must be the one the host's screen has: two clicks on "next" never skip a question. */
async function hostRoom(ctx: Ctx, roomId: string, seq?: number, opts: { allowClosed?: boolean } = {}): Promise<RoomRow> {
  const room = await loadRoom(ctx.db, sql`id = ${roomId}::uuid`, { lock: true });
  if (!room) throw new AppError("not_found", "Không tìm thấy phòng.");
  if (!(await isRoomHost(ctx.db, room, ctx.actor.userId))) throw new AppError("forbidden", "Chỉ host của phòng mới dùng được lệnh này.");
  if (!opts.allowClosed && !isLive(room.status)) throw new AppError("conflict", "Phòng đã kết thúc.", { reason: "room_closed" });
  if (seq !== undefined && seq !== room.seq) throw new AppError("conflict", "Trạng thái phòng đã đổi. Tải lại rồi thử lại.", { reason: "stale_seq", current_seq: room.seq });
  return room;
}

export interface Patch {
  status?: RoomRow["status"];
  current_index?: number;
  answers_open_at?: Date | null;
  deadline?: Date | null;
  lock_join?: boolean;
  ended_at?: Date;
  skipped?: number[];
}

/** Writes the new state, raises `seq`, and announces the state to the room. Returns the new row. */
export async function move(ctx: Pick<Ctx, "db">, room: RoomRow, p: Patch): Promise<RoomRow> {
  const set = [sql`seq = seq + 1`];
  if (p.status !== undefined) set.push(sql`status = ${p.status}`);
  if (p.current_index !== undefined) set.push(sql`current_index = ${p.current_index}::int`);
  if (p.answers_open_at !== undefined) set.push(sql`answers_open_at = ${p.answers_open_at}`);
  if (p.deadline !== undefined) set.push(sql`deadline = ${p.deadline}`);
  if (p.lock_join !== undefined) set.push(sql`lock_join = ${p.lock_join}`);
  if (p.ended_at !== undefined) set.push(sql`ended_at = ${p.ended_at}`);
  if (p.skipped !== undefined) set.push(sql`skipped = ${`{${p.skipped.join(",")}}`}::int[]`);
  const r = await ctx.db.execute(sql`/*scope:system*/ UPDATE game_rooms SET ${sql.join(set, sql`, `)} WHERE id = ${room.id}::uuid RETURNING *`);
  const next = roomFromDb(r.rows[0] as Raw);
  await notifyRoom(ctx.db, { room_id: next.id, seq: next.seq, kind: "state", audience: "all", data: await publicState(ctx.db, next) });
  return next;
}

/** Starts the intro of question `index`: the question is shown, the answer buttons open after `INTRO_MS`, and close `time_limit` seconds later. */
function introPatch(room: RoomRow, index: number, nowMs: number): Patch {
  const open = new Date(nowMs + INTRO_MS);
  return { status: "intro", current_index: index, answers_open_at: open, deadline: new Date(open.getTime() + room.questions[index]!.time_limit * 1000) };
}

/** Closes the question that is open: scores it, then shows the answer. The host's "reveal" and the automatic reveal when everybody answered both call this. */
export async function revealRoom(ctx: Pick<Ctx, "db">, room: RoomRow): Promise<RoomRow> {
  await scoreQuestion(ctx, room, room.currentIndex);
  return move(ctx, room, { status: "reveal", deadline: new Date(Math.min(room.deadline?.getTime() ?? Infinity, Date.now())) });
}

/**
 * Runs AFTER the command that changed who has answered has committed (`ctx.afterCommit`): counts the answers of the open question, tells the host, and reveals
 * by itself when everybody who is still in the room has answered. Counting before the commit is wrong: answers that commit at the same moment each see only
 * their own, so nobody sees all of them. Here every answer of a caller that finished before is committed, so the LAST one to commit always sees everybody.
 * The room is locked only when everybody answered, and read again under the lock: a host who revealed a moment ago, or another answer of this same instant, wins and
 * this does nothing (never two reveals). `index` is the question the caller meant (null: whichever is open). Returns true when this call revealed.
 */
export async function settleAnswers(db: Db, roomId: string, index: number | null): Promise<boolean> {
  const room = await loadRoom(db, sql`id = ${roomId}::uuid`);
  if (!room || (index !== null && room.currentIndex !== index) || effective(room, Date.now()).status !== "question") return false;
  // The count and the signal in one statement, so a later count is not announced before an earlier one.
  const payload = (a: ReturnType<typeof sql>) => sql`json_build_object('room_id', ${room.id}::text, 'seq', ${room.seq}::int, 'kind', 'answered', 'audience', 'host', 'data', json_build_object('answered', ${a}, 'players', p.n))::text`;
  const counted = await db.execute(sql`/*scope:system*/ SELECT a.n AS answered, p.n AS players, pg_notify(${GAME_CHANNEL}, ${payload(sql`a.n`)}) FROM
      (SELECT count(*)::int AS n FROM game_answers x JOIN game_players y ON y.id = x.player_id WHERE x.room_id = ${room.id}::uuid AND x.question_index = ${room.currentIndex}::int AND NOT y.kicked) a,
      (SELECT count(*)::int AS n FROM game_players WHERE room_id = ${room.id}::uuid AND NOT kicked) p`);
  const n = counted.rows[0] as { answered: number; players: number };
  if (n.players === 0 || n.answered < n.players) return false;
  return db.transaction(async (tx) => {
    const fresh = await loadRoom(tx, sql`id = ${room.id}::uuid`, { lock: true });
    if (!fresh || fresh.currentIndex !== room.currentIndex || effective(fresh, Date.now()).status !== "question") return false;
    await revealRoom({ db: tx }, fresh);
    return true;
  });
}

/**
 * The room is over: a trial room stays only a few minutes, so the players still read the last screen and their own result, then the sweep deletes it (design module14 8a); any other stays for the history. Returns the state the host last saw.
 * The business event "phòng kết thúc" goes through the outbox (design module14 11), for a room that ended (not a cancelled or a trial one).
 */
async function finish(ctx: Ctx, room: RoomRow, status: "ended" | "cancelled"): Promise<{ state: PublicState; host: HostExtras }> {
  const next = await move(ctx, room, { status, ended_at: new Date() });
  const view = await hostView(ctx, next);
  if (!room.trial && status === "ended") await ctx.emit("game.room.ended", { aggregateType: "game_room", aggregateId: room.id, payload: { room_id: room.id, form_id: room.formId, host_id: room.hostId, players: view.state.player_count, questions: room.questions.length } });
  return view;
}

const pinOf = (): string => String(randomInt(100_000, 1_000_000));

// ---------------------------------------------------------------------------------------------
// operations
// ---------------------------------------------------------------------------------------------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^[0-9+().\s-]{6,20}$/;

/**
 * What a person typed in the boxes of the door of a public game (design module14 14.1): only the boxes the game asks for, trimmed, the required ones
 * present, the email only checked for its shape (no code is sent). A signed-in person's name and email fill an empty box of their own.
 */
function cleanInfo(fields: GameField[], raw: Record<string, string> | undefined, account: { full_name: string; email: string } | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    let v = (raw?.[f.key] ?? "").replace(/\s+/g, " ").trim();
    if (!v && account) v = f.key === "full_name" ? account.full_name : f.key === "email" ? account.email : "";
    const bad = (message: string, reason: string) => new AppError("validation_error", message, { reason, field: f.key });
    if (!v) {
      if (f.required) throw bad(`Điền ${f.label}.`, "field_required");
      continue;
    }
    if (v.length > GAME_FIELD_VALUE_MAX) throw bad(`${f.label} tối đa ${GAME_FIELD_VALUE_MAX} ký tự.`, "field_invalid");
    if (f.key === "email" && !EMAIL_RE.test(v)) throw bad("Email chưa đúng dạng.", "field_invalid");
    if (f.key === "phone" && !PHONE_RE.test(v)) throw bad("Số điện thoại chưa đúng.", "field_invalid");
    out[f.key] = v;
  }
  return out;
}

/** The most people a room takes (design module14 14.4). */
export const ROOM_PLAYERS_MAX = 300;

export function roomOperations(cfg: Pick<Config, "AUTH_SECRET">) {
  return [
  defineQuery({
    name: "game.game.list",
    summary: "Game của tôi và game được chia sẻ quyền sửa (form loại game): tên, số câu, phiên bản đã phát hành, phòng đang mở, vai trò (chủ hoặc đồng tổ chức), ảnh bìa (ảnh của câu đầu có ảnh) và lần mở phòng gần nhất (không tính chơi thử).",
    ...HOST,
    aiAllowed: true,
    list: true,
    input: z.object({}),
    output: z.object({ id: Id, name: z.string(), question_count: z.number().int(), published_version: z.number().int(), has_unpublished: z.boolean(), live_room_id: Id.nullable(), updated_at: z.string(), role: z.enum(["owner", "editor"]), owner_name: z.string(), cover_image: Id.nullable(), last_played_at: z.string().nullable(), theme: z.string() }),
    http: { method: "GET", path: "/game/games" },
    handler: async (ctx) => {
      const r = await ctx.db.execute(sql`/*scope:system*/ SELECT f.id, f.name, f.published_version, f.updated_at, f.draft, f.owner_id, (SELECT u.full_name FROM users u WHERE u.id = f.owner_id) AS owner_name,
          (SELECT v.config FROM form_versions v WHERE v.form_id = f.id AND v.version = f.published_version) AS published,
          (SELECT g.id FROM game_rooms g WHERE g.form_id = f.id AND g.host_id = ${ctx.actor.userId}::uuid AND g.status NOT IN ('ended', 'cancelled') AND NOT g.trial ORDER BY g.created_at DESC LIMIT 1) AS live_room_id,
          (SELECT max(g.created_at) FROM game_rooms g WHERE g.form_id = f.id AND NOT g.trial AND g.status <> 'cancelled') AS last_played_at
        FROM forms f WHERE f.kind = 'game' AND (f.owner_id = ${ctx.actor.userId}::uuid OR EXISTS (SELECT 1 FROM form_editors e WHERE e.form_id = f.id AND e.user_id = ${ctx.actor.userId}::uuid)) AND f.deleted_at IS NULL ORDER BY f.updated_at DESC, f.id`);
      const items = (r.rows as Raw[]).map((x) => {
        const draft = x.draft as { blocks?: { type?: string; image?: unknown }[] };
        const cover = (draft.blocks ?? []).find((b) => b.type === "question" && typeof b.image === "string" && b.image !== "")?.image as string | undefined;
        const played = x.last_played_at as Date | string | null;
        const published = x.published as unknown;
        return {
          id: x.id as string,
          name: x.name as string,
          question_count: (draft.blocks ?? []).filter((b) => b.type === "question").length,
          published_version: x.published_version as number,
          has_unpublished: (x.published_version as number) === 0 || JSON.stringify(published) !== JSON.stringify(x.draft),
          live_room_id: (x.live_room_id as string | null) ?? null,
          updated_at: x.updated_at instanceof Date ? x.updated_at.toISOString() : String(x.updated_at),
          role: x.owner_id === ctx.actor.userId ? ("owner" as const) : ("editor" as const),
          owner_name: (x.owner_name as string | null) ?? "",
          cover_image: cover ?? null,
          last_played_at: played ? (played instanceof Date ? played.toISOString() : String(played)) : null,
          theme: gameSettingsOf(x.draft as Parameters<typeof gameSettingsOf>[0]).theme,
        };
      });
      return { items, nextCursor: null, total: items.length };
    },
  }),

  defineCommand({
    name: "game.game.create",
    summary: "Tạo game mới (form loại game, chưa có câu hỏi). Soạn bằng form.form.save_draft, phát hành bằng form.form.publish.",
    ...HOST,
    aiAllowed: true,
    input: z.object({ name: z.string().trim().min(1).max(200) }),
    output: z.object({ id: Id, name: z.string() }),
    http: { method: "POST", path: "/game/games", status: 201 },
    handler: async (ctx, i) => {
      const id = await createFormIn(ctx, { name: i.name, kind: "game" }, emptyConfig(i.name));
      return { id, name: i.name };
    },
  }),

  defineCommand({
    name: "game.room.open",
    summary: "Mở phòng từ game đã phát hành: sinh mã PIN 6 số, chụp câu hỏi và đáp án. `trial` = chơi thử, ai có PIN cũng vào được như phòng thật (phòng chơi thử theo cài đặt Nội bộ hoặc Công khai của game); không vào lịch sử, không ghi Datahub, bị xoá sau khi kết thúc.",
    ...HOST,
    input: z.object({ form_id: Id, trial: z.boolean().optional() }),
    output: StateOut,
    http: { method: "POST", path: "/game/rooms", status: 201 },
    handler: async (ctx, i) => {
      const f = await loadFormRow(ctx.db, sql`id = ${i.form_id}::uuid`);
      if (!f || f.kind !== "game" || !(f.ownerId === ctx.actor.userId || (await canEditForm(ctx.db, f.id, ctx.actor.userId)))) throw new AppError("not_found", "Không tìm thấy game.");
      const cfg = f.publishedVersion > 0 ? await versionConfig(ctx.db, f.id, f.publishedVersion) : null;
      if (!cfg) throw new AppError("conflict", "Game chưa phát hành.", { reason: "not_published" });
      const live = (await ctx.db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM game_rooms WHERE host_id = ${ctx.actor.userId}::uuid AND status NOT IN ('ended', 'cancelled')`)).rows[0] as { n: number };
      if (live.n >= LIVE_ROOMS_PER_HOST) throw new AppError("conflict", `Đang có ${LIVE_ROOMS_PER_HOST} phòng chưa kết thúc. Kết thúc bớt phòng cũ trước khi mở phòng mới.`, { reason: "too_many_rooms" });
      const questions = gameQuestions(cfg).map(snapshot);
      const settings = gameSettingsOf(cfg);
      for (let n = 0; n < 20; n++) {
        const r = await ctx.db.execute(sql`/*scope:system*/ INSERT INTO game_rooms (id, form_id, form_version, host_id, pin, questions, settings, trial)
          VALUES (${newId()}::uuid, ${f.id}::uuid, ${f.publishedVersion}::int, ${ctx.actor.userId}::uuid, ${pinOf()}, ${JSON.stringify(questions)}::jsonb, ${JSON.stringify(settings)}::jsonb, ${!!i.trial})
          ON CONFLICT DO NOTHING RETURNING *`);
        if (!r.rows[0]) continue;
        const room = roomFromDb(r.rows[0] as Raw);
        ctx.audit({ type: "game_room", id: room.id, details: { form_id: f.id, form_version: f.publishedVersion, trial: room.trial, questions: questions.length } });
        return hostView(ctx, room);
      }
      throw new AppError("conflict", "Không tạo được mã PIN. Thử lại sau.", { reason: "pin_exhausted" });
    },
  }),

  defineQuery({
    name: "game.room.lookup",
    summary: "Tra mã PIN trước khi vào: phòng nội bộ hay công khai, cần đăng nhập không, các ô thông tin phải điền. Không cần đăng nhập.",
    description: "Phòng nội bộ mà chưa đăng nhập chỉ trả `login_required: true`: không tên game, không câu hỏi. Chỉ mã PIN không có phòng tính là một lần nhập sai: chưa đăng nhập 150 lần trong 10 phút mỗi IP, đã đăng nhập 30 lần trong 10 phút mỗi tài khoản thì bị chặn (`rate_limited`, `reason: pin_rate`). Người đã vào phòng này (cùng trình duyệt) nhận thêm `room_id` và `nickname` để vào lại thẳng.",
    permission: null,
    aiAllowed: false,
    input: z.object({ pin: z.string().trim().regex(/^\d{6}$/, "Mã PIN gồm 6 chữ số.") }),
    output: z.object({
      access: z.enum(["internal", "public"]),
      login_required: z.boolean(),
      trial: z.boolean(),
      locked: z.boolean(),
      fields: z.array(z.object({ key: z.string(), label: z.string(), required: z.boolean() })),
      room_id: Id.nullable(),
      nickname: z.string().nullable(),
    }),
    http: { method: "GET", path: "/game/rooms/lookup" },
    handler: async (ctx, i) => {
      const ip = ctx.client?.ip ?? null;
      assertPinAllowed(ip, ctx.actor?.userId ?? null);
      if (ctx.actor) assertPlayChannel(ctx.actor);
      const room = await loadRoom(ctx.db, sql`pin = ${i.pin} AND status NOT IN ('ended', 'cancelled')`);
      if (!room) {
        recordPinMiss(ip, ctx.actor?.userId ?? null);
        throw new AppError("not_found", "Không có phòng nào với mã PIN này.");
      }
      const open = room.settings.access === "public";
      if (!open && !ctx.actor) {
        return { access: "internal" as const, login_required: true, trial: false, locked: false, fields: [], room_id: null, nickname: null };
      }
      const me = await findPlayer(ctx, room);
      return {
        access: room.settings.access,
        login_required: false,
        trial: room.trial,
        locked: room.lockJoin,
        fields: room.settings.fields.map((f) => ({ key: f.key, label: f.label, required: f.required })),
        room_id: me && !me.kicked ? room.id : null,
        nickname: me && !me.kicked ? me.nickname : null,
      };
    },
  }),

  defineCommand({
    name: "game.room.join",
    summary: "Vào phòng bằng mã PIN và biệt danh (1-20 ký tự, không trùng người khác trong phòng). Phòng công khai: không cần đăng nhập, điền thêm các ô thông tin của game. Vào lại phòng đã vào thì giữ biệt danh cũ.",
    description: "Phòng nội bộ cần đăng nhập SoE Hub (kể cả Guest): chưa đăng nhập thì trả `unauthenticated` với `reason: login_required`. Người chưa đăng nhập vào phòng công khai nhận một cookie httpOnly riêng của phòng đó (`soe_play_*`) và `csrf`: mọi lệnh ghi sau đó (trả lời) phải gửi `csrf` trong header `X-CSRF-Token`. Chỉ mã PIN sai tính vào giới hạn: chưa đăng nhập 150 lần trong 10 phút mỗi IP, đã đăng nhập 30 lần mỗi tài khoản; người vào đúng không bị đếm. Tối đa 300 người một phòng. Không qua token, kết nối AI hay automation.",
    permission: null,
    aiAllowed: false,
    audit: "none",
    input: z.object({
      pin: z.string().trim().regex(/^\d{6}$/, "Mã PIN gồm 6 chữ số."),
      nickname: z.string().normalize("NFC").trim().min(1).max(20),
      info: z.record(z.string().max(30), z.string().max(500)).refine((o) => Object.keys(o).length <= 10, "Quá nhiều ô.").optional(),
    }),
    output: z.object({ room_id: Id, nickname: z.string(), player_id: Id, anonymous: z.boolean(), csrf: z.string().nullable(), state: z.unknown() }),
    http: {
      method: "POST",
      path: "/game/rooms/join",
      respond: (r: unknown, res) => {
        const { token, ...data } = r as { token?: string | null; room_id: string };
        if (token) res.setCookie(playCookieName(data.room_id), token, { httpOnly: true, maxAgeSeconds: PLAY_COOKIE_SECONDS });
        return data;
      },
    },
    handler: async (ctx, i) => {
      const ip = ctx.client?.ip ?? null;
      assertPinAllowed(ip, ctx.actor?.userId ?? null);
      if (ctx.actor) assertPlayChannel(ctx.actor);
      const found = await loadRoom(ctx.db, sql`pin = ${i.pin} AND status NOT IN ('ended', 'cancelled')`);
      // A trial room is joined like a real one (design module14 8a, Dương 18/12).
      if (!found) {
        recordPinMiss(ip, ctx.actor?.userId ?? null);
        throw new AppError("not_found", "Không có phòng nào với mã PIN này.");
      }
      const open = found.settings.access === "public";
      if (!open && !ctx.actor) {
        throw new AppError("unauthenticated", "Phòng này cần đăng nhập SoE Hub.", { reason: "login_required" });
      }
      const out = async (room: RoomRow, p: { id: string; nickname: string; anonymous: boolean; token: string | null }, token: string | null) => ({
        room_id: room.id,
        nickname: p.nickname,
        player_id: p.id,
        anonymous: p.anonymous,
        csrf: p.anonymous && p.token ? csrfOfToken(cfg.AUTH_SECRET, p.token) : null,
        token,
        state: await publicState(ctx.db, room),
      });
      const me = await findPlayer(ctx, found);
      if (me?.kicked) throw new AppError("forbidden", "Bạn đã được mời ra khỏi phòng này.", { reason: "kicked" });
      if (me) return out(found, me, null);
      if (ctx.actor && found.hostId === ctx.actor.userId && !found.trial) throw new AppError("conflict", "Bạn đang dẫn phòng này, không vào chơi được.", { reason: "is_host" });
      // Joins of one room go one at a time: the cap of people and the unique nickname are checked against a room nobody else is joining.
      const room = (await loadRoom(ctx.db, sql`id = ${found.id}::uuid`, { lock: true }))!;
      if (!isLive(room.status)) throw new AppError("not_found", "Không có phòng nào với mã PIN này.");
      if (room.lockJoin) throw new AppError("conflict", "Phòng đã khoá, không vào thêm được.", { reason: "locked" });
      const n0 = ((await ctx.db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM game_players WHERE room_id = ${room.id}::uuid AND NOT kicked`)).rows[0] as { n: number }).n;
      if (n0 >= ROOM_PLAYERS_MAX) throw new AppError("conflict", `Phòng đã đủ ${ROOM_PLAYERS_MAX} người.`, { reason: "room_full" });
      let account: { full_name: string; email: string } | null = null;
      if (ctx.actor) account = ((await ctx.db.execute(sql`/*scope:system*/ SELECT full_name, email FROM users WHERE id = ${ctx.actor.userId}::uuid`)).rows[0] as { full_name: string; email: string } | undefined) ?? null;
      const info = cleanInfo(room.settings.fields, i.info, account);
      const token = ctx.actor ? null : newPlayToken();
      const ins = await ctx.db.execute(sql`/*scope:system*/ INSERT INTO game_players (id, room_id, user_id, token_hash, nickname, info)
        VALUES (${newId()}::uuid, ${room.id}::uuid, ${ctx.actor?.userId ?? null}::uuid, ${token ? hashPlayToken(token) : null}, ${i.nickname}, ${JSON.stringify(info)}::jsonb) ON CONFLICT DO NOTHING RETURNING id`);
      if (!ins.rows[0]) {
        // The same signed-in person in two tabs at once is read back as itself; anything else means the nickname is somebody else's.
        const again = ctx.actor ? await findPlayer(ctx, room) : null;
        if (!again) throw new AppError("conflict", "Biệt danh này đã có người dùng trong phòng.", { reason: "nickname_taken" });
        return out(room, again, null);
      }
      const id = (ins.rows[0] as { id: string }).id;
      await notifyRoom(ctx.db, { room_id: room.id, seq: room.seq, kind: "players", audience: "host", data: { count: n0 + 1, nickname: i.nickname, player_id: id } });
      return out(room, { id, nickname: i.nickname, anonymous: !ctx.actor, token }, token);
    },
  }),

  defineQuery({
    name: "game.room.state",
    summary: "Trạng thái công khai của phòng (host và người chơi, có tài khoản hay không). Không có đáp án khi câu còn mở. Host nhận thêm danh sách người chơi và số người đã trả lời. Dùng khi mở lại trang hoặc nối lại luồng.",
    description: "Người chưa đăng nhập dùng cookie của phòng (`soe_play_*`); cookie của phòng khác hoặc không có cookie thì `not_found`. `you` là người đang gọi (null với host chưa vào chơi).",
    permission: null,
    aiAllowed: false,
    input: RoomId,
    output: StateOut.extend({ you: z.object({ player_id: Id, nickname: z.string(), anonymous: z.boolean(), csrf: z.string().nullable() }).nullable() }),
    http: { method: "GET", path: "/game/rooms/:room_id/state" },
    handler: async (ctx, i) => {
      const room = await loadRoom(ctx.db, sql`id = ${i.room_id}::uuid`);
      if (!room) throw new AppError("not_found", "Không tìm thấy phòng.");
      const seat = await seatIn({ ...ctx, secret: cfg.AUTH_SECRET }, room);
      const you = seat.player ? { player_id: seat.player.id, nickname: seat.player.nickname, anonymous: seat.player.anonymous, csrf: seat.player.anonymous && seat.player.token ? csrfOfToken(cfg.AUTH_SECRET, seat.player.token) : null } : null;
      return seat.role === "host" ? { ...(await hostView(ctx, room)), you } : { state: await publicState(ctx.db, room), you };
    },
  }),

  defineCommand({
    name: "game.room.start",
    summary: "Từ sảnh sang câu 1 (cần ít nhất một người chơi).",
    ...HOST,
    input: RoomId.extend({ seq: Seq }),
    output: StateOut,
    http: { method: "POST", path: "/game/rooms/:room_id/start" },
    handler: async (ctx, i) => {
      const room = await hostRoom(ctx, i.room_id, i.seq);
      if (room.status !== "lobby") throw new AppError("conflict", "Phòng đã bắt đầu.", { reason: "bad_status" });
      if (room.questions.length === 0) throw new AppError("conflict", "Game không có câu hỏi.", { reason: "no_questions" });
      const n = ((await ctx.db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM game_players WHERE room_id = ${room.id}::uuid AND NOT kicked`)).rows[0] as { n: number }).n;
      if (n === 0) throw new AppError("conflict", "Chưa có người chơi nào trong phòng.", { reason: "no_players" });
      ctx.audit({ type: "game_room", id: room.id, details: { players: n } });
      return hostView(ctx, await move(ctx, room, introPatch(room, 0, Date.now())));
    },
  }),

  defineCommand({
    name: "game.room.reveal",
    summary: "Đóng câu đang hỏi, chấm và công bố đáp án. Gọi được khi các nút trả lời đã mở (cả khi chưa hết giờ).",
    ...HOST,
    audit: "none",
    input: RoomId.extend({ seq: Seq }),
    output: StateOut,
    http: { method: "POST", path: "/game/rooms/:room_id/reveal" },
    handler: async (ctx, i) => {
      const room = await hostRoom(ctx, i.room_id, i.seq);
      if (effective(room, Date.now()).status !== "question") throw new AppError("conflict", "Chưa có câu nào đang mở để công bố.", { reason: "bad_status" });
      return hostView(ctx, await revealRoom(ctx, room));
    },
  }),

  defineCommand({
    name: "game.room.next",
    summary: "Đi tiếp: từ công bố sang bảng xếp hạng; từ bảng xếp hạng sang câu sau, hoặc kết thúc sau câu cuối.",
    ...HOST,
    emits: [ROOM_ENDED],
    audit: "none",
    input: RoomId.extend({ seq: Seq }),
    output: StateOut,
    http: { method: "POST", path: "/game/rooms/:room_id/next" },
    handler: async (ctx, i) => {
      const room = await hostRoom(ctx, i.room_id, i.seq);
      if (room.status === "reveal") return hostView(ctx, await move(ctx, room, { status: "leaderboard" }));
      if (room.status !== "leaderboard") throw new AppError("conflict", "Chưa đi tiếp được từ trạng thái này.", { reason: "bad_status" });
      if (room.currentIndex + 1 < room.questions.length) return hostView(ctx, await move(ctx, room, introPatch(room, room.currentIndex + 1, Date.now())));
      ctx.audit({ type: "game_room", id: room.id, details: { finished: true } });
      return finish(ctx, room, "ended");
    },
  }),

  defineCommand({
    name: "game.room.skip",
    summary: "Bỏ câu đang hỏi: không tính điểm, sang bảng xếp hạng.",
    ...HOST,
    input: RoomId.extend({ seq: Seq }),
    output: StateOut,
    http: { method: "POST", path: "/game/rooms/:room_id/skip" },
    handler: async (ctx, i) => {
      const room = await hostRoom(ctx, i.room_id, i.seq);
      if (room.status !== "intro" && room.status !== "question") throw new AppError("conflict", "Chưa có câu nào đang hỏi để bỏ.", { reason: "bad_status" });
      ctx.audit({ type: "game_room", id: room.id, details: { skipped_index: room.currentIndex } });
      return hostView(ctx, await move(ctx, room, { status: "leaderboard", skipped: [...room.skipped, room.currentIndex], deadline: new Date(Math.min(room.deadline?.getTime() ?? Infinity, Date.now())) }));
    },
  }),

  defineCommand({
    name: "game.room.lock",
    summary: "Khoá hoặc mở cửa vào phòng. Người đã vào vẫn vào lại được.",
    ...HOST,
    input: RoomId.extend({ locked: z.boolean(), seq: Seq.optional() }),
    output: StateOut,
    http: { method: "POST", path: "/game/rooms/:room_id/lock" },
    handler: async (ctx, i) => {
      const room = await hostRoom(ctx, i.room_id, i.seq);
      ctx.audit({ type: "game_room", id: room.id, details: { locked: i.locked } });
      return hostView(ctx, room.lockJoin === i.locked ? room : await move(ctx, room, { lock_join: i.locked }));
    },
  }),

  defineCommand({
    name: "game.room.kick",
    summary: "Mời một người chơi ra khỏi phòng. Người đó không vào lại được phòng này.",
    ...HOST,
    input: RoomId.extend({ player_id: Id.optional(), user_id: Id.optional(), seq: Seq.optional() }).refine((x) => !!x.player_id || !!x.user_id, "Cần player_id."),
    output: StateOut,
    http: { method: "POST", path: "/game/rooms/:room_id/kick" },
    handler: async (ctx, i) => {
      const room = await hostRoom(ctx, i.room_id, i.seq);
      const r = await ctx.db.execute(sql`/*scope:system*/ UPDATE game_players SET kicked = true WHERE room_id = ${room.id}::uuid AND ${i.player_id ? sql`id = ${i.player_id}::uuid` : sql`user_id = ${i.user_id}::uuid`} RETURNING id, nickname`);
      if (!r.rows[0]) throw new AppError("not_found", "Người này không ở trong phòng.");
      ctx.audit({ type: "game_room", id: room.id, details: { kicked_player_id: (r.rows[0] as { id: string }).id, nickname: (r.rows[0] as { nickname: string }).nickname } });
      await notifyRoom(ctx.db, { room_id: room.id, seq: room.seq, kind: "kick", audience: "all", data: { player_id: (r.rows[0] as { id: string }).id } });
      // Sending out the last one who had not answered completes the question: after the commit, count again.
      ctx.afterCommit(async () => void (await settleAnswers(ctx.outside, room.id, room.currentIndex)));
      return hostView(ctx, room);
    },
  }),

  defineCommand({
    name: "game.room.end",
    summary: "Kết thúc phòng sớm (câu còn lại không tính) hoặc huỷ (`cancel`). Phòng chơi thử bị xoá ngay.",
    ...HOST,
    emits: [ROOM_ENDED],
    input: RoomId.extend({ cancel: z.boolean().optional(), seq: Seq }),
    output: StateOut,
    http: { method: "POST", path: "/game/rooms/:room_id/end" },
    handler: async (ctx, i) => {
      const room = await hostRoom(ctx, i.room_id, i.seq);
      ctx.audit({ type: "game_room", id: room.id, details: { cancel: !!i.cancel, at_question: room.currentIndex } });
      return finish(ctx, room, i.cancel ? "cancelled" : "ended");
    },
  }),
  ];
}

/** One question of the published game as the room keeps it (defaults filled in). */
function snapshot(q: Question): SnapQuestion {
  const kind = gameKindOf(q);
  const answer = q.answer === undefined || q.answer === null ? null : (q.answer as string | string[]);
  return {
    id: q.id,
    kind,
    input: q.input as SnapQuestion["input"],
    label: q.label,
    options: q.input === "text" ? [] : (q.options ?? []).map((o) => ({ id: o.id!, label: o.label })),
    answer,
    time_limit: q.time_limit ?? GAME_DEFAULTS.time_limit,
    points_mode: (kind === "poll" ? 0 : (q.points_mode ?? GAME_DEFAULTS.points_mode)),
    image: q.image ?? null,
  };
}

