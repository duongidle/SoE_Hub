import { describe, expect, it } from "vitest";
import { fromMarkdown, toMarkdown } from "../src/modules/publish/tiptap";

describe("fromMarkdown: GFM tables", () => {
  const md = "Mở đầu\n\n| Cột A | Cột B |\n| --- | :---: |\n| 1 | a \\| b |\n| 2 |\n\nCuối";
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
