/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { seedOrg, type Org } from "./fixtures";
import { as, fails } from "./dh-helpers";
import { makeApp, type TestApp } from "./helpers";

/**
 * Stage 10O-A: "Việc của người đã rời" (design module10 4.2). Invented data only. Tree A: MgrA > LeaderA > UserA1, MgrA > UserA2. Tree B: MgrB > LeaderB > UserB1.
 */
let t: TestApp;
let org: Org;
const db = () => t.c.db.db;
const mgr = () => as(t, org.mgrA.id);
const leader = () => as(t, org.leaderA.id);
const ids: Record<string, string> = {};

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  const mk = async (call: ReturnType<typeof as>, key: string, assignee: string, o: Record<string, unknown> = {}) => {
    ids[key] = (await call("workspace.task.create", { name: key, assignee_id: assignee, due_date: "2026-12-30", ...o })).id;
  };
  await mk(leader(), "L1", org.userA1.id, { due_date: "2026-11-01" });
  await mk(leader(), "L2", org.userA1.id);
  await mk(mgr(), "M1", org.userA2.id);
  await mk(mgr(), "M2", org.userA1.id);
  await mk(leader(), "stay", org.userA1.id);
  await mk(mgr(), "private", org.mgrA.id);
});
afterAll(async () => {
  await t.close();
});

describe("departed people", () => {
  it("nobody has left yet: the page is empty", async () => {
    expect(await mgr()("workspace.departed.list", {})).toMatchObject({ items: [], total: 0, people: [] });
  });

  it("a locked person and a person whose org record ended: open public tasks the viewer sees, with the reason", async () => {
    await db().execute(sql`UPDATE users SET status = 'locked' WHERE id = ${org.userA1.id}::uuid`);
    await db().execute(sql`UPDATE org_memberships SET valid_to = now() WHERE user_id = ${org.userA2.id}::uuid`);
    await db().execute(sql`UPDATE ws_tasks SET status = 'done' WHERE /*scope:system*/ id = ${ids.stay}::uuid`);
    await db().execute(sql`UPDATE ws_tasks SET status = 'cancelled' WHERE /*scope:system*/ id = ${ids.L2}::uuid`);
    const r = await mgr()("workspace.departed.list", {});
    expect(r.items.map((x: any) => x.name)).toEqual(["L1", "M1", "M2"]); // oldest due first; closed tasks and the private one are not here
    expect(r.total).toBe(3);
    expect(r.items.find((x: any) => x.name === "L1")).toMatchObject({ assignee_id: org.userA1.id, assignee_reason: "locked", overdue: true, assigner_id: org.leaderA.id });
    expect(r.items.find((x: any) => x.name === "M1")).toMatchObject({ assignee_id: org.userA2.id, assignee_reason: "left_tree", overdue: false });
    expect(r.people.map((p: any) => [p.user_id, p.reason, p.open_tasks]).sort()).toEqual([[org.userA1.id, "locked", 2], [org.userA2.id, "left_tree", 1]].sort());
    expect((await mgr()("workspace.departed.list", { assignee_id: org.userA2.id })).items.map((x: any) => x.name)).toEqual(["M1"]);
    expect((await mgr()("workspace.departed.list", { page: 2, page_size: 2 })).items).toHaveLength(1);
  });

  it("each viewer sees only what the visibility rules show: the Leader their own and their team's, others nothing; a User is refused", async () => {
    expect((await leader()("workspace.departed.list", {})).items.map((x: any) => x.name)).toEqual(["L1", "M2"]); // given by the Leader, or to a person of the Leader's team; never M1 (UserA2 is under the Manager)
    expect(await fails(as(t, org.userA2.id)("workspace.departed.list", {}))).toMatchObject({ code: "forbidden" });
    expect((await as(t, org.mgrB.id)("workspace.departed.list", {})).total).toBe(0);
    expect((await as(t, org.leaderB.id)("workspace.departed.list", {})).total).toBe(0);
  });

  it("the task is handed over through bulk_update, then it leaves the page; the new receiver must be a person of the tree", async () => {
    const bad = await leader()("workspace.task.bulk_update", { ids: [ids.L1], changes: { assignee_id: org.userB1.id } });
    expect(bad).toMatchObject({ ok: 0, failed: 1 });
    const ok = await mgr()("workspace.task.bulk_update", { ids: [ids.L1, ids.M1, ids.M2], changes: { assignee_id: org.leaderA.id } });
    expect(ok).toMatchObject({ ok: 3, failed: 0 });
    expect((await mgr()("workspace.departed.list", {})).total).toBe(0);
  });
});
