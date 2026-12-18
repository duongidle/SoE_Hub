import { and, desc, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { AppError, toActorRef } from "@soe/shared";
import { automationSheetSources, softDelete, type Executor } from "@soe/db";
import { systemScope } from "../../auth/access";
import { defineCommand, defineQuery } from "../../core/registry";
import type { Config } from "../../config";
import type { ListOutput } from "../../core/types";
import { googleApi } from "../workspace/google/client";
import { namesOf } from "../org/view";
import { canManage, who, type Ctx, type Who } from "./access";
import { colLetters, loadSource, openSheet, readHeader, sourceToken, type SourceRow } from "./sheet";

/**
 * Google Sheet sources of Automation (design module13 16.2): the file a person picked with the Google Picker, saved with its scope (own personal automations, or the tree of a Manager). The name comes
 * from Google, the person who picked comes from the session, and no token is kept or returned. Listing tabs and columns is only for a person who may use the source.
 * Choosing or deleting a file is not open to AI (like the commands that connect Google); reading the lists is, so an AI can edit a flow that already has a source.
 */
const PERM = "automation:automation:use" as const;
const Id = z.uuid();
const iso = (d: Date | string | null): string | null => (d ? new Date(d).toISOString() : null);
const FileId = z.string().trim().regex(/^[A-Za-z0-9_-]{10,}$/, "Mã file Google không hợp lệ.");

const Out = z.object({
  id: Id,
  kind: z.enum(["tree", "personal"]),
  name: z.string(),
  file_id: z.string(),
  url: z.string(),
  owner_user_id: Id.nullable(),
  tree_manager_id: Id.nullable(),
  picked_by: Id,
  picked_by_name: z.string().nullable(),
  /** The caller picked this file: it is their Google account that reads and writes it. */
  picked_by_me: z.boolean(),
  version: z.number().int(),
  created_at: z.string(),
});

async function toOut(db: Executor, rows: SourceRow[], me: string) {
  const names = await namesOf(db, [...new Set(rows.map((r) => r.pickedBy))]);
  return rows.map((r) => ({
    id: r.id, kind: r.kind as "tree" | "personal", name: r.name, file_id: r.fileId, url: "https://docs.google.com/spreadsheets/d/" + r.fileId, owner_user_id: r.ownerUserId, tree_manager_id: r.treeManagerId,
    picked_by: r.pickedBy, picked_by_name: names.get(r.pickedBy)?.full_name ?? null, picked_by_me: r.pickedBy === me, version: r.version, created_at: iso(r.createdAt)!,
  }));
}
function visible(w: Who) {
  const mine = and(eq(automationSheetSources.kind, "personal"), eq(automationSheetSources.ownerUserId, w.userId))!;
  if (w.admin) return or(mine, eq(automationSheetSources.kind, "tree"))!;
  if (w.treeOwner) return or(mine, and(eq(automationSheetSources.kind, "tree"), eq(automationSheetSources.treeManagerId, w.userId)))!;
  return mine;
}
/** The same answer for "not there" and "not yours". */
async function usable(ctx: Ctx, id: string): Promise<SourceRow> {
  const w = await who(ctx);
  const row = await loadSource(ctx.db, id);
  if (!row || !canManage(w, row)) throw new AppError("not_found", "Không tìm thấy nguồn Google Sheet này.");
  return row;
}

export const automationSheetOperations = (config: Config) => [
  defineQuery({
    name: "automation.sheet_source.list",
    summary: "Danh sách file Google Sheet đã chọn cho automation của tôi và của cây tôi (không có token).",
    permission: PERM,
    aiAllowed: true,
    list: true,
    input: z.object({ scope: z.enum(["mine", "tree", "all"]).default("all") }),
    output: Out,
    http: { method: "GET", path: "/automation-sheet-sources" },
    handler: async (ctx, i): Promise<ListOutput> => {
      const w = await who(ctx);
      const cond = [systemScope(), isNull(automationSheetSources.deletedAt), visible(w)];
      if (i.scope === "mine") cond.push(eq(automationSheetSources.kind, "personal"));
      if (i.scope === "tree") cond.push(eq(automationSheetSources.kind, "tree"));
      const rows = await ctx.db.select().from(automationSheetSources).where(and(...cond)).orderBy(desc(automationSheetSources.createdAt), desc(automationSheetSources.id)).limit(500);
      return { items: await toOut(ctx.db, rows, w.userId), nextCursor: null, total: rows.length };
    },
  }),

  defineCommand({
    name: "automation.sheet_source.create",
    summary: "Lưu một file Google Sheet đã chọn bằng hộp chọn file Google làm nguồn cho automation. Mọi lần đọc và ghi sau này chạy bằng tài khoản Google của người chọn.",
    description: "Chỉ gửi file_id lấy từ hộp chọn file; tên file lấy từ Google và người chọn lấy từ phiên đăng nhập. Cần đã nối Google với Drive. Cá nhân: của tôi. Quản lý Deal: Admin hoặc Manager chủ cây (tree_manager_id chỉ Admin cần chọn). Chọn lại cùng file thì trả bản đã có.",
    permission: PERM,
    aiAllowed: false,
    input: z.object({ kind: z.enum(["tree", "personal"]), file_id: FileId, tree_manager_id: Id.optional() }),
    output: Out,
    http: { method: "POST", path: "/automation-sheet-sources", status: 201 },
    handler: async (ctx, i) => {
      const w = await who(ctx);
      let ownerId: string | null = null;
      let treeManagerId: string | null = null;
      if (i.kind === "personal") {
        if (i.tree_manager_id) throw new AppError("validation_error", "Nguồn cá nhân không thuộc cây nào.", { reason: "tree_manager_not_allowed" });
        ownerId = w.userId;
      } else {
        if (!w.admin && !w.treeOwner) throw new AppError("forbidden", "Chỉ Manager chủ cây hoặc Admin chọn file cho automation của Quản lý Deal.");
        treeManagerId = i.tree_manager_id ?? (w.treeOwner ? w.userId : null);
        if (!treeManagerId) throw new AppError("validation_error", "Chọn Manager chủ cây.", { reason: "tree_manager_required" });
        if (!w.admin && treeManagerId !== w.userId) throw new AppError("forbidden", "Chỉ chọn file cho cây của chính bạn.");
      }
      const token = await sourceToken(ctx.db, config, { pickedBy: w.userId });
      const meta = await googleApi(config).sheetMeta(token, i.file_id);
      if (!meta) throw new AppError("not_found", "Không mở được file này. Chọn lại bằng hộp chọn file Google.", { reason: "sheet_not_accessible" });
      const [same] = await ctx.db
        .select()
        .from(automationSheetSources)
        .where(and(systemScope(), isNull(automationSheetSources.deletedAt), eq(automationSheetSources.fileId, i.file_id), eq(automationSheetSources.pickedBy, w.userId), eq(automationSheetSources.kind, i.kind), ownerId ? eq(automationSheetSources.ownerUserId, ownerId) : eq(automationSheetSources.treeManagerId, treeManagerId!)))
        .limit(1);
      if (same) return (await toOut(ctx.db, [same], w.userId))[0]!;
      const [row] = await ctx.db
        .insert(automationSheetSources)
        .values({ kind: i.kind, ownerUserId: ownerId, treeManagerId, pickedBy: w.userId, fileId: i.file_id, name: meta.name.slice(0, 200) || "Google Sheet", createdBy: w.userId, updatedBy: w.userId })
        .returning();
      ctx.audit({ type: "automation_sheet_source", id: row!.id, details: { name: row!.name, kind: i.kind } });
      return (await toOut(ctx.db, [row!], w.userId))[0]!;
    },
  }),

  defineCommand({
    name: "automation.sheet_source.delete",
    summary: "Bỏ một file Google Sheet khỏi danh sách nguồn. Bước đang dùng nó báo lỗi cho tới khi chọn file khác.",
    permission: PERM,
    aiAllowed: false,
    input: z.object({ id: Id, version: z.coerce.number().int().min(1) }),
    output: z.object({ id: Id, deleted: z.literal(true) }),
    http: { method: "DELETE", path: "/automation-sheet-sources/:id" },
    handler: async (ctx, i) => {
      const row = await usable(ctx, i.id);
      await softDelete(ctx.db, automationSheetSources, { id: row.id, expectedVersion: i.version, actor: toActorRef(ctx.actor), where: systemScope() });
      ctx.audit({ type: "automation_sheet_source", id: row.id, details: { name: row.name } });
      return { id: row.id, deleted: true as const };
    },
  }),

  defineQuery({
    name: "automation.sheet_source.tabs",
    summary: "Các trang tính (tab) của một file nguồn, đọc từ Google bằng tài khoản người chọn file. Chỉ người được dùng nguồn này.",
    permission: PERM,
    aiAllowed: true,
    input: z.object({ id: Id }),
    output: z.object({ name: z.string(), tabs: z.array(z.object({ sheet_id: z.number().int(), title: z.string(), rows: z.number().int(), columns: z.number().int() })) }),
    http: { method: "GET", path: "/automation-sheet-sources/:id/tabs" },
    handler: async (ctx, i) => {
      const src = await usable(ctx, i.id);
      const token = await sourceToken(ctx.db, config, src);
      const meta = await googleApi(config).sheetMeta(token, src.fileId);
      if (!meta) throw new AppError("conflict", "Không mở được file Google Sheet này (file đã xoá hoặc người chọn file mất quyền).", { reason: "sheet_gone" });
      return { name: meta.name, tabs: meta.tabs.map((t) => ({ sheet_id: t.sheetId, title: t.title, rows: t.rowCount, columns: t.columnCount })) };
    },
  }),

  defineQuery({
    name: "automation.sheet_source.columns",
    summary: "Tên các cột (dòng 1) của một trang tính của file nguồn; cột trùng tên được báo riêng. Chỉ người được dùng nguồn này.",
    permission: PERM,
    aiAllowed: true,
    input: z.object({ id: Id, sheet_id: z.coerce.number().int().min(0) }),
    output: z.object({ sheet_id: z.number().int(), title: z.string(), columns: z.array(z.object({ name: z.string(), letter: z.string(), position: z.number().int() })), duplicates: z.array(z.string()) }),
    http: { method: "GET", path: "/automation-sheet-sources/:id/columns" },
    handler: async (ctx, i) => {
      const src = await usable(ctx, i.id);
      const sheet = await openSheet(ctx.db, config, src, i.sheet_id);
      const h = await readHeader(sheet);
      return { sheet_id: sheet.tab.sheetId, title: sheet.tab.title, columns: [...h.index].map(([name, pos]) => ({ name, letter: colLetters(pos + 1), position: pos })), duplicates: h.duplicates };
    },
  }),
];
