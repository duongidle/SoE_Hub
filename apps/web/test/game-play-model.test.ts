import { describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/api";
import type { PublicState } from "../src/pages/game/host-model";
import { answerPayload, cleanNickname, cleanPin, gapText, isKicked, jitterMs, joinErrorText, type MeView, needsMe, readMemory, resultOf, storedAnswer, toggleSelection } from "../src/pages/game/play-model";

const q = { id: "q1", index: 1, kind: "quiz" as const, label: "Hỏi gì", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], multi: false, time_limit: 20, points_mode: 1000, has_image: false };
const st = (over: Partial<PublicState> = {}): PublicState => ({
  room_id: "r1", pin: "123456", seq: 5, status: "reveal", time_up: false, trial: false, lock_join: false, server_now: "2026-12-18T10:00:00.000Z", question_index: 1, question_total: 3,
  question: q, answers_open_at: null, deadline: null, reveal: null, leaderboard: null, podium: null, player_count: 2, ...over,
});
const me = (over: Partial<MeView> = {}): MeView => ({ nickname: "Vy", score: 900, rank: 2, players: 3, streak: 1, correct_count: 1, last: { question_index: 1, answered: true, correct: true, points: 900 }, above: { nickname: "Hà", gap: 120 }, current: null, seq: 5, ...over });
const err = (status: number, reason?: string) => new ApiError(status, { error: { code: "x", message: "m", details: reason ? { reason } : undefined } } as never);

describe("entry", () => {
  it("keeps digits only, 6 at most; the nickname is trimmed, single-spaced and cut at 20", () => {
    expect(cleanPin("12a 34-56789")).toBe("123456");
    expect(cleanNickname("  Hà   Vy  ")).toBe("Hà Vy");
    expect(cleanNickname("x".repeat(30))).toHaveLength(20);
  });
  it("remembers only the room per PIN, and survives bad data", () => {
    const store = (v: string | null) => ({ getItem: () => v });
    expect(readMemory(store('{"room_id":"r1"}'), "123456")).toEqual({ roomId: "r1" });
    expect(readMemory(store('{"nickname":"Vy"}'), "123456")).toBeNull();
    expect(readMemory(store("không phải json"), "123456")).toBeNull();
    expect(readMemory(store(null), "123456")).toBeNull();
  });
  it("says the join errors in short words", () => {
    expect(joinErrorText(err(409, "locked"))).toBe("Phòng đã khoá.");
    expect(joinErrorText(err(409, "nickname_taken"))).toBe("Biệt danh đã có người dùng.");
    expect(joinErrorText(err(403, "kicked"))).toBe("Đã bị mời ra khỏi phòng.");
    expect(joinErrorText(err(404))).toBe("Không có phòng với mã PIN này.");
    expect(isKicked(err(403, "kicked"))).toBe(true);
    expect(isKicked(err(403, "other"))).toBe(false);
  });
  it("spreads the calls over 0 to 300 ms", () => {
    expect(jitterMs(() => 0)).toBe(0);
    expect(jitterMs(() => 0.999999)).toBe(300);
  });
});

describe("answer", () => {
  it("single choice takes the tapped option alone; multi toggles", () => {
    expect(toggleSelection({ multi: false }, ["a"], "b")).toEqual(["b"]);
    expect(toggleSelection({ multi: true }, ["a"], "b")).toEqual(["a", "b"]);
    expect(toggleSelection({ multi: true }, ["a", "b"], "a")).toEqual(["b"]);
  });
  it("builds what is sent, or nothing", () => {
    expect(answerPayload({ kind: "quiz", multi: false }, ["a"], "")).toBe("a");
    expect(answerPayload({ kind: "multi", multi: true }, ["a", "b"], "")).toEqual(["a", "b"]);
    expect(answerPayload({ kind: "multi", multi: true }, [], "")).toBeNull();
    expect(answerPayload({ kind: "type_answer", multi: false }, [], "  mrr  ")).toBe("mrr");
    expect(answerPayload({ kind: "type_answer", multi: false }, [], "   ")).toBeNull();
    expect(answerPayload({ kind: "type_answer", multi: false }, [], "x".repeat(40))).toHaveLength(20);
  });
  it("reads back the answer the server kept", () => {
    expect(storedAnswer({ kind: "quiz" }, "a")).toEqual(["a"]);
    expect(storedAnswer({ kind: "multi" }, ["a", "b"])).toEqual(["a", "b"]);
    expect(storedAnswer({ kind: "type_answer" }, "mrr")).toBe("mrr");
    expect(storedAnswer({ kind: "quiz" }, null)).toBeNull();
  });
});

describe("own numbers", () => {
  it("asks at once when there is nothing, and again only when they are older than the state", () => {
    expect(needsMe(st(), null)).toBe(true);
    expect(needsMe(st(), me({ seq: 5 }))).toBe(false);
    expect(needsMe(st({ seq: 6 }), me({ seq: 5 }))).toBe(true);
    expect(needsMe(st({ seq: 7, status: "ended" }), me({ seq: 5 }))).toBe(true);
    expect(needsMe(st({ seq: 7, status: "question" }), me({ seq: 5 }))).toBe(false);
  });
  it("the ranking asks again only when the numbers do not hold the question just played", () => {
    expect(needsMe(st({ seq: 6, status: "leaderboard" }), me({ seq: 5 }))).toBe(false);
    expect(needsMe(st({ seq: 6, status: "leaderboard", question_index: 2 }), me({ seq: 5 }))).toBe(true);
  });
});

describe("result of a reveal", () => {
  it("says nothing before the numbers of this reveal arrived", () => {
    expect(resultOf(st(), null).kind).toBe("loading");
    expect(resultOf(st({ seq: 6 }), me({ seq: 5 })).kind).toBe("loading");
  });
  it("right, wrong, no answer", () => {
    expect(resultOf(st(), me())).toEqual({ kind: "right", points: 900, streak: 1 });
    expect(resultOf(st(), me({ last: { question_index: 1, answered: true, correct: false, points: 0 } })).kind).toBe("wrong");
    expect(resultOf(st(), me({ last: { question_index: 1, answered: false, correct: false, points: 0 } })).kind).toBe("timeout");
  });
  it("a poll has no right or wrong; a skipped question has no result", () => {
    const poll = st({ question: { ...q, kind: "poll", points_mode: 0 } });
    expect(resultOf(poll, me({ last: { question_index: 1, answered: true, correct: null, points: 0 } })).kind).toBe("voted");
    expect(resultOf(poll, me({ last: { question_index: 1, answered: false, correct: null, points: 0 } })).kind).toBe("no_vote");
    expect(resultOf(st(), me({ last: null })).kind).toBe("skipped");
  });
  it("the gap line names the person in front", () => {
    expect(gapText(me())).toBe("Kém Hà 120 điểm");
    expect(gapText(me({ above: null }))).toBeNull();
    expect(gapText(null)).toBeNull();
  });
});
