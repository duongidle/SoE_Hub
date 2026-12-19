import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, DH_NAME_MAX, DhNameSchema } from "@soe/shared";
import { defineCommand } from "../../core/registry";
import { loadDatahubAccess, type TableAccess } from "../datahub/access";
import { createDatahubIn, createTableIn } from "../datahub/structure";
import { STRUCTURE_EVENT } from "../datahub/shared";
import type { FormConfig } from "./config";
import { loadEditableForm, shareResultTables, unshareResultTables } from "./editors";
import { matchColumns, type Unmatched } from "./io";
import { clearColumnIds, columnNameFor, createColumnsFor, ensureVersionColumn, FormOut, ownTable, saveDraft, summary } from "./ops";
import { Id, loadOwnForm, responseCount } from "./shared";

/**
 * "Chọn nơi lưu sau" (design module7 7S-5): a form is made with a name only, and the place its answers are saved is chosen, changed or taken away later.
 * One command, one transaction: the table (made, or one of the owner's), the columns, the new draft and the form row change together or not at all.
 */
const UnmatchedOut = z.object({ question_id: z.string(), label: z.string(), reason: z.enum(["no_column", "type_mismatch", "column_taken", "option_missing"]), column_name: z.string().optional() });

export const SetTableOut = z.object({
  form: FormOut,
  draft: z.unknown(),
  version: z.number().int().describe("Phiên bản của form sau khi đổi: gửi lại làm `version` ở lần đổi nơi lưu hoặc lưu nháp kế tiếp."),
  changed: z.boolean().describe("false: form đã có đúng nơi lưu này, không làm gì."),
  created_columns: z.number().int().describe("Số cột đã tạo (bảng mới: một cột cho mỗi câu cần lưu)."),
  unmatched: z.array(UnmatchedOut).describe("Bảng có sẵn: các câu chưa ghép được với cột cùng tên, kèm lý do. Chọn cột hoặc tạo cột cho từng câu (`form.question.link`, `form.question.create_columns`)."),
  republish_needed: z.boolean().describe("Form đã xuất bản trước đó: nơi lưu đã đổi nên form về trạng thái Nháp, xuất bản lại mới nhận phản hồi."),
});

export const formTableLaterOperations = [
  defineCommand({
    name: "form.form.set_table",
    summary: "Chọn, đổi hoặc bỏ nơi lưu của form (chỉ chủ form). Một trong: `datahub_id` (tạo bảng mới trong datahub của bạn, tên `table_name` hoặc tên form), `new_datahub_name` (tạo datahub mới kèm bảng), `table_id` (bảng sẵn có của bạn), `none: true` (bỏ nơi lưu).",
    description: "Bảng mới: tự tạo cột cho mọi câu cần lưu (trừ câu `param_only`). Bảng có sẵn: ghép câu với cột cùng tên và hợp kiểu, câu còn lại trong `unmatched`. Mã cột cũ của form được gỡ khi đổi bảng. Đã có phản hồi thì từ chối (`has_responses`). Form đã xuất bản: đổi nơi lưu đưa form về Nháp, xuất bản lại mới nhận bài. Không đổi được khi form gắn vào việc của lộ trình Onboarding (`form_in_use`). Luật bảng đích như lúc tạo form: bảng của chính chủ, không phải Quản lý Deal, bảng chia sẻ, bảng gộp, bảng template. Gửi `version` để biết có ai đổi trong lúc chờ (`stale_version`). Đồng tổ chức không đổi được (`table_owner_only`).",
    permission: "form:form:create",
    aiAllowed: true,
    menu: "form",
    emits: [STRUCTURE_EVENT],
    input: z.object({
      form_id: Id,
      datahub_id: Id.optional().describe("Tạo bảng mới trong datahub này."),
      new_datahub_name: DhNameSchema.optional().describe("Tạo datahub mới tên này, rồi tạo bảng trong đó."),
      table_name: z.string().trim().min(1).max(DH_NAME_MAX).optional().describe("Tên bảng mới (mặc định: tên form, thêm số nếu trùng)."),
      table_id: Id.optional().describe("Dùng bảng sẵn có của bạn."),
      none: z.literal(true).optional().describe("Bỏ nơi lưu."),
      version: z.number().int().min(1).optional().describe("Phiên bản form đã tải (`version` của lần trả về trước)."),
    }),
    output: SetTableOut,
    http: { method: "PUT", path: "/forms/:form_id/table" },
    handler: async (ctx, i) => {
      const modes = [i.datahub_id, i.new_datahub_name, i.table_id, i.none].filter((x) => x !== undefined).length;
      if (modes !== 1) throw new AppError("validation_error", "Chọn một: `datahub_id`, `new_datahub_name`, `table_id` hoặc `none`.", { reason: "table_mode" });
      if (i.table_name && !(i.datahub_id || i.new_datahub_name)) throw new AppError("validation_error", "`table_name` chỉ dùng khi tạo bảng mới.", { reason: "table_mode" });
      // Two people pressing at once: the second waits for the first, then sees the new version (and is told when it sent the old one).
      await ctx.db.execute(sql`/*scope:system*/ SELECT 1 FROM forms WHERE id = ${i.form_id}::uuid FOR UPDATE`);
      const probe = await loadEditableForm(ctx.db, ctx.actor.userId, i.form_id);
      if (probe.ownerId !== ctx.actor.userId) throw new AppError("forbidden", "Chỉ chủ form chọn nơi lưu (bảng là của chủ form).", { reason: "table_owner_only" });
      const f = await loadOwnForm(ctx.db, ctx.actor.userId, i.form_id);
      if (f.kind !== "form") throw new AppError("validation_error", "Game không chọn nơi lưu bằng lệnh này.", { reason: "not_a_form" });
      if (i.version !== undefined && i.version !== f.version) throw new AppError("conflict", "Form vừa được đổi ở nơi khác, tải lại.", { reason: "stale_version", current_version: f.version, sent_version: i.version });
      const same = i.none ? f.tableId === null : i.table_id !== undefined && i.table_id === f.tableId;
      if (same) return { form: await summary(ctx.db, f), draft: f.draft, version: f.version, changed: false, created_columns: 0, unmatched: [], republish_needed: false };
      const responses = await responseCount(ctx.db, f.id);
      if (responses > 0) throw new AppError("conflict", "Form đã có phản hồi: không đổi hay bỏ nơi lưu được, để phản hồi cũ không bị tách khỏi bảng.", { reason: "has_responses", responses });
      const used = await ctx.db.execute(sql`/*scope:system*/ SELECT 1 FROM onb_items WHERE form_id = ${f.id}::uuid LIMIT 1`);
      if (used.rows.length) throw new AppError("conflict", "Form đang gắn vào một lộ trình Onboarding: gỡ form khỏi lộ trình trước khi đổi nơi lưu.", { reason: "form_in_use" });
      // The conditions of a checkpoint read the table of the form (the id sits in the conditions JSON).
      const cond = await ctx.db.execute(sql`/*scope:system*/ SELECT 1 FROM onb_checkpoints WHERE conditions @> ${JSON.stringify([{ form_id: f.id }])}::jsonb LIMIT 1`);
      if (cond.rows.length) throw new AppError("conflict", "Form đang là điều kiện của một checkpoint Onboarding: gỡ điều kiện trước khi đổi nơi lưu.", { reason: "form_in_use" });

      let acc: TableAccess | null = null;
      let fresh = false;
      if (i.table_id) acc = await ownTable(ctx, i.table_id);
      else if (i.datahub_id || i.new_datahub_name) {
        let dhId = i.datahub_id;
        if (i.new_datahub_name) {
          if (!(await ctx.access.can("datahub:datahub:create"))) throw new AppError("forbidden", "Bạn không có quyền tạo datahub.");
          dhId = await createDatahubIn(ctx, { name: i.new_datahub_name });
        }
        const dh = await loadDatahubAccess(ctx, dhId!, "owner");
        if (dh.systemKey) throw new AppError("validation_error", "Form không ghi vào bảng của Quản lý Deal.", { reason: "form_target_deal" });
        let name = i.table_name;
        if (!name) {
          const have = await ctx.db.execute(sql`/*scope:system*/ SELECT lower(btrim(name)) AS n FROM dh_tables WHERE datahub_id = ${dh.id}::uuid AND deleted_at IS NULL`);
          name = columnNameFor(f.name, 1, new Set((have.rows as { n: string }[]).map((r) => r.n)));
        }
        acc = await createTableIn(ctx, dh, name.slice(0, DH_NAME_MAX));
        fresh = true;
      }

      // The old column ids belong to the old table: they go, whatever the new place is.
      let cfg: FormConfig = clearColumnIds(f.draft);
      let created = 0;
      let unmatched: Unmatched[] = [];
      if (acc) {
        await ensureVersionColumn(ctx, acc);
        if (fresh) {
          const made = await createColumnsFor(ctx, acc.tableId, cfg);
          cfg = made.cfg;
          created = made.created.length;
        } else {
          const m = await matchColumns(ctx, acc.tableId, cfg, { nameOf: (q) => q.label, skip: (q) => q.param_only === true });
          cfg = m.cfg;
          unmatched = m.unmatched;
        }
      }
      await saveDraft(ctx, f, cfg);
      // A published form keeps its old version, which points at the old table: it cannot take answers until it is published again.
      const published = f.publishedVersion > 0;
      await ctx.db.execute(sql`/*scope:system*/ UPDATE forms SET table_id = ${acc?.tableId ?? null}::uuid${published ? sql`, status = 'draft'` : sql``} WHERE id = ${f.id}::uuid`);
      const next = await loadOwnForm(ctx.db, ctx.actor.userId, f.id);
      // The co-organisers see the result table: the shares of the old table go, the new table is shared.
      await unshareResultTables(ctx.db, f.id);
      await shareResultTables(ctx.db, next);
      ctx.audit({ type: "form", id: f.id, details: { name: f.name, table_id: acc?.tableId ?? null, created_columns: created } });
      return { form: await summary(ctx.db, next), draft: next.draft, version: next.version, changed: true, created_columns: created, unmatched, republish_needed: published };
    },
  }),
];
