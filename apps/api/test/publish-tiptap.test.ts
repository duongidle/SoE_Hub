import { describe, expect, it } from "vitest";
import { extractText, firstImageSrc, fromMarkdown, toMarkdown } from "../src/modules/publish/tiptap";

describe("firstImageSrc", () => {
  const img = (src: unknown) => ({ type: "image", attrs: { src } });
  it("finds the first http(s) image in document order, also inside lists and tables", () => {
    const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x" }] }, { type: "bulletList", content: [{ type: "listItem", content: [img("data:image/png;base64,AA"), img("https://a.vn/1.png")] }] }, img("https://a.vn/2.png")] };
    expect(firstImageSrc(doc)).toBe("https://a.vn/1.png");
  });
  it("is null with no usable image or no document", () => {
    expect(firstImageSrc({ type: "doc", content: [img("javascript:alert(1)"), img(undefined)] })).toBeNull();
    expect(firstImageSrc(null)).toBeNull();
    expect(firstImageSrc("text")).toBeNull();
  });
});

describe("fromMarkdown: GFM tables", () => {
  const md = "Mở đầu\n\n| Cột A | Cột B |\n| --- | :---: |\n| 1 | a \\| b |\n| 2 |\n\nCuối";
  it("extractText puts a space between table cells, so search sees each word", () => {
    const text = extractText(fromMarkdown("| Ngày | Hoạt động |\n|---|---|\n| Thứ Hai | Họp đầu tuần |"));
    expect(text).toContain("Thứ Hai");
    expect(text).not.toMatch(/HaiHọp|NgàyHoạt/);
    expect(text.split("\n")).toContain("Họp đầu tuần");
  });
  it("makes a table node, not paragraphs with pipes", () => {
    const doc = fromMarkdown(md);
    expect(doc.content?.map((n) => n.type)).toEqual(["paragraph", "table", "paragraph"]);
    const rows = doc.content![1]!.content!;
    expect(rows).toHaveLength(3);
    expect(rows[0]!.content!.map((c) => c.type)).toEqual(["tableHeader", "tableHeader"]);
    expect(rows[1]!.content!.map((c) => c.type)).toEqual(["tableCell", "tableCell"]);
    expect(rows[1]!.content![1]!.content![0]!.content![0]!.text).toBe("a | b");
    expect(rows[2]!.content).toHaveLength(2);
  });
  it("round trips to Markdown", () => {
    expect(toMarkdown(fromMarkdown("| A | B |\n|---|---|\n| 1 | 2 |"))).toBe("| A | B |\n| --- | --- |\n| 1 | 2 |");
  });
  it("a line with a pipe but no separator stays text", () => {
    expect(fromMarkdown("a | b\nc | d").content?.map((n) => n.type)).toEqual(["paragraph"]);
  });
  it("a table right after a paragraph line still opens a table", () => {
    expect(fromMarkdown("Dòng\n| A | B |\n|---|---|\n| 1 | 2 |").content?.map((n) => n.type)).toEqual(["paragraph", "table"]);
  });
});
