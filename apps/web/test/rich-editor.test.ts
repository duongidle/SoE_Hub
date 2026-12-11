import { describe, expect, it } from "vitest";
import { anchorIds, lineDiff } from "../src/components/rich-editor/anchors";
import { suggestMenuOpen } from "../src/components/rich-editor/suggest-open";
import { looksLikeMarkdown, markdownToHtml, toMarkdown } from "../src/components/rich-editor/markdown";

const p = (...c: object[]) => ({ type: "paragraph", content: c });
const t = (text: string, marks?: object[]) => ({ type: "text", text, ...(marks ? { marks } : {}) });

describe("toMarkdown", () => {
  it("writes headings, marks, lists, tasks, quotes and code", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [t("Tiêu đề")] },
        p(t("đậm", [{ type: "bold" }]), t(" và "), t("link", [{ type: "link", attrs: { href: "https://a.vn" } }])),
        { type: "bulletList", content: [{ type: "listItem", content: [p(t("một"))] }, { type: "listItem", content: [p(t("hai"))] }] },
        { type: "taskList", content: [{ type: "taskItem", attrs: { checked: true }, content: [p(t("xong"))] }, { type: "taskItem", attrs: { checked: false }, content: [p(t("chưa"))] }] },
        { type: "blockquote", content: [p(t("trích"))] },
        { type: "codeBlock", attrs: { language: "ts" }, content: [t("const a = 1;")] },
      ],
    };
    expect(toMarkdown(doc)).toBe("## Tiêu đề\n\n**đậm** và [link](https://a.vn)\n\n- một\n- hai\n\n- [x] xong\n- [ ] chưa\n\n> trích\n\n```ts\nconst a = 1;\n```\n");
  });
  it("writes a table, mentions and ignores comment anchors", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "table", content: [{ type: "tableRow", content: [{ type: "tableHeader", content: [p(t("A"))] }, { type: "tableHeader", content: [p(t("B"))] }] }, { type: "tableRow", content: [{ type: "tableCell", content: [p(t("1"))] }, { type: "tableCell", content: [p(t("2"))] }] }] },
        p({ type: "mention", attrs: { id: "u1", label: "Linh" } }, t(" xem "), { type: "taskMention", attrs: { id: "t1", label: "Việc X" } }, t(" đoạn", [{ type: "commentAnchor", attrs: { id: "abc12345" } }])),
      ],
    };
    expect(toMarkdown(doc)).toBe("| A | B |\n| --- | --- |\n| 1 | 2 |\n\n@Linh xem [[Việc X]] đoạn\n");
  });
});

describe("markdown in", () => {
  it("tells markdown from prose", () => {
    expect(looksLikeMarkdown("# Tiêu đề\nnội dung")).toBe(true);
    expect(looksLikeMarkdown("- [ ] việc một\n- [x] việc hai")).toBe(true);
    expect(looksLikeMarkdown("gửi **anh** nhé")).toBe(true);
    expect(looksLikeMarkdown("Chào cả nhà, mai họp lúc 9h.")).toBe(false);
    expect(looksLikeMarkdown("Dòng một\nDòng hai không có gì đặc biệt")).toBe(false);
  });
  it("turns task items into the shape the task-list extension reads", () => {
    const html = markdownToHtml("- [ ] a\n- [x] b\n\n## T");
    expect(html).toContain('<ul data-type="taskList">');
    expect(html).toContain('data-type="taskItem" data-checked="false"');
    expect(html).toContain('data-type="taskItem" data-checked="true"');
    expect(html).toContain("<h2>T</h2>");
  });
});

describe("anchors and diff", () => {
  it("finds the ids of the comment anchors, also when marks overlap", () => {
    const doc = { type: "doc", content: [p(t("a", [{ type: "commentAnchor", attrs: { id: "m1xxxxxx" } }, { type: "commentAnchor", attrs: { id: "m2xxxxxx" } }]), t("b"))] };
    expect([...anchorIds(doc)].sort()).toEqual(["m1xxxxxx", "m2xxxxxx"]);
    expect(anchorIds(null).size).toBe(0);
  });
  it("diffs by line", () => {
    expect(lineDiff("a\nb\nc", "a\nc\nd")).toEqual([{ kind: "same", text: "a" }, { kind: "del", text: "b" }, { kind: "same", text: "c" }, { kind: "add", text: "d" }]);
  });
});

describe("suggestMenuOpen", () => {
  it("is true only while a suggestion list is on screen, so Esc closes it before the drawer", () => {
    expect(suggestMenuOpen({ querySelector: () => null })).toBe(false);
    expect(suggestMenuOpen({ querySelector: (sel: string) => (sel === "[data-editor-suggest]" ? ({} as Element) : null) } as Pick<Document, "querySelector">)).toBe(true);
  });
});
