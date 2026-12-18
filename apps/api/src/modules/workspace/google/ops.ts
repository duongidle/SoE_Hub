import { sql } from "drizzle-orm";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { AppError } from "@soe/shared";
import type { Db } from "@soe/db";
import { hmac, safeEqual } from "../../../auth/crypto";
import type { Config } from "../../../config";
import { defineCommand, defineQuery } from "../../../core/registry";
import { CreateInput, createTask, loadTask, requireMember, taskOut, TaskOut, type Ctx } from "../tasks";
import { viewerOf } from "../visibility";
import { syncUser } from "./calendar";
import { assertGoogleConfigured, googleApi, googleConfigured, linkRedirectUri, SCOPES } from "./client";
import { resolveDriveLink } from "./drive";
import { AddDriveInput, addTaskDrive, DriveAttachOut, RemoveDriveInput, removeTaskDrive } from "./task-drive";
import { accessTokenFor, disconnect, getLink, hasCalendarScope, hasCalendarWrite, hasDriveScope, linkState, saveLink, scopesFor } from "./link";
import { calendarEventOperations, meetLinkOf } from "./events";
import { cachedItems, calendarReadOperations } from "./calendar-read";
import { emitGcalAutoOff, emitGcalAutoRequested } from "../events";
import { GcalOut, getTaskGcal, removeTaskGcal, setGcalVisibility, VISIBILITIES, writeTaskGcal } from "./task-calendar";

/**
 * Linking a Google account per person (design module10 8.2, 3.10), separate from Google login: Calendar read-only and Drive (file picker + file names).
 * The refresh token is encrypted; the calendar cache keeps hours, title and busy flag only. Not for AI connections: it is the person's own account.
 */
const Id = z.uuid();
const READ = "workspace:task:read" as const;
const WRITE = "workspace:task:write" as const;
const STATE_TTL_MS = 10 * 60_000;

export const GoogleStatus = z.object({
  /** False: the server has no Google client id/secret, so the web hides the buttons. */
  configured: z.boolean(),
  /** False: no API key / project number, so the Drive picker is hidden (pasting links still works). */
  picker_configured: z.boolean(),
  linked: z.boolean(),
  email: z.string().nullable(),
  calendar_on: z.boolean(),
  drive_on: z.boolean(),
  /** "Đồng bộ Workhub vào Google Calendar" (10V): my open tasks with a Lịch làm are written to my calendar by themselves. */
  tasks_auto: z.boolean(),
  /** The calendar of the automatic events; null = the primary calendar. */
  tasks_auto_calendar_id: z.string().nullable(),
  tasks_auto_visibility: z.enum(VISIBILITIES),
  calendar_ids: z.array(z.string()),
  /** `revoked`: Google refused the token, connect again. `needs_reconsent`: linked with the old read-only calendar grant, connect once more to write tasks into the calendar. */
  status: z.enum(["ok", "revoked", "needs_reconsent"]).nullable(),
  /** The grant lets Workhub write tasks into the calendar (`calendar.events`). */
  calendar_write: z.boolean(),
  last_error: z.string().nullable(),
  last_sync_at: z.string().nullable(),
});

async function statusOf(ctx: Ctx, cfg: Config): Promise<z.infer<typeof GoogleStatus>> {
  const l = await getLink(ctx.db, ctx.actor.userId);
  return {
    configured: googleConfigured(cfg), picker_configured: googleConfigured(cfg) && !!cfg.GOOGLE_API_KEY && !!cfg.GOOGLE_APP_ID, linked: !!l, email: l?.email ?? null,
    calendar_on: l?.calendar_on ?? false, drive_on: l?.drive_on ?? false, tasks_auto: l?.tasks_auto ?? false, tasks_auto_calendar_id: l?.tasks_auto_calendar ?? null, tasks_auto_visibility: l?.tasks_auto_visibility ?? "private", calendar_ids: l?.calendar_ids ?? [], status: l ? linkState(l) : null, calendar_write: l ? hasCalendarWrite(l.scopes) : false, last_error: l?.last_error ?? null,
    last_sync_at: l?.last_sync_at ? new Date(l.last_sync_at).toISOString() : null,
  };
}

const signState = (cfg: Config, p: { u: string; c: boolean; d: boolean; exp: number }): string => {
  const body = Buffer.from(JSON.stringify(p)).toString("base64url");
  return `${body}.${hmac(cfg.AUTH_SECRET, `google-link:${body}`)}`;
};
export function readState(cfg: Config, state: string, now = Date.now()): { u: string; c: boolean; d: boolean } | null {
  const [body, sig] = state.split(".");
  if (!body || !sig || !safeEqual(sig, hmac(cfg.AUTH_SECRET, `google-link:${body}`))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { u: string; c: boolean; d: boolean; exp: number };
    return p.exp > now ? p : null;
  } catch {
    return null;
  }
}

export const GoogleEvent = z.object({ id: Id, calendar_id: z.string(), title: z.string(), start: z.string(), end: z.string(), all_day: z.boolean(), busy: z.boolean() });

export function workspaceGoogleOperations(cfg: Config) {
  const NO_AI = { aiAllowed: false, permission: WRITE } as const;
  return [
    ...calendarEventOperations(cfg),
    ...calendarReadOperations(cfg),
    defineQuery({
      name: "workspace.google.status",
      summary: "Trạng thái nối Google của tôi (Calendar, Drive) và việc máy chủ đã cấu hình Google chưa.",
      permission: READ,
      aiAllowed: false,
      input: z.object({}),
      output: GoogleStatus,
      http: { method: "GET", path: "/workspace/google" },
      handler: async (ctx) => statusOf(ctx, cfg),
    }),
    defineCommand({
      name: "workspace.google.connect",
      summary: "Bắt đầu nối tài khoản Google: trả địa chỉ để mở trang cấp quyền của Google (Calendar đọc và ghi sự kiện, và/hoặc Drive).",
      description: "Chưa cấu hình Google: lỗi conflict `google_not_configured`. Sau khi người dùng đồng ý, Google đưa trình duyệt về /api/google/link/callback rồi về Cài đặt. Nối lại để đổi quyền (thêm Calendar hoặc Drive).",
      ...NO_AI,
      audit: "none",
      input: z.object({ calendar: z.boolean().default(true), drive: z.boolean().default(false) }).refine((i) => i.calendar || i.drive, "Chọn ít nhất Calendar hoặc Drive."),
      output: z.object({ url: z.string() }),
      http: { method: "POST", path: "/workspace/google/connect" },
      handler: async (ctx, i) => {
        assertGoogleConfigured(cfg);
        const state = signState(cfg, { u: ctx.actor.userId, c: i.calendar, d: i.drive, exp: Date.now() + STATE_TTL_MS });
        // Only a hint for Google's account chooser: the linked Google email may differ from the SoE email.
        const me = (await ctx.db.execute(sql`SELECT email FROM users /*scope:system*/ WHERE id = ${ctx.actor.userId}::uuid`)).rows[0] as { email: string | null } | undefined;
        return { url: googleApi(cfg).authUrl({ state, scopes: scopesFor(i), redirectUri: linkRedirectUri(cfg), loginHint: me?.email || undefined }) };
      },
    }),
    defineCommand({
      name: "workspace.google.update",
      summary: "Chọn lịch Google dùng để trừ giờ họp (mã lịch), hoặc bật/tắt Calendar, Drive đã được cấp quyền.",
      description: "Bật Calendar hay Drive khi chưa cấp quyền tương ứng: lỗi `google_scope_missing` (gọi workspace.google.connect để cấp). Đổi lịch hoặc bật Calendar thì đồng bộ ngay. `tasks_auto`: bật/tắt \"Đồng bộ Workhub vào Google Calendar\" (cần quyền ghi lịch, thiếu thì `google_scope_missing` với scope `calendar_write`); bật thì các việc đủ điều kiện ghi vào lịch ở nền (lịch `tasks_auto_calendar_id`, mặc định lịch chính; hiển thị `tasks_auto_visibility`, mặc định private); tắt thì `auto_off`: `keep` (mặc định, giữ các việc đã ghi) hoặc `remove` (gỡ các việc đã tự ghi, không đụng việc ghi tay).",
      ...NO_AI,
      input: z.object({
        calendar_on: z.boolean().optional(), drive_on: z.boolean().optional(), calendar_ids: z.array(z.string().max(300)).max(30).optional(),
        tasks_auto: z.boolean().optional(), tasks_auto_calendar_id: z.string().trim().min(1).max(300).nullable().optional(), tasks_auto_visibility: z.enum(VISIBILITIES).optional(),
        auto_off: z.enum(["keep", "remove"]).optional(),
      }),
      output: GoogleStatus,
      http: { method: "PATCH", path: "/workspace/google" },
      handler: async (ctx, i) => {
        const l = await getLink(ctx.db, ctx.actor.userId);
        if (!l) throw new AppError("conflict", "Bạn chưa nối tài khoản Google.", { reason: "google_not_linked" });
        if (i.calendar_on && !hasCalendarScope(l.scopes)) throw new AppError("conflict", "Chưa cấp quyền Google Calendar. Nối lại và chọn Calendar.", { reason: "google_scope_missing", scope: "calendar" });
        if (i.drive_on && !hasDriveScope(l.scopes)) throw new AppError("conflict", "Chưa cấp quyền Google Drive. Nối lại và chọn Drive.", { reason: "google_scope_missing", scope: "drive" });
        const autoOn = i.tasks_auto === true && !l.tasks_auto;
        const autoOffNow = i.tasks_auto === false && l.tasks_auto;
        if (autoOn) {
          if (l.status !== "ok") throw new AppError("conflict", "Quyền Google đã bị thu hồi. Nối lại tài khoản Google trong Cài đặt.", { reason: "google_revoked" });
          if (!hasCalendarWrite(l.scopes)) throw new AppError("conflict", "Chưa cấp quyền ghi vào Google Calendar. Nối lại để cấp.", { reason: "google_scope_missing", scope: "calendar_write" });
        }
        if (i.tasks_auto_calendar_id) {
          const mine = (await googleApi(cfg).listCalendars(await accessTokenFor(ctx.db, cfg, ctx.actor.userId))).filter((c) => c.owned).map((c) => c.id);
          if (!mine.includes(i.tasks_auto_calendar_id)) throw new AppError("validation_error", "Chỉ chọn được lịch của chính bạn.", { reason: "google_calendar_not_owned", calendar_ids: [i.tasks_auto_calendar_id] });
        }
        const calOn = i.calendar_on ?? l.calendar_on;
        // Only calendars the person owns may be chosen: a calendar subscribed to is read live, never cached (design module10 8.3).
        if (i.calendar_ids && i.calendar_ids.length > 0) {
          const mine = new Set((await googleApi(cfg).listCalendars(await accessTokenFor(ctx.db, cfg, ctx.actor.userId))).filter((c) => c.owned).map((c) => c.id));
          const bad = i.calendar_ids.filter((c) => !mine.has(c));
          if (bad.length > 0) throw new AppError("validation_error", "Chỉ chọn được lịch của chính bạn. Lịch đã đăng ký của người khác thì chỉ xem ở menu Lịch.", { reason: "google_calendar_not_owned", calendar_ids: bad });
        }
        const ids = `{${(i.calendar_ids ?? l.calendar_ids).map((c) => `"${c.replace(/["\\]/g, "")}"`).join(",")}}`;
        await ctx.db.execute(sql`UPDATE ws_google_links SET calendar_on = ${calOn}, drive_on = ${i.drive_on ?? l.drive_on}, calendar_ids = ${ids}::text[], updated_at = now() /*scope:system*/ WHERE user_id = ${ctx.actor.userId}::uuid`);
        const autoCal = i.tasks_auto_calendar_id === undefined ? l.tasks_auto_calendar : i.tasks_auto_calendar_id;
        await ctx.db.execute(sql`UPDATE ws_google_links SET tasks_auto = ${i.tasks_auto ?? l.tasks_auto}, tasks_auto_calendar = ${autoCal}, tasks_auto_visibility = ${i.tasks_auto_visibility ?? l.tasks_auto_visibility} /*scope:system*/ WHERE user_id = ${ctx.actor.userId}::uuid`);
        if (autoOn) await emitGcalAutoRequested(ctx, ctx.actor.userId, null);
        if (autoOffNow) {
          // "Giữ": the events written so far become ordinary ties (two-way as the ones written by hand). "Gỡ": the worker deletes the automatic ones in batches.
          if ((i.auto_off ?? "keep") === "keep") await ctx.db.execute(sql`UPDATE ws_task_gcal SET auto = false /*scope:system*/ WHERE user_id = ${ctx.actor.userId}::uuid AND auto`);
          else await emitGcalAutoOff(ctx, ctx.actor.userId);
        }
        if (!calOn) await ctx.db.execute(sql`DELETE FROM ws_calendar_events /*scope:system*/ WHERE user_id = ${ctx.actor.userId}::uuid`);
        else if (i.calendar_ids || (i.calendar_on && !l.calendar_on)) await syncUser(ctx.db, cfg, ctx.actor.userId);
        return statusOf(ctx, cfg);
      },
    }),
    defineQuery({
      name: "workspace.google.calendars",
      summary: "Các lịch Google của tôi để chọn lịch dùng (đọc trực tiếp từ Google).",
      permission: READ,
      aiAllowed: false,
      input: z.object({}),
      output: z.object({ items: z.array(z.object({ id: z.string(), summary: z.string(), primary: z.boolean(), owned: z.boolean() })) }),
      http: { method: "GET", path: "/workspace/google/calendars" },
      handler: async (ctx) => ({ items: await googleApi(cfg).listCalendars(await accessTokenFor(ctx.db, cfg, ctx.actor.userId)) }),
    }),
    defineCommand({
      name: "workspace.google.disconnect",
      summary: "Ngắt kết nối Google: xoá token và bộ đệm lịch của tôi.",
      ...NO_AI,
      input: z.object({}),
      output: GoogleStatus,
      http: { method: "POST", path: "/workspace/google/disconnect" },
      handler: async (ctx) => {
        await disconnect(ctx.db, cfg, ctx.actor.userId);
        return statusOf(ctx, cfg);
      },
    }),
    defineCommand({
      name: "workspace.google.sync",
      summary: "Làm mới lịch Google của tôi ngay (nút Làm mới).",
      ...NO_AI,
      audit: "none",
      input: z.object({}),
      output: z.object({ events: z.number().int(), calendars: z.number().int() }),
      http: { method: "POST", path: "/workspace/google/sync" },
      handler: async (ctx) => syncUser(ctx.db, cfg, ctx.actor.userId),
    }),
    defineQuery({
      name: "workspace.google.event.list",
      summary: "Họp Google của tôi trong khoảng ngày (khối [M] trên Lịch): chỉ giờ, tên, bận/rảnh. Không có lịch của người khác.",
      permission: READ,
      aiAllowed: false,
      input: z.object({ from: z.iso.date(), to: z.iso.date() }),
      output: z.object({ linked: z.boolean(), items: z.array(GoogleEvent) }),
      http: { method: "GET", path: "/workspace/google/events" },
      handler: async (ctx, i) => {
        const l = await getLink(ctx.db, ctx.actor.userId);
        if (!l || !l.calendar_on) return { linked: false, items: [] };
        // The same reader as calendar.event.list (the one place that reads the cache); the old output shape and day bounds stay until the Workhub Lịch moves to the new command (B2).
        const rows = await cachedItems(ctx.db, ctx.actor.userId, new Date(i.from + "T00:00:00Z"), new Date(new Date(i.to + "T00:00:00Z").getTime() + 86400_000));
        return { linked: true, items: rows.map((x) => ({ id: x.id!, calendar_id: x.calendar_id, title: x.title, start: x.start, end: x.end, all_day: x.all_day, busy: x.busy })) };
      },
    }),
    defineCommand({
      name: "workspace.google.event.to_meeting",
      summary: "\"Gắn vào deal\": tạo việc Họp chép giờ và tên của một họp Google, gắn dòng deal đã chọn. Không ghi ngược lên Google.",
      description: "Chọn dòng deal tôi xem được (`row_table_id`, `row_id`). Bấm lần hai cho cùng họp thì trả lại việc đã tạo. Họp cả ngày chép từ 00:00 đến 24:00.",
      ...NO_AI,
      input: z.object({ event_id: Id, row_table_id: Id, row_id: Id, list_id: Id.optional() }),
      output: TaskOut,
      http: { method: "POST", path: "/workspace/google/events/:event_id/meeting", status: 201 },
      handler: async (ctx, i) => {
        const v = await viewerOf(ctx);
        requireMember(v);
        const e = (await ctx.db.execute(sql`SELECT id, calendar_id, event_id, title, starts_at, ends_at FROM ws_calendar_events /*scope:system*/ WHERE id = ${i.event_id}::uuid AND user_id = ${v.userId}::uuid`)).rows[0] as { id: string; calendar_id: string; event_id: string; title: string; starts_at: Date; ends_at: Date } | undefined;
        if (!e) throw new AppError("not_found", "Không tìm thấy họp này trong lịch của bạn.");
        const had = (await ctx.db.execute(sql`SELECT id FROM ws_tasks /*scope:system*/ WHERE source_module = 'google_calendar' AND source_ref = ${e.id} AND created_by = ${v.userId}::uuid AND deleted_at IS NULL LIMIT 1`)).rows[0] as { id: string } | undefined;
        if (had) return taskOut(await loadTask(ctx, v, had.id));
        // The cache keeps no link: read the event once for it; when that fails the task is still made, with an empty link.
        const link = await meetLinkOf(ctx, cfg, e.calendar_id, e.event_id);
        const t = await createTask(ctx, CreateInput.parse({
          name: e.title.slice(0, 200), kind: "meeting", ...(link ? { meeting: { link } } : {}), assignee_id: v.userId, plan_start: new Date(e.starts_at).toISOString(), plan_end: new Date(e.ends_at).toISOString(),
          row_table_id: i.row_table_id, row_id: i.row_id, ...(i.list_id ? { list_id: i.list_id } : {}), source_module: "google_calendar", source_ref: e.id,
        }));
        return taskOut(t);
      },
    }),
    defineQuery({
      name: "workspace.task.gcal.get",
      summary: "Việc này đã ghi vào Google Calendar của tôi chưa (hiển thị Riêng tư/Mặc định, lịch, lỗi gần nhất), và tôi ghi được không (chưa nối, cần nối lại, việc chưa có giờ, việc đã đóng).",
      permission: READ,
      aiAllowed: false,
      input: z.object({ id: Id }),
      output: GcalOut,
      http: { method: "GET", path: "/workspace/tasks/:id/gcal" },
      handler: async (ctx, i) => getTaskGcal(ctx, i),
    }),
    defineCommand({
      name: "workspace.task.gcal.write",
      summary: "Ghi việc có giờ vào Google Calendar của chính tôi (Họp, việc có Lịch làm, việc có hạn kèm giờ), chọn hiển thị Riêng tư hoặc Mặc định. Không mời ai, không gửi email.",
      description: "Chỉ việc tôi xem được và còn mở. `visibility`: `private` (người khác chỉ thấy \"Bận\") hoặc `default` (theo cài đặt hiển thị mặc định của tài khoản Google). `calendar_id` bỏ trống thì dùng lịch chính. Gọi lại là idempotent: đổi hiển thị hoặc lịch, không tạo sự kiện thứ hai. Lỗi: `google_needs_reconsent` (nối lại Google để có quyền ghi), `gcal_task_no_time`, `google_calendar_not_writable`. Sau khi ghi, đổi giờ/tên/huỷ việc trong Workhub cập nhật sự kiện; sửa giờ hay xoá sự kiện trên Google đổi lại Lịch làm hoặc bỏ nối (bản sửa sau thắng).",
      ...NO_AI,
      input: z.object({ id: Id, visibility: z.enum(VISIBILITIES).default("default"), calendar_id: z.string().trim().min(1).max(300).optional() }),
      output: GcalOut,
      http: { method: "POST", path: "/workspace/tasks/:id/gcal" },
      handler: async (ctx, i) => writeTaskGcal(ctx, cfg, i),
    }),
    defineCommand({
      name: "workspace.task.gcal.visibility",
      summary: "Đổi hiển thị của sự kiện đã ghi: Riêng tư (chỉ thấy \"Bận\") hoặc Mặc định.",
      description: "Việc chưa ghi vào lịch của tôi: lỗi `gcal_not_linked`. Sự kiện đã bị xoá trên Google: lỗi `gcal_event_gone` và bỏ nối.",
      ...NO_AI,
      input: z.object({ id: Id, visibility: z.enum(VISIBILITIES) }),
      output: GcalOut,
      http: { method: "PATCH", path: "/workspace/tasks/:id/gcal" },
      handler: async (ctx, i) => setGcalVisibility(ctx, cfg, i),
    }),
    defineCommand({
      name: "workspace.task.gcal.remove",
      summary: "Gỡ khỏi Google Calendar: xoá sự kiện trên lịch của tôi và bỏ nối. Gọi khi chưa ghi thì không làm gì.",
      ...NO_AI,
      input: z.object({ id: Id }),
      output: GcalOut,
      http: { method: "DELETE", path: "/workspace/tasks/:id/gcal" },
      handler: async (ctx, i) => removeTaskGcal(ctx, cfg, i),
    }),
    defineCommand({
      name: "workspace.google.drive.token",
      summary: "Lấy access token ngắn hạn (khoảng 1 giờ) của riêng tôi để mở hộp chọn file Google Drive trên web, kèm khoá trình duyệt và mã dự án của Picker.",
      description: "Cần đã nối Drive. Thiếu `GOOGLE_API_KEY` hoặc `GOOGLE_APP_ID` thì `picker_configured` false: web ẩn nút \"Chọn từ Google Drive\". Token chỉ người gọi nhận được.",
      ...NO_AI,
      audit: "none",
      input: z.object({}),
      output: z.object({ access_token: z.string(), expires_in: z.number().int(), client_id: z.string(), api_key: z.string(), app_id: z.string() }),
      http: { method: "POST", path: "/workspace/google/drive/token" },
      handler: async (ctx) => {
        assertGoogleConfigured(cfg);
        if (!cfg.GOOGLE_API_KEY || !cfg.GOOGLE_APP_ID) throw new AppError("conflict", "Chưa cấu hình hộp chọn file Google (GOOGLE_API_KEY, GOOGLE_APP_ID).", { reason: "google_picker_not_configured" });
        const l = await getLink(ctx.db, ctx.actor.userId);
        if (!l || !l.drive_on || !hasDriveScope(l.scopes)) throw new AppError("conflict", "Bạn chưa nối Google Drive. Vào Cài đặt để nối.", { reason: "google_drive_not_linked" });
        return { access_token: await accessTokenFor(ctx.db, cfg, ctx.actor.userId), expires_in: 3000, client_id: cfg.GOOGLE_CLIENT_ID!, api_key: cfg.GOOGLE_API_KEY, app_id: cfg.GOOGLE_APP_ID };
      },
    }),
    defineCommand({
      name: "workspace.task.drive.add",
      summary: "Đính kèm link Google Drive vào một việc (Mô tả hoặc Kết quả): tên file và icon lấy từ Drive khi người dùng đã nối Drive, hoặc từ hộp chọn file của Google.",
      description: "Cùng quyền với đính kèm file. Tối đa 10 link Drive mỗi phần. Tên bỏ trống mà không lấy được từ Google thì là \"Link Google Drive\". Link hiện ở Tài liệu của list (không có phiên bản).",
      permission: WRITE,
      aiAllowed: true,
      input: AddDriveInput,
      output: DriveAttachOut,
      http: { method: "POST", path: "/workspace/tasks/:id/drive", status: 201 },
      handler: async (ctx, i) => addTaskDrive(ctx, cfg, i),
    }),
    defineCommand({
      name: "workspace.task.drive.remove",
      summary: "Gỡ link Google Drive khỏi một việc (người đính kèm hoặc người giao).",
      permission: WRITE,
      aiAllowed: true,
      input: RemoveDriveInput,
      output: z.object({ removed: z.literal(true) }),
      http: { method: "DELETE", path: "/workspace/tasks/:id/drive/:doc_id" },
      handler: async (ctx, i) => removeTaskDrive(ctx, i),
    }),
    defineQuery({
      name: "workspace.google.drive.resolve",
      summary: "Dán link Drive: đổi thành tên file (kèm loại và icon). Không lấy được thì trả link thường, không báo lỗi.",
      permission: READ,
      aiAllowed: false,
      input: z.object({ url: z.string().trim().min(1).max(2000) }),
      output: z.object({ url: z.string(), resolved: z.boolean(), name: z.string().nullable(), drive_file_id: z.string().nullable(), mime: z.string().nullable(), icon: z.string().nullable() }),
      http: { method: "GET", path: "/workspace/google/drive/resolve" },
      handler: async (ctx, i) => resolveDriveLink(ctx.db, cfg, ctx.actor.userId, i.url),
    }),
  ];
}

/** The page Google sends the browser back to. The session cookie must be the same person who started (a link sent to somebody else links nothing). */
export async function registerGoogleLinkRoutes(app: FastifyInstance, deps: { config: Config; db: Db }): Promise<void> {
  const { config, db } = deps;
  app.get("/api/google/link/callback", async (req, reply) => {
    const q = req.query as { code?: string; state?: string; error?: string };
    const back = (ok: boolean, message?: string) => reply.redirect(`/cai-dat?${ok ? "google=ok" : `google_loi=${encodeURIComponent(message ?? "Không nối được Google.")}`}`, 302);
    if (!googleConfigured(config)) return back(false, "Chưa cấu hình Google.");
    if (!req.actor) return reply.redirect("/dang-nhap", 302);
    if (q.error) return back(false, q.error === "access_denied" ? "Bạn đã không cấp quyền cho Google." : "Google từ chối: " + q.error);
    const st = q.state ? readState(config, q.state) : null;
    if (!st || !q.code || st.u !== req.actor.userId) return back(false, "Phiên nối Google không hợp lệ hoặc đã hết hạn. Thử lại.");
    try {
      const tok = await googleApi(config).exchangeCode(q.code, linkRedirectUri(config));
      const granted = tok.scope.split(/\s+/);
      const calendar = st.c && hasCalendarScope(granted);
      const drive = st.d && granted.includes(SCOPES.driveFile);
      await saveLink(db, config, { userId: st.u, email: tok.email, scopes: granted, refreshToken: tok.refreshToken, calendar, drive });
      if (calendar) await syncUser(db, config, st.u).catch((e) => req.log.warn({ err: e }, "first google calendar sync failed"));
      return back(true);
    } catch (e) {
      req.log.error({ err: e }, "google link failed");
      return back(false, e instanceof AppError ? e.message : "Không nối được Google.");
    }
  });
}
