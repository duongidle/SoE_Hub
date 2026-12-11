import type { ListFlag } from "./types";

export const FLAG_LABEL: Record<ListFlag, string> = { no_next: "Thiếu việc tiếp theo", cold: "Nguội", late_group: "Nhóm trễ" };
export const FLAG_HINT: Record<ListFlag, string> = {
  no_next: "Không còn việc nào đang mở",
  cold: "Lâu không có hoạt động",
  late_group: "Có nhóm quá hạn mà còn việc mở",
};

export type SortKey = "name" | "progress" | "due" | "activity" | "open" | "flags";
export const SORT_LABEL: Record<SortKey, string> = { name: "Tên", progress: "Tiến độ", due: "Hạn", activity: "Hoạt động gần nhất", open: "Số việc mở", flags: "Số cờ" };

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
