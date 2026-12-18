import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, DEFAULT_THEME, idToPath, ThemePrefSchema } from "@soe/shared";
import type { Db } from "@soe/db";
import { ownedBy } from "../../auth/access";
import { registerOwnedTable } from "../../auth/query-guard";
import { defineCommand, defineQuery } from "../../core/registry";
import { DEFAULT_QUIET, QuietPref } from "../notification/quiet-hours";
import { asRecent, RECENT_TABLES_KEY, RECENT_TYPES, type RecentType } from "./recent";
import type { HandlerCtx } from "../../core/types";
import { datahubPath, dashboardPath, KIND_LABELS, MIN_CHARS, SEARCH_KINDS, searchAll, SearchItem, type SearchItemT } from "./search";
import { loadDatahubAccess, loadTableAccess } from "../datahub/access";
import { Id, Ts } from "../datahub/shared";
import { loadOwnForm } from "../form/shared";
import { articleKind } from "../knowledge/kind";
import { viewDash } from "../metrics/dashboard-access";
import { canReadLive, isReviewer, loadPost, loadVersion, viewerOf, workingVersion } from "../publish/engine";

registerOwnedTable("user_prefs");

/**
 * Per-person preferences (design module12 1, stage 12D-1): the pinned dashboard tabs of the home page and the "recent" list.
 * A person reads and writes only their own rows (`ownedBy`). Nothing here is open to AI connections (no menu in `ai-policy.ts`).
 */
export const TABS_MAX = 20;

/** Keys a person may write with `home.prefs.set`. `recent` is kept by the server only (`noteOpened`, called by the read commands). */
export const PINS_MAX = 50;
export const PREF_SCHEMAS = {
  "datahub.pins": z.array(Id).max(PINS_MAX).describe("Id các datahub người dùng ghim ở trang Datahub (của mình hoặc được chia sẻ)."),
  "form.pins": z.array(Id).max(PINS_MAX).describe("Id các form của mình người dùng ghim ở trang Dynamic Form."),
  "home.dashboard_tabs": z.array(Id).max(TABS_MAX).describe("Id các dashboard của mình được ghim làm tab ở trang Tổng quan, theo thứ tự."),
  "workhub.keys": z.record(z.string().min(1).max(60), z.string().min(1).max(20)).refine((m) => Object.keys(m).length <= 60, "Quá nhiều phím.").refine((m) => { const v = Object.values(m).filter((x) => x !== "none"); return new Set(v).size === v.length; }, "Hai việc không dùng chung một phím.").describe("Phím tắt Workhub đã đổi: {mã lệnh: phím}; `none` = bỏ phím. Lệnh không có trong bảng dùng phím mặc định. Một phím chỉ gán cho một lệnh."),
  "workhub.pomodoro": z.object({ work_min: z.number().int().min(1).max(240), break_min: z.number().int().min(0).max(120) }).describe("Pomodoro của Workhub: số phút làm và số phút nghỉ (mặc định 25 và 5)."),
  "calendar.overlay": z.array(z.object({ email: z.string().max(320).regex(/^[^\s,@]+@[^\s,@]+$/, "Email hoặc mã lịch không hợp lệ."), name: z.string().max(200).nullable().optional() })).max(10).describe("Người đang chồng lịch ở menu Lịch (tối đa 10): [{email, name}], theo thứ tự; email cũng có thể là mã một lịch đã đăng ký (ví dụ lịch ngày lễ)."),
  "calendar.quick": z.object({ tab: z.enum(["event", "task"]), gcal: z.boolean() }).describe("Popup tạo nhanh ở menu Lịch: tab dùng lần trước (event = Sự kiện, task = Việc) và có ghi việc vào Google Calendar không."),
  "notify.quiet": QuietPref.describe("Giờ yên lặng của Web Push: {enabled, from, to, days}. Trong giờ yên lặng thông báo vẫn vào chuông nhưng không đẩy tới thiết bị (trừ loại quan trọng và nhắc hẹn, nhắc hạn). Mặc định 21:00-07:30 và Chủ nhật (days: 0 = Chủ nhật … 6 = thứ Bảy)."),
  theme: ThemePrefSchema.describe("Giao diện cá nhân: chế độ sáng/tối, màu nhấn, nền sau app, nền trong trang. Chỉ nhận mã có sẵn, không nhận mã màu."),
} as const;
export type PrefKey = keyof typeof PREF_SCHEMAS;
const PrefKey = z.enum(Object.keys(PREF_SCHEMAS) as [PrefKey, ...PrefKey[]]);

type Raw = Record<string, unknown>;
type HomeCtx = HandlerCtx;

async function readPref(db: Db, userId: string, key: string): Promise<unknown | null> {
  const res = await db.execute(sql`SELECT value FROM user_prefs WHERE ${ownedBy(sql.raw("user_id"), userId)} AND key = ${key}`);
  return (res.rows[0] as { value: unknown } | undefined)?.value ?? null;
}

async function writePref(db: Db, userId: string, key: string, value: unknown): Promise<void> {
  await db.execute(sql`INSERT INTO user_prefs (user_id, key, value) VALUES (${userId}::uuid, ${key}, ${JSON.stringify(value)}::jsonb)
    ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`);
}

/** What the person may open right now, with the name to show. Uses each module's own access function; throws `not_found` / `forbidden` when they may not. */
interface Resolved {
  name: string;
  meta: Record<string, string | null>;
}
async function resolve(ctx: HomeCtx, type: RecentType, id: string): Promise<Resolved> {
  const c = ctx;
  switch (type) {
    case "datahub": {
      const d = await loadDatahubAccess(c, id, "view");
      return { name: d.name, meta: { system_key: d.systemKey } };
    }
    case "form": {
      const f = await loadOwnForm(ctx.db, ctx.actor.userId, id);
      return { name: f.name, meta: {} };
    }
    case "dashboard": {
      const v = await viewDash(c, id);
      return { name: v.row.name as string, meta: { datahub_id: v.datahubId, datahub_name: v.datahubName, role: v.role } };
    }
    case "article": {
      const v = await viewerOf(c);
      const post = await loadPost(ctx.db, id);
      if (post.kind !== articleKind.kind) throw new AppError("not_found", "Không tìm thấy bài.");
      const privileged = post.authorId === v.userId || isReviewer(v, articleKind);
      const liveOk = !!post.publishedVersion && !post.archivedAt && canReadLive(v, articleKind, post.liveFacets);
      const row = liveOk || (privileged && post.publishedVersion) ? await loadVersion(ctx.db, post.id, post.publishedVersion!) : post.authorId === v.userId ? await workingVersion(ctx.db, post.id) : null;
      if (!row) throw new AppError("not_found", "Không tìm thấy bài.");
      return { name: row.title, meta: {} };
    }
  }
}

/** `resolve`, or null when the person no longer has the right to open it (or it is gone). Any other error is real and goes up. */
async function tryResolve(ctx: HomeCtx, type: RecentType, id: string): Promise<Resolved | null> {
  try {
    return await resolve(ctx, type, id);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) return null;
    throw e;
  }
}

const TabOut = z.object({ id: Id, name: z.string(), datahub_id: Id, datahub_name: z.string(), role: z.enum(["owner", "shared", "guest"]) });
const MineOut = z.object({ id: Id, name: z.string(), datahub_id: Id, datahub_name: z.string(), updated_at: Ts });
const RecentTableOut = z.object({ id: Id, name: z.string(), datahub_id: Id, datahub_name: z.string(), at: z.string() });
const RecentOut = z.object({
  type: z.enum(RECENT_TYPES),
  id: Id,
  name: z.string(),
  at: z.string(),
  meta: z.record(z.string(), z.string().nullable()).describe("Gợi ý dựng link: datahub có `system_key` (`deal` = Quản lý Deal); dashboard có `datahub_id`, `role`."),
});

const SearchOut = z.object({
  q: z.string(),
  recent: z.boolean().describe("true: không có chữ để tìm, kết quả là \"Mở gần đây\" (nhóm duy nhất, tối đa 5 mục)."),
  too_short: z.boolean().describe("true: chữ tìm ngắn hơn " + MIN_CHARS + " ký tự, chưa tìm gì."),
  groups: z.array(z.object({ kind: z.string(), label: z.string(), items: z.array(SearchItem) })),
});

/** The recent items (`recent`) as search results, with the web path of each. */
async function recentAsResults(ctx: HomeCtx, n: number): Promise<SearchItemT[]> {
  const out: SearchItemT[] = [];
  for (const e of asRecent(await readPref(ctx.db, ctx.actor.userId, "recent"))) {
    if (out.length >= n) break;
    const r = await tryResolve(ctx, e.type, e.id);
    if (!r) continue;
    const path = e.type === "datahub" ? datahubPath(e.id, r.meta.system_key ?? null) : e.type === "dashboard" ? dashboardPath(e.id, r.meta.role ?? "owner") : e.type === "form" ? `/form/${idToPath(e.id)}` : `/knowledge/${idToPath(e.id)}`;
    out.push({ kind: e.type, id: e.id, title: r.name, subtitle: KIND_LABELS[e.type === "article" ? "article" : e.type], path });
  }
  return out;
}

export const homeOperations = [
  defineQuery({
    name: "home.search",
    summary: "Tìm nhanh (Ctrl K) xuyên module: deal, việc, bài Knowledge, skill AI Hub, datahub, bảng, form, dashboard, người. Không dấu, nhóm theo loại, chỉ trả cái người gọi có quyền xem.",
    description:
      "Không có `q` thì trả \"Mở gần đây\" (5 mục, một nhóm `recent`). `q` ngắn hơn " + MIN_CHARS + " ký tự thì chưa tìm (`too_short`). `kinds` (cách nhau dấu phẩy) giới hạn loại: " + SEARCH_KINDS.join(", ") + ". Mỗi nhóm tối đa `limit` mục (mặc định 5), nhóm rỗng bị bỏ. " +
      "Mỗi mục có `path` là đường dẫn web. Deal tìm theo tên công ty qua phạm vi dòng của bảng Deals người gọi đọc được. Dành cho giao diện web, kết nối AI không dùng được (mỗi loại thuộc một menu quyền riêng).",
    permission: "system:whoami",
    aiAllowed: false,
    input: z.object({
      q: z.string().trim().max(100).default(""),
      kinds: z.string().max(200).optional().describe("Các loại cần tìm, cách nhau bằng dấu phẩy."),
      limit: z.coerce.number().int().min(1).max(20).default(5),
    }),
    output: SearchOut,
    http: { method: "GET", path: "/search" },
    handler: async (ctx, i): Promise<z.output<typeof SearchOut>> => {
      const kinds = i.kinds ? i.kinds.split(",").map((k) => k.trim()).filter(Boolean) : [];
      for (const k of kinds) if (!(SEARCH_KINDS as readonly string[]).includes(k)) throw new AppError("validation_error", `Loại "${k}" không có.`, { reason: "bad_kind" });
      if (!i.q) {
        const items = await recentAsResults(ctx, 5);
        return { q: "", recent: true, too_short: false, groups: items.length ? [{ kind: "recent", label: KIND_LABELS.recent, items }] : [] };
      }
      if (i.q.length < MIN_CHARS) return { q: i.q, recent: false, too_short: true, groups: [] };
      const groups = await searchAll(ctx, { q: i.q, kinds: kinds as never, limit: i.limit });
      return { q: i.q, recent: false, too_short: false, groups };
    },
  }),

  defineQuery({
    name: "home.prefs.get",
    summary: "Đọc một tuỳ chọn của chính mình (chưa đặt thì trả mặc định rỗng).",
    permission: "system:whoami",
    aiAllowed: false,
    input: z.object({ key: PrefKey }),
    output: z.object({ key: z.string(), value: z.unknown() }),
    http: { method: "GET", path: "/me/prefs/:key" },
    handler: async (ctx, i) => ({ key: i.key, value: (await readPref(ctx.db, ctx.actor.userId, i.key)) ?? (i.key === "theme" ? DEFAULT_THEME : i.key === "workhub.keys" ? {} : i.key === "workhub.pomodoro" ? { work_min: 25, break_min: 5 } : i.key === "notify.quiet" ? DEFAULT_QUIET : i.key === "calendar.quick" ? { tab: "event", gcal: true } : []) }),
  }),

  defineCommand({
    name: "home.prefs.set",
    summary: "Ghi một tuỳ chọn của chính mình. `home.dashboard_tabs`: dashboard mình xem được (của mình hoặc được chia sẻ) ghim ở trang Tổng quan, theo thứ tự. `datahub.pins`: datahub mình xem được và đã ghim ở trang Datahub. `form.pins`: form của mình đã ghim ở trang Dynamic Form. `theme`: {mode, accent, backdrop, page}, chỉ nhận mã trong danh sách có sẵn. `workhub.keys`: phím tắt Workhub đã đổi {mã lệnh: phím}. `workhub.pomodoro`: {work_min, break_min} của đồng hồ Focus. `notify.quiet`: giờ yên lặng của Web Push {enabled, from, to, days}. `calendar.overlay`: người đang chồng lịch ở menu Lịch [{email, name}], tối đa 10.",
    permission: "system:whoami",
    aiAllowed: false,
    audit: "none",
    input: z.object({ key: PrefKey, value: z.unknown() }),
    output: z.object({ key: z.string(), value: z.unknown() }),
    http: { method: "PUT", path: "/me/prefs/:key" },
    handler: async (ctx, i) => {
      const parsed = PREF_SCHEMAS[i.key].safeParse(i.value);
      if (!parsed.success) throw new AppError("validation_error", "Giá trị tuỳ chọn không hợp lệ.", { reason: "pref_invalid", key: i.key });
      if (i.key === "theme" || i.key === "workhub.keys" || i.key === "workhub.pomodoro" || i.key === "notify.quiet" || i.key === "calendar.overlay" || i.key === "calendar.quick") {
        await writePref(ctx.db, ctx.actor.userId, i.key, parsed.data);
        return { key: i.key, value: parsed.data };
      }
      const ids = [...new Set(parsed.data as string[])];
      if (i.key === "datahub.pins") {
        // Every id must be a datahub the person may open (own or shared): a refused one stops the whole write.
        for (const id of ids) {
          try {
            await loadDatahubAccess(ctx, id, "view");
          } catch (e) {
            if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) throw new AppError("validation_error", "Chỉ ghim được datahub mình xem được.", { reason: "pin_not_visible" });
            throw e;
          }
        }
      } else if (i.key === "form.pins") {
        // Every id must be a live form of the person (the same rule as the form list): a refused one stops the whole write.
        for (const id of ids) {
          try {
            await loadOwnForm(ctx.db, ctx.actor.userId, id);
          } catch (e) {
            if (e instanceof AppError && e.code === "not_found") throw new AppError("validation_error", "Chỉ ghim được form của mình.", { reason: "pin_not_visible" });
            throw e;
          }
        }
      } else {
        // Every id must be a dashboard the person may view (own, shared, or opened to a Guest; 12H-73): a refused one stops the whole write.
        for (const id of ids) {
          try {
            await viewDash(ctx, id);
          } catch (e) {
            if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) throw new AppError("validation_error", "Chỉ ghim được dashboard mình xem được.", { reason: "pin_not_visible" });
            throw e;
          }
        }
      }
      await writePref(ctx.db, ctx.actor.userId, i.key, ids);
      return { key: i.key, value: ids };
    },
  }),

  defineQuery({
    name: "home.dashboards.mine",
    summary: "Mọi dashboard của mình (ở các datahub mình sở hữu), để chọn ghim ở trang Tổng quan.",
    permission: "system:whoami",
    aiAllowed: false,
    list: true,
    input: z.object({}),
    output: MineOut,
    http: { method: "GET", path: "/dashboards/mine" },
    handler: async (ctx) => {
      const res = await ctx.db.execute(sql`SELECT d.id, d.name, d.datahub_id, h.name AS datahub_name, d.updated_at
        FROM mt_dashboards d JOIN dh_datahubs h ON h.id = d.datahub_id
        WHERE /*scope*/ h.owner_id = ${ctx.actor.userId}::uuid AND d.deleted_at IS NULL AND h.deleted_at IS NULL ORDER BY h.name, d.position, d.id LIMIT 300`);
      return { items: (res.rows as Raw[]).map((r) => ({ id: r.id as string, name: r.name as string, datahub_id: r.datahub_id as string, datahub_name: r.datahub_name as string, updated_at: r.updated_at as Date })), nextCursor: null };
    },
  }),

  defineQuery({
    name: "home.tabs.list",
    summary: "Các dashboard mình đã ghim ở trang Tổng quan, đúng thứ tự, kèm tên. Dashboard đã xoá hoặc không còn xem được thì bị lọc.",
    permission: "system:whoami",
    aiAllowed: false,
    list: true,
    input: z.object({}),
    output: TabOut,
    http: { method: "GET", path: "/me/home/tabs" },
    handler: async (ctx) => {
      const ids = z.array(Id).catch([]).parse(await readPref(ctx.db, ctx.actor.userId, "home.dashboard_tabs"));
      const items: z.output<typeof TabOut>[] = [];
      for (const id of ids) {
        const r = await tryResolve(ctx, "dashboard", id);
        if (r) items.push({ id, name: r.name, datahub_id: r.meta.datahub_id!, datahub_name: r.meta.datahub_name!, role: r.meta.role as "owner" | "shared" | "guest" });
      }
      return { items, nextCursor: null };
    },
  }),

  defineQuery({
    name: "home.recent.tables",
    summary: "Các bảng mình mở gần đây trên web (tối đa 12), mới nhất trước, kèm tên bảng và datahub. Bảng không còn quyền mở hoặc đã xoá bị lọc.",
    permission: "system:whoami",
    aiAllowed: false,
    list: true,
    input: z.object({}),
    output: RecentTableOut,
    http: { method: "GET", path: "/me/recent-tables" },
    handler: async (ctx) => {
      const items: z.output<typeof RecentTableOut>[] = [];
      for (const e of asRecent(await readPref(ctx.db, ctx.actor.userId, RECENT_TABLES_KEY), ["table"])) {
        try {
          const acc = await loadTableAccess(ctx, e.id, "view");
          items.push({ id: e.id, name: acc.table.name, datahub_id: acc.datahub.id, datahub_name: acc.datahub.name, at: e.at });
        } catch (err) {
          if (!(err instanceof AppError && (err.code === "not_found" || err.code === "forbidden"))) throw err;
        }
      }
      return { items, nextCursor: null };
    },
  }),

  defineQuery({
    name: "home.recent.list",
    summary: "\"Mở gần đây\" của mình, mới nhất trước, kèm tên. Mục mình không còn quyền mở (hoặc đã xoá) bị lọc. Máy chủ tự ghi khi trang web đọc chi tiết datahub, form, dashboard, bài Knowledge.",
    permission: "system:whoami",
    aiAllowed: false,
    list: true,
    input: z.object({}),
    output: RecentOut,
    http: { method: "GET", path: "/me/recent" },
    handler: async (ctx) => {
      const items: z.output<typeof RecentOut>[] = [];
      for (const e of asRecent(await readPref(ctx.db, ctx.actor.userId, "recent"))) {
        const r = await tryResolve(ctx, e.type, e.id);
        if (r) items.push({ type: e.type, id: e.id, name: r.name, at: e.at, meta: r.meta });
      }
      return { items, nextCursor: null };
    },
  }),
];
