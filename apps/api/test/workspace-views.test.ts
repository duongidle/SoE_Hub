import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, fails } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { makeList } from "./workspace-helpers";

/** Stage 10K-A: dependencies, Gantt data, Eisenhower matrix, bulk update (design module10 9.2, 9.4, 12.1). Invented data only. Tree A: MgrA > LeaderA > UserA1; UserA2 under MgrA. */
let t: TestApp;
let org: Org;
let mgrA: ReturnType<typeof as>;
let userA1: ReturnType<typeof as>;
let userA2: ReturnType<typeof as>;
let userB1: ReturnType<typeof as>;
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  mgrA = as(t, org.mgrA.id);
  userA1 = as(t, org.userA1.id);
  userA2 = as(t, org.userA2.id);
  userB1 = as(t, org.userB1.id);
});
afterAll(async () => {
  await t.close();
});

const day = (n: number) => new Date(Date.now() + 7 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const at = (n: number, h = 9) => new Date(`${day(n)}T${String(h).padStart(2, "0")}:00:00+07:00`).toISOString();
let seq = 0;
async function listWith(opts: { seeOthersOff?: boolean } = {}): Promise<string> {
  return makeList(t, {
    ownerId: org.userA2.id,
    treeId: org.mgrA.id,
    name: `List 10K ${Date.now().toString(36)}${++seq}`,
    members: [{ userId: org.userA2.id, role: "manager" }, { userId: org.userA1.id, role: "member" }],
    ...(opts.seeOthersOff ? { seeOthersOff: ["member" as const] } : {}),
  });
}
const mk = (who: typeof userA2, listId: string, o: Record<string, unknown> = {}): Promise<Any> => who("workspace.task.create", { name: "Việc 10K", list_id: listId, assignee_id: org.userA1.id, due_date: day(5), priority: "medium", ...o });
const get = (who: typeof userA2, id: string): Promise<Any> => who("workspace.task.get", { id });

describe("dependencies", () => {
  it("adds, is idempotent, forbids a cycle, a self link and another place", async () => {
    const l = await listWith();
    const a = await mk(userA2, l, { name: "A", due_date: day(5) });
    const b = await mk(userA2, l, { name: "B", due_date: day(8) });
    const c = await mk(userA2, l, { name: "C", due_date: day(9) });
    const r = await userA2("workspace.task.dep.add", { before_id: a.id, after_id: b.id });
    expect(r).toMatchObject({ before_id: a.id, after_id: b.id });
    await userA2("workspace.task.dep.add", { before_id: a.id, after_id: b.id });
    await userA2("workspace.task.dep.add", { before_id: b.id, after_id: c.id });
    expect((await fails(userA2("workspace.task.dep.add", { before_id: c.id, after_id: a.id }))).details.reason).toBe("dep_cycle");
    expect((await fails(userA2("workspace.task.dep.add", { before_id: b.id, after_id: a.id }))).details.reason).toBe("dep_cycle");
    expect((await fails(userA2("workspace.task.dep.add", { before_id: a.id, after_id: a.id }))).details.reason).toBe("dep_self");
    const other = await mk(userA2, await listWith(), { name: "Khác list" });
    expect((await fails(userA2("workspace.task.dep.add", { before_id: a.id, after_id: other.id }))).details.reason).toBe("dep_place");
    const d = (await get(userA2, b.id)).deps;
    expect(d.before.map((x: Any) => x.task_id)).toEqual([a.id]);
    expect(d.after.map((x: Any) => x.task_id)).toEqual([c.id]);
    // The same link twice left one row.
    expect((await t.c.db.db.execute(sql`select count(*)::int as n from ws_task_deps /*scope:system*/ where before_id = ${a.id}::uuid and after_id = ${b.id}::uuid`)).rows[0]).toMatchObject({ n: 1 });
    await userA2("workspace.task.dep.remove", { before_id: a.id, after_id: b.id });
    expect((await fails(userA2("workspace.task.dep.remove", { before_id: a.id, after_id: b.id }))).code).toBe("not_found");
    expect((await get(userA2, b.id)).deps.before).toEqual([]);
  });

  it("needs the right to edit both tasks: the receiver may not, the list manager and the tree Manager may", async () => {
    const l = await listWith();
    const a = await mk(userA2, l, { name: "A" });
    const b = await mk(userA2, l, { name: "B" });
    expect((await fails(userA1("workspace.task.dep.add", { before_id: a.id, after_id: b.id }))).code).toBe("forbidden");
    await mgrA("workspace.task.dep.add", { before_id: a.id, after_id: b.id });
    expect((await fails(userA1("workspace.task.dep.remove", { before_id: a.id, after_id: b.id }))).code).toBe("forbidden");
    // A person outside the tree sees neither task.
    expect((await fails(userB1("workspace.task.dep.add", { before_id: a.id, after_id: b.id }))).code).toBe("not_found");
  });

  it("warns (without blocking) when the later task starts before the earlier ends, and the warning follows the dates", async () => {
    const l = await listWith();
    const a = await mk(userA2, l, { name: "Trước", due_date: day(6) });
    const b = await mk(userA2, l, { name: "Sau", due_date: day(9), plan_start: at(2), plan_end: at(3) });
    const r = await userA2("workspace.task.dep.add", { before_id: a.id, after_id: b.id });
    expect(r.warning).toMatchObject({ code: "starts_before_predecessor_ends" });
    expect(new Date(r.warning.predecessor_at).getTime()).toBeGreaterThan(new Date(r.warning.successor_at).getTime());
    expect((await get(userA2, b.id)).deps.before[0].warning).not.toBeNull();
    expect((await get(userA2, a.id)).deps.after[0].warning).not.toBeNull();
    const g = await userA2("workspace.list.gantt", { id: l });
    expect(g.deps).toHaveLength(1);
    expect(g.deps[0].warning).not.toBeNull();
    // Move the later task after the end of the earlier one: no warning.
    await userA2("workspace.task.update", { id: b.id, version: b.version, plan_start: at(7), plan_end: at(8) });
    expect((await get(userA2, b.id)).deps.before[0].warning).toBeNull();
    // An earlier task with no end at all never warns.
    const free = await mk(userA2, l, { name: "Không hạn", due_date: null, priority: null, assignee_id: org.userA2.id });
    const early = await mk(userA2, l, { name: "Sớm", due_date: day(9), plan_start: at(0), plan_end: at(1) });
    const r2 = await userA2("workspace.task.dep.add", { before_id: free.id, after_id: early.id });
    expect(r2.warning).toBeNull();
  });

  it("kinds: finish-to-start by default, start-to-start and finish-to-finish; naming the pair again changes its kind; each kind warns on its own dates; Gantt returns the kind", async () => {
    const l = await listWith();
    // Trước: Lịch làm day 2..day 5. Sau: Lịch làm day 3..day 4 (starts after Trước starts, before Trước ends, ends before Trước ends).
    const a = await mk(userA2, l, { name: "Trước", due_date: day(6), plan_start: at(2), plan_end: at(5) });
    const b = await mk(userA2, l, { name: "Sau", due_date: day(9), plan_start: at(3), plan_end: at(4) });
    const fs = await userA2("workspace.task.dep.add", { before_id: a.id, after_id: b.id });
    expect(fs).toMatchObject({ kind: "fs", warning: { code: "starts_before_predecessor_ends", predecessor_at: at(5), successor_at: at(3) } });
    const ss = await userA2("workspace.task.dep.add", { before_id: a.id, after_id: b.id, kind: "ss" });
    expect(ss).toMatchObject({ kind: "ss", warning: null });
    expect((await t.c.db.db.execute(sql`select kind from ws_task_deps /*scope:system*/ where before_id = ${a.id}::uuid and after_id = ${b.id}::uuid`)).rows).toEqual([{ kind: "ss" }]);
    const ff = await userA2("workspace.task.dep.add", { before_id: a.id, after_id: b.id, kind: "ff" });
    expect(ff).toMatchObject({ kind: "ff", warning: { code: "ends_before_predecessor_ends", predecessor_at: at(5), successor_at: at(4) } });
    expect((await get(userA2, b.id)).deps.before[0]).toMatchObject({ task_id: a.id, kind: "ff", warning: { code: "ends_before_predecessor_ends" } });
    let g = await userA2("workspace.list.gantt", { id: l });
    expect(g.deps).toEqual([expect.objectContaining({ before_id: a.id, after_id: b.id, kind: "ff" })]);
    // Start-to-start warns when the later task starts first.
    await userA2("workspace.task.update", { id: b.id, version: b.version, plan_start: at(1), plan_end: at(6) });
    const ss2 = await userA2("workspace.task.dep.add", { before_id: a.id, after_id: b.id, kind: "ss" });
    expect(ss2.warning).toMatchObject({ code: "starts_before_predecessor_starts", predecessor_at: at(2), successor_at: at(1) });
    g = await userA2("workspace.list.gantt", { id: l });
    expect(g.deps[0]).toMatchObject({ kind: "ss", warning: { code: "starts_before_predecessor_starts" } });
    // Naming a linked pair again without a kind keeps its kind (the menu "Nối phụ thuộc với…" never resets an ss pair to fs).
    expect(await userA2("workspace.task.dep.add", { before_id: a.id, after_id: b.id })).toMatchObject({ kind: "ss" });
    expect((await userA2("workspace.list.gantt", { id: l })).deps[0]).toMatchObject({ kind: "ss" });
    // Finish-to-finish with a later task that has no end gives no warning; a changed kind still refuses a cycle.
    const open = await mk(userA2, l, { name: "Không hạn", due_date: null, priority: null, assignee_id: org.userA2.id });
    expect((await userA2("workspace.task.dep.add", { before_id: a.id, after_id: open.id, kind: "ff" })).warning).toBeNull();
    expect((await fails(userA2("workspace.task.dep.add", { before_id: b.id, after_id: a.id, kind: "ss" }))).details.reason).toBe("dep_cycle");
    expect((await fails(userA2("workspace.task.dep.add", { before_id: a.id, after_id: b.id, kind: "xx" }))).code).toBe("validation_error");
  });

  it("hides a dependency from someone who does not see one of its ends", async () => {
    const l = await listWith({ seeOthersOff: true });
    const mine = await mk(userA2, l, { name: "Của A1", assignee_id: org.userA1.id });
    const theirs = await mk(userA2, l, { name: "Của A2", assignee_id: org.userA2.id });
    await userA2("workspace.task.dep.add", { before_id: mine.id, after_id: theirs.id });
    expect((await get(userA2, mine.id)).deps.after.map((x: Any) => x.task_id)).toEqual([theirs.id]);
    const seen = await get(userA1, mine.id);
    expect(seen.deps).toEqual({ before: [], after: [] });
    const g = await userA1("workspace.list.gantt", { id: l });
    expect(g.tasks.map((x: Any) => x.id)).toEqual([mine.id]);
    expect(g.deps).toEqual([]);
    expect((await mgrA("workspace.list.gantt", { id: l })).deps).toHaveLength(1);
  });
});

describe("gantt", () => {
  it("bars, group summary bars and group deadlines", async () => {
    const l = await listWith();
    const s1 = await userA2("workspace.section.create", { id: l, name: "Chuẩn bị", due_date: day(12) });
    const s2 = await userA2("workspace.section.create", { id: l, name: "Trống" });
    const a = await mk(userA2, l, { name: "A", section_id: s1.id, plan_start: at(1), plan_end: at(3), due_date: day(4) });
    const b = await mk(userA2, l, { name: "B", section_id: s1.id, plan_start: at(5), plan_end: at(7), due_date: day(8) });
    const c = await mk(userA2, l, { name: "C", due_date: day(6) });
    const none = await mk(userA2, l, { name: "Không hạn", due_date: null, priority: null, assignee_id: org.userA2.id });
    const g = await userA2("workspace.list.gantt", { id: l });
    const bar = (id: string) => g.tasks.find((x: Any) => x.id === id);
    expect(bar(a.id)).toMatchObject({ planned: true, bar_start: at(1), bar_end: at(3) });
    expect(bar(c.id).planned).toBe(false);
    expect(new Date(bar(c.id).bar_end).getTime()).toBe(new Date(`${day(7)}T00:00:00+07:00`).getTime());
    expect(bar(none.id).bar_end).toBeNull();
    const grp = (id: string | null) => g.groups.find((x: Any) => x.section_id === id);
    expect(grp(s1.id)).toMatchObject({ name: "Chuẩn bị", due_date: day(12), task_count: 2, bar_start: at(1), bar_end: at(7) });
    expect(grp(s2.id)).toMatchObject({ task_count: 0, bar_start: null, bar_end: null });
    expect(grp(null)).toMatchObject({ task_count: 2 });
    expect(g.truncated).toBe(false);
    expect(b.id).toBeTruthy();
    // A closed task is not in the default answer.
    await userA2("workspace.task.cancel", { id: a.id, reason: "Không làm nữa" });
    expect((await userA2("workspace.list.gantt", { id: l })).tasks.map((x: Any) => x.id)).not.toContain(a.id);
    expect((await userA2("workspace.list.gantt", { id: l, status: "all" })).tasks.map((x: Any) => x.id)).toContain(a.id);
  });

  it("a list the caller cannot open is not found", async () => {
    const l = await listWith();
    expect((await fails(userB1("workspace.list.gantt", { id: l }))).code).toBe("not_found");
    expect((await fails(userB1("workspace.list.matrix", { id: l }))).code).toBe("not_found");
  });
});

describe("matrix", () => {
  it("important = high priority, urgent = deadline within 2 days (overdue too); the own placement is per person", async () => {
    const l = await listWith();
    const q1 = await mk(userA2, l, { name: "q1", priority: "high", due_date: day(1) });
    const q2 = await mk(userA2, l, { name: "q2", priority: "high", due_date: day(10) });
    const q3 = await mk(userA2, l, { name: "q3", priority: "low", due_date: day(2) });
    const q4 = await mk(userA2, l, { name: "q4", priority: "medium", due_date: day(3) });
    const q4b = await mk(userA2, l, { name: "q4b", priority: null, due_date: null, assignee_id: org.userA2.id });
    const cell = async (who: typeof userA2, id: string) => (await who("workspace.list.matrix", { id: l })).tasks.find((x: Any) => x.id === id);
    expect(await cell(userA2, q1.id)).toMatchObject({ cell: "q1", important: true, urgent: true, overridden: false });
    expect((await cell(userA2, q2.id)).cell).toBe("q2");
    expect((await cell(userA2, q3.id)).cell).toBe("q3");
    expect((await cell(userA2, q4.id)).cell).toBe("q4");
    expect((await cell(userA2, q4b.id)).cell).toBe("q4");
    // The receiver cannot change the deadline: drags along "Gấp" and only his own cell moves.
    await userA1("workspace.task.matrix.set", { id: q2.id, urgent: true });
    await userA1("workspace.task.matrix.set", { id: q1.id, urgent: false });
    expect(await cell(userA1, q2.id)).toMatchObject({ cell: "q1", urgent: true, overridden: true });
    expect(await cell(userA1, q1.id)).toMatchObject({ cell: "q2", urgent: false, overridden: true });
    expect((await cell(userA2, q2.id)).cell).toBe("q2");
    expect((await cell(userA2, q1.id)).cell).toBe("q1");
    expect((await get(userA2, q1.id)).due_date).toBe(day(1));
    await userA1("workspace.task.matrix.clear", { id: q2.id });
    expect(await cell(userA1, q2.id)).toMatchObject({ cell: "q2", overridden: false });
    await userA1("workspace.task.matrix.clear", { id: q2.id });
    // A person who does not see the task cannot place it, and learns nothing.
    expect((await fails(userB1("workspace.task.matrix.set", { id: q1.id, urgent: true }))).code).toBe("not_found");
  });
});

describe("bulk update", () => {
  it("checks each task alone and reports ok or the error for each", async () => {
    const l = await listWith();
    const a = await mk(userA2, l, { name: "a" });
    const b = await mk(userA2, l, { name: "b" });
    const ghost = randomUUID();
    const r = await userA2("workspace.task.bulk_update", { ids: [a.id, ghost, b.id], changes: { priority: "high", due_date: day(20) } });
    expect(r.ok).toBe(2);
    expect(r.failed).toBe(1);
    expect(r.results.find((x: Any) => x.id === ghost)).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(r.results.find((x: Any) => x.id === a.id)).toMatchObject({ ok: true, error: null });
    expect(await get(userA2, a.id)).toMatchObject({ priority: "high", due_date: day(20) });
    expect(await get(userA2, b.id)).toMatchObject({ priority: "high", due_date: day(20) });
    // The receiver changes the priority but not the deadline: the rule of the single update applies to every task, and a failure rolls back that task only.
    const p = await userA1("workspace.task.bulk_update", { ids: [a.id, b.id], changes: { priority: "low" } });
    expect(p.ok).toBe(2);
    expect((await get(userA1, a.id)).priority).toBe("low");
    const d = await userA1("workspace.task.bulk_update", { ids: [a.id, b.id], changes: { priority: "medium", due_date: day(30) } });
    expect(d.ok).toBe(0);
    expect(d.results[0].error).toMatchObject({ code: "forbidden", reason: "field_forbidden" });
    expect(await get(userA1, a.id)).toMatchObject({ priority: "low", due_date: day(20) });
    // One list the caller manages and one task of the receiver in a list they do not manage: mixed.
    const other = await mk(userA2, await listWith(), { name: "khác", assignee_id: org.userA2.id });
    const mixed = await userA2("workspace.task.bulk_update", { ids: [a.id, other.id], changes: { estimate_min: 30 } });
    expect(mixed.ok).toBe(2);
  });

  it("sets one custom field on many tasks, rejects empty and oversized requests", async () => {
    const l = await listWith();
    const a = await mk(userA2, l, { name: "a" });
    const b = await mk(userA2, l, { name: "b" });
    await userA2("workspace.field.create", { list_id: l, region: "description", type: "text", name: "Ghi chú nhanh" });
    const r = await userA2("workspace.task.bulk_update", { ids: [a.id, b.id], field_values: { "Ghi chú nhanh": "đã gọi" } });
    expect(r.ok).toBe(2);
    for (const id of [a.id, b.id]) expect((await get(userA2, id)).fields.find((f: Any) => f.name === "Ghi chú nhanh")?.value).toBe("đã gọi");
    expect((await fails(userA2("workspace.task.bulk_update", { ids: [a.id] }))).code).toBe("validation_error");
    expect((await fails(userA2("workspace.task.bulk_update", { ids: [a.id], changes: {} }))).code).toBe("validation_error");
    expect((await fails(userA2("workspace.task.bulk_update", { ids: Array.from({ length: 201 }, () => randomUUID()), changes: { priority: "low" } }))).code).toBe("validation_error");
    expect((await fails(userA2("workspace.task.bulk_update", { ids: [a.id], changes: { name: "x" } }))).code).toBe("validation_error");
  });

  it("list default_view accepts table, gantt and matrix", async () => {
    const l = await userA2("workspace.list.create", { name: `Dạng xem ${Date.now().toString(36)}`, default_view: "gantt" });
    expect(l.default_view).toBe("gantt");
    for (const v of ["table", "matrix"]) expect((await userA2("workspace.list.update", { id: l.id, version: (await userA2("workspace.list.get", { id: l.id })).version, default_view: v })).default_view).toBe(v);
  });
  it("the Lịch view is gone (18/12): an old \"calendar\" input is written as gantt, and the data migration turns old rows into gantt", async () => {
    const l = await userA2("workspace.list.create", { name: `Dạng xem cũ ${Date.now().toString(36)}`, default_view: "calendar" });
    expect(l.default_view).toBe("gantt");
    const t2 = await userA2("workspace.list.update", { id: l.id, version: (await userA2("workspace.list.get", { id: l.id })).version, default_view: "table" });
    const back = await userA2("workspace.list.update", { id: l.id, version: t2.version, default_view: "calendar" });
    expect(back.default_view).toBe("gantt");
    const v = await userA2("workspace.view.create", { name: `Xem cũ ${Date.now().toString(36)}`, scope: "list", list_id: l.id, view_type: "calendar" });
    expect(v.view_type).toBe("gantt");
    // old rows: the migration (UPDATE only) turns them into gantt
    const db = t.c.db.db;
    await db.execute(sql`UPDATE ws_lists SET default_view = 'calendar' /*scope:system*/ WHERE id = ${l.id}::uuid`);
    await db.execute(sql`UPDATE ws_saved_views SET view_type = 'calendar' /*scope:system*/ WHERE id = ${v.id}::uuid`);
    const file = readFileSync(new URL("../../../packages/db/drizzle/0080_workhub_calendar_view_to_gantt.sql", import.meta.url), "utf8");
    for (const stmt of file.split("--> statement-breakpoint")) await db.execute(sql.raw(stmt.replace(/^--.*$/gm, "").trim().replace(" WHERE ", " /*scope:system*/ WHERE ")));
    expect(((await db.execute(sql`SELECT default_view FROM ws_lists /*scope:system*/ WHERE id = ${l.id}::uuid`)).rows[0] as { default_view: string }).default_view).toBe("gantt");
    expect(((await db.execute(sql`SELECT view_type FROM ws_saved_views /*scope:system*/ WHERE id = ${v.id}::uuid`)).rows[0] as { view_type: string }).view_type).toBe("gantt");
  });
});

describe("my matrix (Việc của tôi)", () => {
  const ids = (xs: Any[]) => xs.map((x) => x.id).sort();
  it("is the task set of Việc của tôi with the same filters, with list names, own cells and the right to change the priority", async () => {
    const l = await listWith();
    const a = await mk(userA2, l, { name: "my-a", priority: "high", due_date: day(1) });
    const b = await mk(userA2, l, { name: "my-b", priority: "low", due_date: day(9) });
    const free = await userA1("workspace.task.create", { name: "my-free", assignee_id: org.userA1.id, due_date: day(1) });
    const other = await mk(userA2, l, { name: "my-other", assignee_id: org.userA2.id });
    const closed = await mk(userA2, l, { name: "my-closed" });
    await userA1("workspace.task.status.set", { id: closed.id, status: "done", version: closed.version }).catch(() => undefined);
    const m = await userA1("workspace.task.my_matrix", {});
    const listed = await userA1("workspace.task.list", { assignee_id: org.userA1.id, status: "open", limit: 200 });
    // The same tasks as the screen (nothing of another person, nothing closed), and the cell of each.
    expect(ids(m.tasks.filter((x: Any) => x.assignee_id === org.userA1.id))).toEqual(ids(listed.items));
    expect(m.tasks.map((x: Any) => x.id)).not.toContain(other.id);
    expect(m.truncated).toBe(false);
    const by = (id: string) => m.tasks.find((x: Any) => x.id === id);
    expect(by(a.id)).toMatchObject({ cell: "q1", list_id: l, can_priority: true, assigner_id: org.userA2.id });
    expect(by(a.id).list_name).toContain("List 10K");
    expect(by(b.id).cell).toBe("q4");
    expect(by(free.id)).toMatchObject({ list_id: null, list_name: null, can_priority: true });
    // The own cell is the caller's alone and is read here as in the matrix of a list.
    await userA1("workspace.task.matrix.set", { id: b.id, urgent: true });
    expect((await userA1("workspace.task.my_matrix", {})).tasks.find((x: Any) => x.id === b.id)).toMatchObject({ cell: "q3", overridden: true });
    expect((await userA2("workspace.list.matrix", { id: l })).tasks.find((x: Any) => x.id === b.id).cell).toBe("q4");
  });

  it("the filters of the screen narrow it: priority and name (filter), status", async () => {
    const l = await listWith();
    const hi = await mk(userA2, l, { name: "lọc-cao", priority: "high" });
    const lo = await mk(userA2, l, { name: "lọc-thấp", priority: "low" });
    const f = await userA1("workspace.task.my_matrix", { filter: JSON.stringify({ field: "priority", op: "eq", value: "high" }) });
    expect(f.tasks.map((x: Any) => x.id)).toContain(hi.id);
    expect(f.tasks.map((x: Any) => x.id)).not.toContain(lo.id);
    const n = await userA1("workspace.task.my_matrix", { filter: JSON.stringify({ field: "name", op: "contains", value: "lọc-thấp" }) });
    expect(ids(n.tasks)).toEqual([lo.id]);
    expect((await userA1("workspace.task.my_matrix", { status: "closed" })).tasks.map((x: Any) => x.id)).not.toContain(hi.id);
  });

  it("a private task of someone else, or a task the caller does not see, never shows; the person who only approves cannot change the priority", async () => {
    const priv = await userA2("workspace.task.create", { name: "riêng tư của A2", assignee_id: org.userA2.id, is_private: true });
    expect((await userA1("workspace.task.my_matrix", {})).tasks.map((x: Any) => x.id)).not.toContain(priv.id);
    expect((await userB1("workspace.task.my_matrix", {})).tasks.map((x: Any) => x.id)).not.toContain(priv.id);
    const l = await listWith();
    const w = await mk(userA2, l, { name: "chờ A1 duyệt", assignee_id: org.userA2.id });
    await t.c.db.db.execute(sql`UPDATE ws_tasks SET status = 'review', current_approver_id = ${org.userA1.id}::uuid /*scope:system*/ WHERE id = ${w.id}::uuid`);
    const x = (await userA1("workspace.task.my_matrix", {})).tasks.find((y: Any) => y.id === w.id);
    expect(x).toBeDefined();
    // A1 is a member of the list but not the receiver or giver of this task: updateTask refuses the priority too (one rule).
    expect(x.can_priority).toBe(false);
    const fresh = await get(userA1, w.id);
    expect((await fails(userA1("workspace.task.update", { id: w.id, version: fresh.version, priority: "high" }))).code).toBe("forbidden");
    // Its giver and receiver can.
    expect((await userA2("workspace.task.my_matrix", {})).tasks.find((y: Any) => y.id === w.id).can_priority).toBe(true);
  });

  it("stops at the limit and says so (truncated)", async () => {
    const l = await listWith();
    const base = await mk(userA2, l, { name: "gốc-giới-hạn" });
    const cols = (await t.c.db.db.execute(sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'ws_tasks' AND column_name NOT IN ('id', 'generated_tsv', 'name_tsv') AND is_generated = 'NEVER' ORDER BY ordinal_position`)).rows.map((x) => (x as { column_name: string }).column_name);
    const list = sql.join(cols.map((c) => sql.identifier(c)), sql`, `);
    await t.c.db.db.execute(sql`INSERT INTO ws_tasks (id, ${list}) SELECT gen_random_uuid(), ${list} FROM ws_tasks /*scope:system*/, generate_series(1, 2001) WHERE id = ${base.id}::uuid`);
    const m = await userA1("workspace.task.my_matrix", {});
    expect(m.truncated).toBe(true);
    expect(m.tasks).toHaveLength(2000);
    await t.c.db.db.execute(sql`UPDATE ws_tasks SET deleted_at = now() /*scope:system*/ WHERE list_id = ${l}::uuid`);
  });

  it("a list matrix says the same about the priority", async () => {
    const l = await listWith();
    const a = await mk(userA2, l, { name: "can-prio" });
    const mat = await userA1("workspace.list.matrix", { id: l });
    expect(mat.tasks.find((x: Any) => x.id === a.id)).toMatchObject({ can_priority: true, assigner_id: org.userA2.id, list_id: l });
  });
});
