/**
 * Plain-language fix hints for a failed automation step (design module13-giao-dien "Chạy thử chỉ cách sửa", 16/12/2026).
 * Rule-based on purpose: the hub has no AI, and a hint must never describe the flow wrongly, so each known error code maps to one fixed sentence
 * and one action the screens can offer. An unknown code gets no hint (the raw message is still shown).
 */

/** What a hint's button does on the web: open the step's setup, (no longer used: the keys are chosen in the HTTP step), the automation's settings, run it again, or nothing (ask an Admin). */
export type FixAction = "setup" | "connections" | "settings" | "retry" | "none";

/** What a suggestion can do by itself to the draft: `skip_on_error` sets the failed step to "Bỏ qua, đi tiếp" (only a step that has the "Khi bước này lỗi" choice). */
export type FixApply = "skip_on_error";

/** One line of the "Cách sửa" list: a sentence, where to go to do it, and (when the fix is exact) what the "Áp dụng" button changes. */
export interface FixSuggestion {
  text: string;
  action: FixAction;
  apply?: FixApply;
}

export interface FixHint {
  /** One sentence, in Vietnamese, that says what to change. */
  text: string;
  action: FixAction;
  /** The same fix as a list, the exact ones first (the builder shows these; `text` and `action` stay for the lists that print one sentence). Never empty. */
  suggestions: FixSuggestion[];
}

interface ErrorLike {
  code?: unknown;
  details?: unknown;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** The field of a `missing_value` error ("Tên việc"), when the step said which. */
function fieldOf(details: unknown): string | null {
  return details && typeof details === "object" ? str((details as { field?: unknown }).field) : null;
}

/** The hint for a step error (`{code, message, details}` as the runner stores it); null when the code has no rule. */
export function fixHint(error: unknown): FixHint | null {
  const base = baseHint(error);
  if (!base) return null;
  const e = error as ErrorLike;
  if (str(e.code) === "missing_value") {
    const f = fieldOf(e.details);
    const what = f ? `ô "${f}"` : "một ô của bước này";
    return {
      ...base,
      suggestions: [
        { text: `Bỏ qua bước này khi ${what} trống, để lượt chạy đi tiếp`, action: "setup", apply: "skip_on_error" },
        { text: `Thêm Điều kiện phía trước để bỏ qua dòng thiếu dữ liệu ở ${what}`, action: "setup" },
      ],
    };
  }
  return base;
}

function baseHint(error: unknown): FixHint | null {
  const h = rawHint(error);
  return h ? { ...h, suggestions: [{ text: h.text, action: h.action }] } : null;
}

function rawHint(error: unknown): { text: string; action: FixAction } | null {
  if (!error || typeof error !== "object") return null;
  const e = error as ErrorLike;
  const code = str(e.code);
  if (!code) return null;
  switch (code) {
    case "missing_value": {
      const f = fieldOf(e.details);
      return {
        text: `${f ? `Ô "${f}"` : "Một ô của bước này"} đang trống ở dòng này. Chọn giá trị mặc định, hoặc thêm Điều kiện phía trước để bỏ qua dòng thiếu dữ liệu.`,
        action: "setup",
      };
    }
    case "formula_error":
      return { text: "Công thức không tính được. Kiểm tra tên cột và dấu ngoặc.", action: "setup" };
    case "invalid_config":
      return { text: "Bước còn ô trống hoặc sai. Sửa các ô được đánh dấu đỏ.", action: "setup" };
    case "invalid_date":
      return { text: "Giá trị của ô ngày không phải ngày. Chọn cột kiểu ngày hoặc nhập ngày dạng 31/12/2026.", action: "setup" };
    case "invalid_amount":
      return { text: "Giá trị của ô số tiền không phải số. Chọn cột kiểu số hoặc bỏ chữ và dấu cách.", action: "setup" };
    case "invalid_list":
      return { text: "Lặp cần một danh sách, nhưng dữ liệu đã chọn chỉ có một giá trị. Chọn lại danh sách.", action: "setup" };
    case "too_many_items":
      return { text: "Danh sách quá dài để lặp. Thêm bộ lọc ở bước tìm dòng phía trước.", action: "setup" };
    case "delay_too_long":
      return { text: "Tổng thời gian chờ của một lượt vượt 30 ngày. Rút ngắn các bước Trì hoãn.", action: "setup" };
    case "not_supported":
      return { text: "Hệ thống chưa hỗ trợ lựa chọn này. Chọn cách khác.", action: "setup" };
    case "mandatory_tree_only":
      return { text: "Thông báo mà người nhận không tắt được chỉ dùng trong automation Quản lý Deal. Bỏ chọn ô này.", action: "setup" };
    case "invalid_url":
      return { text: "Địa chỉ không hợp lệ. Kiểm tra địa chỉ bắt đầu bằng https:// và các biến trong địa chỉ có giá trị.", action: "setup" };
    case "http_status":
      return { text: "Hệ thống bên ngoài từ chối yêu cầu. Kiểm tra địa chỉ và khoá API của bước HTTP, rồi chạy lại.", action: "setup" };
    case "http_network":
      return { text: "Hệ thống bên ngoài không phản hồi. Thường là lỗi tạm thời, chạy lại sau ít phút.", action: "retry" };
    case "http_too_large":
      return { text: "Dữ liệu trả về vượt 1 MB. Thêm bộ lọc hoặc phân trang vào địa chỉ.", action: "setup" };
    case "http_redirects":
      return { text: "Địa chỉ chuyển hướng quá nhiều lần. Dùng địa chỉ đích.", action: "setup" };
    case "http_blocked":
      return { text: "Địa chỉ thuộc mạng nội bộ nên bị chặn. Dùng địa chỉ công khai.", action: "setup" };
    case "http_disabled":
      return { text: "Admin đã tắt gọi ra ngoài. Nhờ Admin bật lại trong Cài đặt Automation.", action: "none" };
    case "not_configured":
      return { text: "Máy chủ chưa có khoá giải mã khoá API. Nhờ Admin cấu hình.", action: "none" };
    case "js_error":
      return { text: "Mã JavaScript báo lỗi. Chạy thử riêng bước này để xem dòng lỗi.", action: "setup" };
    case "js_timeout":
      return { text: "Mã chạy quá thời gian cho phép. Giảm vòng lặp hoặc tăng thời gian chạy tối đa.", action: "setup" };
    case "js_memory":
    case "js_output_too_large":
      return { text: "Mã dùng hoặc trả về quá nhiều dữ liệu. Chỉ trả về các trường cần dùng.", action: "setup" };
    case "forbidden":
    case "automation_forbidden":
    case "ai_not_allowed":
      return { text: "Người chạy automation không có quyền thực hiện bước này. Đổi sang dữ liệu có quyền hoặc nhờ Admin cấp quyền.", action: "none" };
    case "not_found":
      return { text: "Không tìm thấy dữ liệu (bảng, dòng, list, form hoặc người). Có thể đã bị xoá hoặc người chạy không có quyền xem. Chọn lại.", action: "setup" };
    case "period_locked":
      return { text: "Kỳ đã chốt nên không sửa được số liệu.", action: "none" };
    case "conflict":
      return { text: "Dòng vừa được người khác sửa. Chạy lại lượt này.", action: "retry" };
    case "quota_exceeded":
      return { text: "Đã đạt giới hạn lượt chạy trong giờ. Chờ giờ sau hoặc tăng giới hạn trong Cài đặt.", action: "settings" };
    case "internal_error":
      return { text: "Lỗi hệ thống. Chạy lại; nếu vẫn lỗi, báo Admin.", action: "retry" };
    default:
      return null;
  }
}
