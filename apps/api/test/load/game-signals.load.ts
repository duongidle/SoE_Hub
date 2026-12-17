import { performance } from "node:perf_hooks";
import { writeFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { users, newId } from "@soe/db";
import { as } from "../dh-helpers";
import { seedOrg, type Org } from "../fixtures";
import { makeApp, type TestApp } from "../helpers";
import { FormConfigSchema } from "../../src/modules/form/config";

/**
 * 14A load test of the live game signals (design module14 6, step 1 "đo trước khi khẳng định"). Not a unit test:
 *
 *   TEST_DB_NAME=soe_hub_test_game pnpm exec vitest run -c vitest.load.config.ts game-signals
 *
 * (1) PLAYERS (100) real SSE connections to `GET /game/rooms/:id/stream` on a real HTTP port; the host sends SIGNALS (20) `pg_notify('soe_game', ...)`
 *     one by one; the latency is client receive time minus the time just before the notify (same machine, same clock): p50, p95, max.
 * (2) the same through the real command (`game.room.lock` toggled 20 times): the time from the call to the last of the 100 clients receiving.
 * (3) ANSWERS (100) inserts into `game_answers` (the answer of each player) spread over 2 seconds with a pool of 10 connections: the time of each insert.
 * LOAD_OUT: a file for the numbers as JSON. Invented data only.
 */
const PLAYERS = Number(process.env.LOAD_PLAYERS ?? 100);
const SIGNALS = Number(process.env.LOAD_SIGNALS ?? 20);
const POOL = Number(process.env.LOAD_POOL ?? 10);

let t: TestApp;
let org: Org;
const pct = (xs: number[], p: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
};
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

describe("game signals under load", () => {
  it(`${PLAYERS} streams, ${SIGNALS} signals, ${PLAYERS} answers in 2 seconds (pool ${POOL})`, async () => {
    const host = as(t, org.userA1.id, "web");
    const db = t.c.db.db;
    const tag = Math.random().toString(36).slice(2, 8);
    const ids: string[] = [];
    for (let i = 0; i < PLAYERS; i++) ids.push(newId());
    await db.insert(users).values(ids.map((id, i) => ({ id, email: `p${i}.${tag}@base.vn`, fullName: `Người chơi ${i}`, roles: ["user" as const], status: "active" as const })));
    const q = { id: "q1", type: "question", input: "single_select", label: "Câu 1", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], answer: "a", time_limit: 20, points_mode: 1000 };
    const g = await host("game.game.create", { name: "Tải" });
    await host("form.form.save_draft", { form_id: g.id, config: FormConfigSchema.parse({ schema: "soe-form/1", title: "Tải", blocks: [q] }) });
    await host("form.form.publish", { form_id: g.id });
    const opened = await host("game.room.open", { form_id: g.id });
    const roomId = opened.state.room_id as string;
    const pin = opened.state.pin as string;
    for (let i = 0; i < PLAYERS; i += 10) await Promise.all(ids.slice(i, i + 10).map((id, k) => as(t, id, "web")("game.room.join", { pin, nickname: `N${i + k}` })));

    // ---- (1) streams ----
    const port = (t.app.server.address() as { port: number }).port;
    const got: { event: string; at: number; data: string }[][] = ids.map(() => []);
    const ctls: AbortController[] = [];
    for (let i = 0; i < PLAYERS; i++) {
      const ctl = new AbortController();
      ctls.push(ctl);
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/game/rooms/${roomId}/stream`, { headers: { "x-dev-actor": ids[i]! }, signal: ctl.signal });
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
              const ev = /^event: (.*)$/m.exec(block)?.[1];
              const data = /^data: (.*)$/m.exec(block)?.[1];
              if (ev && data) got[i]!.push({ event: ev, at, data });
            }
          }
        } catch {
          /* aborted */
        }
      })();
    }
    const waitAll = async (pred: (list: typeof got[number]) => boolean, ms = 10_000) => {
      const end = Date.now() + ms;
      while (!got.every(pred)) {
        if (Date.now() > end) throw new Error(`timeout: ${got.filter((x) => !pred(x)).length} streams did not receive`);
        await new Promise((r) => setTimeout(r, 5));
      }
    };
    await waitAll((l) => l.some((e) => e.event === "ready"));

    const lat: number[] = [];
    for (let s = 0; s < SIGNALS; s++) {
      const t0 = performance.timeOrigin + performance.now();
      const payload = JSON.stringify({ room_id: roomId, seq: 1000 + s, kind: "state", audience: "all", data: { t0, n: s } });
      await db.execute(sql`SELECT pg_notify('soe_game', ${payload})`);
      await waitAll((l) => l.some((e) => e.event === "state" && (JSON.parse(e.data) as { seq: number }).seq === 1000 + s));
      for (const l of got) lat.push(l.find((e) => e.event === "state" && (JSON.parse(e.data) as { seq: number }).seq === 1000 + s)!.at - t0);
      await new Promise((r) => setTimeout(r, 30));
    }
    // ---- (2) the real command ----
    const cmd: number[] = [];
    let locked = false;
    for (let s = 0; s < SIGNALS; s++) {
      locked = !locked;
      const before = (await db.execute(sql`/*scope:system*/ SELECT seq FROM game_rooms WHERE id = ${roomId}::uuid`)).rows[0] as { seq: number };
      const t0 = performance.timeOrigin + performance.now();
      await host("game.room.lock", { room_id: roomId, locked });
      await waitAll((l) => l.some((e) => e.event === "state" && (JSON.parse(e.data) as { seq: number }).seq === before.seq + 1));
      const last = Math.max(...got.map((l) => l.find((e) => e.event === "state" && (JSON.parse(e.data) as { seq: number }).seq === before.seq + 1)!.at));
      cmd.push(last - t0);
      await new Promise((r) => setTimeout(r, 30));
    }
    // ---- (3) answers ----
    const ins: number[] = [];
    await Promise.all(
      ids.map(async (id, i) => {
        await new Promise((r) => setTimeout(r, (2000 * i) / PLAYERS));
        const a = performance.now();
        await db.execute(sql`/*scope:system*/ INSERT INTO game_answers (room_id, question_index, user_id, answer, elapsed_ms) VALUES (${roomId}::uuid, 0, ${id}::uuid, '"a"'::jsonb, ${i * 20}::int) ON CONFLICT DO NOTHING`);
        ins.push(performance.now() - a);
      }),
    );
    const out = { players: PLAYERS, pool: POOL, signal_latency_ms: stats(lat), command_to_last_client_ms: stats(cmd), answer_insert_ms: stats(ins) };
    console.warn("LOAD: " + JSON.stringify(out));
    if (process.env.LOAD_OUT) writeFileSync(process.env.LOAD_OUT, JSON.stringify(out, null, 2));
    for (const c of ctls) c.abort();
    expect(out.signal_latency_ms.p95).toBeLessThan(300);
  });
});
