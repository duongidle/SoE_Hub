import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { newId, type Executor } from "@soe/db";
import { defineCommand, defineQuery } from "../../core/registry";
import { Id, loadFormRow, loadOwnForm, ownerCtx, type FormRow } from "./shared";

/**
 * Co-organisers (design module14 8a; Module 7 changed by Module 14, Dương 17/12): the owner of a form or a game shares the EDITING with other
 * people. A co-organiser reads and edits the draft, publishes, and (a game) tries, opens and runs a room. Only the owner adds or removes
 * co-organisers, changes who may fill the form, deletes it or links its table. Sharing a form also shares the table(s) of its results with
 * the co-organisers (`dh_shares`, `edit_data`), each share marked with the form (`source_form_id`) so that removing a co-organiser takes away
 * exactly the shares made here and never a share the owner of the table made on their own.
 */

/** The people the owner shared the editing with. */
export async function editorIds(db: Executor, formId: string): Promise<string[]> {
  const r = await db.execute(sql`/*scope:system*/ SELECT user_id FROM form_editors WHERE form_id = ${formId}::uuid ORDER BY created_at, user_id`);
  return (r.rows as { user_id: string }[]).map((x) => x.user_id);
}

/** True when the person owns the form or is one of its co-organisers (the form is not looked at in the trash). */
export async function canEditForm(db: Executor, formId: string, userId: string): Promise<boolean> {
  const r = await db.execute(sql`/*scope:system*/ SELECT 1 FROM forms f WHERE f.id = ${formId}::uuid AND f.deleted_at IS NULL
    AND (f.owner_id = ${userId}::uuid OR EXISTS (SELECT 1 FROM form_editors e WHERE e.form_id = f.id AND e.user_id = ${userId}::uuid))`);
  return r.rows.length > 0;
}

/** A form the person may EDIT: their own or one shared with them. A form nobody shared with them is "not found" (nobody learns it exists). */
export async function loadEditableForm(db: Executor, userId: string, formId: string): Promise<FormRow> {
  const f = await loadFormRow(db, sql`id = ${formId}::uuid`);
  if (!f || !(f.ownerId === userId || (await canEditForm(db, formId, userId)))) throw new AppError("not_found", "Không tìm thấy form.");
  return f;
}

/** The context of the OWNER of the form: a co-organiser's publish creates columns in, and checks, the owner's table, which gives the co-organiser no right on it. */
export function asOwner<C extends { db: Executor }>(ctx: C, f: FormRow): C {
  return { ...ctx, actor: ownerCtx(ctx, f).actor };
}

/** The result tables of a form: the table of the responses, and for a game the "Chi tiết" table. */
export function resultTableIds(f: FormRow): string[] {
  const detail = (f.options as { game_detail_table_id?: string }).game_detail_table_id;
  return [f.tableId, detail].filter((x): x is string => !!x);
}

/**
 * Shares the result tables of the form with its co-organisers at `edit_data` (all of them, or only `only`). Only tables of a datahub the OWNER owns
 * are shared. A share that already exists (from the owner of the table) stays as it is.
 */
export async function shareResultTables(db: Executor, f: FormRow, only?: string[]): Promise<void> {
  const tables = resultTableIds(f);
  const people = only ?? (await editorIds(db, f.id));
  if (tables.length === 0 || people.length === 0) return;
  const r = await db.execute(sql`/*scope:system*/ SELECT t.id, t.datahub_id FROM dh_tables t JOIN dh_datahubs d ON d.id = t.datahub_id
    WHERE t.id = ANY(${`{${tables.join(",")}}`}::uuid[]) AND t.deleted_at IS NULL AND d.owner_id = ${f.ownerId}::uuid`);
  for (const t of r.rows as { id: string; datahub_id: string }[]) {
    for (const u of people) {
      if (u === f.ownerId) continue;
      await db.execute(sql`/*scope:system*/ INSERT INTO dh_shares (id, datahub_id, table_id, grantee_id, permission, created_by, source_form_id)
        VALUES (${newId()}::uuid, ${t.datahub_id}::uuid, ${t.id}::uuid, ${u}::uuid, 'edit_data', ${f.ownerId}::uuid, ${f.id}::uuid) ON CONFLICT DO NOTHING`);
    }
  }
}

/** Takes back the shares the form made for one co-organiser (or for everybody when `userId` is omitted). */
export async function unshareResultTables(db: Executor, formId: string, userId?: string): Promise<void> {
  await db.execute(sql`/*scope:system*/ DELETE FROM dh_shares WHERE source_form_id = ${formId}::uuid${userId ? sql` AND grantee_id = ${userId}::uuid` : sql``}`);
}

const MANAGE = { permission: "form:form:create" as const, menu: "form" as const, aiAllowed: false };
const Person = z.object({ user_id: Id, name: z.string(), email: z.string().nullable(), added_at: z.string().nullable() });
const FormId = z.object({ form_id: Id });
const iso = (v: unknown): string | null => (v ? (v instanceof Date ? v : new Date(String(v))).toISOString() : null);

async function listOut(db: Executor, f: FormRow, me: string) {
  const owner = (await db.execute(sql`/*scope:system*/ SELECT id, full_name, email FROM users WHERE id = ${f.ownerId}::uuid`)).rows[0] as { id: string; full_name: string; email: string | null };
  const r = await db.execute(sql`/*scope:system*/ SELECT u.id, u.full_name, u.email, e.created_at FROM form_editors e JOIN users u ON u.id = e.user_id WHERE e.form_id = ${f.id}::uuid ORDER BY e.created_at, u.full_name`);
  return {
    role: f.ownerId === me ? ("owner" as const) : ("editor" as const),
    owner: { user_id: owner.id, name: owner.full_name, email: owner.email, added_at: null },
    editors: (r.rows as { id: string; full_name: string; email: string | null; created_at: unknown }[]).map((x) => ({ user_id: x.id, name: x.full_name, email: x.email, added_at: iso(x.created_at) })),
  };
}
const ListOut = z.object({ role: z.enum(["owner", "editor"]), owner: Person, editors: z.array(Person) });

export const formEditorOperations = [
  defineQuery({
    name: "form.editor.list",
    summary: "Đồng tổ chức của form hoặc game: chủ và những người được chủ chia sẻ quyền sửa. Chủ và đồng tổ chức xem được.",
    ...MANAGE,
    input: FormId,
    output: ListOut,
    http: { method: "GET", path: "/forms/:form_id/editors" },
    handler: async (ctx, i) => listOut(ctx.db, await loadEditableForm(ctx.db, ctx.actor.userId, i.form_id), ctx.actor.userId),
  }),

  defineCommand({
    name: "form.editor.add",
    summary: "Chia sẻ quyền sửa form hoặc game cho một người (đồng tổ chức). Bảng kết quả của form được chia sẻ kèm ở mức Sửa dữ liệu.",
    description: "Chỉ chủ. Đồng tổ chức sửa bản nháp, xuất bản; với game còn chơi thử, mở phòng và dẫn phòng. Không xoá form, không thêm hay bớt đồng tổ chức, không đổi người được điền. Không chia sẻ cho Guest, tài khoản chưa kích hoạt hoặc bị khoá.",
    ...MANAGE,
    input: FormId.extend({ user_id: Id }),
    output: ListOut,
    http: { method: "POST", path: "/forms/:form_id/editors", status: 201 },
    handler: async (ctx, i) => {
      const f = await loadOwnForm(ctx.db, ctx.actor.userId, i.form_id);
      if (i.user_id === f.ownerId) throw new AppError("validation_error", "Chủ form đã có toàn quyền.", { reason: "editor_is_owner" });
      const u = (await ctx.db.execute(sql`/*scope:system*/ SELECT kind, status, roles FROM users WHERE id = ${i.user_id}::uuid`)).rows[0] as { kind: string; status: string; roles: string[] } | undefined;
      if (!u || u.kind !== "person") throw new AppError("not_found", "Không tìm thấy người này.");
      if (u.status !== "active" || u.roles.includes("guest")) throw new AppError("validation_error", "Chỉ chia sẻ được cho thành viên đang hoạt động (không phải Guest).", { reason: "editor_not_member" });
      const ins = await ctx.db.execute(sql`/*scope:system*/ INSERT INTO form_editors (form_id, user_id, added_by) VALUES (${f.id}::uuid, ${i.user_id}::uuid, ${ctx.actor.userId}::uuid) ON CONFLICT DO NOTHING RETURNING user_id`);
      if (ins.rows.length) {
        await shareResultTables(ctx.db, f, [i.user_id]);
        ctx.audit({ type: "form", id: f.id, details: { name: f.name, editor_added: i.user_id } });
      }
      return listOut(ctx.db, f, ctx.actor.userId);
    },
  }),

  defineCommand({
    name: "form.editor.remove",
    summary: "Thôi chia sẻ quyền sửa với một người. Gỡ đúng những chia sẻ bảng kết quả do form tạo; chia sẻ chủ bảng tự cấp giữ nguyên.",
    description: "Chỉ chủ. Một đồng tổ chức tự rút khỏi form của người khác cũng dùng lệnh này (chỉ rút chính mình).",
    ...MANAGE,
    input: FormId.extend({ user_id: Id }),
    output: ListOut,
    http: { method: "DELETE", path: "/forms/:form_id/editors/:user_id" },
    handler: async (ctx, i) => {
      const f = await loadEditableForm(ctx.db, ctx.actor.userId, i.form_id);
      if (f.ownerId !== ctx.actor.userId && i.user_id !== ctx.actor.userId) throw new AppError("forbidden", "Chỉ chủ form mới bớt được đồng tổ chức.");
      const del = await ctx.db.execute(sql`/*scope:system*/ DELETE FROM form_editors WHERE form_id = ${f.id}::uuid AND user_id = ${i.user_id}::uuid RETURNING user_id`);
      if (del.rows.length) {
        await unshareResultTables(ctx.db, f.id, i.user_id);
        ctx.audit({ type: "form", id: f.id, details: { name: f.name, editor_removed: i.user_id } });
      }
      return f.ownerId === ctx.actor.userId ? listOut(ctx.db, f, ctx.actor.userId) : { role: "editor" as const, owner: (await listOut(ctx.db, f, ctx.actor.userId)).owner, editors: [] };
    },
  }),

  defineQuery({
    name: "form.editor.mine",
    summary: "Form và game người khác chia sẻ quyền sửa cho tôi.",
    ...MANAGE,
    list: true,
    input: z.object({}),
    output: z.object({ id: Id, name: z.string(), kind: z.enum(["form", "game"]), owner_name: z.string(), shared_at: z.string() }),
    http: { method: "GET", path: "/forms/shared-with-me" },
    handler: async (ctx) => {
      const r = await ctx.db.execute(sql`/*scope:system*/ SELECT f.id, f.name, f.kind, u.full_name AS owner_name, e.created_at FROM form_editors e JOIN forms f ON f.id = e.form_id JOIN users u ON u.id = f.owner_id
        WHERE e.user_id = ${ctx.actor.userId}::uuid AND f.deleted_at IS NULL ORDER BY f.updated_at DESC, f.id`);
      const items = (r.rows as { id: string; name: string; kind: string; owner_name: string; created_at: unknown }[]).map((x) => ({ id: x.id, name: x.name, kind: (x.kind === "game" ? "game" : "form") as "form" | "game", owner_name: x.owner_name, shared_at: iso(x.created_at)! }));
      return { items, nextCursor: null, total: items.length };
    },
  }),
];
