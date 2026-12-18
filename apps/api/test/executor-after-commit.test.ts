import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { OperationExecutor } from "../src/core/executor";
import { defineCommand, defineQuery, Registry } from "../src/core/registry";
import { actorOf } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** `ctx.afterCommit`: runs once the transaction has committed, and only then. */
let t: TestApp;
let org: Org;
let ex: OperationExecutor;
const ran: string[] = [];
const logged: unknown[] = [];

const base = { summary: "s", aiAllowed: false, permission: "form:form:create" as const, input: z.object({}), output: z.object({ ok: z.boolean() }) };

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  const logger: any = new Proxy({}, { get: (_, k) => (k === "child" ? () => logger : k === "error" ? (...a: unknown[]) => logged.push(a) : () => undefined) }); // eslint-disable-line @typescript-eslint/no-explicit-any
  const registry = new Registry().register(
    defineCommand({ ...base, name: "tst.ac.ok", http: { method: "POST", path: "/tst/ok" }, handler: async (ctx) => { ctx.afterCommit(async () => void ran.push("ok")); return { ok: true }; } }),
    defineCommand({ ...base, name: "tst.ac.fail", http: { method: "POST", path: "/tst/fail" }, handler: async (ctx) => { ctx.afterCommit(async () => void ran.push("fail")); throw new Error("rolled back"); } }),
    defineCommand({ ...base, name: "tst.ac.late_error", http: { method: "POST", path: "/tst/late" }, handler: async (ctx) => {
      ctx.afterCommit(async () => { throw new Error("after the commit"); });
      ctx.afterCommit(async () => void ran.push("second"));
      return { ok: true };
    } }),
    defineQuery({ ...base, name: "tst.ac.query", permission: "form:form:create", http: { method: "GET", path: "/tst/q" }, handler: async (ctx) => { ctx.afterCommit(async () => undefined); return { ok: true }; } }),
  );
  ex = new OperationExecutor({ db: t.c.db.db, registry, events: t.c.events, authorizer: t.c.auth.authorizer, principals: t.c.auth.principals, logger, validateOutput: true });
});
afterAll(async () => {
  await t.close();
});

const opts = (extra: Record<string, unknown> = {}) => ({ actor: actorOf(org.userA1.id, "web"), requestId: randomUUID(), ...extra });

describe("ctx.afterCommit", () => {
  it("runs after a command commits", async () => {
    ran.length = 0;
    expect((await ex.execute("tst.ac.ok", {}, opts())).result).toEqual({ ok: true });
    expect(ran).toEqual(["ok"]);
  });

  it("does not run when the command rolls back", async () => {
    ran.length = 0;
    await expect(ex.execute("tst.ac.fail", {}, opts())).rejects.toThrow();
    expect(ran).toEqual([]);
  });

  it("an error after the commit is logged, does not fail the call, and does not stop the next one", async () => {
    ran.length = 0;
    logged.length = 0;
    expect((await ex.execute("tst.ac.late_error", {}, opts())).result).toEqual({ ok: true });
    expect(ran).toEqual(["second"]);
    expect(logged.length).toBe(1);
  });

  it("does not run again when an idempotent call answers with the old result", async () => {
    ran.length = 0;
    const key = `key-${randomUUID()}`;
    const a = await ex.execute("tst.ac.ok", {}, opts({ idempotencyKey: key }));
    const b = await ex.execute("tst.ac.ok", {}, opts({ idempotencyKey: key }));
    expect(a.replayed).toBe(false);
    expect(b.replayed).toBe(true);
    expect(ran).toEqual(["ok"]);
  });

  it("nested in a transaction somebody else owns it is dropped: it never committed here", async () => {
    ran.length = 0;
    await t.c.db.db.transaction(async (tx) => {
      await ex.withDb(tx as never).execute("tst.ac.ok", {}, opts());
      tx.rollback();
    }).catch(() => undefined);
    expect(ran).toEqual([]);
  });

  it("a query cannot queue it", async () => {
    await expect(ex.execute("tst.ac.query", {}, opts())).rejects.toThrow();
  });
});
