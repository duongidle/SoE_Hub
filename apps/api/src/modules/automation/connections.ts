import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, toActorRef } from "@soe/shared";
import { automationConnections, softDelete, versionedUpdate, type Executor } from "@soe/db";
import { systemScope } from "../../auth/access";
import { decrypt, encrypt } from "../../auth/crypto";
import { defineCommand, defineQuery } from "../../core/registry";
import type { Config } from "../../config";
import type { ListOutput } from "../../core/types";
import { namesOf } from "../org/view";
import { canManage, who, type Ctx, type Who } from "./access";

/**
 * Connections (design module13 4, 6.4): a saved key for the HTTP node. The value is encrypted with `auth/crypto.ts` and is never returned by any command: the web only sends it
 * (create, update). Same scope as automations: a tree connection (Admin or the owner of the tree) is used by automations of that tree; a personal one by the owner's automations.
 * Not open to AI: it would let a token read or replace keys.
 */
const PERM = "automation:automation:use" as const;
const Id = z.uuid();
const iso = (d: Date | string | null): string | null => (d ? new Date(d).toISOString() : null);
const AUTH_KINDS = ["api_key_header", "bearer", "basic"] as const;
const Name = z.string().trim().min(1, "Tên kết nối không được để trống.").max(120);
const HeaderName = z.string().trim().regex(/^[A-Za-z0-9-]{1,60}$/, "Tên header chỉ gồm chữ, số và dấu gạch ngang.");
const Secret = z.string().min(1, "Chưa nhập khoá.").max(4000);

const Out = z.object({
  id: Id,
  kind: z.enum(["tree", "personal"]),
  name: z.string(),
  auth_kind: z.enum(AUTH_KINDS),
  header_name: z.string().nullable(),
  owner_user_id: Id.nullable(),
  tree_manager_id: Id.nullable(),
  owner_name: z.string().nullable(),
  has_secret: z.literal(true),
  /** Automations (not deleted) whose draft has an HTTP step that uses this connection. */
  used_by: z.number().int(),
  version: z.number().int(),
  created_at: z.string(),
  updated_at: z.string(),
});
type Row = typeof automationConnections.$inferSelect;

async function toOut(db: Executor, rows: Row[]) {
  const used = new Map<string, number>();
  if (rows.length) {
    const r = await db.execute(sql`SELECT c.id, count(a.id)::int AS n FROM automation_connections c
      JOIN automations a ON a.deleted_at IS NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(a.draft -> 'nodes', '[]'::jsonb)) nd WHERE nd -> 'config' ->> 'connection_id' = c.id::text)
      WHERE /*scope:system*/ c.id = ANY(${`{${rows.map((x) => x.id).join(",")}}`}::uuid[]) GROUP BY c.id`);
    for (const x of r.rows as { id: string; n: number }[]) used.set(x.id, x.n);
  }
  const names = await namesOf(db, [...new Set(rows.map((r) => r.ownerUserId ?? r.treeManagerId).filter((x): x is string => !!x))]);
  return rows.map((r) => ({
    id: r.id, kind: r.kind as "tree" | "personal", name: r.name, auth_kind: r.authKind as (typeof AUTH_KINDS)[number], header_name: ((r.meta as { header_name?: string } | null)?.header_name) ?? null,
    owner_user_id: r.ownerUserId, tree_manager_id: r.treeManagerId, owner_name: names.get((r.ownerUserId ?? r.treeManagerId)!)?.full_name ?? null, has_secret: true as const, used_by: used.get(r.id) ?? 0,
    version: r.version, created_at: iso(r.createdAt)!, updated_at: iso(r.updatedAt)!,
  }));
}

function visible(w: Who) {
  const mine = and(eq(automationConnections.kind, "personal"), eq(automationConnections.ownerUserId, w.userId))!;
  if (w.admin) return or(mine, eq(automationConnections.kind, "tree"))!;
  if (w.treeOwner) return or(mine, and(eq(automationConnections.kind, "tree"), eq(automationConnections.treeManagerId, w.userId)))!;
  return mine;
}

async function loadConnection(ctx: Ctx, id: string): Promise<{ row: Row; who: Who }> {
  const w = await who(ctx);
  const [row] = await ctx.db.select().from(automationConnections).where(and(systemScope(), eq(automationConnections.id, id), isNull(automationConnections.deletedAt))).limit(1);
  if (!row || !canManage(w, row)) throw new AppError("not_found", "Không tìm thấy kết nối này.");
  return { row, who: w };
}

function checkSecret(kind: string, secret: string): void {
  if (kind === "basic" && !secret.includes(":")) throw new AppError("validation_error", "Kiểu Basic nhập dạng tên_đăng_nhập:mật_khẩu.", { reason: "basic_format" });
}

export const automationConnectionOperations = (config: Config) => [
  defineQuery({
    name: "automation.connection.list",
    summary: "Danh sách Kết nối (khoá cho bước HTTP) của tôi và của cây tôi. Không bao giờ trả giá trị khoá.",
    permission: PERM,
    aiAllowed: true,
    list: true,
    input: z.object({ scope: z.enum(["mine", "tree", "all"]).default("all") }),
    output: Out,
    http: { method: "GET", path: "/automation-connections" },
    handler: async (ctx, i): Promise<ListOutput> => {
      const w = await who(ctx);
      const cond = [systemScope(), isNull(automationConnections.deletedAt), visible(w)];
      if (i.scope === "mine") cond.push(eq(automationConnections.kind, "personal"));
      if (i.scope === "tree") cond.push(eq(automationConnections.kind, "tree"));
      const rows = await ctx.db.select().from(automationConnections).where(and(...cond)).orderBy(desc(automationConnections.createdAt), desc(automationConnections.id)).limit(500);
      return { items: await toOut(ctx.db, rows), nextCursor: null, total: rows.length };
    },
  }),

  defineCommand({
    name: "automation.connection.create",
    summary: "Tạo Kết nối: lưu một khoá (API key ở header, Bearer hoặc Basic) đã mã hoá để bước HTTP dùng.",
    description: "`secret` chỉ gửi lên một lần, không bao giờ trả lại. Cá nhân: của tôi. Quản lý Deal: Admin hoặc Manager chủ cây (`tree_manager_id` chỉ Admin cần chọn). Basic: `tên:mật khẩu`.",
    permission: PERM,
    aiAllowed: false,
    input: z.object({ kind: z.enum(["tree", "personal"]), name: Name, auth_kind: z.enum(AUTH_KINDS), header_name: HeaderName.optional(), secret: Secret, tree_manager_id: Id.optional() }),
    output: Out,
    http: { method: "POST", path: "/automation-connections", status: 201 },
    handler: async (ctx, i) => {
      const w = await who(ctx);
      let ownerId: string | null = null;
      let treeManagerId: string | null = null;
      if (i.kind === "personal") {
        if (i.tree_manager_id) throw new AppError("validation_error", "Kết nối cá nhân không thuộc cây nào.", { reason: "tree_manager_not_allowed" });
        ownerId = w.userId;
      } else {
        if (!w.admin && !w.treeOwner) throw new AppError("forbidden", "Chỉ Manager chủ cây hoặc Admin tạo Kết nối của Quản lý Deal.");
        treeManagerId = i.tree_manager_id ?? (w.treeOwner ? w.userId : null);
        if (!treeManagerId) throw new AppError("validation_error", "Chọn Manager chủ cây.", { reason: "tree_manager_required" });
        if (!w.admin && treeManagerId !== w.userId) throw new AppError("forbidden", "Chỉ tạo Kết nối cho cây của chính bạn.");
      }
      checkSecret(i.auth_kind, i.secret);
      const [row] = await ctx.db
        .insert(automationConnections)
        .values({ kind: i.kind, ownerUserId: ownerId, treeManagerId, name: i.name, authKind: i.auth_kind, secretEnc: encrypt(config.AUTH_SECRET, i.secret), meta: i.auth_kind === "api_key_header" ? { header_name: i.header_name ?? "X-API-Key" } : {}, createdBy: w.userId, updatedBy: w.userId })
        .returning();
      ctx.audit({ type: "automation_connection", id: row!.id, details: { name: i.name, kind: i.kind, auth_kind: i.auth_kind } });
      return (await toOut(ctx.db, [row!]))[0]!;
    },
  }),

  defineCommand({
    name: "automation.connection.update",
    summary: "Đổi tên, header hoặc thay khoá của Kết nối. Không gửi `secret` thì giữ khoá cũ.",
    permission: PERM,
    aiAllowed: false,
    input: z.object({ id: Id, version: z.coerce.number().int().min(1), name: Name.optional(), header_name: HeaderName.optional(), secret: Secret.optional() }),
    output: Out,
    http: { method: "PATCH", path: "/automation-connections/:id" },
    handler: async (ctx, i) => {
      const { row } = await loadConnection(ctx, i.id);
      const set: Partial<Row> = {};
      if (i.name !== undefined) set.name = i.name;
      if (i.header_name !== undefined) {
        if (row.authKind !== "api_key_header") throw new AppError("validation_error", "Chỉ kiểu API key ở header mới có tên header.", { reason: "header_not_applicable" });
        set.meta = { ...(row.meta as object), header_name: i.header_name };
      }
      if (i.secret !== undefined) {
        checkSecret(row.authKind, i.secret);
        set.secretEnc = encrypt(config.AUTH_SECRET, i.secret);
      }
      const next = await versionedUpdate(ctx.db, automationConnections, { id: row.id, expectedVersion: i.version, set, actor: toActorRef(ctx.actor), where: systemScope() });
      ctx.audit({ type: "automation_connection", id: row.id, details: { name: row.name, fields: Object.keys(set).map((k) => (k === "secretEnc" ? "secret" : k)) } });
      return (await toOut(ctx.db, [next as Row]))[0]!;
    },
  }),

  defineCommand({
    name: "automation.connection.delete",
    summary: "Xoá Kết nối. Bước HTTP đang dùng nó sẽ báo lỗi cho tới khi chọn Kết nối khác.",
    permission: PERM,
    aiAllowed: false,
    input: z.object({ id: Id, version: z.coerce.number().int().min(1) }),
    output: z.object({ id: Id, deleted: z.literal(true) }),
    http: { method: "DELETE", path: "/automation-connections/:id" },
    handler: async (ctx, i) => {
      const { row } = await loadConnection(ctx, i.id);
      await softDelete(ctx.db, automationConnections, { id: row.id, expectedVersion: i.version, actor: toActorRef(ctx.actor), where: systemScope() });
      ctx.audit({ type: "automation_connection", id: row.id, details: { name: row.name } });
      return { id: row.id, deleted: true as const };
    },
  }),
];

/** The value of a connection for a run: only the runner calls this (never a command). The connection must belong to the scope of the automation. */
export async function connectionSecret(
  db: Executor,
  secretKey: string,
  auto: { kind: string; ownerUserId: string | null; treeManagerId: string | null },
  id: string,
): Promise<{ authKind: (typeof AUTH_KINDS)[number]; headerName: string; secret: string; name: string }> {
  const [row] = await db.select().from(automationConnections).where(and(systemScope(), eq(automationConnections.id, id), isNull(automationConnections.deletedAt))).limit(1);
  if (!row) throw new AppError("not_found", "Kết nối của bước HTTP không còn nữa. Chọn Kết nối khác.");
  const same = row.kind === auto.kind && (auto.kind === "personal" ? row.ownerUserId === auto.ownerUserId : row.treeManagerId === auto.treeManagerId);
  if (!same) throw new AppError("forbidden", "Kết nối này không thuộc phạm vi của automation (cá nhân hoặc cây khác).");
  return { authKind: row.authKind as (typeof AUTH_KINDS)[number], headerName: (row.meta as { header_name?: string } | null)?.header_name ?? "X-API-Key", secret: decrypt(secretKey, row.secretEnc), name: row.name };
}
