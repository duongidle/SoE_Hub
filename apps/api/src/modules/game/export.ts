import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, BUSINESS_TIMEZONE, DH_BATCH_MAX, toActorRef } from "@soe/shared";
import { dhJobs, enqueueOutbox, type Executor } from "@soe/db";
import { defineCommand } from "../../core/registry";
import { assertJobRoom, callAs, cancelRequested, jobActor, JobCancelled, jobOut, JobOut, patchJob, registerJobRunner, type JobEnv, type JobRow } from "../datahub/jobs";
import { Id, loadFormRow, liveColumns, type FormRow } from "../form/shared";
import { shareResultTables } from "../form/editors";
import { loadRoom, type RoomRow, type SnapQuestion } from "./state";
import { manages } from "./identity";

/**
 * `game.room.export` (design module14 9): writes the result of a finished room into two Datahub tables of the OWNER of the game, in the
 * worker (the Datahub background jobs, kind `game_export`): "Tổng kết" (a row per player) and "Chi tiết" (a row per player and question, linked
 * to the Tổng kết row). Whoever ran the room may press it; the rows are written as the owner of the game. Writing the same room again updates
 * the rows (the key column "Khoá game" is unique), it never doubles them.
 */

export const EXPORT_EVENT = "game.room.exported";
const TABLE_NAME_MAX = 100;

interface ColSpec {
  id: string;
  name: string;
  type: string;
  config?: Record<string, unknown>;
  unique?: boolean;
}

export const SUMMARY_COLUMNS: ColSpec[] = [
  // A text of the full name, not a "user" column: a user cell only takes a member of the table, and the players must not become members (they would read everybody's results).
  { id: "user", name: "Người chơi", type: "text" },
  { id: "nick", name: "Biệt danh", type: "text" },
  { id: "score", name: "Điểm", type: "number" },
  { id: "rank", name: "Hạng", type: "number" },
  { id: "right", name: "Số câu đúng", type: "number" },
  { id: "total", name: "Số câu", type: "number" },
  { id: "room", name: "Phòng", type: "text" },
  { id: "at", name: "Ngày chơi", type: "datetime" },
  { id: "key", name: "Khoá game", type: "text", unique: true },
];
export const RESULT_LABELS = ["Đúng", "Sai", "Không trả lời"] as const;
export const DETAIL_COLUMNS: ColSpec[] = [
  { id: "sum", name: "Tổng kết", type: "relation" },
  { id: "user", name: "Người chơi", type: "text" },
  { id: "room", name: "Phòng", type: "text" },
  { id: "no", name: "Câu số", type: "number" },
  { id: "q", name: "Câu hỏi", type: "long_text" },
  { id: "kind", name: "Loại câu", type: "text" },
  { id: "chosen", name: "Đáp án đã chọn", type: "long_text" },
  { id: "result", name: "Đúng/Sai", type: "single_select", config: { options: RESULT_LABELS.map((name) => ({ name })) } },
  { id: "points", name: "Điểm", type: "number" },
  { id: "secs", name: "Thời gian trả lời (giây)", type: "number" },
  { id: "key", name: "Khoá game", type: "text", unique: true },
];

const KIND_LABEL: Record<string, string> = { quiz: "Một đáp án", multi: "Nhiều đáp án", true_false: "Đúng/Sai", poll: "Bình chọn", type_answer: "Gõ đáp án" };
const clip = (s: string) => (s.length > TABLE_NAME_MAX ? s.slice(0, TABLE_NAME_MAX - 1) + "…" : s);
const vnDate = (d: Date) => new Intl.DateTimeFormat("vi-VN", { timeZone: BUSINESS_TIMEZONE, day: "2-digit", month: "2-digit", year: "numeric" }).format(d);

/** The text of an answer for the Chi tiết table: "B. label" for a choice, the words for a typed answer. */
export function answerText(q: SnapQuestion, answer: unknown): string | null {
  if (answer === null || answer === undefined) return null;
  if (q.input === "text") return typeof answer === "string" ? answer : null;
  const ids = Array.isArray(answer) ? answer : [answer];
  const parts = ids.map((id) => {
    const at = q.options.findIndex((o) => o.id === id);
    return at < 0 ? String(id) : `${String.fromCharCode(65 + at)}. ${q.options[at]!.label}`;
  });
  return parts.join(", ");
}

/** The questions that were played and count in the export: not skipped, and either before the one the room stopped at or with a verdict (or a poll with answers). */
export function playedIndexes(room: RoomRow, withRows: Set<number>): number[] {
  return room.questions.map((_, i) => i).filter((i) => !room.skipped.includes(i) && (i < room.currentIndex || withRows.has(i)));
}

interface ExportParams {
  room_id: string;
  form_id: string;
  game_name: string;
  mode: "remembered" | "new" | "existing";
  datahub_id?: string;
  summary_table_id?: string;
  detail_table_id?: string;
}

/** The tables the owner of the game owns and a result may be written to: normal tables, not templates, not merged, not in the trash. */
async function ownedTables(db: Executor, ownerId: string, ids: string[]): Promise<Map<string, string>> {
  const r = await db.execute(sql`/*scope:system*/ SELECT t.id, t.datahub_id FROM dh_tables t JOIN dh_datahubs d ON d.id = t.datahub_id
    WHERE t.id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND t.deleted_at IS NULL AND t.kind = 'normal' AND t.template_id IS NULL AND d.owner_id = ${ownerId}::uuid AND d.deleted_at IS NULL AND d.system_key IS NULL`);
  return new Map((r.rows as { id: string; datahub_id: string }[]).map((x) => [x.id, x.datahub_id]));
}

export const gameExportOperations = [
  defineCommand({
    name: "game.room.export",
    summary: "Ghi kết quả phòng đã kết thúc ra hai bảng Datahub của chủ game: Tổng kết (mỗi dòng một người) và Chi tiết (mỗi dòng một người một câu). Chạy nền; hỏi tiến độ bằng datahub.job.get.",
    description:
      "Người dẫn phòng, chủ game và đồng tổ chức bấm được; kết quả luôn ghi vào bảng của chủ game, dưới quyền chủ. Không có phòng chơi thử. Lần đầu chủ game chọn: `datahub_id` (tạo hai bảng mới trong datahub đó) hoặc `summary_table_id` và `detail_table_id` (bảng có sẵn, hệ thống thêm cột còn thiếu). Các lần sau bỏ trống, dùng lại hai bảng đã nhớ. Ghi lại cùng một phòng thì cập nhật dòng cũ theo cột \"Khoá game\". Bảng kết quả được chia sẻ cho đồng tổ chức ở mức Sửa dữ liệu. Phát sự kiện `game.room.exported` khi xong.",
    permission: "form:form:create",
    aiAllowed: false,
    emits: [],
    input: z.object({ room_id: Id, datahub_id: Id.optional(), summary_table_id: Id.optional(), detail_table_id: Id.optional() }),
    output: JobOut,
    http: { method: "POST", path: "/game/rooms/:room_id/export", status: 202 },
    handler: async (ctx, i) => {
      const room = await loadRoom(ctx.db, sql`id = ${i.room_id}::uuid`);
      if (!room || !(await manages(ctx.db, room, ctx.actor.userId))) throw new AppError("not_found", "Không tìm thấy phòng.");
      if (room.trial) throw new AppError("conflict", "Phòng chơi thử không ghi ra Datahub.", { reason: "trial_room" });
      if (room.status !== "ended") throw new AppError("conflict", "Phòng chưa kết thúc.", { reason: "not_ended" });
      const f = await loadFormRow(ctx.db, sql`id = ${room.formId}::uuid`);
      if (!f) throw new AppError("not_found", "Không tìm thấy game.");
      const isOwner = f.ownerId === ctx.actor.userId;
      const busy = await ctx.db.execute(sql`/*scope:system*/ SELECT id FROM dh_jobs WHERE kind = 'game_export' AND status IN ('pending', 'running') AND params->>'room_id' = ${room.id} LIMIT 1`);
      if (busy.rows.length) {
        // Somebody is already writing this room: say so (their job belongs to them).
        throw new AppError("conflict", "Đang ghi kết quả của phòng này.", { reason: "export_running", job_id: (busy.rows[0] as { id: string }).id });
      }
      const params: ExportParams = { room_id: room.id, form_id: f.id, game_name: f.name, mode: "remembered" };
      const chosen = i.summary_table_id || i.detail_table_id || i.datahub_id;
      if (chosen && !isOwner) throw new AppError("forbidden", "Chỉ chủ game chọn bảng kết quả.", { reason: "owner_only" });
      if (i.datahub_id && (i.summary_table_id || i.detail_table_id)) throw new AppError("validation_error", "Chọn một: datahub để tạo bảng mới, hoặc hai bảng có sẵn.");
      if (i.datahub_id) {
        const dh = (await ctx.db.execute(sql`/*scope:system*/ SELECT 1 FROM dh_datahubs WHERE id = ${i.datahub_id}::uuid AND owner_id = ${f.ownerId}::uuid AND deleted_at IS NULL AND system_key IS NULL`)).rows;
        if (!dh.length) throw new AppError("validation_error", "Không chọn được datahub này.", { reason: "export_target" });
        params.mode = "new";
        params.datahub_id = i.datahub_id;
      } else if (i.summary_table_id || i.detail_table_id) {
        if (!i.summary_table_id || !i.detail_table_id || i.summary_table_id === i.detail_table_id) throw new AppError("validation_error", "Chọn hai bảng khác nhau: Tổng kết và Chi tiết.", { reason: "export_target" });
        const ok = await ownedTables(ctx.db, f.ownerId, [i.summary_table_id, i.detail_table_id]);
        if (ok.size !== 2) throw new AppError("validation_error", "Bảng phải là bảng thường trong datahub của chủ game.", { reason: "export_target" });
        params.mode = "existing";
        params.summary_table_id = i.summary_table_id;
        params.detail_table_id = i.detail_table_id;
      } else {
        const detail = (f.options as { game_detail_table_id?: string }).game_detail_table_id;
        const ok = f.tableId && detail ? await ownedTables(ctx.db, f.ownerId, [f.tableId, detail]) : new Map<string, string>();
        if (!f.tableId || !detail || ok.size !== 2) throw new AppError("conflict", isOwner ? "Chọn bảng để ghi kết quả." : "Chủ game chưa chọn bảng để ghi kết quả.", { reason: "no_target" });
      }
      await assertJobRoom(ctx.db, ctx.actor.userId);
      const players = ((await ctx.db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM game_players WHERE room_id = ${room.id}::uuid AND NOT kicked`)).rows[0] as { n: number }).n;
      const [job] = await ctx.db.insert(dhJobs).values({ kind: "game_export", ownerId: ctx.actor.userId, params, progressTotal: players + players * room.questions.length, phase: "queued" }).returning();
      ctx.audit({ type: "game_room", id: room.id, details: { export: true, mode: params.mode } });
      return jobOut(job!);
    },
  }),
];

// ---------------------------------------------------------------------------------------------
// the job
// ---------------------------------------------------------------------------------------------

/** Makes sure the table has the columns (by name and type, ignoring case); returns the key of each. A column of the same name with another type stops the job with a clear message. */
async function ensureColumns(env: JobEnv, owner: string, tableId: string, specs: ColSpec[], extra: Record<string, Record<string, unknown>> = {}): Promise<Map<string, string>> {
  const live = [...(await liveColumns(env.db, tableId)).values()];
  const keys = new Map<string, string>();
  for (const s of specs) {
    const same = live.find((c) => c.name.trim().toLowerCase() === s.name.toLowerCase());
    if (same && same.type !== s.type) throw new AppError("conflict", `Bảng đã có cột "${same.name}" kiểu khác. Đổi tên cột đó hoặc chọn bảng khác.`, { reason: "column_type" });
    if (same) {
      keys.set(s.id, same.key);
      continue;
    }
    const made = await callAs<{ key: string }>(env, owner, "datahub.column.create", { table_id: tableId, name: s.name, type: s.type, config: extra[s.id] ?? s.config ?? {}, unique: s.unique ?? false });
    keys.set(s.id, made.key);
  }
  return keys;
}

async function createTable(env: JobEnv, owner: string, datahubId: string, base: string): Promise<string> {
  for (let n = 1; n <= 20; n++) {
    const name = n === 1 ? base : `${base.slice(0, TABLE_NAME_MAX - 6)} (${n})`;
    try {
      return (await callAs<{ id: string }>(env, owner, "datahub.table.create", { datahub_id: datahubId, name })).id;
    } catch (e) {
      if (!(e instanceof AppError) || e.code !== "conflict") throw e;
    }
  }
  throw new AppError("conflict", "Không đặt được tên bảng kết quả. Đổi tên bảng cũ rồi thử lại.");
}

/** The key of a row of the result tables: the account when there is one (so a room written before 14J updates the same rows), else the player code. */
const keyOf = (roomId: string, who: string, q?: number) => (q === undefined ? `${roomId}:${who}` : `${roomId}:${who}:${q}`);

async function runGameExport(env: JobEnv, job: JobRow): Promise<void> {
  const p = job.params as unknown as ExportParams;
  const room = await loadRoom(env.db, sql`id = ${p.room_id}::uuid`);
  if (!room || room.status !== "ended") throw new AppError("not_found", "Phòng không còn hoặc chưa kết thúc.");
  const f = await loadFormRow(env.db, sql`id = ${p.form_id}::uuid`);
  if (!f) throw new AppError("not_found", "Game không còn.");
  const owner = f.ownerId;
  const check = async () => {
    if (await cancelRequested(env.db, job.id)) throw new JobCancelled();
  };

  // 1. the tables
  let summaryId: string;
  let detailId: string;
  if (p.mode === "new") {
    await patchJob(env.db, job.id, { phase: "tables" });
    summaryId = await createTable(env, owner, p.datahub_id!, clip(`Kết quả game: ${f.name}`));
    detailId = await createTable(env, owner, p.datahub_id!, clip(`Chi tiết game: ${f.name}`));
  } else if (p.mode === "existing") {
    summaryId = p.summary_table_id!;
    detailId = p.detail_table_id!;
  } else {
    const detail = (f.options as { game_detail_table_id?: string }).game_detail_table_id;
    if (!f.tableId || !detail) throw new AppError("conflict", "Game chưa chọn bảng kết quả.");
    summaryId = f.tableId;
    detailId = detail;
  }
  const own = await ownedTables(env.db, owner, [summaryId, detailId]);
  if (own.size !== 2) throw new AppError("conflict", "Bảng kết quả không còn hoặc không còn của chủ game. Chọn bảng khác.", { reason: "no_target" });
  await patchJob(env.db, job.id, { phase: "columns", datahubId: own.get(summaryId)!, tableId: summaryId });
  // One column of the Tổng kết table for each box of the door of a public game (design module14 14.5).
  const fieldCols: ColSpec[] = room.settings.fields.map((x) => ({ id: `f_${x.key}`, name: x.label, type: "text" }));
  const sumKeys = await ensureColumns(env, owner, summaryId, [...SUMMARY_COLUMNS, ...fieldCols]);
  const detKeys = await ensureColumns(env, owner, detailId, DETAIL_COLUMNS, { sum: { target_table_id: summaryId, multiple: false } });
  if (p.mode !== "remembered") {
    await env.db.execute(sql`/*scope:system*/ UPDATE forms SET table_id = ${summaryId}::uuid, options = coalesce(options, '{}'::jsonb) || jsonb_build_object('game_detail_table_id', ${detailId}::text), version = version + 1, updated_at = now() WHERE id = ${f.id}::uuid`);
  }
  // The co-organisers see the tables (the share is marked with the game, so removing a person takes away only this).
  const fresh: FormRow = (await loadFormRow(env.db, sql`id = ${f.id}::uuid`))!;
  await shareResultTables(env.db, fresh);

  // 2. the data
  const label = `${room.pin} · ${vnDate(room.createdAt)}`;
  const players = (await env.db.execute(sql`/*scope:system*/ SELECT p.id AS player_id, coalesce(p.user_id::text, p.id::text) AS who, p.user_id, p.nickname, coalesce(u.full_name, p.info->>'full_name', '') AS full_name, p.info, p.score, p.correct_count, rank() OVER (ORDER BY p.score DESC)::int AS rank FROM game_players p LEFT JOIN users u ON u.id = p.user_id WHERE p.room_id = ${room.id}::uuid AND NOT p.kicked ORDER BY p.score DESC, lower(p.nickname), p.id`)).rows as
    { player_id: string; who: string; user_id: string | null; info: Record<string, string>; nickname: string; full_name: string; score: number; correct_count: number; rank: number }[];
  const answers = (await env.db.execute(sql`/*scope:system*/ SELECT a.player_id, a.question_index, a.answer, a.correct, a.points, a.elapsed_ms FROM game_answers a JOIN game_players p ON p.id = a.player_id WHERE a.room_id = ${room.id}::uuid AND NOT p.kicked`)).rows as
    { player_id: string; question_index: number; answer: unknown; correct: boolean | null; points: number; elapsed_ms: number }[];
  const withRows = new Set(answers.map((a) => a.question_index));
  const played = playedIndexes(room, withRows);
  const graded = played.filter((i) => room.questions[i]!.answer !== null).length;
  const byUserQ = new Map(answers.map((a) => [`${a.player_id}:${a.question_index}`, a]));
  const total = players.length + players.length * played.length;
  let done = 0;
  await patchJob(env.db, job.id, { phase: "summary", progressTotal: total, progressDone: 0 });

  const summaryRowIds = new Map<string, string>();
  for (let at = 0; at < players.length; at += DH_BATCH_MAX) {
    await check();
    const chunk = players.slice(at, at + DH_BATCH_MAX);
    const ops = chunk.map((x) => ({
      op: "upsert",
      key: sumKeys.get("key")!,
      data: {
        [sumKeys.get("user")!]: x.user_id ? x.full_name : null, [sumKeys.get("nick")!]: x.nickname, [sumKeys.get("score")!]: x.score, [sumKeys.get("rank")!]: x.rank,
        [sumKeys.get("right")!]: x.correct_count, [sumKeys.get("total")!]: graded, [sumKeys.get("room")!]: label, [sumKeys.get("at")!]: room.createdAt.toISOString(), [sumKeys.get("key")!]: keyOf(room.id, x.who),
        ...Object.fromEntries(fieldCols.map((c) => [sumKeys.get(c.id)!, x.info?.[c.id.slice(2)] ?? null])),
      },
    }));
    const res = await callAs<{ results: { id: string }[] }>(env, owner, "datahub.row.batch", { table_id: summaryId, ops, labels: "true" });
    chunk.forEach((x, n) => summaryRowIds.set(x.player_id, res.results[n]!.id));
    done += chunk.length;
    await patchJob(env.db, job.id, { progressDone: done });
  }

  await patchJob(env.db, job.id, { phase: "detail" });
  const detailOps: Record<string, unknown>[] = [];
  for (const x of players) {
    for (const qi of played) {
      const q = room.questions[qi]!;
      const a = byUserQ.get(`${x.player_id}:${qi}`);
      const result = q.answer === null ? null : a ? (a.correct ? "Đúng" : "Sai") : "Không trả lời";
      detailOps.push({
        op: "upsert",
        key: detKeys.get("key")!,
        data: {
          [detKeys.get("sum")!]: [summaryRowIds.get(x.player_id)!], [detKeys.get("user")!]: x.user_id ? x.full_name : null, [detKeys.get("room")!]: label, [detKeys.get("no")!]: qi + 1, [detKeys.get("q")!]: q.label,
          [detKeys.get("kind")!]: KIND_LABEL[q.kind] ?? q.kind, [detKeys.get("chosen")!]: a ? answerText(q, a.answer) : null, [detKeys.get("result")!]: result,
          [detKeys.get("points")!]: a ? a.points : 0, [detKeys.get("secs")!]: a ? Math.round(a.elapsed_ms / 10) / 100 : null, [detKeys.get("key")!]: keyOf(room.id, x.who, qi),
        },
      });
    }
  }
  for (let at = 0; at < detailOps.length; at += DH_BATCH_MAX) {
    await check();
    const chunk = detailOps.slice(at, at + DH_BATCH_MAX);
    await callAs(env, owner, "datahub.row.batch", { table_id: detailId, ops: chunk, labels: "true" });
    done += chunk.length;
    await patchJob(env.db, job.id, { progressDone: done });
  }

  // 3. done: remember it, tell the system
  await env.db.execute(sql`/*scope:system*/ UPDATE game_rooms SET exported_at = now() WHERE id = ${room.id}::uuid`);
  await patchJob(env.db, job.id, { report: { summary_table_id: summaryId, detail_table_id: detailId, players: players.length, detail_rows: detailOps.length } });
  await enqueueOutbox(env.db, {
    event: EXPORT_EVENT,
    aggregateType: "game_room",
    aggregateId: room.id,
    payload: { room_id: room.id, form_id: f.id, summary_table_id: summaryId, detail_table_id: detailId, players: players.length, detail_rows: detailOps.length },
    actor: toActorRef(jobActor(job.ownerId)),
  });
}

/** The job reports the message of the first problem the table writer found (its own "Dữ liệu gửi lên không hợp lệ" says nothing). */
async function runWithReadableErrors(env: JobEnv, job: JobRow): Promise<void> {
  try {
    await runGameExport(env, job);
  } catch (e) {
    const d = e instanceof AppError ? (e.details as { issues?: { message?: string; column?: string }[] } | undefined) : undefined;
    if (e instanceof AppError && e.code === "validation_error" && d?.issues?.[0]?.message) {
      throw new AppError("validation_error", `Không ghi được kết quả: ${d.issues[0].column ? `cột "${d.issues[0].column}": ` : ""}${d.issues[0].message}`);
    }
    throw e;
  }
}

registerJobRunner("game_export", runWithReadableErrors);
