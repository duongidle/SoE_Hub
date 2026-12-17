// The pure logic of the game editor (design module14 2, 4): kinds of question, limits, switching a question from one kind to another, and the
// clean-up of a draft before it is saved. A game is a form of kind "game" (flat list of questions); the rules a game must meet to be published
// are checked by the server (`checkGame`, apps/api form/config.ts), what lives here only keeps the editor from producing what the server refuses.
import { apiList } from "@/lib/api";
import { type Block, type FormConfig, type Opt, type Question, rid } from "@/pages/form/model";

/** The same numbers as `GAME_LIMITS` in apps/api/src/modules/form/config.ts. */
export const GAME_LIMITS = { questions: 100, label: 120, option: 75, accepted: 20, optionsMin: 2, optionsMax: 6, acceptedMax: 4, timeMin: 5, timeMax: 240, timeMinTyped: 20 } as const;
export const GAME_DEFAULTS = { time: 20, points: 1000 } as const;
export const TIME_CHOICES = [5, 10, 20, 30, 60, 90, 120, 240] as const;
export const POINT_CHOICES = [0, 500, 1000, 2000] as const;
export const POINTS_MAX = 2000;
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;

export type GameKind = "quiz" | "multi" | "true_false" | "poll" | "type_answer";
export const KINDS: { kind: GameKind; label: string }[] = [
  { kind: "quiz", label: "Quiz một đáp án" },
  { kind: "multi", label: "Quiz nhiều đáp án" },
  { kind: "true_false", label: "Đúng/Sai" },
  { kind: "poll", label: "Bình chọn" },
  { kind: "type_answer", label: "Gõ đáp án" },
];
export const kindLabel = (k: GameKind) => KINDS.find((x) => x.kind === k)!.label;

/** What a game list row says (`game.game.list`). */
export interface GameBrief {
  id: string; name: string; question_count: number; published_version: number; has_unpublished: boolean; live_room_id: string | null;
  updated_at: string; role: "owner" | "editor"; owner_name: string; cover_image: string | null; last_played_at: string | null; theme?: string;
}
export const gameKeys = { list: ["games"] as const, one: (id: string) => ["game", id] as const, rooms: (id: string) => ["game", id, "rooms"] as const, results: (roomId: string) => ["game-results", roomId] as const };
export const listGames = async (): Promise<GameBrief[]> => (await apiList<GameBrief>("/game/games")).data;

const TRUE = "Đúng";
const FALSE = "Sai";
const isTrueFalseLabels = (o: Opt[] | undefined) => !!o && o.length === 2 && o.map((x) => x.label.trim().toLowerCase()).sort().join("|") === "sai|đúng";
const hasAnswer = (q: Question) => q.answer !== undefined && q.answer !== null;

/** Is the block a question the game editor can show? The game keeps questions only. */
export const isGameQuestion = (b: Block): b is Question => b.type === "question";

/**
 * The kind of a question as the editor names it. Same as the server's `gameKindOf` for a finished question; a question the editor has not
 * marked (`game_kind`, e.g. one made by AI or JSON) is told by its input, its answer and its points.
 */
export function kindOf(q: Question): GameKind {
  if (q.input === "text") return "type_answer";
  // The editor keeps the kind it chose in `game_kind` (the server ignores it): a quiz set to 0 points before its right answer is ticked must not turn into a poll.
  const hint = (q as unknown as { game_kind?: GameKind }).game_kind;
  if (hint === "multi" && q.input === "multi_select") return hint;
  if (hint === "poll" && !hasAnswer(q)) return hint;
  if ((hint === "quiz" || hint === "true_false") && q.input === "single_select") return hint;
  const pts = q.points_mode as number | undefined;
  if (!hasAnswer(q) && pts === 0) return "poll";
  if (q.input === "multi_select") return "multi";
  if (isTrueFalseLabels(q.options)) return "true_false";
  return "quiz";
}

const opt = (label: string): Opt => ({ id: rid("o_"), label });

/** A new question of a kind, with the defaults of the game (20 seconds, 1000 points; a poll has no points). */
export function newQuestion(kind: GameKind = "quiz"): Question {
  const base: Question = { id: rid("q"), type: "question", input: "single_select", label: "", time_limit: GAME_DEFAULTS.time, points_mode: GAME_DEFAULTS.points };
  return changeKind(base, kind, true);
}

/** The ids of the right answers of a select question (empty when none chosen). */
export const rightIds = (q: Question): string[] => (Array.isArray(q.answer) ? (q.answer as unknown[]).map(String) : typeof q.answer === "string" && q.input !== "text" ? [q.answer] : []);
/** The accepted answers of a typed-answer question. */
export const acceptedOf = (q: Question): string[] => (Array.isArray(q.answer) ? (q.answer as unknown[]).map(String) : []);

/** Without the keys the kind has no use for. */
const strip = (q: Question, keys: string[]): Question => { const c = { ...q } as Record<string, unknown>; for (const k of keys) delete c[k]; return c as unknown as Question; };

/**
 * Switches a question to another kind and keeps what carries over: the text, the picture, the options (when both kinds have options), the time
 * (a typed answer needs 20 seconds at least). The right answer is kept only when it still means the same thing.
 */
export function changeKind(q: Question, kind: GameKind, fresh = false): Question {
  const cur = fresh ? null : kindOf(q);
  if (cur === kind) return q;
  return { ...build(q, kind), game_kind: kind } as Question;
}

const plain = () => [opt("Đáp án 1"), opt("Đáp án 2")];
function build(q: Question, kind: GameKind): Question {
  // Two options named Đúng and Sai are a true/false question whatever its input: a quiz never keeps them.
  const had = (q.options ?? []).length >= GAME_LIMITS.optionsMin ? q.options! : plain();
  const keepOptions = isTrueFalseLabels(had) ? plain() : had;
  const points = (q.points_mode as number | undefined) === 0 ? GAME_DEFAULTS.points : pointsOf(q);
  switch (kind) {
    case "quiz": {
      const right = rightIds(q);
      const first = right.find((id) => keepOptions.some((o) => o.id === id));
      const next = { ...strip(q, ["answer"]), input: "single_select", options: keepOptions, points_mode: points } as Question;
      return first ? { ...next, answer: first } : next;
    }
    case "multi": {
      const right = rightIds(q).filter((id) => keepOptions.some((o) => o.id === id));
      const next = { ...strip(q, ["answer"]), input: "multi_select", options: keepOptions, points_mode: points } as Question;
      return right.length ? { ...next, answer: right } : next;
    }
    case "true_false": {
      const tf = isTrueFalseLabels(q.options) ? q.options! : [opt(TRUE), opt(FALSE)];
      const right = rightIds(q).find((id) => tf.some((o) => o.id === id));
      const next = { ...strip(q, ["answer"]), input: "single_select", options: tf, points_mode: points } as Question;
      return right ? { ...next, answer: right } : next;
    }
    case "poll":
      return { ...strip(q, ["answer"]), input: "single_select", options: had, points_mode: 0 } as Question;
    case "type_answer":
      return { ...strip(q, ["options", "answer"]), input: "text", answer: [""], points_mode: points, time_limit: Math.max(timeOf(q), GAME_LIMITS.timeMinTyped) } as Question;
  }
}

/** The shortest time a kind allows. */
export const minTime = (kind: GameKind) => (kind === "type_answer" ? GAME_LIMITS.timeMinTyped : GAME_LIMITS.timeMin);
export const timeOf = (q: Question): number => (q.time_limit as number | undefined) ?? GAME_DEFAULTS.time;
export const pointsOf = (q: Question): number => (q.points_mode as number | undefined) ?? GAME_DEFAULTS.points;
export const setTime = (q: Question, seconds: number): Question => ({ ...q, time_limit: Math.min(GAME_LIMITS.timeMax, Math.max(minTime(kindOf(q)), Math.round(seconds))) });
/** Any whole number from 0 to 2000 (0 = not scored); a poll stays at 0. Not a number: the default. */
export const clampPoints = (points: number): number => (Number.isFinite(points) ? Math.min(POINTS_MAX, Math.max(0, Math.round(points))) : GAME_DEFAULTS.points);
export const setPoints = (q: Question, points: number): Question => ({ ...q, points_mode: kindOf(q) === "poll" ? 0 : clampPoints(points) });

/** A text cut to the limit (the input also has `maxLength`; this one covers a paste and a switch of kind). */
export const clampText = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s);

export function setLabel(q: Question, label: string): Question { return { ...q, label: clampText(label, GAME_LIMITS.label) }; }
export function setOptionLabel(q: Question, id: string, label: string): Question {
  return { ...q, options: (q.options ?? []).map((o) => (o.id === id ? { ...o, label: clampText(label, GAME_LIMITS.option) } : o)) };
}
export const canAddOption = (q: Question) => ["quiz", "multi", "poll"].includes(kindOf(q)) && (q.options ?? []).length < GAME_LIMITS.optionsMax;
export const canRemoveOption = (q: Question) => ["quiz", "multi", "poll"].includes(kindOf(q)) && (q.options ?? []).length > GAME_LIMITS.optionsMin;
export function addOption(q: Question): Question {
  if (!canAddOption(q)) return q;
  return { ...q, options: [...(q.options ?? []), opt(`Đáp án ${(q.options ?? []).length + 1}`)] };
}
export function removeOption(q: Question, id: string): Question {
  if (!canRemoveOption(q)) return q;
  const options = (q.options ?? []).filter((o) => o.id !== id);
  const right = rightIds(q).filter((x) => x !== id);
  const next = strip({ ...q, options }, ["answer"]);
  if (!right.length) return next;
  return { ...next, answer: kindOf(q) === "multi" ? right : right[0] } as Question;
}
/** Ticks or unticks a right answer: one choice for a quiz or a true/false, any number for a multi-answer quiz; a poll has none. */
export function toggleRight(q: Question, id: string): Question {
  const kind = kindOf(q);
  if (kind === "multi") {
    const cur = rightIds(q);
    const right = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    return right.length ? { ...q, answer: right } : (strip(q, ["answer"]) as Question);
  }
  if (kind === "quiz" || kind === "true_false") return rightIds(q)[0] === id ? (strip(q, ["answer"]) as Question) : { ...q, answer: id };
  return q;
}

export const canAddAccepted = (q: Question) => acceptedOf(q).length < GAME_LIMITS.acceptedMax;
export function setAccepted(q: Question, list: string[]): Question { return { ...q, answer: list.slice(0, GAME_LIMITS.acceptedMax).map((s) => clampText(s, GAME_LIMITS.accepted)) }; }

/** A question made right for the server: limits applied, the time and points inside what the kind allows, no answer on a poll, no stray right answer. */
export function tidy(q: Question): Question {
  const kind = kindOf(q);
  let r: Question = { ...q, label: clampText(q.label, GAME_LIMITS.label) };
  r = setTime(r, timeOf(r));
  if (kind === "poll") return strip({ ...r, points_mode: 0 }, ["answer"]);
  r = { ...r, points_mode: clampPoints(pointsOf(r)) };
  if (kind === "type_answer") return { ...strip(r, ["options"]), answer: acceptedOf(r).slice(0, GAME_LIMITS.acceptedMax).map((s) => clampText(s.trim(), GAME_LIMITS.accepted)) } as Question;
  const options = (r.options ?? []).slice(0, GAME_LIMITS.optionsMax).map((o) => ({ ...o, label: clampText(o.label, GAME_LIMITS.option) }));
  const ids = new Set(options.map((o) => o.id));
  const right = rightIds(r).filter((id) => ids.has(id));
  const out = strip({ ...r, options }, ["answer"]);
  if (!right.length) return out;
  return { ...out, answer: kind === "multi" ? right : right[0] } as Question;
}

/** The config as it goes to the server: only questions (a game has nothing else), each one tidied. */
export function tidyConfig(cfg: FormConfig): FormConfig {
  return { ...cfg, blocks: cfg.blocks.filter(isGameQuestion).map(tidy) };
}

/** What stops the draft from being saved or published at all (the server would refuse an empty option, so the editor does not send it). */
export function saveBlocker(cfg: FormConfig): string | null {
  const qs = cfg.blocks.filter(isGameQuestion);
  for (let i = 0; i < qs.length; i++) {
    if ((qs[i]!.options ?? []).some((o) => !o.label.trim())) return `Câu ${i + 1}: có đáp án chưa có nội dung.`;
  }
  return null;
}

/** Moves the question `id` to the place of the question `overId` (drag and drop). */
export function reorderQuestion(cfg: FormConfig, id: string, overId: string): FormConfig {
  const blocks = [...cfg.blocks];
  const i = blocks.findIndex((b) => b.id === id);
  const j = blocks.findIndex((b) => b.id === overId);
  if (i < 0 || j < 0 || i === j) return cfg;
  const [moved] = blocks.splice(i, 1);
  blocks.splice(j, 0, moved!);
  return { ...cfg, blocks };
}

/** A copy of a question with new ids (the question and each option; the right answer follows its option), put right after the original. */
export function duplicateQuestion(cfg: FormConfig, id: string): { cfg: FormConfig; copy: Question | null } {
  const i = cfg.blocks.findIndex((b) => b.id === id);
  const src = cfg.blocks[i];
  if (i < 0 || !src || !isGameQuestion(src)) return { cfg, copy: null };
  const map = new Map<string, string>();
  const options = src.options?.map((o) => { const n = rid("o_"); map.set(o.id!, n); return { ...o, id: n }; });
  const copy: Question = { ...src, id: rid("q"), ...(options ? { options } : {}) };
  if (typeof src.answer === "string" && map.has(src.answer)) copy.answer = map.get(src.answer)!;
  else if (Array.isArray(src.answer) && src.input !== "text") copy.answer = (src.answer as unknown[]).map((a) => map.get(String(a)) ?? String(a));
  const blocks = [...cfg.blocks];
  blocks.splice(i + 1, 0, copy);
  return { cfg: { ...cfg, blocks }, copy };
}

/** Moves a question up or down. */
export function moveQuestion(cfg: FormConfig, id: string, dir: -1 | 1): FormConfig {
  const blocks = [...cfg.blocks];
  const i = blocks.findIndex((b) => b.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= blocks.length) return cfg;
  [blocks[i], blocks[j]] = [blocks[j]!, blocks[i]!];
  return { ...cfg, blocks };
}

/** Can this file be a picture of a question? Returns the reason it cannot, or null. */
export function imageProblem(file: { type: string; size: number }): string | null {
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) return "Ảnh phải là JPEG, PNG, WebP hoặc GIF.";
  if (file.size > IMAGE_MAX_BYTES) return "Ảnh tối đa 5 MB.";
  return null;
}
