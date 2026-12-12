import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { processQueuedRuns, startAutomationLoop, type RunnerDeps } from "../src/modules/automation";
import { signBody } from "../src/modules/automation/signature";
import { as, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** 13B-1: the incoming webhook (design module13 7): secret, signature, idempotency, size, rate, synchronous answer, rotating the secret. Invented data only. */
let t: TestApp;
let org: Org;
type Who = ReturnType<typeof as>;
let userA1: Who, userA2: Who;
let deps: RunnerDeps;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  userA1 = as(t, org.userA1.id);
  userA2 = as(t, org.userA2.id);
  await unlimit(t, org.userA1.id);
  deps = { db: t.c.db.db, executor: t.c.executor, registry: t.c.registry, logger: t.c.logger, retryBaseMs: 1, authSecret: t.c.config.AUTH_SECRET };
  const admin = as(t, org.admin.id);
  const cur = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === "automation.max_personal");
  await admin("system.setting.set", { key: "automation.max_personal", value: 200, ...(cur ? { version: cur.version } : {}) });
});
afterAll(async () => {
  await t.close();
});

const node = (id: string, type: string, config: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id, type, label: id, config, ...extra });
const edge = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });

interface Hook {
  id: string;
  path: string;
  secret: string;
}
/** Publishes an automation with one webhook trigger and returns its address and secret (shown once, at publish). */
async function makeHook(trigger: Record<string, unknown> = {}, rest: { nodes: unknown[]; edges: unknown[] } = { nodes: [node("n1", "logic.set_variable", { variables: [{ name: "a", value: { mode: "fixed", value: "{t1.body.a}" } }] })], edges: [edge("t1", "n1")] }): Promise<Hook> {
  const a = await userA1("automation.automation.create", { kind: "personal", name: `W ${Math.random().toString(36).slice(2, 8)}`, flow: { nodes: [node("t1", "trigger.webhook", trigger), ...rest.nodes], edges: rest.edges } });
  const p = await userA1("automation.automation.publish", { id: a.id, etag: a.draft_etag });
  expect(p.webhooks).toHaveLength(1);
  return { id: a.id, path: p.webhooks[0].path, secret: p.webhooks[0].secret };
}
const post = (h: Hook | string, body: unknown, headers: Record<string, string> = {}, raw?: string) =>
  t.app.inject({ method: "POST", url: typeof h === "string" ? h : h.path, headers: { "content-type": "application/json", ...headers }, payload: raw ?? JSON.stringify(body) });
const runsOf = async (id: string) => ((await userA1("automation.run.list", { automation_id: id, limit: 50 })).items as { id: string; status: string; reason: string | null }[]);

describe("incoming webhook", () => {
  it("answers 202 with the run id, runs the flow with the posted body as the output of the trigger", async () => {
    const h = await makeHook();
    expect(h.path).toMatch(/^\/hooks\/[\w-]{20,}$/);
    expect(h.secret).toMatch(/^whsec_/);
    const res = await post(h, { a: 41, deep: { x: [1, 2] } }, { "x-soe-secret": h.secret, "x-custom": "yes" });
    expect(res.statusCode).toBe(202);
    const { run_id } = res.json();
    expect(run_id).toBeTruthy();
    await processQueuedRuns(deps);
    const d = await userA1("automation.run.get", { id: run_id });
    expect(d.status).toBe("succeeded");
    expect(d.steps.find((s: { node_id: string }) => s.node_id === "n1").output).toEqual({ a: 41 });
    const trig = d.steps.find((s: { node_id: string }) => s.node_id === "t1").output;
    expect(trig.body).toEqual({ a: 41, deep: { x: [1, 2] } });
    expect(trig.headers["x-custom"]).toBe("yes");
    // credentials are not kept
    expect(JSON.stringify(d)).not.toContain(h.secret);
    expect(trig.headers["x-soe-secret"]).toBeUndefined();
  });

  it("refuses a wrong or missing secret, an unknown address, a bad signature, an old timestamp", async () => {
    const h = await makeHook();
    expect((await post(h, {})).statusCode).toBe(401);
    expect((await post(h, {}, { "x-soe-secret": "whsec_nope" })).statusCode).toBe(401);
    expect((await post("/hooks/does-not-exist-123456", {}, { "x-soe-secret": h.secret })).statusCode).toBe(404);
    const body = JSON.stringify({ a: 1 });
    // a signature over the bytes (no timestamp)
    const plain = `sha256=${createHmac("sha256", h.secret).update(body).digest("hex")}`;
    expect((await post(h, null, { "x-soe-signature": plain }, body)).statusCode).toBe(202);
    expect((await post(h, null, { "x-soe-signature": `sha256=${"0".repeat(64)}` }, body)).statusCode).toBe(401);
    // with a timestamp
    const now = Math.floor(Date.now() / 1000);
    const ok = signBody(h.secret, body, String(now));
    expect((await post(h, null, { "x-soe-signature": ok, "x-soe-timestamp": String(now) }, body)).statusCode).toBe(202);
    const old = String(now - 3600);
    expect((await post(h, null, { "x-soe-signature": signBody(h.secret, body, old), "x-soe-timestamp": old }, body)).statusCode).toBe(401);
    // the timestamp is part of what is signed
    expect((await post(h, null, { "x-soe-signature": ok, "x-soe-timestamp": String(now + 1) }, body)).statusCode).toBe(401);
    // a different body than the one signed
    expect((await post(h, null, { "x-soe-signature": plain }, JSON.stringify({ a: 2 }))).statusCode).toBe(401);
  });

  it("does not run twice for the same Idempotency-Key, or the same value of the chosen field", async () => {
    const h = await makeHook();
    const r1 = await post(h, { a: 1 }, { "x-soe-secret": h.secret, "idempotency-key": "order-0001-abc" });
    const r2 = await post(h, { a: 1 }, { "x-soe-secret": h.secret, "idempotency-key": "order-0001-abc" });
    expect(r1.statusCode).toBe(202);
    expect(r2.statusCode).toBe(202);
    expect(r2.json().run_id).toBe(r1.json().run_id);
    expect(r2.json().duplicate).toBe(true);
    expect(await runsOf(h.id)).toHaveLength(1);

    const g = await makeHook({ idempotency_field: "order.id" });
    const body = { order: { id: "SO-77" }, a: 1 };
    const a = await post(g, body, { "x-soe-secret": g.secret });
    const b = await post(g, { ...body, a: 2 }, { "x-soe-secret": g.secret });
    const c = await post(g, { order: { id: "SO-78" } }, { "x-soe-secret": g.secret });
    expect(b.json().run_id).toBe(a.json().run_id);
    expect(c.json().run_id).not.toBe(a.json().run_id);
    expect(await runsOf(g.id)).toHaveLength(2);
    // with neither, every call is a run
    const n = await makeHook();
    await post(n, {}, { "x-soe-secret": n.secret });
    await post(n, {}, { "x-soe-secret": n.secret });
    expect(await runsOf(n.id)).toHaveLength(2);
  });

  it("refuses a body over 1 MB, a body that is not JSON, and an automation that is not running", async () => {
    const h = await makeHook();
    const big = JSON.stringify({ pad: "x".repeat(1024 * 1024 + 100) });
    expect((await post(h, null, { "x-soe-secret": h.secret }, big)).statusCode).toBe(413);
    expect((await post(h, null, { "x-soe-secret": h.secret }, "{not json")).statusCode).toBe(400);
    expect((await t.app.inject({ method: "POST", url: h.path, headers: { "content-type": "text/plain", "x-soe-secret": h.secret }, payload: "hi" })).statusCode).toBe(415);
    await userA1("automation.automation.set_status", { id: h.id, status: "paused" });
    const paused = await post(h, {}, { "x-soe-secret": h.secret });
    expect(paused.statusCode).toBe(409);
    await userA1("automation.automation.set_status", { id: h.id, status: "active" });
    expect((await post(h, {}, { "x-soe-secret": h.secret })).statusCode).toBe(202);
  });

  it("allows 60 calls a minute for one webhook, not for the others", async () => {
    const h = await makeHook();
    const other = await makeHook();
    let limited = 0;
    for (let i = 0; i < 64; i++) {
      const r = await post(h, { i }, { "x-soe-secret": h.secret });
      if (r.statusCode === 429) limited++;
      else expect(r.statusCode).toBe(202);
    }
    expect(limited).toBe(4);
    expect((await post(other, {}, { "x-soe-secret": other.secret })).statusCode).toBe(202);
  });

  it("a new secret replaces the old; the address stays; only the owner can ask; republishing keeps both", async () => {
    const h = await makeHook();
    expect((await post(h, {}, { "x-soe-secret": h.secret })).statusCode).toBe(202);
    const list = await userA1("automation.webhook.list", { automation_id: h.id });
    expect(list.items).toHaveLength(1);
    expect(list.items[0].path).toBe(h.path);
    expect(JSON.stringify(list)).not.toContain("whsec_");
    expect((await fails(userA2("automation.webhook.rotate_secret", { automation_id: h.id, node_id: "t1" }))).code).toBe("not_found");
    const rot = await userA1("automation.webhook.rotate_secret", { automation_id: h.id, node_id: "t1" });
    expect(rot.path).toBe(h.path);
    expect(rot.secret).not.toBe(h.secret);
    expect((await post(h, {}, { "x-soe-secret": h.secret })).statusCode).toBe(401);
    expect((await post(h, {}, { "x-soe-secret": rot.secret })).statusCode).toBe(202);
    const a = await userA1("automation.automation.get", { id: h.id });
    const p2 = await userA1("automation.automation.publish", { id: h.id, etag: a.draft_etag });
    expect(p2.webhooks).toEqual([]);
    expect((await post(h, {}, { "x-soe-secret": rot.secret })).statusCode).toBe(202);
    // stored encrypted, and the secret is never an AI or REST output of any query
    const [raw] = (await t.c.db.db.execute(sql`SELECT secret_enc FROM automation_webhooks WHERE /*scope:system*/ automation_id = ${h.id}::uuid`)).rows as { secret_enc: string }[];
    expect(raw!.secret_enc).not.toContain("whsec_");
    expect(t.c.registry.get("automation.webhook.rotate_secret")!.aiAllowed).toBe(false);
  });

  it("synchronous: waits for the run and answers with the 'Trả lời webhook' step; a failed run is a 500", async () => {
    const h = await makeHook({ sync: true }, {
      nodes: [node("n1", "logic.set_variable", { variables: [{ name: "double", value: { mode: "formula", formula: "[t1.body.n] * 2" } }] }), node("r1", "webhook.respond", { status: 201, body: { result: "{n1.double}", note: "xong" } })],
      edges: [edge("t1", "n1"), edge("n1", "r1")],
    });
    const loop = startAutomationLoop(deps, 20, async () => 2);
    try {
      const res = await post(h, { n: 21 }, { "x-soe-secret": h.secret });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toEqual({ result: 42, note: "xong" });
      const bad = await makeHook({ sync: true }, { nodes: [node("c1", "code.js", { code: "throw new Error('x')" }), node("r1", "webhook.respond", { status: 200, body: "ok" })], edges: [edge("t1", "c1"), edge("c1", "r1")] });
      const res2 = await post(bad, {}, { "x-soe-secret": bad.secret });
      expect(res2.statusCode).toBe(500);
      expect(res2.json().status).toBe("failed");
      const text = await makeHook({ sync: true }, { nodes: [node("r1", "webhook.respond", { status: 200, body: "pong" })], edges: [edge("t1", "r1")] });
      const res3 = await post(text, {}, { "x-soe-secret": text.secret });
      expect(res3.statusCode).toBe(200);
      expect(res3.body).toBe("pong");
    } finally {
      await loop.stop();
    }
  });

  it("a trial run of a webhook flow uses the pasted sample and sends nothing", async () => {
    const a = await userA1("automation.automation.create", { kind: "personal", name: "Thử webhook", flow: { nodes: [node("t1", "trigger.webhook", {}), node("n1", "logic.set_variable", { variables: [{ name: "a", value: { mode: "fixed", value: "{t1.body.a}" } }] })], edges: [edge("t1", "n1")] } });
    const out = await userA1("automation.draft.test", { id: a.id, sample: { payload: { a: "mẫu" } } });
    expect(out.status).toBe("succeeded");
    expect(out.steps.find((s: { node_id: string }) => s.node_id === "n1").output).toEqual({ a: "mẫu" });
  });
});
