import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import type { Executor } from "@soe/db";
import { defineCommand, defineQuery } from "../../core/registry";
import type { HandlerCtx } from "../../core/types";
import { GAME_MUSIC_SLOTS, gameQuestions, gameSettingsOf, type FormConfig } from "../form/config";
import { canEditForm } from "../form/editors";
import { loadFormRow } from "../form/shared";
import { Id } from "../form/shared";
import { assertFileDownload } from "../system/file-gate";
import type { Config } from "../../config";
import type { StorageDriver } from "../../storage/types";
import { effective, loadRoom, notifyRoom, type RoomRow, type SnapQuestion } from "./state";
import { revealRoom } from "./rooms";
import { isRoomHost, manages, seatIn } from "./identity";

type Ctx = HandlerCtx;
/** Open to a person with no account too (design module14 14.3): the caller is found by `seatIn`, never by the permission. */
const PLAY = { permission: null, aiAllowed: false };
const HOST = { permission: "form:form:create" as const };
const RoomId = z.object({ room_id: Id });
const iso = (v: unknown): string | null => (v ? (v instanceof Date ? v : new Date(String(v))).toISOString() : null);
export const ANSWER_TEXT_MAX = 100;

/** The shape of an answer to one question: an option id, option ids, or the typed text. Returns what is stored. */
function cleanAnswer(q: SnapQuestion, raw: string | string[]): string | string[] {
  const bad = (m: string) => new AppError("validation_error", m, { reason: "bad_answer" });
  const ids = new Set(q.options.map((o) => o.id));
  if (q.input === "single_select") {
    if (typeof raw !== "string" || !ids.has(raw)) throw bad("Đáp án không có trong câu hỏi.");
    return raw;
  }
  if (q.input === "multi_select") {
    const list = [...new Set(Array.isArray(raw) ? raw : [raw])];
    if (list.length === 0 || list.some((x) => !ids.has(x))) throw bad("Đáp án không có trong câu hỏi.");
    return list;
  }
  const text = (Array.isArray(raw) ? "" : raw).replace(/\s+/g, " ").trim();
  if (!text || text.length > ANSWER_TEXT_MAX) throw bad(`Đáp án gồm 1-${ANSWER_TEXT_MAX} ký tự.`);
  return text;
}

/** How many players (not sent out) answered the question, and how many there are. */
async function answerCount(db: Executor, roomId: string, index: number): Promise<{ answered: number; players: number }> {
  const r = await db.execute(sql`/*scope:system*/ SELECT
      (SELECT count(*)::int FROM game_answers a JOIN game_players p ON p.id = a.player_id WHERE a.room_id = ${roomId}::uuid AND a.question_index = ${index}::int AND NOT p.kicked) AS answered,
      (SELECT count(*)::int FROM game_players WHERE room_id = ${roomId}::uuid AND NOT kicked) AS players`);
  return r.rows[0] as { answered: number; players: number };
}

const LastOut = z.object({ question_index: z.number().int(), answered: z.boolean(), correct: z.boolean().nullable(), points: z.number().int() });

export function answerOperations(cfg: Config, storage: StorageDriver) {
  return [
    defineCommand({
      name: "game.answer.submit",
      summary: "Gửi câu trả lời cho câu đang mở: mã đáp án (một đáp án), danh sách mã (nhiều đáp án) hoặc chữ (gõ đáp án). Mỗi câu một lần. Không báo đúng sai trước khi công bố. Khi mọi người đã trả lời thì phòng tự công bố.",
      description: "Chỉ trên web: không gửi được qua token, kết nối AI hay automation. Giờ trả lời tính theo đồng hồ máy chủ; nhận tới hết giờ cộng nửa giây. Không ghi nhật ký từng câu trả lời (thiết kế Module 14 mục 11).",
      ...PLAY,
      audit: "none",
      input: RoomId.extend({ question_index: z.number().int().min(0).max(99), answer: z.union([z.string().max(300), z.array(z.string().max(100)).max(6)]) }),
      output: z.object({ accepted: z.boolean(), already_answered: z.boolean(), revealed: z.boolean() }),
      http: { method: "POST", path: "/game/rooms/:room_id/answers" },
      handler: async (ctx, i) => {
        const room = await loadRoom(ctx.db, sql`id = ${i.room_id}::uuid`);
        if (!room) throw new AppError("not_found", "Không tìm thấy phòng.");
        if (ctx.actor && ctx.actor.via !== "web") throw new AppError("forbidden", "Chỉ trả lời được trên web, không qua token, kết nối AI hay automation.", { reason: "game_no_ai" });
        const player = (await seatIn({ ...ctx, secret: cfg.AUTH_SECRET }, room, { write: true })).player;
        if (!player) throw new AppError("forbidden", "Bạn chưa vào phòng này.");
        const now = Date.now();
        const eff = effective(room, now);
        const q = room.questions[i.question_index];
        if (!q || room.currentIndex !== i.question_index || eff.status !== "question" || eff.timeUp) throw new AppError("conflict", "Câu hỏi đã đóng.", { reason: "question_closed" });
        const answer = cleanAnswer(q, i.answer);
        const elapsed = Math.min(q.time_limit * 1000, Math.max(0, now - (room.answersOpenAt?.getTime() ?? now)));
        const ins = await ctx.db.execute(sql`/*scope:system*/ INSERT INTO game_answers (room_id, question_index, player_id, answer, received_at, elapsed_ms)
          VALUES (${room.id}::uuid, ${i.question_index}::int, ${player.id}::uuid, ${JSON.stringify(answer)}::jsonb, ${new Date(now)}, ${Math.round(elapsed)}::int) ON CONFLICT DO NOTHING RETURNING player_id`);
        if (ins.rows.length === 0) return { accepted: true, already_answered: true, revealed: false };
        const n = await answerCount(ctx.db, room.id, i.question_index);
        await notifyRoom(ctx.db, { room_id: room.id, seq: room.seq, kind: "answered", audience: "host", data: { answered: n.answered, players: n.players } });
        let revealed = false;
        if (n.answered >= n.players) {
          // Everybody answered: show the answer now. The room is locked and read again: a host who revealed a moment ago (or the next answer of this same instant) wins and this does nothing.
          const fresh = await loadRoom(ctx.db, sql`id = ${room.id}::uuid`, { lock: true });
          if (fresh && fresh.currentIndex === i.question_index && effective(fresh, Date.now()).status === "question") {
            await revealRoom(ctx, fresh);
            revealed = true;
          }
        }
        return { accepted: true, already_answered: false, revealed };
      },
    }),

    defineQuery({
      name: "game.player.me",
      summary: "Của tôi trong phòng: biệt danh, điểm, hạng, chuỗi đúng, kết quả câu vừa công bố (đúng hay sai, điểm cộng), người ngay trên tôi và khoảng cách điểm, và câu đang mở tôi đã trả lời chưa.",
      description: "Điện thoại gọi sau khi nhận tín hiệu công bố (rải ngẫu nhiên 0-300 ms). Kết quả câu vừa rồi chỉ có sau khi câu được công bố; câu bị bỏ qua và câu bình chọn không có đúng sai. Bằng điểm thì chung hạng.",
      ...PLAY,
      input: RoomId,
      output: z.object({
        nickname: z.string(),
        score: z.number().int(),
        rank: z.number().int(),
        players: z.number().int(),
        streak: z.number().int(),
        correct_count: z.number().int(),
        last: LastOut.nullable(),
        above: z.object({ nickname: z.string(), gap: z.number().int() }).nullable(),
        current: z.object({ question_index: z.number().int(), answered: z.boolean(), answer: z.unknown().nullable() }).nullable(),
        seq: z.number().int(),
      }),
      http: { method: "GET", path: "/game/rooms/:room_id/me" },
      handler: async (ctx, i) => {
        const room = await loadRoom(ctx.db, sql`id = ${i.room_id}::uuid`);
        if (!room) throw new AppError("not_found", "Không tìm thấy phòng.");
        const player = (await seatIn({ ...ctx, secret: cfg.AUTH_SECRET }, room)).player;
        if (!player) throw new AppError("forbidden", "Bạn chưa vào phòng này.");
        const me = (await ctx.db.execute(sql`/*scope:system*/ SELECT nickname, score, streak, correct_count FROM game_players WHERE id = ${player.id}::uuid`)).rows[0] as
          { nickname: string; score: number; streak: number; correct_count: number };
        const stat = (await ctx.db.execute(sql`/*scope:system*/ SELECT count(*) FILTER (WHERE score > ${me.score}::int)::int AS higher, count(*)::int AS total FROM game_players WHERE room_id = ${room.id}::uuid AND NOT kicked`)).rows[0] as { higher: number; total: number };
        const above = (await ctx.db.execute(sql`/*scope:system*/ SELECT nickname, score FROM game_players WHERE room_id = ${room.id}::uuid AND NOT kicked AND score > ${me.score}::int ORDER BY score, lower(nickname), id LIMIT 1`)).rows[0] as { nickname: string; score: number } | undefined;
        const { status } = effective(room, Date.now());
        const idx = room.currentIndex;
        const revealedIdx = status === "reveal" || status === "leaderboard" || status === "ended" ? idx : status === "intro" || status === "question" ? idx - 1 : -1;
        const mine = async (n: number) => (await ctx.db.execute(sql`/*scope:system*/ SELECT answer, correct, points FROM game_answers WHERE room_id = ${room.id}::uuid AND question_index = ${n}::int AND player_id = ${player.id}::uuid`)).rows[0] as { answer: unknown; correct: boolean | null; points: number } | undefined;
        let last: z.infer<typeof LastOut> | null = null;
        const lq = revealedIdx >= 0 ? room.questions[revealedIdx] : undefined;
        if (lq && !room.skipped.includes(revealedIdx)) {
          const a = await mine(revealedIdx);
          if (lq.answer === null) last = { question_index: revealedIdx, answered: !!a, correct: null, points: 0 };
          else if (a && a.correct !== null) last = { question_index: revealedIdx, answered: true, correct: a.correct, points: a.points };
          else if (!a) last = { question_index: revealedIdx, answered: false, correct: false, points: 0 };
        }
        let current: { question_index: number; answered: boolean; answer: unknown } | null = null;
        if ((status === "intro" || status === "question") && idx >= 0) {
          const a = await mine(idx);
          current = { question_index: idx, answered: !!a, answer: a ? a.answer : null };
        }
        return {
          nickname: me.nickname,
          score: me.score,
          rank: stat.higher + 1,
          players: stat.total,
          streak: me.streak,
          correct_count: me.correct_count,
          last,
          above: above ? { nickname: above.nickname, gap: above.score - me.score } : null,
          current,
          seq: room.seq,
        };
      },
    }),

    defineQuery({
      name: "game.room.results",
      summary: "Kết quả cả phòng: từng người (điểm, hạng, số câu đúng) và từng câu (bao nhiêu người trả lời, đúng, sai, chọn từng đáp án). Người dẫn phòng, chủ game và đồng tổ chức xem được.",
      description: "Tối đa 500 người xếp theo hạng, bằng điểm thì chung hạng. Số liệu câu chỉ tính câu đã công bố (không tính câu bỏ qua).",
      ...HOST,
      aiAllowed: true,
      menu: "gamification",
      input: RoomId,
      output: z.object({
        room: z.object({ id: Id, form_id: Id, pin: z.string(), status: z.string(), trial: z.boolean(), host_name: z.string(), created_at: z.string(), ended_at: z.string().nullable(), exported_at: z.string().nullable(), question_total: z.number().int() }),
        fields: z.array(z.object({ key: z.string(), label: z.string(), required: z.boolean() })),
        players: z.array(z.object({ player_id: Id, user_id: Id.nullable(), info: z.record(z.string(), z.string()), nickname: z.string(), full_name: z.string(), score: z.number().int(), rank: z.number().int(), correct_count: z.number().int(), answered_count: z.number().int(), kicked: z.boolean() })),
        questions: z.array(z.object({ index: z.number().int(), id: z.string(), label: z.string(), kind: z.string(), skipped: z.boolean(), answered: z.number().int(), right: z.number().int(), wrong: z.number().int(), counts: z.record(z.string(), z.number().int()), correct: z.unknown().nullable() })),
      }),
      http: { method: "GET", path: "/game/rooms/:room_id/results" },
      handler: async (ctx, i) => {
        const room = await loadRoom(ctx.db, sql`id = ${i.room_id}::uuid`);
        if (!room || !(await manages(ctx.db, room, ctx.actor.userId))) throw new AppError("not_found", "Không tìm thấy phòng.");
        // What a player typed at the door goes to a person on the web, never to a token or an AI connection (design module14 14.5).
        return resultsOf(ctx, room, ctx.actor.via === "web");
      },
    }),

    defineQuery({
      name: "game.room.history",
      summary: "Các phòng đã chơi của một game (không có phòng chơi thử), mới nhất trước: mã PIN, người dẫn, số người, trạng thái, đã ghi ra Datahub chưa. Chủ game và đồng tổ chức thấy mọi phòng; người khác chỉ thấy phòng mình dẫn.",
      description: "Phòng đã kết thúc giữ 60 ngày rồi bị xoá (kết quả đã ghi ra Datahub thì còn trong bảng).",
      ...HOST,
      aiAllowed: true,
      menu: "gamification",
      list: true,
      input: z.object({ form_id: Id }),
      output: z.object({ room_id: Id, pin: z.string(), status: z.string(), host_id: Id, host_name: z.string(), players: z.number().int(), created_at: z.string(), ended_at: z.string().nullable(), exported_at: z.string().nullable(), is_mine: z.boolean() }),
      http: { method: "GET", path: "/game/games/:form_id/rooms" },
      handler: async (ctx, i) => {
        const all = (await ctx.db.execute(sql`/*scope:system*/ SELECT 1 FROM forms f WHERE f.id = ${i.form_id}::uuid AND f.kind = 'game' AND f.deleted_at IS NULL
          AND (f.owner_id = ${ctx.actor.userId}::uuid OR EXISTS (SELECT 1 FROM form_editors e WHERE e.form_id = f.id AND e.user_id = ${ctx.actor.userId}::uuid))`)).rows.length > 0;
        const r = await ctx.db.execute(sql`/*scope:system*/ SELECT g.id, g.pin, g.status, g.host_id, u.full_name AS host_name, g.created_at, g.ended_at, g.exported_at,
            (SELECT count(*)::int FROM game_players p WHERE p.room_id = g.id AND NOT p.kicked) AS players
          FROM game_rooms g JOIN users u ON u.id = g.host_id
          WHERE g.form_id = ${i.form_id}::uuid AND NOT g.trial${all ? sql`` : sql` AND g.host_id = ${ctx.actor.userId}::uuid`} ORDER BY g.created_at DESC, g.id LIMIT 200`);
        const items = (r.rows as Record<string, unknown>[]).map((x) => ({
          room_id: x.id as string, pin: x.pin as string, status: x.status as string, host_id: x.host_id as string, host_name: x.host_name as string, players: x.players as number,
          created_at: iso(x.created_at)!, ended_at: iso(x.ended_at), exported_at: iso(x.exported_at), is_mine: x.host_id === ctx.actor.userId,
        }));
        return { items, nextCursor: null, total: items.length };
      },
    }),

    defineQuery({
      name: "game.game.file_url",
      summary: "Link tải có hạn của một tệp đang gắn vào game (ảnh câu hỏi hoặc tệp nhạc), cho chủ và đồng tổ chức dù ai tải lên. Tệp không gắn vào bản nháp của game thì không cấp.",
      description: "Trình soạn và danh sách game dùng lệnh này thay cho link tệp riêng của người tải. Không ghi nhật ký mỗi lần.",
      ...HOST,
      aiAllowed: false,
      audit: "none",
      input: z.object({ form_id: Id, file_id: Id }),
      output: z.object({ url: z.string(), expires_at: z.string() }),
      http: { method: "GET", path: "/game/games/:form_id/files/:file_id/download-url" },
      handler: async (ctx, i) => {
        const f = await loadFormRow(ctx.db, sql`id = ${i.form_id}::uuid`);
        if (!f || f.kind !== "game" || !(await canEditForm(ctx.db, f.id, ctx.actor.userId))) throw new AppError("not_found", "Không tìm thấy game.");
        const used = gameFileIds(f.draft);
        if (!used.has(i.file_id)) throw new AppError("not_found", "Không tìm thấy file.");
        const r = (await ctx.db.execute(sql`/*scope:system*/ SELECT storage_key, filename, content_type FROM files WHERE id = ${i.file_id}::uuid AND status = 'ready' AND deleted_at IS NULL`)).rows[0] as { storage_key: string; filename: string; content_type: string } | undefined;
        if (!r) throw new AppError("not_found", "Không tìm thấy file.");
        await assertFileDownload(ctx, i.file_id);
        const d = await storage.createDownloadUrl({ key: r.storage_key, filename: r.filename, contentType: r.content_type, ttlSeconds: cfg.DOWNLOAD_URL_TTL_SECONDS });
        return { url: d.url, expires_at: d.expiresAt.toISOString() };
      },
    }),

    defineQuery({
      name: "game.room.media",
      summary: "Link tải có hạn của ảnh một câu (câu đang hỏi hoặc câu kế tiếp). Chỉ host. Không có ảnh hoặc ảnh đã bị xoá thì `url` rỗng.",
      description: "Tín hiệu của phòng không mang ảnh; màn host gọi lệnh này khi vào phần giới thiệu câu. Không ghi nhật ký mỗi lần.",
      ...HOST,
      audit: "none",
      aiAllowed: false,
      input: RoomId.extend({ question_index: z.coerce.number().int().min(0).max(99).optional() }),
      output: z.object({ url: z.string().nullable(), expires_at: z.string().nullable() }),
      http: { method: "GET", path: "/game/rooms/:room_id/media" },
      handler: async (ctx, i) => {
        const room = await loadRoom(ctx.db, sql`id = ${i.room_id}::uuid`);
        if (!room || !(await isRoomHost(ctx.db, room, ctx.actor.userId))) throw new AppError("not_found", "Không tìm thấy phòng.");
        const idx = i.question_index ?? Math.max(0, room.currentIndex);
        if (idx > room.currentIndex + 1) throw new AppError("forbidden", "Chưa tới câu này.", { reason: "not_yet" });
        const q = room.questions[idx];
        if (!q?.image) return { url: null, expires_at: null };
        const f = (await ctx.db.execute(sql`/*scope:system*/ SELECT storage_key, filename, content_type FROM files WHERE id = ${q.image}::uuid AND status = 'ready' AND deleted_at IS NULL`)).rows[0] as { storage_key: string; filename: string; content_type: string } | undefined;
        if (!f) return { url: null, expires_at: null };
        await assertFileDownload(ctx, q.image);
        const d = await storage.createDownloadUrl({ key: f.storage_key, filename: f.filename, contentType: f.content_type, ttlSeconds: cfg.DOWNLOAD_URL_TTL_SECONDS });
        return { url: d.url, expires_at: d.expiresAt.toISOString() };
      },
    }),

    defineQuery({
      name: "game.room.audio",
      summary: "Nhạc nền của phòng (chụp lúc mở phòng): ba ô Sảnh chờ, Lúc trả lời câu hỏi, Bục vinh danh. Tệp có link tải có hạn, link nhạc và YouTube trả nguyên. Chỉ host.",
      description: "Màn host gọi lệnh này khi vào phòng và gọi lại khi link tệp sắp hết hạn hay phát lỗi. Ô trống là null. Không ghi nhật ký mỗi lần.",
      ...HOST,
      audit: "none",
      aiAllowed: false,
      input: RoomId,
      output: z.object({ theme: z.string(), slots: z.record(z.string(), z.unknown()), expires_at: z.string().nullable() }),
      http: { method: "GET", path: "/game/rooms/:room_id/audio" },
      handler: async (ctx, i) => {
        const room = await loadRoom(ctx.db, sql`id = ${i.room_id}::uuid`);
        if (!room || !(await isRoomHost(ctx.db, room, ctx.actor.userId))) throw new AppError("not_found", "Không tìm thấy phòng.");
        const slots: Record<string, unknown> = {};
        let expires: Date | null = null;
        for (const s of GAME_MUSIC_SLOTS) {
          const m = room.settings.music[s];
          if (!m) {
            slots[s] = null;
            continue;
          }
          if (m.kind !== "file") {
            slots[s] = m;
            continue;
          }
          const f = (await ctx.db.execute(sql`/*scope:system*/ SELECT storage_key, filename, content_type FROM files WHERE id = ${m.file_id}::uuid AND status = 'ready' AND deleted_at IS NULL`)).rows[0] as { storage_key: string; filename: string; content_type: string } | undefined;
          if (!f) {
            slots[s] = null;
            continue;
          }
          await assertFileDownload(ctx, m.file_id);
          const d = await storage.createDownloadUrl({ key: f.storage_key, filename: f.filename, contentType: f.content_type, ttlSeconds: cfg.DOWNLOAD_URL_TTL_SECONDS });
          slots[s] = { kind: "file", file_id: m.file_id, url: d.url };
          if (!expires || d.expiresAt < expires) expires = d.expiresAt;
        }
        return { theme: room.settings.theme, slots, expires_at: expires ? expires.toISOString() : null };
      },
    }),
  ];
}

/** The files a game draft points at: pictures of the questions and uploaded music. */
function gameFileIds(cfg: FormConfig): Set<string> {
  const ids = new Set<string>();
  for (const q of gameQuestions(cfg)) if (typeof q.image === "string" && q.image) ids.add(q.image);
  const music = gameSettingsOf(cfg).music;
  for (const s of GAME_MUSIC_SLOTS) {
    const m = music[s];
    if (m?.kind === "file") ids.add(m.file_id);
  }
  return ids;
}

export const RESULT_PLAYERS_MAX = 500;

/** The numbers of a whole room (one place: the screen and the export of the results both start from the database, not from each other). */
async function resultsOf(ctx: Pick<Ctx, "db">, room: RoomRow, withInfo: boolean) {
  const host = (await ctx.db.execute(sql`/*scope:system*/ SELECT full_name FROM users WHERE id = ${room.hostId}::uuid`)).rows[0] as { full_name: string };
  const pl = await ctx.db.execute(sql`/*scope:system*/ SELECT p.id AS player_id, p.user_id, p.nickname, coalesce(u.full_name, p.info->>'full_name', '') AS full_name, p.info, p.score, p.correct_count, p.kicked, rank() OVER (ORDER BY p.score DESC)::int AS rank,
      (SELECT count(*)::int FROM game_answers a WHERE a.player_id = p.id) AS answered_count
    FROM game_players p LEFT JOIN users u ON u.id = p.user_id WHERE p.room_id = ${room.id}::uuid AND NOT p.kicked ORDER BY p.score DESC, lower(p.nickname), p.id LIMIT ${RESULT_PLAYERS_MAX}`);
  const an = await ctx.db.execute(sql`/*scope:system*/ SELECT a.question_index, a.answer, a.correct FROM game_answers a JOIN game_players p ON p.id = a.player_id WHERE a.room_id = ${room.id}::uuid AND NOT p.kicked`);
  const rows = an.rows as { question_index: number; answer: unknown; correct: boolean | null }[];
  const questions = room.questions.map((q, index) => {
    const mine = rows.filter((x) => x.question_index === index);
    const counts: Record<string, number> = {};
    if (q.input !== "text") for (const o of q.options) counts[o.id] = 0;
    for (const a of mine) if (q.input !== "text") for (const v of Array.isArray(a.answer) ? a.answer : [a.answer]) if (typeof v === "string") counts[v] = (counts[v] ?? 0) + 1;
    const right = mine.filter((x) => x.correct === true).length;
    const revealed = index < room.currentIndex || (index === room.currentIndex && (room.status === "reveal" || room.status === "leaderboard" || room.status === "ended"));
    return { index, id: q.id, label: q.label, kind: q.kind, skipped: room.skipped.includes(index), answered: mine.length, right, wrong: mine.filter((x) => x.correct === false).length, counts, correct: revealed ? q.answer : null };
  });
  return {
    room: { id: room.id, form_id: room.formId, pin: room.pin, status: room.status, trial: room.trial, host_name: host.full_name, created_at: room.createdAt.toISOString(), ended_at: iso(room.endedAt), exported_at: iso(room.exportedAt), question_total: room.questions.length },
    fields: room.settings.fields,
    players: (pl.rows as { player_id: string; user_id: string | null; nickname: string; full_name: string; info: Record<string, string>; score: number; correct_count: number; kicked: boolean; rank: number; answered_count: number }[]).map((p) => ({ player_id: p.player_id, user_id: p.user_id, nickname: p.nickname, full_name: withInfo || p.user_id ? p.full_name : "", info: withInfo ? p.info : {}, score: p.score, rank: p.rank, correct_count: p.correct_count, answered_count: p.answered_count, kicked: !!p.kicked })),
    questions,
  };
}
