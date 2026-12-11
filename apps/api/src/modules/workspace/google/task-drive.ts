import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { newId } from "@soe/db";
import type { Config } from "../../../config";
import { driveInfo } from "../docs";
import { emitList, emitTaskUpdated } from "../events";
import { isOpen, loadTask, logHistory, rightsOf, type Ctx } from "../tasks";
import { viewerOf } from "../visibility";
import { isDriveUrl } from "./drive";

/** Google Drive links on a task (design module10 3.10): a document of the task (kind `drive`), shown in the Documents of its list like a file but with no version. */
const MAX_DRIVE_PER_REGION = 10;
const Id = z.uuid();

export const AddDriveInput = z.object({
  id: Id,
  region: z.enum(["description", "result"]).default("description"),
  url: z.string().trim().min(1).max(2000),
  name: z.string().trim().min(1).max(200).optional(),
  drive_file_id: z.string().trim().max(200).optional(),
  drive_mime: z.string().trim().max(200).optional(),
});
export const DriveAttachOut = z.object({ doc_id: Id, name: z.string(), url: z.string(), region: z.enum(["description", "result"]), drive_file_id: z.string().nullable(), drive_mime: z.string().nullable(), drive_icon: z.string().nullable() });

/** The Drive links of a task for its detail (whoever sees the task); a link hidden from the caller by a document right is left out. Read here so a task with no list needs no list to be read. */
export async function driveOfTask(ctx: Ctx, taskId: string, userId: string): Promise<{ doc_id: string; name: string; url: string; region: "description" | "result"; drive_file_id: string | null; drive_mime: string | null; drive_icon: string | null }[]> {
  const r = await ctx.db.execute(sql`SELECT d.id, d.name, d.drive_url, d.region, d.drive_file_id, d.drive_mime, d.drive_icon FROM ws_list_docs d /*scope:system*/
    WHERE d.task_id = ${taskId}::uuid AND d.kind = 'drive' AND d.deleted_at IS NULL AND d.drive_url IS NOT NULL
      AND (d.created_by = ${userId}::uuid OR NOT EXISTS (SELECT 1 FROM ws_doc_perms p WHERE p.doc_id = d.id AND p.user_id = ${userId}::uuid AND p.kind = 'hide'))
    ORDER BY d.created_at, d.id`);
  return (r.rows as { id: string; name: string; drive_url: string; region: string; drive_file_id: string | null; drive_mime: string | null; drive_icon: string | null }[]).map((d) => ({ doc_id: d.id, name: d.name, url: d.drive_url, region: (d.region === "result" ? "result" : "description") as "description" | "result", drive_file_id: d.drive_file_id, drive_mime: d.drive_mime, drive_icon: d.drive_icon }));
}

const bad = (reason: string, message: string): AppError => new AppError("validation_error", message, { reason });

export async function addTaskDrive(ctx: Ctx, cfg: Config, i: z.output<typeof AddDriveInput>): Promise<z.infer<typeof DriveAttachOut>> {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  const r = await rightsOf(ctx, v, t);
  // The same people who write the region attach to it (as for files).
  const ok = i.region === "description" ? r.full || r.self : r.full || r.isAssignee || r.isWatcher || r.self;
  if (!ok) throw new AppError("forbidden", "Bạn không đính kèm được vào phần này của việc.", { reason: "field_forbidden", field: i.region });
  if (!isOpen(t.status)) throw bad("task_closed", "Việc đã đóng.");
  let u: URL;
  try {
    u = new URL(i.url);
  } catch {
    throw bad("bad_link", "Link không hợp lệ.");
  }
  if (!isDriveUrl(u)) throw bad("not_drive_link", "Chỉ nhận link Google Drive hoặc Google Docs (drive.google.com, docs.google.com).");
  const [c] = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM ws_list_docs /*scope:system*/ WHERE task_id = ${t.id}::uuid AND region = ${i.region} AND kind = 'drive' AND deleted_at IS NULL`)).rows as { n: number }[];
  if ((c?.n ?? 0) >= MAX_DRIVE_PER_REGION) throw bad("too_many_attachments", `Tối đa ${MAX_DRIVE_PER_REGION} link Drive ở mỗi phần.`);
  const info = await driveInfo(ctx, cfg, v.userId, { url: u.toString(), name: i.name, drive_file_id: i.drive_file_id, drive_mime: i.drive_mime });
  const id = newId();
  await ctx.db.execute(sql`INSERT INTO ws_list_docs (id, task_id, region, kind, drive_url, name, drive_file_id, drive_mime, drive_icon, created_by, updated_by) /*scope:system*/
    VALUES (${id}::uuid, ${t.id}::uuid, ${i.region}, 'drive', ${u.toString()}, ${info.name}, ${info.fileId}, ${info.mime}, ${info.icon}, ${v.userId}::uuid, ${v.userId}::uuid)`);
  const ch = [{ field: "attachment_added", old: null, new: { drive: info.name, region: i.region } }];
  await logHistory(ctx, t.id, ch);
  ctx.audit({ type: "ws_task", id: t.id, details: { action: "attachment_add", region: i.region, kind: "drive" } });
  await emitTaskUpdated(ctx, t, ch);
  await emitDocs(ctx, t.listId);
  return { doc_id: id, name: info.name, url: u.toString(), region: i.region, drive_file_id: info.fileId, drive_mime: info.mime, drive_icon: info.icon };
}

export const RemoveDriveInput = z.object({ id: Id, doc_id: Id });

export async function removeTaskDrive(ctx: Ctx, i: z.output<typeof RemoveDriveInput>): Promise<{ removed: true }> {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  const r = await rightsOf(ctx, v, t);
  const [a] = (await ctx.db.execute(sql`SELECT created_by FROM ws_list_docs /*scope:system*/ WHERE id = ${i.doc_id}::uuid AND task_id = ${t.id}::uuid AND kind = 'drive' AND deleted_at IS NULL`)).rows as { created_by: string | null }[];
  if (!a) throw new AppError("not_found", "Không tìm thấy link đính kèm.");
  if (a.created_by !== v.userId && !r.full && !r.self) throw new AppError("forbidden", "Chỉ người đính kèm hoặc người giao gỡ được link.", { reason: "field_forbidden", field: "attachments" });
  await ctx.db.execute(sql`UPDATE ws_list_docs SET deleted_at = now(), deleted_by = ${v.userId}::uuid /*scope:system*/ WHERE id = ${i.doc_id}::uuid`);
  const ch = [{ field: "attachment_removed", old: { doc_id: i.doc_id }, new: null }];
  await logHistory(ctx, t.id, ch);
  ctx.audit({ type: "ws_task", id: t.id, details: { action: "attachment_remove", kind: "drive" } });
  await emitTaskUpdated(ctx, t, ch);
  await emitDocs(ctx, t.listId);
  return { removed: true };
}

async function emitDocs(ctx: Ctx, listId: string | null): Promise<void> {
  if (!listId) return;
  const l = (await ctx.db.execute(sql`SELECT id, tree_id, owner_id, kind, name FROM ws_lists /*scope:system*/ WHERE id = ${listId}::uuid`)).rows[0] as { id: string; tree_id: string | null; owner_id: string; kind: string; name: string } | undefined;
  if (l) await emitList(ctx, { id: l.id, treeId: l.tree_id, ownerId: l.owner_id, kind: l.kind, name: l.name }, "documents_changed");
}
