import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, drainOutbox, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { idToPath } from "@soe/shared";
import { resetSpamState } from "../src/modules/form";
import { formResponseWatchSubscriber, runResponseWatchFlush } from "../src/modules/form/watch";

let t: TestApp;
let org: Org;
let a: ReturnType<typeof as>; // the owner
let e: ReturnType<typeof as>; // a co-organiser
let u: ReturnType<typeof as>; // fills the form
let x: ReturnType<typeof as>; // sees nothing of the form
beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const id of [org.userA1.id, org.userA2.id, org.leaderA.id]) await unlimit(t, id);
  a = as(t, org.userA1.id, "web");
  e = as(t, org.leaderA.id, "web");
  u = as(t, org.userA2.id, "web");
  x = as(t, org.userB1.id, "web");
});
afterAll(async () => {
  await t.close();
});
beforeEach(() => resetSpamState());

const db = () => t.c.db.db;
const notices = async (who: typeof a, formId: string) => ((await who("notification.list", { limit: 100 })).items as { type: string; title: string; body: string; link: string | null; data: { form_id?: string } }[]).filter((n) => n.type === "form.response.new" && n.data.form_id === formId);
const submit = (code: string, text = "Trả lời bí mật", who = u) => who("form.response.submit", { code, answers: { n: text }, attempt_id: randomUUID() });
async function newForm(name = `Form ${randomUUID().slice(0, 6)}`) {
  const dh = await a("datahub.datahub.create", { name: `DH ${randomUUID().slice(0, 8)}` });
  const f = await a("form.form.create", { name, datahub_id: dh.id });
  await a("form.form.save_draft", { form_id: f.id, config: { schema: "soe-form/1", title: name, description: "", appearance: {}, blocks: [{ id: "n", type: "question", input: "text", label: "Tên" }] } });
  await a("form.question.create_columns", { form_id: f.id });
  await a("form.form.publish", { form_id: f.id });
  await a("form.form.update", { form_id: f.id, access: "all_accounts" });
  return { id: f.id as string, code: f.code as string, name };
}
const endWindow = (formId: string, userId: string) => db().execute(sql`UPDATE form_response_watches SET window_until = now() - interval '1 minute' WHERE /*scope:system*/ form_id = ${formId}::uuid AND user_id = ${userId}::uuid`);
const pendingOf = async (formId: string, userId: string) => ((await db().execute(sql`SELECT pending FROM form_response_watches WHERE /*scope:system*/ form_id = ${formId}::uuid AND user_id = ${userId}::uuid`)).rows[0] as { pending: number }).pending;

describe("thông báo có phản hồi mới của form", () => {
  it("mặc định tắt: có phản hồi cũng không báo; bật thì mới báo", async () => {
    const f = await newForm();
    expect(await a("form.watch.get", { form_id: f.id })).toEqual({ enabled: false });
    await submit(f.code);
    await drainOutbox(t);
    expect(await notices(a, f.id)).toHaveLength(0);
    expect(await a("form.watch.set", { form_id: f.id, enabled: true })).toEqual({ enabled: true });
    expect(await a("form.watch.get", { form_id: f.id })).toEqual({ enabled: true });
    expect(await a("form.watch.set", { form_id: f.id, enabled: false })).toEqual({ enabled: false });
    expect(await a("form.watch.get", { form_id: f.id })).toEqual({ enabled: false });
  });

  it("người không xem được phản hồi không bật được, và không biết form có tồn tại", async () => {
    const f = await newForm();
    expect((await fails(x("form.watch.set", { form_id: f.id, enabled: true }))).code).toBe("not_found");
    expect((await fails(u("form.watch.get", { form_id: f.id }))).code).toBe("not_found");
  });

  it("phản hồi đầu báo ngay, các phản hồi sau gom thành một thông báo khi hết 60 phút, không có nội dung trả lời", async () => {
    const f = await newForm();
    await a("form.watch.set", { form_id: f.id, enabled: true });
    await submit(f.code, "Bí mật 1");
    await drainOutbox(t);
    let n = await notices(a, f.id);
    expect(n).toHaveLength(1);
    expect(n[0]!.body).toBe(`Form "${f.name}" có phản hồi mới.`);
    expect(n[0]!.link).toBe(`/form/${f.id}?buoc=phan-hoi`);
    await submit(f.code, "Bí mật 2");
    await submit(f.code, "Bí mật 3");
    await drainOutbox(t);
    expect(await notices(a, f.id)).toHaveLength(1);
    expect(await pendingOf(f.id, org.userA1.id)).toBe(2);
    // the window has not ended: the job tells nothing
    expect(await runResponseWatchFlush(db())).toBe(0);
    await endWindow(f.id, org.userA1.id);
    expect(await runResponseWatchFlush(db())).toBe(1);
    n = await notices(a, f.id);
    expect(n).toHaveLength(2);
    expect(n.map((x) => x.body)).toContain(`Form "${f.name}" có 2 phản hồi mới.`);
    expect(JSON.stringify(n)).not.toContain("Bí mật");
    // told once: the next run finds nothing, and a new window has begun
    expect(await runResponseWatchFlush(db())).toBe(0);
    await submit(f.code);
    await drainOutbox(t);
    expect(await notices(a, f.id)).toHaveLength(2);
    expect(await pendingOf(f.id, org.userA1.id)).toBe(1);
  });

  it("hai người bật độc lập; phản hồi của chính mình không báo cho mình", async () => {
    const f = await newForm();
    await a("form.editor.add", { form_id: f.id, user_id: org.leaderA.id });
    await a("form.watch.set", { form_id: f.id, enabled: true });
    await e("form.watch.set", { form_id: f.id, enabled: true });
    await submit(f.code, "Của chủ", a);
    await drainOutbox(t);
    expect(await notices(a, f.id)).toHaveLength(0);
    expect(await notices(e, f.id)).toHaveLength(1);
    await e("form.watch.set", { form_id: f.id, enabled: false });
    await submit(f.code);
    await drainOutbox(t);
    expect(await notices(a, f.id)).toHaveLength(1);
    expect(await notices(e, f.id)).toHaveLength(1);
    expect(await pendingOf(f.id, org.userA1.id)).toBe(0);
  });

  it("link theo người nhận: chủ mở tab Phản hồi, đồng tổ chức mở bảng kết quả (bảng không còn thì về form)", async () => {
    const f = await newForm();
    await a("form.editor.add", { form_id: f.id, user_id: org.leaderA.id });
    await a("form.watch.set", { form_id: f.id, enabled: true });
    await e("form.watch.set", { form_id: f.id, enabled: true });
    await submit(f.code);
    await drainOutbox(t);
    const tableId = ((await db().execute(sql`SELECT table_id FROM forms WHERE /*scope:system*/ id = ${f.id}::uuid`)).rows[0] as { table_id: string }).table_id;
    expect((await notices(a, f.id))[0]!.link).toBe(`/form/${f.id}?buoc=phan-hoi`);
    expect((await notices(e, f.id))[0]!.link).toBe(`/datahub/bang/${idToPath(tableId)}`);
    // the editor can open that table
    await e("datahub.table.get", { table_id: tableId });
    await db().execute(sql`UPDATE dh_tables SET deleted_at = now() WHERE /*scope:system*/ id = ${tableId}::uuid`);
    await endWindow(f.id, org.leaderA.id);
    await formResponseWatchSubscriber.handle({ id: randomUUID(), event: "form.response.submitted", payload: { form_id: f.id, user_id: org.userA2.id }, actor: null } as never, db());
    expect((await notices(e, f.id)).map((n) => n.link)).toContain(`/form/${f.id}?buoc=phan-hoi`);
  });

  it("mất quyền xem phản hồi thì không báo, kể cả phản hồi đã chờ gom", async () => {
    const f = await newForm();
    await a("form.editor.add", { form_id: f.id, user_id: org.leaderA.id });
    await e("form.watch.set", { form_id: f.id, enabled: true });
    await submit(f.code);
    await drainOutbox(t);
    await submit(f.code);
    await drainOutbox(t);
    expect(await notices(e, f.id)).toHaveLength(1);
    await a("form.editor.remove", { form_id: f.id, user_id: org.leaderA.id });
    await endWindow(f.id, org.leaderA.id);
    expect(await runResponseWatchFlush(db())).toBe(0);
    await submit(f.code);
    await drainOutbox(t);
    expect(await notices(e, f.id)).toHaveLength(1);
  });

  it("form xoá, form game: không báo", async () => {
    const f = await newForm();
    await a("form.watch.set", { form_id: f.id, enabled: true });
    await submit(f.code);
    await drainOutbox(t);
    await submit(f.code);
    await drainOutbox(t);
    expect(await notices(a, f.id)).toHaveLength(1);
    await endWindow(f.id, org.userA1.id);
    await a("form.form.delete", { form_id: f.id });
    expect(await runResponseWatchFlush(db())).toBe(0);
    const g = await newForm();
    await a("form.watch.set", { form_id: g.id, enabled: true });
    await db().execute(sql`UPDATE forms SET kind = 'game' WHERE /*scope:system*/ id = ${g.id}::uuid`);
    await formResponseWatchSubscriber.handle({ id: randomUUID(), event: "form.response.submitted", payload: { form_id: g.id, user_id: org.userA2.id }, actor: null } as never, db());
    expect(await notices(a, g.id)).toHaveLength(0);
  });

  it("gửi lại sự kiện outbox không báo hai lần và không đếm hai lần", async () => {
    const f = await newForm();
    await a("form.watch.set", { form_id: f.id, enabled: true });
    const ev = (id: string) => ({ id, event: "form.response.submitted", payload: { form_id: f.id, user_id: org.userA2.id }, actor: null }) as never;
    const first = randomUUID();
    const second = randomUUID();
    await formResponseWatchSubscriber.handle(ev(first), db());
    await formResponseWatchSubscriber.handle(ev(first), db());
    expect(await notices(a, f.id)).toHaveLength(1);
    await formResponseWatchSubscriber.handle(ev(second), db());
    await formResponseWatchSubscriber.handle(ev(second), db());
    expect(await pendingOf(f.id, org.userA1.id)).toBe(1);
    // two workers at once on one window: one notice
    await endWindow(f.id, org.userA1.id);
    const [n1, n2] = await Promise.all([runResponseWatchFlush(db()), runResponseWatchFlush(db())]);
    expect(n1 + n2).toBe(1);
    expect(await notices(a, f.id)).toHaveLength(2);
  });

  it("phản hồi chờ gom mà quãng yên lặng đã qua, phản hồi mới báo cả số đã chờ", async () => {
    const f = await newForm();
    await a("form.watch.set", { form_id: f.id, enabled: true });
    await submit(f.code);
    await submit(f.code);
    await drainOutbox(t);
    await endWindow(f.id, org.userA1.id);
    await submit(f.code);
    await drainOutbox(t);
    const n = await notices(a, f.id);
    expect(n.map((x) => x.body)).toContain(`Form "${f.name}" có 2 phản hồi mới.`);
    expect(await pendingOf(f.id, org.userA1.id)).toBe(0);
  });
});
