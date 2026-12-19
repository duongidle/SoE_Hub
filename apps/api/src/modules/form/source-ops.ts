import { z } from "zod";
import { AppError } from "@soe/shared";
import { defineCommand, defineQuery } from "../../core/registry";
import { TableSchema } from "../datahub/table-schema";
import { allowedOps } from "@soe/db";
import { SourceSchema, type FormConfig } from "./config";
import { loadEditableForm } from "./editors";
import { lookupView } from "./fill";
import { INTERNAL_APIS, internalApiOn } from "./internal-apis";
import { ownTable, ownTargetTables } from "./ops";
import { columnUnusable, fieldTypeOf, PARAM_INPUTS, paramOps, runSource, SOURCE_TABLE_MESSAGE } from "./sources";
import { Id } from "./shared";

/** What the editor of a form needs to set a data source up (design module7 2.5, 7S-2). Everything here is for the OWNER of the form: it lists the owner's tables and columns. */
const MANAGE = { permission: "form:form:create" as const, aiAllowed: true, menu: "form" as const };

export const formSourceOperations = [
  defineQuery({
    name: "form.source.tables",
    summary: "Bảng dùng được làm nguồn dữ liệu của form: bảng của chính tôi, gom theo datahub (không có Quản lý Deal, bảng người khác chia sẻ, bảng gộp, bảng template, bảng đã xoá).",
    ...MANAGE,
    input: z.object({}),
    output: z.array(z.object({ datahub_id: Id, datahub_name: z.string(), tables: z.array(z.object({ id: Id, name: z.string() })) })),
    http: { method: "GET", path: "/forms/source-tables" },
    handler: (ctx) => ownTargetTables(ctx),
  }),

  defineQuery({
    name: "form.source.columns",
    summary: "Cột của một bảng nguồn: tên, kiểu, dùng được không, phép so sánh hợp lệ cho điều kiện cố định và cho từng kiểu câu hỏi tham số, lựa chọn của cột chọn.",
    description: "Chỉ bảng của chính tôi (cùng luật với khi lưu nguồn). `key` là mã cột dùng trong `fixed`, `params[].column_id`, `fields[].column_id`. `param_ops` là { kiểu câu hỏi: [phép so sánh] }; kiểu không có trong đó thì không làm tham số cho cột này.",
    ...MANAGE,
    aiAllowed: false, // reads rows or columns of any table of the owner: closed to connections (Module 5 3.5)
    input: z.object({ table_id: Id }),
    output: z.object({
      table_id: Id,
      columns: z.array(z.object({
        key: z.string(),
        name: z.string(),
        type: z.string(),
        usable: z.boolean(),
        reason: z.string().nullable(),
        field_type: z.string().nullable().describe("Kiểu lọc của cột: text, number, date, datetime, boolean, enum, set."),
        fixed_ops: z.array(z.string()).describe("Phép so sánh dùng trong điều kiện cố định."),
        param_ops: z.record(z.string(), z.array(z.string())),
        options: z.array(z.object({ id: z.string(), name: z.string(), color: z.string().nullable() })),
      })),
    }),
    http: { method: "GET", path: "/forms/source-columns" },
    handler: async (ctx, i) => {
      let acc;
      try {
        acc = await ownTable(ctx, i.table_id);
      } catch (e) {
        if (e instanceof AppError) throw new AppError("validation_error", SOURCE_TABLE_MESSAGE, { reason: "source_table_forbidden" });
        throw e;
      }
      const schema = await TableSchema.load(ctx.db, acc);
      return {
        table_id: i.table_id,
        columns: schema.alive.map((c) => {
          const why = columnUnusable(c);
          const ft = why ? null : fieldTypeOf(schema, c);
          const opts = ((c.config as { options?: { id: string; name: string; color?: string }[] } | null)?.options ?? []).map((o) => ({ id: o.id, name: o.name, color: o.color ?? null }));
          const pops: Record<string, string[]> = {};
          if (ft) for (const input of PARAM_INPUTS) if (paramOps(input, ft).length) pops[input] = paramOps(input, ft);
          return { key: c.key, name: c.name, type: c.type, usable: !why && !!ft, reason: why ?? (ft ? null : "không lọc được"), field_type: ft, fixed_ops: ft ? [...allowedOps(ft)] : [], param_ops: pops, options: opts };
        }),
      };
    },
  }),

  defineQuery({
    name: "form.source.internal_apis",
    summary: "Danh sách API nội bộ form được dùng làm nguồn (chỉ đọc): tham số, trường kết quả, đang bật hay tắt.",
    description: "Khai báo trong mã. `enabled` = false khi Admin đã tắt (cài đặt hệ thống `form.internal_apis`).",
    ...MANAGE,
    input: z.object({}),
    output: z.array(z.object({
      operation: z.string(),
      label: z.string(),
      description: z.string(),
      enabled: z.boolean(),
      params: z.array(z.object({ name: z.string(), label: z.string(), type: z.enum(["text", "enum", "id"]), values: z.array(z.string()).nullable(), required: z.boolean(), description: z.string() })),
      fields: z.array(z.object({ path: z.string(), label: z.string(), type: z.string() })),
    })),
    http: { method: "GET", path: "/forms/source-apis" },
    handler: async (ctx) =>
      Promise.all(
        INTERNAL_APIS.map(async (a) => ({
          operation: a.operation,
          label: a.label,
          description: a.description,
          enabled: await internalApiOn(ctx.db, a.operation),
          params: a.params.map((p) => ({ name: p.name, label: p.label, type: p.type, values: p.values ? [...p.values] : null, required: p.required === true, description: p.description })),
          fields: a.fields.map((f) => ({ path: f.path, label: f.label, type: f.type })),
        })),
      ),
  }),

  defineCommand({
    name: "form.source.preview",
    summary: "Chạy thử một nguồn của bản nháp với câu trả lời thử, thấy mọi trường (không chỉ trường form dùng) và lý do khi lỗi.",
    description: "Chủ form và đồng tổ chức. Đồng tổ chức chỉ chạy thử nguồn đã lưu trong bản nháp. Chủ form có thể gửi thêm `source` chưa lưu (thay nguồn cùng mã, hoặc thêm mới) để thử trước khi lưu. Không ghi dữ liệu. Chạy bằng quyền của chủ form, cùng luật bảng như khi lưu.",
    ...MANAGE,
    aiAllowed: false, // reads rows or columns of any table of the owner: closed to connections (Module 5 3.5)
    audit: "none",
    readOnly: true, // waits on the network (an external API): no transaction, no connection held
    input: z.object({ form_id: Id, source_id: z.string().max(60), answers: z.record(z.string().max(60), z.unknown()).default({}), source: SourceSchema.optional(), cursor: z.string().max(10).optional() }),
    output: z.object({
      status: z.enum(["ok", "incomplete", "error"]),
      items: z.array(z.object({ id: z.string(), values: z.record(z.string(), z.unknown()) })),
      fields: z.array(z.object({ key: z.string(), label: z.string(), type: z.string(), options: z.array(z.object({ name: z.string(), color: z.string().nullable() })).optional() })),
      total: z.number().int().nullable(),
      next_cursor: z.string().nullable(),
      missing: z.array(z.string()),
      message: z.string().nullable(),
      detail: z.string().nullable().describe("Lý do cụ thể (chỉ người soạn form thấy)."),
    }),
    http: { method: "POST", path: "/forms/:form_id/sources/preview" },
    handler: async (ctx, i) => {
      const f = await loadEditableForm(ctx.db, ctx.actor.userId, i.form_id);
      let cfg: FormConfig = f.draft;
      if (i.source) {
        if (f.ownerId !== ctx.actor.userId) throw new AppError("forbidden", "Chỉ chủ form mới thử nguồn chưa lưu.", { reason: "sources_owner_only" });
        const rest = (cfg.sources ?? []).filter((x) => x.id !== i.source!.id);
        cfg = { ...cfg, sources: [...rest, i.source] };
      }
      const r = await runSource(ctx, f, cfg, i.source?.id ?? i.source_id, i.answers, { cursor: i.cursor, all: true });
      return { ...lookupView(r), detail: r.status === "error" ? r.detail ?? null : null };
    },
  }),
];
