import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, drainOutbox, fails } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { gamePoints } from "../src/modules/game/scoring";
import { sweepGameRooms } from "../src/modules/game/maintenance";
import { isRightAnswer } from "../src/modules/form/quiz";
import { answerText, playedIndexes } from "../src/modules/game/export";

let t: TestApp;
let org: Org;
let host: ReturnType<typeof as>;
let p1: ReturnType<typeof as>;
let p2: ReturnType<typeof as>;
let p3: ReturnType<typeof as>;
let stranger: ReturnType<typeof as>;

beforeAll(async () => {
  t = await makeApp({}, { sse: true });
  org = await seedOrg(t);
  host = as(t, org.userA1.id, "web");
  p1 = as(t, org.userA2.id, "web");
  p2 = as(t, org.userB1.id, "web");
  p3 = as(t, org.leaderA.id, "web");
  stranger = as(t, org.leaderB.id, "web");
});
afterAll(async () => {
  await t.close();
});
// A host holds at most 10 live rooms: every test starts from a clean slate.
beforeEach(async () => {
  await t.c.db.db.execute(sql`/*scope:system*/ UPDATE game_rooms SET status = 'cancelled', ended_at = now() WHERE status NOT IN ('ended', 'cancelled')`);
});

const q = (id: string, input: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input, label: `Câu ${id}`, ...extra });
const opts = (n = 3) => Array.from({ length: n }, (_, i) => ({ id: `o${i + 1}`, label: `Đáp án ${i + 1}` }));
const raw = (blocks: unknown[]) => ({ schema: "soe-form/1", title: "Game", description: "", appearance: {}, blocks });
const QUESTIONS = [
  q("q1", "single_select", { options: opts(3), answer: "o2", time_limit: 10, points_mode: 1000 }),
  q("q2", "multi_select", { options: opts(4), answer: ["o1", "o3"], time_limit: 15, points_mode: 2000 }),
  q("q3", "single_select", { options: opts(2), time_limit: 5, points_mode: 0 }),
  q("q4", "text", { answer: ["Hà Nội", "ha noi"], time_limit: 20, points_mode: 1000 }),
];
const run = (s: ReturnType<typeof sql>) => t.c.db.db.execute(s);

async function newGame(blocks: unknown[] = QUESTIONS, who = host) {
  const g = await who("game.game.create", { name: `Game ${randomUUID().slice(0, 6)}` });
  const cur = await who("form.form.get", { form_id: g.id });
  await who("form.form.save_draft", { form_id: g.id, config: raw(blocks), version: cur.version ?? undefined }).catch(async () => who("form.form.save_draft", { form_id: g.id, config: raw(blocks), version: 1 }));
  await who("form.form.publish", { form_id: g.id });
  return g.id as string;
}
/** A room with the given players joined and the first question open. */
async function started(players: ReturnType<typeof as>[], blocks?: unknown[]) {
  const formId = await newGame(blocks);
  const r = await host("game.room.open", { form_id: formId });
  const id = r.state.room_id as string;
  for (let n = 0; n < players.length; n++) await players[n]!("game.room.join", { pin: r.state.pin, nickname: `P${n + 1}` });
  const s = await host("game.room.start", { room_id: id, seq: r.state.seq });
  await open(id);
  return { formId, id, seq: s.state.seq as number };
}
/** The intro is over, the question is open for 10 more seconds. */
const open = (id: string, deadline = 10_000) =>
  run(sql`/*scope:system*/ UPDATE game_rooms SET answers_open_at = now() - interval '1 second', deadline = now() + (${deadline}::int * interval '1 millisecond') WHERE id = ${id}::uuid`);
const setElapsed = (id: string, userId: string, qi: number, ms: number) =>
  run(sql`/*scope:system*/ UPDATE game_answers SET elapsed_ms = ${ms}::int WHERE room_id = ${id}::uuid AND player_id = (SELECT id FROM game_players WHERE room_id = ${id}::uuid AND user_id = ${userId}::uuid) AND question_index = ${qi}::int`);
const seqOf = async (id: string) => ((await run(sql`/*scope:system*/ SELECT seq FROM game_rooms WHERE id = ${id}::uuid`)).rows[0] as { seq: number }).seq;

describe("points and the judge", () => {
  it("Kahoot points: full in the first half second, half at the end", () => {
    expect(gamePoints(1000, 20, 0)).toBe(1000);
    expect(gamePoints(1000, 20, 500)).toBe(1000);
    expect(gamePoints(1000, 20, 6000)).toBe(850);
    expect(gamePoints(1000, 20, 20_000)).toBe(500);
    expect(gamePoints(2000, 10, 5000)).toBe(1500);
    expect(gamePoints(1000, 20, 99_000)).toBe(500);
    expect(gamePoints(750, 20, 20_000)).toBe(375);
    expect(gamePoints(0, 20, 0)).toBe(0);
    expect(gamePoints(0, 20, 100)).toBe(0);
  });
  it("one judge for the quiz and the game: all or nothing, typed answers ignore case and accents", () => {
    const multi = { input: "multi_select", options: opts(4), answer: ["o1", "o3"] };
    expect(isRightAnswer(multi, ["o3", "o1"])).toBe(true);
    expect(isRightAnswer(multi, ["o1"])).toBe(false);
    expect(isRightAnswer(multi, ["o1", "o3", "o4"])).toBe(false);
    expect(isRightAnswer({ input: "single_select", options: opts(3), answer: "o2" }, "o2")).toBe(true);
    expect(isRightAnswer({ input: "single_select", options: opts(3), answer: "o2" }, "o1")).toBe(false);
    expect(isRightAnswer({ input: "text", answer: ["Hà Nội"] }, "  ha NOI ")).toBe(true);
    expect(isRightAnswer({ input: "text", answer: ["Hà Nội"] }, "")).toBe(false);
  });
  it("answer text of the export", () => {
    const sq = { id: "x", kind: "quiz", input: "single_select", label: "L", options: opts(3), answer: "o2", time_limit: 10, points_mode: 1000, image: null } as never;
    expect(answerText(sq, "o2")).toBe("B. Đáp án 2");
    expect(answerText({ ...(sq as object), input: "multi_select" } as never, ["o1", "o3"])).toBe("A. Đáp án 1, C. Đáp án 3");
    expect(answerText({ ...(sq as object), input: "text" } as never, "Hà Nội")).toBe("Hà Nội");
  });
  it("played questions leave out the skipped and the ones not reached", () => {
    const room = { questions: [1, 2, 3, 4], skipped: [1], currentIndex: 2 } as never;
    expect(playedIndexes(room, new Set([2]))).toEqual([0, 2]);
    expect(playedIndexes(room, new Set())).toEqual([0]);
  });
});

describe("game.answer.submit and scoring", () => {
  it("scores right, wrong and no answer; ties share a rank; me shows the gap to the one above", async () => {
    const { id, seq } = await started([p1, p2, p3]);
    const a1 = await p1("game.answer.submit", { room_id: id, question_index: 0, answer: "o2" });
    expect(a1).toMatchObject({ accepted: true, already_answered: false, revealed: false });
    await p2("game.answer.submit", { room_id: id, question_index: 0, answer: "o2" });
    // p1 fast, p2 at 5 s of 10.
    await setElapsed(id, org.userA2.id, 0, 300);
    await setElapsed(id, org.userB1.id, 0, 5000);
    const state = await host("game.room.state", { room_id: id });
    expect(state.state.status).toBe("question");
    expect(state.state.reveal).toBeNull();
    expect(JSON.stringify(state)).not.toContain("o2\"}");
    // p3 is the last one to answer, and wrong: the room reveals by itself.
    expect((await p3("game.answer.submit", { room_id: id, question_index: 0, answer: "o1" })).revealed).toBe(true);
    const rv = await host("game.room.state", { room_id: id });
    expect(rv.state.status).toBe("reveal");
    expect(rv.state.reveal.correct).toBe("o2");
    const me1 = await p1("game.player.me", { room_id: id });
    expect(me1).toMatchObject({ score: 1000, rank: 1, streak: 1, correct_count: 1, last: { question_index: 0, answered: true, correct: true, points: 1000 }, above: null });
    const me2 = await p2("game.player.me", { room_id: id });
    expect(me2).toMatchObject({ score: 750, rank: 2, above: { nickname: "P1", gap: 250 } });
    const me3 = await p3("game.player.me", { room_id: id });
    expect(me3).toMatchObject({ score: 0, rank: 3, streak: 0, last: { correct: false, points: 0 } });
    void seq;
  });

  it("no partial points for a multiple answer; a poll scores nothing; the ones who skip a question lose the streak", async () => {
    const { id } = await started([p1, p2]);
    await p1("game.answer.submit", { room_id: id, question_index: 0, answer: "o2" });
    await p2("game.answer.submit", { room_id: id, question_index: 0, answer: "o2" });
    await host("game.room.reveal", { room_id: id, seq: await seqOf(id) }).catch(() => null);
    let seq = await seqOf(id);
    await host("game.room.next", { room_id: id, seq });
    await host("game.room.next", { room_id: id, seq: await seqOf(id) });
    await open(id, 15_000);
    await p1("game.answer.submit", { room_id: id, question_index: 1, answer: ["o1", "o3"] });
    await p2("game.answer.submit", { room_id: id, question_index: 1, answer: ["o1"] }).catch(() => null);
    const me = async (u: ReturnType<typeof as>) => u("game.player.me", { room_id: id });
    await host("game.room.reveal", { room_id: id, seq: await seqOf(id) }).catch(() => null);
    expect((await me(p1)).last).toMatchObject({ correct: true });
    const m2 = await me(p2);
    expect(m2.last).toMatchObject({ correct: false, points: 0 });
    expect(m2.streak).toBe(0);
    // q3 is a poll: nothing is scored and nobody loses a streak.
    seq = await seqOf(id);
    await host("game.room.next", { room_id: id, seq });
    await host("game.room.next", { room_id: id, seq: await seqOf(id) });
    await open(id, 5000);
    await p1("game.answer.submit", { room_id: id, question_index: 2, answer: "o1" });
    const before = (await me(p1)).score;
    await host("game.room.reveal", { room_id: id, seq: await seqOf(id) });
    const after = await me(p1);
    expect(after.score).toBe(before);
    expect(after.last).toMatchObject({ answered: true, correct: null, points: 0 });
    expect(after.streak).toBe(2);
  });

  it("a typed answer is judged without case and accents", async () => {
    const { id } = await started([p1, p2], [QUESTIONS[3]]);
    await p1("game.answer.submit", { room_id: id, question_index: 0, answer: "  HA NOI " });
    await p2("game.answer.submit", { room_id: id, question_index: 0, answer: "Sài Gòn" });
    await host("game.room.reveal", { room_id: id, seq: await seqOf(id) }).catch(() => null);
    expect((await p1("game.player.me", { room_id: id })).last.correct).toBe(true);
    expect((await p2("game.player.me", { room_id: id })).last.correct).toBe(false);
  });

  it("answers once, only while the question is open, only a real answer, only on the web, only a player", async () => {
    const { id } = await started([p1, p2, p3]);
    await p1("game.answer.submit", { room_id: id, question_index: 0, answer: "o2" });
    expect(await p1("game.answer.submit", { room_id: id, question_index: 0, answer: "o1" })).toMatchObject({ already_answered: true });
    expect((await fails(p1("game.answer.submit", { room_id: id, question_index: 1, answer: "o1" }))).details.reason).toBe("question_closed");
    expect((await fails(p2("game.answer.submit", { room_id: id, question_index: 0, answer: "nope" }))).details.reason).toBe("bad_answer");
    expect((await fails(p2("game.answer.submit", { room_id: id, question_index: 0, answer: ["o1", "o2"] }))).details.reason).toBe("bad_answer");
    expect((await fails(as(t, org.userA2.id, "api")("game.answer.submit", { room_id: id, question_index: 0, answer: "o1" }))).details.reason).toBe("game_no_ai");
    expect((await fails(as(t, org.userA2.id, "mcp")("game.answer.submit", { room_id: id, question_index: 0, answer: "o1" }))).details.reason).toBe("game_no_ai");
    expect((await fails(stranger("game.answer.submit", { room_id: id, question_index: 0, answer: "o1" }))).code).toBe("forbidden");
    expect((await fails(host("game.answer.submit", { room_id: id, question_index: 0, answer: "o1" }))).code).toBe("forbidden");
    // past the deadline and the grace
    await open(id, -2000);
    expect((await fails(p2("game.answer.submit", { room_id: id, question_index: 0, answer: "o1" }))).details.reason).toBe("question_closed");
    // ...but a moment past the deadline (within the grace) is still taken
    await open(id, -200);
    expect(await p2("game.answer.submit", { room_id: id, question_index: 0, answer: "o1" })).toMatchObject({ accepted: true });
  });

  it("everybody answered: the room reveals by itself and the host hears 'answered'", async () => {
    const heard: Record<string, unknown>[] = [];
    t.sse!.subscribeGame((s) => {
      if (s) heard.push(s);
    });
    const { id } = await started([p1, p2]);
    await p1("game.answer.submit", { room_id: id, question_index: 0, answer: "o2" });
    expect((await host("game.room.state", { room_id: id })).state.status).toBe("question");
    const last = await p2("game.answer.submit", { room_id: id, question_index: 0, answer: "o1" });
    expect(last.revealed).toBe(true);
    const s = await host("game.room.state", { room_id: id });
    expect(s.state.status).toBe("reveal");
    expect(s.host.answered).toBe(2);
    await new Promise((r) => setTimeout(r, 150));
    expect(heard.some((x) => x.room_id === id && x.kind === "answered" && x.audience === "host")).toBe(true);
    // the host revealing after the automatic reveal is refused by the clock of seq
    expect((await fails(host("game.room.reveal", { room_id: id, seq: 1 }))).code).toBe("conflict");
  });

  it("a skipped question is not scored", async () => {
    const { id } = await started([p1, p2]);
    await p1("game.answer.submit", { room_id: id, question_index: 0, answer: "o2" });
    await host("game.room.skip", { room_id: id, seq: await seqOf(id) });
    expect((await p1("game.player.me", { room_id: id })).score).toBe(0);
    expect((await p1("game.player.me", { room_id: id })).last).toBeNull();
  });

  it("me: reconnect sees the answer already given; a stranger and a kicked player are refused", async () => {
    const { id } = await started([p1, p2]);
    await p1("game.answer.submit", { room_id: id, question_index: 0, answer: "o3" });
    expect((await p1("game.player.me", { room_id: id })).current).toMatchObject({ question_index: 0, answered: true, answer: "o3" });
    expect((await p2("game.player.me", { room_id: id })).current).toMatchObject({ answered: false });
    expect((await fails(stranger("game.player.me", { room_id: id }))).code).toBe("forbidden");
    await host("game.room.kick", { room_id: id, user_id: org.userB1.id });
    expect((await fails(p2("game.player.me", { room_id: id }))).details.reason).toBe("kicked");
    expect((await fails(p2("game.answer.submit", { room_id: id, question_index: 0, answer: "o1" }))).details.reason).toBe("kicked");
  });
});

describe("results, history, media, sweep", () => {
  it("results for the host and the owner of the game; not for others; history without trial rooms", async () => {
    const { id, formId } = await started([p1, p2]);
    await p1("game.answer.submit", { room_id: id, question_index: 0, answer: "o2" });
    await p2("game.answer.submit", { room_id: id, question_index: 0, answer: "o1" });
    const r = await host("game.room.results", { room_id: id });
    expect(r.players.map((p: { nickname: string }) => p.nickname)).toEqual(["P1", "P2"]);
    expect(r.questions[0]).toMatchObject({ answered: 2, right: 1, wrong: 1, counts: { o1: 1, o2: 1, o3: 0 } });
    expect(r.questions[0].correct).not.toBeNull();
    expect((await fails(stranger("game.room.results", { room_id: id }))).code).toBe("not_found");
    expect((await fails(p1("game.room.results", { room_id: id }))).code).toBe("not_found");
    const h = (await host("game.room.history", { form_id: formId })).items;
    expect(h.map((x: { room_id: string }) => x.room_id)).toContain(id);
    const trial = await host("game.room.open", { form_id: formId, trial: true });
    expect((await host("game.room.history", { form_id: formId })).items.some((x: { room_id: string }) => x.room_id === trial.state.room_id)).toBe(false);
    expect((await stranger("game.room.history", { form_id: formId })).items).toEqual([]);
  });

  it("media: only the host; a question without a picture gives no link", async () => {
    const { id } = await started([p1]);
    expect(await host("game.room.media", { room_id: id })).toEqual({ url: null, expires_at: null });
    expect((await fails(p1("game.room.media", { room_id: id }))).code).toBe("not_found");
    expect((await fails(host("game.room.media", { room_id: id, question_index: 3 }))).details.reason).toBe("not_yet");
  });

  it("the sweep deletes old finished rooms and closes the idle ones", async () => {
    const a = await started([p1]);
    const b = await started([p1]);
    const c = await started([p1]);
    await host("game.room.end", { room_id: a.id, seq: await seqOf(a.id) });
    await run(sql`/*scope:system*/ UPDATE game_rooms SET ended_at = now() - interval '61 days' WHERE id = ${a.id}::uuid`);
    await run(sql`/*scope:system*/ UPDATE game_rooms SET created_at = now() - interval '7 hours', answers_open_at = now() - interval '7 hours', deadline = now() - interval '7 hours' WHERE id = ${b.id}::uuid`);
    const r = await sweepGameRooms(t.c.db.db);
    expect(r.deleted).toBeGreaterThanOrEqual(1);
    expect(r.closed).toBeGreaterThanOrEqual(1);
    expect((await run(sql`/*scope:system*/ SELECT 1 FROM game_rooms WHERE id = ${a.id}::uuid`)).rows).toHaveLength(0);
    expect(((await run(sql`/*scope:system*/ SELECT status FROM game_rooms WHERE id = ${b.id}::uuid`)).rows[0] as { status: string }).status).toBe("ended");
    expect(((await run(sql`/*scope:system*/ SELECT status FROM game_rooms WHERE id = ${c.id}::uuid`)).rows[0] as { status: string }).status).not.toBe("ended");
  });

  it("the ended room emits game.room.ended; a trial or a cancelled room does not", async () => {
    const a = await started([p1]);
    await host("game.room.end", { room_id: a.id, seq: await seqOf(a.id) });
    const b = await started([p1]);
    await host("game.room.end", { room_id: b.id, seq: await seqOf(b.id), cancel: true });
    await drainOutbox(t);
    const ev = (await run(sql`SELECT aggregate_id FROM outbox WHERE event = 'game.room.ended' AND aggregate_id IN (${a.id}, ${b.id})`)).rows as { aggregate_id: string }[];
    expect(ev.map((x) => x.aggregate_id)).toEqual([a.id]);
  });
});
