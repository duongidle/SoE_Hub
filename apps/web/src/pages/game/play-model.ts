// The player's phone (design module14 3, 6, 7) as plain functions: the answer a person may send, what the result screen says, when the person's own
// numbers (`game.player.me`) must be asked for again, and the texts of the errors. The state and the clock are the host's (host-model.ts).
import { ApiError } from "@/lib/api";
import type { PublicQuestion, PublicState } from "./host-model";
import type { DoorField } from "./players";

/** `game.player.me` (apps/api game/answers.ts). */
export interface MeView {
  nickname: string;
  score: number;
  rank: number;
  players: number;
  streak: number;
  correct_count: number;
  last: { question_index: number; answered: boolean; correct: boolean | null; points: number } | null;
  above: { nickname: string; gap: number } | null;
  current: { question_index: number; answered: boolean; answer: unknown } | null;
  seq: number;
}
/** `game.room.join`: `csrf` is the token of a player without an account (sent back as the header `X-CSRF-Token` with every answer). */
export interface JoinOut { room_id: string; nickname: string; player_id: string; anonymous: boolean; csrf: string | null; state: PublicState }
/** `game.room.lookup`: what the door of a PIN is. `room_id` and `nickname` are set when this browser or account is already in the room. */
export interface LookupOut { access: "internal" | "public"; login_required: boolean; trial: boolean; locked: boolean; fields: DoorField[]; room_id: string | null; nickname: string | null }
/** `game.room.state` for a player: `you` is the seat of the caller. */
export interface SeatOut { state: PublicState; you: { player_id: string; nickname: string; anonymous: boolean; csrf: string | null } | null }

export const NICKNAME_MAX = 20;
/** A typed answer is cut here on the phone (the server accepts up to 100, the answers the host accepts are 20 at most). */
export const TYPED_MAX = 20;
/** The phones ask for their own numbers within this window after a reveal so 100 of them do not call at once (design module14 6.7). */
export const JITTER_MAX_MS = 300;
export const jitterMs = (rand: () => number = Math.random): number => Math.floor(rand() * (JITTER_MAX_MS + 1));

export const cleanPin = (v: string): string => v.replace(/\D/g, "").slice(0, 6);
export const isPin = (v: string): boolean => /^\d{6}$/.test(v);
export const cleanNickname = (v: string): string => v.normalize("NFC").replace(/\s+/g, " ").trim().slice(0, NICKNAME_MAX);

// ---- the answer ------------------------------------------------------------------------------------------------------

/** One tap on an option: a single-choice question takes it alone, a multi-choice one adds or removes it. */
export function toggleSelection(q: Pick<PublicQuestion, "multi">, sel: string[], id: string): string[] {
  if (!q.multi) return [id];
  return sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id];
}

/** What `game.answer.submit` gets, or null when there is nothing to send yet. */
export function answerPayload(q: Pick<PublicQuestion, "kind" | "multi">, sel: string[], text: string): string | string[] | null {
  if (q.kind === "type_answer") {
    const t = text.replace(/\s+/g, " ").trim().slice(0, TYPED_MAX);
    return t || null;
  }
  if (sel.length === 0) return null;
  return q.multi ? sel : sel[0]!;
}

/** The answer kept by the server (`current.answer`) as a list of option ids, or the typed text. */
export function storedAnswer(q: Pick<PublicQuestion, "kind">, raw: unknown): string | string[] | null {
  if (q.kind === "type_answer") return typeof raw === "string" ? raw : null;
  if (typeof raw === "string") return [raw];
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : null;
}

// ---- the person's own numbers ------------------------------------------------------------------------------------------

/**
 * Must `game.player.me` be asked for now? On the first screen always; after a reveal or at the end when the numbers are older than the state;
 * on the ranking only when they do not hold the question just played. Anything else does not show the person's numbers.
 */
export function needsMe(s: PublicState, me: MeView | null): boolean {
  if (!me) return true;
  if (me.seq >= s.seq) return false;
  if (s.status === "reveal" || s.status === "ended") return true;
  if (s.status === "leaderboard") return me.last?.question_index !== s.question_index;
  return false;
}

export type ResultKind = "loading" | "right" | "wrong" | "timeout" | "voted" | "no_vote" | "skipped";
export interface ResultView { kind: ResultKind; points: number; streak: number }

/** What the screen of a reveal says about the question just closed. Nothing is said before the numbers of this reveal arrived. */
export function resultOf(s: PublicState, me: MeView | null): ResultView {
  const none = { points: 0, streak: me?.streak ?? 0 };
  if (!me || me.seq < s.seq || !s.question) return { kind: "loading", ...none };
  const last = me.last;
  if (!last || last.question_index !== s.question_index) return { kind: "skipped", ...none };
  if (s.question.kind === "poll") return { kind: last.answered ? "voted" : "no_vote", ...none };
  if (!last.answered) return { kind: "timeout", ...none };
  return { kind: last.correct ? "right" : "wrong", points: last.points, streak: me.streak };
}

/** The line "Kém <nickname> N điểm" under the rank, or null for the person in front. */
export const gapText = (me: Pick<MeView, "above"> | null): string | null => (me?.above ? `Kém ${me.above.nickname} ${me.above.gap.toLocaleString("vi-VN")} điểm` : null);

// ---- errors --------------------------------------------------------------------------------------------------------------

/** The reason code of an error of the API, if it has one. */
export const reasonOf = (e: unknown): string | null => (e instanceof ApiError ? String(e.details?.reason ?? "") || null : null);
export const isKicked = (e: unknown): boolean => e instanceof ApiError && e.status === 403 && reasonOf(e) === "kicked";

/** Short text for a failed lookup of a PIN. */
export function lookupErrorText(e: unknown): string {
  if (e instanceof ApiError && e.status === 404) return "Không có phòng với mã PIN này.";
  if (reasonOf(e) === "pin_rate") return "Nhập sai nhiều lần. Thử lại sau ít phút.";
  return e instanceof Error ? e.message : "Chưa mở được phòng.";
}

/** A failed join: the text, and the box it belongs to (`nickname` or a key of the door) when it is about one. */
export interface JoinProblem { message: string; field: string | null }
export function joinProblem(e: unknown): JoinProblem {
  const r = reasonOf(e);
  const field = e instanceof ApiError && typeof e.details?.field === "string" ? e.details.field : null;
  if (r === "nickname_taken") return { message: "Biệt danh đã có người dùng.", field: "nickname" };
  if ((r === "field_required" || r === "field_invalid") && field && e instanceof Error) return { message: e.message, field };
  if (r === "locked") return { message: "Phòng đã khoá.", field: null };
  if (r === "kicked") return { message: "Đã bị mời ra khỏi phòng.", field: null };
  if (r === "is_host") return { message: "Đang dẫn phòng này.", field: null };
  if (r === "room_full") return { message: "Phòng đã đủ người.", field: null };
  if (r === "login_required") return { message: "Game này cần đăng nhập SoE Hub.", field: null };
  if (r === "pin_rate") return { message: "Nhập sai nhiều lần. Thử lại sau ít phút.", field: null };
  if (e instanceof ApiError && e.status === 404) return { message: "Không có phòng với mã PIN này.", field: null };
  if (e instanceof ApiError && e.status === 403) return { message: "Chưa có quyền vào phòng.", field: null };
  return { message: e instanceof Error ? e.message : "Chưa vào được phòng.", field: null };
}

/** Short text for a failed join. */
export const joinErrorText = (e: unknown): string => joinProblem(e).message;

/** The page to open after the sign-in the room asked for: back at the same PIN. */
export const loginHref = (pin: string): string => `/dang-nhap?next=${encodeURIComponent(`/play?pin=${pin}`)}`;

// ---- remembering the room (a page reload brings the person back) ----------------------------------------------------------------

/** Only the room code is kept (per tab): the person comes back through the state of that room, which does not count as a wrong PIN. Nothing the person typed is kept. */
export const roomMemoryKey = (pin: string): string => `soe-play:${pin}`;
export function readMemory(store: Pick<Storage, "getItem">, pin: string): { roomId: string } | null {
  try {
    const v = JSON.parse(store.getItem(roomMemoryKey(pin)) ?? "null") as { room_id?: unknown } | null;
    return v && typeof v.room_id === "string" && v.room_id ? { roomId: v.room_id } : null;
  } catch {
    return null;
  }
}
