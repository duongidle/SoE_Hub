import { describe, expect, it } from "vitest";
import { fold, matchScore } from "../src/components/command-palette/match";
import { commandOfKey, effectiveKeys, keyLabel, keyOfEvent, NONE, SHORTCUT_DEFS, validateKey, withKey } from "../src/components/command-palette/shortcuts";
import { searchItems, viewHref } from "../src/pages/workhub/palette-model";

const ev = (key: string, m: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, ...m });

describe("tìm không dấu", () => {
  it("bỏ dấu, đ thành d, không phân biệt hoa thường", () => {
    expect(fold("Đổi dạng xem HÔM NAY")).toBe("doi dang xem hom nay");
    expect(matchScore("hom nay", "Về Hôm nay")).toBeGreaterThan(0);
    expect(matchScore("doi dang", "Đổi dạng xem: Bảng")).toBeGreaterThan(0);
  });
  it("mọi từ phải có; khớp đầu chữ hơn giữa chữ; không gõ gì thì khớp hết", () => {
    expect(matchScore("hom xyz", "Hôm nay")).toBe(0);
    expect(matchScore("hom", "Hôm nay")).toBeGreaterThan(matchScore("om", "Hôm nay"));
    expect(matchScore("", "bất kỳ")).toBe(1);
  });
});

describe("phím tắt", () => {
  it("mặc định theo 9.7: N, T, 1-5, Delete; F chưa làm vẫn có phím sẵn", () => {
    const k = effectiveKeys({});
    expect(k["workhub.add"]).toBe("n");
    expect(k["workhub.today"]).toBe("t");
    expect(k["workhub.view.matrix"]).toBe("5");
    expect(k["workhub.view.calendar"]).toBeUndefined();
    expect(k["workhub.cancel"]).toBe("Delete");
    expect(k["workhub.focus"]).toBe("f");
    expect(k["workhub.inbox.process"]).toBeUndefined();
    expect(new Set(Object.values(k)).size).toBe(Object.values(k).length);
  });
  it("phím chỉ lấy khi không có Ctrl, ⌘, Alt và không phải phím bổ trợ", () => {
    expect(keyOfEvent(ev("N"))).toBe("n");
    expect(keyOfEvent(ev("Delete"))).toBe("Delete");
    expect(keyOfEvent(ev("n", { ctrlKey: true }))).toBeNull();
    expect(keyOfEvent(ev("n", { metaKey: true }))).toBeNull();
    expect(keyOfEvent(ev("Shift"))).toBeNull();
  });
  it("đổi phím: lệnh nhận phím mới, phím cũ rảnh; bỏ phím thì lệnh không còn phím", () => {
    const o = withKey({}, "workhub.add", "a");
    expect(o).toEqual({ "workhub.add": "a" });
    expect(commandOfKey("a", o)).toBe("workhub.add");
    expect(commandOfKey("n", o)).toBeNull();
    expect(withKey(o, "workhub.today", NONE)).toEqual({ "workhub.add": "a", "workhub.today": NONE });
    expect(commandOfKey("t", withKey(o, "workhub.today", NONE))).toBeNull();
    // Back to the default drops the entry.
    expect(withKey(o, "workhub.add", null)).toEqual({});
    expect(withKey({}, "workhub.add", "n")).toEqual({});
  });
  it("phát hiện trùng và phím dành cho hệ thống", () => {
    expect(validateKey("workhub.add", "t", {})).toMatch(/Về Hôm nay/);
    expect(validateKey("workhub.add", "n", {})).toBeNull();
    expect(validateKey("workhub.add", "a", {})).toBeNull();
    expect(validateKey("workhub.add", "?", {})).toMatch(/hệ thống/);
    expect(validateKey("workhub.add", "Escape", {})).toMatch(/Esc/);
    expect(validateKey("workhub.add", NONE, {})).toBeNull();
    // A key freed by a rebind can be taken by another command.
    expect(validateKey("workhub.add", "t", { "workhub.today": "x" })).toBeNull();
  });
  it("mã lệnh không trùng và phím mặc định không trùng", () => {
    const ids = SHORTCUT_DEFS.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    const keys = SHORTCUT_DEFS.flatMap((d) => (d.key ? [d.key] : []));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keyLabel("n")).toBe("N");
    expect(keyLabel("Delete")).toBe("Delete");
  });
});

describe("kết quả của workspace.search thành dòng của bảng lệnh", () => {
  const id = "0190f2b1-7c3a-7d11-8a5e-1c2d3e4f5a6b";
  it("mỗi nhóm đi tới đúng chỗ", () => {
    const rows = searchItems({
      lists: [{ id, name: "Demo", kind: "project", status: "active" }],
      folders: [{ id, name: "Thư mục", scope: "shared" }],
      tasks: [{ id, name: "Báo giá", status: "todo", list_id: null, due_date: "2026-12-20" }],
      tags: [{ id, path: "kh/fpt", scope: "shared" }],
      views: [{ id, name: "Cao", view_type: null, scope: "all", list_id: null }, { id, name: "Bảng", view_type: "table", scope: "list", list_id: id }],
      docs: [{ id, name: "Bảng giá.pdf", list_id: id, list_name: "Demo", kind: "file", filename: "bang-gia.pdf", version: 2, match: "content", snippet: "…«giá»…" }],
    });
    const by = (p: string) => rows.find((r) => r.id.startsWith(p))!;
    expect(by("ws-list:").href).toMatch(/^\/workhub\?list=/);
    expect(by("ws-task:").href).toMatch(/^\/workhub\?viec=/);
    expect(by("ws-task:").detail).toBe("Việc · 20/12");
    expect(by("ws-tag:").label).toBe("#kh/fpt");
    expect(by("ws-tag:").href).toMatch(/\?tag=/);
    expect(rows.filter((r) => r.id.startsWith("ws-view:")).map((r) => r.href)).toEqual([expect.stringMatching(/^\/workhub\?sv=/), expect.stringMatching(/&xem=table$/)]);
    expect(by("ws-doc:").detail).toBe("Tài liệu · Demo · v2");
    expect(by("ws-doc:").href).toMatch(/^\/workhub\?list=[^&]+&tab=tl&td=[^&]+$/);
    expect(viewHref({ id, name: "x", view_type: null, scope: "list", list_id: id })).toMatch(/^\/workhub\?list=[^&]+$/);
  });
});
