import { describe, expect, it } from "vitest";
import {
  betterClock, clockSample, hostReducer, initialModel, introCount, localTimeOf, phaseOf, podiumSteps, remainingMs, serverTime, slideFrom, tileLook, type GameSignal, type HostModel, type PublicState,
} from "../src/pages/game/host-model";

const T0 = Date.parse("2026-12-18T10:00:00.000Z");
const base: PublicState = {
  room_id: "r1", pin: "123456", seq: 3, status: "lobby", time_up: false, trial: false, lock_join: false, server_now: new Date(T0).toISOString(), question_index: -1, question_total: 3,
  question: null, answers_open_at: null, deadline: null, reveal: null, leaderboard: null, podium: null, player_count: 0,
};
const q = { id: "q1", index: 0, kind: "quiz" as const, label: "Hỏi gì", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], multi: false, time_limit: 20, points_mode: 1000, has_image: false };
const loaded = (over: Partial<PublicState> = {}): HostModel => hostReducer(initialModel, { type: "view", view: { state: { ...base, ...over }, host: { players: [], answered: 0 } }, clock: { offset: 0, rtt: 10 } });
const sig = (kind: GameSignal["kind"], seq: number, data?: unknown): GameSignal => ({ room_id: "r1", seq, kind, audience: "all", data });

describe("clock", () => {
  it("takes the middle of the round trip and keeps the sample with the shortest trip", () => {
    const a = clockSample(T0 + 5000, T0, T0 + 200);
    expect(a.offset).toBe(4900);
    expect(a.rtt).toBe(200);
    const b = clockSample(T0 + 5000, T0, T0 + 20);
    expect(betterClock(a, b)).toBe(b);
    expect(betterClock(b, a)).toBe(b);
    expect(betterClock(null, a)).toBe(a);
  });
  it("converts between the two clocks both ways", () => {
    const c = { offset: 3000, rtt: 0 };
    expect(serverTime(c, 1000)).toBe(4000);
    expect(localTimeOf(c, 4000)).toBe(1000);
    expect(serverTime(null, 1000)).toBe(1000);
  });
});

describe("phase and countdown", () => {
  const intro = { ...base, status: "intro" as const, question_index: 0, question: q, answers_open_at: new Date(T0 + 4000).toISOString(), deadline: new Date(T0 + 24000).toISOString() };
  it("turns the intro into the open question by the clock", () => {
    expect(phaseOf(intro, T0 + 3999)).toBe("intro");
    expect(phaseOf(intro, T0 + 4000)).toBe("question");
    expect(phaseOf({ ...base }, T0)).toBe("lobby");
  });
  it("counts 3-2-1 in the intro and the time left in the question", () => {
    expect(introCount(intro, T0)).toBe(3);
    expect(introCount(intro, T0 + 1500)).toBe(3);
    expect(introCount(intro, T0 + 2500)).toBe(2);
    expect(introCount(intro, T0 + 3500)).toBe(1);
    expect(introCount(intro, T0 + 4000)).toBe(0);
    expect(remainingMs(intro, T0 + 1000)).toBe(20000);
    expect(remainingMs(intro, T0 + 14000)).toBe(10000);
    expect(remainingMs(intro, T0 + 99000)).toBe(0);
  });
});

describe("signals", () => {
  it("takes the next state and ignores one it already has", () => {
    const m = loaded();
    const next = { ...base, seq: 4, status: "intro" as const, question_index: 0, question: q };
    const a = hostReducer(m, { type: "signal", signal: sig("state", 4, next) });
    expect(a.state!.seq).toBe(4);
    expect(a.needsReload).toBe(false);
    expect(hostReducer(a, { type: "signal", signal: sig("state", 4, next) })).toBe(a);
    expect(hostReducer(a, { type: "signal", signal: sig("state", 3, base) })).toBe(a);
  });
  it("asks for the state when seq jumps or a reload comes", () => {
    const m = loaded();
    const jump = hostReducer(m, { type: "signal", signal: sig("state", 6, { ...base, seq: 6 }) });
    expect(jump.needsReload).toBe(true);
    expect(jump.state!.seq).toBe(3);
    expect(hostReducer(m, { type: "signal", signal: sig("reload", 0) }).needsReload).toBe(true);
    expect(hostReducer(m, { type: "signal", signal: sig("answered", 5, { answered: 1, players: 2 }) }).needsReload).toBe(true);
  });
  it("a state fetched after the jump clears the reload, an older one does not", () => {
    const m = hostReducer(loaded(), { type: "signal", signal: sig("state", 6, { ...base, seq: 6 }) });
    const old = hostReducer(m, { type: "view", view: { state: { ...base, seq: 5 } }, clock: null });
    expect(old.needsReload).toBe(true);
    const fresh = hostReducer(m, { type: "view", view: { state: { ...base, seq: 6 } }, clock: null });
    expect(fresh.needsReload).toBe(false);
    expect(fresh.state!.seq).toBe(6);
  });
  it("never goes back to an older state", () => {
    const m = loaded({ seq: 8 });
    expect(hostReducer(m, { type: "view", view: { state: { ...base, seq: 7 } }, clock: null }).state!.seq).toBe(8);
  });
  it("keeps the people in the lobby and counts them", () => {
    let m = loaded();
    m = hostReducer(m, { type: "signal", signal: sig("players", 3, { count: 1, nickname: "Lan", player_id: "u1" }) });
    m = hostReducer(m, { type: "signal", signal: sig("players", 3, { count: 2, nickname: "Mai", player_id: "u2" }) });
    m = hostReducer(m, { type: "signal", signal: sig("players", 3, { count: 2, nickname: "Mai", player_id: "u2" }) });
    expect(m.players.map((p) => p.nickname)).toEqual(["Lan", "Mai"]);
    expect(m.state!.player_count).toBe(2);
    m = hostReducer(m, { type: "signal", signal: sig("kick", 3, { player_id: "u1" }) });
    expect(m.players[0]!.kicked).toBe(true);
    expect(m.state!.player_count).toBe(1);
  });
  it("counts answers and resets them with the next question", () => {
    let m = loaded({ status: "question", question: q, question_index: 0 });
    m = hostReducer(m, { type: "signal", signal: sig("answered", 3, { answered: 7, players: 12 }) });
    expect(m.answered).toBe(7);
    expect(m.state!.player_count).toBe(12);
    m = hostReducer(m, { type: "signal", signal: sig("state", 4, { ...base, seq: 4, status: "reveal", question_index: 0, question: q }) });
    expect(m.answered).toBe(0);
  });
  it("a lost stream asks for the state when it is back", () => {
    const m = loaded();
    const off = hostReducer(m, { type: "stream", online: false });
    expect(off.online).toBe(false);
    expect(off.needsReload).toBe(false);
    const on = hostReducer(off, { type: "stream", online: true });
    expect(on.online).toBe(true);
    expect(on.needsReload).toBe(true);
  });
  it("remembers the board before so rows can slide", () => {
    const row = (nickname: string, score: number) => ({ rank: 1, nickname, score, streak: 0 });
    let m = loaded({ seq: 4, status: "leaderboard", leaderboard: [row("A", 10), row("B", 5)] });
    m = hostReducer(m, { type: "signal", signal: sig("state", 5, { ...base, seq: 5, status: "intro" }) });
    m = hostReducer(m, { type: "signal", signal: sig("state", 6, { ...base, seq: 6, status: "leaderboard", leaderboard: [row("B", 20), row("A", 10)] }) });
    expect(m.prevBoard!.map((e) => e.nickname)).toEqual(["A", "B"]);
    expect(slideFrom(m.prevBoard!.map((e) => e.nickname), m.board!.rows)).toEqual([1, 0]);
    expect(slideFrom(null, m.board!.rows)).toEqual([0, 1]);
  });
});

describe("drawing", () => {
  it("looks: six tiles by place, tick and cross for Đúng/Sai", () => {
    expect(tileLook({ kind: "quiz", options: [{ label: "x" }] }, 0).shape).toBe("star");
    expect(tileLook({ kind: "quiz", options: [] }, 5).shape).toBe("flower");
    const tf = { kind: "true_false" as const, options: [{ label: "Sai" }, { label: "Đúng" }] };
    expect(tileLook(tf, 0)).toMatchObject({ shape: "x", color: "#e11d48" });
    expect(tileLook(tf, 1)).toMatchObject({ shape: "check", color: "#15803d" });
  });
  it("podium: ties stand on one step, a missing rank has no step, order 2-1-3", () => {
    const e = (rank: number, nickname: string) => ({ rank, nickname, score: 100 - rank, streak: 0 });
    expect(podiumSteps([e(1, "A"), e(2, "B"), e(3, "C")]).map((s) => s.rank)).toEqual([2, 1, 3]);
    const tie = podiumSteps([e(1, "A"), e(1, "B"), e(3, "C")]);
    expect(tie.map((s) => s.rank)).toEqual([1, 3]);
    expect(tie[0]!.entries.map((x) => x.nickname)).toEqual(["A", "B"]);
    expect(podiumSteps(null)).toEqual([]);
  });
});
