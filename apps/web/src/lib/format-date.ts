const VN_ZONE = "Asia/Ho_Chi_Minh";

function parts(d: Date): Record<string, string> {
  return Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: VN_ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
}

/** `dd/mm/yyyy HH:mm` (24h, Vietnam time, no seconds). "—" for an empty or invalid value. */
export function formatAbsolute(v: string | Date | null | undefined): string {
  if (!v) return "—";
  const d = typeof v === "string" ? new Date(v) : v;
  if (Number.isNaN(d.getTime())) return "—";
  const p = parts(d);
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

/** A clock time for a moment today ("08:40"), else with its date ("15/12 08:40"). Cards say "lúc 08:40" from it. */
export function formatClock(v: string | Date | null | undefined, now: Date = new Date()): string {
  if (!v) return "—";
  const d = typeof v === "string" ? new Date(v) : v;
  if (Number.isNaN(d.getTime())) return "—";
  const p = parts(d);
  return dayKey(d) === dayKey(now) ? `${p.hour}:${p.minute}` : `${p.day}/${p.month} ${p.hour}:${p.minute}`;
}

const WEEKDAY_VI = ["Chủ nhật", "thứ Hai", "thứ Ba", "thứ Tư", "thứ Năm", "thứ Sáu", "thứ Bảy"];
/** A coming moment for reading: "08:00 hôm nay", "08:00 ngày mai", "09:00 thứ Hai" (within a week), else "dd/mm HH:mm". */
export function formatUpcoming(v: string | Date | null | undefined, now: Date = new Date()): string {
  if (!v) return "—";
  const d = typeof v === "string" ? new Date(v) : v;
  if (Number.isNaN(d.getTime())) return "—";
  const p = parts(d);
  const clock = `${p.hour}:${p.minute}`;
  const days = dayKey(d) - dayKey(now);
  if (days === 0) return `${clock} hôm nay`;
  if (days === 1) return `${clock} ngày mai`;
  if (days > 1 && days < 7) return `${clock} ${WEEKDAY_VI[new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day))).getUTCDay()]}`;
  return `${p.day}/${p.month} ${clock}`;
}

const dayKey = (d: Date) => {
  const p = parts(d);
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)) / 86_400_000;
};

/**
 * A past moment for reading: within 7 days "Vừa xong", "5 phút trước", "2 giờ trước", "Hôm qua 09:30", "3 ngày trước";
 * older or in the future the absolute `dd/mm/yyyy HH:mm`. One function for every list and card (module 12 V1, wording D4).
 */
export function formatWhen(v: string | Date | null | undefined, now: Date = new Date()): string {
  if (!v) return "—";
  const d = typeof v === "string" ? new Date(v) : v;
  if (Number.isNaN(d.getTime())) return "—";
  const ms = now.getTime() - d.getTime();
  if (ms < 0) return formatAbsolute(d);
  const min = Math.floor(ms / 60_000);
  const days = dayKey(now) - dayKey(d);
  if (days > 7) return formatAbsolute(d);
  if (min < 1) return "Vừa xong";
  if (min < 60) return `${min} phút trước`;
  if (days === 0) return `${Math.floor(min / 60)} giờ trước`;
  const p = parts(d);
  if (days === 1) return `Hôm qua ${p.hour}:${p.minute}`;
  return `${days} ngày trước`;
}
