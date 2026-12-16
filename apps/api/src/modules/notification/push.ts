import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import webpush from "web-push";
import type { Logger } from "pino";
import { AppError } from "@soe/shared";
import { notificationSettings, notifications, pushSubscriptions, type Db, type OutboxRow } from "@soe/db";
import { ownedBy, systemScope } from "../../auth/access";
import { registerOwnedTable } from "../../auth/query-guard";
import type { Subscriber } from "../../core/outbox-dispatcher";
import { assertOutboundAllowed } from "../../core/outbound";
import { defineCommand, defineQuery } from "../../core/registry";
import { NOTIFICATION_TYPES } from "./catalog";
import { DEFAULT_QUIET, isQuietNow, QuietPref, type QuietPrefT } from "./quiet-hours";

registerOwnedTable("push_subscriptions");

/**
 * Web Push (design module6 8, module10 7). One subscriber turns each created notification into a push to the person's devices, so every
 * module that goes through `notify.send` is covered with no code of its own. No VAPID keys = push is off: one log line, no error.
 */
export interface PushConfig {
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  PUBLIC_URL: string;
  /** `test`: nothing is pushed (design ha-tang 7); the in-app notification is still created. */
  APP_ENV?: "prod" | "test";
}

let keys: { publicKey: string; privateKey: string; subject: string } | null = null;
let log: Logger | null = null;
let warned = false;
let appEnv: "prod" | "test" = "prod";

/** The push guard of the test instance: true (and one info line saying what was held back) when nothing may be pushed. */
function blockedHere(what: string): boolean {
  try {
    assertOutboundAllowed({ APP_ENV: appEnv }, what);
    return false;
  } catch (e) {
    log?.info({ blocked: "web_push" }, (e as Error).message);
    return true;
  }
}

export function configurePush(cfg: PushConfig, logger?: Logger): void {
  log = logger ?? log;
  keys = null;
  appEnv = cfg.APP_ENV ?? "prod";
  if (cfg.VAPID_PUBLIC_KEY && cfg.VAPID_PRIVATE_KEY) {
    const subject = cfg.VAPID_SUBJECT || (cfg.PUBLIC_URL.startsWith("https://") ? cfg.PUBLIC_URL : "mailto:admin@example.com");
    try {
      webpush.setVapidDetails(subject, cfg.VAPID_PUBLIC_KEY, cfg.VAPID_PRIVATE_KEY);
      keys = { publicKey: cfg.VAPID_PUBLIC_KEY, privateKey: cfg.VAPID_PRIVATE_KEY, subject };
      return;
    } catch (e) {
      log?.warn({ err: e }, "Khoá VAPID không hợp lệ: tắt Web Push");
      warned = true;
      return;
    }
  }
  if (!warned) {
    warned = true;
    log?.info("Chưa đặt VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY: Web Push tắt (chạy `pnpm --filter @soe/api notify:vapid` để sinh khoá).");
  }
}

export const pushEnabled = (): boolean => keys !== null;

/** Types that never go to a device: the code is for the screen the person is looking at. */
const NEVER_PUSHED = new Set<string>([NOTIFICATION_TYPES.authCode]);

/**
 * Types that are pushed even in the quiet hours of a person (design module6 5.2): the reminders and due dates the person set up themselves. `important`
 * notifications are pushed too. Everything else, including a mandatory type that is only `normal`, waits: the bell still has it.
 */
export const QUIET_BYPASS = new Set<string>([NOTIFICATION_TYPES.reminderDue, NOTIFICATION_TYPES.dealDue, NOTIFICATION_TYPES.workspaceDue, NOTIFICATION_TYPES.workspaceMeetingSoon, NOTIFICATION_TYPES.workspacePlanSoon]);

let pushClock: () => Date = () => new Date();
/** Tests only: the clock the quiet hours read (null = the real one). */
export function setPushClock(fn: (() => Date) | null): void {
  pushClock = fn ?? (() => new Date());
}

/** The quiet hours of a person: their preference `notify.quiet`, or the default of the design (21:00-07:30 and Sunday). */
export async function quietOf(db: Db, userId: string): Promise<QuietPrefT> {
  const r = (await db.execute(sql`SELECT value FROM user_prefs /*scope:system*/ WHERE user_id = ${userId}::uuid AND key = 'notify.quiet'`)).rows[0] as { value: unknown } | undefined;
  const parsed = r ? QuietPref.safeParse(r.value) : null;
  return parsed?.success ? parsed.data : DEFAULT_QUIET;
}

export interface PushPayload {
  title: string;
  body: string;
  link: string | null;
  tag: string;
}

/** Sends one payload to every device of one person; removes devices the push service says are gone (404/410). Returns the number delivered. */
export async function pushToUser(db: Db, userId: string, payload: PushPayload): Promise<number> {
  if (!keys) return 0;
  if (blockedHere("không gửi Web Push")) return 0;
  const subs = await db.select().from(pushSubscriptions).where(ownedBy(pushSubscriptions.userId, userId));
  let ok = 0;
  const body = JSON.stringify(payload);
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: 24 * 3600, urgency: "normal" });
      ok++;
      await db.update(pushSubscriptions).set({ lastSuccessAt: sql`now()` }).where(and(systemScope(), eq(pushSubscriptions.id, s.id)));
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) await db.delete(pushSubscriptions).where(and(systemScope(), eq(pushSubscriptions.id, s.id)));
      else log?.warn({ status, device: s.device }, "gửi Web Push lỗi");
    }
  }
  return ok;
}

/** Outbox subscriber of `notification.notification.created`. Never throws: a push that fails must not retry the whole event. */
export function createPushSubscriber(): Subscriber {
  return {
    name: "notification.push",
    match: (event) => event === "notification.notification.created",
    handle: async (ev: OutboxRow, db: Db) => {
      if (!keys) return;
      if (blockedHere("không gửi Web Push")) return;
      const p = ev.payload as { notification_id: string; user_id: string; type: string; merged?: boolean };
      // A rewrite of a merged group (design module6 5.3): only the first notice of the group is pushed.
      if (p.merged || NEVER_PUSHED.has(p.type)) return;
      try {
        const [s] = await db.select({ off: notificationSettings.pushDisabledTypes }).from(notificationSettings).where(ownedBy(notificationSettings.userId, p.user_id)).limit(1);
        if (s?.off.includes(p.type)) return;
        const [n] = await db.select({ title: notifications.title, body: notifications.body, link: notifications.link, priority: notifications.priority }).from(notifications).where(and(ownedBy(notifications.userId, p.user_id), eq(notifications.id, p.notification_id))).limit(1);
        if (!n) return;
        // Quiet hours: saved and counted by the bell, not pushed (unless important, or a reminder the person set by the clock).
        if (n.priority !== "important" && !QUIET_BYPASS.has(p.type) && isQuietNow(await quietOf(db, p.user_id), pushClock())) return;
        const [u] = (await db.execute(sql`SELECT 1 AS ok FROM users WHERE id = ${p.user_id}::uuid AND kind = 'person' AND status <> 'locked'`)).rows;
        if (!u) return;
        await pushToUser(db, p.user_id, { title: n.title, body: n.body.slice(0, 300), link: n.link, tag: p.notification_id });
      } catch (e) {
        log?.warn({ err: e }, "Web Push: không xử lý được thông báo");
      }
    },
  };
}

/** "Chrome trên macOS" from a user agent; empty when unknown. */
export function deviceName(ua: string | undefined): string {
  if (!ua) return "";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Trình duyệt";
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} trên ${os}` : browser;
}

export const MAX_DEVICES = 10;

const subInput = z.object({
  endpoint: z.url().max(2000),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
  device: z.string().trim().max(80).optional(),
});

const deviceOut = z.object({ id: z.uuid(), device: z.string(), created_at: z.string(), last_success_at: z.string().nullable(), endpoint_hint: z.string() });

const hint = (endpoint: string): string => {
  try {
    return new URL(endpoint).host;
  } catch {
    return "";
  }
};

/** Push belongs to the device, never to an AI connection (design module6 9). */
export const pushOperations = [
  defineQuery({
    name: "notification.push.config",
    summary: "Web Push có bật trên máy chủ không, và khoá công khai để thiết bị đăng ký.",
    permission: "notification:manage",
    aiAllowed: false,
    input: z.object({}),
    output: z.object({ enabled: z.boolean(), public_key: z.string().nullable() }),
    http: { method: "GET", path: "/notifications/push/config" },
    handler: async () => ({ enabled: keys !== null, public_key: keys?.publicKey ?? null }),
  }),

  defineQuery({
    name: "notification.push.list",
    summary: "Các thiết bị của mình đã bật Web Push.",
    permission: "notification:manage",
    aiAllowed: false,
    input: z.object({}),
    output: z.object({ items: z.array(deviceOut) }),
    http: { method: "GET", path: "/notifications/push/subscriptions" },
    handler: async (ctx) => {
      const rows = await ctx.db.select().from(pushSubscriptions).where(ownedBy(pushSubscriptions.userId, ctx.actor.userId)).orderBy(pushSubscriptions.createdAt);
      return { items: rows.map((r) => ({ id: r.id, device: r.device, created_at: r.createdAt.toISOString(), last_success_at: r.lastSuccessAt?.toISOString() ?? null, endpoint_hint: hint(r.endpoint) })) };
    },
  }),

  defineCommand({
    name: "notification.push.subscribe",
    summary: "Bật Web Push trên thiết bị này (đăng ký endpoint của trình duyệt). Đăng ký lại cùng endpoint thì cập nhật.",
    permission: "notification:manage",
    aiAllowed: false,
    audit: "none",
    input: subInput,
    output: z.object({ id: z.uuid(), device: z.string() }),
    http: { method: "POST", path: "/notifications/push/subscriptions" },
    handler: async (ctx, i) => {
      if (!keys) throw new AppError("validation_error", "Web Push chưa được bật trên máy chủ.", { reason: "push_disabled" });
      const device = i.device || deviceName(ctx.client?.userAgent ?? undefined) || "Thiết bị";
      const mine = await ctx.db.select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint }).from(pushSubscriptions).where(ownedBy(pushSubscriptions.userId, ctx.actor.userId));
      if (!mine.some((m) => m.endpoint === i.endpoint) && mine.length >= MAX_DEVICES) throw new AppError("validation_error", `Tối đa ${MAX_DEVICES} thiết bị. Gỡ bớt một thiết bị rồi thử lại.`, { reason: "too_many_devices" });
      // The same browser can be signed in as another person next: the endpoint then moves to the person using it now.
      const [row] = await ctx.db
        .insert(pushSubscriptions)
        .values({ userId: ctx.actor.userId, endpoint: i.endpoint, p256dh: i.keys.p256dh, auth: i.keys.auth, device })
        .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId: ctx.actor.userId, p256dh: i.keys.p256dh, auth: i.keys.auth, device } })
        .returning({ id: pushSubscriptions.id });
      return { id: row!.id, device };
    },
  }),

  defineCommand({
    name: "notification.push.unsubscribe",
    summary: "Tắt Web Push trên một thiết bị: theo `id` hoặc `endpoint` (đăng xuất thì web gọi lệnh này cho thiết bị đang dùng).",
    permission: "notification:manage",
    aiAllowed: false,
    audit: "none",
    input: z.object({ id: z.uuid().optional(), endpoint: z.string().max(2000).optional() }).refine((v) => v.id || v.endpoint, { message: "Cần id hoặc endpoint." }),
    output: z.object({ removed: z.number().int() }),
    http: { method: "POST", path: "/notifications/push/unsubscribe" },
    handler: async (ctx, i) => {
      const res = await ctx.db.delete(pushSubscriptions).where(and(ownedBy(pushSubscriptions.userId, ctx.actor.userId), i.id ? eq(pushSubscriptions.id, i.id) : eq(pushSubscriptions.endpoint, i.endpoint!)));
      return { removed: res.rowCount ?? 0 };
    },
  }),

  defineCommand({
    name: "notification.push.test",
    summary: "Gửi thử một thông báo đẩy tới mọi thiết bị của mình.",
    permission: "notification:manage",
    aiAllowed: false,
    audit: "none",
    input: z.object({}),
    output: z.object({ sent: z.number().int() }),
    http: { method: "POST", path: "/notifications/push/test" },
    handler: async (ctx) => {
      if (!keys) throw new AppError("validation_error", "Web Push chưa được bật trên máy chủ.", { reason: "push_disabled" });
      const sent = await pushToUser(ctx.db, ctx.actor.userId, { title: "SoE Hub", body: "Thông báo đẩy thử: thiết bị này đã nhận được.", link: "/", tag: "push-test" });
      return { sent };
    },
  }),
];
