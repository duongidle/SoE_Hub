import { z } from "zod";

/**
 * When the morning digest goes out (design module6 5.5): each person picks a Vietnam time on a 15-minute step and the weekdays. The job runs every
 * 15 minutes and sends to whoever is due: chosen time <= now (Vietnam), today is ticked, and now - chosen time <= `DIGEST_WINDOW_MIN` (a job that was down
 * for a while still catches up, but a digest never comes in the afternoon). Once a day per person (source id `digest.morning:<day>`).
 */
export const DIGEST_DEFAULT_AT = "08:00";
export const DIGEST_ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
export const DIGEST_WINDOW_MIN = 180;

export const DigestAt = z
  .string()
  .regex(/^([01]\d|2[0-3]):(00|15|30|45)$/, "Giờ dạng HH:MM, bước 15 phút.")
  .describe("Giờ gửi bản tin buổi sáng (giờ Việt Nam), dạng HH:MM, bước 15 phút. Mặc định 08:00.");
export const DigestDays = z
  .array(z.number().int().min(0).max(6))
  .min(1, "Chọn ít nhất một ngày.")
  .max(7)
  .refine((d) => new Set(d).size === d.length, "Các ngày không được trùng.")
  .describe("Các ngày trong tuần nhận bản tin: 0 = Chủ nhật ... 6 = Thứ bảy. Ít nhất một ngày; muốn tắt hẳn thì dùng morning_digest.");

const VN_MS = 7 * 3600_000;

/** Vietnam clock of `now`: minutes since midnight and weekday (0 = Sunday). */
export function vnClock(now: Date): { minutes: number; weekday: number } {
  const local = new Date(now.getTime() + VN_MS);
  return { minutes: local.getUTCHours() * 60 + local.getUTCMinutes(), weekday: local.getUTCDay() };
}
