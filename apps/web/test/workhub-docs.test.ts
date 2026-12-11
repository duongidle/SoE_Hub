import { describe, expect, it } from "vitest";
import { canRetryText, docHref, isFiltered, listParams, NO_FILTERS, rankByMatch, sizeText, snippetParts, sourceLabel, textLabel, type DocItem } from "../src/pages/workhub/docs/model";

const can = { edit: true, download: true, new_version: true, delete: true, set_perms: true };

describe("documents of a list: model", () => {
  it("the query keeps only the filters that are set", () => {
    expect(listParams("L", NO_FILTERS)).toEqual({ list_id: "L", limit: 200 });
    expect(listParams("L", { ...NO_FILTERS, kind: "file", uploader: "U", from: "2026-12-01" })).toEqual({ list_id: "L", limit: 200, kind: "file", uploader_id: "U", from: "2026-12-01" });
    expect(isFiltered(NO_FILTERS)).toBe(false);
    expect(isFiltered({ ...NO_FILTERS, task: "T" })).toBe(true);
  });
  it("snippet: the words between « and » are the found ones", () => {
    expect(snippetParts("…đợt hai «thanh toán» của hợp đồng «thanh»…")).toEqual([
      { text: "…đợt hai ", hit: false }, { text: "thanh toán", hit: true }, { text: " của hợp đồng ", hit: false }, { text: "thanh", hit: true }, { text: "…", hit: false },
    ]);
    expect(snippetParts(null)).toEqual([]);
    expect(snippetParts("không có từ khoá")).toEqual([{ text: "không có từ khoá", hit: false }]);
  });
  it("name matches go first, the order inside a group stays", () => {
    const r = rankByMatch([{ id: 1, match: "content" as const }, { id: 2, match: "name" as const }, { id: 3, match: "note" as const }, { id: 4, match: "name" as const }]);
    expect(r.map((x) => x.id)).toEqual([2, 4, 1, 3]);
  });
  it("text state labels; retry only for a failed text and a person who edits", () => {
    expect(textLabel({ status: "pending", truncated: false })?.label).toBe("Đang trích văn bản");
    expect(textLabel({ status: "failed", truncated: false })?.tone).toBe("bad");
    expect(textLabel({ status: "done", truncated: true })?.label).toBe("Chỉ tìm được phần đầu");
    expect(textLabel({ status: "done", truncated: false })).toBeNull();
    expect(textLabel({ status: "skipped", truncated: false })).toBeNull();
    const d = { kind: "file" as const, text: { status: "failed" as const, truncated: false }, can };
    expect(canRetryText(d)).toBe(true);
    expect(canRetryText({ ...d, can: { ...can, edit: false } })).toBe(false);
    expect(canRetryText({ ...d, text: { status: "done", truncated: false } })).toBe(false);
    expect(canRetryText({ ...d, kind: "drive" })).toBe(false);
  });
  it("source, size and address", () => {
    expect(sourceLabel({ source: "upload", task: null })).toBe("Tải riêng");
    expect(sourceLabel({ source: "task", task: { id: "t", name: "Soạn hợp đồng", status: "todo" } } as Pick<DocItem, "source" | "task">)).toBe("Đính kèm ở việc Soạn hợp đồng");
    expect(sizeText(512)).toBe("512 B");
    expect(sizeText(2048)).toBe("2 KB");
    expect(sizeText(3 * 1_048_576)).toBe("3.0 MB");
    expect(docHref("a".repeat(8) + "-0000-4000-8000-000000000001", "b".repeat(8) + "-0000-4000-8000-000000000002")).toMatch(/^\/workhub\?list=.+&tab=tl&td=.+$/);
  });
});
