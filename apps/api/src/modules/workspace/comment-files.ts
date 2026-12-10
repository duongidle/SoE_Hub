import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { files, softDelete, type Executor } from "@soe/db";
import { systemScope } from "../../auth/access";
import type { Config } from "../../config";
import type { Ctx } from "./tasks";

/**
 * Files on a comment (design module10 6: at most 5 each). The file is uploaded with Module 0 (`file.upload.init`: `FILE_MAX_BYTES`, quota of the uploader) and stays the
 * uploader's; here it is only linked to the comment (one comment per file). Whoever SEES the object of the comment downloads it (`workspace.comment.file.url` in
 * `comments.ts`, after the object check). A deleted comment, or a file taken off an edited one, sends the file to the trash of Module 0, which the nightly purge empties.
 */
export const MAX_COMMENT_FILES = 5;
export const CommentFileOut = z.object({ file_id: z.uuid(), filename: z.string(), content_type: z.string(), size_bytes: z.number() });
export type CommentFile = z.infer<typeof CommentFileOut>;
const invalid = (reason: string, message: string, details: Record<string, unknown> = {}): AppError => new AppError("validation_error", message, { reason, ...details });

/** The live files of comments (comment id -> files, oldest first). */
export async function commentFiles(db: Executor, commentIds: string[]): Promise<Map<string, CommentFile[]>> {
  const out = new Map<string, CommentFile[]>();
  if (commentIds.length === 0) return out;
  const r = await db.execute(sql`SELECT a.comment_id, a.file_id, f.filename, f.content_type, f.size_bytes FROM comment_attachments a JOIN files f ON f.id = a.file_id /*scope:system*/
    WHERE a.comment_id = ANY(${`{${commentIds.join(",")}}`}::uuid[]) AND f.deleted_at IS NULL ORDER BY a.created_at, a.file_id`);
  for (const x of r.rows as { comment_id: string; file_id: string; filename: string; content_type: string; size_bytes: number | string }[]) {
    const l = out.get(x.comment_id) ?? [];
    l.push({ file_id: x.file_id, filename: x.filename, content_type: x.content_type, size_bytes: Number(x.size_bytes) });
    out.set(x.comment_id, l);
  }
  return out;
}

/** Sends files to the trash (Module 0: restorable for the trash period, then the nightly purge deletes the bytes). Nobody else holds a link to them (one comment per file). */
async function trash(ctx: Ctx, ids: string[]): Promise<void> {
  for (const id of ids) {
    const [f] = await ctx.db.select({ version: files.version }).from(files).where(and(systemScope(), eq(files.id, id), isNull(files.deletedAt))).limit(1);
    if (!f) continue;
    await softDelete(ctx.db, files, {
      id, expectedVersion: f.version, historyTableId: "files", where: systemScope(),
      actor: { userId: ctx.actor.userId, via: ctx.actor.via, connectionId: ctx.actor.connectionId, automationId: ctx.actor.automationId },
    });
  }
}

/** Makes the files of a comment exactly `want`: new ones are checked and linked, the ones left out go to the trash. */
export async function setCommentFiles(ctx: Ctx, cfg: Config, commentId: string, want: string[]): Promise<void> {
  const ids = [...new Set(want)];
  if (ids.length > MAX_COMMENT_FILES) throw invalid("too_many_files", `Mỗi bình luận tối đa ${MAX_COMMENT_FILES} tệp.`);
  const cur = ((await ctx.db.execute(sql`SELECT a.file_id FROM comment_attachments a JOIN files f ON f.id = a.file_id /*scope:system*/ WHERE a.comment_id = ${commentId}::uuid AND f.deleted_at IS NULL`)).rows as { file_id: string }[]).map((x) => x.file_id);
  const fresh = ids.filter((x) => !cur.includes(x));
  for (const id of fresh) {
    const f = (await ctx.db.execute(sql`SELECT id, size_bytes FROM files WHERE /*scope:system*/ id = ${id}::uuid AND owner_id = ${ctx.actor.userId}::uuid AND status = 'ready' AND deleted_at IS NULL`)).rows[0] as { size_bytes: number | string } | undefined;
    if (!f) throw invalid("attachment_invalid", "File không có, chưa tải xong, hoặc không phải của bạn.", { file_id: id });
    if (Number(f.size_bytes) > cfg.FILE_MAX_BYTES) throw new AppError("payload_too_large", `File tối đa ${cfg.FILE_MAX_BYTES} byte.`, { max_bytes: cfg.FILE_MAX_BYTES });
    const used = await ctx.db.execute(sql`SELECT 1 FROM comment_attachments WHERE /*scope:system*/ file_id = ${id}::uuid`);
    if (used.rows.length > 0) throw invalid("attachment_in_use", "File này đã đính kèm vào một bình luận khác.", { file_id: id });
  }
  for (const id of fresh) await ctx.db.execute(sql`INSERT INTO comment_attachments (comment_id, file_id, added_by) VALUES (${commentId}::uuid, ${id}::uuid, ${ctx.actor.userId}::uuid) /*scope:system*/`);
  await trash(ctx, cur.filter((x) => !ids.includes(x)));
}

/** A deleted comment lets its files go to the trash. */
export async function trashCommentFiles(ctx: Ctx, commentId: string): Promise<void> {
  const cur = ((await ctx.db.execute(sql`SELECT file_id FROM comment_attachments WHERE /*scope:system*/ comment_id = ${commentId}::uuid`)).rows as { file_id: string }[]).map((x) => x.file_id);
  await trash(ctx, cur);
}
