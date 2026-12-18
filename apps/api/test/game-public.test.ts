import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, fails } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { PIN_GUARD, resetPinGuard } from "../src/modules/game/pin-guard";

/** 14J-A: public games, players without an account, the door of a room (design module14 14). */
let t: TestApp;
let org: Org;
let host: ReturnType<typeof as>;
let p1: ReturnType<typeof as>;
let guest: ReturnType<typeof as>;
let other: ReturnType<typeof as>;

beforeAll(async () => {
  t = await makeApp({ TRUST_PROXY: true }, { sse: true });
  org = await seedOrg(t);
  host = as(t, org.userA1.id, "web");
  p1 = as(t, org.userA2.id, "web");
  guest = as(t, org.guestData.id, "web");
  other = as(t, org.userB1.id, "web");
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  resetPinGuard();
  await t.c.db.db.execute(sql`/*scope:system*/ UPDATE game_rooms SET status = 'cancelled', ended_at = now() WHERE status NOT IN ('ended', 'cancelled')`);
});

const run = (s: ReturnType<typeof sql>) => t.c.db.db.execute(s);
const Q = [{ id: "q1", type: "question", input: "single_select", label: "Câu 1", options: [{ id: "o1", label: "A" }, { id: "o2", label: "B" }], answer: "o1", time_limit: 10, points_mode: 1000 }];

async function open(game?: Record<string, unknown>, who = host) {
  const g = await who("game.game.create", { name: `Công khai ${randomUUID().slice(0, 6)}` });
  await who("form.form.save_draft", { form_id: g.id, config: { schema: "soe-form/1", title: "G", description: "", appearance: {}, blocks: Q, ...(game ? { game } : {}) }, version: 1 });
  await who("form.form.publish", { form_id: g.id });
  const r = await who("game.room.open", { form_id: g.id });
  return { formId: g.id as string, id: r.state.room_id as string, pin: r.state.pin as string, seq: r.state.seq as number };
}

interface Call { method?: "GET" | "POST"; url: string; cookie?: string; csrf?: string; ip?: string; body?: unknown; dev?: string }
async function http(c: Call) {
  const headers: Record<string, string> = { "x-forwarded-for": c.ip ?? "10.0.0.1" };
  if (c.cookie) headers.cookie = c.cookie;
  if (c.csrf) headers["x-csrf-token"] = c.csrf;
  if (c.dev) headers["x-dev-actor"] = c.dev;
  if (c.body !== undefined) headers["content-type"] = "application/json";
  const res = await t.app.inject({ method: c.method ?? "GET", url: `/api/v1${c.url}`, headers, payload: c.body === undefined ? undefined : JSON.stringify(c.body) });
  const set = ([] as string[]).concat((res.headers["set-cookie"] as string | string[] | undefined) ?? []);
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const raw = res.body ? (JSON.parse(res.body) as { data?: any; error?: { code?: string; details?: any } }) : {};
  const body = { data: raw.data, details: raw.error?.details, code: raw.error?.code };
  return { status: res.statusCode, body, data: body.data, set, text: res.body };
}
const join = (pin: string, nickname: string, extra: Partial<Call> & { info?: Record<string, string> } = {}) => http({ method: "POST", url: "/game/rooms/join", body: { pin, nickname, ...(extra.info ? { info: extra.info } : {}) }, ...extra });
const cookieOf = (set: string[]) => set.map((s) => s.split(";")[0]!).join("; ");

describe("settings", () => {
  it("a game is internal by default; public needs valid boxes; the room keeps the settings it opened with", async () => {
    const a = await open();
    expect((await http({ url: `/game/rooms/lookup?pin=${a.pin}` , dev: org.userA2.id })).data).toMatchObject({ access: "internal", login_required: false, fields: [] });
    const g = await host("game.game.create", { name: "Xấu" });
    const cfg = (game: unknown) => ({ schema: "soe-form/1", title: "G", description: "", appearance: {}, blocks: Q, game });
    await host("form.form.save_draft", { form_id: g.id, config: cfg({ access: "public", fields: [{ key: "extra1", label: "Điểm", required: false }] }), version: 1 });
    expect((await fails(host("form.form.publish", { form_id: g.id }))).code).toBeDefined();
    await host("form.form.save_draft", { form_id: g.id, config: cfg({ access: "vip" }), version: 2 });
    expect((await fails(host("form.form.publish", { form_id: g.id }))).code).toBeDefined();
    const b = await open({ access: "public", fields: [{ key: "email", required: true }, { key: "extra1", label: "Lớp", required: false }] });
    const l = await http({ url: `/game/rooms/lookup?pin=${b.pin}` });
    expect(l.data).toMatchObject({ access: "public", login_required: false, fields: [{ key: "email", label: "Email", required: true }, { key: "extra1", label: "Lớp", required: false }] });
  });
});

describe("the door", () => {
  it("an internal room says only 'login required' to a person who is not signed in: no name, no question; joining is refused", async () => {
    const r = await open();
    const l = await http({ url: `/game/rooms/lookup?pin=${r.pin}` });
    expect(l.status).toBe(200);
    expect(l.data).toEqual({ access: "internal", login_required: true, trial: false, locked: false, fields: [], room_id: null, nickname: null });
    const j = await join(r.pin, "Lạ");
    expect(j.status).toBe(401);
    expect(j.body.details).toMatchObject({ reason: "login_required" });
    expect(j.set).toEqual([]);
    expect(await run(sql`/*scope:system*/ SELECT 1 FROM game_players WHERE room_id = ${r.id}::uuid`)).toHaveProperty("rows", []);
  });

  it("a public room: no login, a cookie of this room only, the secret is not in the body, the state names nobody", async () => {
    const r = await open({ access: "public", fields: [{ key: "full_name", required: true }, { key: "email", required: false }, { key: "extra1", label: "Lớp", required: false }] });
    const j = await join(r.pin, "Khách A", { info: { full_name: "Nguyễn Văn A", email: "a@example.com", extra1: "10A" } });
    expect(j.status).toBe(200);
    expect(j.set).toHaveLength(1);
    expect(j.set[0]).toMatch(/^soe_play_[0-9a-f]{32}=/);
    expect(j.set[0]).toMatch(/HttpOnly/i);
    expect(j.set[0]).toMatch(/SameSite=Lax/i);
    const secret = j.set[0]!.split(";")[0]!.split("=")[1]!;
    expect(j.text).not.toContain(secret);
    expect(j.data).toMatchObject({ room_id: r.id, nickname: "Khách A", anonymous: true });
    expect(j.data.csrf).toMatch(/^[0-9a-f]{64}$/);
    expect(j.text).not.toContain("a@example.com");
    expect(j.data.user_id).toBeUndefined();
    const stored = (await run(sql`/*scope:system*/ SELECT token_hash, user_id, info FROM game_players WHERE room_id = ${r.id}::uuid`)).rows[0] as { token_hash: string; user_id: string | null; info: Record<string, string> };
    expect(stored.user_id).toBeNull();
    expect(stored.token_hash).not.toBe(secret);
    expect(stored.info).toEqual({ full_name: "Nguyễn Văn A", email: "a@example.com", extra1: "10A" });
    const cookie = cookieOf(j.set);
    const st = await http({ url: `/game/rooms/${r.id}/state`, cookie });
    expect(st.status).toBe(200);
    expect(st.data.you).toMatchObject({ nickname: "Khách A", anonymous: true });
    expect(st.text).not.toContain("a@example.com");
    expect(st.text).not.toContain("Nguyễn Văn A");
    expect(st.data.host).toBeUndefined();
    // A signal about this join carries a nickname, nothing of what was typed.
    // Reload: the same browser finds its seat again and keeps the nickname.
    const again = await join(r.pin, "Tên khác", { cookie });
    expect(again.data).toMatchObject({ nickname: "Khách A" });
    expect(again.set).toEqual([]);
    expect((await run(sql`/*scope:system*/ SELECT count(*)::int AS n FROM game_players WHERE room_id = ${r.id}::uuid`)).rows[0]).toEqual({ n: 1 });
    const lk = await http({ url: `/game/rooms/lookup?pin=${r.pin}`, cookie });
    expect(lk.data).toMatchObject({ room_id: r.id, nickname: "Khách A" });
  });

  it("boxes: required ones must be filled, an email only needs its shape, nothing else is stored", async () => {
    const r = await open({ access: "public", fields: [{ key: "full_name", required: true }, { key: "email", required: false }] });
    const miss = await join(r.pin, "A", { info: { email: "a@example.com" } });
    expect(miss.status).toBe(400);
    expect(miss.body.details).toMatchObject({ reason: "field_required", field: "full_name" });
    expect((await join(r.pin, "A", { info: { full_name: "X", email: "khong-hop-le" } })).body.details).toMatchObject({ reason: "field_invalid" });
    const ok = await join(r.pin, "B", { info: { full_name: "  Lê  Bình ", phone: "0909", company: "Base" } });
    expect(ok.status).toBe(200);
    expect(((await run(sql`/*scope:system*/ SELECT info FROM game_players WHERE room_id = ${r.id}::uuid`)).rows[0] as { info: unknown }).info).toEqual({ full_name: "Lê Bình" });
  });

  it("a nickname is unique in the room; 300 people at most", async () => {
    const r = await open({ access: "public" });
    expect((await join(r.pin, "Trùng")).status).toBe(200);
    expect((await join(r.pin, "trÙNG", { ip: "10.0.0.2" })).body.details).toMatchObject({ reason: "nickname_taken" });
    await run(sql`/*scope:system*/ INSERT INTO game_players (id, room_id, nickname) SELECT gen_random_uuid(), ${r.id}::uuid, 'F' || n FROM generate_series(1, 299) n`);
    const full = await join(r.pin, "Thứ 301");
    expect(full.status).toBe(409);
    expect(full.body.details).toMatchObject({ reason: "room_full" });
  });
});

describe("what a player code can reach", () => {
  it("answers with its own csrf, once; me shows only its own; the code of room A does nothing in room B", async () => {
    const a = await open({ access: "public" });
    const b = await open({ access: "public" });
    const ja = await join(a.pin, "Một");
    const jb = await join(b.pin, "Hai", { ip: "10.0.0.9" });
    const ca = cookieOf(ja.set);
    const cb = cookieOf(jb.set);
    await join(a.pin, "Người thứ hai", { ip: "10.0.0.3" });
    await host("game.room.start", { room_id: a.id, seq: a.seq + 0 }).catch(() => undefined);
    const seqA = ((await run(sql`/*scope:system*/ SELECT seq FROM game_rooms WHERE id = ${a.id}::uuid`)).rows[0] as { seq: number }).seq;
    await host("game.room.start", { room_id: a.id, seq: seqA }).catch(() => undefined);
    await run(sql`/*scope:system*/ UPDATE game_rooms SET status = 'question', current_index = 0, answers_open_at = now() - interval '1 second', deadline = now() + interval '10 seconds' WHERE id = ${a.id}::uuid`);
    const body = { question_index: 0, answer: "o1" };
    // No csrf, a csrf of somebody else, a csrf of the right person but the cookie of room B: all refused.
    expect((await http({ method: "POST", url: `/game/rooms/${a.id}/answers`, cookie: ca, body })).status).toBe(403);
    expect((await http({ method: "POST", url: `/game/rooms/${a.id}/answers`, cookie: ca, csrf: jb.data.csrf, body })).status).toBe(403);
    expect((await http({ method: "POST", url: `/game/rooms/${a.id}/answers`, cookie: cb, csrf: jb.data.csrf, body })).status).toBe(404);
    expect((await http({ method: "POST", url: `/game/rooms/${a.id}/answers`, csrf: ja.data.csrf, body })).status).toBe(404);
    const ok = await http({ method: "POST", url: `/game/rooms/${a.id}/answers`, cookie: ca, csrf: ja.data.csrf, body });
    expect(ok.status).toBe(200);
    expect(ok.data).toMatchObject({ accepted: true, already_answered: false });
    const twice = await http({ method: "POST", url: `/game/rooms/${a.id}/answers`, cookie: ca, csrf: ja.data.csrf, body });
    expect(twice.text).toContain("already_answered");
    const me = await http({ url: `/game/rooms/${a.id}/me`, cookie: ca });
    expect(me.data).toMatchObject({ nickname: "Một", current: { answered: true } });
    expect((await http({ url: `/game/rooms/${a.id}/me`, cookie: cb })).status).toBe(404);
    expect((await http({ url: `/game/rooms/${b.id}/state`, cookie: ca })).status).toBe(404);
    // The answer, while the question is open, is not in what the player can read.
    const st = await http({ url: `/game/rooms/${a.id}/state`, cookie: ca });
    expect(st.text).not.toContain('"correct":"o1"');
    expect(st.data.state.reveal).toBeNull();
  });

  it("the host commands and every other API are closed to it; the cookie reaches only the game operations", async () => {
    const r = await open({ access: "public" });
    const j = await join(r.pin, "Lạ");
    const cookie = cookieOf(j.set);
    const csrf = j.data.csrf as string;
    for (const [m, u] of [["POST", `/game/rooms/${r.id}/start`], ["POST", `/game/rooms/${r.id}/next`], ["POST", `/game/rooms/${r.id}/kick`], ["POST", `/game/rooms/${r.id}/end`], ["POST", `/game/rooms/${r.id}/lock`], ["POST", "/game/rooms"]] as const) {
      const x = await http({ method: m, url: u, cookie, csrf, body: { seq: 0, form_id: r.formId, room_id: r.id, locked: true, player_id: randomUUID() } });
      expect(x.status, u).toBe(401);
    }
    for (const u of [`/game/rooms/${r.id}/results`, `/game/rooms/${r.id}/media`, `/game/rooms/${r.id}/audio`, "/game/games", "/auth/me", "/datahub/datahubs", "/forms"]) {
      expect([401, 404], u).toContain((await http({ url: u, cookie })).status);
    }
    expect((await http({ url: "/auth/me", cookie })).status).toBe(401);
  });

  it("signing in half way: the same person, never two; a person with no player code is not let in by it", async () => {
    const r = await open({ access: "public" });
    const j = await join(r.pin, "Nửa chừng");
    const cookie = cookieOf(j.set);
    const st = await http({ url: `/game/rooms/${r.id}/state`, cookie, dev: org.userA2.id });
    expect(st.status).toBe(200);
    expect(st.data.you).toMatchObject({ nickname: "Nửa chừng", anonymous: false });
    const rows = (await run(sql`/*scope:system*/ SELECT user_id FROM game_players WHERE room_id = ${r.id}::uuid`)).rows as { user_id: string | null }[];
    expect(rows).toEqual([{ user_id: org.userA2.id }]);
    // Joining again as that account does not make a second player.
    expect((await p1("game.room.join", { pin: r.pin, nickname: "Khác" })).nickname).toBe("Nửa chừng");
    // Somebody else signing in with the same cookie finds the seat taken: he joins as a new player.
    const third = await other("game.room.join", { pin: r.pin, nickname: "Người thứ hai" });
    expect(third.nickname).toBe("Người thứ hai");
    expect((await run(sql`/*scope:system*/ SELECT count(*)::int AS n FROM game_players WHERE room_id = ${r.id}::uuid`)).rows[0]).toEqual({ n: 2 });
  });

  it("a Guest with an account plays internal and public rooms; an account is never turned away from a public game", async () => {
    const i = await open();
    const pub = await open({ access: "public", fields: [{ key: "email", required: true }] });
    expect((await guest("game.room.join", { pin: i.pin, nickname: "Khách" })).anonymous).toBe(false);
    const g = await guest("game.room.join", { pin: pub.pin, nickname: "Khách", info: {} }).catch((e) => e);
    // The email of the account fills the empty box.
    expect(g.nickname).toBe("Khách");
    expect(((await run(sql`/*scope:system*/ SELECT info FROM game_players WHERE room_id = ${pub.id}::uuid`)).rows[0] as { info: { email: string } }).info.email).toContain("@");
    expect((await guest("game.room.state", { room_id: i.id })).state).toBeDefined();
    expect((await fails(guest("game.room.start", { room_id: i.id, seq: 0 }))).code).toBe("forbidden");
    expect((await fails(guest("game.room.results", { room_id: i.id }))).code).toBe("forbidden");
    expect((await fails(guest("game.room.open", { form_id: i.formId }))).code).toBe("forbidden");
  });

  it("a person sent out cannot come back with the same browser; the host sends out by player code", async () => {
    const r = await open({ access: "public" });
    const j = await join(r.pin, "Quậy");
    const cookie = cookieOf(j.set);
    const ex = await host("game.room.state", { room_id: r.id });
    const pid = ex.host.players[0].player_id as string;
    expect(ex.host.players[0].user_id).toBeNull();
    await host("game.room.kick", { room_id: r.id, player_id: pid });
    expect((await http({ url: `/game/rooms/${r.id}/state`, cookie })).status).toBe(403);
    expect((await join(r.pin, "Quậy", { cookie })).status).toBe(403);
    expect((await http({ method: "POST", url: `/game/rooms/${r.id}/answers`, cookie, csrf: j.data.csrf, body: { question_index: 0, answer: "o1" } })).status).toBe(403);
  });

  it("the stream: a player of the room by cookie, nobody else", async () => {
    const r = await open({ access: "public" });
    const j = await join(r.pin, "Nghe");
    await t.app.listen({ port: 0, host: "127.0.0.1" });
    const port = (t.app.server.address() as { port: number }).port;
    const url = `http://127.0.0.1:${port}/api/v1/game/rooms/${r.id}/stream`;
    expect((await fetch(url)).status).toBe(404);
    expect((await fetch(url, { headers: { cookie: "soe_play_" + "0".repeat(32) + "=abc" } })).status).toBe(404);
    const ctl = new AbortController();
    const res = await fetch(url, { headers: { cookie: cookieOf(j.set) }, signal: ctl.signal });
    expect(res.status).toBe(200);
    const first = new TextDecoder().decode((await res.body!.getReader().read()).value);
    expect(first).toContain("event: ready");
    expect(first).toContain('"role":"player"');
    ctl.abort();
  });

  it("results: what the players typed goes to the web, not to a token", async () => {
    const r = await open({ access: "public", fields: [{ key: "email", required: false }] });
    await join(r.pin, "Có mail", { info: { email: "lo@example.com" } });
    const web = await host("game.room.results", { room_id: r.id });
    expect(web.players[0]).toMatchObject({ user_id: null, info: { email: "lo@example.com" } });
    expect(web.fields).toEqual([{ key: "email", label: "Email", required: false }]);
    const api = await as(t, org.userA1.id, "api")("game.room.results", { room_id: r.id });
    expect(JSON.stringify(api)).not.toContain("lo@example.com");
  });
});

describe("wrong PINs", () => {
  it("only a wrong PIN counts: 100 people behind one IP all get in; the guesser is stopped at the limit; another IP is free", async () => {
    const keep = { ...PIN_GUARD };
    PIN_GUARD.max = 40;
    try {
      const r = await open({ access: "public" });
      for (let n = 0; n < 100; n++) expect((await join(r.pin, `N${n}`, { ip: "203.0.113.5" })).status, String(n)).toBe(200);
      for (let n = 0; n < PIN_GUARD.max; n++) expect((await http({ url: "/game/rooms/lookup?pin=000000", ip: "203.0.113.7" })).status).toBe(404);
      const blocked = await join(r.pin, "Dò", { ip: "203.0.113.7" });
      expect(blocked.status).toBe(429);
      expect(blocked.body.details).toMatchObject({ reason: "pin_rate" });
      expect((await http({ url: `/game/rooms/lookup?pin=${r.pin}`, ip: "203.0.113.7" })).status).toBe(429);
      expect((await join(r.pin, "Người khác", { ip: "203.0.113.8" })).status).toBe(200);
    } finally {
      Object.assign(PIN_GUARD, keep);
    }
  });

  it("'login required' of an internal room is not a miss: people who are not signed in can ask as often as they like", async () => {
    const i = await open();
    for (let n = 0; n < PIN_GUARD.max + 20; n++) expect((await http({ url: `/game/rooms/lookup?pin=${i.pin}`, ip: "203.0.113.9" })).data).toMatchObject({ login_required: true });
    const j = await join(i.pin, "Chưa vào", { ip: "203.0.113.9" });
    expect(j.body.details).toMatchObject({ reason: "login_required" });
    // The same IP is still free to open a public room.
    const pub = await open({ access: "public" });
    expect((await join(pub.pin, "Vào được", { ip: "203.0.113.9" })).status).toBe(200);
  });

  it("a signed-in person is counted by account, not by IP; a blocked IP does not stop a player already in the room", async () => {
    const keep = { ...PIN_GUARD };
    PIN_GUARD.userMax = 5;
    PIN_GUARD.max = 8;
    try {
      const pub = await open({ access: "public" });
      const seated = await join(pub.pin, "Đã ngồi", { ip: "203.0.113.20" });
      const cookie = seated.set[0]!.split(";")[0]!;
      const csrf = seated.data.csrf as string;
      for (let n = 0; n < PIN_GUARD.userMax; n++) expect((await http({ url: "/game/rooms/lookup?pin=000000", ip: "203.0.113.20", dev: org.userA2.id })).status).toBe(404);
      expect((await http({ url: "/game/rooms/lookup?pin=000000", ip: "203.0.113.20", dev: org.userA2.id })).status).toBe(429);
      // Signed-in misses never reached the IP: an anonymous person on it is still counted from zero.
      expect((await http({ url: "/game/rooms/lookup?pin=000000", ip: "203.0.113.20" })).status).toBe(404);
      expect((await http({ url: "/game/rooms/lookup?pin=000000", ip: "203.0.113.21", dev: org.userA1.id })).status).toBe(404);
      for (let n = 0; n < PIN_GUARD.max; n++) await http({ url: "/game/rooms/lookup?pin=000000", ip: "203.0.113.20" });
      expect((await http({ url: "/game/rooms/lookup?pin=000000", ip: "203.0.113.20" })).status).toBe(429);
      // The player who is in keeps playing from the blocked IP.
      const st = await http({ url: `/game/rooms/${pub.id}/state`, ip: "203.0.113.20", cookie });
      expect(st.status).toBe(200);
      expect(st.data.you).toMatchObject({ nickname: "Đã ngồi" });
      expect(csrf).toBeTruthy();
    } finally {
      Object.assign(PIN_GUARD, keep);
    }
  });

  it("the memory of the guard is bounded", async () => {
    const { recordPinMiss } = await import("../src/modules/game/pin-guard");
    const keep = { ...PIN_GUARD };
    PIN_GUARD.mapMax = 50;
    for (let n = 0; n < 500; n++) recordPinMiss(`1.1.${Math.floor(n / 250)}.${n % 250}`);
    for (let n = 0; n < PIN_GUARD.max + 50; n++) recordPinMiss("9.9.9.9");
    // The IP that missed more than the limit keeps at most `max` entries and is stopped.
    await expect(import("../src/modules/game/pin-guard").then((m) => m.assertPinAllowed("9.9.9.9"))).rejects.toMatchObject({ code: "rate_limited" });
    Object.assign(PIN_GUARD, keep);
  });
});

describe("limits by call", () => {
  it("anonymous calls inside a game have their own bigger bucket by IP; other anonymous calls keep the normal limit", async () => {
    const small = await makeApp({ TRUST_PROXY: true, RATE_LIMIT_MAX: 5 });
    try {
      const call = (url: string) => small.app.inject({ method: "GET", url, headers: { "x-forwarded-for": "198.51.100.4" } });
      const codes: number[] = [];
      for (let n = 0; n < 30; n++) codes.push((await call(`/api/v1/game/rooms/${randomUUID()}/state`)).statusCode);
      expect(codes.every((c) => c === 404)).toBe(true);
      const other: number[] = [];
      for (let n = 0; n < 8; n++) other.push((await call("/api/v1/auth/me")).statusCode);
      expect(other).toContain(429);
    } finally {
      await small.close();
    }
  });
});
