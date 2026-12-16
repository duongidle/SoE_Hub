import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { as, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/**
 * v1.2 (Module 9 rows of update_v1.2, Dương 23/11, approved 16/12): the datahub the system builds for a person (`quota_exempt`, the datahub
 * "Onboarding" of the sample plan) is not renamed or deleted; a table that a live form writes to, and a datahub holding one, are not deleted.
 * Invented data only.
 */
let t: TestApp;
let org: Org;
let a: ReturnType<typeof as>;
beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  await unlimit(t, org.userA1.id);
  a = as(t, org.userA1.id);
}, 60_000);
afterAll(async () => {
  await t.close();
});

const uid = () => randomUUID().slice(0, 8);
const q = (id: string, input: string) => ({ id, type: "question", input, label: `Câu ${id}` });
const cfgOf = (blocks: unknown[]) => ({ schema: "soe-form/1", title: "Form", description: "", appearance: {}, blocks });

/** A datahub built the way the sample plan builds it (onboarding/sample.ts: INSERT with `quota_exempt = true`). */
async function systemHub(owner: string, name = `Onboarding ${uid()}`): Promise<string> {
  const id = randomUUID();
  await t.c.db.db.execute(sql`/*scope:system*/ INSERT INTO dh_datahubs (id, owner_id, name, quota_exempt, created_by, updated_by) VALUES (${id}::uuid, ${owner}::uuid, ${name}, true, ${owner}::uuid, ${owner}::uuid)`);
  return id;
}

/** A published form with its own new table in a fresh datahub. */
async function publishedForm(name = `Form ${uid()}`) {
  const dh = await a("datahub.datahub.create", { name: `DH ${uid()}` });
  const f = await a("form.form.create", { name, datahub_id: dh.id });
  await a("form.form.save_draft", { form_id: f.id, config: cfgOf([q("a", "text")]) });
  await a("form.question.create_columns", { form_id: f.id });
  await a("form.form.publish", { form_id: f.id });
  await a("form.form.update", { form_id: f.id, access: "all_accounts" });
  return { dhId: dh.id as string, dhName: dh.name as string, id: f.id as string, code: f.code as string, tableId: f.table_id as string };
}

describe("datahub built by the system (quota_exempt)", () => {
  it("is not renamed or deleted; description and icon change; `system` is true", async () => {
    const id = await systemHub(org.userA1.id, `Onboarding ${uid()}`);
    const got = await a("datahub.datahub.get", { datahub_id: id });
    expect(got.system).toBe(true);
    const ren = await fails(a("datahub.datahub.update", { datahub_id: id, name: "Tên khác" }));
    expect(ren).toMatchObject({ code: "forbidden", details: { reason: "system_datahub" } });
    expect(ren.message).toBe(`Datahub "${got.name}" do hệ thống tạo, không đổi tên được.`);
    const del = await fails(a("datahub.datahub.delete", { datahub_id: id }));
    expect(del).toMatchObject({ code: "forbidden", details: { reason: "system_datahub" } });
    expect(del.message).toBe(`Datahub "${got.name}" do hệ thống tạo, không xoá được.`);
    // the same name (the web dialog always sends it), a new icon and description pass
    const upd = await a("datahub.datahub.update", { datahub_id: id, name: got.name, icon: "rocket", description: "Mô tả mới" });
    expect(upd).toMatchObject({ name: got.name, icon: "rocket", description: "Mô tả mới", system: true });
    expect((await a("datahub.datahub.list", { scope: "mine" })).find((d: { id: string }) => d.id === id).system).toBe(true);
  });

  it("restored from the trash under another name is refused like a rename; restored as it was it comes back", async () => {
    const name = `Onboarding ${uid()}`;
    const id = await systemHub(org.userA1.id, name);
    // Only an older build (or a hand edit) put one in the trash: the delete command refuses it.
    await t.c.db.db.execute(sql`/*scope:system*/ UPDATE dh_datahubs SET deleted_at = now(), deleted_by = owner_id WHERE id = ${id}::uuid`);
    const err = await fails(a("datahub.datahub.restore", { datahub_id: id, name: "Tên khác" }));
    expect(err).toMatchObject({ code: "forbidden", details: { reason: "system_datahub" } });
    expect(err.message).toBe(`Datahub "${name}" do hệ thống tạo, không đổi tên được.`);
    expect(await a("datahub.datahub.restore", { datahub_id: id, name })).toEqual({ id, restored: true });
    expect((await a("datahub.datahub.get", { datahub_id: id })).name).toBe(name);
  });

  it("stays a valid form target, and its tables follow the ordinary rules", async () => {
    const id = await systemHub(org.userA1.id);
    const f = await a("form.form.create", { name: `Bài nộp ${uid()}`, datahub_id: id });
    expect(f.table_id).toBeTruthy();
    // its tables are ordinary: one with no form is deleted, the one a form writes to is refused for the form, not for the datahub
    const other = await a("datahub.table.create", { datahub_id: id, name: "Bảng thêm" });
    await a("datahub.table.delete", { table_id: other.id });
    expect((await fails(a("datahub.table.delete", { table_id: f.table_id }))).details.reason).toBe("table_used_by_form");
  });

  it("an ordinary datahub is unaffected: renamed and deleted, `system` false", async () => {
    const d = await a("datahub.datahub.create", { name: `Thường ${uid()}` });
    expect(d.system).toBe(false);
    expect((await a("datahub.datahub.update", { datahub_id: d.id, name: `Đổi ${uid()}` })).system).toBe(false);
    await a("datahub.datahub.delete", { datahub_id: d.id });
  });
});

describe("a table a live form writes to is not deleted", () => {
  it("refused while a draft or an open form targets it, with the forms named; allowed once they are in the trash", async () => {
    const dh = await a("datahub.datahub.create", { name: `DH ${uid()}` });
    const tb = await a("datahub.table.create", { datahub_id: dh.id, name: "Khảo sát" });
    const draft = await a("form.form.create", { name: "Form nháp", table_id: tb.id });
    let err = await fails(a("datahub.table.delete", { table_id: tb.id }));
    expect(err).toMatchObject({ code: "conflict", details: { reason: "table_used_by_form", table: { id: tb.id, name: "Khảo sát" } } });
    expect(err.message).toBe(`Bảng "Khảo sát" đang là bảng đích của form "Form nháp". Xoá form trước rồi mới xoá bảng.`);
    expect(err.details.forms).toEqual([{ id: draft.id, name: "Form nháp", code: draft.code, table_id: tb.id, table_name: "Khảo sát" }]);
    // a second form, published (open), on the same table
    const open = await a("form.form.create", { name: "Form mở", table_id: tb.id });
    await a("form.form.save_draft", { form_id: open.id, config: cfgOf([q("a", "text")]) });
    await a("form.question.create_columns", { form_id: open.id });
    await a("form.form.publish", { form_id: open.id });
    expect((await a("form.form.get", { form_id: open.id })).state).toBe("open");
    await a("form.form.delete", { form_id: draft.id });
    err = await fails(a("datahub.table.delete", { table_id: tb.id }));
    expect(err.message).toBe(`Bảng "Khảo sát" đang là bảng đích của form "Form mở". Xoá form trước rồi mới xoá bảng.`);
    // paused and closed still count
    await a("form.form.set_status", { form_id: open.id, status: "closed" });
    expect((await fails(a("datahub.table.delete", { table_id: tb.id }))).details.reason).toBe("table_used_by_form");
    await a("form.form.delete", { form_id: open.id });
    await a("datahub.table.delete", { table_id: tb.id });
    // restoring the table works as before
    await a("datahub.table.restore", { table_id: tb.id });
  });

  it("lists the first five forms, then how many more", async () => {
    const dh = await a("datahub.datahub.create", { name: `DH ${uid()}` });
    const tb = await a("datahub.table.create", { datahub_id: dh.id, name: "Đông form" });
    for (let n = 1; n <= 7; n++) await a("form.form.create", { name: `F${n}`, table_id: tb.id });
    const err = await fails(a("datahub.table.delete", { table_id: tb.id }));
    expect(err.message).toBe(`Bảng "Đông form" đang là bảng đích của form "F1", "F2", "F3", "F4", "F5" và 2 form khác. Xoá form trước rồi mới xoá bảng.`);
    expect(err.details.forms).toHaveLength(7);
  });
});

describe("a datahub holding a table a live form writes to is not deleted", () => {
  it("refused with the form and its table named; allowed once the form is in the trash", async () => {
    const x = await publishedForm("Đăng ký");
    await a("datahub.table.create", { datahub_id: x.dhId, name: "Bảng rỗng" });
    const tableName = (await a("datahub.table.get", { table_id: x.tableId })).name as string;
    const err = await fails(a("datahub.datahub.delete", { datahub_id: x.dhId }));
    expect(err).toMatchObject({ code: "conflict", details: { reason: "table_used_by_form", datahub: { id: x.dhId, name: x.dhName } } });
    expect(err.message).toBe(`Datahub "${x.dhName}" có bảng đang là đích của form "Đăng ký" (bảng "${tableName}"). Xoá form trước.`);
    expect(err.details.forms.map((f: { id: string }) => f.id)).toEqual([x.id]);
    await a("form.form.delete", { form_id: x.id });
    await a("datahub.datahub.delete", { datahub_id: x.dhId });
  });
});

describe("restore: form in the trash, then its table deleted, then the form restored", () => {
  it("restores; the form is paused with table_deleted, filling is refused, the response list does not fail with 500", async () => {
    const x = await publishedForm();
    const filler = as(t, org.userA2.id, "web");
    await filler("form.response.submit", { code: x.code, answers: { a: "trước" }, attempt_id: randomUUID() });
    await a("form.form.delete", { form_id: x.id });
    await a("datahub.table.delete", { table_id: x.tableId });
    const restored = await a("form.form.restore", { form_id: x.id });
    expect(restored).toMatchObject({ state: "paused", state_reason: "table_deleted", response_count: 1 });
    expect(await a("form.form.get", { form_id: x.id })).toMatchObject({ state: "paused", state_reason: "table_deleted" });
    expect(await filler("form.fill.get", { code: x.code })).toMatchObject({ state: "paused", config: null });
    expect((await fails(filler("form.response.submit", { code: x.code, answers: { a: "sau" }, attempt_id: randomUUID() }))).details.reason).toBe("form_paused");
    expect((await fails(a("form.form.publish", { form_id: x.id }))).message).toBe("Bảng đích đã bị xoá. Khôi phục bảng trước khi xuất bản.");
    // the response list reads the trashed table: a clean not_found today (form/ not changed here), never a 500
    expect(await fails(a("form.response.list", { form_id: x.id }))).toMatchObject({ code: "not_found", message: "Không tìm thấy bảng." });
    // the table comes back: the form runs again, and the table is guarded again
    await a("datahub.table.restore", { table_id: x.tableId });
    expect((await a("form.form.get", { form_id: x.id })).state).toBe("open");
    expect((await fails(a("datahub.table.delete", { table_id: x.tableId }))).details.reason).toBe("table_used_by_form");
  });
});
