import type { ListFlag } from "./types";

export const FLAG_LABEL: Record<ListFlag, string> = { no_next: "Thiếu việc tiếp theo", cold: "Nguội", late_group: "Nhóm trễ" };
export const FLAG_HINT: Record<ListFlag, string> = {
  no_next: "Không còn việc nào đang mở",
  cold: "Lâu không có hoạt động",
  late_group: "Có nhóm quá hạn mà còn việc mở",
};

export type SortKey = "name" | "progress" | "due" | "activity" | "open" | "flags" | "status" | "priority" | "folder";
export const SORT_LABEL: Record<SortKey, string> = { name: "Tên", progress: "Tiến độ", due: "Hạn", activity: "Hoạt động gần nhất", open: "Số việc mở", flags: "Số cờ", status: "Trạng thái", priority: "Mức ưu tiên", folder: "Thư mục" };
/** The sorts that are not groups (the ones the select "Sắp theo" offers); the groups have their own select. */
export const PLAIN_SORTS: SortKey[] = ["name", "progress", "due", "activity", "open", "flags"];

/** How the page is grouped: the server sorts by the same key so a group is never split between two pages. */
export type GroupKey = "none" | "status" | "priority" | "folder";
export const GROUP_LABEL: Record<GroupKey, string> = { none: "Không nhóm", status: "Nhóm theo trạng thái", priority: "Nhóm theo mức ưu tiên", folder: "Nhóm theo thư mục" };
export const STATUS_ORDER = ["active", "paused", "done", "archived"] as const;
export const STATUS_LABELS: Record<(typeof STATUS_ORDER)[number], string> = { active: "Đang chạy", paused: "Tạm dừng", done: "Xong", archived: "Lưu trữ" };
const PRIORITY_NAME: Record<string, string> = { high: "Ưu tiên cao", medium: "Ưu tiên trung bình", low: "Ưu tiên thấp" };

export interface ListGroup<T> { key: string; label: string; items: T[] }
/** Cuts the (already sorted) lists of a page into groups, in the order they come. `folderName`: the name of a shared folder by id. */
export function groupLists<T extends { status: string; priority: string | null; folder_id: string | null }>(items: readonly T[], by: GroupKey, folderName: (id: string) => string | undefined): ListGroup<T>[] {
  if (by === "none") return [{ key: "all", label: "", items: [...items] }];
  const out: ListGroup<T>[] = [];
  for (const it of items) {
    const [key, label] = by === "status" ? [it.status, STATUS_LABELS[it.status as keyof typeof STATUS_LABELS] ?? it.status]
      : by === "priority" ? [it.priority ?? "none", it.priority ? (PRIORITY_NAME[it.priority] ?? it.priority) : "Chưa đặt mức ưu tiên"]
      : [it.folder_id ?? "none", it.folder_id ? (folderName(it.folder_id) ?? "Thư mục khác") : "Không có thư mục"];
    const last = out[out.length - 1];
    if (last && last.key === key) last.items.push(it); else out.push({ key: key!, label: label!, items: [it] });
  }
  return out;
}

/** The text of the "nguội" flag: how long the list has been quiet. */
export function flagText(flag: ListFlag, idleDays: number | null, lateGroups: number | null): string {
  if (flag === "cold") return idleDays !== null ? `Nguội ${idleDays} ngày` : FLAG_LABEL.cold;
  if (flag === "late_group") return lateGroups && lateGroups > 1 ? `${lateGroups} nhóm trễ` : FLAG_LABEL.late_group;
  return FLAG_LABEL[flag];
}

/** "1–20 / 134" for the pager. */
export function rangeText(page: number, pageSize: number, total: number): string {
  if (total === 0) return "0";
  const from = (page - 1) * pageSize + 1;
  return `${from}–${Math.min(total, page * pageSize)} / ${total}`;
}

/** Number of pages the pager has (at least one). */
export const pageCount = (total: number, pageSize: number): number => Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
