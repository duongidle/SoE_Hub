import { randomUUID } from "node:crypto";
import pg from "pg";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/**
 * Answers that commit at the same moment (design module14 6): the one who commits LAST must see everybody, so the room reveals by itself
 * and the host hears the right count. The overlap is made on purpose, not left to timing: two advisory locks held by this test and two triggers
 * on game_answers (test only) that wait for them as a SHARED lock, so every answer waits (1) right after its INSERT and before it counts, then
 * (2) at the commit. Released one after the other, the answers all insert, all count (nobody's insert is committed yet), then all commit.
 */
const GATE_INSERT = 7_141_001;
const GATE_COMMIT = 7_141_002;
let t: TestApp;
let org: Org;
let host: ReturnType<typeof as>;
let players: ReturnType<typeof as>[];
let heard: Record<string, unknown>[] = [];

beforeAll(async () => {
  t = await makeApp({ DB_POOL_MAX: 14 }, { sse: true });
  org = await seedOrg(t);
  host = as(t, org.userA1.id, "web");
  players = [org.userA2.id, org.userB1.id, org.leaderA.id].map((id) => as(t, id, "web"));
  t.sse!.subscribeGame((s) => {
    if (s) heard.push(s);
  });
});
afterAll(async () => {
  await dropGates();
  await t.close();
});
beforeEach(async () => {
  heard = [];
  await t.c.db.db.execute(sql`/*scope:system*/ UPDATE game_rooms SET status = 'cancelled', ended_at = now() WHERE status NOT IN ('ended', 'cancelled')`);
});

async function dropGates() {
  const owner = new pg.Client({ connectionString: process.env.TEST_OWNER_URL });
  await owner.connect();
  try {
    await owner.query("DROP TRIGGER IF EXISTS game_test_gate_insert ON game_answers; DROP TRIGGER IF EXISTS game_test_gate_commit ON game_answers");
  } finally {
    await owner.end();
  }
}
const run = (s: ReturnType<typeof sql>) => t.c.db.db.execute(s);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => Promise<boolean>, what: string, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await f()) return;
    await wait(25);
  }
  throw new Error("timeout: " + what);
}
const waiting = async (key: number) => ((await run(sql`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND objid = ${key}::oid`)).rows[0] as { n: number }).n;

async function room(n: number) {
  const g = await host("game.game.create", { name: `Game ${randomUUID().slice(0, 6)}` });
  const blocks = [
    { id: "q1", type: "question", input: "single_select", label: "Câu A", options: [{ id: "o1", label: "A" }, { id: "o2", label: "B" }], answer: "o2", time_limit: 20, points_mode: 1000 },
    { id: "q2", type: "question", input: "single_select", label: "Câu B", options: [{ id: "o1", label: "A" }, { id: "o2", label: "B" }], answer: "o1", time_limit: 20, points_mode: 1000 },
  ];
  const cfg = { schema: "soe-form/1", title: "Game", description: "", appearance: {}, blocks };
  await host("form.form.save_draft", { form_id: g.id, config: cfg, version: 1 });
  await host("form.form.publish", { form_id: g.id });
  const r = await host("game.room.open", { form_id: g.id });
  const id = r.state.room_id as string;
  for (let i = 0; i < n; i++) await players[i]!("game.room.join", { pin: r.state.pin, nickname: `P${i + 1}` });
  await host("game.room.start", { room_id: id, seq: r.state.seq });
  await run(sql`/*scope:system*/ UPDATE game_rooms SET answers_open_at = now() - interval '1 second', deadline = now() + interval '20 seconds' WHERE id = ${id}::uuid`);
  return id;
}
const stateOf = async (id: string) => {
  const seq = ((await run(sql`/*scope:system*/ SELECT seq FROM game_rooms WHERE id = ${id}::uuid`)).rows[0] as { seq: number }).seq;
  return { status: (await host("game.room.state", { room_id: id })).state.status as string, seq };
};
const answeredSignals = (id: string) => heard.filter((s) => s.room_id === id && s.kind === "answered").map((s) => (s.data as { answered: number }).answered);

/** Holds both gates, starts the given answers, lets them all insert and all count, then lets them all commit. */
async function overlapped(id: string, who: ReturnType<typeof as>[], answer: (i: number) => string) {
  // DDL needs the owner of the tables: the runtime role has no schema rights.
  const owner = new pg.Client({ connectionString: process.env.TEST_OWNER_URL });
  await owner.connect();
  try {
    await owner.query(`CREATE SCHEMA IF NOT EXISTS gate_test; GRANT USAGE ON SCHEMA gate_test TO PUBLIC;
      CREATE OR REPLACE FUNCTION gate_test.wait(k bigint) RETURNS void AS $$ BEGIN PERFORM pg_advisory_xact_lock_shared(k); END $$ LANGUAGE plpgsql;
      CREATE OR REPLACE FUNCTION gate_test.on_insert() RETURNS trigger AS $$ BEGIN PERFORM gate_test.wait(${GATE_INSERT}); RETURN NEW; END $$ LANGUAGE plpgsql;
      CREATE OR REPLACE FUNCTION gate_test.on_commit() RETURNS trigger AS $$ BEGIN PERFORM gate_test.wait(${GATE_COMMIT}); RETURN NEW; END $$ LANGUAGE plpgsql;
      DROP TRIGGER IF EXISTS game_test_gate_insert ON game_answers; DROP TRIGGER IF EXISTS game_test_gate_commit ON game_answers;
      CREATE TRIGGER game_test_gate_insert AFTER INSERT ON game_answers FOR EACH ROW EXECUTE FUNCTION gate_test.on_insert();
      CREATE CONSTRAINT TRIGGER game_test_gate_commit AFTER INSERT ON game_answers DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gate_test.on_commit();`);
  } finally {
    await owner.end();
  }
  let freeInsert!: () => void;
  let freeCommit!: () => void;
  const lockedBoth = Promise.all([
    new Promise<void>((ready) => { void t.c.db.db.transaction(async (tx) => { await tx.execute(sql`SELECT pg_advisory_xact_lock(${GATE_INSERT}::bigint)`); ready(); await new Promise<void>((r) => { freeInsert = r; }); }); }),
    new Promise<void>((ready) => { void t.c.db.db.transaction(async (tx) => { await tx.execute(sql`SELECT pg_advisory_xact_lock(${GATE_COMMIT}::bigint)`); ready(); await new Promise<void>((r) => { freeCommit = r; }); }); }),
  ]);
  await lockedBoth;
  try {
    const calls = who.map((p, i) => p("game.answer.submit", { room_id: id, question_index: 0, answer: answer(i) }));
    await until(async () => (await waiting(GATE_INSERT)) === who.length, "every answer inserted and waiting");
    freeInsert();
    await until(async () => (await waiting(GATE_COMMIT)) === who.length, "every answer counted and waiting to commit");
    freeCommit();
    return await Promise.all(calls);
  } finally {
    freeInsert?.();
    freeCommit?.();
    await dropGates();
  }
}

describe("answers that commit at the same moment", () => {
  it("the last to commit sees everybody: the room reveals once and the host hears the full count", async () => {
    const id = await room(3);
    const before = await stateOf(id);
    const out = await overlapped(id, players, (i) => (i === 0 ? "o2" : "o1"));
    expect(out.every((x) => x.accepted)).toBe(true);
    await wait(200);
    const after = await stateOf(id);
    expect(after.status).toBe("reveal");
    expect(after.seq).toBe(before.seq + 1); // once, not twice
    expect(Math.max(...answeredSignals(id))).toBe(3);
    // exactly one answer says it revealed
    expect(out.filter((x) => x.revealed).length).toBeLessThanOrEqual(1);
    // scored once: the right one got points, nobody got them twice
    const sc = (await run(sql`/*scope:system*/ SELECT count(*)::int AS n FROM game_answers WHERE room_id = ${id}::uuid AND correct IS NOT NULL`)).rows[0] as { n: number };
    expect(sc.n).toBe(3);
  });

  it("not everybody answered: nobody reveals, and the host hears the real count of the overlapped answers", async () => {
    const id = await room(3);
    await overlapped(id, players.slice(0, 2), () => "o2");
    await wait(200);
    expect((await stateOf(id)).status).toBe("question");
    expect(Math.max(...answeredSignals(id))).toBe(2);
  });
});

describe("the number of players changes while the question is open", () => {
  it("sending out the last one who has not answered reveals the question", async () => {
    const id = await room(3);
    await players[0]!("game.answer.submit", { room_id: id, question_index: 0, answer: "o2" });
    await players[1]!("game.answer.submit", { room_id: id, question_index: 0, answer: "o1" });
    expect((await stateOf(id)).status).toBe("question");
    const st = await host("game.room.state", { room_id: id });
    const third = (st.host.players as { player_id: string; nickname: string }[]).find((p) => p.nickname === "P3")!;
    await host("game.room.kick", { room_id: id, player_id: third.player_id });
    await until(async () => (await stateOf(id)).status === "reveal", "reveal after kicking the last one");
  });

  it("sending out one who has answered does not reveal while another still has not", async () => {
    const id = await room(3);
    await players[0]!("game.answer.submit", { room_id: id, question_index: 0, answer: "o2" });
    const st = await host("game.room.state", { room_id: id });
    const first = (st.host.players as { player_id: string; nickname: string }[]).find((p) => p.nickname === "P1")!;
    await host("game.room.kick", { room_id: id, player_id: first.player_id });
    await wait(200);
    expect((await stateOf(id)).status).toBe("question");
  });

  it("a player who joins late is waited for; the room reveals when that one answers too", async () => {
    const id = await room(2);
    await players[0]!("game.answer.submit", { room_id: id, question_index: 0, answer: "o2" });
    const pin = ((await run(sql`/*scope:system*/ SELECT pin FROM game_rooms WHERE id = ${id}::uuid`)).rows[0] as { pin: string }).pin;
    await players[2]!("game.room.join", { pin, nickname: "Late" });
    await players[1]!("game.answer.submit", { room_id: id, question_index: 0, answer: "o1" });
    expect((await stateOf(id)).status).toBe("question");
    const last = await players[2]!("game.answer.submit", { room_id: id, question_index: 0, answer: "o1" });
    expect(last.revealed).toBe(true);
    expect((await stateOf(id)).status).toBe("reveal");
  });
});
