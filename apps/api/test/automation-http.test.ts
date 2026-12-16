import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { isBlockedAddress, safeFetch, SafeFetchError } from "../src/core/safe-fetch";
import { processQueuedRuns, type RunnerDeps } from "../src/modules/automation";
import { signBody } from "../src/modules/automation/signature";
import { as, drainOutbox, fails, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** 13B-1: the safe outgoing fetch, Connections and the HTTP node (design module13 6.4, 8.4). A local server stands in for the outside world. Invented data only. */
let t: TestApp;
let org: Org;
type Who = ReturnType<typeof as>;
let userA1: Who, userA2: Who, mgrA: Who, mgrB: Who, admin: Who;
let deps: RunnerDeps;
let server: Server;
let base: string;
const seen: { method: string; url: string; headers: IncomingMessage["headers"]; body: string }[] = [];
let failTimes = 0;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  userA1 = as(t, org.userA1.id);
  userA2 = as(t, org.userA2.id);
  mgrA = as(t, org.mgrA.id);
  mgrB = as(t, org.mgrB.id);
  admin = as(t, org.admin.id);
  await unlimit(t, org.userA1.id);
  deps = { db: t.c.db.db, executor: t.c.executor, registry: t.c.registry, logger: t.c.logger, retryBaseMs: 1, authSecret: t.c.config.AUTH_SECRET, allowLocalHttp: true };
  const cur = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === "automation.max_personal");
  await admin("system.setting.set", { key: "automation.max_personal", value: 200, ...(cur ? { version: cur.version } : {}) });
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks).toString("utf8") });
      const u = new URL(req.url ?? "/", "http://x");
      if (u.pathname === "/json") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, list: [1, 2, 3], echo: u.searchParams.get("q") }));
      if (u.pathname === "/text") return void res.writeHead(404, { "content-type": "text/plain" }).end("khong co");
      if (u.pathname === "/flaky") return void (failTimes-- > 0 ? res.writeHead(503).end("busy") : res.writeHead(200, { "content-type": "application/json" }).end("{\"fine\":true}"));
      if (u.pathname === "/big") return void res.writeHead(200).end(Buffer.alloc(1024 * 1024 + 10, 97));
      if (u.pathname === "/slow") return void setTimeout(() => res.writeHead(200).end("late"), 3000);
      if (u.pathname === "/r1") return void res.writeHead(302, { location: "/r2" }).end();
      if (u.pathname === "/r2") return void res.writeHead(302, { location: "/r3" }).end();
      if (u.pathname === "/r3") return void res.writeHead(302, { location: "/r4" }).end();
      if (u.pathname === "/r4") return void res.writeHead(302, { location: "/json" }).end();
      if (u.pathname === "/to-internal") return void res.writeHead(302, { location: "http://10.255.255.1:9/x" }).end();
      res.writeHead(200).end("hi");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await t.close();
});

const node = (id: string, type: string, config: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id, type, label: id, config, ...extra });
const edge = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });

describe("safe fetch", () => {
  it("knows the addresses that must not be called", () => {
    for (const a of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "not-an-ip"]) expect(isBlockedAddress(a), a).toBe(true);
    for (const a of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "93.184.216.34", "2606:4700:4700::1111"]) expect(isBlockedAddress(a), a).toBe(false);
  });

  it("refuses a local server by default, by number and by name", async () => {
    await expect(safeFetch(`${base}/json`)).rejects.toMatchObject({ code: "blocked_address" });
    const port = new URL(base).port;
    await expect(safeFetch(`http://localhost:${port}/json`)).rejects.toMatchObject({ code: "blocked_address" });
    await expect(safeFetch("http://[::1]:1/")).rejects.toMatchObject({ code: "blocked_address" });
    await expect(safeFetch("http://169.254.169.254/latest/meta-data")).rejects.toMatchObject({ code: "blocked_address" });
    await expect(safeFetch("ftp://example.com/x")).rejects.toMatchObject({ code: "invalid_url" });
  });

  it("follows at most 3 redirects, checks each target, cuts the size and the time", async () => {
    const allow = ["127.0.0.1"];
    const ok = await safeFetch(`${base}/json`, { allowAddresses: allow });
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.body.toString()).list).toEqual([1, 2, 3]);
    await expect(safeFetch(`${base}/r1`, { allowAddresses: allow })).rejects.toMatchObject({ code: "too_many_redirects" });
    // /to-internal answers with a redirect to a private address: refused although the first hop was allowed.
    await expect(safeFetch(`${base}/to-internal`, { allowAddresses: allow })).rejects.toMatchObject({ code: "blocked_address" });
    await expect(safeFetch(`${base}/big`, { allowAddresses: allow })).rejects.toMatchObject({ code: "too_large" });
    await expect(safeFetch(`${base}/slow`, { allowAddresses: allow, timeoutMs: 400 })).rejects.toMatchObject({ code: "timeout" });
    expect(new SafeFetchError("network", "x")).toBeInstanceOf(Error);
  });
});

describe("Connections", () => {
  it("are created, never returned in clear, scoped like automations", async () => {
    const c = await userA1("automation.connection.create", { kind: "personal", name: "Khoá thử", auth_kind: "bearer", secret: "tok-SECRET-123" });
    expect(c.has_secret).toBe(true);
    expect(JSON.stringify(c)).not.toContain("SECRET");
    const list = await userA1("automation.connection.list", {});
    expect(list.items.map((x: { id: string }) => x.id)).toContain(c.id);
    expect(JSON.stringify(list)).not.toContain("SECRET");
    // stored encrypted
    const [raw] = (await t.c.db.db.execute(sql`SELECT secret_enc FROM automation_connections WHERE /*scope:system*/ id = ${c.id}::uuid`)).rows as { secret_enc: string }[];
    expect(raw!.secret_enc).not.toContain("SECRET");
    // another person does not see it, cannot change it
    expect((await userA2("automation.connection.list", {})).items.map((x: { id: string }) => x.id)).not.toContain(c.id);
    expect((await fails(userA2("automation.connection.update", { id: c.id, version: c.version, name: "x" }))).code).toBe("not_found");
    expect((await fails(userA2("automation.connection.delete", { id: c.id, version: c.version }))).code).toBe("not_found");
    const u = await userA1("automation.connection.update", { id: c.id, version: c.version, name: "Khoá thử 2", secret: "tok-NEW-456" });
    expect(u.name).toBe("Khoá thử 2");
    expect(JSON.stringify(u)).not.toContain("NEW-456");
    await userA1("automation.connection.delete", { id: c.id, version: u.version });
    expect((await userA1("automation.connection.list", {})).items.map((x: { id: string }) => x.id)).not.toContain(c.id);
  });

  it("a tree connection: the owner of the tree or Admin; a person who is not a Manager cannot; Basic needs user:password", async () => {
    expect((await fails(userA1("automation.connection.create", { kind: "tree", name: "x", auth_kind: "bearer", secret: "s" }))).code).toBe("forbidden");
    const c = await mgrA("automation.connection.create", { kind: "tree", name: "Cây A", auth_kind: "api_key_header", header_name: "X-Key", secret: "k" });
    expect(c.header_name).toBe("X-Key");
    expect((await mgrB("automation.connection.list", {})).items.map((x: { id: string }) => x.id)).not.toContain(c.id);
    expect((await admin("automation.connection.list", {})).items.map((x: { id: string }) => x.id)).toContain(c.id);
    expect((await fails(userA1("automation.connection.create", { kind: "personal", name: "b", auth_kind: "basic", secret: "khongcohaicham" }))).code).toBe("validation_error");
  });

  it("are not open to AI", async () => {
    for (const n of ["create", "update", "delete"]) expect(t.c.registry.get(`automation.connection.${n}`)!.aiAllowed).toBe(false);
  });
});

async function publish(who: Who, flow: unknown, o: { kind?: "personal" | "tree"; tree_manager_id?: string } = {}) {
  const a = await who("automation.automation.create", { kind: o.kind ?? "personal", name: `H ${Math.random().toString(36).slice(2, 8)}`, flow, tree_manager_id: o.tree_manager_id });
  await who("automation.automation.publish", { id: a.id, etag: a.draft_etag });
  return a.id as string;
}
const sheet = async (who: Who = userA1) => makeTable(who, { columns: [{ name: "Tên", type: "text" }] });
async function runOnce(who: Who, flow: (m: Awaited<ReturnType<typeof sheet>>) => unknown, o: { kind?: "personal" | "tree"; tree_manager_id?: string; rows?: number } = {}) {
  const m = await sheet(who);
  const id = await publish(who, flow(m), o);
  await who("datahub.row.create", { table_id: m.tableId, data: { [m.cols["Tên"]!.key]: "Công ty Thử" } });
  await drainOutbox(t);
  await processQueuedRuns(deps);
  const runs = (await who("automation.run.list", { automation_id: id, limit: 10 })).items as { id: string; status: string; reason: string | null }[];
  const run = runs[0]!;
  const detail = await who("automation.run.get", { id: run.id });
  return { id, run, detail: detail as { status: string; reason: string | null; steps: { node_id: string; status: string; input: any; output: any; error: any; attempts: number }[] }, m }; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const trig = (m: { tableId: string }) => node("t1", "trigger.row.created", { table_id: m.tableId });

describe("HTTP node", () => {
  it("calls with variables, a key from a Connection, and reads the JSON answer", async () => {
    const conn = await userA1("automation.connection.create", { kind: "personal", name: "Bearer", auth_kind: "bearer", secret: "tok-ABC" });
    const m = await sheet();
    const id = await publish(userA1, {
      nodes: [
        trig(m),
        node("h1", "http.request", { method: "POST", url: `${base}/json`, query: [{ name: "q", value: "{t1.row_id}" }], headers: [{ name: "X-Test", value: "abc" }], body_mode: "json", body: { ten: `{t1.row.${m.cols["Tên"]!.key}}` }, connection_id: conn.id }),
        node("n1", "logic.set_variable", { variables: [{ name: "first", value: { mode: "fixed", value: "{h1.body.list[0]}" } }, { name: "echo", value: { mode: "fixed", value: "{h1.body.echo}" } }] }),
      ],
      edges: [edge("t1", "h1"), edge("h1", "n1")],
    });
    seen.length = 0;
    const row = await userA1("datahub.row.create", { table_id: m.tableId, data: { [m.cols["Tên"]!.key]: "Công ty Thử" } });
    await drainOutbox(t);
    await processQueuedRuns(deps);
    const [run] = (await userA1("automation.run.list", { automation_id: id })).items as { id: string; status: string }[];
    const d = await userA1("automation.run.get", { id: run!.id });
    expect(d.status).toBe("succeeded");
    const call = seen.find((s) => s.url.startsWith("/json"))!;
    expect(call.method).toBe("POST");
    expect(call.url).toContain(`q=${row.id}`);
    expect(call.headers.authorization).toBe("Bearer tok-ABC");
    expect(call.headers["x-test"]).toBe("abc");
    expect(call.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(call.body)).toEqual({ ten: "Công ty Thử" });
    const h1 = d.steps.find((s: { node_id: string }) => s.node_id === "h1");
    expect(h1.output.status).toBe(200);
    expect(h1.output.body.list).toEqual([1, 2, 3]);
    expect(d.steps.find((s: { node_id: string }) => s.node_id === "n1").output).toEqual({ first: 1, echo: row.id });
    // the key never reaches the stored step
    expect(JSON.stringify(d.steps)).not.toContain("tok-ABC");
  });

  it("signs with HMAC (the Connection's key) and the receiver can verify it", async () => {
    const conn = await userA1("automation.connection.create", { kind: "personal", name: "Ký", auth_kind: "api_key_header", secret: "hmac-key-1" });
    seen.length = 0;
    const r = await runOnce(userA1, (m) => ({ nodes: [trig(m), node("h1", "http.request", { method: "POST", url: `${base}/json`, body_mode: "json", body: { a: 1 }, connection_id: conn.id, sign_hmac: true })], edges: [edge("t1", "h1")] }));
    expect(r.detail.status).toBe("succeeded");
    const call = seen.find((s) => s.url === "/json")!;
    const ts = call.headers["x-soe-timestamp"] as string;
    expect(call.headers["x-soe-signature"]).toBe(`sha256=${createHmac("sha256", "hmac-key-1").update(`${ts}.${call.body}`).digest("hex")}`);
    expect(call.headers["x-soe-signature"]).toBe(signBody("hmac-key-1", call.body, ts));
    // signing without a Connection cannot be published
    const a = await userA1("automation.automation.create", { kind: "personal", name: "Ký thiếu", flow: { nodes: [node("t1", "trigger.manual", {}), node("h1", "http.request", { url: `${base}/x`, sign_hmac: true })], edges: [edge("t1", "h1")] } });
    const e = await fails(userA1("automation.automation.publish", { id: a.id, etag: a.draft_etag }));
    expect(JSON.stringify(e.details)).toContain("hmac_needs_connection");
  });

  it("a Connection of another scope cannot be used; a deleted one fails clearly", async () => {
    const foreign = await userA2("automation.connection.create", { kind: "personal", name: "Của A2", auth_kind: "bearer", secret: "x" });
    const r = await runOnce(userA1, (m) => ({ nodes: [trig(m), node("h1", "http.request", { url: `${base}/json`, connection_id: foreign.id })], edges: [edge("t1", "h1")] }));
    expect(r.run.status).toBe("failed");
    expect(r.detail.steps.find((s) => s.node_id === "h1")!.error.code).toBe("forbidden");
    const mine = await userA1("automation.connection.create", { kind: "personal", name: "Sẽ xoá", auth_kind: "bearer", secret: "x" });
    await userA1("automation.connection.delete", { id: mine.id, version: mine.version });
    const r2 = await runOnce(userA1, (m) => ({ nodes: [trig(m), node("h1", "http.request", { url: `${base}/json`, connection_id: mine.id })], edges: [edge("t1", "h1")] }));
    expect(r2.detail.steps.find((s) => s.node_id === "h1")!.error.code).toBe("not_found");
  });

  it("a tree automation uses a tree Connection of its own tree only", async () => {
    const conn = await mgrA("automation.connection.create", { kind: "tree", name: "Cây A", auth_kind: "bearer", secret: "tree-key" });
    seen.length = 0;
    const r = await runOnce(mgrA, (m) => ({ nodes: [trig(m), node("h1", "http.request", { url: `${base}/json`, connection_id: conn.id })], edges: [edge("t1", "h1")] }), { kind: "tree", tree_manager_id: org.mgrA.id });
    expect(r.detail.status).toBe("succeeded");
    expect(seen.find((s) => s.url === "/json")!.headers.authorization).toBe("Bearer tree-key");
    // the same Connection is not usable by an automation of another tree
    const other = await runOnce(mgrB, (m) => ({ nodes: [trig(m), node("h1", "http.request", { url: `${base}/json`, connection_id: conn.id })], edges: [edge("t1", "h1")] }), { kind: "tree", tree_manager_id: org.mgrB.id });
    expect(other.detail.steps.find((s) => s.node_id === "h1")!.error.code).toBe("forbidden");
  });

  it("an answer that is not 2xx is data; 5xx is a failure that Thử lại can retry; blocked addresses and the Admin switch stop the call", async () => {
    const r = await runOnce(userA1, (m) => ({ nodes: [trig(m), node("h1", "http.request", { url: `${base}/text` }), node("n1", "logic.set_variable", { variables: [{ name: "s", value: { mode: "fixed", value: "{h1.status}" } }] })], edges: [edge("t1", "h1"), edge("h1", "n1")] }));
    expect(r.detail.steps.find((s) => s.node_id === "h1")!.output).toMatchObject({ status: 404, ok: false, body: "khong co" });
    expect(r.detail.steps.find((s) => s.node_id === "n1")!.output).toEqual({ s: 404 });

    failTimes = 2;
    const retried = await runOnce(userA1, (m) => ({ nodes: [trig(m), node("h1", "http.request", { url: `${base}/flaky` }, { on_error: { mode: "retry", retries: 3 } })], edges: [edge("t1", "h1")] }));
    expect(retried.detail.status).toBe("succeeded");
    expect(retried.detail.steps.find((s) => s.node_id === "h1")!.attempts).toBe(3);

    failTimes = 99;
    const stopped = await runOnce(userA1, (m) => ({ nodes: [trig(m), node("h1", "http.request", { url: `${base}/flaky` })], edges: [edge("t1", "h1")] }));
    expect(stopped.detail.status).toBe("failed");
    expect(stopped.detail.steps.find((s) => s.node_id === "h1")!.error.code).toBe("http_status");
    failTimes = 0;

    // not allowed to reach an internal address when the test flag is off
    const strict = { ...deps, allowLocalHttp: false };
    const m = await sheet();
    const id = await publish(userA1, { nodes: [trig(m), node("h1", "http.request", { url: `${base}/json` })], edges: [edge("t1", "h1")] });
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await drainOutbox(t);
    await processQueuedRuns(strict);
    const [run] = (await userA1("automation.run.list", { automation_id: id })).items as { id: string }[];
    const d = await userA1("automation.run.get", { id: run!.id });
    expect(d.status).toBe("failed");
    expect(d.steps.find((s: { node_id: string }) => s.node_id === "h1").error.code).toBe("http_blocked");

    // APP_ENV=test (design ha-tang 7): the step fails with a clear message and nothing is sent
    const sentBefore = seen.length;
    const blockedDeps = { ...deps, appEnv: "test" as const };
    await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    await drainOutbox(t);
    await processQueuedRuns(blockedDeps);
    const blockedRuns = (await userA1("automation.run.list", { automation_id: id })).items as { id: string; status: string }[];
    const blockedRun = blockedRuns.find((x) => x.id !== run!.id)!;
    const bd = await userA1("automation.run.get", { id: blockedRun.id });
    expect(bd.status).toBe("failed");
    const bs = bd.steps.find((s: { node_id: string }) => s.node_id === "h1");
    expect(bs.error.code).toBe("outbound_blocked");
    expect(bs.error.message).toContain("Bị chặn ở bản test");
    expect(seen.length).toBe(sentBefore);

    // the Admin switch
    const cur = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === "automation.http_enabled");
    await admin("system.setting.set", { key: "automation.http_enabled", value: false, ...(cur ? { version: cur.version } : {}) });
    try {
      const off = await runOnce(userA1, (mm) => ({ nodes: [trig(mm), node("h1", "http.request", { url: `${base}/json` })], edges: [edge("t1", "h1")] }));
      expect(off.detail.steps.find((s) => s.node_id === "h1")!.error.code).toBe("http_disabled");
    } finally {
      const now = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === "automation.http_enabled");
      await admin("system.setting.set", { key: "automation.http_enabled", value: true, version: now!.version });
    }
  });

  it("a trial run does not call out: it returns the sample answer", async () => {
    const m = await sheet();
    const a = await userA1("automation.automation.create", { kind: "personal", name: "Thử HTTP", flow: { nodes: [trig(m), node("h1", "http.request", { url: `${base}/json`, response_sample: { fake: true } })], edges: [edge("t1", "h1")] } });
    seen.length = 0;
    const row = await userA1("datahub.row.create", { table_id: m.tableId, data: {} });
    const out = await userA1("automation.draft.test", { id: a.id, sample: { row_id: row.id } });
    expect(out.steps.find((s: { node_id: string }) => s.node_id === "h1").output.body).toEqual({ fake: true });
    expect(seen).toHaveLength(0);
  });
});
