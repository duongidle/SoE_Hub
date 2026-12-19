import type { Query, QueryClient } from "@tanstack/react-query";

/**
 * Phạm vi tải lại của Workhub: MỘT nơi khai báo mỗi khoá `["ws", x]` thuộc nhóm nào.
 * - `work`: dữ liệu phụ thuộc việc (danh sách việc, chi tiết, lịch sử, số đếm, kanban, ma trận, workload...). Đổi một việc thì tải lại nhóm này.
 * - `structure`: dữ liệu cấu trúc không chứa số việc (mẫu, view, trường, thiết lập...). Đổi việc KHÔNG tải lại.
 * - `both`: cấu trúc nhưng có kèm số việc (list có số việc mở, thư mục có số list, tag có `used`): phải đúng sau khi đổi trạng thái nên theo cả hai.
 * Khoá mới chưa khai báo mặc định là `both` (an toàn); test `ws-scopes.test.ts` báo khoá chưa khai báo để người viết chọn nhóm.
 */
export type WsGroup = "work" | "structure" | "both";
export const WS_GROUP: Record<string, WsGroup> = {
  // việc
  tasks: "work", "list-tasks": "work", task: "work", history: "work", comments: "work", "list-order": "work", gantt: "work", matrix: "work",
  "inbox-count": "work", "filter-count": "work", totals: "work", "field-values": "work", departed: "work", summary: "work", "summary-staff": "work",
  staff: "work", workload: "work", "workload-staff": "work", "smart-counts": "work", "deal-home": "work", "deal-search": "work", "parent-pick": "work", focus: "work", rec: "work",
  // cấu trúc thuần
  templates: "structure", template: "structure", views: "structure", "metric-source": "structure", "filter-expr": "structure", "list-health": "structure", fields: "structure",
  "inbox-prefs": "structure", "workload-config": "structure", "quick-parse": "structure", doc: "structure", "doc-view": "structure", docs: "structure", stickies: "structure",
  "row-info": "structure", "row-labels": "structure", "content-versions": "structure", "content-version": "structure",
  // cấu trúc có số việc đi kèm
  lists: "both", "lists-overview": "both", folders: "both", tags: "both", list: "both", "list-names": "both",
};
export const groupOf = (key: readonly unknown[]): WsGroup => WS_GROUP[String(key[1])] ?? "both";

/** Khoá của dữ liệu RIÊNG của một việc: chi tiết, lịch sử, bình luận. Trả mã việc, hoặc undefined nếu không phải. */
function detailId(key: readonly unknown[]): string | undefined {
  if (key[1] === "task" || key[1] === "history") return String(key[2]);
  if (key[1] === "comments") return String(key[3]);
  return undefined;
}

export interface RefreshOpts {
  /** Mã các việc vừa đổi (và cha của chúng), hoặc "all" khi không biết việc nào. Chi tiết/lịch sử/bình luận của việc KHÁC chỉ bị đánh dấu cũ, không tải lại ngay. */
  tasks?: readonly string[] | "all";
  /** Cấu trúc cũng đổi (list, thư mục, quyền xem, tên): tải lại cả nhóm cấu trúc thuần. */
  structure?: boolean;
}

/** Làm tươi đúng phần cần cho một thay đổi. Trả về khi các truy vấn đang mở đã tải xong. */
export function refreshWs(qc: QueryClient, o: RefreshOpts = {}): Promise<unknown> {
  const isWs = (q: Query) => q.queryKey[0] === "ws";
  const touched = o.tasks === "all" || o.tasks === undefined ? null : new Set(o.tasks);
  const wanted = (q: Query) => {
    if (!isWs(q)) return false;
    if (!o.structure && groupOf(q.queryKey) === "structure") return false;
    return true;
  };
  const other = (q: Query) => {
    const id = detailId(q.queryKey);
    return touched !== null && id !== undefined && !touched.has(id);
  };
  return Promise.all([
    qc.invalidateQueries({ predicate: (q) => wanted(q) && !other(q) }),
    // Việc khác: đánh dấu cũ để lần mở sau tải lại, không tải ngay.
    qc.invalidateQueries({ predicate: (q) => wanted(q) && other(q), refetchType: "none" }),
  ]);
}

/** Ghi trả lời của máy chủ vào chi tiết đúng việc đó (người xem thấy ngay), không chờ tải lại. */
export function writeTaskResult(qc: QueryClient, r: unknown): string[] {
  const t = r as { id?: unknown; version?: unknown; parent_id?: unknown } | null;
  if (!t || typeof t !== "object" || typeof t.id !== "string" || typeof t.version !== "number") return [];
  qc.setQueryData(["ws", "task", t.id], (old: unknown) => (old && typeof old === "object" ? { ...(old as object), ...t } : old));
  return typeof t.parent_id === "string" ? [t.id, t.parent_id] : [t.id];
}
