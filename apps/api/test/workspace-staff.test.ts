import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newId, wsTasks } from "@soe/db";
import { seedOrg, type Org } from "./fixtures";
import { as, fails } from "./dh-helpers";
import { makeApp, type TestApp } from "./helpers";

/** Stage 10C2A: "Nhân viên của tôi" (design 4.2): who is staff, what is counted, private tasks, who is refused. Invented data only. */
let t: TestApp;
let org: Org;
const DAY = 86_400_000;
const at = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY);
const dateOf = (offsetDays: number) => at(offsetDays).toISOString().slice(0, 10);
type Row = { id: string; full_name: string; open: number; late: number; review: number; closed: number };

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
});
afterAll(async () => {
  await t.close();
});

async function task(o: { assignee: string; assigner?: string; status?: string; due?: number | null; priv?: boolean; closedDaysAgo?: number }) {
  const id = newId();
  const giver = o.assigner ?? o.assignee;
  const closed = o.closedDaysAgo !== undefined ? at(-o.closedDaysAgo) : null;
  await t.c.db.db.insert(wsTasks).values({
    id, name: "Việc thử", assignerId: giver, assigneeId: o.assignee, status: o.status ?? "todo", isPrivate: o.priv ?? false,
    dueDate: o.due === null || o.due === undefined ? null : dateOf(o.due), completedAt: closed, createdBy: giver, updatedBy: giver,
  });
  return id;
}

describe("workspace.staff.overview / workspace.staff.tasks", () => {
  it("counts per person, public tasks only, and the page matches the numbers", async () => {
    const A1 = org.userA1.id;
    const A2 = org.userA2.id;
    const openFuture = await task({ assignee: A1, due: 5 });
    const late = await task({ assignee: A1, due: -3, status: "doing" });
    const review = await task({ assignee: A1, due: 2, status: "review", assigner: A2 });
    const doneRecent = await task({ assignee: A1, status: "done", closedDaysAgo: 3 });
    await task({ assignee: A1, status: "done", closedDaysAgo: 60 }); // closed before the period
    await task({ assignee: A1, due: -9, priv: true }); // private: never counted
    await task({ assignee: A2, due: -1 }); // not in the Leader's team
    await task({ assignee: org.userB1.id, due: -1 }); // other tree

    const lead = (await as(t, org.leaderA.id)("workspace.staff.overview", {})) as { days: number; people: Row[] };
    expect(lead.days).toBe(30);
    expect(lead.people.map((p) => p.id)).toEqual([A1]);
    expect(lead.people[0]).toMatchObject({ open: 3, late: 1, review: 1, closed: 1 });
    const wide = (await as(t, org.leaderA.id)("workspace.staff.overview", { days: 90 })) as { people: Row[] };
    expect(wide.people[0]!.closed).toBe(2);

    const page = async (kind: string) => ((await as(t, org.leaderA.id)("workspace.staff.tasks", { person_id: A1, kind })) as { items: { id: string }[] }).items.map((x) => x.id).sort();
    expect(await page("open")).toEqual([openFuture, late, review].sort());
    expect(await page("late")).toEqual([late]);
    expect(await page("review")).toEqual([review]);
    expect(await page("closed")).toEqual([doneRecent]);

    // Manager of the tree: leaders and users of it, not himself, not the guest placed in the tree, not the other tree.
    const mgr = (await as(t, org.mgrA.id)("workspace.staff.overview", {})) as { people: Row[] };
    expect(mgr.people.map((p) => p.id).sort()).toEqual([org.leaderA.id, A1, A2].sort());
    expect(mgr.people.find((p) => p.id === A1)).toMatchObject({ open: 3, late: 1, review: 1, closed: 1 });
    expect(mgr.people.find((p) => p.id === A2)!.late).toBe(1);
  });

  it("task.get returns the version of each sub-task (the web ticks with it)", async () => {
    const parent = await task({ assignee: org.userA1.id, due: 1 });
    const kid = newId();
    await t.c.db.db.insert(wsTasks).values({ id: kid, name: "Con", assignerId: org.userA1.id, assigneeId: org.userA1.id, parentId: parent, createdBy: org.userA1.id, updatedBy: org.userA1.id });
    const got = (await as(t, org.userA1.id)("workspace.task.get", { id: parent })) as { children: { id: string; version: number }[] };
    expect(got.children).toEqual([expect.objectContaining({ id: kid, version: expect.any(Number) })]);
  });

  it("a person outside the caller's staff is not found; others are refused", async () => {
    const call = (id: string) => as(t, id);
    expect((await fails(call(org.leaderA.id)("workspace.staff.tasks", { person_id: org.userA2.id }))).code).toBe("not_found"); // in the tree, not in the team
    expect((await fails(call(org.mgrA.id)("workspace.staff.tasks", { person_id: org.userB1.id }))).code).toBe("not_found");
    expect((await fails(call(org.mgrA.id)("workspace.staff.tasks", { person_id: org.mgrA.id }))).code).toBe("not_found");
    for (const who of [org.userA1.id, org.admin.id, org.guestData.id, org.guestSale.id]) {
      expect((await fails(call(who)("workspace.staff.overview", {}))).code).toBe("forbidden");
      expect((await fails(call(who)("workspace.staff.tasks", { person_id: org.userA1.id }))).code).toBe("forbidden");
    }
  });
});
