import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { newId, type Executor } from "@soe/db";
import type { Config } from "../../config";
import type { StorageDriver } from "../../storage/types";
import { createFileDoc, versionFile } from "../system/file-docs";
import { assertFileDownload, type GateCtx } from "../system/file-gate";
import { docGate } from "./doc-rights";
import { emitList, emitTaskUpdated } from "./events";
import { isOpen, loadTask, logHistory, rightsOf, type Ctx, type TaskRow } from "./tasks";
import { viewerOf } from "./visibility";

/**
 * Files on a task (design module10 3.10), plain files only (no versions yet). The file is uploaded with Module 0 (`file.upload.init`: size limit
 * `FILE_MAX_BYTES`, quota of the uploader) and stays the uploader's. Here it is only linked to the task; whoever SEES the task downloads it, through
 * `taskVisibleSql` (so a person who cannot see the task cannot get the file, even with its id). At most 10 files in each of the two regions.
 */
export const MAX_ATTACHMENTS_PER_REGION = 10;
const Id = z.uuid();
const invalid = (reason: string, message: string, details: Record<string, unknown> = {}): AppError => new AppError("validation_error", message, { reason, ...details });

/**
 * `file_id` is the file that was attached (the identity of the attachment: remove and download use it); the name, type and size are those of the version in force of its
 * document (design 2.5), `version` its number. `download_blocked`: the document is set so that this person only previews it.
 */
export const AttachmentOut = z.object({
  file_id: Id, region: z.enum(["description", "result"]), filename: z.string(), content_type: z.string(), size_bytes: z.number(), added_by: Id.nullable(), created_at: z.string(),
  doc_id: Id.nullable(), version: z.number().int().nullable(), download_blocked: z.boolean(),
});

/**
 * The files of a task. With `gate` (the caller), a document hidden from the caller is left out (design 2.5: a right set on the document applies where it shows
 * in a task too) and `download_blocked` is set from the same gate that refuses the download.
 */
export async function attachmentsOf(db: Executor, taskId: string, gate?: GateCtx): Promise<z.infer<typeof AttachmentOut>[]> {
  const r = await db.execute(sql`SELECT a.file_id, a.region, COALESCE(cf.filename, f.filename) AS filename, COALESCE(cf.content_type, f.content_type) AS content_type,
      COALESCE(cf.size_bytes, f.size_bytes) AS size_bytes, a.added_by, a.created_at, ld.id AS doc_id, cf.doc_version AS version
    FROM ws_task_attachments a JOIN files f ON f.id = a.file_id /*scope:system*/
    LEFT JOIN file_docs fd ON fd.id = f.doc_id AND fd.deleted_at IS NULL
    LEFT JOIN files cf ON cf.id = fd.current_file_id AND cf.deleted_at IS NULL
    LEFT JOIN ws_list_docs ld ON ld.file_doc_id = fd.id AND ld.deleted_at IS NULL
    WHERE a.task_id = ${taskId}::uuid AND (cf.id IS NOT NULL OR (fd.id IS NULL AND f.deleted_at IS NULL)) ORDER BY a.created_at, a.file_id`);
  const rows = r.rows as { file_id: string; region: "description" | "result"; filename: string; content_type: string; size_bytes: number | string; added_by: string | null; created_at: Date; doc_id: string | null; version: number | null }[];
  const out: z.infer<typeof AttachmentOut>[] = [];
  for (const x of rows) {
    const verdict = gate && x.doc_id ? await docGate(gate, x.file_id) : "ok";
    if (verdict === "hidden") continue;
    out.push({
      file_id: x.file_id, region: x.region, filename: x.filename, content_type: x.content_type, size_bytes: Number(x.size_bytes), added_by: x.added_by, created_at: new Date(x.created_at).toISOString(),
      doc_id: x.doc_id, version: x.version === null ? null : Number(x.version), download_blocked: verdict === "download_blocked",
    });
  }
  return out;
}

/**
 * A file attached to a task becomes a document (version 1) of the list the task is in (design 2.5): the list shows it with the task as its source. A task with
 * no list has no documents in any list yet; they show when it is given one (the list of a document is its task's list now). One file is one document: the same
 * file attached to a second task adds nothing. Nothing here decides who may attach: that is addAttachment.
 */
async function ensureTaskDoc(ctx: Ctx, t: TaskRow, fileId: string, region: "description" | "result", userId: string): Promise<void> {
  const f = (await ctx.db.execute(sql`SELECT filename, doc_id FROM files WHERE /*scope:system*/ id = ${fileId}::uuid`)).rows[0] as { filename: string; doc_id: string | null };
  if (f.doc_id) return;
  const fileDocId = newId();
  await createFileDoc(ctx.db, { id: fileDocId, fileId, ownerId: userId });
  await ctx.db.execute(sql`INSERT INTO ws_list_docs (id, task_id, region, kind, file_doc_id, name, created_by, updated_by) /*scope:system*/
    VALUES (${newId()}::uuid, ${t.id}::uuid, ${region}, 'file', ${fileDocId}::uuid, ${f.filename}, ${userId}::uuid, ${userId}::uuid)`);
  await emitTaskDocsChanged(ctx, t.listId);
}

async function emitTaskDocsChanged(ctx: Ctx, listId: string | null): Promise<void> {
  if (!listId) return;
  const l = (await ctx.db.execute(sql`SELECT id, tree_id, owner_id, kind, name FROM ws_lists WHERE /*scope:system*/ id = ${listId}::uuid`)).rows[0] as { id: string; tree_id: string | null; owner_id: string; kind: string; name: string } | undefined;
  if (l) await emitList(ctx, { id: l.id, treeId: l.tree_id, ownerId: l.owner_id, kind: l.kind, name: l.name }, "documents_changed");
}

/**
 * A file taken off its last task leaves the documents of the list: the document is removed and its versions go back to being plain files of their uploaders
 * (the file stays the uploader's, as before). A file still attached to another task keeps its document, now sourced from that task.
 */
async function releaseTaskDoc(ctx: Ctx, t: TaskRow, fileId: string): Promise<void> {
  const f = (await ctx.db.execute(sql`SELECT doc_id FROM files WHERE /*scope:system*/ id = ${fileId}::uuid`)).rows[0] as { doc_id: string | null } | undefined;
  if (!f?.doc_id) return;
  const other = (await ctx.db.execute(sql`SELECT task_id, region FROM ws_task_attachments WHERE /*scope:system*/ file_id = ${fileId}::uuid ORDER BY created_at LIMIT 1`)).rows[0] as { task_id: string; region: string } | undefined;
  if (other) {
    await ctx.db.execute(sql`UPDATE ws_list_docs SET task_id = ${other.task_id}::uuid, region = ${other.region} /*scope:system*/ WHERE file_doc_id = ${f.doc_id}::uuid AND task_id = ${t.id}::uuid AND deleted_at IS NULL`);
  } else {
    const gone = await ctx.db.execute(sql`UPDATE ws_list_docs SET deleted_at = now(), deleted_by = ${ctx.actor.userId}::uuid /*scope:system*/ WHERE file_doc_id = ${f.doc_id}::uuid AND task_id = ${t.id}::uuid AND deleted_at IS NULL RETURNING id`);
    if (gone.rows.length > 0) {
      await ctx.db.execute(sql`UPDATE files SET doc_id = NULL, doc_version = NULL, change_note = NULL /*scope:system*/ WHERE doc_id = ${f.doc_id}::uuid`);
      await ctx.db.execute(sql`UPDATE file_docs SET deleted_at = now(), deleted_by = ${ctx.actor.userId}::uuid /*scope:system*/ WHERE id = ${f.doc_id}::uuid`);
    }
  }
  await emitTaskDocsChanged(ctx, t.listId);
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
    await ensureTaskDoc(ctx, t, i.file_id, i.region, v.userId);
    const ch = [{ field: "attachment_added", old: null, new: { file_id: i.file_id, region: i.region } }];
    await logHistory(ctx, t.id, ch);
    ctx.audit({ type: "ws_task", id: t.id, details: { action: "attachment_add", region: i.region } });
    await emitTaskUpdated(ctx, t, ch);
  }
  return { attachments: await attachmentsOf(ctx.db, t.id, gateOf(ctx)) };
}

const gateOf = (ctx: Ctx): GateCtx => ({ db: ctx.db, access: ctx.access, actor: { userId: ctx.actor.userId } });

export async function removeAttachment(ctx: Ctx, i: { id: string; file_id: string }) {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  const r = await rightsOf(ctx, v, t);
  const [a] = (await ctx.db.execute(sql`SELECT added_by FROM ws_task_attachments WHERE /*scope:system*/ task_id = ${t.id}::uuid AND file_id = ${i.file_id}::uuid`)).rows as { added_by: string | null }[];
  if (!a) throw new AppError("not_found", "Không tìm thấy tệp đính kèm.");
  if (a.added_by !== v.userId && !r.full && !r.self) throw new AppError("forbidden", "Chỉ người đính kèm hoặc người giao gỡ được tệp.", { reason: "field_forbidden", field: "attachments" });
  await ctx.db.execute(sql`DELETE FROM ws_task_attachments WHERE /*scope:system*/ task_id = ${t.id}::uuid AND file_id = ${i.file_id}::uuid`);
  await releaseTaskDoc(ctx, t, i.file_id);
  const ch = [{ field: "attachment_removed", old: { file_id: i.file_id }, new: null }];
  await logHistory(ctx, t.id, ch);
  ctx.audit({ type: "ws_task", id: t.id, details: { action: "attachment_remove" } });
  await emitTaskUpdated(ctx, t, ch);
  return { attachments: await attachmentsOf(ctx.db, t.id, gateOf(ctx)) };
}

export async function attachmentUrl(ctx: Ctx, cfg: Config, storage: StorageDriver, i: { id: string; file_id: string }) {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  // A file of the task: linked to a region (design 3.10), or held by a file field of the task (design 3.3).
  const r = await ctx.db.execute(sql`SELECT f.id, f.storage_key, f.filename, f.content_type, f.doc_id FROM files f /*scope:system*/
    WHERE f.id = ${i.file_id}::uuid AND f.status = 'ready' AND (f.deleted_at IS NULL OR f.doc_id IS NOT NULL)
      AND (EXISTS (SELECT 1 FROM ws_task_attachments a WHERE a.task_id = ${t.id}::uuid AND a.file_id = f.id)
        OR EXISTS (SELECT 1 FROM ws_field_values fv JOIN ws_field_defs d ON d.id = fv.field_id WHERE fv.task_id = ${t.id}::uuid AND d.type = 'attachment' AND jsonb_typeof(fv.value) = 'array' AND fv.value ? f.id::text))`);
  let f = r.rows[0] as { id: string; storage_key: string; filename: string; content_type: string; doc_id: string | null } | undefined;
  if (!f) throw new AppError("not_found", "Không tìm thấy tệp đính kèm.");
  // A document of the list is served at the version in force; the rights set on the document (hidden, no download) apply here too.
  if (f.doc_id) {
    const cur = await versionFile(ctx.db, f.doc_id);
    f = { id: cur.id, storage_key: cur.storage_key, filename: cur.filename, content_type: cur.content_type, doc_id: f.doc_id };
  } else if ((await ctx.db.execute(sql`SELECT 1 FROM files WHERE /*scope:system*/ id = ${f.id}::uuid AND deleted_at IS NULL`)).rows.length === 0) {
    throw new AppError("not_found", "Không tìm thấy tệp đính kèm.");
  }
  await assertFileDownload(gateOf(ctx), i.file_id);
  const d = await storage.createDownloadUrl({ key: f.storage_key, filename: f.filename, contentType: f.content_type, ttlSeconds: cfg.DOWNLOAD_URL_TTL_SECONDS });
  ctx.audit({ type: "ws_task", id: t.id, details: { action: "attachment_download", file_id: i.file_id } });
  return { url: d.url, expires_at: d.expiresAt.toISOString() };
}
