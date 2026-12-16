import { describe, expect, it } from "vitest";
import { flagText, groupLists, pageCount, rangeText } from "../src/pages/workhub/lists-overview-model";
import { handoverSummary } from "../src/pages/workhub/departed-model";
import { sourceColumnToColumn, WORKHUB_SOURCE } from "../src/pages/workhub/metric-source-model";
import { kindOf } from "../src/lib/datahub/view-config";
import { canAddApprover, chainAdd, chainMove, chainRemove, chainReplace } from "../src/pages/workhub/approval-chain-model";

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

describe("nhóm list theo trạng thái, ưu tiên, thư mục", () => {
  const l = (id: string, status: string, priority: string | null, folder_id: string | null) => ({ id, status, priority, folder_id });
  const rows = [l("a", "active", "high", "f1"), l("b", "active", null, "f1"), l("c", "paused", "low", null)];
  const names = (id: string) => (id === "f1" ? "Q1" : undefined);
  it("không nhóm thì một khối", () => expect(groupLists(rows, "none", names)).toHaveLength(1));
  it("nhóm theo trạng thái giữ thứ tự đã sắp", () => expect(groupLists(rows, "status", names).map((g) => [g.label, g.items.length])).toEqual([["Đang chạy", 2], ["Tạm dừng", 1]]));
  it("nhóm theo ưu tiên có nhóm chưa đặt", () => expect(groupLists(rows, "priority", names).map((g) => g.label)).toEqual(["Ưu tiên cao", "Chưa đặt mức ưu tiên", "Ưu tiên thấp"]));
  it("nhóm theo thư mục: tên thư mục, hoặc không có thư mục", () => expect(groupLists(rows, "folder", names).map((g) => g.label)).toEqual(["Q1", "Không có thư mục"]));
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

describe("chuỗi duyệt của list", () => {
  it("lên, xuống, bỏ một người; ngoài phạm vi thì giữ nguyên", () => {
    expect(chainMove(["b", "c", "d"], 1, -1)).toEqual(["c", "b", "d"]);
    expect(chainMove(["b", "c", "d"], 1, 1)).toEqual(["b", "d", "c"]);
    expect(chainMove(["b", "c"], 0, -1)).toEqual(["b", "c"]);
    expect(chainMove(["b", "c"], 1, 1)).toEqual(["b", "c"]);
    expect(chainRemove(["b", "c", "d"], 1)).toEqual(["b", "d"]);
  });
  it("thay người giữ thứ tự, một người chỉ một chỗ", () => {
    expect(chainReplace(["b", "c"], 0, "x")).toEqual(["x", "c"]);
    expect(chainReplace(["b", "c", "d"], 0, "d")).toEqual(["d", "c"]);
  });
  it("thêm người khi đã có người duyệt mặc định và chuỗi còn dưới 5 người", () => {
    expect(canAddApprover(null, [])).toBe(false);
    expect(canAddApprover("a", [])).toBe(true);
    expect(canAddApprover("a", ["b", "c", "d"])).toBe(true);
    expect(canAddApprover("a", ["b", "c", "d", "e"])).toBe(false);
    expect(chainAdd(["b"], "c", "a")).toEqual(["b", "c"]);
    expect(chainAdd(["b"], "b", "a")).toEqual(["b"]);
    expect(chainAdd(["b"], "a", "a")).toEqual(["b"]);
    expect(chainAdd(["b"], "c", null)).toEqual(["b"]);
    expect(chainAdd(["b", "c", "d", "e"], "f", "a")).toEqual(["b", "c", "d", "e"]);
  });
});
