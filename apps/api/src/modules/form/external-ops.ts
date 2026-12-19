import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { newId, systemSettings } from "@soe/db";
import { encrypt } from "../../auth/crypto";
import { defineCommand, defineQuery } from "../../core/registry";
import type { Config } from "../../config";
import { readSetting } from "../system/settings-catalog";
import { loadEditableForm } from "./editors";
import { EXTERNAL_SETTING, loadCredential, probeExternal, setExternalRuntime } from "./external";
import { credentialNameProblem, parseTarget } from "./external-request";
import { FORM_API_SETTING, INTERNAL_APIS, internalApiOn } from "./internal-apis";
import { SourceSchema, type ExternalSource } from "./config";
import { lookupAllowed } from "./sources";
import { Id, type FormRow } from "./shared";

/**
 * The key of an "API bên ngoài" source, the "Gọi thử" button and the Admin switches (design module7 2.5, 7S-4).
 * The key is entered on the web by the OWNER of the form only (a co-organiser, an AI connection or an automation cannot), kept encrypted, tied to the domain it was saved for, and never returned:
 * only the last four characters (`masked`) come back. No audit detail, no log line and no error carries it.
 */
const MANAGE = { permission: "form:form:create" as const, aiAllowed: false, menu: "form" as const };
const MAX_KEYS_PER_FORM = 10;

const CredentialOut = z.object({
  id: Id,
  name: z.string(),
  host: z.string().describe("Tên miền key được gắn lúc lưu. Đổi địa chỉ của nguồn sang tên miền khác thì key không được gửi."),
  send_in: z.enum(["header", "query"]),
  param_name: z.string(),
  prefix: z.string(),
  masked: z.string().describe("Bản che: chỉ bốn ký tự cuối. Không có cách xem lại key."),
  used_by: z.array(z.string()).describe("Mã các nguồn của bản nháp đang dùng key này."),
  updated_at: z.date(),
});

async function ownerForm(ctx: { db: Parameters<typeof loadEditableForm>[0]; actor: { userId: string } }, formId: string): Promise<FormRow> {
  const f = await loadEditableForm(ctx.db, ctx.actor.userId, formId);
  if (f.ownerId !== ctx.actor.userId) throw new AppError("forbidden", "Chỉ chủ form mới đặt key hay gọi thử API bên ngoài.", { reason: "sources_owner_only" });
  return f;
}

const usedBy = (f: FormRow, id: string): string[] => (f.draft.sources ?? []).filter((s) => s.kind === "external" && s.credential_id === id).map((s) => s.id);
const maskOf = (secret: string): string => (secret.length >= 8 ? "••••" + secret.slice(-4) : "••••");

type CredRow = NonNullable<Awaited<ReturnType<typeof loadCredential>>>;
const credOut = (c: CredRow, f: FormRow) => ({ id: c.id, name: c.name, host: c.host, send_in: c.sendIn, param_name: c.paramName, prefix: c.prefix, masked: c.masked, used_by: usedBy(f, c.id), updated_at: c.updatedAt });

const ProbeIn = z.object({
  form_id: Id,
  source: SourceSchema,
  samples: z.record(z.string().max(40), z.union([z.string().max(300), z.number(), z.boolean()])).default({}).describe("Giá trị mẫu cho các tham số lấy từ câu hỏi, theo tên tham số."),
});

export function formExternalOperations(cfg: Config) {
  setExternalRuntime({ authSecret: cfg.AUTH_SECRET, appEnv: cfg.APP_ENV });
  return [
    defineCommand({
      name: "form.source.credential.set",
      summary: "Đặt hoặc thay key của một API bên ngoài (chỉ chủ form, chỉ trên web).",
      description: "Không gửi `credential_id` thì tạo key mới (tối đa 10 key mỗi form); gửi thì thay key đó. `url` là địa chỉ của nguồn: key được gắn với tên miền của địa chỉ này và chỉ gửi tới đúng tên miền đó (chuyển hướng sang tên miền khác thì bỏ key). `send_in`: `header` (tên header, ví dụ Authorization hoặc X-API-Key; `prefix` ví dụ \"Bearer \") hoặc `query` (tên tham số URL). Key mã hoá ở server, không bao giờ trả lại, không vào nhật ký. Đặt `credential_id` của kết quả vào `credential_id` của nguồn rồi lưu form. Đồng tổ chức, kết nối AI và automation không đặt được.",
      ...MANAGE,
      input: z.object({
        form_id: Id,
        credential_id: Id.optional(),
        name: z.string().trim().max(60).default(""),
        url: z.string().trim().max(500),
        send_in: z.enum(["header", "query"]),
        param_name: z.string().trim().min(1).max(60),
        prefix: z.string().max(30).regex(/^[\x20-\x7e]*$/, "Tiền tố chỉ gồm ký tự in được.").default(""),
        secret: z.string().min(1).max(2000).regex(/^[\x20-\x7e]+$/, "Key chỉ gồm ký tự in được, không xuống dòng."),
      }),
      output: CredentialOut,
      http: { method: "POST", path: "/forms/:form_id/source-credentials" },
      handler: async (ctx, i) => {
        const f = await ownerForm(ctx, i.form_id);
        const target = parseTarget(i.url);
        if (typeof target === "string") throw new AppError("validation_error", target, { reason: "source_url_invalid" });
        const bad = credentialNameProblem(i.send_in, i.param_name);
        if (bad) throw new AppError("validation_error", bad, { reason: "credential_name_invalid" });
        const enc = encrypt(cfg.AUTH_SECRET, i.secret);
        const masked = maskOf(i.secret);
        let id = i.credential_id;
        if (id) {
          if (!(await loadCredential(ctx.db, f.id, id))) throw new AppError("not_found", "Không tìm thấy key.");
          await ctx.db.execute(sql`/*scope:system*/ UPDATE form_source_credentials SET name = ${i.name}, host = ${target.host}, send_in = ${i.send_in}, param_name = ${i.param_name}, prefix = ${i.prefix}, secret_enc = ${enc}, masked = ${masked}, updated_at = now() WHERE id = ${id}::uuid AND form_id = ${f.id}::uuid`);
        } else {
          const n = (await ctx.db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM form_source_credentials WHERE form_id = ${f.id}::uuid`)).rows[0] as { n: number };
          if (n.n >= MAX_KEYS_PER_FORM) throw new AppError("validation_error", "Mỗi form tối đa " + MAX_KEYS_PER_FORM + " key. Xoá bớt key không dùng.", { reason: "too_many_keys" });
          const r = await ctx.db.execute(sql`/*scope:system*/ INSERT INTO form_source_credentials (id, form_id, name, host, send_in, param_name, prefix, secret_enc, masked, created_by) VALUES (${newId()}::uuid, ${f.id}::uuid, ${i.name}, ${target.host}, ${i.send_in}, ${i.param_name}, ${i.prefix}, ${enc}, ${masked}, ${ctx.actor.userId}::uuid) RETURNING id`);
          id = (r.rows[0] as { id: string }).id;
        }
        ctx.audit({ type: "form", id: f.id, details: { credential_id: id, host: target.host, send_in: i.send_in, param_name: i.param_name, replaced: !!i.credential_id } });
        return credOut((await loadCredential(ctx.db, f.id, id))!, f);
      },
    }),

    defineQuery({
      name: "form.source.credential.list",
      summary: "Danh sách key API của form (chỉ bản che, chỉ chủ form).",
      ...MANAGE,
      input: z.object({ form_id: Id }),
      output: z.object({ items: z.array(CredentialOut) }),
      http: { method: "GET", path: "/forms/:form_id/source-credentials" },
      handler: async (ctx, i) => {
        const f = await ownerForm(ctx, i.form_id);
        const r = await ctx.db.execute(sql`/*scope:system*/ SELECT id FROM form_source_credentials WHERE form_id = ${f.id}::uuid ORDER BY created_at`);
        const items = [];
        for (const x of r.rows as { id: string }[]) items.push(credOut((await loadCredential(ctx.db, f.id, x.id))!, f));
        return { items };
      },
    }),

    defineCommand({
      name: "form.source.credential.delete",
      summary: "Xoá một key API của form. Nguồn đang dùng nó báo lỗi cho tới khi nhập key mới.",
      ...MANAGE,
      input: z.object({ form_id: Id, credential_id: Id }),
      output: z.object({ credential_id: Id, deleted: z.literal(true) }),
      http: { method: "DELETE", path: "/forms/:form_id/source-credentials/:credential_id" },
      handler: async (ctx, i) => {
        const f = await ownerForm(ctx, i.form_id);
        const c = await loadCredential(ctx.db, f.id, i.credential_id);
        if (!c) throw new AppError("not_found", "Không tìm thấy key.");
        await ctx.db.execute(sql`/*scope:system*/ DELETE FROM form_source_credentials WHERE id = ${c.id}::uuid AND form_id = ${f.id}::uuid`);
        ctx.audit({ type: "form", id: f.id, details: { credential_id: c.id, host: c.host, deleted: true } });
        return { credential_id: c.id, deleted: true as const };
      },
    }),

    defineCommand({
      name: "form.source.probe",
      summary: "Gọi thử một API bên ngoài với giá trị mẫu: tìm danh sách kết quả và liệt kê mọi trường (cả trường lồng nhau, dạng khach_hang.ten), đoán kiểu, trả vài giá trị mẫu.",
      description: "Chỉ chủ form (dùng key đã lưu nếu nguồn có `credential_id`). Không ghi dữ liệu form, không dùng bộ nhớ đệm, không tính vào lỗi liên tiếp. Tối đa 10 lần mỗi phút. Cùng luật chặn địa chỉ nội bộ, https, cổng 443, 10 giây, 1 MB như khi chạy thật. `status: error` kèm `reason`: source_off, credential_missing, credential_host, api_blocked, api_status, api_timeout, api_network, api_too_large, api_redirects, api_not_json, api_list_missing, param_invalid, source_busy.",
      ...MANAGE,
      audit: "none",
      readOnly: true, // waits on the network: no transaction, no connection held
      input: ProbeIn,
      output: z.object({
        status: z.enum(["ok", "error"]),
        reason: z.string().nullable(),
        message: z.string().nullable(),
        list_path: z.string().nullable().describe("Chỗ lấy danh sách trong JSON (\"\" = chính JSON là danh sách)."),
        total: z.number().int().nullable().describe("Số kết quả trong danh sách tìm thấy."),
        fields: z.array(z.object({ path: z.string(), label: z.string(), type: z.enum(["text", "number", "currency", "percent", "date", "url", "label"]), samples: z.array(z.unknown()) })),
        warnings: z.array(z.string()),
        called: z.boolean().describe("Có gọi được tới API không (false: hết giờ, bị chặn, sai tên miền...)."),
        http_status: z.number().int().nullable(),
        duration_ms: z.number().int().nullable(),
        content_type: z.string().nullable(),
        body_kind: z.enum(["empty", "html", "text", "json"]).nullable(),
        body_preview: z.string().nullable().describe("Khoảng 2.000 ký tự đầu của phản hồi dạng chữ thuần (key bị thay bằng ••••); chỉ chủ form thấy, không ghi log."),
        data: z.enum(["list", "object", "empty", "no_list", "not_json"]).nullable().describe("list: nhiều kết quả; object: phản hồi là một kết quả; empty: danh sách rỗng; no_list: JSON không có danh sách; not_json: văn bản, trang web hoặc trống."),
      }),
      http: { method: "POST", path: "/forms/:form_id/sources/probe" },
      handler: async (ctx, i) => {
        const f = await ownerForm(ctx, i.form_id);
        if (i.source.kind !== "external") throw new AppError("validation_error", "Chỉ gọi thử nguồn API bên ngoài.", { reason: "source_not_external" });
        if (!lookupAllowed("probe:" + ctx.actor.userId, 10)) throw new AppError("rate_limited", "Gọi thử quá nhiều, đợi một phút.", { reason: "probe_rate" });
        return probeExternal(ctx, f, i.source as ExternalSource, i.samples);
      },
    }),

    defineQuery({
      name: "form.admin.source_settings.get",
      summary: "Admin: công tắc API bên ngoài của toàn hệ thống và công tắc từng API nội bộ cho nguồn dữ liệu của form.",
      permission: "system:setting:read",
      aiAllowed: true,
      input: z.object({}),
      output: z.object({ external_enabled: z.boolean(), internal_apis: z.array(z.object({ operation: z.string(), label: z.string(), enabled: z.boolean() })) }),
      http: { method: "GET", path: "/form-admin/source-settings" },
      handler: async (ctx) => ({
        external_enabled: await readSetting(ctx.db, EXTERNAL_SETTING),
        internal_apis: await Promise.all(INTERNAL_APIS.map(async (a) => ({ operation: a.operation, label: a.label, enabled: await internalApiOn(ctx.db, a.operation) }))),
      }),
    }),

    defineCommand({
      name: "form.admin.source_settings.set",
      summary: "Admin: bật hoặc tắt API bên ngoài của toàn hệ thống và/hoặc từng API nội bộ cho nguồn dữ liệu của form.",
      description: "Chỉ gửi phần muốn đổi. `internal_apis` là { tên API: true|false }, chỉ nhận API có trong danh sách. Tắt API bên ngoài thì mọi nguồn loại này báo lỗi ngay, key vẫn giữ. Ghi nhật ký.",
      permission: "system:setting:write",
      aiAllowed: false,
      input: z.object({ external_enabled: z.boolean().optional(), internal_apis: z.record(z.string().max(80), z.boolean()).optional() }),
      output: z.object({ external_enabled: z.boolean(), internal_apis: z.array(z.object({ operation: z.string(), label: z.string(), enabled: z.boolean() })) }),
      http: { method: "PUT", path: "/form-admin/source-settings" },
      handler: async (ctx, i) => {
        const put = async (key: string, value: unknown) => {
          await ctx.db
            .insert(systemSettings)
            .values({ key, value: value as never, createdBy: ctx.actor.userId, updatedBy: ctx.actor.userId })
            .onConflictDoUpdate({ target: systemSettings.key, set: { value: value as never, updatedBy: ctx.actor.userId, updatedAt: new Date(), deletedAt: null, version: sql`${systemSettings.version} + 1` } });
        };
        const changed: Record<string, unknown> = {};
        if (i.external_enabled !== undefined) {
          await put(EXTERNAL_SETTING.key, i.external_enabled);
          changed.external_enabled = i.external_enabled;
        }
        if (i.internal_apis) {
          const known = new Set(INTERNAL_APIS.map((a) => a.operation));
          for (const k of Object.keys(i.internal_apis)) if (!known.has(k)) throw new AppError("validation_error", "API nội bộ \"" + k + "\" không có trong danh sách.", { reason: "source_api_unknown" });
          const now = await readSetting(ctx.db, FORM_API_SETTING);
          await put(FORM_API_SETTING.key, { ...now, ...i.internal_apis });
          changed.internal_apis = i.internal_apis;
        }
        ctx.audit({ type: "system_setting", details: { keys: Object.keys(changed), changes: changed } });
        return {
          external_enabled: await readSetting(ctx.db, EXTERNAL_SETTING),
          internal_apis: await Promise.all(INTERNAL_APIS.map(async (a) => ({ operation: a.operation, label: a.label, enabled: await internalApiOn(ctx.db, a.operation) }))),
        };
      },
    }),
  ];
}
