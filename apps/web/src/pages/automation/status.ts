export const STATUS_LABEL = { draft: "Nháp", active: "Đang chạy", paused: "Tạm dừng" } as const;
export const STATUS_TONE = { draft: "muted", active: "ok", paused: "warn" } as const;

export const RUN_LABEL: Record<string, string> = { queued: "Đang xếp hàng", running: "Đang chạy", waiting: "Đang chờ", succeeded: "Xong", failed: "Lỗi", skipped: "Bỏ qua", cancelled: "Đã huỷ" };
export const RUN_TONE: Record<string, "ok" | "info" | "warn" | "bad" | "muted"> = { queued: "muted", running: "info", waiting: "warn", succeeded: "ok", failed: "bad", skipped: "muted", cancelled: "muted" };
