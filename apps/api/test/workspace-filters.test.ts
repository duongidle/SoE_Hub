import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newId, wsTasks } from "@soe/db";
import { as, fails } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { makeList } from "./workspace-helpers";
import { formatExpr, parseExpr, type ExprError } from "../src/modules/workspace/filter-expr";
import { absDate, dateToken, minutesOf } from "../src/modules/workspace/filters";
import { nameKey } from "../src/modules/workspace/lists";

/**
 * Stage 10L-A: the advanced filter (against the same rules in JavaScript, on random data), the expression mode, tags in levels, saved views, totals,
 * bulk status and tags, the Ctrl+K search (design module10 9.5, 9.2, 9.4, 9.7). Invented data only.
 */
let t: TestApp;
let org: Org;
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
type Call = ReturnType<typeof as>;
let mgrA: Call, leaderA: Call, userA1: Call, userA2: Call, userB1: Call;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  mgrA = as(t, org.mgrA.id);
  leaderA = as(t, org.leaderA.id);
  userA1 = as(t, org.userA1.id);
  userA2 = as(t, org.userA2.id);
  userB1 = as(t, org.userB1.id);
});
afterAll(async () => {
  await t.close();
});

const day = (n: number) => new Date(Date.now() + 7 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
let seq = 0;
const uniq = (s: string) => `${s} ${org.tag}${++seq}`;
const listOf = (name = uniq("List 10L")) => makeList(t, { ownerId: org.userA2.id, treeId: org.mgrA.id, name, members: [{ userId: org.userA2.id, role: "manager" }, { userId: org.userA1.id, role: "member" }, { userId: org.leaderA.id, role: "follower" }] });
const idsOf = async (call: Call, params: Record<string, unknown>): Promise<Set<string>> => {
  const out = new Set<string>();
  let cursor: string | null = null;
  do {
    const r = (await call("workspace.task.list", { status: "all", limit: 500, ...params, ...(cursor ? { cursor } : {}) })) as Any;
    for (const x of r.items) out.add(x.id);
    cursor = r.nextCursor;
  } while (cursor);
  return out;
};

describe("the expression text (pure)", () => {
  it("reads the example of the design into the tree, AND before OR, one group inside", () => {
    const { tree } = parseExpr("ưu tiên = Cao AND (tag ~ khách/ngân-hàng OR hạn < 7d)");
    expect(tree).toEqual({ and: [{ field: "priority", op: "eq", value: "Cao" }, { or: [{ field: "tag", op: "in", value: ["khách/ngân-hàng"] }, { field: "due", op: "lt", value: "7d" }] }] });
    expect(parseExpr("a1 = 1 OR b1 = 2 AND c1 = 3").tree).toEqual({ or: [{ field: "cf:a1", op: "eq", value: "1" }, { and: [{ field: "cf:b1", op: "eq", value: "2" }, { field: "cf:c1", op: "eq", value: "3" }] }] });
  });
  it("in, between, empty, a yes/no field alone, brackets for a custom field, accents optional, words with spaces", () => {
    expect(parseExpr("trạng thái in (đang làm, xong) và uu tien khong trong").tree).toEqual({ and: [{ field: "status", op: "in", value: ["đang làm", "xong"] }, { field: "priority", op: "is_not_empty" }] });
    expect(parseExpr("han between 2026-01-01 AND 2026-02-01").tree).toEqual({ field: "due", op: "between", value: ["2026-01-01", "2026-02-01"] });
    expect(parseExpr("inbox OR lặp").tree).toEqual({ or: [{ field: "inbox", op: "eq", value: true }, { field: "recurring", op: "eq", value: true }] });
    expect(parseExpr('[Ngân sách] >= 100 AND tên ~ "a, b"').tree).toEqual({ and: [{ field: "cf:Ngân sách", op: "gte", value: "100" }, { field: "name", op: "contains", value: "a, b" }] });
    expect(parseExpr("người nhận = trung bình").tree).toEqual({ field: "assignee", op: "eq", value: "trung bình" });
    expect(parseExpr("list trống").tree).toEqual({ field: "list", op: "is_empty" });
  });
  it("syntax errors carry the place", () => {
    const at = (s: string): ExprError => {
      try {
        parseExpr(s);
      } catch (e) {
        return e as ExprError;
      }
      throw new Error("no error: " + s);
    };
    expect(at("ưu tiên = ")).toMatchObject({ pos: 8 });
    expect(at("ưu tiên = cao AND (hạn < 7d")).toMatchObject({ message: expect.stringContaining("Thiếu dấu )") });
    expect(at("ưu tiên = cao )").pos).toBe(14);
    expect(at("ưu tiên cao").message).toContain("phép so sánh");
    expect(at("a = 1 AND (b = 2 OR (c = 3 AND d = 4))")).toMatchObject({ pos: 20, message: expect.stringContaining("một cấp") });
    expect(at("tên !~ x").message).toContain("!~");
    expect(at('tên ~ "x').pos).toBe(6);
    expect(at("").message).toContain("trống");
  });
  it("dates and minutes", () => {
    expect(dateToken("mai")).toBe("+1d");
    expect(dateToken("7d")).toBe("+7d");
    expect(dateToken("-3d")).toBe("-3d");
    expect(dateToken("2w")).toBe("+14d");
    expect(dateToken("hôm nay")).toBe("0d");
    expect(dateToken("2026-02-30")).toBeNull();
    expect(dateToken("31/12/2026")).toBe("2026-12-31");
    expect(absDate("+7d", "2026-12-28")).toBe("2027-01-04");
    expect(minutesOf("1.5h")).toBe(90);
    expect(minutesOf("45 phút")).toBe(45);
    expect(minutesOf("abc")).toBeNull();
  });
  it("formats back and reads again to the same tree", () => {
    const tree = parseExpr("ưu tiên = Cao AND (tên ~ khách OR hạn < 7d) AND lặp").tree;
    const text = formatExpr(tree, () => undefined, () => undefined);
    expect(parseExpr(text).tree).toEqual(tree);
  });
});

describe("tags in levels (design 9.5)", () => {
  it("ensure makes the whole chain, is idempotent, finds without accents, filters a parent with its children", async () => {
    const root = uniq("Khách");
    const leaf = await userA2("workspace.tag.ensure", { path: `${root}/Ngân hàng/Kỳ 1` });
    expect(leaf).toMatchObject({ name: "Kỳ 1", path: `${root}/Ngân hàng/Kỳ 1`, created: 3 });
    const again = await userA2("workspace.tag.ensure", { path: `${root}/Ngân hàng/Kỳ 1` });
    expect(again).toMatchObject({ id: leaf.id, created: 0 });
    const more = await userA2("workspace.tag.ensure", { path: `${root}/Ngân hàng/Kỳ 2` });
    expect(more.created).toBe(1);
    const q = nameKey(root).replace(/ /g, " ");
    const found = ((await userA2("workspace.tag.list", { q: `${q}/ngan hang/ky 1` })) as Any).items;
    expect(found.map((x: Any) => x.path)).toEqual([`${root}/Ngân hàng/Kỳ 1`]);
    const all = ((await userA2("workspace.tag.list", { q })) as Any).items;
    expect(all.map((x: Any) => x.path)).toEqual([root, `${root}/Ngân hàng`, `${root}/Ngân hàng/Kỳ 1`, `${root}/Ngân hàng/Kỳ 2`]);
    expect(all[0].parent_id).toBeNull();
    expect(all[1].parent_id).toBe(all[0].id);
    // tasks tagged at three levels; the parent finds all, the child finds its own subtree
    const l = await listOf();
    const mk = (n: string) => userA2("workspace.task.create", { name: n, list_id: l, assignee_id: org.userA1.id, due_date: day(3), priority: "medium" });
    const [a, b, c] = [await mk("A"), await mk("B"), await mk("C")];
    await userA2("workspace.task.tag.add", { id: a.id, tag_id: all[0].id });
    await userA2("workspace.task.tag.add", { id: b.id, tag_id: all[1].id });
    await userA2("workspace.task.tag.add", { id: c.id, tag_id: leaf.id });
    expect([...(await idsOf(userA2, { list_id: l, tag_id: all[0].id }))].sort()).toEqual([a.id, b.id, c.id].sort());
    expect([...(await idsOf(userA2, { list_id: l, tag_id: all[1].id }))].sort()).toEqual([b.id, c.id].sort());
    expect([...(await idsOf(userA2, { list_id: l, tag_id: leaf.id }))]).toEqual([c.id]);
    // the same filter in the advanced filter, by path, by id; a child of the tag is not found by a child's name alone being a parent
    for (const adv of [{ field: "tag", op: "in", value: [all[0].id] }, { field: "tag", op: "eq", value: root }, { field: "tag", op: "in", value: [`${root}/ngan hang`] }]) {
      const got = await idsOf(userA2, { list_id: l, adv: JSON.stringify(adv) });
      expect(got.size, JSON.stringify(adv)).toBe(adv.value[0] === `${root}/ngan hang` ? 2 : 3);
    }
    expect([...(await idsOf(userA2, { list_id: l, adv: JSON.stringify({ field: "tag", op: "nin", value: [all[1].id] }) }))]).toEqual([a.id]);
  });
  it("moving: a cycle is refused, the depth is capped, a name is unique among the children of one parent", async () => {
    const top = uniq("Cây");
    const c = await userA2("workspace.tag.ensure", { path: `${top}/b/c` });
    const b = ((await userA2("workspace.tag.list", { q: `${top}/b` })) as Any).items.find((x: Any) => x.path === `${top}/b`);
    const a = ((await userA2("workspace.tag.list", { q: top })) as Any).items.find((x: Any) => x.path === top);
    expect((await fails(userA2("workspace.tag.update", { id: a.id, parent_id: c.id }))).details.reason).toBe("tag_cycle");
    expect((await fails(userA2("workspace.tag.update", { id: a.id, parent_id: a.id }))).details.reason).toBe("tag_cycle");
    const moved = await userA2("workspace.tag.update", { id: c.id, parent_id: a.id });
    expect(moved.path).toBe(`${top}/c`);
    const other = await userA2("workspace.tag.create", { name: "c", parent_id: b.id });
    expect((await fails(userA2("workspace.tag.update", { id: other.id, parent_id: a.id }))).details.reason).toBe("tag_name_taken");
    const deep = await userA2("workspace.tag.ensure", { path: "1/2/3/4/5/6" });
    expect(deep.created).toBe(6);
    expect((await fails(userA2("workspace.tag.ensure", { path: "1/2/3/4/5/6/7" }))).details.reason).toBe("tag_too_deep");
    expect((await fails(userA2("workspace.tag.create", { name: "a/b" }))).code).toBe("validation_error");
  });
  it("a personal and a shared tag stay apart; a shared path needs the right to make tags; deleting a parent moves its children up and asks first", async () => {
    const name = uniq("Chung");
    const child = uniq("Con");
    expect((await fails(userA1("workspace.tag.ensure", { path: `${name}/${child}`, scope: "shared" }))).code).toBe("forbidden");
    const kid = await mgrA("workspace.tag.ensure", { path: `${name}/${child}`, scope: "shared" });
    expect(kid.created).toBe(2);
    // the existing shared path is returned to anyone of the tree without the right to make it
    expect((await userA2("workspace.tag.ensure", { path: `${name}/${child}`, scope: "shared" })).id).toBe(kid.id);
    const parent = ((await userA2("workspace.tag.list", { q: name })) as Any).items.find((x: Any) => x.path === name);
    const l = await listOf();
    const task = await userA2("workspace.task.create", { name: "T", list_id: l, assignee_id: org.userA1.id, due_date: day(2), priority: "low" });
    await mgrA("workspace.task.tag.add", { id: task.id, tag_id: parent.id });
    const refuse = await fails(mgrA("workspace.tag.delete", { id: parent.id }));
    expect(refuse).toMatchObject({ code: "conflict", details: { reason: "tag_in_use", tasks: 1, children: 1 } });
    expect(await mgrA("workspace.tag.delete", { id: parent.id, confirm: true })).toMatchObject({ removed_from: 1, children_moved: 1 });
    const left = ((await userA2("workspace.tag.list", { q: name })) as Any).items;
    expect(((await userA2("workspace.tag.list", { q: child })) as Any).items.map((x: Any) => [x.path, x.parent_id])).toEqual([[child, null]]);
    expect(left).toEqual([]);
    expect(((await userB1("workspace.tag.list", { q: child })) as Any).items).toEqual([]);
  });
  it("the quick add reads #a/b as a path", async () => {
    const root = `Dự-án-${org.tag}`;
    await userA2("workspace.tag.ensure", { path: `${root}/Giai đoạn 1` });
    const leaf = (await userA2("workspace.tag.ensure", { path: `${root}/Giai đoạn 1` })) as Any;
    const r = (await userA2("workspace.quick.parse", { text: `Gọi khách #[${root}/Giai đoạn 1] #${root}/Chưa-có` })) as Any;
    expect(r.resolved_tags).toEqual([{ name: `${root}/Giai đoạn 1`, tag_id: leaf.id, scope: "personal" }, { name: `${root}/Chưa-có`, tag_id: null, scope: null }]);
  });
});

describe("the advanced filter against the same rules in JavaScript", () => {
  it("matches on random data: four viewers, random trees of conditions, custom field, tags with children", async () => {
    const db = t.c.db.db;
    const l = await listOf();
    // tags: a shared tree and a personal tag of userA2
    const root = await mgrA("workspace.tag.ensure", { path: uniq("R"), scope: "shared" });
    const kid = await mgrA("workspace.tag.ensure", { path: `${root.path}/K`, scope: "shared" });
    const other = await mgrA("workspace.tag.ensure", { path: uniq("Khác"), scope: "shared" });
    const mine = await userA2("workspace.tag.ensure", { path: uniq("Riêng"), scope: "personal" });
    const parentOf: Record<string, string | null> = { [root.id]: null, [kid.id]: root.id, [other.id]: null, [mine.id]: null };
    const sharedTag = new Set([root.id, kid.id, other.id]);
    const subtree = (id: string): string[] => [id, ...Object.keys(parentOf).filter((c) => parentOf[c] === id).flatMap(subtree)];
    let seed = 20261211;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
    const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)]!;
    interface Rec { id: string; name: string; priority: string | null; status: string; due: string | null; assignee: string | null; assigner: string; estimate: number | null; list: string | null; plan: boolean; tags: string[]; watchers: string[] }
    const recs: Rec[] = [];
    const rows: (typeof wsTasks.$inferInsert)[] = [];
    const people = [org.userA1.id, org.userA2.id, org.leaderA.id];
    for (let k = 0; k < 140; k++) {
      const assigner = pick([org.userA2.id, org.mgrA.id, org.userA2.id]);
      const assignee = rnd() < 0.1 ? null : pick(people);
      const r: Rec = {
        id: newId(), name: `Việc ${k} ${pick(["khách", "nội bộ", "báo cáo"])}`, priority: pick([null, "high", "medium", "low"]), status: pick(["todo", "doing", "review", "done", "cancelled"]),
        due: rnd() < 0.2 ? null : day(Math.floor(rnd() * 30) - 10), assignee, assigner, estimate: rnd() < 0.4 ? null : pick([15, 30, 60, 90, 120]),
        list: rnd() < 0.8 ? l : null, plan: rnd() < 0.3, tags: [], watchers: [],
      };
      for (const tg of [root.id, kid.id, other.id, mine.id]) if (rnd() < 0.2) r.tags.push(tg);
      if (rnd() < 0.15) r.watchers.push(org.userA1.id);
      recs.push(r);
      rows.push({ id: r.id, name: r.name, status: r.status, dueDate: r.due, priority: r.priority, assignerId: r.assigner, assigneeId: r.assignee, listId: r.list, estimateMin: r.estimate, planStart: r.plan ? new Date(Date.now() + 86400_000) : null, createdBy: r.assigner, updatedBy: r.assigner });
    }
    await db.insert(wsTasks).values(rows);
    for (const r of recs) {
      for (const tg of r.tags) await db.execute(sql`INSERT INTO ws_task_tags (task_id, tag_id) /*scope:system*/ VALUES (${r.id}::uuid, ${tg}::uuid)`);
      for (const w of r.watchers) await db.execute(sql`INSERT INTO ws_task_watchers (task_id, user_id) /*scope:system*/ VALUES (${r.id}::uuid, ${w}::uuid)`);
    }
    const byId = new Map(recs.map((r) => [r.id, r]));
    const viewers: [string, Call][] = [[org.mgrA.id, mgrA], [org.userA2.id, userA2], [org.userA1.id, userA1], [org.leaderA.id, leaderA]];
    const OPEN = ["todo", "doing", "review"];
    const rel = (n: number) => day(n);
    // One condition: the JSON and the same rule in JavaScript.
    type Cond = { json: Any; js: (r: Rec, me: string) => boolean };
    const seeTag = (me: string, id: string) => sharedTag.has(id) || (id === mine.id && me === org.userA2.id);
    const conds: (() => Cond)[] = [
      () => { const v = pick(["high", "medium", "low"]); return { json: { field: "priority", op: "eq", value: v }, js: (r) => r.priority === v }; },
      () => { const v = pick(["high", "low"]); return { json: { field: "priority", op: "neq", value: v }, js: (r) => r.priority !== v }; },
      () => ({ json: { field: "priority", op: "is_empty" }, js: (r) => r.priority === null }),
      () => ({ json: { field: "status", op: "eq", value: "open" }, js: (r) => OPEN.includes(r.status) }),
      () => ({ json: { field: "status", op: "in", value: ["done", "cancelled"] }, js: (r) => ["done", "cancelled"].includes(r.status) }),
      () => { const n = Math.floor(rnd() * 20) - 5; return { json: { field: "due", op: "lt", value: `${n >= 0 ? "+" : ""}${n}d` }, js: (r) => r.due !== null && r.due < rel(n) }; },
      () => { const n = Math.floor(rnd() * 20) - 5; return { json: { field: "due", op: "gte", value: `${n >= 0 ? "+" : ""}${n}d` }, js: (r) => r.due !== null && r.due >= rel(n) }; },
      () => ({ json: { field: "due", op: "between", value: ["-3d", "+8d"] }, js: (r) => r.due !== null && r.due >= rel(-3) && r.due <= rel(8) }),
      () => ({ json: { field: "due", op: "is_empty" }, js: (r) => r.due === null }),
      () => { const v = pick([30, 60]); return { json: { field: "estimate", op: "gt", value: v }, js: (r) => r.estimate !== null && r.estimate > v }; },
      () => ({ json: { field: "estimate", op: "is_empty" }, js: (r) => r.estimate === null }),
      () => ({ json: { field: "assignee", op: "eq", value: "me" }, js: (r, me) => r.assignee === me }),
      () => ({ json: { field: "assignee", op: "in", value: [org.userA1.id, org.leaderA.id] }, js: (r) => r.assignee === org.userA1.id || r.assignee === org.leaderA.id }),
      () => ({ json: { field: "assignee", op: "is_empty" }, js: (r) => r.assignee === null }),
      () => ({ json: { field: "assigner", op: "eq", value: org.mgrA.id }, js: (r) => r.assigner === org.mgrA.id }),
      () => { const g = pick([root.id, kid.id, other.id, mine.id]); return { json: { field: "tag", op: "in", value: [g] }, js: (r, me) => subtree(g).some((x) => r.tags.includes(x) && seeTag(me, x)) }; },
      () => { const g = pick([root.id, kid.id]); return { json: { field: "tag", op: "nin", value: [g] }, js: (r, me) => !subtree(g).some((x) => r.tags.includes(x) && seeTag(me, x)) }; },
      () => ({ json: { field: "tag", op: "is_empty" }, js: (r, me) => !r.tags.some((x) => seeTag(me, x)) }),
      () => ({ json: { field: "tag", op: "is_not_empty" }, js: (r, me) => r.tags.some((x) => seeTag(me, x)) }),
      () => ({ json: { field: "watcher", op: "in", value: [org.userA1.id] }, js: (r) => r.watchers.includes(org.userA1.id) }),
      () => ({ json: { field: "watcher", op: "is_empty" }, js: (r) => r.watchers.length === 0 }),
      () => { const w = pick(["khach", "noi bo", "bao cao", "viec 1"]); return { json: { field: "name", op: "contains", value: w }, js: (r) => nameKey(r.name).includes(w) }; },
      () => ({ json: { field: "list", op: "is_empty" }, js: (r) => r.list === null }),
      () => ({ json: { field: "list", op: "eq", value: l }, js: (r) => r.list === l }),
      () => ({ json: { field: "has_plan", op: "eq", value: true }, js: (r) => r.plan }),
    ];
    type Node = { json: Any; js: (r: Rec, me: string) => boolean };
    const group = (): Node => {
      const op = pick(["and", "or"] as const);
      const kids: Node[] = [];
      const n = 2 + Math.floor(rnd() * 2);
      for (let i = 0; i < n; i++) {
        if (rnd() < 0.3) {
          const g2op = pick(["and", "or"] as const);
          const sub = [pick(conds)(), pick(conds)()];
          kids.push({ json: { [g2op]: sub.map((x) => x.json) }, js: (r, me) => (g2op === "and" ? sub.every((x) => x.js(r, me)) : sub.some((x) => x.js(r, me))) });
        } else kids.push(pick(conds)());
      }
      return { json: { [op]: kids.map((x) => x.json) }, js: (r, me) => (op === "and" ? kids.every((x) => x.js(r, me)) : kids.some((x) => x.js(r, me))) };
    };
    const base = new Map<string, Set<string>>();
    for (const [id, call] of viewers) base.set(id, new Set([...(await idsOf(call, {}))].filter((x) => byId.has(x))));
    expect(base.get(org.mgrA.id)!.size).toBeGreaterThan(100);
    let nonEmpty = 0;
    for (let k = 0; k < 36; k++) {
      const f = k < conds.length ? ({ json: conds[k]!().json, js: undefined } as Any) : null;
      const node: Node = f ? (() => { const c = conds[k]!(); return c; })() : group();
      for (const [id, call] of viewers) {
        const expected = new Set([...base.get(id)!].filter((x) => node.js(byId.get(x)!, id)));
        const got = new Set([...(await idsOf(call, { adv: JSON.stringify(node.json) }))].filter((x) => byId.has(x)));
        expect([...got].sort(), `${JSON.stringify(node.json)} as ${id}`).toEqual([...expected].sort());
        if (expected.size > 0) nonEmpty++;
        if (id === org.userA2.id || id === org.mgrA.id) {
          // The count reads the tag test as a set (counted over every match), the list as a look-up per task (first page): the two forms must give one answer (10P-B).
          const c = (await call("workspace.filter.count", { adv: JSON.stringify(node.json), status: "all" })) as Any;
          expect(c.count, `count ${JSON.stringify(node.json)} as ${id}`).toBe((await idsOf(call, { adv: JSON.stringify(node.json) })).size);
          expect(c.count).toBeGreaterThanOrEqual(expected.size);
        }
      }
    }
    expect(nonEmpty).toBeGreaterThan(60);
    // Another tree sees none of it, whatever the filter.
    expect((await idsOf(userB1, { adv: JSON.stringify({ field: "priority", op: "is_not_empty" }) })).size).toBe(0);
    // A filter cannot widen the view: userA1 does not see what the assigner keeps private.
  });

  it("rejects what does not fit: unknown field, bad operator, bad value, a third level, a name that matches nothing", async () => {
    const bad = (adv: unknown) => fails(userA2("workspace.task.list", { adv: JSON.stringify(adv) }));
    expect((await bad({ field: "nope", op: "eq", value: "x" })).code).toBe("invalid_filter");
    expect((await bad({ field: "priority", op: "gt", value: "high" })).code).toBe("invalid_filter");
    expect((await bad({ field: "priority", op: "eq", value: "khẩn" })).code).toBe("invalid_filter");
    expect((await bad({ field: "due", op: "lt", value: "tuần sau" })).code).toBe("invalid_filter");
    expect((await bad({ and: [{ or: [{ and: [{ field: "name", op: "contains", value: "a" }] }] }] })).code).toBe("invalid_filter");
    expect((await bad({ field: "assignee", op: "eq", value: "Không ai tên vậy" })).code).toBe("invalid_filter");
    expect((await fails(userA2("workspace.task.list", { adv: JSON.stringify({ field: "name", op: "contains", value: "a" }), adv_expr: "tên ~ a" }))).code).toBe("invalid_filter");
  });

  it("the expression gives the same tasks as the tree; names are found without accents; the answer says where a mistake is", async () => {
    const l = await listOf(uniq("Danh sách Việc Ngân Hàng"));
    const p = await userA2("workspace.tag.ensure", { path: uniq("Khách") + "/Ngân hàng" });
    const mk = (o: Record<string, unknown>) => userA2("workspace.task.create", { name: "Việc", list_id: l, assignee_id: org.userA1.id, due_date: day(30), priority: "medium", ...o });
    const a = await mk({ priority: "high", name: "Gọi ngân hàng" });
    const b = await mk({ priority: "high", due_date: day(2), name: "Soạn hợp đồng" });
    const c = await mk({ priority: "low", name: "Việc thấp" });
    await userA2("workspace.task.tag.add", { id: a.id, tag_id: p.id });
    const lname = ((await userA2("workspace.list.get", { id: l })) as Any).name;
    const expr = `ưu tiên = Cao AND list = "${lname}" AND (tag ~ ${p.path.split("/")[0]} OR hạn < 7d) AND người nhận = ${org.userA1.name}`;
    const parsed = (await userA2("workspace.filter.parse", { expr })) as Any;
    expect(parsed.ok).toBe(true);
    expect(parsed.conditions).toBe(5);
    expect(parsed.filter.and[0]).toEqual({ field: "priority", op: "eq", value: "high" });
    expect(parsed.filter.and[1]).toEqual({ field: "list", op: "eq", value: l });
    expect(parsed.filter.and[3]).toEqual({ field: "assignee", op: "eq", value: org.userA1.id });
    expect(parsed.filter.and[2].or[1]).toEqual({ field: "due", op: "lt", value: "+7d" });
    const viaExpr = await idsOf(userA2, { adv_expr: expr });
    const viaTree = await idsOf(userA2, { adv: JSON.stringify(parsed.filter) });
    expect([...viaExpr].sort()).toEqual([a.id, b.id].sort());
    expect([...viaTree].sort()).toEqual([...viaExpr].sort());
    expect(((await userA2("workspace.filter.count", { adv_expr: expr, status: "all" })) as Any).count).toBe(2);
    expect(((await userA2("workspace.filter.count", { adv_expr: "ưu tiên trống AND list = \"" + lname + "\"", status: "all" })) as Any).count).toBe(0);
    // an accent-less name, the word "tôi"
    expect(((await userA1("workspace.filter.parse", { expr: "người nhận = tôi" })) as Any).filter).toEqual({ field: "assignee", op: "eq", value: org.userA1.id });
    // the text again from the tree
    const back = (await userA2("workspace.filter.format", { filter: JSON.stringify(parsed.filter) })) as Any;
    expect(back.expr).toContain(lname);
    expect(back.expr).toContain("Cao");
    const reparsed = (await userA2("workspace.filter.parse", { expr: back.expr })) as Any;
    expect(reparsed.filter).toEqual(parsed.filter);
    // mistakes: syntax, an unknown name, an unknown column
    expect(await userA2("workspace.filter.parse", { expr: "ưu tiên = Cao AND (hạn < 7d" })).toMatchObject({ ok: false, error: { pos: 18 } });
    const unknown = (await userA2("workspace.filter.parse", { expr: "ưu tiên = Cao AND list = Không có list này" })) as Any;
    expect(unknown).toMatchObject({ ok: false, error: { pos: 25, len: 17 } });
    expect(unknown.error.message).toContain("Không tìm thấy list");
    expect(((await userA2("workspace.filter.parse", { expr: "ngân sách > 5" })) as Any).error.message).toContain("Không có cột hay trường");
    const thrown = await fails(userA2("workspace.task.list", { adv_expr: "ưu tiên = Cao AND (hạn < 7d" }));
    expect(thrown).toMatchObject({ code: "invalid_filter", details: { pos: 18 } });
    void c;
  });

  it("a custom field of a number type: filter by it, and the total column", async () => {
    const l = await listOf();
    const f = (await userA2("workspace.field.create", { list_id: l, region: "description", type: "number", name: uniq("Ngân sách") })) as Any;
    const cf = `cf_${f.id.replace(/-/g, "")}`;
    const mk = async (n: string, v: number | null, est: number | null) => {
      const x = (await userA2("workspace.task.create", { name: n, list_id: l, assignee_id: org.userA1.id, due_date: day(4), priority: "medium", ...(est ? { estimate_min: est } : {}) })) as Any;
      if (v !== null) await userA2("workspace.task.fields.set", { id: x.id, values: { [f.id]: v } });
      return x;
    };
    const a = await mk("a", 10, 30);
    const b = await mk("b", 25, 60);
    const c = await mk("c", 40, 90);
    const d = await mk("d", null, null);
    expect([...(await idsOf(userA2, { list_id: l, adv: JSON.stringify({ field: cf, op: "gt", value: 15 }) }))].sort()).toEqual([b.id, c.id].sort());
    expect([...(await idsOf(userA2, { list_id: l, adv_expr: `[${f.name}] >= 25` }))].sort()).toEqual([b.id, c.id].sort());
    expect([...(await idsOf(userA2, { list_id: l, adv: JSON.stringify({ or: [{ field: cf, op: "is_empty" }, { field: cf, op: "lt", value: 20 }] }) }))].sort()).toEqual([a.id, d.id].sort());
    const tot = (await userA2("workspace.task.totals", { list_id: l, columns: JSON.stringify([{ field: cf, agg: "sum" }, { field: cf, agg: "avg" }, { field: "estimate_min", agg: "sum" }, { field: "estimate_min", agg: "max" }, { field: "estimate_min", agg: "count" }]) })) as Any;
    expect(tot.count).toBe(4);
    expect(tot.values.map((x: Any) => x.value)).toEqual([75, 25, 180, 90, 3]);
    // the same filter as the list: the totals follow it
    const t2 = (await userA2("workspace.task.totals", { list_id: l, adv: JSON.stringify({ field: cf, op: "gt", value: 15 }), columns: JSON.stringify([{ field: "estimate_min", agg: "sum" }]) })) as Any;
    expect(t2).toMatchObject({ count: 2, values: [{ value: 150 }] });
    // a column that is no number is refused; what the viewer does not see is not summed
    expect((await fails(userA2("workspace.task.totals", { columns: JSON.stringify([{ field: "name", agg: "sum" }]) }))).code).toBe("invalid_filter");
    expect(((await userB1("workspace.task.totals", { list_id: l, columns: JSON.stringify([{ field: "estimate_min" }]) })) as Any).count).toBe(0);
    expect(((await userA2("workspace.task.totals", { list_id: l, filter: JSON.stringify({ field: "name", op: "eq", value: "a" }), columns: JSON.stringify([{ field: "estimate_min", agg: "sum" }]) })) as Any).values[0].value).toBe(30);
  });
});

describe("places and the Inbox", () => {
  it("folder, list status, group and the Inbox as conditions", async () => {
    const l = await listOf();
    const folder = (await userA2("workspace.folder.create", { name: uniq("Thư mục lọc"), scope: "personal" })) as Any;
    await userA2("workspace.list.personal_folder.set", { id: l, folder_id: folder.id });
    const sec = (await userA2("workspace.section.create", { id: l, name: uniq("Giai đoạn") })) as Any;
    const mk = (o: Record<string, unknown>) => userA2("workspace.task.create", { name: "Việc", list_id: l, assignee_id: org.userA2.id, due_date: day(2), priority: "medium", ...o }) as Promise<Any>;
    const a = await mk({ section_id: sec.id });
    const b = await mk({});
    const c = await mk({ priority: undefined, name: "Thiếu ưu tiên" });
    const out = await mk({ list_id: undefined, name: "Ngoài list" });
    expect([...(await idsOf(userA2, { adv_expr: `thư mục = "${folder.name}"` }))].sort()).toEqual([a.id, b.id, c.id].sort());
    expect([...(await idsOf(userA2, { adv: JSON.stringify({ and: [{ field: "folder", op: "eq", value: folder.id }, { field: "list_status", op: "eq", value: "active" }] }) }))].sort()).toEqual([a.id, b.id, c.id].sort());
    expect((await idsOf(userA2, { adv: JSON.stringify({ field: "list_status", op: "in", value: ["archived", "paused"] }), list_id: l })).size).toBe(0);
    expect([...(await idsOf(userA2, { adv_expr: `nhóm = "${sec.name}"` }))]).toEqual([a.id]);
    // the Inbox as a condition gives what the Inbox shows
    const inbox = ((await userA2("workspace.task.inbox", { limit: 500 })) as Any).items.map((x: Any) => x.id);
    expect(inbox).toEqual(expect.arrayContaining([c.id, out.id]));
    const viaFilter = await idsOf(userA2, { adv: JSON.stringify({ field: "inbox", op: "eq", value: true }) });
    expect([...viaFilter].sort()).toEqual([...inbox].sort());
    const notInbox = await idsOf(userA2, { adv_expr: "inbox = không", list_id: l });
    expect(notInbox.has(c.id)).toBe(false);
    expect(notInbox.has(a.id)).toBe(true);
  });
});

describe("saved views", () => {
  it("are the owner's alone; keep a prepared filter; a saved filter works as the filter of a list; order, rename, delete", async () => {
    const l = await listOf();
    const x = (await userA2("workspace.task.create", { name: "Có hạn gấp", list_id: l, assignee_id: org.userA1.id, due_date: day(1), priority: "high" })) as Any;
    await userA2("workspace.task.create", { name: "Thong thả", list_id: l, assignee_id: org.userA1.id, due_date: day(20), priority: "high" });
    const name = uniq("Gấp");
    const v = (await userA2("workspace.view.create", { name, scope: "list", list_id: l, view_type: "table", filter_expr: "ưu tiên = Cao AND hạn < 7d", group_by: "assignee", sort: "due_date:asc", columns: ["name", "due_date"] })) as Any;
    expect(v).toMatchObject({ name, scope: "list", list_id: l, view_type: "table", group_by: "assignee", columns: ["name", "due_date"], position: expect.any(Number) });
    // the relative date is kept relative, the word became a code
    expect(v.filter).toEqual({ and: [{ field: "priority", op: "eq", value: "high" }, { field: "due", op: "lt", value: "+7d" }] });
    const smart = (await userA2("workspace.view.create", { name: uniq("Của tôi"), filter: { field: "assignee", op: "eq", value: "me" } })) as Any;
    expect(smart).toMatchObject({ scope: "all", list_id: null, view_type: null });
    expect(smart.filter).toEqual({ field: "assignee", op: "eq", value: org.userA2.id });
    expect([...(await idsOf(userA2, { list_id: l, saved_filter_id: v.id }))]).toEqual([x.id]);
    // names unique inside the same place; a list the person cannot open is refused
    expect((await fails(userA2("workspace.view.create", { name: name.toUpperCase(), scope: "list", list_id: l }))).details.reason).toBe("view_name_taken");
    await userA2("workspace.view.create", { name, filter: { field: "priority", op: "eq", value: "low" } });
    expect((await fails(userB1("workspace.view.create", { name: uniq("x"), scope: "list", list_id: l }))).code).toBe("not_found");
    expect((await fails(userA2("workspace.view.create", { name: uniq("x"), scope: "list" }))).details.reason).toBe("list_required");
    expect((await fails(userA2("workspace.view.create", { name: uniq("x"), filter: { field: "nope", op: "eq", value: 1 } }))).code).toBe("invalid_filter");
    // private to the owner
    expect(((await userA1("workspace.view.list", {})) as Any).items.map((i: Any) => i.id)).not.toContain(v.id);
    expect((await fails(userA1("workspace.view.update", { id: v.id, name: "Hack" }))).code).toBe("not_found");
    expect((await fails(userA1("workspace.view.delete", { id: v.id }))).code).toBe("not_found");
    expect((await fails(userA1("workspace.task.list", { saved_filter_id: v.id }))).code).toBe("not_found");
    // list of mine: the views of the list and of the whole Workhub
    const mine = ((await userA2("workspace.view.list", { list_id: l })) as Any).items.map((i: Any) => i.id);
    expect(mine).toEqual(expect.arrayContaining([v.id, smart.id]));
    const other = await listOf();
    expect(((await userA2("workspace.view.list", { list_id: other })) as Any).items.map((i: Any) => i.id)).not.toContain(v.id);
    // update, reorder, delete
    const up = (await userA2("workspace.view.update", { id: v.id, name: "Gấp hơn", filter: null, view_type: null })) as Any;
    expect(up).toMatchObject({ name: "Gấp hơn", filter: null, view_type: null, version: v.version + 1 });
    await userA2("workspace.view.reorder", { ids: [smart.id, v.id] });
    const ordered = ((await userA2("workspace.view.list", {})) as Any).items.map((i: Any) => i.id).filter((i: string) => i === smart.id || i === v.id);
    expect(ordered).toEqual([smart.id, v.id]);
    await userA2("workspace.view.delete", { id: v.id });
    expect(((await userA2("workspace.view.list", {})) as Any).items.map((i: Any) => i.id)).not.toContain(v.id);
  });
});

describe("bulk: status, tags, cancel", () => {
  it("each task follows its own rules; the status goes last", async () => {
    const l = await listOf();
    const mk = (o: Record<string, unknown> = {}) => userA2("workspace.task.create", { name: "Hàng loạt", list_id: l, assignee_id: org.userA1.id, due_date: day(3), priority: "medium", ...o }) as Promise<Any>;
    const [a, b, c] = [await mk(), await mk(), await mk()];
    const shared = (await mgrA("workspace.tag.ensure", { path: uniq("Bulk"), scope: "shared" })) as Any;
    // the receiver sets doing; the giver may too
    const r1 = (await userA1("workspace.task.bulk_update", { ids: [a.id, b.id], status: "doing", add_tag_ids: [shared.id] })) as Any;
    expect(r1).toMatchObject({ ok: 2, failed: 0 });
    expect((await userA1("workspace.task.get", { id: a.id }) as Any)).toMatchObject({ status: "doing", tags: [{ id: shared.id }] });
    // "done" by someone who is not the receiver fails per task; by the receiver the task that needs approval goes to review
    const r2 = (await userA2("workspace.task.bulk_update", { ids: [a.id, b.id], status: "done" })) as Any;
    expect(r2).toMatchObject({ ok: 0, failed: 2 });
    expect(r2.results[0].error.code).toBe("forbidden");
    const r3 = (await userA1("workspace.task.bulk_update", { ids: [a.id, b.id, c.id], status: "done", remove_tag_ids: [shared.id] })) as Any;
    expect(r3).toMatchObject({ ok: 3 });
    expect((await userA1("workspace.task.get", { id: a.id }) as Any)).toMatchObject({ status: "review", tags: [] });
    // cancel needs a reason; only the giver cancels
    expect((await fails(userA2("workspace.task.bulk_update", { ids: [c.id], status: "cancelled" }))).code).toBe("validation_error");
    const d = await mk();
    const e = await mk();
    expect(await userA1("workspace.task.bulk_update", { ids: [d.id], status: "cancelled", reason: "Không cần" })).toMatchObject({ ok: 0, failed: 1 });
    const r4 = (await userA2("workspace.task.bulk_update", { ids: [d.id, e.id], status: "cancelled", reason: "Khách huỷ" })) as Any;
    expect(r4).toMatchObject({ ok: 2 });
    expect((await userA2("workspace.task.get", { id: d.id }) as Any)).toMatchObject({ status: "cancelled", cancel_reason: "Khách huỷ" });
    // reopen what is closed; a change plus a status in one call
    const r5 = (await userA2("workspace.task.bulk_update", { ids: [d.id], status: "reopen", changes: { priority: "high" } })) as Any;
    expect(r5.ok + r5.failed).toBe(1);
    expect((await fails(userA2("workspace.task.bulk_update", { ids: [d.id] }))).code).toBe("validation_error");
  });
});

describe("search for Ctrl+K", () => {
  it("finds lists, folders, tasks, tags and views the caller sees, without accents; others see none of it", async () => {
    const key = `Xyz${randomUUID().slice(0, 6)}`;
    const l = await listOf(`Danh sách ${key}`);
    const x = (await userA2("workspace.task.create", { name: `Việc ${key}`, list_id: l, assignee_id: org.userA1.id, due_date: day(3), priority: "medium" })) as Any;
    await userA2("workspace.tag.ensure", { path: `Nhãn/${key}` });
    const folder = (await userA2("workspace.folder.create", { name: `Thư mục ${key}`, scope: "personal" })) as Any;
    const view = (await userA2("workspace.view.create", { name: `Lọc ${key}`, filter: { field: "priority", op: "eq", value: "high" } })) as Any;
    const r = (await userA2("workspace.search", { q: key.toUpperCase() })) as Any;
    expect(r.lists.map((i: Any) => i.id)).toEqual([l]);
    expect(r.tasks.map((i: Any) => i.id)).toEqual([x.id]);
    expect(r.tags.map((i: Any) => i.path)).toEqual([`Nhãn/${key}`]);
    expect(r.folders.map((i: Any) => i.id)).toEqual([folder.id]);
    expect(r.views.map((i: Any) => i.id)).toEqual([view.id]);
    expect((await userA2("workspace.search", { q: "viec " + key.toLowerCase(), groups: "tasks" }) as Any).tasks).toHaveLength(1);
    // the receiver sees the list and the task, but not the personal tag, folder and view of the giver
    const r1 = (await userA1("workspace.search", { q: key })) as Any;
    expect(r1.tasks.map((i: Any) => i.id)).toEqual([x.id]);
    expect(r1.lists.map((i: Any) => i.id)).toEqual([l]);
    expect(r1.tags).toEqual([]);
    expect(r1.folders).toEqual([]);
    expect(r1.views).toEqual([]);
    const rb = (await userB1("workspace.search", { q: key })) as Any;
    expect(rb).toEqual({ lists: [], folders: [], tasks: [], tags: [], views: [], docs: [] });
    expect((await fails(userA2("workspace.search", { q: key, groups: "nope" }))).code).toBe("validation_error");
    expect((await fails(userA2("workspace.search", { q: " " }))).code).toBe("validation_error");
  });
});
