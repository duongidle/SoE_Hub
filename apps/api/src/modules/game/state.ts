import { sql } from "drizzle-orm";
import type { Executor } from "@soe/db";
import { GAME_THEMES, gameFieldsOf, type GameKind, type GameSettings, type GameTheme } from "../form/config";
import { GAME_CHANNEL } from "../../http/sse";

/** Postgres channel of the live game signals (design module14 6). Not the outbox: nothing here waits for the dispatcher. */
export { GAME_CHANNEL };
/** The intro (the question is shown, the answer buttons are not open yet) lasts this long. */
export const INTRO_MS = 4000;
/** An answer that arrives up to this long after the deadline is still taken (network delay). */
export const GRACE_MS = 500;
/** `pg_notify` refuses a payload of 8000 bytes or more; a bigger signal is replaced by a plain "reload". */
export const SIGNAL_MAX_BYTES = 7500;
export const LEADERBOARD_TOP = 5;
export const PODIUM_MAX = 10;
export const LIVE_ROOMS_PER_HOST = 10;

export const ROOM_STATUSES = ["lobby", "intro", "question", "reveal", "leaderboard", "ended", "cancelled"] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];
export const isLive = (s: string): boolean => s !== "ended" && s !== "cancelled";

/** One question as the room keeps it: a copy of the published game, the right answer included (a server secret, never in a signal or a state). */
export interface SnapQuestion {
  id: string;
  kind: GameKind;
  input: "single_select" | "multi_select" | "text";
  label: string;
  options: { id: string; label: string }[];
  /** Option id (single), option ids (multi), accepted texts (typed answer), null (poll). */
  answer: string | string[] | null;
  time_limit: number;
  points_mode: number;
  /** File id of the picture; never sent out (the host fetches a link with `game.room.media`). */
  image: string | null;
}

export interface RoomRow {
  id: string;
  formId: string;
  formVersion: number;
  hostId: string;
  pin: string;
  status: RoomStatus;
  currentIndex: number;
  answersOpenAt: Date | null;
  deadline: Date | null;
  questions: SnapQuestion[];
  settings: GameSettings;
  lockJoin: boolean;
  trial: boolean;
  seq: number;
  skipped: number[];
  createdAt: Date;
  endedAt: Date | null;
  exportedAt: Date | null;
}

type Raw = Record<string, unknown>;
const toDate = (v: unknown): Date | null => (v === null || v === undefined ? null : v instanceof Date ? v : new Date(String(v)));

/** The settings column of a room (empty `{}` for a room opened before music and themes: default look, no music). */
function settingsFromDb(v: unknown): GameSettings {
  const s = (v ?? {}) as Partial<GameSettings>;
  const music = { lobby: null, question: null, podium: null, ...(s.music ?? {}) } as GameSettings["music"];
  // A room opened before 14J has no access: it is internal, as every game was.
  const access = s.access === "public" ? "public" : "internal";
  return { theme: (GAME_THEMES as readonly string[]).includes(s.theme as string) ? (s.theme as GameTheme) : "soe", music, access, fields: access === "public" ? gameFieldsOf(s.fields).fields : [] };
}

export function roomFromDb(r: Raw): RoomRow {
  return {
    id: r.id as string,
    formId: r.form_id as string,
    formVersion: r.form_version as number,
    hostId: r.host_id as string,
    pin: r.pin as string,
    status: r.status as RoomStatus,
    currentIndex: r.current_index as number,
    answersOpenAt: toDate(r.answers_open_at),
    deadline: toDate(r.deadline),
    questions: (r.questions ?? []) as SnapQuestion[],
    settings: settingsFromDb(r.settings),
    lockJoin: !!r.lock_join,
    trial: !!r.trial,
    seq: r.seq as number,
    skipped: ((r.skipped ?? []) as number[]).map(Number),
    createdAt: toDate(r.created_at)!,
    endedAt: toDate(r.ended_at),
    exportedAt: toDate(r.exported_at),
  };
}

/** System-scope read of a room: the caller decides who may read (the host, a player). */
export async function loadRoom(db: Executor, where: ReturnType<typeof sql>, opts: { lock?: boolean } = {}): Promise<RoomRow | null> {
  const r = await db.execute(sql`SELECT * FROM game_rooms WHERE /*scope:system*/ ${where}${opts.lock ? sql` FOR UPDATE` : sql``}`);
  return r.rows[0] ? roomFromDb(r.rows[0] as Raw) : null;
}

/**
 * What the room is NOW. The database keeps `intro` until the host moves on; the intro ends by the clock (`answers_open_at`), and a question
 * past `deadline` + the grace counts as over even when the host's screen never called `reveal` (design module14 6.6). One rule for the
 * state, the answer check (14B) and the host commands.
 */
export function effective(room: RoomRow, nowMs: number): { status: RoomStatus; timeUp: boolean } {
  let status = room.status;
  if (status === "intro" && room.answersOpenAt && nowMs >= room.answersOpenAt.getTime()) status = "question";
  const timeUp = status === "question" && !!room.deadline && nowMs > room.deadline.getTime() + GRACE_MS;
  return { status, timeUp };
}

export interface PublicQuestion {
  id: string;
  index: number;
  kind: GameKind;
  label: string;
  options: { id: string; label: string }[];
  multi: boolean;
  time_limit: number;
  points_mode: number;
  has_image: boolean;
}

export function publicQuestion(q: SnapQuestion, index: number): PublicQuestion {
  return { id: q.id, index, kind: q.kind, label: q.label, options: q.options.map((o) => ({ id: o.id, label: o.label })), multi: q.kind === "multi", time_limit: q.time_limit, points_mode: q.points_mode, has_image: !!q.image };
}

export interface RankEntry {
  rank: number;
  nickname: string;
  score: number;
  streak: number;
}

/** The ranking: equal scores share a rank (design module14 6.7), people shown in score order then nickname A-Z (display only). */
export async function rankings(db: Executor, roomId: string, limit: number): Promise<{ entries: RankEntry[]; total: number }> {
  const r = await db.execute(sql`/*scope:system*/ SELECT nickname, score, streak, rank() OVER (ORDER BY score DESC)::int AS rank, count(*) OVER ()::int AS total
    FROM game_players WHERE room_id = ${roomId}::uuid AND NOT kicked ORDER BY score DESC, lower(nickname), id LIMIT ${limit}`);
  const rows = r.rows as { nickname: string; score: number; streak: number; rank: number; total: number }[];
  return { entries: rows.map((x) => ({ rank: x.rank, nickname: x.nickname, score: x.score, streak: x.streak })), total: rows[0]?.total ?? 0 };
}

/** The podium: everybody of rank 1-3 (ties stand side by side), at most `PODIUM_MAX` names so the signal stays small. */
export async function podium(db: Executor, roomId: string): Promise<RankEntry[]> {
  const r = await db.execute(sql`/*scope:system*/ SELECT * FROM (SELECT nickname, score, streak, rank() OVER (ORDER BY score DESC)::int AS rank FROM game_players WHERE room_id = ${roomId}::uuid AND NOT kicked) x
    WHERE rank <= 3 ORDER BY rank, lower(nickname) LIMIT ${PODIUM_MAX}`);
  return (r.rows as unknown as RankEntry[]).map((x) => ({ rank: x.rank, nickname: x.nickname, score: x.score, streak: x.streak }));
}

export interface RevealInfo {
  /** The right answer: option ids, accepted texts, or null (a poll). */
  correct: string | string[] | null;
  /** Answers per option id (choice questions); empty for a typed answer. */
  counts: Record<string, number>;
  answered: number;
  right: number;
  wrong: number;
  none: number;
}

/** The numbers of the reveal for the current question. Only read after the question is closed (status reveal or later). */
export async function revealOf(db: Executor, room: RoomRow, index: number): Promise<RevealInfo> {
  const q = room.questions[index]!;
  const r = await db.execute(sql`/*scope:system*/ SELECT answer, correct FROM game_answers WHERE room_id = ${room.id}::uuid AND question_index = ${index}::int`);
  const rows = r.rows as { answer: unknown; correct: boolean | null }[];
  const counts: Record<string, number> = {};
  if (q.input !== "text") for (const o of q.options) counts[o.id] = 0;
  for (const a of rows) {
    if (q.input === "text") continue;
    for (const v of Array.isArray(a.answer) ? a.answer : [a.answer]) if (typeof v === "string") counts[v] = (counts[v] ?? 0) + 1;
  }
  const players = (await db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM game_players WHERE room_id = ${room.id}::uuid AND NOT kicked`)).rows[0] as { n: number };
  const right = rows.filter((x) => x.correct === true).length;
  return { correct: q.answer, counts, answered: rows.length, right, wrong: rows.length - right, none: Math.max(0, players.n - rows.length) };
}

export interface PublicState {
  room_id: string;
  pin: string;
  seq: number;
  /** The status now (the intro turns into `question` by the clock). */
  status: RoomStatus;
  /** The question is over by the clock but the host has not revealed yet. */
  time_up: boolean;
  trial: boolean;
  /** Who may play: `internal` (a signed-in account) or `public` (anybody with the PIN). */
  access: "internal" | "public";
  /** The look of the screens (the phone changes its colours by it). */
  theme: GameTheme;
  lock_join: boolean;
  server_now: string;
  question_index: number;
  question_total: number;
  question: PublicQuestion | null;
  answers_open_at: string | null;
  deadline: string | null;
  /** Only while the status is `reveal`: the answer and how the room answered. */
  reveal: RevealInfo | null;
  /** The top of the ranking (status `leaderboard`). */
  leaderboard: RankEntry[] | null;
  /** Everybody of rank 1-3 (status `ended`). */
  podium: RankEntry[] | null;
  player_count: number;
}

export interface HostExtras {
  /** People in the room (host only: a signal never carries names of everybody). */
  players: { player_id: string; user_id: string | null; nickname: string; score: number; streak: number; kicked: boolean }[];
  /** How many answered the current question (host only). */
  answered: number;
}

/** The public state of a room: what a signal and `game.room.state` give. NEVER holds the right answer while the question is open. */
export async function publicState(db: Executor, room: RoomRow, nowMs = Date.now()): Promise<PublicState> {
  const { status, timeUp } = effective(room, nowMs);
  const idx = room.currentIndex;
  const q = idx >= 0 ? room.questions[idx] : undefined;
  const showQuestion = !!q && (status === "intro" || status === "question" || status === "reveal");
  const lb = status === "leaderboard" ? await rankings(db, room.id, LEADERBOARD_TOP) : null;
  const count = lb ? lb.total : ((await db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM game_players WHERE room_id = ${room.id}::uuid AND NOT kicked`)).rows[0] as { n: number }).n;
  return {
    room_id: room.id,
    pin: room.pin,
    seq: room.seq,
    status,
    time_up: timeUp,
    trial: room.trial,
    access: room.settings.access,
    theme: room.settings.theme,
    lock_join: room.lockJoin,
    server_now: new Date(nowMs).toISOString(),
    question_index: idx,
    question_total: room.questions.length,
    question: showQuestion ? publicQuestion(q!, idx) : null,
    answers_open_at: room.answersOpenAt && showQuestion ? room.answersOpenAt.toISOString() : null,
    deadline: room.deadline && showQuestion ? room.deadline.toISOString() : null,
    reveal: status === "reveal" ? await revealOf(db, room, idx) : null,
    leaderboard: lb ? lb.entries : null,
    podium: status === "ended" ? await podium(db, room.id) : null,
    player_count: count,
  };
}

export async function hostExtras(db: Executor, room: RoomRow): Promise<HostExtras> {
  const p = await db.execute(sql`/*scope:system*/ SELECT id, user_id, nickname, score, streak, kicked FROM game_players WHERE room_id = ${room.id}::uuid ORDER BY joined_at, id`);
  const a = room.currentIndex >= 0 ? ((await db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM game_answers WHERE room_id = ${room.id}::uuid AND question_index = ${room.currentIndex}::int`)).rows[0] as { n: number }).n : 0;
  return { players: (p.rows as { id: string; user_id: string | null; nickname: string; score: number; streak: number; kicked: boolean }[]).map((x) => ({ player_id: x.id, user_id: x.user_id, nickname: x.nickname, score: x.score, streak: x.streak, kicked: !!x.kicked })), answered: a };
}

export type SignalKind = "state" | "players" | "answered" | "kick" | "reload";
export interface GameSignal {
  room_id: string;
  seq: number;
  kind: SignalKind;
  /** `host`: only the host's connection gets it. */
  audience: "all" | "host";
  data?: unknown;
}

/**
 * Sends a signal to the room (`pg_notify`, inside the command's transaction: Postgres delivers it only when the transaction commits, so a
 * state that was not saved is never announced). Too big for the 8 KB limit: a plain `reload` goes instead and the clients ask for the state.
 */
export async function notifyRoom(db: Executor, s: GameSignal): Promise<void> {
  let payload = JSON.stringify(s);
  if (Buffer.byteLength(payload) > SIGNAL_MAX_BYTES) payload = JSON.stringify({ room_id: s.room_id, seq: s.seq, kind: "reload", audience: s.audience } satisfies GameSignal);
  await db.execute(sql`SELECT pg_notify(${GAME_CHANNEL}, ${payload})`);
}
