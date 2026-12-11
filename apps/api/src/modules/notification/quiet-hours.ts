import { z } from "zod";

/**
 * Quiet hours of Web Push (design module6 5.2, module10 7). Per person, kept in their preferences under `notify.quiet`. In the quiet time a notification is
 * still saved and the bell still counts it, but it is NOT pushed to the devices. What still goes: `important` ones and the reminders the person sets by the
 * clock (`BYPASS_TYPES`). A mandatory type that is only `normal` (a new task, say) waits for the end of the quiet time. Times are Vietnam time.
 */
const Hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Giờ dạng HH:MM.");
export const QuietPref = z.object({
  enabled: z.boolean(),
  /** From and to ("21:00" to "07:30" crosses midnight). Equal times = no quiet time of the day. */
  from: Hhmm,
  to: Hhmm,
  /** Whole days that are quiet: 0 = Sunday ... 6 = Saturday. */
  days: z.array(z.number().int().min(0).max(6)).max(7),
});
export type QuietPrefT = z.infer<typeof QuietPref>;
/** Module 6 5.2: 21:00-07:30 every day and all of Sunday. */
export const DEFAULT_QUIET: QuietPrefT = { enabled: true, from: "21:00", to: "07:30", days: [0] };

const VN_MS = 7 * 3600_000;
const minOf = (s: string): number => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

/** Is `now` inside the quiet time of this preference? */
export function isQuietNow(pref: QuietPrefT, now: Date): boolean {
  if (!pref.enabled) return false;
  const local = new Date(now.getTime() + VN_MS);
  if (pref.days.includes(local.getUTCDay())) return true;
  const t = local.getUTCHours() * 60 + local.getUTCMinutes();
  const a = minOf(pref.from);
  const b = minOf(pref.to);
  if (a === b) return false;
  return a < b ? t >= a && t < b : t >= a || t < b;
}
