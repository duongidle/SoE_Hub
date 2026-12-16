import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, toActorRef } from "@soe/shared";
import { files, softDelete, type Executor } from "@soe/db";
import type { Config } from "../../config";
import { ownedBy } from "../../auth/access";
import { defineCommand, defineQuery } from "../../core/registry";
import type { HandlerCtx } from "../../core/types";
import type { StorageDriver } from "../../storage/types";
import { fileDownloadVerdict } from "./file-gate";

/**
 * Profile pictures (Module 1 `users.avatar_file_id`, column from migration 0003). A person sets or removes their OWN picture; an Admin or a
 * Manager setting someone else's is deferred (Module 1 2.1, `update_v1.2.md`). The picture is an ordinary file of its owner (`file.upload.init`
 * / `complete`), checked here: an image (png, jpeg, webp by type AND by its first bytes), at most 2 MB. AI connections and automations cannot
 * call these (`aiAllowed: false`). A transfer of data does not hand the picture to the target (`transfer/index.ts` `fileTransferHandler`).
 * Changing a picture does not emit `org.member.changed` (it clears the metric caches and nothing about the org changed).
 */
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const AVATAR_LIST_MAX = 200;
/** A picture link lives an hour at least: lists show many faces and keep them on screen, a 5 minute link would break them. */
const AVATAR_TTL_SECONDS = 3600;

const Id = z.uuid();
const Out = z.object({ avatar_file_id: Id.nullable() });

/** Whether the first bytes are those of the declared image type: PNG `89 50 4E 47`, JPEG `FF D8 FF`, WebP `RIFF....WEBP`. */
export function imageBytesMatch(contentType: string, head: Buffer): boolean {
  if (contentType === "image/png") return head.length >= 4 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
  if (contentType === "image/jpeg") return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  if (contentType === "image/webp") return head.length >= 12 && head.toString("latin1", 0, 4) === "RIFF" && head.toString("latin1", 8, 12) === "WEBP";
  return false;
}

/**
 * The first `n` bytes of a stored object (fewer when it is shorter). Reads the WHOLE object on purpose: the S3 driver's `read` pipes the
 * response into a PassThrough, so stopping early and destroying the stream leaves the S3 socket open and out of the pool. The size is
 * already checked (at most 2 MB) before this runs, so reading it all is cheap (same way as `import-job.ts`, `file-docs.ts`).
 */
async function readHead(storage: StorageDriver, key: string, n: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of storage.read(key) as AsyncIterable<Buffer>) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks).subarray(0, n);
}

type Ctx = HandlerCtx;

/** The caller's account row, locked for the change: a person only (a service account or the system account has no picture). */
async function lockSelf(ctx: Ctx): Promise<{ avatar_file_id: string | null }> {
  const r = await ctx.db.execute(sql`SELECT kind, avatar_file_id FROM users WHERE id = ${ctx.actor.userId}::uuid FOR UPDATE`);
  const u = r.rows[0] as { kind: string; avatar_file_id: string | null } | undefined;
  if (!u) throw new AppError("not_found", "Không tìm thấy tài khoản.");
  if (u.kind !== "person") throw new AppError("forbidden", "Chỉ tài khoản người dùng có ảnh đại diện.", { reason: "avatar_not_person" });
  return { avatar_file_id: u.avatar_file_id };
}

async function writeAvatar(ctx: Ctx, fileId: string | null): Promise<void> {
  await ctx.db.execute(sql`UPDATE users SET avatar_file_id = ${fileId}::uuid, version = version + 1, updated_at = now(), updated_by = ${ctx.actor.userId}::uuid WHERE id = ${ctx.actor.userId}::uuid`);
}

/** The old picture goes to the trash of its owner (restorable like any file), the way `file.delete` does. Already gone: nothing to do. */
async function trashOld(ctx: Ctx, fileId: string | null): Promise<void> {
  if (!fileId) return;
  const r = await ctx.db.execute(sql`SELECT version FROM files WHERE ${ownedBy(sql.raw("owner_id"), ctx.actor.userId)} AND id = ${fileId}::uuid AND deleted_at IS NULL`);
  const f = r.rows[0] as { version: number } | undefined;
  if (!f) return;
  await softDelete(ctx.db, files, { id: fileId, expectedVersion: Number(f.version), actor: toActorRef(ctx.actor), historyTableId: "files", where: ownedBy(files.ownerId, ctx.actor.userId) });
}

/** The new picture: the caller's own file, uploaded, not deleted, png/jpeg/webp by type and by its first bytes, at most 2 MB. */
async function checkAvatarFile(db: Executor, storage: StorageDriver, userId: string, fileId: string): Promise<void> {
  const r = await db.execute(sql`SELECT storage_key, content_type, size_bytes FROM files WHERE ${ownedBy(sql.raw("owner_id"), userId)} AND id = ${fileId}::uuid AND status = 'ready' AND deleted_at IS NULL`);
  const f = r.rows[0] as { storage_key: string; content_type: string; size_bytes: number } | undefined;
  if (!f) throw new AppError("validation_error", "Ảnh không có, chưa tải xong, hoặc không phải của bạn.", { reason: "avatar_invalid", file_id: fileId });
  if (!(AVATAR_TYPES as readonly string[]).includes(f.content_type)) throw new AppError("validation_error", "Ảnh đại diện phải là PNG, JPEG hoặc WebP.", { reason: "avatar_not_image", file_id: fileId, allowed: AVATAR_TYPES });
  if (Number(f.size_bytes) > AVATAR_MAX_BYTES) throw new AppError("validation_error", "Ảnh đại diện tối đa 2 MB.", { reason: "avatar_too_large", file_id: fileId, max_bytes: AVATAR_MAX_BYTES });
  if (!imageBytesMatch(f.content_type, await readHead(storage, f.storage_key, 12))) {
    throw new AppError("validation_error", "Nội dung file không phải ảnh PNG, JPEG hoặc WebP.", { reason: "avatar_not_image", file_id: fileId, allowed: AVATAR_TYPES });
  }
}

export function avatarOperations(cfg: Config, storage: StorageDriver) {
  return [
    defineCommand({
      name: "account.avatar.set",
      summary: "Đặt ảnh đại diện của chính mình: một file ảnh của mình đã tải lên (PNG, JPEG hoặc WebP, tối đa 2 MB). Ảnh cũ vào thùng rác.",
      description: "Tải ảnh lên bằng `file.upload.init` + `file.upload.complete`, rồi gửi `file_id`. Chỉ người thật gọi được (kết nối AI, automation bị từ chối).",
      permission: "system:whoami",
      aiAllowed: false,
      input: z.object({ file_id: Id }),
      output: Out,
      http: { method: "PUT", path: "/me/avatar" },
      handler: async (ctx, i) => {
        const me = await lockSelf(ctx);
        // Checked even when it is the current picture: a picture deleted since then is refused, not reported as set.
        await checkAvatarFile(ctx.db, storage, ctx.actor.userId, i.file_id);
        if (me.avatar_file_id === i.file_id) return { avatar_file_id: i.file_id };
        await writeAvatar(ctx, i.file_id);
        await trashOld(ctx, me.avatar_file_id);
        ctx.audit({ type: "user", id: ctx.actor.userId, details: { avatar_file_id: i.file_id, previous_file_id: me.avatar_file_id } });
        return { avatar_file_id: i.file_id };
      },
    }),

    defineCommand({
      name: "account.avatar.clear",
      summary: "Gỡ ảnh đại diện của chính mình (ảnh vào thùng rác); giao diện hiện chữ cái đầu của tên.",
      permission: "system:whoami",
      aiAllowed: false,
      input: z.object({}),
      output: Out,
      http: { method: "DELETE", path: "/me/avatar" },
      handler: async (ctx) => {
        const me = await lockSelf(ctx);
        if (!me.avatar_file_id) return { avatar_file_id: null };
        await writeAvatar(ctx, null);
        await trashOld(ctx, me.avatar_file_id);
        ctx.audit({ type: "user", id: ctx.actor.userId, details: { avatar_file_id: null, previous_file_id: me.avatar_file_id } });
        return { avatar_file_id: null };
      },
    }),

    defineQuery({
      name: "people.avatar.list",
      summary: `Link ảnh đại diện (hạn 1 giờ) của nhiều người theo mã, cách nhau dấu phẩy, tối đa ${AVATAR_LIST_MAX}. Chỉ trả người có ảnh.`,
      description: "Người không có ảnh, ảnh đã xoá hay chưa tải xong thì không có trong `items` (giao diện hiện chữ cái đầu). Guest chỉ nhận ảnh của chính mình; mã khác bị bỏ qua.",
      permission: "system:whoami",
      aiAllowed: false,
      audit: "none",
      input: z.object({ ids: z.string().transform((s) => [...new Set(s.split(",").map((x) => x.trim()).filter(Boolean))]).pipe(z.array(Id).max(AVATAR_LIST_MAX)) }),
      output: z.object({ items: z.array(z.object({ user_id: Id, url: z.string() })) }),
      http: { method: "GET", path: "/people/avatars" },
      handler: async (ctx, i) => {
        // A person outside the org (Guest: no `datahub:datahub:use`) sees no one else's face.
        const member = (await ctx.access.permissions()).has("datahub:datahub:use");
        const ids = member ? i.ids : i.ids.filter((id) => id === ctx.actor.userId);
        if (ids.length === 0) return { items: [] };
        const r = await ctx.db.execute(sql`SELECT u.id AS user_id, f.id AS file_id, f.storage_key, f.filename, f.content_type
          FROM users u JOIN files f ON f.id = u.avatar_file_id AND f.owner_id = u.id
          WHERE /*scope:system*/ u.id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND f.status = 'ready' AND f.deleted_at IS NULL`);
        const rows = r.rows as { user_id: string; file_id: string; storage_key: string; filename: string; content_type: string }[];
        const ttl = Math.max(cfg.DOWNLOAD_URL_TTL_SECONDS, AVATAR_TTL_SECONDS);
        const items: { user_id: string; url: string }[] = [];
        for (const f of rows) {
          // The picture reaches people other than its owner, so the file gates apply (a file hidden by another module is left out, not an error).
          if ((await fileDownloadVerdict(ctx, f.file_id)) !== "ok") continue;
          const d = await storage.createDownloadUrl({ key: f.storage_key, filename: f.filename, contentType: f.content_type, ttlSeconds: ttl, inline: true });
          items.push({ user_id: f.user_id, url: d.url });
        }
        return { items };
      },
    }),
  ];
}
