import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { seedOrg, type Org } from "./fixtures";
import { as, fails } from "./dh-helpers";
import { makeApp, type TestApp } from "./helpers";
import { makeList } from "./workspace-helpers";

/**
 * Stage 10O-A: progress and "needs attention" flags of a list (design module10 2.6) and the page "Các list". Invented data only.
 * Tree A: MgrA > LeaderA > UserA1, MgrA > UserA2. Tree B: MgrB > LeaderB > UserB1.
 */
let t: TestApp;
let org: Org;
type Who = "mgrA" | "mgrB" | "leaderA" | "userA1" | "userA2" | "userB1";
const call = (w: Who) => as(t, org[w].id);
/* eslint-disable @typescript-eslint/no-explicit-any */
const db = () => t.c.db.db;
beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
});
afterAll(async () => {
  await t.close();
});

let seq = 0;
const uniq = (s: string) => `${s} #${Date.now().toString(36)}${++seq}`;
const team = async (o: { manager?: "mgrA" | "userA1"; members?: { userId: string; role: "manager" | "member" | "follower" }[]; seeOthersOff?: ("member" | "follower")[]; name?: string } = {}): Promise<string> => {
  const owner = org[o.manager ?? "mgrA"].id;
  const id = await makeList(t, { ownerId: owner, treeId: org.mgrA.id, name: o.name ?? uniq("List thử"), members: [{ userId: owner, role: "manager" }, ...(o.members ?? [])], seeOthersOff: o.seeOthersOff });
  await db().execute(sql`UPDATE ws_lists SET approval = 'none' WHERE /*scope:system*/ id = ${id}::uuid`);
  return id;
};
const task = async (listId: string, status = "todo", o: Record<string, unknown> = {}): Promise<any> => {
  const x = await call("mgrA")("workspace.task.create", { name: uniq("Việc"), list_id: listId, assignee_id: org.userA1.id, due_date: "2026-12-30", priority: "low", ...o });
  if (status !== "todo") await db().execute(sql`UPDATE ws_tasks SET status = ${status} WHERE /*scope:system*/ id = ${x.id}::uuid`);
  return x;
};
const get = (w: Who, id: string): Promise<any> => call(w)("workspace.list.get", { id });
const item = async (w: Who, id: string, more: Record<string, unknown> = {}): Promise<any> => (await call(w)("workspace.list.overview", { status: "all", page_size: 50, ...more })).items.find((x: any) => x.id === id);

describe("progress", () => {
  it("done / tasks that are not cancelled and not 'will not do', for the list and each group; the same numbers in list.get and on the page", async () => {
    const id = await team({ members: [{ userId: org.userA1.id, role: "member" }] });
    const sec = await call("mgrA")("workspace.section.create", { id, name: "Nhóm một" });
    await task(id, "done", { section_id: sec.id });
    await task(id, "todo", { section_id: sec.id });
    await task(id, "doing");
    await task(id, "cancelled");
    await task(id, "wont_do");
    const g = await get("mgrA", id);
    expect(g.progress).toEqual({ total: 3, done: 1, open: 2, pct: 33 });
    expect(g.sections.find((s: any) => s.id === sec.id).progress).toEqual({ total: 2, done: 1, open: 1, pct: 50 });
    expect((await item("mgrA", id)).progress).toEqual(g.progress);
    expect((await get("userA1", id)).progress).toEqual(g.progress); // a member who sees all tasks of the list
  });

  it("a person who may not see every task of the list gets the progress of the tasks they see", async () => {
    const id = await team({ members: [{ userId: org.userA1.id, role: "member" }], seeOthersOff: ["member"] });
    await task(id, "done", { assignee_id: org.userA1.id });
    await task(id, "todo", { assignee_id: org.userA2.id });
    await task(id, "todo", { assignee_id: org.userA2.id });
    expect((await get("mgrA", id)).progress).toMatchObject({ total: 3, done: 1 });
    expect((await get("userA1", id)).progress).toEqual({ total: 1, done: 1, open: 0, pct: 100 });
  });

  it("a list with no task has no percentage", async () => {
    const id = await team();
    expect((await get("mgrA", id)).progress).toEqual({ total: 0, done: 0, open: 0, pct: null });
  });
});

describe("flags", () => {
  it("no_next: no open task; gone as soon as one is open", async () => {
    const id = await team();
    expect((await get("mgrA", id)).flags).toContain("no_next");
    await task(id, "done");
    expect((await get("mgrA", id)).flags).toContain("no_next");
    await task(id, "todo");
    expect((await get("mgrA", id)).flags).not.toContain("no_next");
  });

  it("cold: no activity for N days (default 14); the Manager changes N for the tree; a comment is activity", async () => {
    const id = await team();
    await task(id, "todo");
    const old = (days: number) => db().execute(sql`UPDATE ws_tasks SET created_at = now() - ${days + " days"}::interval, updated_at = now() - ${days + " days"}::interval WHERE /*scope:system*/ list_id = ${id}::uuid`);
    await db().execute(sql`UPDATE ws_lists SET created_at = now() - interval '40 days' WHERE /*scope:system*/ id = ${id}::uuid`);
    await old(20);
    let g = await get("mgrA", id);
    expect(g.flags).toContain("cold");
    expect(g.idle_days).toBe(20);
    expect((await call("mgrA")("workspace.list_health.get", {})).settings.cold_days).toBe(14);
    expect((await fails(call("leaderA")("workspace.list_health.set", { cold_days: 30 }))).code).toBe("forbidden");
    expect((await call("mgrA")("workspace.list_health.set", { cold_days: 30 })).settings.cold_days).toBe(30);
    expect((await get("mgrA", id)).flags).not.toContain("cold");
    await call("mgrA")("workspace.list_health.set", { cold_days: 14 });
    expect((await get("mgrA", id)).flags).toContain("cold");
    // a comment on a task of the list is activity
    const some = (await db().execute(sql`SELECT id FROM ws_tasks WHERE /*scope:system*/ list_id = ${id}::uuid LIMIT 1`)).rows[0] as { id: string };
    await call("mgrA")("workspace.comment.create", { object_type: "task", object_id: some.id, body: "Còn làm" });
    g = await get("mgrA", id);
    expect(g.flags).not.toContain("cold");
    expect(g.idle_days).toBe(0);
  });

  it("late_group: a group past its deadline with an open task; not when the group has no open task left", async () => {
    const id = await team();
    const sec = await call("mgrA")("workspace.section.create", { id, name: "Nhóm trễ" });
    const x = await task(id, "todo", { section_id: sec.id });
    await db().execute(sql`UPDATE ws_sections SET due_date = '2020-01-01' WHERE /*scope:system*/ id = ${sec.id}::uuid`);
    let g = await get("mgrA", id);
    expect(g.flags).toContain("late_group");
    expect(g.sections.find((s: any) => s.id === sec.id).late).toBe(true);
    await db().execute(sql`UPDATE ws_tasks SET status = 'done' WHERE /*scope:system*/ id = ${x.id}::uuid`);
    g = await get("mgrA", id);
    expect(g.flags).not.toContain("late_group");
    expect(g.sections.find((s: any) => s.id === sec.id).late).toBe(false);
  });

  it("only the one who manages the list sees flags; a member sees null; a list that is not active has none to show; a personal list none", async () => {
    const id = await team({ members: [{ userId: org.userA1.id, role: "member" }, { userId: org.leaderA.id, role: "follower" }] });
    expect((await get("userA1", id)).flags).toBeNull();
    expect((await get("userA1", id)).idle_days).toBeNull();
    expect((await get("userA1", id)).sections).toEqual([]);
    expect((await get("leaderA", id)).flags).toBeNull();
    const asMember = await item("userA1", id);
    expect(asMember).toMatchObject({ flags: null, late_groups: null, idle_days: null, can_manage: false });
    expect(await item("mgrA", id)).toMatchObject({ can_manage: true, flags: ["no_next"] });
    await db().execute(sql`UPDATE ws_lists SET status = 'paused' WHERE /*scope:system*/ id = ${id}::uuid`);
    expect((await item("mgrA", id)).flags).toEqual([]);
    const mine = await call("userA1")("workspace.list.create", { name: uniq("Của tôi"), kind: "personal" });
    expect((await item("userA1", mine.id)).flags).toEqual([]);
  });

  it("the Manager of the tree sees the flags of a list he is not a member of; the Manager of another tree does not see the list", async () => {
    const id = await team({ manager: "userA1" });
    expect((await item("mgrA", id)).flags).toContain("no_next");
    expect(await item("mgrB", id)).toBeUndefined();
    expect((await fails(call("mgrB")("workspace.list.get", { id }))).code).toBe("not_found");
  });
});

describe("the page Các list", () => {
  it("lists what the person opens with managers and status; filters by name, role and flag; sorts; pages", async () => {
    const stamp = uniq("Lọc");
    const a = await team({ name: `${stamp} alpha`, members: [{ userId: org.userA1.id, role: "member" }] });
    const b = await team({ name: `${stamp} beta` });
    const c = await team({ name: `${stamp} gamma`, members: [{ userId: org.userA1.id, role: "follower" }] });
    await task(a, "done");
    await task(a, "todo");
    await task(b, "done");
    await task(b, "doing");
    await task(b, "todo");
    await task(c, "done");
    await task(c, "done");
    const page = (w: Who, more: Record<string, unknown> = {}): Promise<any> => call(w)("workspace.list.overview", { q: stamp, ...more });
    let r = await page("mgrA");
    expect(r.total).toBe(3);
    expect(r.items.map((x: any) => x.name.slice(-5))).toEqual(["alpha", " beta", "gamma"].map((s) => s.slice(-5)));
    expect(r.items[0].managers.map((m: any) => m.user_id)).toEqual([org.mgrA.id]);
    // a person sees only the lists they are in
    r = await page("userA1");
    expect(r.items.map((x: any) => x.id).sort()).toEqual([a, c].sort());
    expect(r.items.every((x: any) => x.flags === null && !x.can_manage)).toBe(true);
    expect((await page("userA1", { my_role: "follower" })).items.map((x: any) => x.id)).toEqual([c]);
    expect((await page("userB1")).total).toBe(0);
    // flag: gamma has no open task
    expect((await page("mgrA", { flag: "no_next" })).items.map((x: any) => x.id)).toEqual([c]);
    expect((await page("mgrA", { flag: "any" })).items.map((x: any) => x.id)).toEqual([c]);
    expect((await page("userA1", { flag: "any" })).total).toBe(0); // nobody sees flags of lists they do not manage
    // sort by progress: beta 33, alpha 50, gamma 100; and the other way
    expect((await page("mgrA", { sort: "progress" })).items.map((x: any) => x.id)).toEqual([b, a, c]);
    expect((await page("mgrA", { sort: "progress", dir: "desc" })).items.map((x: any) => x.id)).toEqual([c, a, b]);
    expect((await page("mgrA", { sort: "open", dir: "desc" })).items.map((x: any) => x.id)[0]).toBe(b);
    // groups of the page: priority (high, medium, low, none), status (active, paused, done, archived)
    await db().execute(sql`UPDATE ws_lists SET priority = 'low' WHERE /*scope:system*/ id = ${a}::uuid`);
    await db().execute(sql`UPDATE ws_lists SET priority = 'high', status = 'paused' WHERE /*scope:system*/ id = ${b}::uuid`);
    expect((await page("mgrA", { sort: "priority" })).items.map((x: any) => x.id)).toEqual([b, a, c]);
    expect((await page("mgrA", { sort: "priority", dir: "desc" })).items.map((x: any) => x.id)).toEqual([a, b, c]); // no priority stays last
    expect((await page("mgrA", { sort: "status" })).items.map((x: any) => x.id)).toEqual([a, c, b]);
    expect((await page("mgrA", { sort: "status", dir: "desc" })).items.map((x: any) => x.id)).toEqual([b, a, c]);
    expect((await page("mgrA", { sort: "folder" })).items.map((x: any) => x.id)).toEqual([a, b, c]); // none has a folder: by name
    await db().execute(sql`UPDATE ws_lists SET priority = NULL, status = 'active' WHERE /*scope:system*/ id = ANY(${`{${a},${b}}`}::uuid[])`);
    // paging
    const p1 = await page("mgrA", { page: 1, page_size: 2 });
    const p2 = await page("mgrA", { page: 2, page_size: 2 });
    expect([p1.items.length, p2.items.length, p1.total]).toEqual([2, 1, 3]);
    expect([...p1.items, ...p2.items].map((x: any) => x.id)).toEqual([a, b, c]);
    // status filter
    await db().execute(sql`UPDATE ws_lists SET status = 'archived' WHERE /*scope:system*/ id = ${b}::uuid`);
    expect((await page("mgrA")).total).toBe(2);
    expect((await page("mgrA", { status: "archived" })).items.map((x: any) => x.id)).toEqual([b]);
  });

  it("is the same function for AI and the screen; registered with the read permission", async () => {
    const def = t.c.registry.get("workspace.list.overview")!;
    expect(def.permission).toBe("workspace:list:read");
    expect(def.ai).toMatchObject({ menu: "workspace", access: "read" });
    expect(t.c.registry.get("workspace.list_health.set")!.ai).toMatchObject({ menu: "workspace", access: "write" });
  });
});
