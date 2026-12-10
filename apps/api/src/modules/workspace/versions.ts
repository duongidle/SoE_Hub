import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { defineCommand, defineQuery } from "../../core/registry";
import { purgeContentVersions, VERSION_OBJECTS, VERSION_REGIONS, type VersionObject, type VersionRegion } from "./content-versions";
import { loadList, setListNote } from "./lists";
import { loadTask, setContent, REGIONS, type Ctx } from "./tasks";
import { viewerOf } from "./visibility";

export { purgeContentVersions };

/**
 * Reading and restoring the versions of a content (design module10 3.2, 3.8; Stage 10I). Who sees the task or the list sees its versions (the object check
 * runs first: an object the caller does not see is `not_found`, so a version id leaks nothing). A restore is a normal save of the old content by the caller (same
 * rights as writing the region, same overwrite guard by `version`), so it makes a NEW version and the audit log gets the region and the version, never the text.
 * Recording is in `content-versions.ts` `recordVersion`.
 */
const Id = z.uuid();
const READ = "workspace:task:read" as const;
const WRITE = "workspace:task:write" as const;
const MAX_LIST = 200;
const Target = { object_type: z.enum(VERSION_OBJECTS), object_id: Id, region: z.enum(VERSION_REGIONS) };

const REGIONS_OF: Record<VersionObject, readonly VersionRegion[]> = { task: REGIONS, list: ["note"] };

export const VersionOut = z.object({
  id: Id,
  object_type: z.enum(VERSION_OBJECTS),
  object_id: Id,
  region: z.enum(VERSION_REGIONS),
  version: z.number().int(),
  saved_by: Id.nullable(),
  saved_by_name: z.string().nullable(),
  created_at: z.string(),
  saved_at: z.string(),
  restored_from: Id.nullable(),
});
const VersionFull = VersionOut.extend({ content: z.unknown().nullable(), text: z.string() });

interface DbVersion {
  id: string; object_type: VersionObject; object_id: string; region: VersionRegion; version: number; saved_by: string | null; saved_by_name: string | null;
  created_at: Date; saved_at: Date; restored_from: string | null; content?: unknown; text?: string;
}
const iso = (d: Date | string): string => new Date(d).toISOString();
const head = (r: DbVersion): z.infer<typeof VersionOut> => ({
  id: r.id, object_type: r.object_type, object_id: r.object_id, region: r.region, version: r.version, saved_by: r.saved_by, saved_by_name: r.saved_by_name,
  created_at: iso(r.created_at), saved_at: iso(r.saved_at), restored_from: r.restored_from,
});

function checkRegion(type: VersionObject, region: VersionRegion): void {
  if (!REGIONS_OF[type].includes(region)) throw new AppError("validation_error", "Vùng nội dung không thuộc đối tượng này.", { reason: "region_invalid", object_type: type, region });
}

/** The object, or not_found: a task through the shared visibility, a list the caller may open. */
async function mustSee(ctx: Ctx, type: VersionObject, id: string): Promise<void> {
  if (type === "task") await loadTask(ctx, await viewerOf(ctx), id);
  else await loadList(ctx, id, "open");
}

const JOIN = sql`FROM ws_content_versions v LEFT JOIN users u ON u.id = v.saved_by`;
const COLS = sql`v.id, v.object_type, v.object_id, v.region, v.version, v.saved_by, u.full_name AS saved_by_name, v.created_at, v.saved_at, v.restored_from`;

async function loadVersion(ctx: Ctx, id: string): Promise<DbVersion> {
  const r = await ctx.db.execute(sql`SELECT ${COLS}, v.content, v.text ${JOIN} WHERE /*scope:system*/ v.id = ${id}::uuid`);
  const row = r.rows[0] as unknown as DbVersion | undefined;
  const gone = new AppError("not_found", "Không tìm thấy phiên bản này.");
  if (!row) throw gone;
  try {
    await mustSee(ctx, row.object_type, row.object_id);
  } catch (e) {
    if (e instanceof AppError && ["not_found", "forbidden"].includes(e.code)) throw gone;
    throw e;
  }
  return row;
}

export const workspaceVersionOperations = [
  defineQuery({
    name: "workspace.content.version.list",
    summary: "Các phiên bản của Mô tả, Kết quả của một việc hoặc Ghi chú của một list: người lưu, giờ lưu; mới nhất trước.",
    description: "Các lần lưu liên tiếp của cùng một người trong 10 phút gộp thành một phiên bản. Ai thấy việc (hoặc mở được list) thì xem được; không thấy: not_found. Tối đa 200 phiên bản, không kèm nội dung (xem một phiên bản: `workspace.content.version.get`). Phiên bản cũ giữ 365 ngày, bản mới nhất luôn giữ.",
    permission: READ,
    aiAllowed: true,
    input: z.object(Target),
    output: z.object({ items: z.array(VersionOut) }),
    http: { method: "GET", path: "/workspace/content-versions" },
    handler: async (ctx, i) => {
      checkRegion(i.object_type, i.region);
      await mustSee(ctx, i.object_type, i.object_id);
      const r = await ctx.db.execute(sql`SELECT ${COLS} ${JOIN} WHERE /*scope:system*/ v.object_type = ${i.object_type} AND v.object_id = ${i.object_id}::uuid AND v.region = ${i.region}
        ORDER BY v.saved_at DESC, v.id DESC LIMIT ${MAX_LIST}`);
      return { items: (r.rows as unknown as DbVersion[]).map(head) };
    },
  }),

  defineQuery({
    name: "workspace.content.version.get",
    summary: "Một phiên bản nội dung đầy đủ (JSON của editor và văn bản thuần), để xem hoặc so sánh.",
    description: "Ai thấy việc (hoặc mở được list) của phiên bản thì xem được; không thấy: not_found.",
    permission: READ,
    aiAllowed: true,
    input: z.object({ id: Id }),
    output: VersionFull,
    http: { method: "GET", path: "/workspace/content-versions/:id" },
    handler: async (ctx, i) => {
      const r = await loadVersion(ctx, i.id);
      return { ...head(r), content: r.content ?? null, text: r.text ?? "" };
    },
  }),

  defineCommand({
    name: "workspace.content.version.restore",
    summary: "Khôi phục một phiên bản cũ: nội dung cũ thành nội dung hiện hành và tạo một phiên bản mới (lịch sử không mất).",
    description: "Cần `version` hiện hành của nội dung (lệch: conflict, kèm current_version), như lúc lưu thường. Quyền như sửa vùng đó: Mô tả = người giao; Kết quả = người nhận, người theo dõi, người giao; Ghi chú list = theo ma trận (ô Sửa ghi chú). Với ghi chú list, `version` là phiên bản của list. Nhật ký chỉ ghi vùng và số phiên bản.",
    permission: WRITE,
    aiAllowed: true,
    input: z.object({ id: Id, version: z.coerce.number().int().min(0).describe("Phiên bản hiện hành (chống ghi đè): của nội dung với Mô tả, Kết quả; của list với Ghi chú list. Chưa có nội dung: 0.") }),
    output: z.object({ object_type: z.enum(VERSION_OBJECTS), object_id: Id, region: z.enum(VERSION_REGIONS), version: z.number().int(), restored_from: Id }),
    http: { method: "POST", path: "/workspace/content-versions/:id/restore" },
    handler: async (ctx, i) => {
      const v = await loadVersion(ctx, i.id);
      let version: number;
      if (v.object_type === "task") {
        const r = await setContent(ctx, { id: v.object_id, region: v.region as "description" | "result", text: v.text ?? "", json: v.content ?? undefined, version: i.version, restoredFrom: v.id });
        version = r.version;
      } else {
        const l = await setListNote(ctx, { id: v.object_id, version: Math.max(1, i.version), note: v.content ?? null }, v.id);
        version = l.version;
      }
      return { object_type: v.object_type, object_id: v.object_id, region: v.region, version, restored_from: v.id };
    },
  }),
];
