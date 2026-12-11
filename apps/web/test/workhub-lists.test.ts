import { describe, expect, it } from "vitest";
import { flagText, pageCount, rangeText } from "../src/pages/workhub/lists-overview-model";
import { handoverSummary } from "../src/pages/workhub/departed-model";
import { sourceColumnToColumn, WORKHUB_SOURCE } from "../src/pages/workhub/metric-source-model";
import { kindOf } from "../src/lib/datahub/view-config";

describe("trang Các list", () => {
  it("chữ của cờ: nguội kèm số ngày, nhóm trễ kèm số nhóm", () => {
    expect(flagText("cold", 21, null)).toBe("Nguội 21 ngày");
    expect(flagText("cold", null, null)).toBe("Nguội");
    expect(flagText("late_group", null, 2)).toBe("2 nhóm trễ");
    expect(flagText("late_group", null, 1)).toBe("Nhóm trễ");
    expect(flagText("no_next", null, null)).toBe("Thiếu việc tiếp theo");
  });
  it("phân trang", () => {
    expect(rangeText(1, 20, 134)).toBe("1–20 / 134");
    expect(rangeText(7, 20, 134)).toBe("121–134 / 134");
    expect(rangeText(1, 20, 0)).toBe("0");
    expect(pageCount(0, 20)).toBe(1);
    expect(pageCount(41, 20)).toBe(3);
  });
});

describe("Việc của người đã rời", () => {
  it("tóm tắt giao lại hàng loạt", () => {
    expect(handoverSummary(3, 0, "Lan", "")).toBe("Đã giao lại 3 việc cho Lan.");
    expect(handoverSummary(2, 1, "Lan", "Không có quyền")).toBe("Giao lại được 2 việc cho Lan, 1 việc không giao được: Không có quyền");
    expect(handoverSummary(0, 2, "Lan", "")).toBe("Không giao lại được 2 việc.");
  });
});

describe("nguồn chỉ số Việc ở trình dựng biểu đồ", () => {
  it("cột của nguồn thành cột bảng với đúng loại để lọc và nhóm", () => {
    expect(WORKHUB_SOURCE).toBe("workhub:tasks");
    const status = sourceColumnToColumn({ key: "status", name: "Trạng thái", kind: "enum", type_label: null, options: [{ id: "done", name: "Xong" }] }, 0);
    expect(kindOf(status)).toBe("select");
    expect(status.config.options?.[0]?.name).toBe("Xong");
    expect(kindOf(sourceColumnToColumn({ key: "due", name: "Thời hạn", kind: "date", type_label: null, options: null }, 1))).toBe("date");
    expect(kindOf(sourceColumnToColumn({ key: "focus_h", name: "Giờ Focus", kind: "number", type_label: null, options: null }, 2))).toBe("number");
    expect(kindOf(sourceColumnToColumn({ key: "assignee", name: "Người nhận", kind: "uuid", type_label: null, options: null }, 3))).toBe("user");
    expect(kindOf(sourceColumnToColumn({ key: "overdue", name: "Quá hạn", kind: "boolean", type_label: null, options: null }, 4))).toBe("boolean");
  });
});
