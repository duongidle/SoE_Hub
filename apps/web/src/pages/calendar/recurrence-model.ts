import { addDays, isoWeekday } from "../workhub/model";

/**
 * Lặp lại của sự kiện, như Google Calendar (design module10 8.3): đọc và dựng dòng RRULE, và câu tiếng Việt cho từng quy tắc. Thuần, không gọi server.
 * Ngày là "YYYY-MM-DD" (giờ Việt Nam); thứ là 1 (T2) tới 7 (CN).
 */

export type Freq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
export type MonthlyBy = { kind: "day"; day: number } | { kind: "nth"; n: number; weekday: number };
export type RuleEnd = { kind: "never" } | { kind: "until"; date: string } | { kind: "count"; count: number };
export interface Rule { freq: Freq; interval: number; byDay: number[]; monthly: MonthlyBy; end: RuleEnd }
export type Preset = "none" | "daily" | "weekly" | "monthly_day" | "monthly_nth" | "monthly_last" | "yearly" | "weekdays" | "custom";

const CODES = ["", "MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const FULL = ["", "thứ Hai", "thứ Ba", "thứ Tư", "thứ Năm", "thứ Sáu", "thứ Bảy", "Chủ nhật"];
const ORD = ["", "thứ nhất", "thứ hai", "thứ ba", "thứ tư", "thứ năm"];
const UNIT: Record<Freq, string> = { DAILY: "ngày", WEEKLY: "tuần", MONTHLY: "tháng", YEARLY: "năm" };

export const weekdayFull = (w: number): string => FULL[w] ?? "";
const monthLength = (d: string): number => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).getUTCDate();
/** Which occurrence of its weekday in the month a date is (1 to 5), and whether it is the last one. */
export function nthOfMonth(d: string): { n: number; last: boolean } {
  const day = Number(d.slice(8, 10));
  return { n: Math.ceil(day / 7), last: day + 7 > monthLength(d) };
}

/** The default rule a date starts a custom rule from: weekly on its own weekday, monthly on its own day. */
export function defaultRule(date: string): Rule {
  return { freq: "WEEKLY", interval: 1, byDay: [isoWeekday(date)], monthly: { kind: "day", day: Number(date.slice(8, 10)) }, end: { kind: "never" } };
}

/** The rule a preset of the menu stands for, for the day the event starts. */
export function presetRule(p: Exclude<Preset, "none" | "custom">, date: string): Rule {
  const base = defaultRule(date);
  const { n } = nthOfMonth(date);
  const wd = isoWeekday(date);
  switch (p) {
    case "daily": return { ...base, freq: "DAILY", byDay: [] };
    case "weekly": return base;
    case "monthly_day": return { ...base, freq: "MONTHLY", byDay: [] };
    case "monthly_nth": return { ...base, freq: "MONTHLY", byDay: [], monthly: { kind: "nth", n, weekday: wd } };
    case "monthly_last": return { ...base, freq: "MONTHLY", byDay: [], monthly: { kind: "nth", n: -1, weekday: wd } };
    case "yearly": return { ...base, freq: "YEARLY", byDay: [] };
    case "weekdays": return { ...base, freq: "WEEKLY", byDay: [1, 2, 3, 4, 5] };
  }
}

/** The entries of the menu for a date, in the order of Google: [value, label]. The "last" entry shows only when the date is in the last week of its month. */
export function presetOptions(date: string): { value: Preset; label: string }[] {
  const { n, last } = nthOfMonth(date);
  const wd = weekdayFull(isoWeekday(date));
  const out: { value: Preset; label: string }[] = [
    { value: "none", label: "Không lặp lại" },
    { value: "daily", label: "Hằng ngày" },
    { value: "weekly", label: `Hằng tuần vào ${wd}` },
    { value: "monthly_day", label: `Hằng tháng vào ngày ${Number(date.slice(8, 10))}` },
  ];
  if (n <= 4) out.push({ value: "monthly_nth", label: `Hằng tháng vào ${wd} ${ORD[n]}` });
  if (last) out.push({ value: "monthly_last", label: `Hằng tháng vào ${wd} cuối cùng` });
  out.push(
    { value: "yearly", label: `Hằng năm vào ngày ${Number(date.slice(8, 10))} tháng ${Number(date.slice(5, 7))}` },
    { value: "weekdays", label: "Mọi ngày trong tuần (T2 đến T6)" },
    { value: "custom", label: "Tuỳ chỉnh…" },
  );
  return out;
}

const compact = (d: string): string => d.replaceAll("-", "");

/** The RRULE line of a rule. `allDay`: UNTIL is a date; a timed event needs UNTIL as an instant (the end of that Vietnam day in UTC). */
export function buildRule(r: Rule, allDay: boolean): string {
  const parts = [`FREQ=${r.freq}`];
  if (r.interval > 1) parts.push(`INTERVAL=${r.interval}`);
  if (r.freq === "WEEKLY" && r.byDay.length > 0) parts.push(`BYDAY=${[...r.byDay].sort((a, b) => a - b).map((w) => CODES[w]).join(",")}`);
  if (r.freq === "MONTHLY") parts.push(r.monthly.kind === "day" ? `BYMONTHDAY=${r.monthly.day}` : `BYDAY=${r.monthly.n}${CODES[r.monthly.weekday]}`);
  if (r.end.kind === "count") parts.push(`COUNT=${r.end.count}`);
  if (r.end.kind === "until") parts.push(allDay ? `UNTIL=${compact(r.end.date)}` : `UNTIL=${compact(r.end.date)}T165959Z`);
  return `RRULE:${parts.join(";")}`;
}

export interface ParsedRecurrence {
  /** The first RRULE as a rule; null when there is none or it uses parts the menu cannot show. */
  rule: Rule | null;
  /** A RRULE the menu cannot show (BYSETPOS, BYMONTH, ...): leave it alone unless the person changes it. */
  exotic: boolean;
  /** The other lines (EXDATE, RDATE): kept when the rule is rebuilt. */
  rest: string[];
}

/** The Vietnam day an UNTIL value ends on: a date as it is; an instant at 17:00 UTC or later is already the next day in Vietnam (UTC+7). */
const untilDate = (v: string): string => {
  const d = `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
  return v.length > 8 && Number(v.slice(9, 11)) >= 17 ? addDays(d, 1) : d;
};

/** Reads the lines of `recurrence` of an event. `start` is the day the event starts (a monthly rule with no day means that day). */
export function parseRecurrence(lines: string[], start: string): ParsedRecurrence {
  const rrules = lines.filter((l) => /^RRULE:/i.test(l));
  const rest = lines.filter((l) => !/^RRULE:/i.test(l));
  if (rrules.length === 0) return { rule: null, exotic: false, rest };
  if (rrules.length > 1) return { rule: null, exotic: true, rest };
  const kv = new Map(rrules[0]!.slice(6).split(";").map((p) => { const i = p.indexOf("="); return [p.slice(0, i).toUpperCase(), p.slice(i + 1)] as const; }));
  const known = new Set(["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "COUNT", "UNTIL", "WKST"]);
  const freq = kv.get("FREQ") as Freq | undefined;
  if (!freq || !(freq in UNIT) || [...kv.keys()].some((k) => !known.has(k))) return { rule: null, exotic: true, rest };
  const interval = Math.max(1, Number(kv.get("INTERVAL") ?? 1) || 1);
  const days = (kv.get("BYDAY") ?? "").split(",").filter(Boolean);
  let byDay: number[] = [];
  let monthly: MonthlyBy = { kind: "day", day: Number(start.slice(8, 10)) };
  if (freq === "WEEKLY") {
    byDay = days.map((d) => CODES.indexOf(d.toUpperCase())).filter((w) => w > 0);
    if (byDay.length !== days.length) return { rule: null, exotic: true, rest };
    if (byDay.length === 0) byDay = [isoWeekday(start)];
  } else if (freq === "MONTHLY") {
    const md = kv.get("BYMONTHDAY");
    if (md !== undefined) { const day = Number(md); if (!Number.isInteger(day) || day < 1 || day > 31) return { rule: null, exotic: true, rest }; monthly = { kind: "day", day }; }
    else if (days.length === 1) {
      const m = /^(-?\d)([A-Z]{2})$/i.exec(days[0]!);
      const wd = m ? CODES.indexOf(m[2]!.toUpperCase()) : 0;
      if (!m || wd < 1) return { rule: null, exotic: true, rest };
      monthly = { kind: "nth", n: Number(m[1]), weekday: wd };
    } else if (days.length > 1) return { rule: null, exotic: true, rest };
  } else if (days.length > 0 || kv.has("BYMONTHDAY")) return { rule: null, exotic: true, rest };
  let end: RuleEnd = { kind: "never" };
  if (kv.has("COUNT")) end = { kind: "count", count: Math.max(1, Number(kv.get("COUNT")) || 1) };
  else if (kv.has("UNTIL")) { const u = kv.get("UNTIL")!; if (!/^\d{8}(T\d{6}Z?)?$/.test(u)) return { rule: null, exotic: true, rest }; end = { kind: "until", date: untilDate(u) }; }
  return { rule: { freq, interval, byDay, monthly, end }, exotic: false, rest };
}

/** Which entry of the menu a rule is (a rule with an end, or one the menu has no entry for, is "custom"). */
export function presetOf(rule: Rule | null, date: string, allDay = true): Preset {
  if (!rule) return "none";
  const mine = buildRule(rule, allDay);
  for (const p of ["daily", "weekly", "monthly_day", "monthly_nth", "monthly_last", "yearly", "weekdays"] as const) if (mine === buildRule(presetRule(p, date), allDay)) return p;
  return "custom";
}

const dmy = (d: string): string => `${Number(d.slice(8, 10))} thg ${Number(d.slice(5, 7))}, ${d.slice(0, 4)}`;

/** The sentence under the menu, like Google: "Hằng tuần vào thứ Hai, thứ Tư", "Mỗi 2 tuần vào thứ Ba, đến 31 thg 12, 2026". */
export function describeRule(r: Rule): string {
  const every = r.interval === 1 ? { DAILY: "Hằng ngày", WEEKLY: "Hằng tuần", MONTHLY: "Hằng tháng", YEARLY: "Hằng năm" }[r.freq] : `Mỗi ${r.interval} ${UNIT[r.freq]}`;
  let s = every;
  if (r.freq === "WEEKLY") {
    const wds = [...r.byDay].sort((a, b) => a - b);
    if (wds.join() === "1,2,3,4,5" && r.interval === 1) s = "Mọi ngày trong tuần (T2 đến T6)";
    else if (wds.length > 0) s += ` vào ${wds.map(weekdayFull).join(", ")}`;
  } else if (r.freq === "MONTHLY") {
    s += r.monthly.kind === "day" ? ` vào ngày ${r.monthly.day}` : ` vào ${weekdayFull(r.monthly.weekday)} ${r.monthly.n === -1 ? "cuối cùng" : ORD[r.monthly.n] ?? ""}`;
  }
  if (r.end.kind === "until") s += `, đến ${dmy(r.end.date)}`;
  if (r.end.kind === "count") s += `, ${r.end.count} lần`;
  return s;
}

/** The sentence for the lines of an event; "Lặp lại tuỳ chỉnh" for a rule the menu cannot show; "" for none. */
export function describeRecurrence(lines: string[], start: string): string {
  const p = parseRecurrence(lines, start);
  if (p.rule) return describeRule(p.rule);
  return p.exotic ? "Lặp lại tuỳ chỉnh" : "";
}

/** The lines to send: the rule and the lines (EXDATE...) kept from before. */
export const recurrenceLines = (rule: Rule | null, rest: string[], allDay: boolean): string[] => (rule ? [buildRule(rule, allDay), ...rest] : []);
