import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, listParamsShape } from "@soe/shared";
import { listPage, notificationSettings, notifications, type Db, type FieldMap } from "@soe/db";
import { ownedBy, systemScope } from "../../auth/access";
import type { EventDef } from "../../core/events";
import type { Subscriber } from "../../core/outbox-dispatcher";
import { defineCommand, defineQuery } from "../../core/registry";
import type { ListOutput } from "../../core/types";
import { CODE_TTL_HOURS } from "../auth/codes";
import { NOTIFICATION_TYPES } from "./catalog";
import { notificationActionOperations, openNow, resolveActions } from "./actions";
import { DIGEST_ALL_DAYS, DIGEST_DEFAULT_AT, DigestAt, DigestAtOut, DigestDays, DigestDaysOut, forgetDigestChecked } from "./digest-schedule";
import { defsForEvent, deliverEvent, notificationDefs, resolversForEvent } from "./notify";

import "./reminders";
import "./announcements";
export { NOTIFICATION_TYPES, notifyExpiringConnections, notifyJobEnd } from "./catalog";
export { notify, defineNotification, sendNotification, adminIds, stableId } from "./notify";
export { reminderOperations, runDueReminders } from "./reminders";
export { pushOperations } from "./push";
export { announcementOperations } from "./announcements";

/** Settings of a person; no row = defaults (nothing off, digest on at 08:00 every day). The morning digest (6A2) reads its own columns in SQL. */
export async function readSettings(
  db: Db,
  userId: string,
): Promise<{ disabledTypes: string[]; pushDisabledTypes: string[]; morningDigest: boolean; morningDigestAt: string; morningDigestDays: number[] }> {
  const [r] = await db.select().from(notificationSettings).where(and(ownedBy(notificationSettings.userId, userId))).limit(1);
  return {
    disabledTypes: r?.disabledTypes ?? [],
    pushDisabledTypes: r?.pushDisabledTypes ?? [],
    morningDigest: r?.morningDigest ?? true,
    morningDigestAt: r?.morningDigestAt ?? DIGEST_DEFAULT_AT,
    morningDigestDays: r?.morningDigestDays ?? DIGEST_ALL_DAYS,
  };
}

/** Days a read notification is kept, and an unread one (design module6 2.2; constants for now, Admin setting later). */
export const KEEP_READ_DAYS = 90;
export const KEEP_UNREAD_DAYS = 180;

/** Nightly: removes notifications past their keeping time. Returns how many. */
export async function purgeNotifications(db: Db): Promise<number> {
  const res = await db.delete(notifications).where(and(systemScope(), sql`((${notifications.readAt} IS NOT NULL AND ${notifications.readAt} < now() - make_interval(days => ${KEEP_READ_DAYS})) OR ${notifications.createdAt} < now() - make_interval(days => ${KEEP_UNREAD_DAYS}))`));
  return res.rowCount ?? 0;
}

const CODE_MASK = "••••••";

/**
 * Outbox subscriber: every type declared with `defineNotification` for the event creates its notifications through `notify.send`
 * (idempotent by a stable source id), which also queues the SSE signal that updates the recipient's bell.
 */
export function createNotificationSubscriber(secret: string): Subscriber {
  return {
    name: "notification.deliver",
    match: (event) => defsForEvent(event).length > 0 || resolversForEvent(event).length > 0,
    // Settle first, then deliver: an event that hands work to someone else settles the old notification and makes the new one.
    handle: async (ev, db: Db) => {
      await resolveActions(db, ev);
      await deliverEvent(ev, { db, secret });
    },
  };
}

export const notificationEvents: EventDef[] = [
  {
    name: "notification.notification.created",
    version: 1,
    description: "Một thông báo mới cho một người, hoặc một thông báo gộp được viết lại (`merged`: true; chuông cập nhật qua SSE, không đẩy tới thiết bị).",
    schema: z.object({ notification_id: z.uuid(), user_id: z.uuid(), type: z.string(), priority: z.string().optional(), merged: z.boolean().optional() }),
    audience: (p: { user_id: string }) => ({ users: [p.user_id] }),
  },
  {
    name: "notification.action.changed",
    version: 1,
    description: "Thông báo Cần xử lý của một người tự chuyển Xong vì việc gốc đã được xử lý (tab Cần xử lý và chuông tải lại). Không mang dữ liệu.",
    schema: z.object({ user_id: z.uuid() }),
    audience: (p: { user_id: string }) => ({ users: [p.user_id] }),
  },
  {
    name: "post.review.decided",
    version: 1,
    description: "Người duyệt duyệt hoặc trả lại một bài Knowledge / AI Hub đang chờ. Chỉ để chuyển Xong thông báo Bài chờ duyệt.",
    schema: z.object({ post_id: z.uuid(), kind: z.string(), version: z.number().int(), decision: z.enum(["approve", "return"]) }),
    audience: () => null,
  },
  {
    name: "form.response.submitted",
    version: 1,
    description: "Một phiếu của form được gửi (form nội bộ hay công khai). `user_id` là người đăng nhập đã gửi (rỗng với form công khai); `table_id` và `row_id` là dòng của phiếu ở bảng đích. Chuyển Xong thông báo Nhắc điền form của chính người đó, và là trigger Có phiếu nộp của Automation.",
    schema: z.object({ form_id: z.uuid(), user_id: z.uuid().nullable(), response_id: z.uuid().optional(), table_id: z.uuid().nullable().optional(), row_id: z.uuid().nullable().optional() }),
    audience: () => null,
  },
  {
    name: "form.response.graded",
    version: 1,
    description: "Một bài làm đã chấm xong hết các câu (có kết quả). Chỉ để chuyển Xong thông báo Bài làm chờ chấm.",
    schema: z.object({ form_id: z.uuid(), response_id: z.uuid() }),
    audience: () => null,
  },
  {
    name: "game.room.ended",
    version: 1,
    description: "Một phòng Gamification (SoE Play) kết thúc sau câu cuối hoặc host kết thúc sớm. Không phát cho phòng chơi thử và phòng bị huỷ. Để gắn automation hay thông báo sau này.",
    schema: z.object({ room_id: z.uuid(), form_id: z.uuid(), host_id: z.uuid(), players: z.number().int(), questions: z.number().int() }),
    audience: () => null,
  },
  {
    name: "game.room.exported",
    version: 1,
    description: "Kết quả một phòng Gamification đã ghi ra hai bảng Datahub (Tổng kết và Chi tiết). Ghi lại lần hai cùng phòng cũng phát sự kiện này.",
    schema: z.object({ room_id: z.uuid(), form_id: z.uuid(), summary_table_id: z.uuid(), detail_table_id: z.uuid(), players: z.number().int(), detail_rows: z.number().int() }),
    audience: () => null,
  },
  // Events that only exist to be turned into notifications: no SSE signal (the notification itself raises the bell).
  {
    name: "auth.account.locked",
    version: 1,
    description: "Tài khoản bị khoá tạm vì nhập sai mật khẩu quá nhiều lần.",
    schema: z.object({ user_id: z.uuid(), minutes: z.number().int() }),
    audience: () => null,
  },
  {
    name: "deal.payment.confirmed",
    version: 1,
    description: "Tiền về được xác nhận cho đợt thanh toán của các deal. Mang sẵn danh sách người tham gia và tên deal; `items` cho Automation: số tiền nhận (gồm VAT) của từng đợt.",
    schema: z.object({ table_id: z.uuid(), deals: z.array(z.object({ deal_id: z.uuid(), deal: z.string(), user_ids: z.array(z.uuid()), payments: z.number().int(), payment_ids: z.array(z.uuid()).optional(), items: z.array(z.object({ payment_id: z.uuid(), amount: z.number() })).optional() })) }),
    audience: () => null,
  },
  {
    name: "metrics.dashboard.share.changed",
    version: 1,
    description: "Dashboard được chia sẻ cho một người.",
    schema: z.object({ dashboard_id: z.uuid(), name: z.string(), grantee_id: z.uuid() }),
    audience: () => null,
  },
];

/** A code is visible for 6 hours only (design module1 section 9). Masked on read; the job below removes it for good. */
function maskExpired(row: { type: string; created_at: unknown; body: string; data: unknown }) {
  if (row.type !== NOTIFICATION_TYPES.authCode) return row;
  const created = new Date(row.created_at as string).getTime();
  if (Date.now() - created < CODE_TTL_HOURS * 3600_000) return row;
  const data = { ...((row.data as Record<string, unknown>) ?? {}) };
  const code = data.code as string | undefined;
  delete data.code;
  return { ...row, body: code ? row.body.split(code).join(CODE_MASK) : row.body, data: { ...data, code_hidden: true } };
}

/** Removes codes older than 6 hours from notifications. Run hourly by the worker. */
export async function scrubExpiredCodes(db: Db): Promise<number> {
  const rows = await db
    .select()
    .from(notifications)
    .where(and(systemScope(), eq(notifications.type, NOTIFICATION_TYPES.authCode), isNull(notifications.scrubbedAt), sql`${notifications.createdAt} < now() - make_interval(hours => ${CODE_TTL_HOURS})`))
    .limit(5000);
  for (const r of rows) {
    const m = maskExpired({ type: r.type, created_at: r.createdAt.toISOString(), body: r.body, data: r.data });
    await db.update(notifications).set({ body: m.body, data: m.data as Record<string, unknown>, scrubbedAt: sql`now()` }).where(and(systemScope(), eq(notifications.id, r.id)));
  }
  return rows.length;
}

const fields: FieldMap = {
  id: { type: "uuid", expr: sql`id` },
  type: { type: "text", expr: sql`type` },
  category: { type: "text", expr: sql`category` },
  priority: { type: "text", expr: sql`priority` },
  link: { type: "text", expr: sql`link`, sortable: false },
  object_type: { type: "text", expr: sql`object_type`, sortable: false },
  object_id: { type: "text", expr: sql`object_id`, sortable: false },
  via: { type: "text", expr: sql`via`, sortable: false },
  title: { type: "text", expr: sql`title` },
  body: { type: "text", expr: sql`body`, sortable: false },
  data: { type: "text", expr: sql`data`, sortable: false },
  read_at: { type: "datetime", expr: sql`read_at` },
  action_state: { type: "text", expr: sql`action_state`, sortable: false },
  done_at: { type: "datetime", expr: sql`done_at` },
  snooze_until: { type: "datetime", expr: sql`snooze_until` },
  created_at: { type: "datetime", expr: sql`created_at` },
};

/** Case-insensitive match of the search text in title or body; `\\`, `%` and `_` in the text are literal. */
const qWhere = (q: string | undefined) => {
  if (!q) return sql``;
  const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  return sql` AND (title ILIKE ${like} ESCAPE '\\' OR body ILIKE ${like} ESCAPE '\\')`;
};

export const notificationOperations = [
  ...notificationActionOperations,
  defineQuery({
    name: "notification.list",
    summary: "Thông báo của mình, mới nhất trước.",
    permission: "notification:read",
    aiAllowed: true,
    list: true,
    input: z.object({ ...listParamsShape, unread_only: z.enum(["true", "false"]).default("false").transform((v) => v === "true"), tab: z.enum(["all", "action", "done"]).default("all").describe("`action`: cần xử lý (chưa Xong, không đang hoãn); `done`: đã Xong; `all` (mặc định): mọi thông báo."), category: z.string().max(40).optional(), q: z.string().trim().max(100).optional() }),
    output: z.record(z.string(), z.unknown()),
    http: { method: "GET", path: "/notifications" },
    handler: async (ctx, i): Promise<ListOutput> => {
      const page = await listPage(ctx.db, {
        from: sql`notifications`,
        fields,
        baseWhere: sql`${ownedBy(sql`user_id`, ctx.actor.userId)}${i.unread_only ? sql` AND read_at IS NULL` : sql``}${i.tab === "action" ? sql` AND ${openNow}` : i.tab === "done" ? sql` AND action_state = 'done'` : sql``}${i.category ? sql` AND category = ${i.category}` : sql``}${qWhere(i.q)}`,
        filter: i.filter,
        sort: i.sort,
        defaultSort: [{ field: "created_at", dir: "desc" }],
        select: i.fields,
        limit: i.limit,
        cursor: i.cursor,
        includeTotal: i.include_total,
      });
      return { ...page, items: page.items.map((r) => maskExpired(r as never)) };
    },
  }),

  defineQuery({
    name: "notification.unread_count",
    summary: "Số thông báo chưa đọc (cho chuông) và số thông báo Cần xử lý (chưa Xong, không đang hoãn).",
    permission: "notification:read",
    aiAllowed: true,
    input: z.object({}),
    output: z.object({ unread: z.number().int(), action: z.number().int() }),
    http: { method: "GET", path: "/notifications/unread-count" },
    handler: async (ctx) => {
      const [r] = await ctx.db
        .select({ n: sql<number>`count(*) FILTER (WHERE ${notifications.readAt} IS NULL)::int`, a: sql<number>`count(*) FILTER (WHERE ${notifications.actionState} = 'open' AND (${notifications.snoozeUntil} IS NULL OR ${notifications.snoozeUntil} <= now()))::int` })
        .from(notifications)
        .where(and(ownedBy(notifications.userId, ctx.actor.userId), sql`(${notifications.readAt} IS NULL OR ${notifications.actionState} = 'open')`));
      return { unread: r?.n ?? 0, action: r?.a ?? 0 };
    },
  }),

  defineQuery({
    name: "notification.action_summary",
    summary: "Số thông báo Cần xử lý của mình theo nhóm (`category`): cho các thẻ đếm ở Tổng quan. Cùng điều kiện với tab Cần xử lý (chưa Xong, không đang hoãn); chỉ đếm thông báo của chính người gọi.",
    permission: "notification:read",
    aiAllowed: true,
    input: z.object({}),
    output: z.object({ total: z.number().int(), groups: z.array(z.object({ category: z.string(), count: z.number().int() })) }),
    http: { method: "GET", path: "/notifications/action-summary" },
    handler: async (ctx) => {
      const rows = await ctx.db
        .select({ category: notifications.category, count: sql<number>`count(*)::int` })
        .from(notifications)
        .where(and(ownedBy(notifications.userId, ctx.actor.userId), sql`${openNow}`))
        .groupBy(notifications.category);
      return { total: rows.reduce((s, r) => s + r.count, 0), groups: rows.map((r) => ({ category: r.category, count: r.count })) };
    },
  }),

  defineCommand({
    name: "notification.mark_read",
    summary: "Đánh dấu đã đọc: một số thông báo (`ids`) hoặc tất cả (`all: true`).",
    permission: "notification:read",
    aiAllowed: true,
    audit: "none",
    input: z.object({ ids: z.array(z.uuid()).max(500).optional(), all: z.boolean().optional() }),
    output: z.object({ marked: z.number().int() }),
    http: { method: "POST", path: "/notifications/read" },
    handler: async (ctx, i) => {
      if (!i.all && (!i.ids || i.ids.length === 0)) return { marked: 0 };
      const res = await ctx.db
        .update(notifications)
        .set({ readAt: sql`now()` })
        .where(and(ownedBy(notifications.userId, ctx.actor.userId), isNull(notifications.readAt), i.all ? undefined : inArray(notifications.id, i.ids!)));
      return { marked: res.rowCount ?? 0 };
    },
  }),

  defineQuery({
    name: "notification.settings.get",
    summary: "Cài đặt thông báo của mình: loại nào đang tắt và bản tin buổi sáng (bật/tắt, giờ, các ngày).",
    permission: "notification:manage",
    aiAllowed: true,
    input: z.object({}),
    output: z.object({
      morning_digest: z.boolean(),
      morning_digest_at: DigestAtOut,
      morning_digest_days: DigestDaysOut,
      types: z.array(z.object({ type: z.string(), category: z.string(), label: z.string(), description: z.string(), mandatory: z.boolean(), enabled: z.boolean(), push: z.boolean() })),
    }),
    http: { method: "GET", path: "/notifications/settings" },
    handler: async (ctx) => {
      const s = await readSettings(ctx.db, ctx.actor.userId);
      const off = new Set(s.disabledTypes);
      const pushOff = new Set(s.pushDisabledTypes);
      return { morning_digest: s.morningDigest, morning_digest_at: s.morningDigestAt, morning_digest_days: s.morningDigestDays, types: notificationDefs().filter((d) => d.on || d.listed).map((d) => ({ type: d.type, category: d.category, label: d.label, description: d.description, mandatory: !!d.mandatory, enabled: !!d.mandatory || !off.has(d.type), push: !pushOff.has(d.type) })) };
    },
  }),

  defineCommand({
    name: "notification.settings.set",
    summary: "Tắt hoặc bật loại thông báo (trừ loại bắt buộc) và bản tin buổi sáng (bật/tắt, giờ gửi bước 15 phút, các ngày trong tuần).",
    permission: "notification:manage",
    aiAllowed: true,
    audit: "none",
    input: z.object({ disabled_types: z.array(z.string().max(80)).max(100).optional().describe("Danh sách đầy đủ các loại tắt."), push_disabled_types: z.array(z.string().max(80)).max(100).optional().describe("Danh sách đầy đủ các loại không đẩy tới thiết bị (Web Push); chuông vẫn nhận."), morning_digest: z.boolean().optional(), morning_digest_at: DigestAt.optional(), morning_digest_days: DigestDays.optional() }),
    output: z.object({ morning_digest: z.boolean(), morning_digest_at: DigestAtOut, morning_digest_days: DigestDaysOut, disabled_types: z.array(z.string()), push_disabled_types: z.array(z.string()) }),
    http: { method: "PUT", path: "/notifications/settings" },
    handler: async (ctx, i) => {
      const known = new Map(notificationDefs().map((d) => [d.type, d]));
      for (const t of i.disabled_types ?? []) {
        const d = known.get(t);
        if (!d || !(d.on || d.listed)) throw new AppError("validation_error", `Không có loại thông báo "${t}".`, { reason: "unknown_type", type: t });
        if (d.mandatory) throw new AppError("validation_error", `Loại "${t}" là bắt buộc, không tắt được.`, { reason: "mandatory_type", type: t });
      }
      for (const t of i.push_disabled_types ?? []) {
        const d = known.get(t);
        if (!d || !(d.on || d.listed)) throw new AppError("validation_error", `Không có loại thông báo "${t}".`, { reason: "unknown_type", type: t });
      }
      const cur = await readSettings(ctx.db, ctx.actor.userId);
      const disabled = i.disabled_types ? [...new Set(i.disabled_types)] : cur.disabledTypes;
      const pushDisabled = i.push_disabled_types ? [...new Set(i.push_disabled_types)] : cur.pushDisabledTypes;
      const digest = i.morning_digest ?? cur.morningDigest;
      const digestAt = i.morning_digest_at ?? cur.morningDigestAt;
      const digestDays = i.morning_digest_days ? [...i.morning_digest_days].sort((a, b) => a - b) : cur.morningDigestDays;
      const row = { disabledTypes: disabled, pushDisabledTypes: pushDisabled, morningDigest: digest, morningDigestAt: digestAt, morningDigestDays: digestDays };
      await ctx.db
        .insert(notificationSettings)
        .values({ userId: ctx.actor.userId, ...row })
        .onConflictDoUpdate({ target: notificationSettings.userId, set: { ...row, updatedAt: sql`now()` } });
      // A new time or new days, or the digest switched on: a person the job already found empty today is looked at again by a later run of today.
      if ((digest && !cur.morningDigest) || digestAt !== cur.morningDigestAt || digestDays.join(",") !== cur.morningDigestDays.join(",")) await forgetDigestChecked(ctx.db, ctx.actor.userId);
      return { morning_digest: digest, morning_digest_at: digestAt, morning_digest_days: digestDays, disabled_types: disabled, push_disabled_types: pushDisabled };
    },
  }),
];
