import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { as, drainOutbox, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { fillToken, resetSpamState } from "../src/modules/form";
import { makeApp, type TestApp } from "./helpers";
import { overflowName, renderTaskName } from "../src/modules/workspace/form-tasks";

/** Stage 10R-A: "Mỗi phiếu gửi tạo một việc" (design module10 5.3): one task per response, idempotent, a cap a day with one gathering task, never a failed submit. Invented data only. */
let t: TestApp;
let org: Org;
let a: ReturnType<typeof as>;
let b: ReturnType<typeof as>;
beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.leaderA]) await unlimit(t, p.id);
  a = as(t, org.userA1.id);
  b = as(t, org.userA2.id);
});
afterAll(async () => {
  await t.close();
});
const db = () => t.c.db.db;
const q = (id: string, label: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input: "text", label, ...extra });
const cfgOf = (blocks: unknown[]) => ({ schema: "soe-form/1", title: "Form", description: "", appearance: {}, blocks });

/** An internal form open to every account, with two text questions. */
async function setup(tasks: Record<string, unknown> | null, access = "all_accounts") {
  const dh = await a("datahub.datahub.create", { name: `DH ${randomUUID().slice(0, 8)}` });
  const f = await a("form.form.create", { name: `Phiếu ${randomUUID().slice(0, 6)}`, datahub_id: dh.id });
  await a("form.form.save_draft", { form_id: f.id, config: cfgOf([q("k", "Tên khách", { required: true }), q("n", "Nhu cầu")]) });
  await a("form.question.create_columns", { form_id: f.id });
  await a("form.form.publish", { form_id: f.id });
  await a("form.form.update", { form_id: f.id, access, ...(tasks ? { options: { tasks } } : {}) });
  return f as { id: string; code: string; name: string };
}
const send = (who: typeof a, code: string, answers: Record<string, unknown>, attempt = randomUUID()) => who("form.response.submit", { code, answers, attempt_id: attempt });
const sendPublic = (code: string, answers: Record<string, unknown>) =>
  t.c.executor.execute("form.public.submit", { code, answers, attempt_id: randomUUID(), fill_token: fillToken(t.c.config.AUTH_SECRET, code, Date.now() - 10_000) }, { actor: null, requestId: randomUUID(), client: { via: "web", ip: "10.1.1.1", userAgent: "vitest" } });
const tasksOf = async (formId: string) =>
  (await db().execute(sql`SELECT t.id, t.name, t.assignee_id, t.assigner_id, t.row_id, t.list_id, t.source_module FROM ws_form_tasks f JOIN ws_tasks t ON t.id = f.task_id /*scope:system*/ WHERE f.form_id = ${formId}::uuid ORDER BY t.created_at, t.id`)).rows as {
    id: string; name: string; assignee_id: string; assigner_id: string; row_id: string | null; list_id: string | null; source_module: string;
  }[];

describe("the name of the task", () => {
  it("fills {Tên ô} from the answers, ignores case, drops an unknown or empty one, never gives an empty name", () => {
    const v = [{ label: "Tên khách", value: "Công ty Alpha" }, { label: "Nhu cầu", value: "" }];
    expect(renderTaskName("Phiếu mới: {tên KHÁCH}", v, "Form X")).toBe("Phiếu mới: Công ty Alpha");
    expect(renderTaskName("{Không có} - {Tên khách}", v, "Form X")).toBe("- Công ty Alpha");
    expect(renderTaskName("{Nhu cầu}", v, "Form X")).toBe("Phiếu mới: Form X");
    expect(renderTaskName(undefined, v, "Form X")).toBe("Phiếu mới: Công ty Alpha");
    expect(renderTaskName("x".repeat(300), v, "F")).toHaveLength(200);
    expect(overflowName(7, "Form X")).toBe("7 phiếu mới: Form X");
  });
});

describe("one task per response", () => {
  it("makes the task given by the owner, attached to the response row, named from the template; a replay makes nothing; off by default", async () => {
    const f = await setup({ enabled: true, assignee_id: org.leaderA.id, name_template: "Phiếu mới: {Tên khách}" });
    const r = await send(b, f.code, { k: "Công ty Alpha", n: "Cần báo giá" });
    const [task] = await tasksOf(f.id);
    expect(task).toMatchObject({ name: "Phiếu mới: Công ty Alpha", assignee_id: org.leaderA.id, assigner_id: org.userA1.id, row_id: r.row_id, source_module: "form" });
    // the same attempt again: the response is replayed, the task is not made twice
    const attempt = randomUUID();
    await send(b, f.code, { k: "Công ty Beta" }, attempt);
    await send(b, f.code, { k: "Công ty Beta" }, attempt);
    expect(await tasksOf(f.id)).toHaveLength(2);
    expect(Number((await db().execute(sql`SELECT count(*)::int AS n FROM ws_form_tasks /*scope:system*/ WHERE form_id = ${f.id}::uuid`)).rows[0]!.n)).toBe(2);
    // a form that never turned it on
    const off = await setup(null);
    await send(b, off.code, { k: "Công ty Gamma" });
    expect(await tasksOf(off.id)).toHaveLength(0);
  });

  it("a public form makes tasks too", async () => {
    resetSpamState();
    const f = await setup({ enabled: true, assignee_id: org.userA1.id }, "public");
    await sendPublic(f.code, { k: "Khách lẻ" });
    expect((await tasksOf(f.id)).map((x) => x.name)).toEqual(["Phiếu mới: Khách lẻ"]);
  });
});

describe("the cap of a day", () => {
  it("the phiếu over the cap are gathered into one task whose number goes up; every response is still saved", async () => {
    const f = await setup({ enabled: true, assignee_id: org.leaderA.id, daily_cap: 2 });
    for (const n of ["A", "B", "C", "D"]) await send(b, f.code, { k: "Khách " + n });
    const names = (await tasksOf(f.id)).map((x) => x.name);
    expect(names.filter((n) => n.startsWith("Phiếu mới"))).toEqual(["Phiếu mới: Khách A", "Phiếu mới: Khách B"]);
    const gathered = [...new Set(names.filter((n) => n.includes("phiếu mới:") && !n.startsWith("Phiếu")))];
    expect(gathered).toEqual([overflowName(2, f.name)]);
    expect(Number((await db().execute(sql`SELECT count(*)::int AS n FROM form_responses /*scope:system*/ WHERE form_id = ${f.id}::uuid`)).rows[0]!.n)).toBe(4);
    const day = (await db().execute(sql`SELECT created, overflow FROM ws_form_task_days /*scope:system*/ WHERE form_id = ${f.id}::uuid`)).rows[0] as { created: number; overflow: number };
    expect(day).toEqual({ created: 2, overflow: 2 });
    // a closed gathering task starts a fresh one and the count goes on
    const g = (await tasksOf(f.id)).find((x) => x.name === overflowName(2, f.name))!;
    await db().execute(sql`UPDATE ws_tasks SET status = 'done' /*scope:system*/ WHERE id = ${g.id}::uuid`);
    await send(b, f.code, { k: "Khách E" });
    expect((await tasksOf(f.id)).map((x) => x.name)).toContain(overflowName(3, f.name));
  });
});

describe("never a failed submit", () => {
  it("when the task cannot be made the response is saved, nothing half-made is left, and the owner is told", async () => {
    // the assignee is of another tree: the owner cannot give work there
    const f = await setup({ enabled: true, assignee_id: org.userB1.id });
    const r = await send(b, f.code, { k: "Công ty Lỗi" });
    expect(r.row_id).toBeTruthy();
    expect(await tasksOf(f.id)).toHaveLength(0);
    expect(Number((await db().execute(sql`SELECT count(*)::int AS n FROM ws_form_tasks /*scope:system*/ WHERE form_id = ${f.id}::uuid`)).rows[0]!.n)).toBe(0);
    await drainOutbox(t);
    const n = (await db().execute(sql`/*scope:system*/ SELECT title, body FROM notifications WHERE user_id = ${org.userA1.id}::uuid AND type = 'form.task.failed' AND data->>'form_id' = ${f.id}`)).rows as { title: string; body: string }[];
    expect(n).toHaveLength(1);
    expect(n[0]!.body).toContain(f.name);
  });

  it("the setting is checked when the owner saves it", async () => {
    const f = await setup(null);
    await expect(a("form.form.update", { form_id: f.id, options: { tasks: { enabled: true, assignee_id: randomUUID() } } })).rejects.toMatchObject({ details: { reason: "task_assignee_invalid" } });
    await expect(a("form.form.update", { form_id: f.id, options: { tasks: { enabled: true, assignee_id: org.userA1.id, list_id: randomUUID() } } })).rejects.toMatchObject({ details: { reason: "task_list_invalid" } });
  });
});
