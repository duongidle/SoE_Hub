/**
 * Phím tắt (module 10 mục 9.7): bảng mã lệnh và phím mặc định, phím người dùng đã đổi (lưu theo người ở `workhub.keys`), phát hiện trùng.
 * Thuần, không đụng React, để test được. Ctrl+K, `?` và `/` là phím cố định, không đổi được.
 */
export interface ShortcutDef {
  id: string;
  label: string;
  group: string;
  /** Phím mặc định (`e.key`, chữ thường), null = không có phím. */
  key: string | null;
  /** false: lệnh chưa làm; chưa hiện ở bảng phím tắt. */
  live?: boolean;
}

/** Không đổi được, không gán cho lệnh khác. */
export const FIXED_KEYS: { label: string; what: string }[] = [
  { label: "Ctrl+K (⌘K)", what: "Mở bảng lệnh" },
  { label: "?", what: "Mở bảng phím tắt" },
  { label: "/", what: "Tới ô tìm của trang" },
  { label: "↑ ↓", what: "Chuyển việc trong ngăn chi tiết (Workhub)" },
  { label: "Esc", what: "Đóng ngăn chi tiết, hộp thoại" },
];
const RESERVED = new Set(["?", "/", "Escape", "Tab", "Enter", " ", "Backspace"]);

export const VIEW_SHORTCUTS = [
  { id: "workhub.view.list", label: "Danh sách", key: "1" },
  { id: "workhub.view.table", label: "Bảng", key: "2" },
  { id: "workhub.view.board", label: "Kanban", key: "3" },
  { id: "workhub.view.calendar", label: "Lịch", key: "4" },
  { id: "workhub.view.gantt", label: "Gantt", key: "5" },
  { id: "workhub.view.matrix", label: "Ma trận", key: "6" },
] as const;

export const SHORTCUT_DEFS: ShortcutDef[] = [
  { id: "workhub.add", label: "Thêm việc", group: "Workhub", key: "n" },
  { id: "workhub.today", label: "Về Hôm nay", group: "Workhub", key: "t" },
  { id: "workhub.inbox.process", label: "Xử lý Inbox", group: "Workhub", key: null },
  ...VIEW_SHORTCUTS.map((v) => ({ id: v.id, label: `Dạng xem ${v.label} (trong list)`, group: "Workhub", key: v.key })),
  { id: "workhub.cancel", label: "Huỷ các việc đang chọn", group: "Workhub", key: "Delete" },
  { id: "workhub.focus", label: "Bắt đầu Focus việc đang chọn", group: "Workhub", key: "f" },
  { id: "workhub.sticky", label: "Mở Sticky note", group: "Workhub", key: null },
];

export const NONE = "none";
export type KeyOverrides = Record<string, string>;

/** Phím của một lần bấm, hoặc null khi đó là phím chỉ để bổ trợ hay có Ctrl/⌘/Alt (không dùng làm phím tắt một chạm). */
export function keyOfEvent(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): string | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (["Shift", "Control", "Alt", "Meta", "CapsLock", "Dead", "Process", "Unidentified"].includes(e.key)) return null;
  return e.key.length === 1 ? e.key.toLowerCase() : e.key;
}

/** Phím đang dùng của từng lệnh (mặc định, đè bởi phím đã đổi); lệnh không có phím không có trong kết quả. */
export function effectiveKeys(overrides: KeyOverrides | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of SHORTCUT_DEFS) {
    const k = overrides?.[d.id] ?? d.key;
    if (k && k !== NONE) out[d.id] = k;
  }
  return out;
}

/** Lệnh của một phím (null: không có). */
export function commandOfKey(key: string, overrides: KeyOverrides | null | undefined): string | null {
  const m = effectiveKeys(overrides);
  return Object.keys(m).find((id) => m[id] === key) ?? null;
}

/** Lỗi khi gán `key` cho lệnh `id`; null = gán được. */
export function validateKey(id: string, key: string, overrides: KeyOverrides | null | undefined): string | null {
  if (key === NONE) return null;
  if (RESERVED.has(key)) return key === "Escape" ? "Esc dùng để đóng, không gán được." : `Phím ${keyLabel(key)} đã dành cho hệ thống.`;
  const other = commandOfKey(key, overrides);
  if (other && other !== id) return `Phím này đang dùng cho "${SHORTCUT_DEFS.find((d) => d.id === other)?.label ?? other}".`;
  return null;
}

/** Bộ phím đã đổi sau khi gán `key` cho `id` (null = về mặc định): chỉ giữ chỗ khác phím mặc định, để bản lưu gọn. */
export function withKey(overrides: KeyOverrides | null | undefined, id: string, key: string | null): KeyOverrides {
  const next: KeyOverrides = { ...(overrides ?? {}) };
  const def = SHORTCUT_DEFS.find((d) => d.id === id)?.key ?? null;
  const want = key ?? def;
  if (want === def) delete next[id];
  else next[id] = want ?? NONE;
  return next;
}

/** Cách đọc một phím trên màn hình. */
export function keyLabel(key: string): string {
  if (key === " ") return "Space";
  return key.length === 1 ? key.toUpperCase() : key;
}
