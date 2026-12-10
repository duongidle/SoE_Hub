import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { as, unlimit } from "./dh-helpers";
import { activeToken, seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** Stage 10J-A: AI does not make the same task twice (design module10 10). Invented data only. */
let t: TestApp;
let org: Org;
/* eslint-disable @typescript-eslint/no-explicit-any */
async function connect(userId: string) {
  const tk = await activeToken(t, userId, [], { menus: { workspace: "write" }, name: "claude-test" });
  return async (name: string, args: Record<string, unknown> = {}) => {
    const r = await t.app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${tk.token}` }, payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } });
    return r.json().result as { isError?: boolean; structuredContent: any };
  };
}
let leader: Awaited<ReturnType<typeof connect>>;
let a1: Awaited<ReturnType<typeof connect>>;
const run = Math.random().toString(36).slice(2, 7);
const save = async (who: typeof leader, task: Record<string, unknown>) => (await who("tasks_save", { tasks: [task] })).structuredContent;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.leaderA, org.mgrA]) await unlimit(t, p.id);
  leader = await connect(org.leaderA.id);
  a1 = await connect(org.userA1.id);
});
afterAll(async () => {
  await t.close();
});

describe("tasks_save duplicates by content", () => {
  it("same name (any case or accents), receiver and deadline day by the same person within 24 hours is not made again; allow_duplicate forces it", async () => {
    const base = { name: `Gửi báo giá Hoa Sen ${run}`, assignee_id: org.userA1.id, due_date: "2099-04-01" };
    const first = await save(leader, base);
    expect(first).toMatchObject({ saved: 1, duplicates: 0 });
    const id = first.results[0].id as string;
    const again = await save(leader, { ...base, name: `gui bao gia  HOA sen ${run}` });
    expect(again).toMatchObject({ saved: 0, duplicates: 1, failed: 0 });
    expect(again.results[0]).toMatchObject({ ok: true, created: false, duplicate_of: id });
    const forced = await save(leader, { ...base, allow_duplicate: true });
    expect(forced).toMatchObject({ saved: 1, duplicates: 0 });
    expect(forced.results[0].id).not.toBe(id);
  });

  it("another receiver, another day, another maker, an older task or a closed task is not a duplicate", async () => {
    const base = { name: `Soạn hợp đồng Mai Linh ${run}`, assignee_id: org.userA1.id, due_date: "2099-04-02" };
    const first = await save(leader, base);
    const id = first.results[0].id as string;
    expect((await save(leader, { ...base, assignee_id: org.userA2.id })).results[0].duplicate_of).toBeUndefined();
    expect((await save(leader, { ...base, due_date: "2099-04-03" })).results[0].duplicate_of).toBeUndefined();
    expect((await save(leader, { name: base.name })).results[0].duplicate_of).toBeUndefined();
    expect((await save(a1, base)).results[0].duplicate_of).toBeUndefined();
    await t.c.db.db.execute(sql`UPDATE ws_tasks SET created_at = now() - interval '25 hours' /*scope:system*/ WHERE id = ${id}::uuid`);
    const fresh = await save(leader, base);
    expect(fresh.results[0].duplicate_of).toBeUndefined();
    const again = await save(leader, base);
    expect(again.results[0].duplicate_of).toBe(fresh.results[0].id);
    await as(t, org.leaderA.id)("workspace.task.cancel", { id: fresh.results[0].id, reason: "Huỷ" });
    expect((await save(leader, base)).results[0].duplicate_of).toBeUndefined();
  });

  it("the command and the web path never block a repeat", async () => {
    const call = as(t, org.leaderA.id);
    const a = await call("workspace.task.create", { name: `Việc lặp tay ${run}`, assignee_id: org.userA1.id, due_date: "2099-05-01" });
    const b = await call("workspace.task.create", { name: `Việc lặp tay ${run}`, assignee_id: org.userA1.id, due_date: "2099-05-01" });
    expect(b.id).not.toBe(a.id);
    expect(((await call("workspace.task.find_duplicate", { name: `việc lặp tay ${run}`, assignee_id: org.userA1.id, due_date: "2099-05-01" })) as any).duplicate_of).toBe(b.id);
  });
});
