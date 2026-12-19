import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, drainOutbox, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { resetSpamState } from "../src/modules/form";
import { unsavedQuestions } from "../src/modules/form/ops";
import { formIssues } from "../src/modules/automation/form-check";
import { formOfTask } from "../src/modules/workspace/form-gate";
import type { FormConfig } from "../src/modules/form/config";

/* eslint-disable @typescript-eslint/no-explicit-any */
// 7S-5: a form is made with a name only; the place its answers are saved is chosen, changed or taken away later.
let t: TestApp;
let org: Org;
let a: ReturnType<typeof as>; // the owner
let e: ReturnType<typeof as>; // a co-organiser
let u: ReturnType<typeof as>; // fills the form
let other: ReturnType<typeof as>; // owns other tables
let lead: ReturnType<typeof as>; // a leader (onboarding)
beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const id of [org.userA1.id, org.userA2.id, org.leaderA.id, org.userB1.id]) await unlimit(t, id);
  a = as(t, org.userA1.id, "web");
  e = as(t, org.leaderA.id, "web");
  u = as(t, org.userA2.id, "web");
  other = as(t, org.userB1.id, "web");
  lead = as(t, org.leaderA.id, "web");
});
afterAll(async () => {
  await t.close();
});
beforeEach(() => resetSpamState());

const db = () => t.c.db.db;
const q = (id: string, input: string, label: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input, label, ...extra });
const cfg = (blocks: unknown[], extra: Record<string, unknown> = {}) => ({ schema: "soe-form/1", title: "F", description: "", appearance: {}, blocks, ...extra });
const BLOCKS = () => [q("n", "text", "Tên", { required: true }), q("m", "number", "Điểm"), q("p", "text", "Chỉ để tra", { param_only: true })];
const dhOf = async (who = a) => (await who("datahub.datahub.create", { name: `DH ${randomUUID().slice(0, 8)}` })).id as string;
/** A form with a name only. */
async function bare(blocks: unknown[] = BLOCKS(), who = a) {
  const f = await who("form.form.create", { name: `Form ${randomUUID().slice(0, 6)}` });
  if (blocks.length) await who("form.form.save_draft", { form_id: f.id, config: cfg(blocks) });
  return f;
}
const colsOf = async (tableId: string) => (await a("datahub.table.get", { table_id: tableId })).columns as { key: string; name: string; type: string }[];
const draftOf = async (id: string) => (await a("form.form.get", { form_id: id })).draft as FormConfig;
const qs = (c: any) => c.blocks.filter((b: any) => b.type === "question") as any[];
const tableCount = async (dh: string) => ((await db().execute(sql`SELECT count(*)::int AS n FROM dh_tables WHERE /*scope:system*/ datahub_id = ${dh}::uuid AND deleted_at IS NULL`)).rows[0] as any).n as number;
const statusOf = async (id: string) => ((await db().execute(sql`SELECT status, table_id FROM forms WHERE /*scope:system*/ id = ${id}::uuid`)).rows[0] as any) as { status: string; table_id: string | null };
const submit = (code: string, answers: Record<string, unknown>, who = u) => who("form.response.submit", { code, answers, attempt_id: randomUUID() });

describe("tạo form chỉ cần tên", () => {
  it("form không bảng: không câu nào đòi nối cột; xuất bản hỏi, xác nhận thì mở nhưng không nhận bài", async () => {
    const f = await bare();
    expect(f.table_id).toBeNull();
    const err = await fails(a("form.form.publish", { form_id: f.id }));
    expect(err.details.reason).toBe("no_table_confirm");
    expect(err.details.questions.map((x: any) => x.id)).toEqual(["n", "m"]); // "Chỉ để tra" is not saved: nothing is lost
    expect(err.details.total).toBe(2);
    await a("form.form.publish", { form_id: f.id, confirm_no_table: true });
    await a("form.form.update", { form_id: f.id, access: "all_accounts" });
    const view = await u("form.fill.get", { code: f.code });
    expect(view.state).toBe("open");
    expect(view.accepts_responses).toBe(false);
    expect(view.config).not.toBeNull();
    expect((await fails(submit(f.code, { n: "x" }))).details.reason).toBe("no_table");
  });

  it("không hỏi khi không có câu nào, hoặc mọi câu đều không cần lưu", async () => {
    const empty = await bare([]);
    expect((await a("form.form.publish", { form_id: empty.id })).published_version).toBe(1);
    const off = await bare([q("p", "text", "Tra cứu", { param_only: true }), { id: "h", type: "heading", text: "Tiêu đề" }]);
    expect((await a("form.form.publish", { form_id: off.id })).published_version).toBe(1);
  });

  it("câu chỉ làm điều kiện lọc của nguồn không bị tính là mất; câu Người điền ẩn cũng không", () => {
    const c = {
      schema: "soe-form/1", title: "F", description: "", appearance: {},
      blocks: [q("k", "text", "Mã khách"), q("who", "user", "Người điền", { hidden: true, fill_self: true }), q("other", "text", "Ghi chú")],
      sources: [{ id: "s1", name: "Tra", kind: "datahub", table_id: randomUUID(), params: [{ question_id: "k", column_id: "c", op: "eq" }], fields: [] }],
    } as unknown as FormConfig;
    expect(unsavedQuestions(c).map((x) => x.id)).toEqual(["other"]);
  });

  it("câu cần lưu hiện ở lúc xuất bản có số lượng đúng khi quá 100 câu", async () => {
    const blocks = Array.from({ length: 120 }, (_, i) => q(`q${i}`, "text", `Câu ${i}`));
    const f = await bare(blocks);
    const err = await fails(a("form.form.publish", { form_id: f.id }));
    expect(err.details.total).toBe(120);
    expect(err.details.questions).toHaveLength(100);
  });

  it("bài kiểm tra, việc theo phiếu và thông báo phản hồi cần nơi lưu: báo rõ, không lỗi 500", async () => {
    const f = await bare([q("n", "single_select", "Chọn", { options: [{ id: "o1", label: "A" }, { id: "o2", label: "B" }], answer: "o1", points: 1 })]);
    await a("form.form.save_draft", { form_id: f.id, config: cfg([q("n", "single_select", "Chọn", { options: [{ id: "o1", label: "A" }, { id: "o2", label: "B" }], answer: "o1", points: 1 })], { quiz: { enabled: true, max_attempts: 1, pass: { type: "percent", value: 50 }, scale: "raw" } }) });
    const quiz = await fails(a("form.form.publish", { form_id: f.id, confirm_no_table: true }));
    expect(quiz.details.issues.map((x: any) => x.code)).toContain("quiz_no_table");
    const tasks = await fails(a("form.form.update", { form_id: f.id, options: { tasks: { enabled: true, assignee_id: org.userA1.id } } }));
    expect(tasks.details.reason).toBe("needs_table");
    const watch = await fails(a("form.watch.set", { form_id: f.id, enabled: true }));
    expect(watch.details.reason).toBe("needs_table");
    // Once the table is chosen the same switches work.
    await a("form.form.set_table", { form_id: f.id, datahub_id: await dhOf() });
    await a("form.form.update", { form_id: f.id, options: { tasks: { enabled: true, assignee_id: org.userA1.id } } });
    expect((await a("form.watch.set", { form_id: f.id, enabled: true })).enabled).toBe(true);
    await a("form.form.publish", { form_id: f.id });
  });

  it("nhập JSON và nhân bản không cần bảng", async () => {
    const f = await bare();
    const ex = await a("form.form.export", { form_id: f.id });
    const imp = await a("form.form.import", { json: ex.json, name: "Nhập không bảng" });
    expect((await a("form.form.get", { form_id: imp.form_id })).table_id).toBeNull();
    expect(imp.created_columns).toBe(0);
    const copy = await a("form.form.clone", { form_id: f.id });
    expect((await a("form.form.get", { form_id: copy.form_id })).table_id).toBeNull();
    expect((await fails(a("form.form.import", { json: ex.json, datahub_id: await dhOf(), table_id: randomUUID() }))).code).toBe("validation_error");
  });
});

describe("form.form.set_table: bảng mới", () => {
  it("datahub có sẵn: tạo bảng tên form (thêm số nếu trùng), tạo cột cho mọi câu cần lưu trừ câu param_only", async () => {
    const dh = await dhOf();
    const f = await bare();
    const r = await a("form.form.set_table", { form_id: f.id, datahub_id: dh });
    expect(r.changed).toBe(true);
    expect(r.created_columns).toBe(2);
    expect(r.unmatched).toEqual([]);
    expect(r.republish_needed).toBe(false);
    expect(r.form.table_id).toBeTruthy();
    expect(r.form.table_name).toBe(f.name);
    const cols = await colsOf(r.form.table_id);
    expect(cols.map((c) => c.name)).toEqual(expect.arrayContaining(["Tên", "Điểm", "Phiên bản form"]));
    expect(cols.map((c) => c.name)).not.toContain("Chỉ để tra");
    const d = qs(r.draft);
    expect(d.find((x) => x.id === "n").column_id).toBe(cols.find((c) => c.name === "Tên")!.key);
    expect(d.find((x) => x.id === "p").column_id ?? null).toBeNull();
    expect(r.version).toBe((await a("form.form.get", { form_id: f.id })).version ?? r.version);
    await a("form.form.publish", { form_id: f.id }); // nothing left unlinked
    // a second form of the same name in the same datahub gets " (2)"
    const g = await a("form.form.create", { name: f.name });
    await a("form.form.save_draft", { form_id: g.id, config: cfg(BLOCKS()) });
    const r2 = await a("form.form.set_table", { form_id: g.id, datahub_id: dh });
    expect(r2.form.table_name).toBe(`${f.name} (2)`);
    // an explicit name that is taken says so
    const h = await bare();
    expect((await fails(a("form.form.set_table", { form_id: h.id, datahub_id: dh, table_name: f.name }))).details.reason).toBe("duplicate_name");
    expect((await statusOf(h.id)).table_id).toBeNull();
  });

  it("datahub mới tạo tại chỗ", async () => {
    const f = await bare();
    const name = `Mới ${randomUUID().slice(0, 6)}`;
    const r = await a("form.form.set_table", { form_id: f.id, new_datahub_name: name, table_name: "Phản hồi" });
    expect(r.form.table_name).toBe("Phản hồi");
    const list = (await a("datahub.datahub.list", {})) as any[];
    const dh = list.find((x) => x.name === name);
    expect(dh).toBeTruthy();
    expect(r.form.datahub_id).toBe(dh.id);
    // a taken datahub name fails and leaves the form as it was
    const g = await bare();
    expect((await fails(a("form.form.set_table", { form_id: g.id, new_datahub_name: name }))).details.reason).toBe("duplicate_name");
    expect((await statusOf(g.id)).table_id).toBeNull();
  });

  it("mỗi lần gọi đúng một cách chọn; table_name chỉ đi với bảng mới", async () => {
    const f = await bare();
    expect((await fails(a("form.form.set_table", { form_id: f.id }))).details.reason).toBe("table_mode");
    expect((await fails(a("form.form.set_table", { form_id: f.id, none: true, datahub_id: await dhOf() }))).details.reason).toBe("table_mode");
    const tb = await a("datahub.table.create", { datahub_id: await dhOf(), name: "T" });
    expect((await fails(a("form.form.set_table", { form_id: f.id, table_id: tb.id, table_name: "X" }))).details.reason).toBe("table_mode");
  });

  it("quá số cột tối đa: lỗi, và không để lại bảng, cột hay nháp đổi nửa chừng", async () => {
    await unlimit(t, org.userA1.id, { columns: 150 });
    const dh = await dhOf();
    const blocks = Array.from({ length: 150 }, (_, i) => q(`c${i}`, "text", `Cột ${i}`));
    const f = await bare(blocks);
    const before = await draftOf(f.id);
    const err = await fails(a("form.form.set_table", { form_id: f.id, datahub_id: dh }));
    expect(err.code).toBe("quota_exceeded");
    expect(await tableCount(dh)).toBe(0);
    expect((await statusOf(f.id)).table_id).toBeNull();
    expect(await draftOf(f.id)).toEqual(before);
    // 149 questions plus the system column fit
    const ok = await bare(blocks.slice(0, 149));
    const r = await a("form.form.set_table", { form_id: ok.id, datahub_id: dh });
    expect(r.created_columns).toBe(149);
    await unlimit(t, org.userA1.id);
  });
});

describe("form.form.set_table: bảng có sẵn", () => {
  it("ghép câu với cột cùng tên và hợp kiểu, trả câu chưa ghép kèm lý do", async () => {
    const dh = await dhOf();
    const tb = await a("datahub.table.create", { datahub_id: dh, name: "Có sẵn" });
    await a("datahub.column.create", { table_id: tb.id, name: "Tên", type: "text" });
    await a("datahub.column.create", { table_id: tb.id, name: "Điểm", type: "text" }); // a text column cannot take a number question
    const f = await bare([...BLOCKS(), q("z", "text", "Không có cột")]);
    const r = await a("form.form.set_table", { form_id: f.id, table_id: tb.id });
    expect(r.created_columns).toBe(0);
    const un = Object.fromEntries(r.unmatched.map((x: any) => [x.question_id, x.reason]));
    expect(un).toEqual({ m: "type_mismatch", z: "no_column" }); // "p" is not saved: neither matched nor listed
    const d = qs(r.draft);
    expect(d.find((x) => x.id === "n").column_id).toBeTruthy();
    expect(d.find((x) => x.id === "m").column_id ?? null).toBeNull();
    // the unmatched ones are fixed with the existing commands, then the form publishes
    await a("form.question.link", { form_id: f.id, question_id: "m", create: true });
    await a("form.question.link", { form_id: f.id, question_id: "z", create: true });
    expect((await a("form.form.publish", { form_id: f.id })).published_version).toBe(1);
  });

  it("đổi bảng gỡ mã cột cũ: câu không ghép được không giữ cột của bảng kia", async () => {
    const f = await bare();
    const r1 = await a("form.form.set_table", { form_id: f.id, datahub_id: await dhOf() });
    const old = qs(r1.draft).find((x) => x.id === "n").column_id;
    expect(old).toBeTruthy();
    const empty = await a("datahub.table.create", { datahub_id: await dhOf(), name: "Trống" });
    const r2 = await a("form.form.set_table", { form_id: f.id, table_id: empty.id });
    expect(qs(r2.draft).every((x) => !x.column_id)).toBe(true);
    expect(r2.unmatched.map((x: any) => x.question_id).sort()).toEqual(["m", "n"]);
    expect((await fails(a("form.form.publish", { form_id: f.id }))).details.issues.map((x: any) => x.code)).toContain("unlinked_question");
  });

  it("xuất bản có bảng mà còn câu chưa có cột: báo lỗi như cũ, create_missing_columns tạo hết rồi xuất bản trong một giao dịch", async () => {
    const dh = await dhOf();
    const tb = await a("datahub.table.create", { datahub_id: dh, name: "T" });
    const f = await a("form.form.create", { name: "Thiếu cột", table_id: tb.id });
    await a("form.form.save_draft", { form_id: f.id, config: cfg(BLOCKS()) });
    expect((await fails(a("form.form.publish", { form_id: f.id }))).details.issues.map((x: any) => x.code)).toContain("unlinked_question");
    // a later failure takes the created columns back
    const bad = [...BLOCKS(), q("late", "text", "Sau", { show_if: { field: "after", op: "eq", value: "x" } }), q("after", "text", "Câu đứng sau")];
    await a("form.form.save_draft", { form_id: f.id, config: cfg(bad) });
    const n0 = (await colsOf(tb.id)).length;
    const err = await fails(a("form.form.publish", { form_id: f.id, create_missing_columns: true }));
    expect(err.details.issues.map((x: any) => x.code)).toContain("condition_forward");
    expect((await colsOf(tb.id)).length).toBe(n0);
    expect(qs(await draftOf(f.id)).every((x) => !x.column_id)).toBe(true);
    // a co-organiser may not make columns in the owner's table
    await a("form.form.save_draft", { form_id: f.id, config: cfg(BLOCKS()) });
    await a("form.editor.add", { form_id: f.id, user_id: org.leaderA.id });
    expect((await fails(e("form.form.publish", { form_id: f.id, create_missing_columns: true }))).details.reason).toBe("owner_only");
    const ok = await a("form.form.publish", { form_id: f.id, create_missing_columns: true });
    expect(ok.published_version).toBe(1);
    expect((await colsOf(tb.id)).map((c) => c.name)).toEqual(expect.arrayContaining(["Tên", "Điểm"]));
    expect(qs(await draftOf(f.id)).filter((x) => x.id !== "p").every((x) => !!x.column_id)).toBe(true);
  });
});

describe("form.form.set_table: luật bảng đích và phân quyền", () => {
  it("không chọn bảng Quản lý Deal, bảng người khác chia sẻ, bảng gộp", async () => {
    const f = await bare();
    const dh = await dhOf();
    const tb = await a("datahub.table.create", { datahub_id: dh, name: "T" });
    await db().execute(sql`UPDATE dh_datahubs SET /*scope:system*/ system_key = 'deal' WHERE id = ${dh}::uuid`);
    expect((await fails(a("form.form.set_table", { form_id: f.id, datahub_id: dh }))).details.reason).toBe("form_target_deal");
    expect((await fails(a("form.form.set_table", { form_id: f.id, table_id: tb.id }))).details.reason).toBe("form_target_deal");
    await db().execute(sql`UPDATE dh_datahubs SET /*scope:system*/ system_key = NULL WHERE id = ${dh}::uuid`);
    const odh = await dhOf(other);
    const otb = await other("datahub.table.create", { datahub_id: odh, name: "T" });
    await other("datahub.share.set", { datahub_id: odh, grantee_id: org.userA1.id, permission: "edit_data" });
    expect((await fails(a("form.form.set_table", { form_id: f.id, table_id: otb.id }))).details.reason).toBe("form_target_shared");
    // someone else's datahub, not even shared
    expect((await fails(a("form.form.set_table", { form_id: f.id, datahub_id: await dhOf(other) }))).code).toMatch(/forbidden|not_found/);
    await db().execute(sql`UPDATE dh_tables SET /*scope:system*/ kind = 'merged' WHERE id = ${tb.id}::uuid`);
    expect((await fails(a("form.form.set_table", { form_id: f.id, table_id: tb.id }))).details.reason).toBe("form_target_merged");
    await db().execute(sql`UPDATE dh_tables SET /*scope:system*/ kind = 'normal' WHERE id = ${tb.id}::uuid`);
    expect((await statusOf(f.id)).table_id).toBeNull();
  });

  it("đồng tổ chức không chọn được nơi lưu; người ngoài không biết form có tồn tại; game bị từ chối", async () => {
    const f = await bare();
    await a("form.editor.add", { form_id: f.id, user_id: org.leaderA.id });
    expect((await fails(e("form.form.set_table", { form_id: f.id, datahub_id: await dhOf(e) }))).details.reason).toBe("table_owner_only");
    expect((await fails(other("form.form.set_table", { form_id: f.id, none: true }))).code).toBe("not_found");
    await db().execute(sql`UPDATE forms SET /*scope:system*/ kind = 'game' WHERE id = ${f.id}::uuid`);
    expect((await fails(a("form.form.set_table", { form_id: f.id, none: true }))).code).toMatch(/validation_error|not_found/);
  });

  it("đổi nơi lưu thì đồng tổ chức được chia sẻ bảng mới và mất bảng cũ", async () => {
    const f = await bare();
    await a("form.editor.add", { form_id: f.id, user_id: org.leaderA.id });
    const r1 = await a("form.form.set_table", { form_id: f.id, datahub_id: await dhOf() });
    const shared = async () => ((await db().execute(sql`SELECT table_id FROM dh_shares WHERE /*scope:system*/ source_form_id = ${f.id}::uuid`)).rows as any[]).map((x) => x.table_id);
    expect(await shared()).toEqual([r1.form.table_id]);
    const r2 = await a("form.form.set_table", { form_id: f.id, datahub_id: await dhOf() });
    expect(await shared()).toEqual([r2.form.table_id]);
    await a("form.form.set_table", { form_id: f.id, none: true });
    expect(await shared()).toEqual([]);
  });
});

describe("form.form.set_table: phản hồi, bản đã xuất bản, đồng thời", () => {
  async function liveForm() {
    const f = await bare();
    const r = await a("form.form.set_table", { form_id: f.id, datahub_id: await dhOf() });
    await a("form.form.publish", { form_id: f.id });
    await a("form.form.update", { form_id: f.id, access: "all_accounts" });
    return { id: f.id as string, code: f.code as string, tableId: r.form.table_id as string };
  }

  it("đã có phản hồi thì đổi hoặc bỏ đều bị từ chối; chọn đúng bảng đang dùng thì không làm gì", async () => {
    const f = await liveForm();
    await submit(f.code, { n: "An", m: 3 });
    const e1 = await fails(a("form.form.set_table", { form_id: f.id, none: true }));
    expect(e1.details.reason).toBe("has_responses");
    expect(e1.details.responses).toBe(1);
    expect((await fails(a("form.form.set_table", { form_id: f.id, datahub_id: await dhOf() }))).details.reason).toBe("has_responses");
    const same = await a("form.form.set_table", { form_id: f.id, table_id: f.tableId });
    expect(same.changed).toBe(false);
    expect((await statusOf(f.id)).table_id).toBe(f.tableId);
  });

  it("form đã xuất bản, chưa có phản hồi: đổi bảng đưa về Nháp, mở lại bị chặn, xuất bản lại mới nhận bài và ghi đúng bảng mới", async () => {
    const f = await liveForm();
    const nd = await dhOf();
    const r = await a("form.form.set_table", { form_id: f.id, datahub_id: nd });
    expect(r.republish_needed).toBe(true);
    expect((await statusOf(f.id)).status).toBe("draft");
    expect(r.form.state).toBe("draft");
    expect((await u("form.fill.get", { code: f.code })).state).toBe("draft");
    expect((await fails(submit(f.code, { n: "An" }))).details.reason).toMatch(/form_draft/);
    expect((await fails(a("form.form.set_status", { form_id: f.id, status: "open" }))).details.reason).toBe("republish_needed");
    // even if the status were forced open, the old version (its columns belong to the old table) takes nothing
    await db().execute(sql`UPDATE forms SET /*scope:system*/ status = 'open', table_id = ${r.form.table_id}::uuid WHERE id = ${f.id}::uuid`);
    await db().execute(sql`UPDATE form_versions SET /*scope:system*/ config = jsonb_set(config, '{blocks}', (SELECT jsonb_agg(b - 'column_id') FROM jsonb_array_elements(config->'blocks') b)) WHERE form_id = ${f.id}::uuid`);
    expect((await u("form.fill.get", { code: f.code })).accepts_responses).toBe(false);
    expect((await fails(submit(f.code, { n: "An" }))).details.reason).toBe("republish_needed");
    // publish again: it takes answers, into the NEW table
    await db().execute(sql`UPDATE forms SET /*scope:system*/ status = 'draft' WHERE id = ${f.id}::uuid`);
    await a("form.form.publish", { form_id: f.id });
    expect((await u("form.fill.get", { code: f.code })).accepts_responses).toBe(true);
    await submit(f.code, { n: "Bình", m: 5 });
    await drainOutbox(t);
    expect(((await a("datahub.row.list", { table_id: r.form.table_id })).items as any[])).toHaveLength(1);
    expect(((await a("datahub.row.list", { table_id: f.tableId })).items as any[])).toHaveLength(0);
  });

  it("bỏ nơi lưu: mã cột gỡ hết, xuất bản lại phải xác nhận, rồi form không nhận bài", async () => {
    const f = await liveForm();
    const r = await a("form.form.set_table", { form_id: f.id, none: true });
    expect(r.form.table_id).toBeNull();
    expect(qs(r.draft).every((x) => !x.column_id)).toBe(true);
    expect((await fails(a("form.form.publish", { form_id: f.id }))).details.reason).toBe("no_table_confirm");
    await a("form.form.publish", { form_id: f.id, confirm_no_table: true });
    await a("form.form.set_status", { form_id: f.id, status: "open" });
    const v = await u("form.fill.get", { code: f.code });
    expect(v.accepts_responses).toBe(false);
    expect((await fails(submit(f.code, { n: "x" }))).details.reason).toBe("no_table");
    // none on a form that has none is a no-op
    expect((await a("form.form.set_table", { form_id: f.id, none: true })).changed).toBe(false);
  });

  it("hai người bấm cùng lúc với cùng version: một bên thành công, bên kia nhận stale_version, không bảng thừa trong draft", async () => {
    const f = await bare();
    const v = (await a("form.form.get", { form_id: f.id })).version as number;
    const dh1 = await dhOf();
    const dh2 = await dhOf();
    const res = await Promise.allSettled([a("form.form.set_table", { form_id: f.id, datahub_id: dh1, version: v }), a("form.form.set_table", { form_id: f.id, datahub_id: dh2, version: v })]);
    const ok = res.filter((r) => r.status === "fulfilled");
    const bad = res.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.reason.details.reason).toBe("stale_version");
    const tid = (await statusOf(f.id)).table_id!;
    expect(tid).toBe((ok[0] as PromiseFulfilledResult<any>).value.form.table_id);
    // the loser's table was rolled back with its transaction
    expect((await tableCount(dh1)) + (await tableCount(dh2))).toBe(1);
    // without a version both go through, one after the other, and the form ends on one consistent table
    const g = await bare();
    await Promise.all([a("form.form.set_table", { form_id: g.id, datahub_id: dh1 }), a("form.form.set_table", { form_id: g.id, datahub_id: dh2 })]);
    const last = (await statusOf(g.id)).table_id!;
    const cols = await colsOf(last);
    const d = qs(await draftOf(g.id));
    for (const x of d.filter((y) => y.id !== "p")) expect(cols.some((c) => c.key === x.column_id)).toBe(true);
  });
});

describe("nơi khác dùng form", () => {
  it("lộ trình Onboarding: không gắn form chưa có nơi lưu; form đã gắn không bỏ nơi lưu được; việc không treo ở form không nộp được", async () => {
    const bareForm = await bare(BLOCKS(), lead);
    const item = (formId: string) => ({ stages: [{ name: "T1", weeks: [{ name: "W1", items: [{ name: "Báo cáo", weekday: 2, due_time: "10:00", form_id: formId }] }] }] });
    expect((await fails(lead("onboarding.plan.create", { name: "Lộ trình A", structure: item(bareForm.id) }))).details.reason).toBe("form_no_table");
    const r = await lead("form.form.set_table", { form_id: bareForm.id, datahub_id: await dhOf(lead) });
    await lead("form.form.publish", { form_id: bareForm.id });
    const plan = await lead("onboarding.plan.create", { name: "Lộ trình B", structure: item(bareForm.id) });
    expect((await fails(lead("form.form.set_table", { form_id: bareForm.id, none: true }))).details.reason).toBe("form_in_use");
    expect(r.form.table_id).toBeTruthy();
    // the gate: a form with a table is the way to finish the task, one without is not (nobody waits on a Send button that is not there)
    await lead("onboarding.plan.assign", { plan_id: plan.id, staff_id: org.userA1.id, start_date: "2026-11-23" });
    const full = await lead("onboarding.plan.get", { plan_id: plan.id });
    const occ = full.stages[0].weeks[0].items[0].occurrences[0].id as string;
    const gate = () => formOfTask(db() as any, { sourceModule: "onboarding", sourceRef: occ } as any);
    expect((await gate())?.id).toBe(bareForm.id);
    await db().execute(sql`UPDATE forms SET /*scope:system*/ table_id = NULL WHERE id = ${bareForm.id}::uuid`);
    expect(await gate()).toBeNull();
  });

  it("automation: trigger Form được nộp của form chưa có nơi lưu được báo khi kiểm", async () => {
    const f = await bare();
    const flow = { nodes: [{ id: "t1", type: "trigger.form.submitted", config: { form_id: f.id }, position: { x: 0, y: 0 } }], edges: [] } as any;
    const issues = await formIssues(db() as any, flow);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ node_id: "t1", code: "form_no_table", path: "form_id" });
    await a("form.form.set_table", { form_id: f.id, datahub_id: await dhOf() });
    expect(await formIssues(db() as any, flow)).toEqual([]);
    expect(await formIssues(db() as any, { nodes: [{ id: "t1", type: "trigger.form.submitted", config: { form_id: "" } }], edges: [] } as any)).toEqual([]);
  });
});
