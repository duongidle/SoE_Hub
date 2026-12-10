import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import type { Executor } from "@soe/db";
import type { Config } from "../../config";
import type { StorageDriver } from "../../storage/types";
import { emitTaskUpdated } from "./events";
import { isOpen, loadTask, logHistory, rightsOf, type Ctx } from "./tasks";
import { viewerOf } from "./visibility";

/**
 * Files on a task (design module10 3.10), plain files only (no versions yet). The file is uploaded with Module 0 (`file.upload.init`: size limit
 * `FILE_MAX_BYTES`, quota of the uploader) and stays the uploader's. Here it is only linked to the task; whoever SEES the task downloads it, through
 * `taskVisibleSql` (so a person who cannot see the task cannot get the file, even with its id). At most 10 files in each of the two regions.
 */
export const MAX_ATTACHMENTS_PER_REGION = 10;
const Id = z.uuid();
const invalid = (reason: string, message: string, details: Record<string, unknown> = {}): AppError => new AppError("validation_error", message, { reason, ...details });

export const AttachmentOut = z.object({ file_id: Id, region: z.enum(["description", "result"]), filename: z.string(), content_type: z.string(), size_bytes: z.number(), added_by: Id.nullable(), created_at: z.string() });

export async function attachmentsOf(db: Executor, taskId: string): Promise<z.infer<typeof AttachmentOut>[]> {
  const r = await db.execute(sql`SELECT a.file_id, a.region, f.filename, f.content_type, f.size_bytes, a.added_by, a.created_at FROM ws_task_attachments a JOIN files f ON f.id = a.file_id /*scope:system*/
    WHERE a.task_id = ${taskId}::uuid AND f.deleted_at IS NULL ORDER BY a.created_at, a.file_id`);
  return (r.rows as { file_id: string; region: "description" | "result"; filename: string; content_type: string; size_bytes: number | string; added_by: string | null; created_at: Date }[]).map((x) => ({
    file_id: x.file_id, region: x.region, filename: x.filename, content_type: x.content_type, size_bytes: Number(x.size_bytes), added_by: x.added_by, created_at: new Date(x.created_at).toISOString(),
  }));
}

export const AddAttachmentInput = z.object({ id: Id, file_id: Id, region: z.enum(["description", "result"]).default("description") });

export async function addAttachment(ctx: Ctx, cfg: Config, i: z.output<typeof AddAttachmentInput>) {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  const r = await rightsOf(ctx, v, t);
  // The same people who write the region attach to it (design 3.2: Description = giver's side; Result = receiver, followers, giver's side).
  const ok = i.region === "description" ? r.full || r.self : r.full || r.isAssignee || r.isWatcher || r.self;
  if (!ok) throw new AppError("forbidden", "Bạn không đính kèm được vào phần này của việc.", { reason: "field_forbidden", field: i.region });
  if (!isOpen(t.status)) throw invalid("task_closed", "Việc đã đóng.");
  const f = (await ctx.db.execute(sql`SELECT id, size_bytes FROM files WHERE /*scope:system*/ id = ${i.file_id}::uuid AND owner_id = ${v.userId}::uuid AND status = 'ready' AND deleted_at IS NULL`)).rows[0] as { id: string; size_bytes: number | string } | undefined;
  if (!f) throw invalid("attachment_invalid", "File không có, chưa tải xong, hoặc không phải của bạn.", { file_id: i.file_id });
  if (Number(f.size_bytes) > cfg.FILE_MAX_BYTES) throw new AppError("payload_too_large", `File tối đa ${cfg.FILE_MAX_BYTES} byte.`, { max_bytes: cfg.FILE_MAX_BYTES });
  const [c] = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM ws_task_attachments WHERE /*scope:system*/ task_id = ${t.id}::uuid AND region = ${i.region}`)).rows as { n: number }[];
  if ((c?.n ?? 0) >= MAX_ATTACHMENTS_PER_REGION) throw invalid("too_many_attachments", `Tối đa ${MAX_ATTACHMENTS_PER_REGION} tệp ở mỗi phần.`);
  const ins = await ctx.db.execute(sql`INSERT INTO ws_task_attachments (task_id, file_id, region, added_by) VALUES (${t.id}::uuid, ${i.file_id}::uuid, ${i.region}, ${v.userId}::uuid) /*scope:system*/ ON CONFLICT DO NOTHING RETURNING file_id`);
  if (ins.rows.length > 0) {
    const ch = [{ field: "attachment_added", old: null, new: { file_id: i.file_id, region: i.region } }];
    await logHistory(ctx, t.id, ch);
    ctx.audit({ type: "ws_task", id: t.id, details: { action: "attachment_add", region: i.region } });
    await emitTaskUpdated(ctx, t, ch);
  }
  return { attachments: await attachmentsOf(ctx.db, t.id) };
}

export async function removeAttachment(ctx: Ctx, i: { id: string; file_id: string }) {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  const r = await rightsOf(ctx, v, t);
  const [a] = (await ctx.db.execute(sql`SELECT added_by FROM ws_task_attachments WHERE /*scope:system*/ task_id = ${t.id}::uuid AND file_id = ${i.file_id}::uuid`)).rows as { added_by: string | null }[];
  if (!a) throw new AppError("not_found", "Không tìm thấy tệp đính kèm.");
  if (a.added_by !== v.userId && !r.full && !r.self) throw new AppError("forbidden", "Chỉ người đính kèm hoặc người giao gỡ được tệp.", { reason: "field_forbidden", field: "attachments" });
  await ctx.db.execute(sql`DELETE FROM ws_task_attachments WHERE /*scope:system*/ task_id = ${t.id}::uuid AND file_id = ${i.file_id}::uuid`);
  const ch = [{ field: "attachment_removed", old: { file_id: i.file_id }, new: null }];
  await logHistory(ctx, t.id, ch);
  ctx.audit({ type: "ws_task", id: t.id, details: { action: "attachment_remove" } });
  await emitTaskUpdated(ctx, t, ch);
  return { attachments: await attachmentsOf(ctx.db, t.id) };
}

export async function attachmentUrl(ctx: Ctx, cfg: Config, storage: StorageDriver, i: { id: string; file_id: string }) {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  // A file of the task: linked to a region (design 3.10), or held by a file field of the task (design 3.3).
  const r = await ctx.db.execute(sql`SELECT f.storage_key, f.filename, f.content_type FROM files f /*scope:system*/
    WHERE f.id = ${i.file_id}::uuid AND f.status = 'ready' AND f.deleted_at IS NULL
      AND (EXISTS (SELECT 1 FROM ws_task_attachments a WHERE a.task_id = ${t.id}::uuid AND a.file_id = f.id)
        OR EXISTS (SELECT 1 FROM ws_field_values fv JOIN ws_field_defs d ON d.id = fv.field_id WHERE fv.task_id = ${t.id}::uuid AND d.type = 'attachment' AND jsonb_typeof(fv.value) = 'array' AND fv.value ? f.id::text))`);
  const f = r.rows[0] as { storage_key: string; filename: string; content_type: string } | undefined;
  if (!f) throw new AppError("not_found", "Không tìm thấy tệp đính kèm.");
  const d = await storage.createDownloadUrl({ key: f.storage_key, filename: f.filename, contentType: f.content_type, ttlSeconds: cfg.DOWNLOAD_URL_TTL_SECONDS });
  ctx.audit({ type: "ws_task", id: t.id, details: { action: "attachment_download", file_id: i.file_id } });
  return { url: d.url, expires_at: d.expiresAt.toISOString() };
}
