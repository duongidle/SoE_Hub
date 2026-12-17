import { randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { newId } from "@soe/db";
import { defineCommand, defineQuery } from "../../core/registry";
import type { HandlerCtx } from "../../core/types";
import { GAME_DEFAULTS, emptyConfig, gameKindOf, gameQuestions, gameSettingsOf, type Question } from "../form/config";
import { createFormIn } from "../form/ops";
import { canEditForm } from "../form/editors";
import { Id, loadFormRow, versionConfig } from "../form/shared";
import { scoreQuestion } from "./scoring";
import {
  INTRO_MS, LIVE_ROOMS_PER_HOST, effective, hostExtras, isLive, loadRoom, notifyRoom, publicState, roomFromDb, type HostExtras, type PublicState, type RoomRow, type SnapQuestion,
} from "./state";

type Ctx = HandlerCtx;
type Raw = Record<string, unknown>;

const PLAY = { permission: "game:room:play" as const, aiAllowed: false };
const HOST = { permission: "form:form:create" as const, aiAllowed: false };
const RoomId = z.object({ room_id: Id });
export const ROOM_ENDED = "game.room.ended";
const Seq = z.number().int().min(0);

export const StateOut = z.object({ state: z.unknown(), host: z.unknown().optional() });

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------

/** The room as the HOST sees it: the public state plus the people and the number of answers. */
async function hostView(ctx: Ctx, room: RoomRow): Promise<{ state: PublicState; host: HostExtras }> {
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
 * The room is over: a trial room is deleted at once (design module14 8a), any other stays for the history. Returns the state the host last saw.
 * The business event "phòng kết thúc" goes through the outbox (design module14 11), for a room that ended (not a cancelled or a trial one).
 */
async function finish(ctx: Ctx, room: RoomRow, status: "ended" | "cancelled"): Promise<{ state: PublicState; host: HostExtras }> {
  const next = await move(ctx, room, { status, ended_at: new Date() });
  const view = await hostView(ctx, next);
  if (room.trial) await ctx.db.execute(sql`/*scope:system*/ DELETE FROM game_rooms WHERE id = ${room.id}::uuid`);
  else if (status === "ended") await ctx.emit("game.room.ended", { aggregateType: "game_room", aggregateId: room.id, payload: { room_id: room.id, form_id: room.formId, host_id: room.hostId, players: view.state.player_count, questions: room.questions.length } });
  return view;
}

const pinOf = (): string => String(randomInt(100_000, 1_000_000));

/**
 * Who may read a room, and as what: the host, a player who was not sent out, or a person of the game's organisers (its owner and co-organisers,
 * design module14 8a) who is not playing: they see and run the room as the host does. A co-organiser who joined the room as a player plays.
 */
export async function roleIn(ctx: { db: Ctx["db"] }, room: RoomRow, userId: string): Promise<"host" | "player"> {
  if (room.hostId === userId) return "host";
  const p = await ctx.db.execute(sql`/*scope:system*/ SELECT kicked FROM game_players WHERE room_id = ${room.id}::uuid AND user_id = ${userId}::uuid`);
  const row = p.rows[0] as { kicked: boolean } | undefined;
  if (row?.kicked) throw new AppError("forbidden", "Bạn đã được mời ra khỏi phòng.", { reason: "kicked" });
  if (row) return "player";
  if (await canEditForm(ctx.db, room.formId, userId)) return "host";
  throw new AppError("forbidden", "Bạn chưa vào phòng này.");
}

/** Does this person run the room (the host, or an organiser of the game who is not a player of it)? */
export async function isRoomHost(db: Ctx["db"], room: RoomRow, userId: string): Promise<boolean> {
  try {
    return (await roleIn({ db }, room, userId)) === "host";
  } catch {
    return false;
  }
}

/** The host or an organiser of the game: who may read the results, the history and the pictures of a room, and write the results out. */
export async function manages(db: Ctx["db"], room: RoomRow, userId: string): Promise<boolean> {
  return room.hostId === userId || (await canEditForm(db, room.formId, userId));
}

// ---------------------------------------------------------------------------------------------
// operations
// ---------------------------------------------------------------------------------------------

export const roomOperations = [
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
    summary: "Mở phòng từ game đã phát hành: sinh mã PIN 6 số, chụp câu hỏi và đáp án. `trial` = chơi thử, chỉ chủ game vào được và phòng bị xoá khi kết thúc.",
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

  defineCommand({
    name: "game.room.join",
    summary: "Vào phòng bằng mã PIN và biệt danh (1-20 ký tự, không trùng người khác trong phòng). Vào lại phòng đã vào thì giữ biệt danh cũ. Guest không vào được.",
    ...PLAY,
    audit: "none",
    input: z.object({ pin: z.string().trim().regex(/^\d{6}$/, "Mã PIN gồm 6 chữ số."), nickname: z.string().normalize("NFC").trim().min(1).max(20) }),
    output: z.object({ room_id: Id, nickname: z.string(), state: z.unknown() }),
    http: { method: "POST", path: "/game/rooms/join" },
    handler: async (ctx, i) => {
      const room = await loadRoom(ctx.db, sql`pin = ${i.pin} AND status NOT IN ('ended', 'cancelled')`);
      // A trial room answers "not found" to everybody but its host: nobody learns it exists.
      if (!room || (room.trial && room.hostId !== ctx.actor.userId && !(await canEditForm(ctx.db, room.formId, ctx.actor.userId)))) throw new AppError("not_found", "Không có phòng nào với mã PIN này.");
      if (room.hostId === ctx.actor.userId && !room.trial) throw new AppError("conflict", "Bạn đang dẫn phòng này, không vào chơi được.", { reason: "is_host" });
      const me = (await ctx.db.execute(sql`/*scope:system*/ SELECT nickname, kicked FROM game_players WHERE room_id = ${room.id}::uuid AND user_id = ${ctx.actor.userId}::uuid`)).rows[0] as { nickname: string; kicked: boolean } | undefined;
      if (me?.kicked) throw new AppError("forbidden", "Bạn đã được mời ra khỏi phòng này.", { reason: "kicked" });
      if (me) return { room_id: room.id, nickname: me.nickname, state: await publicState(ctx.db, room) };
      if (room.lockJoin) throw new AppError("conflict", "Phòng đã khoá, không vào thêm được.", { reason: "locked" });
      const ins = await ctx.db.execute(sql`/*scope:system*/ INSERT INTO game_players (room_id, user_id, nickname) VALUES (${room.id}::uuid, ${ctx.actor.userId}::uuid, ${i.nickname}) ON CONFLICT DO NOTHING RETURNING nickname`);
      if (!ins.rows[0]) {
        // Either a parallel join of the same person (fine: read it back) or the nickname belongs to somebody else.
        const again = (await ctx.db.execute(sql`/*scope:system*/ SELECT nickname FROM game_players WHERE room_id = ${room.id}::uuid AND user_id = ${ctx.actor.userId}::uuid`)).rows[0] as { nickname: string } | undefined;
        if (!again) throw new AppError("conflict", "Biệt danh này đã có người dùng trong phòng.", { reason: "nickname_taken" });
        return { room_id: room.id, nickname: again.nickname, state: await publicState(ctx.db, room) };
      }
      const count = ((await ctx.db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM game_players WHERE room_id = ${room.id}::uuid AND NOT kicked`)).rows[0] as { n: number }).n;
      await notifyRoom(ctx.db, { room_id: room.id, seq: room.seq, kind: "players", audience: "host", data: { count, nickname: i.nickname, user_id: ctx.actor.userId } });
      return { room_id: room.id, nickname: i.nickname, state: await publicState(ctx.db, room) };
    },
  }),

  defineQuery({
    name: "game.room.state",
    summary: "Trạng thái công khai của phòng (host và người chơi). Không có đáp án khi câu còn mở. Host nhận thêm danh sách người chơi và số người đã trả lời. Dùng khi mở lại trang hoặc nối lại luồng.",
    ...PLAY,
    input: RoomId,
    output: StateOut,
    http: { method: "GET", path: "/game/rooms/:room_id/state" },
    handler: async (ctx, i) => {
      const room = await loadRoom(ctx.db, sql`id = ${i.room_id}::uuid`);
      if (!room) throw new AppError("not_found", "Không tìm thấy phòng.");
      const role = await roleIn(ctx, room, ctx.actor.userId);
      return role === "host" ? hostView(ctx, room) : { state: await publicState(ctx.db, room) };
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
    input: RoomId.extend({ user_id: Id, seq: Seq.optional() }),
    output: StateOut,
    http: { method: "POST", path: "/game/rooms/:room_id/kick" },
    handler: async (ctx, i) => {
      const room = await hostRoom(ctx, i.room_id, i.seq);
      const r = await ctx.db.execute(sql`/*scope:system*/ UPDATE game_players SET kicked = true WHERE room_id = ${room.id}::uuid AND user_id = ${i.user_id}::uuid RETURNING nickname`);
      if (!r.rows[0]) throw new AppError("not_found", "Người này không ở trong phòng.");
      ctx.audit({ type: "game_room", id: room.id, details: { kicked_user_id: i.user_id, nickname: (r.rows[0] as { nickname: string }).nickname } });
      await notifyRoom(ctx.db, { room_id: room.id, seq: room.seq, kind: "kick", audience: "all", data: { user_id: i.user_id } });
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
    points_mode: (kind === "poll" ? 0 : (q.points_mode ?? GAME_DEFAULTS.points_mode)) as SnapQuestion["points_mode"],
    image: q.image ?? null,
  };
}

