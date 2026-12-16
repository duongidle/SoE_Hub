import type { QuickToken } from "./types";

/** Pure rules of the Workhub screens: dates in Vietnam time, grouping by deadline, texts. No fetching, no React. */

const VN = "Asia/Ho_Chi_Minh";
const DAY_MS = 86_400_000;

/** Today in Vietnam, "YYYY-MM-DD". */
export function vnToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: VN }).format(now);
}

const utc = (d: string): number => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));

export function addDays(d: string, n: number): string {
  return new Date(utc(d) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from `a` to `b` (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((utc(b) - utc(a)) / DAY_MS);
}

/** 1 = Monday ... 7 = Sunday. */
export function isoWeekday(d: string): number {
  const w = new Date(utc(d)).getUTCDay();
  return w === 0 ? 7 : w;
}

const WEEKDAY = ["", "T2", "T3", "T4", "T5", "T6", "T7", "CN"];
export const weekdayName = (n: number): string => WEEKDAY[n] ?? "";

const dm = (d: string): string => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** The time of an ISO instant in Vietnam, "HH:MM". */
export function vnTime(iso: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: VN, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.hour}:${p.minute}`;
}

/** "12/12 14:30" for an ISO instant, Vietnam time (the year only when it is not this year). */
export function vnStamp(iso: string, now: Date = new Date()): string {
  const d = vnDateOf(iso);
  const sameYear = d.slice(0, 4) === vnToday(now).slice(0, 4);
  return `${dm(d)}${sameYear ? "" : `/${d.slice(0, 4)}`} ${vnTime(iso)}`;
}

/** The date of an ISO instant in Vietnam. */
export const vnDateOf = (iso: string): string => new Intl.DateTimeFormat("en-CA", { timeZone: VN }).format(new Date(iso));

/** "Hôm nay", "Ngày mai", "Hôm qua", "T6" within a week, else "12/12" (with the year when it is not this year); a time follows when the task has one. */
export function dueText(dueDate: string | null, dueAt: string | null, today: string): string {
  if (!dueDate) return "";
  const diff = daysBetween(today, dueDate);
  let t: string;
  if (diff === 0) t = "Hôm nay";
  else if (diff === 1) t = "Ngày mai";
  else if (diff === -1) t = "Hôm qua";
  else if (diff > 1 && diff < 7) t = weekdayName(isoWeekday(dueDate));
  else t = dueDate.slice(0, 4) === today.slice(0, 4) ? dm(dueDate) : `${dm(dueDate)}/${dueDate.slice(0, 4)}`;
  return dueAt ? `${t} ${vnTime(dueAt)}` : t;
}

export interface Due { due_date: string | null; due_at: string | null }

/** A task is late when its time has passed, or (no time) its day is before today. */
export function isOverdue(t: Due, now: Date = new Date()): boolean {
  if (!t.due_date) return false;
  if (t.due_at) return new Date(t.due_at).getTime() < now.getTime();
  return t.due_date < vnToday(now);
}

export type DueBucket = "overdue" | "today" | "week" | "later" | "none";
export const BUCKET_LABEL: Record<DueBucket, string> = { overdue: "Quá hạn", today: "Hôm nay", week: "7 ngày tới", later: "Sau đó", none: "Chưa có hạn" };
const BUCKET_ORDER: DueBucket[] = ["overdue", "today", "week", "later", "none"];

export function dueBucket(t: Due, now: Date = new Date()): DueBucket {
  if (!t.due_date) return "none";
  const today = vnToday(now);
  if (isOverdue(t, now)) return "overdue";
  if (t.due_date === today) return "today";
  return daysBetween(today, t.due_date) <= 7 ? "week" : "later";
}

export interface Group<T> { key: string; label: string; rows: T[]; tone?: "bad" | "warn" }

/** Groups tasks by deadline (Quá hạn, Hôm nay, 7 ngày tới, Sau đó, Chưa có hạn); empty groups are left out and the order of the rows is kept. */
export function groupByDue<T extends Due>(rows: T[], now: Date = new Date()): Group<T>[] {
  const by = new Map<DueBucket, T[]>();
  for (const r of rows) {
    const b = dueBucket(r, now);
    (by.get(b) ?? by.set(b, []).get(b)!).push(r);
  }
  return BUCKET_ORDER.filter((b) => by.has(b)).map((b) => ({ key: b, label: BUCKET_LABEL[b], rows: by.get(b)!, tone: b === "overdue" ? ("bad" as const) : undefined }));
}

/**
 * Groups tasks by the deal (row) they are stuck to, deals in the alphabetical order of their names (a deal whose name is not known yet shows as "Deal"),
 * tasks in the order given. A task with no row is left out.
 */
export function groupByDeal<T extends { row_id: string | null }>(rows: T[], names: ReadonlyMap<string, string>): Group<T>[] {
  const by = new Map<string, T[]>();
  for (const r of rows) {
    if (!r.row_id) continue;
    (by.get(r.row_id) ?? by.set(r.row_id, []).get(r.row_id)!).push(r);
  }
  return [...by.entries()]
    .map(([id, list]) => ({ key: id, label: names.get(id) ?? "Deal", rows: list }))
    .sort((a, b) => a.label.localeCompare(b.label, "vi") || a.key.localeCompare(b.key));
}

export const STATUS_LABEL: Record<string, string> = { todo: "Cần làm", doing: "Đang làm", review: "Chờ duyệt", done: "Xong", wont_do: "Không làm", cancelled: "Huỷ" };
export const LIST_STATUS_LABEL: Record<"active" | "paused" | "done" | "archived", string> = { active: "Đang chạy", paused: "Tạm dừng", done: "Xong", archived: "Lưu trữ" };
export const ROLE_LABEL: Record<"manager" | "member" | "follower", string> = { manager: "Quản lý list", member: "Thành viên", follower: "Theo dõi" };
export const PRIORITY_LABEL: Record<string, string> = { high: "Cao", medium: "Trung bình", low: "Thấp" };
export const isOpenStatus = (s: string): boolean => s === "todo" || s === "doing" || s === "review";

/** "1h20", "45p", "2h". */
export function estimateText(min: number | null | undefined): string {
  if (!min) return "";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? (m ? `${h}h${String(m).padStart(2, "0")}` : `${h}h`) : `${m}p`;
}

const NTH: Record<number, string> = { 1: "đầu tiên", 2: "thứ hai", 3: "thứ ba", 4: "thứ tư", [-1]: "cuối cùng" };

/** Text of a recurrence rule in words. */
export function recurrenceText(rule: unknown): string {
  const r = (rule ?? {}) as { freq?: string; interval?: number; weekdays?: number[]; month_mode?: string; month_day?: number; nth?: number; weekday?: number };
  const n = r.interval ?? 1;
  switch (r.freq) {
    case "day": return n === 1 ? "Hằng ngày" : `Mỗi ${n} ngày`;
    case "weekday": return "Mỗi ngày làm việc";
    case "week": {
      const days = r.weekdays?.length ? ` vào ${r.weekdays.map(weekdayName).join(", ")}` : "";
      return (n === 1 ? "Hằng tuần" : `Mỗi ${n} tuần`) + days;
    }
    case "month": {
      const every = n === 1 ? "mỗi tháng" : `mỗi ${n} tháng`;
      if (r.month_mode === "nth_weekday") return `${weekdayName(r.weekday ?? 1)} ${NTH[r.nth ?? 1] ?? "đầu tiên"} ${every}`;
      if (r.month_mode === "last_day") return `Ngày cuối ${every}`;
      return r.month_day ? `Ngày ${r.month_day} ${every}` : n === 1 ? "Hằng tháng" : `Mỗi ${n} tháng`;
    }
    case "year": return n === 1 ? "Hằng năm" : `Mỗi ${n} năm`;
    default: return "Lặp";
  }
}

/** "#[tên có dấu cách]" / "#\"tên\"" / "#tên" to the bare lower-case name. */
export const tagName = (token: string): string => token.replace(/^#/, "").replace(/^\[(.*)\]$/, "$1").replace(/^"(.*)"$/, "$1").trim().toLowerCase();

/**
 * The task name once the recognised phrases are taken out, except the kinds the person dismissed (their text stays in the name).
 * `tokens` positions are in `text` (the server parses the NFC form).
 */
export function nameWithout(text: string, tokens: QuickToken[], dismissed: ReadonlySet<string>): string {
  const cut = tokens.filter((t) => !dismissed.has(t.kind) && !(t.kind === "tag" && dismissed.has(`tag:${tagName(t.text)}`))).sort((a, b) => a.start - b.start);
  let out = "";
  let at = 0;
  for (const t of cut) {
    if (t.start < at) continue;
    out += text.slice(at, t.start);
    at = t.end;
  }
  out += text.slice(at);
  return out.replace(/\s+/g, " ").trim();
}

/** Dates and times a person types into the date boxes: "dd/mm", "dd/mm/yyyy" or "yyyy-mm-dd" to "YYYY-MM-DD", else null. */
export function parseDateInput(text: string, today: string): string | null {
  const s = text.trim();
  let y: number, mo: number, d: number;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(s))) {
    d = Number(m[1]);
    mo = Number(m[2]);
    y = m[3] ? Number(m[3]) : Number(today.slice(0, 4));
  } else return null;
  const iso = `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const back = new Date(utc(iso)).toISOString().slice(0, 10);
  return back === iso ? iso : null;
}

/** The change a history line shows, as words. */
export const FIELD_LABEL: Record<string, string> = {
  create: "Tạo việc", name: "Tên việc", status: "Trạng thái", assignee_id: "Người nhận", assigner_id: "Người giao", priority: "Ưu tiên", due_date: "Hạn", due_at: "Giờ hạn", plan_start: "Lịch làm từ", plan_end: "Lịch làm đến",
  estimate_min: "Giờ ước lượng", list_id: "List", section_id: "Nhóm", parent_id: "Việc cha", approval: "Cần duyệt", meeting: "Thông tin họp", watcher_added: "Thêm người theo dõi", watcher_removed: "Bỏ người theo dõi",
  tag_added: "Thêm tag", tag_removed: "Bỏ tag", attachment_added: "Thêm đính kèm", attachment_removed: "Bỏ đính kèm", recurrence: "Lặp", due_request: "Xin dời hạn", "content:description": "Mô tả", "content:result": "Kết quả",
  completed_at: "Hoàn thành lúc", cancel_reason: "Lý do huỷ", is_private: "Riêng tư", watchers: "Người theo dõi", tags: "Tag", current_approver_id: "Người duyệt hiện tại", pending_approver_ids: "Người duyệt tiếp theo", row_id: "Dòng gắn", row_table_id: "Bảng của dòng gắn", attachments: "Đính kèm", description: "Mô tả",
};

/** What a task in the Inbox still lacks (design 2.1): a place, a priority (not for a meeting), a deadline, a receiver. A sub-task is placed by its parent. */
export function missingParts(t: { list_id: string | null; row_id: string | null; parent_id: string | null; kind: string; priority: string | null; due_date: string | null; assignee_id: string | null }): string[] {
  const lost: string[] = [];
  if (!t.list_id && !t.row_id && !t.parent_id) lost.push("list");
  if (t.kind !== "meeting" && !t.priority) lost.push("ưu tiên");
  if (!t.due_date) lost.push("hạn");
  if (!t.assignee_id) lost.push("người nhận");
  return lost;
}
