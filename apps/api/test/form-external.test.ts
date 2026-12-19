import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { actorOf, as, fails, unlimit } from "./dh-helpers";
import { activeToken, seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { fillToken, resetSpamState } from "../src/modules/form";
import { EXTERNAL, resetExternalState, setExternalRuntime, setExternalTransportForTests } from "../src/modules/form/external";
import { buildRequest, coerce, getPath } from "../src/modules/form/external-request";
import { formTransferHandler } from "../src/modules/form/transfer";
import { isBlockedAddress, safeFetch } from "../src/core/safe-fetch";

/* eslint-disable @typescript-eslint/no-explicit-any */
const SECRET = "sk_live_TOPSECRET_9f8e7d6c";
let t: TestApp;
let org: Org;
let a: ReturnType<typeof as>;
let other: ReturnType<typeof as>;
let admin: ReturnType<typeof as>;

// ---- the fake API (a server on localhost; the real call out stays guarded, see the transport below) ----
interface Seen { method: string; path: string; headers: http.IncomingHttpHeaders; body: string }
let server: http.Server;
let port = 0;
let seen: Seen[] = [];
let toApi: { url: string; opts: any }[] = []; // what the form asked the transport to call (host as the owner wrote it)
const LIST = { data: { items: [
  { id: "c1", name: "An", deal: { amount: 1500 }, since: "2026-01-02", site: "https://a.vn", tags: ["x", "y"] },
  { id: "c2", name: "Bình", deal: { amount: "2500" }, since: "bad", site: "javascript:alert(1)", tags: "z" },
] } };
let behaviour: "fake" | "guarded" = "fake";
let active = 0; // requests the fake API is serving right now, and the most it ever served at once
let peak = 0;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  await unlimit(t, org.userA1.id);
  await unlimit(t, org.userA2.id);
  a = as(t, org.userA1.id);
  other = as(t, org.userA2.id);
  admin = as(t, org.admin.id);
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      seen.push({ method: req.method!, path: req.url!, headers: req.headers, body: Buffer.concat(chunks).toString() });
      const u = new URL(req.url!, "http://x");
      const json = (code: number, body: unknown, type = "application/json") => {
        res.writeHead(code, { "content-type": type });
        res.end(typeof body === "string" ? body : JSON.stringify(body));
      };
      if (u.pathname === "/slow") {
        active++;
        peak = Math.max(peak, active);
        return void setTimeout(() => {
          active--;
          json(200, LIST);
        }, 400);
      }
      if (u.pathname === "/big") return json(200, JSON.stringify({ data: { items: [{ id: "x", name: "x".repeat(2 * 1024 * 1024) }] } }));
      if (u.pathname === "/text") return json(200, "hello", "text/plain");
      if (u.pathname === "/echo-key") return json(200, { data: { items: [{ id: "c1", sent: String(req.headers.authorization) }] } });
      if (u.pathname === "/one") return json(200, { id: "c9", name: "Chi", deal: { amount: 7 } });
      if (u.pathname === "/none") return json(200, { data: { items: [] } });
      if (u.pathname === "/page") return json(200, "<html><body>Xin chào</body></html>", "text/html");
      if (u.pathname === "/blank") return json(200, "", "text/plain");
      if (u.pathname === "/gone") return json(404, { error: "khong co" });
      if (u.pathname === "/plain-json") return json(200, LIST, "text/plain");
      if (u.pathname === "/broken") return json(200, "{not json");
      if (u.pathname === "/fail") return json(500, { error: "boom" });
      if (u.pathname === "/to-other") { res.writeHead(302, { location: `http://localhost:${port}/customers/after${u.search}` }); return void res.end(); }
      if (u.pathname === "/to-private") { res.writeHead(302, { location: "http://10.0.0.5/secret" }); return void res.end(); }
      if (u.pathname === "/to-meta") { res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data" }); return void res.end(); }
      if (u.pathname === "/loop") { res.writeHead(302, { location: "/loop" }); return void res.end(); }
      if (u.pathname === "/same") { res.writeHead(302, { location: "/customers/after" + u.search }); return void res.end(); }
      return json(200, LIST);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  // The test transport: the host the owner wrote (api.test.vn) is sent to the fake server; everything else is the REAL guarded call. Never available in production.
  setExternalTransportForTests(async (url, opts) => {
    toApi.push({ url, opts: { ...opts, headers: { ...opts.headers } } });
    const u = new URL(url);
    u.protocol = "http:";
    u.host = `127.0.0.1:${port}`;
    return safeFetch(u.toString(), behaviour === "fake" ? { ...opts, httpsOnly: false, allowAddresses: ["127.0.0.1", "::1"] } : { ...opts, httpsOnly: false });
  });
});
afterAll(async () => {
  setExternalTransportForTests(null);
  await new Promise((r) => server.close(r));
  await t.close();
});
beforeEach(() => {
  resetSpamState();
  resetExternalState();
  seen = [];
  toApi = [];
  behaviour = "fake";
  active = 0;
  peak = 0;
  EXTERNAL.heldMax = 3;
  EXTERNAL.global = 20;
  EXTERNAL.cacheMs = 60_000;
  EXTERNAL.perForm = 4;
  EXTERNAL.timeoutMs = 10_000;
  EXTERNAL.maxBytes = 1024 * 1024;
  EXTERNAL.failNotifyAfter = 5;
});
afterEach(async () => {
  await admin("form.admin.source_settings.set", { external_enabled: true });
});

const q = (id: string, input: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input, label: "Câu " + id, ...extra });
const FIELDS = [
  { key: "name", label: "Tên", path: "name", type: "text" },
  { key: "amount", label: "Tiền", path: "deal.amount", type: "currency" },
  { key: "since", label: "Từ", path: "since", type: "date" },
  { key: "web", label: "Web", path: "site", type: "url" },
  { key: "tags", label: "Thẻ", path: "tags", type: "label" },
];
const E1 = (extra: Record<string, unknown> = {}) => ({
  id: "e1", name: "Khách ngoài", kind: "external", url: "https://api.test.vn/customers/{ma}", method: "GET",
  query: [{ name: "q", value: "{kw}" }], headers: [{ name: "X-Version", value: "2" }],
  list_path: "data.items", id_path: "id", fields: FIELDS,
  params: [{ name: "kw", question_id: "kw" }, { name: "ma", question_id: "ma" }], limit: 50, run: "auto", ...extra,
});
const BLOCKS = () => [
  q("kw", "text", { param_only: true }),
  q("ma", "text", { param_only: true }),
  { id: "res", type: "result", source_id: "e1", mode: "repeat", display: "table", fields: [{ key: "name" }, { key: "amount" }, { key: "since" }, { key: "web" }, { key: "tags" }] },
  q("who", "single_select", { options_from: { source_id: "e1", key: "name" } }),
  q("vung", "text", { autofill: { source_id: "e1", key: "name", locked: true } }),
];
const cfgOf = (blocks: unknown[], sources: unknown[]) => ({ schema: "soe-form/1", title: "Form ngoài", description: "", appearance: {}, blocks, sources });
async function newForm() {
  const dh = await a("datahub.datahub.create", { name: "DH " + randomUUID().slice(0, 8) });
  const f = await a("form.form.create", { name: "Form " + randomUUID().slice(0, 6), datahub_id: dh.id });
  return { id: f.id as string, code: f.code as string, tableId: f.table_id as string };
}
async function setup(o: { blocks?: unknown[]; sources?: unknown[]; publish?: boolean } = {}) {
  const x = await newForm();
  await a("form.form.save_draft", { form_id: x.id, config: cfgOf(o.blocks ?? BLOCKS(), o.sources ?? [E1()]) });
  await a("form.question.create_columns", { form_id: x.id });
  if (o.publish !== false) await a("form.form.publish", { form_id: x.id });
  return x;
}
/** Saves a new draft and connects the questions to their columns again (a save replaces the blocks). */
async function redraft(id: string, sources: unknown[]) {
  await a("form.form.save_draft", { form_id: id, config: cfgOf(BLOCKS(), sources) });
  await a("form.question.create_columns", { form_id: id });
}
const lookup = (code: string, answers: Record<string, unknown> = { ma: "42" }, o: Record<string, unknown> = {}) => a("form.fill.lookup", { code, source_id: "e1", answers, ...o });
const setKey = (formId: string, extra: Record<string, unknown> = {}, who = a) =>
  who("form.source.credential.set", { form_id: formId, url: "https://api.test.vn/customers/x", send_in: "header", param_name: "Authorization", prefix: "Bearer ", secret: SECRET, ...extra });
const publicCall = (name: string, input: Record<string, unknown>, ip = "10.0.0.1") => t.c.executor.execute(name, input, { actor: null, requestId: randomUUID(), client: { via: "web", ip, userAgent: "vitest" } }).then((r) => r.result as any);
const token = (code: string) => fillToken(t.c.config.AUTH_SECRET, code, Date.now() - 10_000);
const run = (s: ReturnType<typeof sql>) => t.c.db.db.execute(s);

describe("form external: the result has the shape of the other sources", () => {
  it("returns typed values (text, number, money, date, link, label) and the paging of the result already received", async () => {
    const x = await setup();
    const r = await lookup(x.code);
    expect(r).toMatchObject({ status: "ok", total: 2, next_cursor: null });
    expect(r.items[0]).toEqual({ id: "c1", values: { name: "An", amount: 1500, since: "2026-01-02", web: "https://a.vn/", tags: ["x", "y"] } });
    // a number sent as text becomes a number, a date that is not a date and a link that is not http(s) become empty, never passed on as they came
    expect(r.items[1].values).toEqual({ name: "Bình", amount: 2500, since: null, web: null, tags: "z" });
    expect(r.fields.map((f: any) => [f.key, f.type])).toEqual([["name", "text"], ["amount", "currency"], ["since", "date"], ["web", "url"], ["tags", "label"]]);
    seen = [];
    const x2 = await setup({ sources: [E1({ limit: 1 })] });
    const p1 = await lookup(x2.code);
    expect(p1).toMatchObject({ total: 2, next_cursor: "1" });
    const p2 = await lookup(x2.code, { ma: "42" }, { cursor: "1" });
    expect(p2.items.map((i: any) => i.values.name)).toEqual(["Bình"]);
    expect(p2.next_cursor).toBeNull();
    expect(seen.length).toBe(1); // the second page came from the result already received
  });

  it("the question that is required and still empty runs nothing; coerce and getPath never read inherited properties", async () => {
    const x = await setup({ sources: [E1({ params: [{ name: "kw", question_id: "kw", required: true }, { name: "ma", question_id: "ma" }] })] });
    const r = await lookup(x.code, { ma: "42" });
    expect(r).toMatchObject({ status: "incomplete", missing: ["kw"] });
    expect(seen.length).toBe(0);
    expect(getPath({ a: { b: 1 } }, "a.__proto__")).toBeUndefined();
    expect(getPath({}, "constructor")).toBeUndefined();
    expect(getPath({ a: [{ b: 7 }] }, "a.0.b")).toBe(7);
    expect(coerce("number", "abc")).toBeNull();
    expect(coerce("url", "ftp://x")).toBeNull();
  });
});

describe("form external: what an answer can reach", () => {
  const EVIL = ["a\" ,\"x\":1} \n../ @evil.com # ? & %2e%2e/ \r\nHost: evil.com", "https://evil.com", "..", "{ma}", "x/../../admin", "a@b.c#d"];
  it("an answer in the query and in the path never changes the domain, the path above or the structure of the address", async () => {
    const x = await setup();
    for (const v of EVIL) {
      toApi = [];
      const r = await lookup(x.code, { kw: v, ma: v });
      if (v === "..") {
        expect(r.status).toBe("error"); // a path segment of dots is refused
        expect(toApi.length).toBe(0);
        continue;
      }
      expect(r.status).toBe("ok");
      const u = new URL(toApi[0]!.url);
      expect(u.hostname).toBe("api.test.vn");
      expect(u.protocol).toBe("https:");
      expect(u.hash).toBe("");
      expect(u.pathname.split("/").length).toBe(3); // /customers/<ONE segment>
      expect(u.pathname.startsWith("/customers/")).toBe(true);
      expect(u.searchParams.get("q")).toBe(v);
      expect([...u.searchParams.keys()]).toEqual(["q"]);
      expect(toApi[0]!.opts.headers.host).toBeUndefined();
    }
  });

  it("an answer in the body goes in BY VALUE: quotes, line breaks and braces cannot add a key or end a string", async () => {
    const src = E1({ method: "POST", url: "https://api.test.vn/search", query: [], body: { filter: { name: "{kw}" }, note: "for {kw} ok", n: "{num}", list: ["{kw}", "{num}"], fixed: "x" }, params: [{ name: "kw", question_id: "kw" }, { name: "num", question_id: "num" }] });
    const x = await setup({ blocks: [...BLOCKS(), q("num", "number", { param_only: true })], sources: [src] });
    const evil = 'a"},"admin":true,"x":{"\n\\';
    await lookup(x.code, { kw: evil, num: 5 });
    const body = JSON.parse(seen[0]!.body);
    expect(body).toEqual({ filter: { name: evil }, note: "for " + evil + " ok", n: 5, list: [evil, 5], fixed: "x" });
    expect(Object.keys(body).sort()).toEqual(["filter", "fixed", "list", "n", "note"]);
    expect(seen[0]!.headers["content-type"]).toBe("application/json");
    seen = [];
    await lookup(x.code, { kw: "k" }); // the number is empty: its key and its list entry disappear
    expect(JSON.parse(seen[0]!.body)).toEqual({ filter: { name: "k" }, note: "for k ok", list: ["k"], fixed: "x" });
  });

  it("a template that could let an answer into the domain, a header, a name or a second address is not saved", async () => {
    const x = await newForm();
    const bad: [string, Record<string, unknown>][] = [
      ["http", { url: "https://x.test.vn/a".replace("https", "http") }],
      ["odd port", { url: "https://api.test.vn:8443/a" }],
      ["user info", { url: "https://user:pw@api.test.vn/a" }],
      ["placeholder in host", { url: "https://{kw}.test.vn/a" }],
      ["placeholder in port", { url: "https://api.test.vn:{kw}/a" }],
      ["ip", { url: "https://127.0.0.1/a" }],
      ["ip 10", { url: "https://10.1.2.3/a" }],
      ["no dot", { url: "https://localhost/a" }],
      ["ipv6", { url: "https://[::1]/a" }],
      ["query in url", { url: "https://api.test.vn/a?x={kw}" }],
      ["fragment", { url: "https://api.test.vn/a#{kw}" }],
      ["dot segment", { url: "https://api.test.vn/a/../b" }],
      ["encoded dot segment", { url: "https://api.test.vn/a/%2e%2e/b" }],
      ["authorization header", { headers: [{ name: "Authorization", value: "x" }] }],
      ["api key header", { headers: [{ name: "X-Api-Key", value: "x" }] }],
      ["bearer value", { headers: [{ name: "X-Thing", value: "Bearer abc" }] }],
      ["host header", { headers: [{ name: "Host", value: "evil.com" }] }],
      ["header with answer", { headers: [{ name: "X-Thing", value: "{kw}" }] }],
      ["undeclared param", { query: [{ name: "q", value: "{nope}" }] }],
      ["query name with answer", { query: [{ name: "{kw}", value: "x" }] }],
      ["body key with answer", { method: "POST", body: { "{kw}": 1 } }],
      ["GET with a body", { body: { a: 1 } }],
      ["bad list path", { list_path: "a..b" }],
      ["proto path", { fields: [{ key: "n", label: "n", path: "a b", type: "text" }] }],
    ];
    for (const [what, patch] of bad) {
      const e = await fails(a("form.form.save_draft", { form_id: x.id, config: cfgOf(BLOCKS(), [E1(patch)]) }));
      expect(e.code, what).toBe("validation_error");
    }
  });
});

describe("form external: the key", () => {
  it("is set by the owner only, comes back masked, goes in ONE header, and appears nowhere else", async () => {
    const x = await setup({ publish: false });
    const k = await setKey(x.id);
    expect(k).toMatchObject({ host: "api.test.vn", send_in: "header", param_name: "Authorization", prefix: "Bearer ", masked: "••••9c" .slice(0, 0) + "••••7d6c", used_by: [] });
    expect(JSON.stringify(k)).not.toContain(SECRET);
    await redraft(x.id, [E1({ credential_id: k.id })]);
    await a("form.form.publish", { form_id: x.id });
    const r = await lookup(x.code);
    expect(r.status).toBe("ok");
    expect(seen[0]!.headers.authorization).toBe("Bearer " + SECRET);
    expect(seen[0]!.headers["x-version"]).toBe("2");
    const everything = JSON.stringify([r, await a("form.source.credential.list", { form_id: x.id }), await a("form.form.get", { form_id: x.id }), await a("form.form.export", { form_id: x.id }), await a("form.fill.open", { code: x.code }).catch(() => null)]);
    expect(everything).not.toContain(SECRET);
    // the audit log and the table: the key is encrypted, the log has no key
    const audit = JSON.stringify((await run(sql`SELECT * FROM audit_log WHERE command LIKE 'form.source.credential%'`)).rows);
    expect(audit).not.toContain(SECRET);
    expect(audit).toContain("form.source.credential.set");
    const row = (await run(sql`/*scope:system*/ SELECT secret_enc, masked FROM form_source_credentials WHERE id = ${k.id}::uuid`)).rows[0] as any;
    expect(row.secret_enc).not.toContain(SECRET);
    expect(row.masked).toBe("••••7d6c");
    // replaced: the new key is used, the id stays
    const k2 = await setKey(x.id, { credential_id: k.id, secret: "another_secret_1234" });
    expect(k2.id).toBe(k.id);
    expect(k2.masked).toBe("••••1234");
    expect(k2.used_by).toEqual(["e1"]);
  });

  it("a co-organiser, an AI connection and another person cannot set, list or delete it", async () => {
    const x = await setup({ publish: false });
    await a("form.editor.add", { form_id: x.id, user_id: org.userA2.id });
    expect((await fails(setKey(x.id, {}, other))).details.reason).toBe("sources_owner_only");
    const k = await setKey(x.id);
    expect((await fails(other("form.source.credential.list", { form_id: x.id }))).code).toBe("forbidden");
    expect((await fails(other("form.source.credential.delete", { form_id: x.id, credential_id: k.id }))).code).toBe("forbidden");
    expect((await fails(other("form.source.probe", { form_id: x.id, source: E1() }))).code).toBe("forbidden");
    const tk = await activeToken(t, org.userA1.id, [], { menus: { form: "full", datahub: "full" } });
    const actor = { ...actorOf(org.userA1.id, "mcp"), connectionId: tk.id, connectionKind: "personal" as const, connectionName: "test" };
    const ai = (name: string, input: Record<string, unknown>) => t.c.executor.execute(name, input, { actor, requestId: randomUUID() });
    await expect(ai("form.source.credential.set", { form_id: x.id, url: "https://api.test.vn/x", send_in: "header", param_name: "X-Token", secret: SECRET })).rejects.toBeTruthy();
    expect((await run(sql`/*scope:system*/ SELECT count(*)::int AS n FROM form_source_credentials WHERE form_id = ${x.id}::uuid`)).rows[0]).toEqual({ n: 1 });
    // a key of another form cannot be named by a source (JSON, MCP, copy)
    const y = await newForm();
    const e = await fails(a("form.form.save_draft", { form_id: y.id, config: cfgOf(BLOCKS(), [E1({ credential_id: k.id })]) }));
    expect(e.details.reason).toBe("credential_not_found");
    // a JSON never carries a key: it is dropped, and the owner is told to enter it again
    const j = await a("form.form.save_json", { form_id: y.id, json: cfgOf(BLOCKS(), [E1({ credential_id: k.id })]) });
    expect(j.source_issues.map((i: any) => i.reason)).toEqual(["key_needed"]);
    expect(JSON.stringify(await a("form.form.get", { form_id: y.id }))).not.toContain(k.id);
  });

  it("is tied to the domain: another domain gets no key, and the owner is told to enter it again", async () => {
    const x = await setup({ publish: false });
    const k = await setKey(x.id);
    await redraft(x.id, [E1({ credential_id: k.id, url: "https://evil.test.vn/customers/{ma}" })]);
    const pub = await fails(a("form.form.publish", { form_id: x.id }));
    expect(pub.details.issues.map((i: any) => i.code)).toContain("source_credential_host");
    const pv = await a("form.source.preview", { form_id: x.id, source_id: "e1", answers: { ma: "1" } });
    expect(pv).toMatchObject({ status: "error" });
    expect(toApi.length).toBe(0); // nothing was sent anywhere
    expect(JSON.stringify(seen)).not.toContain(SECRET);
    // the same key, back on its own domain: sent again
    await redraft(x.id, [E1({ credential_id: k.id })]);
    await a("form.form.publish", { form_id: x.id });
    expect((await lookup(x.code)).status).toBe("ok");
    // a deleted key: the source reports it
    await a("form.source.credential.delete", { form_id: x.id, credential_id: k.id });
    resetExternalState();
    const gone = await a("form.source.preview", { form_id: x.id, source_id: "e1", answers: { ma: "2" } });
    expect(gone.status).toBe("error");
    expect(gone.detail).toContain("key");
  });

  it("is dropped when a redirect leaves the domain (header and URL parameter), kept when it stays", async () => {
    const x = await setup({ publish: false });
    const kh = await setKey(x.id);
    const kq = await setKey(x.id, { send_in: "query", param_name: "api_key", prefix: "" });
    const go = async (credential_id: string, path: string) => {
      await redraft(x.id, [E1({ credential_id, url: "https://api.test.vn/" + path })]);
      seen = [];
      resetExternalState();
      return a("form.source.preview", { form_id: x.id, source_id: "e1", answers: { ma: "1" } });
    };
    expect((await go(kh.id, "to-other")).status).toBe("ok");
    expect(seen.length).toBe(2);
    expect(seen[0]!.headers.authorization).toBe("Bearer " + SECRET);
    expect(seen[1]!.headers.authorization).toBeUndefined();
    expect((await go(kq.id, "to-other")).status).toBe("ok");
    expect(seen[0]!.path).toContain("api_key=" + SECRET);
    expect(seen[1]!.path).not.toContain("api_key");
    expect(seen[1]!.path).not.toContain(SECRET);
    expect((await go(kh.id, "same")).status).toBe("ok");
    expect(seen[1]!.headers.authorization).toBe("Bearer " + SECRET); // same origin keeps it
  });

  it("does not travel: a copy, an export, a JSON and a transfer carry no key", async () => {
    const x = await setup({ publish: false });
    const k = await setKey(x.id);
    await redraft(x.id, [E1({ credential_id: k.id })]);
    const exp = await a("form.form.export", { form_id: x.id });
    expect(JSON.stringify(exp)).not.toContain(k.id);
    expect(JSON.stringify(exp)).not.toContain(SECRET);
    const dh = await a("datahub.datahub.create", { name: "DH2 " + randomUUID().slice(0, 6) });
    const copy = await a("form.form.clone", { form_id: x.id, datahub_id: dh.id });
    expect(copy.source_issues.map((i: any) => i.reason)).toContain("key_needed");
    const copyForm = await a("form.form.get", { form_id: copy.form_id });
    expect(JSON.stringify(copyForm)).not.toContain(k.id);
    expect((await run(sql`/*scope:system*/ SELECT count(*)::int AS n FROM form_source_credentials WHERE form_id = ${copy.form_id}::uuid`)).rows[0]).toEqual({ n: 0 });
    const imp = await a("form.form.save_json", { form_id: x.id, json: cfgOf(BLOCKS(), [E1({ credential_id: k.id })]) });
    expect(imp.source_issues.map((i: any) => i.reason)).toContain("key_needed");
    // transfer: the key of the old owner is deleted
    await formTransferHandler.execute(t.c.db.db as any, org.userA1.id, org.userA2.id, {} as any, actorOf(org.admin.id));
    expect((await run(sql`/*scope:system*/ SELECT count(*)::int AS n FROM form_source_credentials WHERE form_id = ${x.id}::uuid`)).rows[0]).toEqual({ n: 0 });
  });

  it("an error from the guard never carries the key", async () => {
    const x = await setup({ publish: false });
    const k = await setKey(x.id);
    await redraft(x.id, [E1({ credential_id: k.id })]);
    setExternalTransportForTests(async () => {
      throw Object.assign(new (await import("../src/core/safe-fetch")).SafeFetchError("network", "Không kết nối được: boom Bearer " + SECRET + " " + SECRET), {});
    });
    try {
      const r = await a("form.source.preview", { form_id: x.id, source_id: "e1", answers: { ma: "1" } });
      expect(r.status).toBe("error");
      expect(JSON.stringify(r)).not.toContain(SECRET);
    } finally {
      setExternalTransportForTests(async (url, opts) => {
        toApi.push({ url, opts });
        const u = new URL(url);
        u.protocol = "http:";
        u.host = `127.0.0.1:${port}`;
        return safeFetch(u.toString(), behaviour === "fake" ? { ...opts, httpsOnly: false, allowAddresses: ["127.0.0.1", "::1"] } : { ...opts, httpsOnly: false });
      });
    }
  });
});

describe("form external: the call out is guarded", () => {
  it("refuses internal addresses, IPv6 and IPv4 in IPv6, odd ports and plain http (one shared function)", async () => {
    for (const u of ["https://127.0.0.1/", "https://127.1/", "https://10.1.2.3/", "https://169.254.169.254/latest", "https://[::1]/", "https://[::ffff:127.0.0.1]/", "https://[::ffff:7f00:1]/", "https://[::ffff:10.0.0.1]/", "https://[::ffff:a9fe:a9fe]/", "https://[::127.0.0.1]/", "https://[64:ff9b::7f00:1]/", "https://[fc00::1]/", "https://[fe80::1]/", "https://[2002:7f00:1::]/", "https://0.0.0.0/", "https://100.64.0.1/", "https://192.168.1.1/", "https://172.16.0.1/", "https://localhost/", "https://localhost:443/"]) {
      await expect(safeFetch(u, { httpsOnly: true }), u).rejects.toMatchObject({ code: "blocked_address" });
    }
    for (const u of ["http://example.com/", "https://example.com:8443/", "https://example.com:80/", "ftp://example.com/", "https://user:pw@example.com/"]) await expect(safeFetch(u, { httpsOnly: true }), u).rejects.toMatchObject({ code: "invalid_url" });
    expect(isBlockedAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isBlockedAddress("93.184.216.34")).toBe(false);
    expect(isBlockedAddress("2606:2800:220:1:248:1893:25c8:1946")).toBe(false);
  });

  it("a name that resolves to a private address, and a redirect to one, are refused with the real guard", async () => {
    behaviour = "guarded"; // the fake host is rewritten to 127.0.0.1 and nothing is allowed
    const x = await setup({ publish: false });
    const r = await a("form.source.preview", { form_id: x.id, source_id: "e1", answers: { ma: "1" } });
    expect(r).toMatchObject({ status: "error" });
    expect(seen.length).toBe(0);
    behaviour = "fake";
    for (const p of ["to-private", "to-meta"]) {
      await redraft(x.id, [E1({ url: "https://api.test.vn/" + p })]);
      const e = await a("form.source.preview", { form_id: x.id, source_id: "e1", answers: { ma: "1" } });
      expect(e.status).toBe("error");
      expect(e.detail).toBe("Địa chỉ không được phép");
      expect(seen.filter((s) => s.path.startsWith("/secret") || s.path.startsWith("/latest")).length).toBe(0);
    }
  });

  it("times out at the limit, stops reading past 1 MB, takes only JSON, and follows at most 3 redirects", async () => {
    const x = await setup({ publish: false });
    const go = async (path: string) => {
      await redraft(x.id, [E1({ url: "https://api.test.vn/" + path })]);
      resetExternalState();
      return a("form.source.preview", { form_id: x.id, source_id: "e1", answers: { ma: "1" } });
    };
    EXTERNAL.timeoutMs = 150;
    expect((await go("slow")).detail).toContain("giây");
    EXTERNAL.timeoutMs = 10_000;
    expect((await go("big")).detail).toContain("MB");
    expect((await go("text")).detail).toContain("JSON");
    expect((await go("broken")).detail).toContain("JSON");
    expect((await go("fail")).detail).toBe("Máy chủ API gặp lỗi");
    expect((await go("loop")).detail).toContain("chuyển hướng");
    expect(seen.filter((s) => s.path === "/loop").length).toBe(4); // the first call and 3 redirects, not more
  });

  it("people are told in plain words, never what or where", async () => {
    const x = await setup({ sources: [E1({ url: "https://api.test.vn/fail" })] });
    const r = await lookup(x.code);
    expect(r.status).toBe("error");
    expect(r.message).toBeTruthy();
    expect(JSON.stringify(r)).not.toMatch(/api\.test\.vn|500|boom/);
  });
});

describe("form external: the same request, the same time", () => {
  it("reuses a result for 60 seconds (per form, source and parameters), then asks again", async () => {
    const x = await setup();
    const y = await setup();
    await lookup(x.code);
    await lookup(x.code);
    expect(seen.length).toBe(1);
    await lookup(x.code, { ma: "43" });
    expect(seen.length).toBe(2);
    await lookup(y.code); // another form never shares
    expect(seen.length).toBe(3);
    EXTERNAL.cacheMs = 30;
    resetExternalState();
    await lookup(x.code);
    await new Promise((r) => setTimeout(r, 60));
    await lookup(x.code);
    expect(seen.length).toBe(5);
  });

  it("identical requests running at the same time share one call; a flood of different ones is capped per form", async () => {
    const x = await setup({ sources: [E1({ url: "https://api.test.vn/slow" })] });
    const same = await Promise.all(Array.from({ length: 6 }, () => a("form.source.preview", { form_id: x.id, source_id: "e1", answers: { ma: "1" } })));
    expect(same.every((r: any) => r.status === "ok")).toBe(true);
    expect(seen.length).toBe(1);
    resetExternalState();
    seen = [];
    EXTERNAL.perForm = 2;
    const many = await Promise.all(Array.from({ length: 6 }, (_, i) => a("form.source.preview", { form_id: x.id, source_id: "e1", answers: { ma: String(i) } })));
    const busy = many.filter((r: any) => r.status === "error");
    expect(busy.length).toBeGreaterThan(0);
    expect(seen.length).toBeLessThanOrEqual(2);
    expect(many.filter((r: any) => r.status === "ok").length + busy.length).toBe(6);
  });
});

describe("form external: the check at submit and the exposure", () => {
  const submit = (code: string, answers: Record<string, unknown>, picks?: Record<string, string>) => a("form.response.submit", { code, answers, attempt_id: randomUUID(), ...(picks ? { picks } : {}) });
  const dump = async (tableId: string) => JSON.stringify(await a("datahub.row.list", { table_id: tableId }));

  it("a choice must be one the API offers; with a field of ids the locked answer is the server's, without one only the screen locks it", async () => {
    const x = await setup();
    expect((await fails(submit(x.code, { ma: "1", who: "Không có thật" }))).details.issues[0].question_id).toBe("who");
    expect((await submit(x.code, { ma: "1", who: "An" })).row_id).toBeTruthy();
    await submit(x.code, { ma: "1", vung: "Hacker" }, { e1: "c2" });
    const d = await dump(x.tableId);
    expect(d).toContain("Bình");
    expect(d).not.toContain("Hacker");
    expect((await fails(submit(x.code, { ma: "1", vung: "x" }, { e1: "c999" }))).details.issues[0].question_id).toBe("vung");
    // no id_path: nothing to check against, the value sent is kept, and publishing says so as a warning, not an error
    const noId = await setup({ publish: false, sources: [E1({ id_path: undefined })] });
    const w = await a("form.form.publish", { form_id: noId.id });
    expect(w.published_version).toBe(1);
    await submit(noId.code, { ma: "1", vung: "Tự gõ" });
    expect(await dump(noId.tableId)).toContain("Tự gõ");
  });

  it("a public form lists the domain, the fields and the questions that leave the system, and asks the owner; a stranger looks up through the same function", async () => {
    const x = await setup();
    const err = await fails(a("form.form.update", { form_id: x.id, access: "public" }));
    expect(err.details.reason).toBe("exposure_confirm");
    const item = err.details.exposure[0].items[0];
    expect(item).toMatchObject({ kind: "external", table: "api.test.vn", unfiltered: false });
    expect(item.columns).toEqual(["Tên", "Tiền", "Từ", "Web", "Thẻ"]);
    expect(item.sent_questions).toEqual(["Câu kw", "Câu ma"]);
    await a("form.form.update", { form_id: x.id, access: "public", confirm_exposure: err.details.hash });
    const r = await publicCall("form.public.lookup", { code: x.code, source_id: "e1", answers: { ma: "1" }, fill_token: token(x.code) });
    expect(r.status).toBe("ok");
    expect(JSON.stringify(r)).not.toMatch(/api\.test\.vn|credential/);
    // the domain changes: the owner is asked again
    await redraft(x.id, [E1({ url: "https://other.test.vn/customers/{ma}" })]);
    expect((await fails(a("form.form.publish", { form_id: x.id }))).details.reason).toBe("exposure_confirm");
  });
});

describe("form external: Admin, failures and the probe", () => {
  it("the Admin switch stops every external source at once; only Admin sets it; the internal APIs have theirs", async () => {
    const x = await setup();
    expect((await lookup(x.code)).status).toBe("ok");
    expect((await fails(a("form.admin.source_settings.set", { external_enabled: false }))).code).toBe("forbidden");
    const s = await admin("form.admin.source_settings.set", { external_enabled: false, internal_apis: { "knowledge.article.search": false } });
    expect(s.external_enabled).toBe(false);
    expect(s.internal_apis.find((i: any) => i.operation === "knowledge.article.search").enabled).toBe(false);
    expect((await admin("form.admin.source_settings.get", {})).external_enabled).toBe(false);
    resetExternalState();
    seen = [];
    expect((await lookup(x.code)).status).toBe("error");
    expect(seen.length).toBe(0);
    expect((await fails(admin("form.admin.source_settings.set", { internal_apis: { "nope.nothing": true } }))).details.reason).toBe("source_api_unknown");
    await admin("form.admin.source_settings.set", { external_enabled: true, internal_apis: { "knowledge.article.search": true } });
    expect((await lookup(x.code)).status).toBe("ok");
    const audit = JSON.stringify((await run(sql`SELECT details FROM audit_log WHERE command = 'form.admin.source_settings.set'`)).rows);
    expect(audit).toContain("external_enabled");
  });

  it("five failures in a row tell the owner once a day for the source", async () => {
    const x = await setup({ sources: [E1({ url: "https://api.test.vn/fail" })] });
    const count = async () => ((await run(sql`/*scope:system*/ SELECT count(*)::int AS n FROM notifications WHERE user_id = ${org.userA1.id}::uuid AND type = 'form.source.failing'`)).rows[0] as any).n;
    for (let i = 0; i < 4; i++) await lookup(x.code, { ma: String(i) });
    expect(await count()).toBe(0);
    await lookup(x.code, { ma: "4" });
    expect(await count()).toBe(1);
    for (let i = 5; i < 12; i++) await lookup(x.code, { ma: String(i) });
    expect(await count()).toBe(1);
  });

  it("the probe finds the list and every field, nested ones too, guesses types, and is for the owner with a limit", async () => {
    const x = await setup({ publish: false });
    const k = await setKey(x.id);
    const r = await a("form.source.probe", { form_id: x.id, source: E1({ list_path: "", credential_id: k.id, fields: [] }), samples: { kw: "an", ma: "1" } });
    expect(r).toMatchObject({ status: "ok", list_path: "data.items", total: 2 });
    const byPath = Object.fromEntries(r.fields.map((f: any) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual(["deal.amount", "id", "name", "since", "site", "tags"]);
    expect(byPath["deal.amount"].type).toBe("text"); // a number and a number written as text: the owner chooses
    expect(byPath.since.type).toBe("text"); // one value is not a date
    expect(byPath.site.type).toBe("text");
    expect(byPath.tags.samples.length).toBeGreaterThan(0);
    expect(JSON.stringify(r)).not.toContain(SECRET);
    expect(seen[0]!.headers.authorization).toBe("Bearer " + SECRET);
    const bad = await a("form.source.probe", { form_id: x.id, source: E1({ url: "https://api.test.vn/text" }), samples: { ma: "1" } });
    expect(bad).toMatchObject({ status: "error", reason: "api_not_json", called: true, http_status: 200, data: "not_json", body_kind: "text", body_preview: "hello" });
    expect(bad.message).toBe("Phản hồi không đúng định dạng. Yêu cầu: JSON");
    expect(typeof bad.duration_ms).toBe("number");
    // the call is told apart from the data: a page, nothing, an error code, JSON said to be text, an API that sends the key back, one object, an empty list
    const call = (path: string, over: any = {}) => a("form.source.probe", { form_id: x.id, source: E1({ url: "https://api.test.vn" + path, ...over }), samples: { ma: "1" } });
    expect(await call("/page")).toMatchObject({ status: "error", called: true, data: "not_json", body_kind: "html", message: "Phản hồi không đúng định dạng. Yêu cầu: JSON" });
    expect(await call("/blank")).toMatchObject({ status: "error", data: "not_json", body_kind: "empty", message: "Phản hồi không đúng định dạng. Yêu cầu: JSON" });
    expect(await call("/gone")).toMatchObject({ status: "error", reason: "api_status", http_status: 404, data: null, body_kind: "json", message: "Không tìm thấy địa chỉ API" });
    expect((await call("/plain-json", { list_path: "" })).total).toBe(2);
    const echo = await call("/echo-key", { credential_id: k.id, list_path: "" });
    expect(echo).toMatchObject({ status: "ok", total: 1, data: "list" });
    expect(echo.body_preview).toContain("••••");
    expect(JSON.stringify(echo)).not.toContain(SECRET);
    const one = await call("/one", { list_path: "" });
    expect(one).toMatchObject({ status: "ok", total: 1, data: "object" });
    expect(one.fields.map((f: any) => f.path).sort()).toEqual(["deal.amount", "id", "name"]);
    expect(await call("/none", { list_path: "" })).toMatchObject({ status: "ok", total: 0, data: "empty", message: "Không có kết quả phù hợp với giá trị mẫu" });
    for (let i = 0; i < 1; i++) await a("form.source.probe", { form_id: x.id, source: E1(), samples: { ma: "1" } });
    expect((await fails(a("form.source.probe", { form_id: x.id, source: E1(), samples: { ma: "1" } }))).code).toBe("rate_limited");
  });
});

describe("form external: the connection pool", () => {
  it("lookups that wait on a slow API hold no connection: more of them than the pool has, and another command still answers at once", async () => {
    const x = await setup({ sources: [E1({ url: "https://api.test.vn/slow" })] });
    EXTERNAL.perForm = 20;
    const slow = Array.from({ length: 14 }, (_, i) => lookup(x.code, { ma: "1", kw: "k" + i }));
    await new Promise((r) => setTimeout(r, 120)); // all of them are now waiting on the API
    expect(active).toBeGreaterThan(10); // more waiting calls than the 10 connections of the pool
    const t0 = Date.now();
    await a("form.form.get", { form_id: x.id });
    expect(Date.now() - t0).toBeLessThan(250);
    const done = await Promise.all(slow);
    expect(done.every((r: any) => r.status === "ok")).toBe(true);
  });

  it("the check at submit holds a transaction while it waits, so only a few external calls may run at once", async () => {
    const x = await setup({ sources: [E1({ url: "https://api.test.vn/slow" })] });
    EXTERNAL.heldMax = 2;
    EXTERNAL.perForm = 20;
    const submit = (who: string, kw: string) => a("form.response.submit", { code: x.code, answers: { ma: "1", kw, who }, attempt_id: randomUUID() });
    const r = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => submit("An", "s" + i)));
    expect(peak).toBeLessThanOrEqual(2);
    expect(r.length).toBe(8);
  });
});

describe("form external: the test instance", () => {
  it("never calls out (the same function as the HTTP node of Automation)", async () => {
    const x = await setup();
    setExternalRuntime({ authSecret: t.c.config.AUTH_SECRET, appEnv: "test" });
    try {
      const r = await a("form.source.preview", { form_id: x.id, source_id: "e1", answers: { ma: "1" } });
      expect(r).toMatchObject({ status: "error" });
      expect(r.detail).toContain("Bị chặn ở bản test");
      expect(seen.length).toBe(0);
    } finally {
      setExternalRuntime({ authSecret: t.c.config.AUTH_SECRET, appEnv: t.c.config.APP_ENV });
    }
  });
});

describe("form external: the request builder", () => {
  it("keeps the domain and the path whatever the answers are", () => {
    const tpl = { url: "https://api.test.vn/a/{id}/b", method: "GET" as const, query: [{ name: "q", value: "{q}" }], headers: [], params: [{ name: "id" }, { name: "q" }] };
    for (const v of ["x", "../../x", "a/b", "%2e%2e", "é ñ", "a?b#c", "@evil.com", "\\evil", "x\r\nHost: y"]) {
      const r = buildRequest(tpl, { id: v, q: v });
      expect(r.url.hostname).toBe("api.test.vn");
      expect(r.url.pathname.split("/").length).toBe(4);
      expect(r.url.hash).toBe("");
      expect(r.url.searchParams.get("q")).toBe(v);
    }
    expect(() => buildRequest(tpl, { id: "..", q: "x" })).toThrow();
    expect(() => buildRequest(tpl, { id: "", q: "x" })).toThrow();
    expect(() => buildRequest(tpl, { id: "x".repeat(301), q: "x" })).toThrow();
  });

  it("checks the segment AFTER the pieces are joined, also percent-encoded: no \"..\" from \".\" + \".\"", () => {
    const mk = (path: string, names: string[]) => ({ url: "https://api.test.vn" + path, method: "GET" as const, query: [], headers: [], params: names.map((name) => ({ name })) });
    expect(() => buildRequest(mk("/a/.{x}", ["x"]), { x: "." })).toThrow();
    expect(() => buildRequest(mk("/a/{x}.", ["x"]), { x: "." })).toThrow();
    expect(() => buildRequest(mk("/a/{x}{y}", ["x", "y"]), { x: ".", y: "." })).toThrow();
    expect(() => buildRequest(mk("/a/%2e{x}", ["x"]), { x: "." })).toThrow();
    expect(() => buildRequest(mk("/a/%2E{x}", ["x"]), { x: "%2e" })).not.toThrow(); // "%" is encoded again: it is text, not a dot
    const ok = buildRequest(mk("/a/{x}.{y}/b", ["x", "y"]), { x: "v1", y: "json" });
    expect(ok.url.pathname).toBe("/a/v1.json/b");
    expect(buildRequest(mk("/a/{x}{y}", ["x", "y"]), { x: "a.", y: ".b" }).url.pathname).toBe("/a/a..b"); // dots inside a name are a name, not a parent
  });
});
