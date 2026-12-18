import { sql } from "drizzle-orm";
import { SYSTEM_USER_ID, auditMinRetentionDays, getTrashRetentionDays, purgeAuditBefore, purgeIdempotencyKeys, purgeTrash, writeAudit, type Db } from "@soe/db";
import { BUSINESS_TIMEZONE, type Actor } from "@soe/shared";
import type { Logger } from "pino";
import type { Config } from "../config";
import { purgeSessions } from "../auth/sessions";
import { datahubJobs } from "../modules/datahub";
import { addIndexMonths, runDueRules, runMorningDigest, snapshotAllTrees } from "../modules/deal";
import { sweepRecurrences } from "../modules/workspace/recurrence";
import { purgeContentVersions } from "../modules/workspace/content-versions";
import { runTimedReminders, runWorkspaceDueRules } from "../modules/workspace/due";
import { runWorkloadWarnings } from "../modules/workspace/workload-warn";
import { syncAllCalendars } from "../modules/workspace/google/calendar";
import { runCheckpointsPassed, runOnboardingDue, runWeekEnd } from "../modules/onboarding/reminders";
import { runOnboardingMaterialize } from "../modules/onboarding/workhub";
import { purgeRuns, runDateOffsetTick, runScheduleTick, runSheetTick } from "../modules/automation";
import { sweepGameRooms } from "../modules/game";
import { runResponseWatchFlush } from "../modules/form";
import { notifyExpiringConnections, purgeNotifications, runDueReminders, scrubExpiredCodes } from "../modules/notification";

/** The internal system account (a row of `users`, kind `system`, created by migration 0003). */
export { SYSTEM_USER_ID };

export const systemActor: Actor = {
  userId: SYSTEM_USER_ID,
  via: "worker",
  connectionId: null,
  automationId: null,
  sessionId: null,
  scopes: [],
  ip: null,
  userAgent: "soe-worker",
};

export interface JobContext {
  db: Db;
  config: Config;
  logger: Logger;
}

export interface JobDef {
  name: string;
  /** Cron expression (pg-boss, 5 fields). */
  cron: string;
  tz?: string;
  description: string;
  run(ctx: JobContext): Promise<void>;
}

export const HEARTBEAT_KEY = "worker.last_heartbeat";

export const jobs: JobDef[] = [
  {
    name: "system-heartbeat",
    cron: "* * * * *",
    description: "Job mẫu: ghi mốc 'worker còn sống' để /health đọc.",
    async run({ db, logger }) {
      const now = new Date().toISOString();
      await db.execute(sql`
        INSERT INTO system_settings (id, key, value, created_at, updated_at, version)
        VALUES (gen_random_uuid(), ${HEARTBEAT_KEY}, to_jsonb(${now}::text), now(), now(), 1)
        ON CONFLICT (key) DO UPDATE
          SET value = EXCLUDED.value, updated_at = now(), version = system_settings.version + 1`);
      logger.info({ job: "system-heartbeat", at: now }, "heartbeat");
    },
  },
  {
    name: "system-trash-purge",
    cron: "0 3 * * *",
    tz: BUSINESS_TIMEZONE,
    description: "Mỗi đêm xoá hẳn dòng nằm trong thùng rác quá thời hạn (mặc định 7 ngày, chỉnh bằng cài đặt trash.retention_days).",
    async run({ db, config, logger }) {
      const days = await getTrashRetentionDays(db, config.TRASH_RETENTION_DAYS);
      const results = await purgeTrash(db, days);
      logger.info({ job: "system-trash-purge", days, results }, "trash purged");
      await writeAudit(db, { command: "system.trash.purge", result: "success", actor: systemActor, details: { retention_days: days, results } });
    },
  },
  {
    name: "system-idempotency-purge",
    cron: "15 * * * *",
    description: "Mỗi giờ xoá Idempotency-Key quá 24 giờ.",
    async run({ db, logger }) {
      const n = await purgeIdempotencyKeys(db);
      logger.info({ job: "system-idempotency-purge", purged: n }, "idempotency keys purged");
    },
  },
  {
    name: "system-outbox-cleanup",
    cron: "30 3 * * *",
    tz: BUSINESS_TIMEZONE,
    description: "Mỗi đêm xoá sự kiện outbox đã xử lý quá 14 ngày (sự kiện `dead` được giữ lại để xem).",
    async run({ db, logger }) {
      const res = await db.execute(sql`DELETE FROM outbox WHERE status = 'processed' AND processed_at < now() - interval '14 days'`);
      logger.info({ job: "system-outbox-cleanup", purged: res.rowCount ?? 0 }, "outbox cleaned");
    },
  },
  {
    name: "system-audit-purge",
    cron: "0 4 1 * *",
    tz: BUSINESS_TIMEZONE,
    description: "Ngày 1 hằng tháng xoá nhật ký audit cũ hơn thời hạn giữ (cài đặt audit.retention_days, tối thiểu 730 ngày) qua hàm có kiểm soát soe_purge_audit_before.",
    async run({ db, logger }) {
      const days = await auditMinRetentionDays(db);
      const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
      const purged = await purgeAuditBefore(db, cutoff);
      logger.info({ job: "system-audit-purge", days, cutoff, purged }, "audit log purged");
      // Written after the purge, so this record itself is kept.
      await writeAudit(db, { command: "system.audit.purge", result: "success", actor: systemActor, details: { retention_days: days, cutoff: cutoff.toISOString(), purged } });
    },
  },
  {
    name: "auth-session-purge",
    cron: "45 3 * * *",
    tz: BUSINESS_TIMEZONE,
    description: "Mỗi đêm xoá phiên đăng nhập đã hết hạn hoặc bị thu hồi quá 30 ngày.",
    async run({ db, config, logger }) {
      const n = await purgeSessions(db, config.SESSION_IDLE_DAYS);
      logger.info({ job: "auth-session-purge", purged: n }, "sessions purged");
    },
  },
  {
    name: "notification-code-scrub",
    cron: "5 * * * *",
    description: "Mỗi giờ xoá mã xác thực khỏi thông báo đã quá 6 giờ (mã chỉ hiện trong 6 giờ).",
    async run({ db, logger }) {
      const n = await scrubExpiredCodes(db);
      logger.info({ job: "notification-code-scrub", scrubbed: n }, "verification codes scrubbed");
    },
  },
  {
    name: "notification-reminders",
    cron: "* * * * *",
    description: "Mỗi phút gửi các nhắc hẹn đã đến giờ rồi tính lần nhắc kế tiếp (nhắc lặp).",
    async run({ db, logger }) {
      const n = await runDueReminders(db);
      if (n > 0) logger.info({ job: "notification-reminders", sent: n }, "reminders sent");
    },
  },
  {
    name: "notification-purge",
    cron: "40 3 * * *",
    tz: BUSINESS_TIMEZONE,
    description: "Mỗi đêm xoá thông báo đã đọc quá 90 ngày và chưa đọc quá 180 ngày.",
    async run({ db, logger }) {
      const n = await purgeNotifications(db);
      logger.info({ job: "notification-purge", purged: n }, "notifications purged");
    },
  },
  {
    name: "game-rooms-sweep",
    cron: "7 * * * *",
    description: "Mỗi giờ dọn phòng Gamification: xoá phòng đã kết thúc quá 60 ngày (kèm người chơi và câu trả lời), kết thúc phòng không có động tĩnh quá 6 giờ, xoá phòng chơi thử treo.",
    async run({ db, logger }) {
      const r = await sweepGameRooms(db);
      logger.info({ job: "game-rooms-sweep", ...r }, "game rooms swept");
    },
  },
  {
    name: "notification-morning-digest",
    cron: "*/15 * * * *",
    tz: BUSINESS_TIMEZONE,
    description: "15 phút một lần gửi bản tin buổi sáng (deal cần chấm lại, sắp chốt, đợt đến hạn, nhắc hẹn trong ngày) cho người đến giờ đã chọn (mặc định 08:00, mỗi ngày, trễ tối đa 3 giờ); mỗi người một lần mỗi ngày, không có gì thì không gửi.",
    async run({ db, logger }) {
      const n = await runMorningDigest(db);
      logger.info({ job: "notification-morning-digest", sent: n }, "morning digests sent");
    },
  },
  {
    name: "form-response-watch-flush",
    cron: "* * * * *",
    description: "Mỗi phút gửi thông báo gom các phản hồi mới của form đã chờ hết 60 phút cho người bật công tắc (hai worker không gửi trùng; worker tắt thì lần chạy sau gửi bù).",
    async run({ db, logger }) {
      const n = await runResponseWatchFlush(db);
      if (n > 0) logger.info({ job: "form-response-watch-flush", sent: n }, "form response notices sent");
    },
  },
  {
    name: "deal-due-rules",
    cron: "30 8 * * *",
    tz: BUSINESS_TIMEZONE,
    description: "08:30 mỗi ngày chạy các quy tắc nhắc hạn Deal của từng cây (mỗi quy tắc một câu SQL), chạy bù ngày hôm qua nếu lỡ; mỗi mốc gửi một lần.",
    async run({ db, logger }) {
      const n = await runDueRules(db);
      logger.info({ job: "deal-due-rules", sent: n }, "deal due reminders sent");
    },
  },
  {
    name: "notification-ai-expiring",
    cron: "0 8 * * *",
    tz: BUSINESS_TIMEZONE,
    description: "08:00 mỗi ngày báo chủ kết nối AI sắp hết hạn trong 7 ngày (một lần cho mỗi kết nối).",
    async run({ db, logger }) {
      const n = await notifyExpiringConnections(db);
      logger.info({ job: "notification-ai-expiring", notified: n }, "expiring connections notified");
    },
  },
  {
    name: "onboarding-tasks",
    cron: "*/10 * * * *",
    description: "Mỗi 10 phút: việc onboard sắp tới trong 7 ngày (và việc đã tick ở bảng cũ) thành việc Workhub trong list \"Onboarding – <tên>\". Mỗi lần xuất hiện đúng một việc.",
    async run({ db, logger }) {
      const n = await runOnboardingMaterialize(db);
      if (n > 0) logger.info({ job: "onboarding-tasks", made: n }, "onboarding tasks made");
    },
  },
  {
    name: "onboarding-due",
    cron: "*/5 * * * *",
    description: "Mỗi 5 phút: việc onboard tới giờ nhắc mà chưa tick thì nhắc nhân sự; quá hạn thì báo nhân sự và leader (mỗi lần xuất hiện một lần).",
    async run({ db, logger }) {
      const r = await runOnboardingDue(db);
      if (r.reminded + r.overdue > 0) logger.info({ job: "onboarding-due", ...r }, "onboarding reminders sent");
    },
  },
  {
    name: "onboarding-checkpoints",
    cron: "*/10 * * * *",
    description: "Mỗi 10 phút: checkpoint onboard vừa chuyển Đạt thì đưa vào thông báo gom theo ngày cho leader.",
    async run({ db, logger }) {
      const n = await runCheckpointsPassed(db);
      if (n > 0) logger.info({ job: "onboarding-checkpoints", passed: n }, "onboarding checkpoints passed");
    },
  },
  {
    name: "onboarding-week-end",
    cron: "0 20 * * 0",
    tz: BUSINESS_TIMEZONE,
    description: "20:00 Chủ nhật: checkpoint của tuần onboard vừa qua chưa đạt thì báo nhân sự và leader.",
    async run({ db, logger }) {
      const n = await runWeekEnd(db);
      logger.info({ job: "onboarding-week-end", sent: n }, "onboarding week-end notices sent");
    },
  },
  {
    name: "workspace-recurrence-sweep",
    cron: "10 4 * * *",
    tz: BUSINESS_TIMEZONE,
    description: "04:10 mỗi đêm: chuỗi việc lặp có việc cuối đã Xong hoặc Không làm mà chưa có việc kế tiếp thì sinh bù (lưới an toàn; sinh trùng không xảy ra nhờ số thứ tự lần).",
    async run({ db, logger }) {
      const n = await sweepRecurrences(db, systemActor);
      if (n > 0) logger.info({ job: "workspace-recurrence-sweep", made: n }, "recurring tasks made");
    },
  },
  {
    name: "workspace-content-versions-purge",
    cron: "40 3 * * *",
    tz: BUSINESS_TIMEZONE,
    description: "03:40 mỗi đêm: phiên bản nội dung (Mô tả, Kết quả, Ghi chú list) quá 365 ngày thì xoá, trừ bản mới nhất của mỗi vùng.",
    async run({ db, logger }) {
      const n = await purgeContentVersions(db);
      if (n > 0) logger.info({ job: "workspace-content-versions-purge", purged: n }, "old content versions purged");
    },
  },
  {
    name: "workspace-due-rules",
    cron: "30 8 * * *",
    tz: BUSINESS_TIMEZONE,
    description: "08:30 mỗi ngày nhắc hạn việc Workhub theo quy tắc của từng cây (trước hạn, đúng hạn, quá hạn; cùng engine với nhắc hạn Deal), chạy bù ngày hôm qua nếu lỡ; mỗi mốc gửi một lần.",
    async run({ db, logger }) {
      const n = await runWorkspaceDueRules(db);
      logger.info({ job: "workspace-due-rules", sent: n }, "workspace due reminders sent");
    },
  },
  {
    name: "workspace-workload-warn",
    cron: "10 8 * * *",
    tz: BUSINESS_TIMEZONE,
    description: "08:10 mỗi ngày báo cho người có ngày vượt giờ làm (việc + họp quá 8h) trong 7 ngày tới (cùng số của Workload); mỗi người một thông báo mỗi ngày.",
    async run({ db, logger }) {
      const n = await runWorkloadWarnings(db);
      if (n > 0) logger.info({ job: "workspace-workload-warn", sent: n }, "workload warnings sent");
    },
  },
  {
    name: "workspace-timed-reminders",
    cron: "*/5 * * * *",
    description: "Mỗi 5 phút: việc có giờ hạn nhắc trong vòng 1 giờ trước hạn; Họp nhắc 15 phút trước giờ bắt đầu; việc có Lịch làm nhắc 10 phút trước; mỗi (việc, giờ) một lần.",
    async run({ db, logger }) {
      const n = await runTimedReminders(db);
      if (n > 0) logger.info({ job: "workspace-timed-reminders", sent: n }, "workspace timed reminders sent");
    },
  },
  {
    name: "workspace-google-calendar-sync",
    cron: "*/15 * * * *",
    description: "Mỗi 15 phút đọc lại lịch Google của những người đã nối (chỉ giờ, tên, bận/rảnh) vào bộ đệm; sự kiện đã huỷ bị xoá. Chưa cấu hình Google thì bỏ qua.",
    async run({ db, config, logger }) {
      const n = await syncAllCalendars(db, config, logger);
      if (n > 0) logger.info({ job: "workspace-google-calendar-sync", users: n }, "google calendars synced");
    },
  },
  ...datahubJobs,
  {
    name: "automation-schedule",
    cron: "* * * * *",
    description: "Mỗi phút xếp lượt chạy cho các automation có trigger Lịch định kỳ tới giờ (giờ Việt Nam; chạy bù 10 phút) và trigger Trước hoặc sau ngày đã chọn (chạy bù 24 giờ, không trùng).",
    async run({ db, logger }) {
      const n = (await runScheduleTick(db)) + (await runDateOffsetTick(db));
      if (n > 0) logger.info({ job: "automation-schedule", queued: n }, "scheduled automation runs queued");
    },
  },
  {
    name: "automation-sheet-poll",
    cron: "* * * * *",
    description: "Mỗi phút hỏi Google Sheet cho các automation có trigger Có dòng mới trong Sheet tới lượt (5 phút một lần mỗi automation, gộp theo file và người chọn): dòng thêm ở cuối, chạy khi dòng không đổi sau một lần hỏi lại; lỗi file thì dừng trigger và báo một lần. Chưa cấu hình Google thì bỏ qua.",
    async run({ db, config, logger }) {
      if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_CLIENT_SECRET) return;
      const n = await runSheetTick(db, config);
      if (n > 0) logger.info({ job: "automation-sheet-poll", queued: n }, "sheet row automation runs queued");
    },
  },
  {
    name: "automation-purge",
    cron: "20 4 * * *",
    tz: BUSINESS_TIMEZONE,
    description: "04:20 mỗi đêm xoá lượt chạy automation quá 30 ngày (lượt lỗi chưa xử lý 90 ngày, tối đa 10.000 lượt mỗi automation, lượt không khớp điều kiện sau 1 ngày), theo lô.",
    async run({ db, logger }) {
      const n = await purgeRuns(db);
      if (n > 0) logger.info({ job: "automation-purge", purged: n }, "automation runs purged");
    },
  },
  {
    name: "deal-index-months",
    cron: "10 0 * * *",
    tz: BUSINESS_TIMEZONE,
    description: "Mỗi ngày thêm dòng tháng mới vào bảng Index của mọi người khi sang tháng (Module 4 mục 5).",
    async run({ db, logger }) {
      await addIndexMonths(db, new Date(), logger);
    },
  },
  {
    name: "deal-quarter-snapshot",
    cron: "5 0 1 1,4,7,10 *",
    tz: BUSINESS_TIMEZONE,
    description: "00:05 ngày đầu mỗi quý: chụp snapshot dự báo các deal đang mở của mọi cây (Module 4 mục 11).",
    async run({ db, logger }) {
      const n = await snapshotAllTrees(db, new Date());
      logger.info({ job: "deal-quarter-snapshot", trees: n }, "quarter snapshots taken");
    },
  },
];
