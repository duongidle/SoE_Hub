// The host screen's state and clock (design module14 6, 7), as plain functions so the phone screen (14E) can reuse the clock and the signal rules.
// The server is the only place that decides the state (`publicState`, apps/api game/state.ts); this keeps the copy the screen shows and says when it
// must be asked again: a `seq` that jumps, a `reload` signal, or a stream that was lost.

export type RoomStatus = "lobby" | "intro" | "question" | "reveal" | "leaderboard" | "ended" | "cancelled";
export type GameKind = "quiz" | "multi" | "true_false" | "poll" | "type_answer";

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
export interface RankEntry { rank: number; nickname: string; score: number; streak: number }
export interface RevealInfo { correct: string | string[] | null; counts: Record<string, number>; answered: number; right: number; wrong: number; none: number }
export interface PublicState {
  room_id: string;
  pin: string;
  seq: number;
  status: RoomStatus;
  time_up: boolean;
  trial: boolean;
  /** Who may play: `internal` (a signed-in account) or `public` (anybody with the PIN). */
  access?: "internal" | "public";
  /** The look of the screens (a theme id of theme.ts). */
  theme?: string;
  lock_join: boolean;
  server_now: string;
  question_index: number;
  question_total: number;
  question: PublicQuestion | null;
  answers_open_at: string | null;
  deadline: string | null;
  reveal: RevealInfo | null;
  leaderboard: RankEntry[] | null;
  podium: RankEntry[] | null;
  player_count: number;
}
export interface HostPlayer { player_id: string; user_id: string | null; nickname: string; score: number; streak: number; kicked: boolean }
export interface HostExtras { players: HostPlayer[]; answered: number }
export interface HostView { state: PublicState; host?: HostExtras }
export interface GameSignal { room_id: string; seq: number; kind: "state" | "players" | "answered" | "kick" | "reload"; audience: "all" | "host"; data?: unknown }

/** The same numbers as `INTRO_MS` and `GRACE_MS` in apps/api/src/modules/game/state.ts. */
export const INTRO_MS = 4000;
export const GRACE_MS = 500;
/** The host calls "reveal" this long after the deadline: the answers of the grace window are taken first. */
export const REVEAL_DELAY_MS = GRACE_MS + 100;

// ---- clock ---------------------------------------------------------------------------------------------------------

export interface Clock { offset: number; rtt: number }

/** Offset of the server clock from this machine: the server stamped `serverNow` somewhere between the request start `t0` and the answer `t1` (local ms). */
export function clockSample(serverNow: string | number, t0: number, t1: number = t0): Clock {
  const s = typeof serverNow === "number" ? serverNow : Date.parse(serverNow);
  return { offset: s - (t0 + t1) / 2, rtt: Math.max(0, t1 - t0) };
}
/** Keep the sample taken with the shortest round trip (its error is the smallest); the first one always counts. */
export const betterClock = (cur: Clock | null, next: Clock): Clock => (!cur || next.rtt <= cur.rtt ? next : cur);
/** The server's time now, given this machine's time. */
export const serverTime = (clock: Clock | null, localNow: number): number => localNow + (clock?.offset ?? 0);
/** Local time at which the server's clock reads `serverMs`. */
export const localTimeOf = (clock: Clock | null, serverMs: number): number => serverMs - (clock?.offset ?? 0);

// ---- what the screen shows now -----------------------------------------------------------------------------------------

export type Phase = "lobby" | "intro" | "question" | "reveal" | "leaderboard" | "ended" | "cancelled";

/** The database keeps `intro` until the host moves on; the intro ends by the clock (`answers_open_at`). One rule, the same as the server's `effective`. */
export function phaseOf(s: PublicState, serverNow: number): Phase {
  if (s.status === "intro" && s.answers_open_at && serverNow >= Date.parse(s.answers_open_at)) return "question";
  return s.status;
}
/** Milliseconds left to answer (0 when over); the full time while the intro runs. */
export function remainingMs(s: PublicState, serverNow: number): number {
  if (!s.deadline || !s.question) return 0;
  const open = s.answers_open_at ? Date.parse(s.answers_open_at) : serverNow;
  if (serverNow < open) return s.question.time_limit * 1000;
  return Math.max(0, Math.min(s.question.time_limit * 1000, Date.parse(s.deadline) - serverNow));
}
/** The number of the 3-2-1 count during the intro (4 s long: the last three seconds count down). 0 when the intro is over. */
export function introCount(s: PublicState, serverNow: number): number {
  if (!s.answers_open_at) return 0;
  const left = Date.parse(s.answers_open_at) - serverNow;
  return left <= 0 ? 0 : Math.min(3, Math.ceil(left / 1000));
}
/** Share of the intro that has passed, 0..1 (the progress bar). */
export function introProgress(s: PublicState, serverNow: number): number {
  if (!s.answers_open_at) return 0;
  return Math.min(1, Math.max(0, 1 - (Date.parse(s.answers_open_at) - serverNow) / INTRO_MS));
}

// ---- state kept by the screen ----------------------------------------------------------------------------------------

export interface HostModel {
  state: PublicState | null;
  players: HostPlayer[];
  /** Players who answered the question now open (host signal `answered`). */
  answered: number;
  clock: Clock | null;
  /** The screen has to ask for the state again (seq jumped, a `reload`, a lost stream). */
  needsReload: boolean;
  /** The highest `seq` any signal carried: a state older than this does not clear `needsReload`. */
  maxSeen: number;
  online: boolean;
  /** The ranking shown between questions and the one before it: the rows slide from the old places to the new. */
  board: { seq: number; rows: RankEntry[] } | null;
  prevBoard: RankEntry[] | null;
}

export const initialModel: HostModel = { state: null, players: [], answered: 0, clock: null, needsReload: true, maxSeen: -1, online: true, board: null, prevBoard: null };

/** Keeps the ranking of each question so the next one can slide from it. Called whenever a state is taken. */
function withBoard(m: HostModel, st: PublicState): HostModel {
  if (!st.leaderboard || m.board?.seq === st.seq) return m;
  return { ...m, prevBoard: m.board?.rows ?? null, board: { seq: st.seq, rows: st.leaderboard } };
}

export type HostAction =
  | { type: "view"; view: HostView; clock: Clock | null }
  | { type: "signal"; signal: GameSignal }
  | { type: "stream"; online: boolean }
  | { type: "reload" };

const countOf = (players: HostPlayer[]) => players.filter((p) => !p.kicked).length;

/** A state fetched from `game.room.state` or returned by a host command: take it unless the screen already has a newer one. */
function applyView(m: HostModel, view: HostView, clock: Clock | null): HostModel {
  const st = view.state;
  const next: HostModel = { ...m, clock: clock ? betterClock(m.clock, clock) : m.clock };
  if (m.state && st.seq < m.state.seq) return next;
  const sameQuestion = m.state && m.state.seq === st.seq;
  return withBoard({
    ...next,
    state: st,
    players: view.host ? view.host.players : m.players,
    answered: view.host ? view.host.answered : sameQuestion ? m.answered : 0,
    needsReload: st.seq < m.maxSeen,
    maxSeen: Math.max(m.maxSeen, st.seq),
  }, st);
}

export function hostReducer(m: HostModel, a: HostAction): HostModel {
  switch (a.type) {
    case "view":
      return applyView(m, a.view, a.clock);
    case "reload":
      return m.needsReload ? m : { ...m, needsReload: true };
    case "stream":
      // A stream that comes back has missed signals (pg_notify does not repeat them): ask for the state.
      return a.online ? { ...m, online: true, needsReload: true } : { ...m, online: false };
    case "signal": {
      const s = a.signal;
      const seen = Math.max(m.maxSeen, s.seq);
      const cur = m.state;
      if (s.kind === "reload") return { ...m, needsReload: true, maxSeen: seen };
      if (!cur) return { ...m, maxSeen: seen };
      if (s.kind === "state") {
        if (s.seq <= cur.seq) return m;
        const data = s.data as PublicState | undefined;
        // One step ahead and carrying the state: take it. Anything further ahead means a signal was lost.
        if (s.seq === cur.seq + 1 && data && typeof data === "object" && data.room_id === cur.room_id) {
          const changed = data.status !== cur.status || data.question_index !== cur.question_index;
          return withBoard({ ...m, state: data, maxSeen: seen, answered: changed ? 0 : m.answered, needsReload: m.needsReload && seen > data.seq }, data);
        }
        return { ...m, needsReload: true, maxSeen: seen };
      }
      // Signals that do not move `seq` (players, answered, kick) carry the current one; a larger one means a state signal was lost.
      if (s.seq > cur.seq) return { ...m, needsReload: true, maxSeen: seen };
      if (s.kind === "players") {
        const d = (s.data ?? {}) as { count?: number; nickname?: string; player_id?: string };
        if (!d.player_id || !d.nickname) return { ...m, needsReload: true };
        const known = m.players.some((p) => p.player_id === d.player_id);
        const players = known ? m.players.map((p) => (p.player_id === d.player_id ? { ...p, nickname: d.nickname!, kicked: false } : p)) : [...m.players, { player_id: d.player_id, user_id: null, nickname: d.nickname, score: 0, streak: 0, kicked: false }];
        return { ...m, players, state: { ...cur, player_count: typeof d.count === "number" ? d.count : countOf(players) } };
      }
      if (s.kind === "answered") {
        const d = (s.data ?? {}) as { answered?: number; players?: number };
        return { ...m, answered: typeof d.answered === "number" ? d.answered : m.answered, state: typeof d.players === "number" ? { ...cur, player_count: d.players } : cur };
      }
      if (s.kind === "kick") {
        const id = (s.data as { player_id?: string } | undefined)?.player_id;
        if (!id) return m;
        const players = m.players.map((p) => (p.player_id === id ? { ...p, kicked: true } : p));
        return { ...m, players, state: { ...cur, player_count: countOf(players) } };
      }
      return m;
    }
  }
}

// ---- how a question is drawn ----------------------------------------------------------------------------------------

/** The six answer tiles (design module14 1a): colour and shape per slot. The shape is a lucide icon name, the colour reaches 4.5:1 with white text. */
export const TILE_LOOKS = [
  { color: "#e11d48", shape: "star", name: "ngôi sao" },
  { color: "#2563eb", shape: "hexagon", name: "lục giác" },
  { color: "#c2410c", shape: "moon", name: "trăng" },
  { color: "#15803d", shape: "zap", name: "tia sét" },
  { color: "#a16207", shape: "cloud", name: "mây" },
  { color: "#0e7490", shape: "flower", name: "bông hoa" },
] as const;
export type TileShape = (typeof TILE_LOOKS)[number]["shape"] | "check" | "x";
export interface TileLook { color: string; shape: TileShape; name: string }
const LETTERS = "ABCDEF";

/** Look of option `index` of a question: Đúng/Sai are a green tick and a red cross; the others take the six tiles in order. */
export function tileLook(q: Pick<PublicQuestion, "kind" | "options">, index: number): TileLook {
  if (q.kind === "true_false") {
    const label = (q.options[index]?.label ?? "").trim().toLowerCase();
    if (label === "đúng") return { color: "#15803d", shape: "check", name: "dấu đúng" };
    if (label === "sai") return { color: "#e11d48", shape: "x", name: "dấu sai" };
  }
  return TILE_LOOKS[index % TILE_LOOKS.length]!;
}
export const tileAria = (q: Pick<PublicQuestion, "kind" | "options">, index: number) => `Đáp án ${LETTERS[index] ?? index + 1}, hình ${tileLook(q, index).name}`;

/** Font sizes in cqw (the stage width): a long question or answer shrinks so it never spills (design module14 1a). */
export const questionSize = (label: string) => (label.length > 90 ? 2.5 : label.length > 60 ? 2.9 : 3.2);
export const answerSize = (options: { label: string }[]) => {
  const m = Math.max(0, ...options.map((o) => o.label.length));
  return m > 50 ? 1.8 : m > 30 ? 2.1 : 2.5;
};

export const KIND_TEXT: Record<GameKind, string> = { quiz: "Quiz, 1 đáp án đúng", multi: "Quiz, nhiều đáp án đúng", true_false: "Đúng / Sai", poll: "Bình chọn", type_answer: "Gõ đáp án" };
export const pointsText = (mode: number) => (mode > 0 ? `${mode.toLocaleString("vi-VN")} điểm${mode === 2000 ? " (gấp đôi)" : ""}` : "Không tính điểm");
export const pinText = (pin: string) => (pin.length === 6 ? `${pin.slice(0, 3)} ${pin.slice(3)}` : pin);

/** Is the option part of the right answer? (choice questions; a poll has none) */
export const isRightOption = (r: RevealInfo | null, id: string) => !!r && r.correct !== null && (Array.isArray(r.correct) ? r.correct.includes(id) : r.correct === id);

/** The accepted answers of a typed question (the reveal gives them as a list). */
export const acceptedAnswers = (r: RevealInfo | null): string[] => (r && Array.isArray(r.correct) ? r.correct : r && typeof r.correct === "string" ? [r.correct] : []);

/** Bar heights of the reveal, in percent of the tallest bar. */
export function barHeights(values: number[]): number[] {
  const mx = Math.max(1, ...values);
  return values.map((v) => (v / mx) * 100);
}

export interface PodiumStep { rank: 1 | 2 | 3; entries: RankEntry[] }
/** The podium: one step per rank that has people (ties stand side by side on their step); drawn 2nd, 1st, 3rd. */
export function podiumSteps(p: RankEntry[] | null): PodiumStep[] {
  const by = new Map<number, RankEntry[]>();
  for (const e of p ?? []) if (e.rank >= 1 && e.rank <= 3) by.set(e.rank, [...(by.get(e.rank) ?? []), e]);
  const steps = ([1, 2, 3] as const).filter((r) => by.has(r)).map((r) => ({ rank: r, entries: by.get(r)! }));
  const order = [2, 1, 3];
  return steps.sort((a, b) => order.indexOf(a.rank) - order.indexOf(b.rank));
}

/** Where each leaderboard row slides from: the position it had in the board before (rows new to the board start at their own place). */
export function slideFrom(prev: string[] | null, now: RankEntry[]): number[] {
  return now.map((e, i) => {
    const at = prev ? prev.indexOf(e.nickname) : -1;
    return at >= 0 ? at : i;
  });
}

/** True when the error of a host command only means the screen was one step behind (the state is fetched again, no loud message). */
export function isStaleSeq(e: unknown): boolean {
  const x = e as { details?: { reason?: string } } | null;
  return x?.details?.reason === "stale_seq";
}
