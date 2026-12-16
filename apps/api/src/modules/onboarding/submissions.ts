import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, type Actor } from "@soe/shared";
import { defineQuery } from "../../core/registry";
import type { HandlerCtx } from "../../core/types";
import { loadTableAccess } from "../datahub/access";
import { effectiveType, isComputedType } from "../datahub/cell-values";
import { loadLookups, toCell, type Col, type Lookups } from "../datahub/export-job";
import { listRows } from "../datahub/rows-read";
import { TableSchema } from "../datahub/table-schema";
import { FormConfigSchema, questionsOf } from "../form/config";
import { quizColumnKeys } from "../form/quiz";
import { VERSION_COLUMN_NAME, liveColumns } from "../form/shared";
import { formsOf, ownerOf, type FormUse } from "./grants";
import { Id, guardAi, requirePlan, rights, type PlanRow } from "./shared";

type Ctx = HandlerCtx<Actor>;

const PAGE = 20;
/** Columns whose value is read from the row's standard fields (row number, who and when): the row already carries `created_at`/`updated_at`, and who is the person. */
const SYSTEM_TYPES = new Set(["row_id", "created_time", "created_by", "modified_time", "modified_by"]);
/** Columns that hold ids: their value goes out as text (names of people, labels of linked rows, names of files), never as ids. */
const NAMED_TYPES = new Set(["user", "relation", "attachment"]);
/** Result types the export helpers label only for a plain column (`toCell` and `loadLookups` look at the column's own type, `listRows` labels options by it). */
const LABELLED_BY_OWN_TYPE = new Set([...NAMED_TYPES, "single_select", "multi_select"]);

const ColumnOut = z.object({
  key: z.string(),
  name: z.string(),
  type: z.string().describe("Kiểu cột Datahub."),
  result_type: z.string().nullable().describe("Cột tính (công thức, tra cứu, gộp): kiểu kết quả."),
  as_text: z.boolean().describe("Giá trị đã là chữ để hiển thị: Người dùng = tên người (kèm thuộc tính), Liên kết = tên dòng, Đính kèm = tên file (không có link tải)."),
  display: z.record(z.string(), z.unknown()).describe("Cách hiện số (số lẻ, đơn vị) như ở lưới."),
  precision: z.number().nullable(),
  leader: z.boolean().describe("Cột của Leader (nhận xét, đánh giá): `leader_columns` của việc."),
});
const RowOut = z.object({ id: Id, created_at: z.string(), updated_at: z.string(), values: z.record(z.string(), z.unknown()).describe("Theo `key` của cột. Lựa chọn = tên lựa chọn; cột `as_text` = chữ; còn lại = giá trị lưu (số, ngày ISO, true/false).") });
const FormOut = z.object({
  form_id: Id,
  form_name: z.string(),
  table_id: Id,
  filler_column: z.string().describe("Cột Người dùng chọn ra bài của nhân sự (mặc định \"Người điền\")."),
  reason: z.enum(["missing_filler_column"]).nullable().describe("`missing_filler_column`: bảng không có cột Người dùng tên `filler_column` nên không lọc được bài của nhân sự; `rows` rỗng."),
  columns: z.array(ColumnOut).describe("Cột form ghi (câu hỏi của mọi phiên bản đã xuất bản, \"Phiên bản form\", cột điểm của bài kiểm tra) và cột của Leader. Không có cột người điền, cột riêng từng người, cột thêm tay khác vào bảng."),
  total: z.number().int(),
  rows: z.array(RowOut),
  next_cursor: z.string().nullable(),
});
type FormResult = z.infer<typeof FormOut>;

/** The forms of the plan whose table is alive (form not in the trash: `formsOf`), with their name. */
async function liveForms(ctx: Ctx, plan: PlanRow): Promise<(FormUse & { name: string; tableId: string })[]> {
  const uses = (await formsOf(ctx, plan)).filter((f): f is FormUse & { tableId: string } => !!f.tableId);
  if (!uses.length) return [];
  const rows = (await ctx.db.execute(sql`/*scope:system*/ SELECT f.id, f.name FROM forms f JOIN dh_tables t ON t.id = f.table_id AND t.deleted_at IS NULL JOIN dh_datahubs d ON d.id = t.datahub_id AND d.deleted_at IS NULL
    WHERE f.id = ANY(${`{${uses.map((u) => u.formId).join(",")}}`}::uuid[])`)).rows as { id: string; name: string }[];
  const names = new Map(rows.map((r) => [r.id, r.name]));
  return uses.filter((u) => names.has(u.formId)).map((u) => ({ ...u, name: names.get(u.formId)! }));
}

/**
 * The columns the form itself writes into its table (design module9 7: the answers), by key: the target column of every question of every published
 * version (rows handed in with an older version keep their answers; the hidden "Người điền" question is one of them), and the columns `submitResponse`
 * adds: "Phiên bản form" (found by name and type, as `submitResponse` does) and, when a version is a quiz, the score columns (`quizColumnKeys`).
 * Only published versions count: the form module writes rows with the published configuration, never the draft. A form never published wrote nothing.
 */
async function formColumns(ctx: Ctx, f: FormUse & { tableId: string }): Promise<Set<string>> {
  const versions = (await ctx.db.execute(sql`/*scope:system*/ SELECT config FROM form_versions WHERE form_id = ${f.formId}::uuid`)).rows as { config: unknown }[];
  const keys = new Set<string>();
  if (!versions.length) return keys;
  let quiz = false;
  for (const v of versions) {
    const cfg = FormConfigSchema.parse(v.config);
    for (const q of questionsOf(cfg)) if (q.column_id) keys.add(q.column_id);
    if (cfg.quiz?.enabled) quiz = true;
  }
  const cols = await liveColumns(ctx.db, f.tableId);
  const version = [...cols.values()].find((c) => c.type === "number" && c.name.toLowerCase() === VERSION_COLUMN_NAME.toLowerCase());
  if (version) keys.add(version.key);
  if (quiz) for (const k of Object.values(quizColumnKeys(cols))) if (k) keys.add(k);
  return keys;
}

/**
 * One page of the person's rows in the table of one form, read as the OWNER of the form (the viewer's own table rights play no part and nothing
 * is shared with them), cut to the rows whose filler column is the person by the row query itself (`listRows` filter, so the index on the column is used).
 */
async function formPage(ctx: Ctx, f: FormUse & { name: string; tableId: string }, staffId: string, cursor: string | undefined, limit: number): Promise<FormResult> {
  const owner = ownerOf(ctx, f.ownerId);
  const acc = await loadTableAccess(owner, f.tableId);
  const schema = await TableSchema.load(ctx.db, acc);
  const base = { form_id: f.formId, form_name: f.name, table_id: f.tableId, filler_column: f.fillerColumn };
  const filler = schema.tryResolve(f.fillerColumn);
  if (!filler || filler.deletedAt || filler.type !== "user") return { ...base, reason: "missing_filler_column", columns: [], total: 0, rows: [], next_cursor: null };
  const leader = new Set(f.leaderColumns.map((n) => schema.tryResolve(n)?.key).filter((k): k is string => !!k));
  // Only the answers and the Leader's columns (design module9 7): a column someone added to the table by hand is not part of the submission.
  const wanted = await formColumns(ctx, f);
  for (const k of leader) wanted.add(k);
  // A personal column ("mỗi người một giá trị") read as the owner would show the owner's own values: left out. So is a computed column whose result
  // would need a label the export helpers give only to a plain column (none today: datahub stores computed results as RESULT_TYPES).
  const shown = schema.alive.filter((c) => {
    if (!wanted.has(c.key) || c.key === filler.key || SYSTEM_TYPES.has(c.type) || c.storage === "person") return false;
    return !(isComputedType(c.type) && LABELLED_BY_OWN_TYPE.has(effectiveType(c)));
  });
  const asText = new Set(shown.filter((c) => NAMED_TYPES.has(effectiveType(c))).map((c) => c.key));
  const page = await listRows(ctx.db, acc, schema, { filter: { field: filler.key, op: "eq", value: staffId }, sort: "_created_at:desc", limit, cursor, includeTotal: true, labels: true });
  const cols: Col[] = shown.map((c) => ({ key: c.key, name: c.name, type: c.type, config: c.config as Record<string, unknown> }));
  const lk: Lookups = { users: new Map(), emails: new Map(), links: new Map(), files: new Map() };
  const raw = page.items as unknown as Record<string, unknown>[];
  await loadLookups(ctx.db, cols.filter((c) => asText.has(c.key)), raw, acc.datahub.ownerId, () => sql``, lk);
  const rows = page.items.map((r) => {
    const values: Record<string, unknown> = {};
    for (const c of cols) {
      const v = r.data[c.key];
      if (v === undefined || v === null) continue;
      if (!asText.has(c.key)) values[c.key] = v;
      else {
        const cell = toCell(c, v, lk);
        if (cell.kind === "text") values[c.key] = cell.v;
      }
    }
    return { id: r.id as string, created_at: new Date(r.created_at as string | Date).toISOString(), updated_at: new Date(r.updated_at as string | Date).toISOString(), values };
  });
  return {
    ...base,
    reason: null,
    columns: shown.map((c) => {
      const eff = effectiveType(c);
      return { key: c.key, name: c.name, type: c.type, result_type: eff !== c.type ? eff : null, as_text: asText.has(c.key), display: c.display, precision: typeof c.config.precision === "number" ? c.config.precision : null, leader: leader.has(c.key) };
    }),
    total: page.total ?? rows.length,
    rows,
    next_cursor: page.nextCursor ?? null,
  };
}

export const submissionOperations = [
  defineQuery({
    name: "onboarding.plan.submissions",
    summary: "Bài nộp của nhân sự trong lộ trình (tab \"Bài nộp\"): mỗi form gắn vào việc của lộ trình một nhóm, chỉ các dòng có cột người điền là nhân sự, mới nhất trước, kèm cột của Leader. Chỉ đọc.",
    description:
      "Manager của cây, Leader trực tiếp và người được chia sẻ lộ trình đọc được; nhân sự của lộ trình không đọc được (`not_found` như người không thấy lộ trình). Server đọc bảng của form bằng quyền chủ form (không theo quyền Datahub của người xem, không chia sẻ bảng cho ai) và lọc theo cột người điền " +
      "(`filler_column` của việc chia sẻ bảng, mặc định \"Người điền\"). Gỡ người theo dõi thì mất quyền ngay. Bỏ qua form đã xoá hoặc bảng đã xoá. Không gửi `form_id`: mọi form, mỗi form trang đầu; " +
      "gửi `form_id` + `cursor` (lấy `next_cursor` của form đó): trang tiếp của một form. Lộ trình mẫu hoặc chưa gắn người: danh sách rỗng. File đính kèm chỉ có tên (người xem không có quyền bảng nên không tải được).",
    permission: "onboarding:path:read",
    aiAllowed: true,
    input: z.object({
      plan_id: Id,
      form_id: Id.optional().describe("Chỉ một form (để lấy trang tiếp)."),
      cursor: z.string().max(2000).optional().describe("`next_cursor` của form `form_id`."),
      limit: z.coerce.number().int().min(1).max(100).default(PAGE),
    }),
    output: z.object({ plan_id: Id, staff_id: Id.nullable(), forms: z.array(FormOut) }),
    http: { method: "GET", path: "/onboarding/plans/:plan_id/submissions" },
    handler: async (ctx, i) => {
      await guardAi(ctx);
      const plan = await requirePlan(ctx, i.plan_id, "view");
      // The person on the plan sees the plan but not this tab (design module9 7, 8: Manager of the tree, direct Leader, followers): refused like a stranger.
      if (plan.staffId === ctx.actor.userId && !(await rights(ctx.db, plan, ctx.actor.userId)).edit) throw new AppError("not_found", "Không tìm thấy lộ trình.");
      if (i.cursor && !i.form_id) throw new AppError("validation_error", "Trang tiếp cần `form_id` của form đó.", { reason: "cursor_needs_form" });
      if (!plan.staffId || plan.isTemplate) return { plan_id: plan.id, staff_id: plan.staffId, forms: [] };
      let forms = await liveForms(ctx, plan);
      if (i.form_id) {
        forms = forms.filter((f) => f.formId === i.form_id);
        if (!forms.length) throw new AppError("not_found", "Lộ trình không có form này.");
      }
      const out: FormResult[] = [];
      for (const f of forms) out.push(await formPage(ctx, f, plan.staffId, i.form_id ? i.cursor : undefined, i.limit));
      return { plan_id: plan.id, staff_id: plan.staffId, forms: out };
    },
  }),
];
