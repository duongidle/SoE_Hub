import { performance } from "node:perf_hooks";
import { writeFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as } from "../dh-helpers";
import { seedOrg, type Org } from "../fixtures";
import { makeApp, type TestApp } from "../helpers";
import { FormConfigSchema } from "../../src/modules/form/config";

/**
 * 14J-A load test: PLAYERS people WITHOUT an account in one public room, all from ONE IP (one Wi-Fi), over a real HTTP port.
 *
 *   TEST_DB_NAME=soe_hub_test_game LOAD_PLAYERS=300 pnpm exec vitest run -c vitest.load.config.ts game-public
 *
 * Measures (ms, client side): join (with the PIN door), the answer of everybody in 2 seconds, `game.player.me` of everybody after the reveal
 * (spread over 300 ms as the phone does), and the time from the reveal to the last stream getting its signal. LOAD_OUT: JSON file. Invented data only.
 * Ceiling to stop: p95 300 ms.
 */
const PLAYERS = Number(process.env.LOAD_PLAYERS ?? 100);
const POOL = Number(process.env.LOAD_POOL ?? 10);
let t: TestApp;
let org: Org;
const pct = (xs: number[], p: number): number => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil((p / 100) * xs.length) - 1)]!;
const r1 = (x: number) => Math.round(x * 10) / 10;
const stats = (xs: number[]) => ({ n: xs.length, p50: r1(pct(xs, 50)), p95: r1(pct(xs, 95)), max: r1(pct(xs, 100)) });

beforeAll(async () => {
  t = await makeApp({ DB_POOL_MAX: POOL }, { sse: true });
  org = await seedOrg(t);
  await t.app.listen({ port: 0, host: "127.0.0.1" });
});
afterAll(async () => {
  await t?.close();
});

describe("public game under load", () => {
  it(`${PLAYERS} anonymous players from one IP (pool ${POOL})`, async () => {
    const host = as(t, org.userA1.id, "web");
    const db = t.c.db.db;
    const q = { id: "q1", type: "question", input: "single_select", label: "Câu 1", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], answer: "a", time_limit: 30, points_mode: 1000 };
    const g = await host("game.game.create", { name: "Tải công khai" });
    await host("form.form.save_draft", { form_id: g.id, config: FormConfigSchema.parse({ schema: "soe-form/1", title: "T", blocks: [q], game: { access: "public", fields: [{ key: "full_name", required: true }, { key: "email", required: false }] } }), version: 1 });
    await host("form.form.publish", { form_id: g.id });
    const opened = await host("game.room.open", { form_id: g.id });
    const roomId = opened.state.room_id as string;
    const pin = opened.state.pin as string;
    const port = (t.app.server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}/api/v1`;
    const ms = async <T,>(f: () => Promise<T>, into: number[]): Promise<T> => {
      const a = performance.now();
      const x = await f();
      into.push(performance.now() - a);
      return x;
    };

    // ---- join: everybody at once (a room of people pressing "Vào phòng" together) ----
    const joinT: number[] = [];
    const people: { cookie: string; csrf: string }[] = new Array(PLAYERS);
    // 50 at a time: the test machine's listen queue (macOS: 128) resets more at once; a real room of 300 reaches the server over many seconds and from many devices.
    const joinOne = async (i: number) => {
        const res = await ms(() => fetch(`${base}/game/rooms/join`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin, nickname: `N${i}`, info: { full_name: `Người ${i}`, email: `n${i}@example.com` } }) }), joinT);
        expect(res.status).toBe(200);
        const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0]!;
        const body = (await res.json()) as { data: { csrf: string } };
        people[i] = { cookie, csrf: body.data.csrf };
    };
    for (let at = 0; at < PLAYERS; at += 50) await Promise.all(Array.from({ length: Math.min(50, PLAYERS - at) }, (_, k) => joinOne(at + k)));

    // ---- streams ----
    const ctls: AbortController[] = [];
    const got: Map<number, number>[] = people.map(() => new Map());
    for (let i = 0; i < PLAYERS; i++) {
      const ctl = new AbortController();
      ctls.push(ctl);
      const res = await fetch(`${base}/game/rooms/${roomId}/stream`, { headers: { cookie: people[i]!.cookie }, signal: ctl.signal });
      expect(res.status).toBe(200);
      void (async () => {
        const rd = res.body!.getReader();
        const dec = new TextDecoder();
        let buf = "";
        try {
          for (;;) {
            const { done, value } = await rd.read();
            if (done) break;
            const at = performance.timeOrigin + performance.now();
            buf += dec.decode(value, { stream: true });
            let k: number;
            while ((k = buf.indexOf("\n\n")) >= 0) {
              const block = buf.slice(0, k);
              buf = buf.slice(k + 2);
              const data = /^data: (.*)$/m.exec(block)?.[1];
              if (data && /^event: state$/m.test(block)) got[i]!.set((JSON.parse(data) as { seq: number }).seq, at);
            }
          }
        } catch {
          /* aborted */
        }
      })();
    }
    await new Promise((r) => setTimeout(r, 300));
    const roomSeq = async () => ((await db.execute(sql`/*scope:system*/ SELECT seq FROM game_rooms WHERE id = ${roomId}::uuid`)).rows[0] as { seq: number }).seq;
    await host("game.room.start", { room_id: roomId, seq: await roomSeq() });
    await db.execute(sql`/*scope:system*/ UPDATE game_rooms SET answers_open_at = now() - interval '1 second', deadline = now() + interval '30 seconds' WHERE id = ${roomId}::uuid`);

    // ---- answers: spread over 2 seconds ----
    const ansT: number[] = [];
    await Promise.all(
      people.map(async (p, i) => {
        await new Promise((r) => setTimeout(r, (2000 * i) / PLAYERS));
        const res = await ms(() => fetch(`${base}/game/rooms/${roomId}/answers`, { method: "POST", headers: { "content-type": "application/json", cookie: p.cookie, "x-csrf-token": p.csrf }, body: JSON.stringify({ question_index: 0, answer: i % 2 ? "a" : "b" }) }), ansT);
        expect(res.status).toBe(200);
      }),
    );
    // The last answer revealed the question by itself (everybody answered): wait for every stream to get the state.
    const seqReveal = await roomSeq();
    const end = Date.now() + 15_000;
    while (!got.every((m) => m.has(seqReveal))) {
      if (Date.now() > end) throw new Error(`timeout: ${got.filter((m) => !m.has(seqReveal)).length} streams did not get the reveal`);
      await new Promise((r) => setTimeout(r, 10));
    }
    const lastAnswerAt = performance.timeOrigin + performance.now();
    const sig = got.map((m) => m.get(seqReveal)!);
    const reveal2all = Math.max(...sig) - Math.min(...sig);

    // ---- me: after the reveal, spread over 300 ms ----
    const meT: number[] = [];
    await Promise.all(
      people.map(async (p) => {
        await new Promise((r) => setTimeout(r, Math.random() * 300));
        const res = await ms(() => fetch(`${base}/game/rooms/${roomId}/me`, { headers: { cookie: p.cookie } }), meT);
        expect(res.status).toBe(200);
        await res.arrayBuffer();
      }),
    );
    void lastAnswerAt;
    const out = { players: PLAYERS, pool: POOL, one_ip: true, join_ms: stats(joinT), answer_ms: stats(ansT), me_ms: stats(meT), reveal_signal_spread_ms: r1(reveal2all) };
    console.warn("LOAD: " + JSON.stringify(out));
    if (process.env.LOAD_OUT) writeFileSync(process.env.LOAD_OUT, JSON.stringify(out, null, 2));
    for (const c of ctls) c.abort();
    expect(out.answer_ms.p95).toBeLessThan(300);
    expect(out.me_ms.p95).toBeLessThan(300);
  }, 120_000);
});
