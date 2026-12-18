import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, fails } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { FormConfigSchema, checkGame } from "../src/modules/form/config";
import { sweepGameRooms } from "../src/modules/game/maintenance";

let t: TestApp;
let org: Org;
let host: ReturnType<typeof as>;
let p1: ReturnType<typeof as>;
let p2: ReturnType<typeof as>;
let p3: ReturnType<typeof as>;
let guest: ReturnType<typeof as>;
const signals: Record<string, unknown>[] = [];

beforeAll(async () => {
  t = await makeApp({}, { sse: true });
  org = await seedOrg(t);
  host = as(t, org.userA1.id, "web");
  p1 = as(t, org.userA2.id, "web");
  p2 = as(t, org.userB1.id, "web");
  p3 = as(t, org.leaderA.id, "web");
  guest = as(t, org.guestData.id, "web");
  t.sse!.subscribeGame((s) => {
    if (s) signals.push(s);
  });
});
afterAll(async () => {
  await t.close();
});

const q = (id: string, input: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input, label: `Câu ${id}`, ...extra });
const opts = (n = 3) => Array.from({ length: n }, (_, i) => ({ id: `o${i + 1}`, label: `Đáp án ${i + 1}` }));
const cfgOf = (blocks: unknown[]) => FormConfigSchema.parse({ schema: "soe-form/1", title: "Game", description: "", appearance: {}, blocks });
const raw = (blocks: unknown[]) => ({ schema: "soe-form/1", title: "Game", description: "", appearance: {}, blocks });

/** Two quiz questions: o2 is right in the first, o1 and o3 in the second (multi); a poll third. */
const QUESTIONS = [
  q("q1", "single_select", { options: opts(3), answer: "o2", time_limit: 10, points_mode: 1000 }),
  q("q2", "multi_select", { options: opts(4), answer: ["o1", "o3"], time_limit: 15, points_mode: 2000 }),
  q("q3", "single_select", { options: opts(2), time_limit: 5, points_mode: 0 }),
];

async function newGame(blocks: unknown[] = QUESTIONS, who = host) {
  const g = await who("game.game.create", { name: `Game ${randomUUID().slice(0, 6)}` });
  await who("form.form.save_draft", { form_id: g.id, config: raw(blocks), version: 1 });
  await who("form.form.publish", { form_id: g.id });
  return g.id as string;
}
const run = (s: ReturnType<typeof sql>) => t.c.db.db.execute(s);
const room = async (id: string) => (await run(sql`/*scope:system*/ SELECT * FROM game_rooms WHERE id = ${id}::uuid`)).rows[0] as Record<string, unknown> | undefined;

async function openRoom(opts: { trial?: boolean; blocks?: unknown[] } = {}) {
  const formId = await newGame(opts.blocks);
  const r = await host("game.room.open", { form_id: formId, trial: opts.trial });
  return { formId, id: r.state.room_id as string, pin: r.state.pin as string, seq: r.state.seq as number };
}
const waitFor = async (pred: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error("timeout waiting for a signal");
    await new Promise((r) => setTimeout(r, 20));
  }
};
/** Moves the clock of a question: the intro is over (or the deadline is past) without waiting. */
const shift = (id: string, o: { open?: number; deadline?: number }) =>
  run(sql`/*scope:system*/ UPDATE game_rooms SET answers_open_at = now() + (${o.open ?? -5000}::int * interval '1 millisecond'), deadline = now() + (${o.deadline ?? 5000}::int * interval '1 millisecond') WHERE id = ${id}::uuid`);

describe("checkGame", () => {
  const issues = (blocks: unknown[]) => checkGame(cfgOf(blocks)).map((i) => i.code);
  it("accepts a good game", () => expect(checkGame(cfgOf(QUESTIONS))).toEqual([]));
  it("needs questions, flat blocks, known inputs", () => {
    expect(issues([])).toContain("game_empty");
    expect(issues([{ id: "g1", type: "group", blocks: [] }, QUESTIONS[0]])).toContain("game_flat");
    expect(issues([{ id: "pb", type: "page_break" }, QUESTIONS[0]])).toContain("game_flat");
    expect(issues([q("x", "number", { answer: 3 })])).toContain("game_input");
    expect(issues([q("x", "single_select", { options: opts(2), answer: "o1", show_if: { field: "q1", op: "eq", value: "o1" } })])).toContain("game_condition");
  });
  it("limits the text, the options, the time", () => {
    expect(issues([q("x", "single_select", { options: opts(2), answer: "o1", label: "a".repeat(121) })])).toContain("game_label");
    expect(issues([q("x", "single_select", { options: [{ id: "o1", label: "a".repeat(76) }, ...opts(2).slice(1)], answer: "o2" })])).toContain("game_option_label");
    expect(issues([q("x", "single_select", { options: opts(1), answer: "o1" })])).toContain("game_options");
    expect(issues([q("x", "single_select", { options: opts(7), answer: "o1" })])).toContain("game_options");
    expect(issues([q("x", "single_select", { options: [{ label: "A" }, { label: "B" }], answer: "o1" })])).toContain("game_option_id");
  });
  it("needs a right answer for a question with points; a poll has none and 0 points", () => {
    expect(issues([q("x", "single_select", { options: opts(3), points_mode: 1000 })])).toContain("game_points");
    expect(issues([q("x", "single_select", { options: opts(3), points_mode: 0 })])).toEqual([]);
    expect(issues([q("x", "single_select", { options: opts(3), answer: "nope" })])).toContain("game_answer");
    expect(issues([q("x", "single_select", { options: opts(3), answer: ["o1", "o2"] })])).toContain("game_answer");
    expect(issues([q("x", "multi_select", { options: opts(3), answer: [] })])).toContain("game_answer");
  });
  it("typed answer: 1-4 accepted answers of at most 20 characters, 20 s at least", () => {
    expect(issues([q("x", "text", { answer: ["Hà Nội"], time_limit: 30 })])).toEqual([]);
    expect(issues([q("x", "text", { answer: ["Hà Nội"], time_limit: 10 })])).toContain("game_time");
    expect(issues([q("x", "text", { answer: [] })])).toContain("game_answer");
    expect(issues([q("x", "text", { answer: ["a", "b", "c", "d", "e"] })])).toContain("game_answer");
    expect(issues([q("x", "text", { answer: ["a".repeat(21)] })])).toContain("game_answer");
  });
  it("at most 100 questions", () => {
    const many = Array.from({ length: 101 }, (_, i) => q(`q${i}`, "single_select", { options: opts(2), answer: "o1" }));
    expect(issues(many)).toContain("game_too_many");
  });
});

describe("games and forms", () => {
  it("a game does not show in form.form.list; game.game.list shows it", async () => {
    const id = await newGame();
    const forms = (await host("form.form.list", {})).items as { id: string }[];
    expect(forms.some((f) => f.id === id)).toBe(false);
    const games = (await host("game.game.list", {})).items as { id: string; question_count: number; published_version: number; has_unpublished: boolean }[];
    const g = games.find((x) => x.id === id)!;
    expect(g).toMatchObject({ question_count: 3, published_version: 1, has_unpublished: false });
  });
  it("a normal form is not in game.game.list", async () => {
    const f = await host("form.form.create", { name: "Form thường" });
    const games = (await host("game.game.list", {})).items as { id: string }[];
    expect(games.some((g) => g.id === f.id)).toBe(false);
  });
  it("publishing a bad game fails with the issues; the game stays unpublished", async () => {
    const g = await host("game.game.create", { name: "Hỏng" });
    await host("form.form.save_draft", { form_id: g.id, config: raw([q("x", "single_select", { options: opts(3), points_mode: 1000 })]), version: 1 });
    const e = await fails(host("form.form.publish", { form_id: g.id }));
    expect(e.code).toBe("validation_error");
    expect(e.details.issues[0].code).toBe("game_points");
    const games = (await host("game.game.list", {})).items as { id: string; published_version: number }[];
    expect(games.find((x) => x.id === g.id)!.published_version).toBe(0);
  });
  it("a picture must be a ready image file of the owner", async () => {
    const g = await host("game.game.create", { name: "Ảnh" });
    await host("form.form.save_draft", { form_id: g.id, config: raw([q("x", "single_select", { options: opts(2), answer: "o1", image: randomUUID() })]), version: 1 });
    expect((await fails(host("form.form.publish", { form_id: g.id }))).details.issues[0].code).toBe("game_image_missing");
  });
  it("a game is never open to fill through its code", async () => {
    const id = await newGame();
    const code = ((await run(sql`/*scope:system*/ SELECT code FROM forms WHERE id = ${id}::uuid`)).rows[0] as { code: string }).code;
    const status = ((await run(sql`/*scope:system*/ SELECT status FROM forms WHERE id = ${id}::uuid`)).rows[0] as { status: string }).status;
    expect(status).toBe("draft");
    const got = await p1("form.fill.get", { code }).catch((e) => ({ error: e.code }));
    expect(JSON.stringify(got)).not.toContain("Câu q1");
  });
});

describe("room: open and join", () => {
  it("opens a room with a 6-digit PIN and keeps the snapshot (the host sees it, the answer never leaves)", async () => {
    const r = await openRoom();
    expect(r.pin).toMatch(/^\d{6}$/);
    const row = await room(r.id);
    expect((row!.questions as { answer: unknown }[])[0]!.answer).toBe("o2");
    expect(row!.status).toBe("lobby");
  });
  it("only the owner opens a room, only a published game", async () => {
    const formId = await newGame();
    expect((await fails(p1("game.room.open", { form_id: formId }))).code).toBe("not_found");
    const g = await host("game.game.create", { name: "Chưa phát hành" });
    expect((await fails(host("game.room.open", { form_id: g.id }))).details.reason).toBe("not_published");
    const f = await host("form.form.create", { name: "Form" });
    expect((await fails(host("game.room.open", { form_id: f.id }))).code).toBe("not_found");
  });
  it("PINs of two open rooms differ", async () => {
    const a = await openRoom();
    const b = await openRoom();
    expect(a.pin).not.toBe(b.pin);
  });
  it("a player joins by PIN; the nickname is unique in the room whatever the case", async () => {
    const r = await openRoom();
    const j = await p1("game.room.join", { pin: r.pin, nickname: "  Hà Vy " });
    expect(j.nickname).toBe("Hà Vy");
    expect((await fails(p2("game.room.join", { pin: r.pin, nickname: "hÀ vY" }))).details.reason).toBe("nickname_taken");
    expect((await p2("game.room.join", { pin: r.pin, nickname: "Minh" })).nickname).toBe("Minh");
    // The same person again keeps the first nickname.
    expect((await p1("game.room.join", { pin: r.pin, nickname: "Khác" })).nickname).toBe("Hà Vy");
  });
  it("checks the nickname length and the PIN", async () => {
    const r = await openRoom();
    expect((await fails(p1("game.room.join", { pin: r.pin, nickname: "" }))).code).toBe("validation_error");
    expect((await fails(p1("game.room.join", { pin: r.pin, nickname: "a".repeat(21) }))).code).toBe("validation_error");
    expect((await fails(p1("game.room.join", { pin: "12", nickname: "A" }))).code).toBe("validation_error");
    expect((await fails(p1("game.room.join", { pin: "000000", nickname: "A" }))).code).toBe("not_found");
  });
  it("a Guest with an account plays an internal room, but does not open or write; the host cannot join its own room", async () => {
    const r = await openRoom();
    expect((await guest("game.room.join", { pin: r.pin, nickname: "Khách" })).nickname).toBe("Khách");
    expect((await fails(guest("game.room.start", { room_id: r.id, seq: 0 }))).code).toBe("forbidden");
    expect((await fails(guest("game.game.list"))).code).toBe("forbidden");
    expect((await fails(host("game.room.join", { pin: r.pin, nickname: "Host" }))).details.reason).toBe("is_host");
  });
  it("at most 10 rooms a host leaves open", async () => {
    const formId = await newGame();
    const opened: string[] = [];
    let blocked = false;
    for (let i = 0; i < 12; i++) {
      try {
        opened.push((await host("game.room.open", { form_id: formId })).state.room_id);
      } catch (e) {
        expect((e as { details?: { reason?: string } }).details?.reason).toBe("too_many_rooms");
        blocked = true;
        break;
      }
    }
    expect(blocked).toBe(true);
    for (const id of opened) await run(sql`/*scope:system*/ UPDATE game_rooms SET status = 'cancelled', ended_at = now() WHERE id = ${id}::uuid`);
    await run(sql`/*scope:system*/ UPDATE game_rooms SET status = 'cancelled', ended_at = now() WHERE host_id = ${org.userA1.id}::uuid AND status NOT IN ('ended', 'cancelled')`);
  });
});

describe("room: the flow", () => {
  it("lobby -> intro -> question -> reveal -> leaderboard -> ... -> ended, never showing the answer while the question is open", async () => {
    const r = await openRoom();
    await p1("game.room.join", { pin: r.pin, nickname: "Một" });
    await p2("game.room.join", { pin: r.pin, nickname: "Hai" });
    let seq = r.seq;
    const st = await host("game.room.start", { room_id: r.id, seq });
    expect(st.state.status).toBe("intro");
    expect(st.state.seq).toBe(seq + 1);
    seq = st.state.seq;
    // The intro: the question is shown, the buttons are not open yet.
    expect(st.state.question).toMatchObject({ id: "q1", index: 0, kind: "quiz", time_limit: 10, points_mode: 1000, multi: false });
    expect(st.state.question.options).toHaveLength(3);
    expect(st.host.players).toHaveLength(2);
    // The clock opens the question.
    await shift(r.id, { open: -100, deadline: 9900 });
    const open = await p1("game.room.state", { room_id: r.id });
    expect(open.state.status).toBe("question");
    expect(open.state.time_up).toBe(false);
    expect(open.host).toBeUndefined();
    const leaked = JSON.stringify(open);
    expect(leaked).not.toContain('"answer"');
    expect(leaked).not.toContain('"correct"');
    expect(open.state.reveal).toBeNull();
    // Past the deadline + 0.5 s the state says time is up, though nobody called reveal.
    await shift(r.id, { open: -20000, deadline: -1000 });
    expect((await p1("game.room.state", { room_id: r.id })).state.time_up).toBe(true);
    const rev = await host("game.room.reveal", { room_id: r.id, seq });
    expect(rev.state.status).toBe("reveal");
    expect(rev.state.reveal.correct).toBe("o2");
    expect(rev.state.reveal.counts).toEqual({ o1: 0, o2: 0, o3: 0 });
    expect(rev.state.reveal.none).toBe(2);
    seq = rev.state.seq;
    const lb = await host("game.room.next", { room_id: r.id, seq });
    expect(lb.state.status).toBe("leaderboard");
    expect(lb.state.leaderboard).toHaveLength(2);
    expect(lb.state.leaderboard.map((x: { rank: number }) => x.rank)).toEqual([1, 1]); // 0 points each: shared rank
    expect(lb.state.question).toBeNull();
    seq = lb.state.seq;
    const q2 = await host("game.room.next", { room_id: r.id, seq });
    expect(q2.state).toMatchObject({ status: "intro", question_index: 1 });
    expect(q2.state.question).toMatchObject({ id: "q2", kind: "multi", multi: true });
    seq = q2.state.seq;
    // Skip the second question: no scoring, the leaderboard follows.
    const sk = await host("game.room.skip", { room_id: r.id, seq });
    expect(sk.state.status).toBe("leaderboard");
    expect((await room(r.id))!.skipped).toEqual([1]);
    seq = sk.state.seq;
    const q3 = await host("game.room.next", { room_id: r.id, seq });
    expect(q3.state.question).toMatchObject({ id: "q3", kind: "poll", points_mode: 0 });
    await shift(r.id, { open: -100, deadline: 4000 });
    seq = q3.state.seq;
    const r3 = await host("game.room.reveal", { room_id: r.id, seq });
    expect(r3.state.reveal.correct).toBeNull();
    const l3 = await host("game.room.next", { room_id: r.id, seq: r3.state.seq });
    const end = await host("game.room.next", { room_id: r.id, seq: l3.state.seq });
    expect(end.state.status).toBe("ended");
    expect(end.state.podium.map((x: { rank: number }) => x.rank)).toEqual([1, 1]);
    expect((await room(r.id))!.ended_at).toBeTruthy();
    // The PIN is free again.
    const again = await host("game.room.open", { form_id: r.formId });
    expect(again.state.status).toBe("lobby");
  });

  it("seq stops a second click; a command out of order is refused", async () => {
    const r = await openRoom();
    await p1("game.room.join", { pin: r.pin, nickname: "A" });
    await host("game.room.start", { room_id: r.id, seq: r.seq });
    const stale = await fails(host("game.room.start", { room_id: r.id, seq: r.seq }));
    expect(stale.code).toBe("conflict");
    expect(stale.details.reason).toBe("stale_seq");
    const cur = (await room(r.id))!.seq as number;
    expect((await fails(host("game.room.next", { room_id: r.id, seq: cur }))).details.reason).toBe("bad_status");
    // The intro is not over: the host cannot reveal yet.
    expect((await fails(host("game.room.reveal", { room_id: r.id, seq: cur }))).details.reason).toBe("bad_status");
  });

  it("start needs a player", async () => {
    const r = await openRoom();
    expect((await fails(host("game.room.start", { room_id: r.id, seq: r.seq }))).details.reason).toBe("no_players");
  });

  it("only the host runs the room; a stranger cannot read it", async () => {
    const r = await openRoom();
    await p1("game.room.join", { pin: r.pin, nickname: "A" });
    for (const cmd of ["start", "reveal", "next", "skip", "end"]) expect((await fails(p1(`game.room.${cmd}`, { room_id: r.id, seq: r.seq }))).code).toBe("forbidden");
    expect((await fails(p1("game.room.lock", { room_id: r.id, locked: true }))).code).toBe("forbidden");
    expect((await fails(p1("game.room.kick", { room_id: r.id, user_id: org.userA2.id }))).code).toBe("forbidden");
    expect((await fails(p3("game.room.state", { room_id: r.id }))).code).toBe("forbidden");
    expect((await fails(guest("game.room.state", { room_id: r.id }))).code).toBe("forbidden");
    // The host's state has the people; a player's does not.
    expect((await host("game.room.state", { room_id: r.id })).host.players).toHaveLength(1);
  });

  it("lock stops new people, not the ones already in; kick sends a person out for good", async () => {
    const r = await openRoom();
    await p1("game.room.join", { pin: r.pin, nickname: "A" });
    const lk = await host("game.room.lock", { room_id: r.id, locked: true });
    expect(lk.state.lock_join).toBe(true);
    expect((await fails(p2("game.room.join", { pin: r.pin, nickname: "B" }))).details.reason).toBe("locked");
    expect((await p1("game.room.join", { pin: r.pin, nickname: "A" })).nickname).toBe("A");
    await host("game.room.lock", { room_id: r.id, locked: false });
    await p2("game.room.join", { pin: r.pin, nickname: "B" });
    const k = await host("game.room.kick", { room_id: r.id, user_id: org.userB1.id });
    expect(k.host.players.find((p: { nickname: string }) => p.nickname === "B").kicked).toBe(true);
    expect((await fails(p2("game.room.join", { pin: r.pin, nickname: "B" }))).details.reason).toBe("kicked");
    expect((await fails(p2("game.room.state", { room_id: r.id }))).details.reason).toBe("kicked");
    expect((await fails(host("game.room.kick", { room_id: r.id, user_id: randomUUID() }))).code).toBe("not_found");
    // A kicked person is not ranked and the host can still start with the others.
    const st = await host("game.room.start", { room_id: r.id, seq: (await room(r.id))!.seq });
    expect(st.state.player_count).toBe(1);
  });

  it("end early, cancel", async () => {
    const r = await openRoom();
    await p1("game.room.join", { pin: r.pin, nickname: "A" });
    const e = await host("game.room.end", { room_id: r.id, seq: r.seq });
    expect(e.state.status).toBe("ended");
    expect((await fails(host("game.room.start", { room_id: r.id, seq: e.state.seq }))).details.reason).toBe("room_closed");
    expect((await fails(p2("game.room.join", { pin: r.pin, nickname: "B" }))).code).toBe("not_found");
    const c = await openRoom();
    expect((await host("game.room.end", { room_id: c.id, seq: c.seq, cancel: true })).state.status).toBe("cancelled");
  });
});

describe("trial room", () => {
  it("anybody with the PIN gets in and plays it through; the room goes after the grace time, not at once", async () => {
    const r = await openRoom({ trial: true, blocks: [q("x", "single_select", { options: opts(3), answer: "o1", points_mode: 1000 })] });
    expect((await fails(p1("game.room.join", { pin: "000000", nickname: "A" }))).code).toBe("not_found");
    expect((await p1("game.room.join", { pin: r.pin, nickname: "A" })).nickname).toBe("A");
    expect((await host("game.room.join", { pin: r.pin, nickname: "Thử" })).nickname).toBe("Thử");
    expect(((await p1("game.room.state", { room_id: r.id })).state as { trial: boolean }).trial).toBe(true);
    const st = await host("game.room.start", { room_id: r.id, seq: r.seq });
    await shift(r.id, { open: -100, deadline: 9900 });
    await p1("game.answer.submit", { room_id: r.id, question_index: 0, answer: "o1" });
    await shift(r.id, { open: -20000, deadline: -1000 });
    const rev = await host("game.room.reveal", { room_id: r.id, seq: st.state.seq });
    const lb = await host("game.room.next", { room_id: r.id, seq: rev.state.seq });
    const e = await host("game.room.next", { room_id: r.id, seq: lb.state.seq });
    expect(e.state.status).toBe("ended");
    // The player still reads the last screen and the own result.
    expect((await p1("game.room.state", { room_id: r.id })).state.status).toBe("ended");
    expect((await p1("game.player.me", { room_id: r.id })).seq).toBeGreaterThanOrEqual(e.state.seq);
    expect((await fails(p2("game.room.join", { pin: r.pin, nickname: "Muộn" }))).code).toBe("not_found");
    expect((await host("game.room.history", { form_id: r.formId })).items.some((x: { room_id: string }) => x.room_id === r.id)).toBe(false);
    // The sweep deletes it once the grace time is over.
    await run(sql`/*scope:system*/ UPDATE game_rooms SET ended_at = now() - interval '11 minutes' WHERE id = ${r.id}::uuid`);
    await sweepGameRooms(t.c.db.db);
    expect(await room(r.id)).toBeUndefined();
  });
  it("the list gives the last room opened (a trial does not count) and the cover picture", async () => {
    const r = await openRoom({ trial: true });
    let g = ((await host("game.game.list", {})).items as { id: string; last_played_at: string | null; cover_image: string | null }[]).find((x) => x.id === r.formId)!;
    expect(g.last_played_at).toBeNull();
    expect(g.cover_image).toBeNull();
    await host("game.room.end", { room_id: r.id, seq: r.seq });
    const r2 = await openRoom({});
    g = ((await host("game.game.list", {})).items as { id: string; last_played_at: string | null; cover_image: string | null }[]).find((x) => x.id === r2.formId)!;
    expect(typeof g.last_played_at).toBe("string");
    await host("game.room.end", { room_id: r2.id, seq: r2.seq });
  });
  it("a trial room does not count as the live room of the game", async () => {
    const r = await openRoom({ trial: true });
    const games = (await host("game.game.list", {})).items as { id: string; live_room_id: string | null }[];
    expect(games.find((g) => g.id === r.formId)!.live_room_id).toBeNull();
    await host("game.room.end", { room_id: r.id, seq: r.seq });
  });
});

describe("signals (pg_notify soe_game)", () => {
  it("every host command announces the new state with its seq; joins go to the host only; no signal carries an answer", async () => {
    const r = await openRoom();
    signals.length = 0;
    await p1("game.room.join", { pin: r.pin, nickname: "Tín" });
    await waitFor(() => signals.some((s) => s.room_id === r.id && s.kind === "players"));
    const players = signals.find((s) => s.room_id === r.id && s.kind === "players")!;
    expect(players.audience).toBe("host");
    expect((players.data as { count: number }).count).toBe(1);
    await host("game.room.start", { room_id: r.id, seq: r.seq });
    await waitFor(() => signals.some((s) => s.room_id === r.id && s.kind === "state"));
    const st = signals.find((s) => s.room_id === r.id && s.kind === "state")!;
    expect(st.seq).toBe(r.seq + 1);
    expect(st.audience).toBe("all");
    expect((st.data as { status: string }).status).toBe("intro");
    await host("game.room.kick", { room_id: r.id, user_id: org.userA2.id });
    await waitFor(() => signals.some((s) => s.room_id === r.id && s.kind === "kick"));
    expect(signals.find((s) => s.room_id === r.id && s.kind === "kick")!.data).toMatchObject({ player_id: expect.any(String) });
    for (const s of signals.filter((x) => x.room_id === r.id)) {
      expect(JSON.stringify(s)).not.toContain('"answer"');
      expect(JSON.stringify(s)).not.toContain('"correct"');
    }
  });
  it("a signal announces only a committed state", async () => {
    const r = await openRoom();
    signals.length = 0;
    await fails(host("game.room.start", { room_id: r.id, seq: r.seq })); // no players: refused
    await new Promise((res) => setTimeout(res, 200));
    expect(signals.filter((s) => s.room_id === r.id)).toEqual([]);
  });
  it("a signal over 8 KB is replaced by a plain reload", async () => {
    const { notifyRoom } = await import("../src/modules/game/state");
    signals.length = 0;
    const id = randomUUID();
    await notifyRoom(t.c.db.db, { room_id: id, seq: 3, kind: "state", audience: "all", data: { big: "x".repeat(9000) } });
    await waitFor(() => signals.some((s) => s.room_id === id));
    expect(signals.find((s) => s.room_id === id)).toMatchObject({ kind: "reload", seq: 3 });
  });
});

describe("stream", () => {
  it("is open to the host and the players of the room only", async () => {
    const r = await openRoom();
    await p1("game.room.join", { pin: r.pin, nickname: "A" });
    const get = (userId: string) => t.app.inject({ method: "GET", url: `/api/v1/game/rooms/${r.id}/stream`, headers: { "x-dev-actor": userId }, payloadAsStream: true });
    // Not in the room / a Guest / no login: refused before the stream opens.
    expect((await get(org.userB1.id)).statusCode).toBe(403);
    expect((await get(org.guestData.id)).statusCode).toBe(403);
    // Nobody signed in and no cookie of this room: the room is not found (it says nothing about the room).
    expect((await t.app.inject({ method: "GET", url: `/api/v1/game/rooms/${r.id}/stream` })).statusCode).toBe(404);
    expect((await t.app.inject({ method: "GET", url: `/api/v1/game/rooms/${randomUUID()}/stream`, headers: { "x-dev-actor": org.userA2.id } })).statusCode).toBe(404);
  });
  it("really streams: the player does not get host-only signals, the host does; a kicked player's stream ends; a lost listener tells everybody to reload", async () => {
    const r = await openRoom();
    await t.app.listen({ port: 0, host: "127.0.0.1" });
    const port = (t.app.server.address() as { port: number }).port;
    const open = async (userId: string) => {
      const ctl = new AbortController();
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/game/rooms/${r.id}/stream`, { headers: { "x-dev-actor": userId }, signal: ctl.signal });
      expect(res.status).toBe(200);
      const events: { event: string; data: string }[] = [];
      let ended = false;
      void (async () => {
        const rd = res.body!.getReader();
        const dec = new TextDecoder();
        let buf = "";
        try {
          for (;;) {
            const { done, value } = await rd.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            let k: number;
            while ((k = buf.indexOf("\n\n")) >= 0) {
              const block = buf.slice(0, k);
              buf = buf.slice(k + 2);
              const ev = /^event: (.*)$/m.exec(block)?.[1];
              const data = /^data: (.*)$/m.exec(block)?.[1];
              if (ev && data) events.push({ event: ev, data });
            }
          }
        } catch {
          /* aborted */
        }
        ended = true;
      })();
      return { events, ctl, isEnded: () => ended };
    };
    const hostStream = await open(org.userA1.id);
    await p1("game.room.join", { pin: r.pin, nickname: "Một" });
    const playerStream = await open(org.userA2.id);
    await waitFor(() => hostStream.events.some((e) => e.event === "ready") && playerStream.events.some((e) => e.event === "ready"));
    await p2("game.room.join", { pin: r.pin, nickname: "Hai" });
    await host("game.room.start", { room_id: r.id, seq: r.seq });
    await waitFor(() => hostStream.events.some((e) => e.event === "state") && playerStream.events.some((e) => e.event === "state"));
    expect(hostStream.events.some((e) => e.event === "players")).toBe(true);
    expect(playerStream.events.some((e) => e.event === "players")).toBe(false);
    expect(JSON.parse(playerStream.events.find((e) => e.event === "state")!.data).seq).toBe(r.seq + 1);
    // The connection of the database listener is lost and comes back: each stream says reload.
    const hub = t.sse!;
    (hub as unknown as { gameListeners: Set<(s: null) => void> }).gameListeners.forEach((fn) => fn(null));
    await waitFor(() => hostStream.events.some((e) => e.event === "reload") && playerStream.events.some((e) => e.event === "reload"));
    await host("game.room.kick", { room_id: r.id, user_id: org.userA2.id });
    await waitFor(() => playerStream.isEnded());
    expect(playerStream.events.some((e) => e.event === "kick")).toBe(true);
    hostStream.ctl.abort();
  });
});
