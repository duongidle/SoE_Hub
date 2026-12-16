/**
 * Plain-language fix hints for a failed automation step (design module13-giao-dien "Chạy thử chỉ cách sửa", 16/12/2026).
 * Rule-based on purpose: the hub has no AI, and a hint must never describe the flow wrongly, so each known error code maps to one fixed sentence
 * and one action the screens can offer. An unknown code gets no hint (the raw message is still shown).
 */

/** What a hint's button does on the web: open the step's setup, the Connections page, the automation's settings, run it again, or nothing (ask an Admin). */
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
        { text: `Thêm bước Điều kiện phía trước để bỏ qua bản ghi thiếu dữ liệu ở ${what}`, action: "setup" },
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
        text: `${f ? `Ô "${f}"` : "Một ô của bước này"} lấy dữ liệu từ bản ghi, nhưng bản ghi này để trống. Chọn giá trị dự phòng cho ô đó, hoặc thêm bước Điều kiện phía trước để bỏ qua bản ghi thiếu dữ liệu.`,
        action: "setup",
      };
    }
    case "formula_error":
      return { text: "Công thức trong bước này tính không ra. Mở phần thiết lập, xem lại tên cột và dấu ngoặc của công thức.", action: "setup" };
    case "invalid_config":
      return { text: "Bước này còn ô chưa điền hoặc điền chưa đúng. Mở phần thiết lập và điền lại các ô được đánh dấu.", action: "setup" };
    case "invalid_date":
      return { text: "Ô ngày nhận được một giá trị không phải ngày. Chọn cột kiểu ngày, hoặc gõ ngày theo dạng 31/12/2026.", action: "setup" };
    case "invalid_amount":
      return { text: "Ô số tiền nhận được một giá trị không phải số. Chọn cột kiểu số, hoặc bỏ chữ và dấu cách khỏi giá trị.", action: "setup" };
    case "invalid_list":
      return { text: "Bước Lặp cần một danh sách, nhưng giá trị được chọn chỉ là một giá trị đơn. Chọn lại dữ liệu cần lặp.", action: "setup" };
    case "too_many_items":
      return { text: "Danh sách quá dài cho một vòng lặp. Lọc bớt dữ liệu ở bước tìm dòng phía trước.", action: "setup" };
    case "delay_too_long":
      return { text: "Tổng thời gian chờ của một lượt vượt 30 ngày. Rút ngắn các bước Trì hoãn.", action: "setup" };
    case "not_supported":
      return { text: "Bước này dùng một lựa chọn hệ thống chưa hỗ trợ. Mở phần thiết lập và chọn cách khác.", action: "setup" };
    case "mandatory_tree_only":
      return { text: "Thông báo không tắt được chỉ dùng trong automation của Quản lý Deal. Bỏ chọn ô đó.", action: "setup" };
    case "invalid_url":
      return { text: "Địa chỉ gọi tới không hợp lệ sau khi điền dữ liệu. Kiểm tra địa chỉ có bắt đầu bằng https:// và các ô dữ liệu trong đó có giá trị.", action: "setup" };
    case "http_status":
      return { text: "Hệ thống bên ngoài từ chối yêu cầu. Kiểm tra địa chỉ, khoá truy cập trong Kết nối, rồi chạy lại.", action: "connections" };
    case "http_network":
      return { text: "Hệ thống bên ngoài không trả lời kịp. Thường là lỗi tạm thời: chạy lại sau ít phút.", action: "retry" };
    case "http_too_large":
      return { text: "Hệ thống bên ngoài trả về dữ liệu quá 1 MB. Gọi địa chỉ trả ít dữ liệu hơn, ví dụ thêm bộ lọc hoặc phân trang.", action: "setup" };
    case "http_redirects":
      return { text: "Địa chỉ chuyển hướng quá nhiều lần. Dùng địa chỉ cuối cùng thay cho địa chỉ cũ.", action: "setup" };
    case "http_blocked":
      return { text: "Địa chỉ này nằm trong mạng nội bộ nên bị chặn. Dùng địa chỉ công khai của hệ thống bên ngoài.", action: "setup" };
    case "http_disabled":
      return { text: "Admin đang tắt việc gọi ra ngoài hệ thống. Nhờ Admin bật lại trong cài đặt Automation.", action: "none" };
    case "not_configured":
      return { text: "Máy chủ chưa có khoá để mở Kết nối. Nhờ Admin cấu hình khoá trên máy chủ.", action: "none" };
    case "js_error":
      return { text: "Đoạn mã JavaScript báo lỗi. Mở phần thiết lập và chạy thử riêng bước này để xem dòng lỗi.", action: "setup" };
    case "js_timeout":
      return { text: "Đoạn mã chạy quá thời gian cho phép. Bớt vòng lặp hoặc tăng thời gian chạy trong phần thiết lập.", action: "setup" };
    case "js_memory":
    case "js_output_too_large":
      return { text: "Đoạn mã dùng hoặc trả về quá nhiều dữ liệu. Chỉ trả về các trường bước sau cần.", action: "setup" };
    case "forbidden":
    case "automation_forbidden":
    case "ai_not_allowed":
      return { text: "Người chạy automation không có quyền làm việc này. Đổi bước sang dữ liệu mà người chạy có quyền, hoặc nhờ Admin cấp quyền.", action: "none" };
    case "not_found":
      return { text: "Bước này không tìm thấy dữ liệu cần dùng (bảng, dòng, list, form hoặc người): có thể đã bị xoá, hoặc người chạy automation không được xem. Mở phần thiết lập và chọn lại.", action: "setup" };
    case "period_locked":
      return { text: "Kỳ này đã chốt nên không sửa được số liệu. Bước này chỉ chạy được với deal của kỳ chưa chốt.", action: "none" };
    case "conflict":
      return { text: "Có người vừa sửa cùng bản ghi. Chạy lại lượt này.", action: "retry" };
    case "quota_exceeded":
      return { text: "Đã chạm giới hạn số lượt trong giờ. Chờ sang giờ sau, hoặc tăng giới hạn trong Cài đặt của automation.", action: "settings" };
    case "internal_error":
      return { text: "Lỗi hệ thống, không phải do cách dựng luồng. Chạy lại; lặp lại nhiều lần thì báo Admin.", action: "retry" };
    default:
      return null;
  }
}
