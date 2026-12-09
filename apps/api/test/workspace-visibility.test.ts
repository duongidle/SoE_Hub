import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { newId, wsTasks, wsTaskWatchers } from "@soe/db";
import { seedOrg, type Org } from "./fixtures";
import { as, fails } from "./dh-helpers";
import { makeApp, type TestApp } from "./helpers";
import { makeList } from "./workspace-helpers";

/**
 * Stage 10A1: the visibility function (design module10 4, order of rules). Each role and switch, then the function against the same rules written again
 * in plain JavaScript over random data (hundreds of tasks, every combination of giver, receiver, followers, list and privacy). Invented data only.
 */
let t: TestApp;
let org: Org;
type Who = keyof Pick<Org, "admin" | "mgrA" | "mgrB" | "leaderA" | "leaderB" | "userA1" | "userA2" | "userB1" | "guestData" | "guestSale">;
const WHO: Who[] = ["admin", "mgrA", "mgrB", "leaderA", "leaderB", "userA1", "userA2", "userB1", "guestData", "guestSale"];
const call = (w: Who) => as(t, org[w].id);

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
});
afterAll(async () => {
  await t.close();
});

const seen = async (w: Who): Promise<Set<string>> => {
  try {
    const out = new Set<string>();
    let cursor: string | null = null;
    do {
      const r = (await call(w)("workspace.task.list", { status: "all", limit: 500, ...(cursor ? { cursor } : {}) })) as { items: { id: string }[]; nextCursor: string | null };
      for (const x of r.items) out.add(x.id);
      cursor = r.nextCursor;
    } while (cursor);
    return out;
  } catch (e) {
    if ((e as { code?: string }).code === "forbidden") return new Set();
    throw e;
  }
};

describe("visibility by role (design 4)", () => {
  it("giver, receiver, follower, list manager, member with the switch on or off, Leader of each side, Manager, other tree, Admin, Guest", async () => {
    const A1 = org.userA1.id;
    const A2 = org.userA2.id;
    const team = await makeList(t, { ownerId: A2, treeId: org.mgrA.id, members: [{ userId: A2, role: "manager" }, { userId: A1, role: "member" }, { userId: org.leaderA.id, role: "follower" }] });
    const quiet = await makeList(t, { ownerId: A2, treeId: org.mgrA.id, members: [{ userId: A2, role: "manager" }, { userId: A1, role: "member" }, { userId: org.leaderA.id, role: "follower" }], seeOthersOff: ["member", "follower"] });
    const db = t.c.db.db;
    const insert = async (o: { assigner: string; assignee: string | null; list?: string; watchers?: string[]; priv?: boolean; parent?: string }) => {
      const id = newId();
      await db.insert(wsTasks).values({ id, name: "Việc thử", assignerId: o.assigner, assigneeId: o.assignee, listId: o.list ?? null, parentId: o.parent ?? null, isPrivate: o.priv ?? false, createdBy: o.assigner, updatedBy: o.assigner });
      for (const w of o.watchers ?? []) await db.insert(wsTaskWatchers).values({ taskId: id, userId: w });
      return id;
    };
    // Leader A leads userA1 only; userA2 is under the Manager directly.
    const tInList = await insert({ assigner: A2, assignee: A2, list: team });
    const tQuiet = await insert({ assigner: A2, assignee: A2, list: quiet });
    const tTeam = await insert({ assigner: A1, assignee: A1 });
    const tNoTeam = await insert({ assigner: A2, assignee: A2 });
    const tFollowed = await insert({ assigner: A2, assignee: A2, watchers: [A1] });
    const tPrivate = await insert({ assigner: A1, assignee: A1, priv: true });
    const tOther = await insert({ assigner: org.userB1.id, assignee: org.userB1.id });
    const tChildParent = await insert({ assigner: A2, assignee: A2 });
    const tChild = await insert({ assigner: A2, assignee: A1, parent: tChildParent });

    const s = Object.fromEntries(await Promise.all(WHO.map(async (w) => [w, await seen(w)]))) as Record<Who, Set<string>>;
    // list manager and "see others" switch
    expect(s.userA2.has(tInList) && s.userA2.has(tQuiet)).toBe(true); // giver and list manager
    expect(s.userA1.has(tInList)).toBe(true); // member, switch on (no row)
    expect(s.userA1.has(tQuiet)).toBe(false); // member, switch off: not giver, receiver or follower of that task
    expect(s.leaderA.has(tQuiet)).toBe(false); // follower, switch off; Leader of neither giver nor receiver (userA2 has no Leader)
    expect(s.leaderA.has(tInList)).toBe(true); // follower of the list, switch on
    // Leader of each side
    expect(s.leaderA.has(tTeam)).toBe(true);
    expect(s.leaderA.has(tNoTeam)).toBe(false);
    expect(s.leaderB.has(tTeam)).toBe(false);
    expect(s.leaderB.has(tOther)).toBe(true);
    // Manager: every public task of the tree, none of the other tree
    for (const id of [tInList, tQuiet, tTeam, tNoTeam, tFollowed, tChild]) expect(s.mgrA.has(id)).toBe(true);
    expect(s.mgrA.has(tOther)).toBe(false);
    expect(s.mgrB.has(tOther)).toBe(true);
    for (const id of [tInList, tTeam, tFollowed]) expect(s.mgrB.has(id)).toBe(false);
    // follower, receiver of a sub-task sees the parent
    expect(s.userA1.has(tFollowed)).toBe(true);
    expect(s.userA1.has(tChildParent)).toBe(true);
    expect(s.leaderA.has(tChild)).toBe(true); // the child is received by a person of the team
    expect(s.leaderA.has(tChildParent)).toBe(false); // but the parent is not (only the receiver of the child sees it)
    // private: the owner only
    expect(s.userA1.has(tPrivate)).toBe(true);
    for (const w of WHO.filter((x) => x !== "userA1")) expect(s[w].has(tPrivate)).toBe(false);
    // Admin and Guest see nothing at all, and cannot even ask
    expect(s.admin.size + s.guestData.size + s.guestSale.size).toBe(0);
    expect((await fails(call("admin")("workspace.task.get", { id: tInList }))).code).toBe("forbidden");
    // the same rules through get: a hidden task is "not found"
    expect((await fails(call("userA1")("workspace.task.get", { id: tQuiet }))).code).toBe("not_found");
    expect((await call("userA1")("workspace.task.get", { id: tInList })).id).toBe(tInList);
  });

  it("a Leader sees the tasks of the team, but is no member of the list: the list rules do not open anything else", async () => {
    const A1 = org.userA1.id;
    const list = await makeList(t, { ownerId: org.userA2.id, treeId: org.mgrA.id, members: [{ userId: org.userA2.id, role: "manager" }, { userId: A1, role: "member" }], seeOthersOff: ["member"] });
    const id = newId();
    await t.c.db.db.insert(wsTasks).values({ id, name: "Việc nhóm", assignerId: A1, assigneeId: A1, listId: list, createdBy: A1, updatedBy: A1 });
    // the switch cannot hide a task from the Leader of its receiver
    expect((await seen("leaderA")).has(id)).toBe(true);
    expect((await seen("userA2")).has(id)).toBe(true);
  });
});

describe("the sub-task branch (Opus 09/12)", () => {
  it("who sees the parent through a role sees all its public sub-tasks; the receiver of one sub-task does not see its siblings", async () => {
    const A1 = org.userA1.id;
    const A2 = org.userA2.id;
    const db = t.c.db.db;
    const list = await makeList(t, { ownerId: A2, treeId: org.mgrA.id, members: [{ userId: A2, role: "manager" }, { userId: A1, role: "member" }] });
    const mk = async (o: { assigner: string; assignee: string; parent?: string; list?: string }) => {
      const id = newId();
      await db.insert(wsTasks).values({ id, name: "Việc", assignerId: o.assigner, assigneeId: o.assignee, listId: o.list ?? null, parentId: o.parent ?? null, createdBy: o.assigner, updatedBy: o.assigner });
      return id;
    };
    const parent = await mk({ assigner: A2, assignee: A2, list });
    const kidOfA2 = await mk({ assigner: A2, assignee: A2, parent, list });
    const kidOfB = await mk({ assigner: org.mgrA.id, assignee: org.mgrA.id, parent, list });
    // the list member (switch on) sees the parent by the list rule, so every sub-task as well
    const m = await seen("userA1");
    expect([parent, kidOfA2, kidOfB].every((x) => m.has(x))).toBe(true);
    // a stranger who receives ONE sub-task sees the parent but not the sibling
    const stranger = await mk({ assigner: A2, assignee: org.userA1.id, parent: await mk({ assigner: A2, assignee: A2 }) });
    const sib = await mk({ assigner: A2, assignee: A2, parent: (await call("userA1")("workspace.task.get", { id: stranger })).parent_id });
    const s = await seen("userA1");
    expect(s.has(stranger)).toBe(true);
    expect(s.has(sib)).toBe(false);
    // and through the single-task path (narrowed to ids) the same answers
    expect((await call("userA1")("workspace.task.get", { id: kidOfB }).then(() => true, () => false))).toBe(true);
    expect((await call("userA1")("workspace.task.get", { id: sib }).then(() => true, () => false))).toBe(false);
    // someone else's tree sees none of them
    const o = await seen("userB1");
    expect([parent, kidOfA2, kidOfB, sib].some((x) => o.has(x))).toBe(false);
  });
});

describe("the function against the same rules in JavaScript", () => {
  it("matches on random data: every viewer, hundreds of tasks", async () => {
    const db = t.c.db.db;
    const people: Who[] = ["mgrA", "leaderA", "userA1", "userA2", "mgrB", "leaderB", "userB1"];
    const treeOf: Record<string, string> = {};
    for (const w of ["mgrA", "leaderA", "userA1", "userA2"] as Who[]) treeOf[org[w].id] = org.mgrA.id;
    for (const w of ["mgrB", "leaderB", "userB1"] as Who[]) treeOf[org[w].id] = org.mgrB.id;
    // team of Leader A / B (the people with that leader), tree of Manager A / B
    const teamOf: Record<string, string[]> = { [org.leaderA.id]: [org.userA1.id], [org.leaderB.id]: [org.userB1.id] };
    const treeMembers: Record<string, string[]> = { [org.mgrA.id]: [org.leaderA.id, org.userA1.id, org.userA2.id], [org.mgrB.id]: [org.leaderB.id, org.userB1.id] };

    // random seeded generator
    let seed = 20261209;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
    const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)]!;

    // lists: some of each tree, with random members, roles and switches
    interface L { id: string; tree: string; members: Map<string, "manager" | "member" | "follower">; off: Set<string> }
    const lists: L[] = [];
    for (const tree of [org.mgrA.id, org.mgrB.id]) {
      const pool = Object.keys(treeOf).filter((u) => treeOf[u] === tree);
      for (let k = 0; k < 6; k++) {
        const members = new Map<string, "manager" | "member" | "follower">();
        const owner = pick(pool);
        members.set(owner, "manager");
        for (const u of pool) if (u !== owner && rnd() < 0.5) members.set(u, pick(["manager", "member", "follower"] as const));
        const off = new Set<string>();
        for (const r of ["member", "follower"]) if (rnd() < 0.5) off.add(r);
        const id = await makeList(t, { ownerId: owner, treeId: tree, members: [...members].map(([userId, role]) => ({ userId, role })), seeOthersOff: [...off] as ("member" | "follower")[] });
        lists.push({ id, tree, members, off });
      }
    }
    interface T { id: string; assigner: string; assignee: string | null; approver: string | null; list: L | null; watchers: string[]; priv: boolean; parent: string | null }
    const tasks: T[] = [];
    const rows: (typeof wsTasks.$inferInsert)[] = [];
    const wrows: { taskId: string; userId: string }[] = [];
    for (let k = 0; k < 400; k++) {
      const tree = rnd() < 0.5 ? org.mgrA.id : org.mgrB.id;
      const pool = Object.keys(treeOf).filter((u) => treeOf[u] === tree);
      const assigner = pick(pool);
      const assignee = rnd() < 0.15 ? null : rnd() < 0.4 ? assigner : pick(pool);
      const treeLists = lists.filter((l) => l.tree === tree);
      const list = rnd() < 0.5 ? pick(treeLists) : null;
      const watchers = pool.filter(() => rnd() < 0.12);
      const approver = rnd() < 0.1 ? pick(pool) : null;
      const priv = rnd() < 0.2;
      // a private task has the same giver and receiver, as the system would compute
      const tk: T = { id: newId(), assigner, assignee: priv ? assigner : assignee, approver: priv ? null : approver, list: priv ? null : list, watchers: priv ? [] : watchers, priv, parent: null };
      if (rnd() < 0.15 && tasks.length > 0 && !priv) {
        const p = pick(tasks.filter((x) => !x.priv && !x.parent && treeOf[x.assigner] === tree));
        if (p) tk.parent = p.id;
      }
      tasks.push(tk);
      rows.push({ id: tk.id, name: `t${k}`, assignerId: tk.assigner, assigneeId: tk.assignee, currentApproverId: tk.approver, listId: tk.list?.id ?? null, parentId: tk.parent, isPrivate: tk.priv, createdBy: tk.assigner, updatedBy: tk.assigner, deletedAt: rnd() < 0.05 ? new Date() : null });
      for (const w of tk.watchers) wrows.push({ taskId: tk.id, userId: w });
    }
    // parents must exist before children: insert in two passes
    await db.insert(wsTasks).values(rows.filter((r) => !r.parentId));
    await db.insert(wsTasks).values(rows.filter((r) => r.parentId));
    if (wrows.length) await db.insert(wsTaskWatchers).values(wrows);
    const deleted = new Set(rows.filter((r) => r.deletedAt).map((r) => r.id as string));
    const byId = new Map(tasks.map((x) => [x.id, x]));

    // the rules of design 4 written again, plainly
    const roleOf = (u: string): Who => people.find((w) => org[w].id === u)!;
    // rules 1, 2, 3 and 5 (everything but the sub-task rules)
    const visibleOwn = (viewer: string, tk: T): boolean => {
      if (deleted.has(tk.id)) return false;
      if (tk.priv) return tk.assigner === viewer;
      if (tk.assigner === viewer || tk.assignee === viewer || tk.approver === viewer || tk.watchers.includes(viewer)) return true;
      if (tk.list) {
        const role = tk.list.members.get(viewer);
        if (role === "manager") return true;
        if (role && !tk.list.off.has(role)) return true;
      }
      const w = roleOf(viewer);
      if (w === "leaderA" || w === "leaderB") if ([tk.assigner, tk.assignee].some((p) => p && teamOf[viewer]!.includes(p))) return true;
      if (w === "mgrA" || w === "mgrB") if ([tk.assigner, tk.assignee].some((p) => p && treeMembers[viewer]!.includes(p))) return true;
      return false;
    };
    const visible = (viewer: string, tk: T): boolean => {
      if (deleted.has(tk.id)) return false;
      if (visibleOwn(viewer, tk)) return true;
      // the receiver of a (live) sub-task sees the parent
      for (const c of tasks) if (c.parent === tk.id && !deleted.has(c.id) && c.assignee === viewer) return true;
      // whoever sees the parent through the own rules sees all its public sub-tasks, in full (Opus 09/12); not through the sub-task receiver rule
      const par = tk.parent ? byId.get(tk.parent) : undefined;
      return !!par && !tk.priv && !par.priv && visibleOwn(viewer, par);
    };
    let checked = 0;
    for (const w of people) {
      const got = await seen(w);
      const want = new Set(tasks.filter((x) => visible(org[w].id, x)).map((x) => x.id));
      const missing = [...want].filter((x) => !got.has(x));
      const extra = [...got].filter((x) => byId.has(x) && !want.has(x));
      expect({ viewer: w, missing: missing.length, extra: extra.length }).toEqual({ viewer: w, missing: 0, extra: 0 });
      checked += want.size;
    }
    expect(checked).toBeGreaterThan(300);
    // the single-task path (narrowed to ids) agrees with the whole-list path
    for (const w of ["userA1", "leaderA", "mgrA", "userB1"] as Who[]) {
      const got = await seen(w);
      for (const tk of tasks.slice(0, 60)) {
        const one = await call(w)("workspace.task.get", { id: tk.id }).then(() => true, () => false);
        expect({ w, id: tk.id, one }).toEqual({ w, id: tk.id, one: got.has(tk.id) });
      }
    }
    // soft-deleted tasks are not visible to anyone
    for (const w of people) for (const id of deleted) expect((await seen(w)).has(id)).toBe(false);
    void sql;
  });
});
