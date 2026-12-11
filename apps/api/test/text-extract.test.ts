import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { extractFileText, MAX_TEXT_CHARS, textKindOf } from "../src/modules/system/text-extract";

/** Module 0 mục 15: text out of files in pure JavaScript. The files are built here (no file of examples/). */
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

async function zipOf(parts: Record<string, string>): Promise<Buffer> {
  const z = new JSZip();
  for (const [k, v] of Object.entries(parts)) z.file(k, v);
  return z.generateAsync({ type: "nodebuffer" });
}

/** A one-page PDF with one line of text, written by hand (the xref is rebuilt by the reader). */
function pdfOf(text: string): Buffer {
  const stream = "BT /F1 18 Tf 20 100 Td (" + text + ") Tj ET";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, k) => {
    offsets.push(body.length);
    body += k + 1 + " 0 obj\n" + o + "\nendobj\n";
  });
  const xref = body.length;
  body += "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n" + offsets.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("");
  body += "trailer\n<< /Size " + (objs.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
  return Buffer.from(body, "latin1");
}

describe("textKindOf", () => {
  it("knows the supported types by content type and by extension; images give none", () => {
    expect(textKindOf("application/pdf", "a.bin")).toBe("pdf");
    expect(textKindOf("application/octet-stream", "Bao-cao.DOCX")).toBe("docx");
    expect(textKindOf("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "x")).toBe("xlsx");
    expect(textKindOf("application/octet-stream", "slide.pptx")).toBe("pptx");
    expect(textKindOf("text/markdown", "ghi-chu.md")).toBe("text");
    expect(textKindOf("text/csv", "d.csv")).toBe("text");
    expect(textKindOf("image/png", "a.png")).toBeNull();
  });
});

describe("extractFileText", () => {
  it("DOCX: the paragraphs, with the tags and entities cleaned", async () => {
    const doc = await zipOf({
      "word/document.xml": XML + '<w:document xmlns:w="x"><w:body><w:p><w:r><w:t>Hợp đồng thuê &amp; bảo trì</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Điều 1: </w:t></w:r><w:r><w:t>Giá trị 500.000đ</w:t></w:r></w:p></w:body></w:document>',
    });
    const r = await extractFileText(doc, "docx");
    expect(r.text).toBe("Hợp đồng thuê & bảo trì\nĐiều 1: Giá trị 500.000đ");
    expect(r.truncated).toBe(false);
  });

  it("XLSX: sheet names, shared strings and inline strings", async () => {
    const x = await zipOf({
      "xl/workbook.xml": XML + '<workbook><sheets><sheet name="Doanh thu Q1" sheetId="1"/><sheet name="Chi phí" sheetId="2"/></sheets></workbook>',
      "xl/sharedStrings.xml": XML + "<sst><si><t>Khách hàng An Phát</t></si><si><r><t>Tổng </t></r><r><t>cộng</t></r></si></sst>",
      "xl/worksheets/sheet1.xml": XML + '<worksheet><sheetData><row><c t="inlineStr"><is><t>Ghi chú nội tuyến</t></is></c><c><v>12</v></c></row></sheetData></worksheet>',
    });
    const r = await extractFileText(x, "xlsx");
    expect(r.text).toContain("Doanh thu Q1");
    expect(r.text).toContain("Khách hàng An Phát");
    expect(r.text).toContain("Tổng cộng");
    expect(r.text).toContain("Ghi chú nội tuyến");
  });

  it("PPTX: the slides in order, notes ignored", async () => {
    const p = await zipOf({
      "ppt/slides/slide2.xml": XML + "<p:sld><a:p><a:r><a:t>Slide hai</a:t></a:r></a:p></p:sld>",
      "ppt/slides/slide10.xml": XML + "<p:sld><a:p><a:r><a:t>Slide mười</a:t></a:r></a:p></p:sld>",
      "ppt/slides/slide1.xml": XML + "<p:sld><a:p><a:r><a:t>Kế hoạch quý 4</a:t></a:r></a:p><a:p><a:r><a:t>Mục tiêu</a:t></a:r></a:p></p:sld>",
      "ppt/notesSlides/notesSlide1.xml": XML + "<p:notes><a:p><a:r><a:t>Không lấy</a:t></a:r></a:p></p:notes>",
    });
    const r = await extractFileText(p, "pptx");
    expect(r.text).toBe("Kế hoạch quý 4\nMục tiêu\nSlide hai\nSlide mười");
  });

  it("PDF with text: the text of the page; MD and TXT: the file as it is", async () => {
    const r = await extractFileText(pdfOf("Bao cao doanh thu quy bon"), "pdf");
    expect(r.text).toContain("Bao cao doanh thu quy bon");
    expect((await extractFileText(Buffer.from("# Tiêu đề\n\nNội dung **đậm**"), "text")).text).toBe("# Tiêu đề\n\nNội dung **đậm**");
  });

  it("caps the text at 1 MB of characters and says so; NUL bytes are removed", async () => {
    const r = await extractFileText(Buffer.from("a".repeat(MAX_TEXT_CHARS + 500)), "text");
    expect(r.text.length).toBe(MAX_TEXT_CHARS);
    expect(r.truncated).toBe(true);
    expect((await extractFileText(Buffer.from("ab\x00cd"), "text")).text).toBe("ab cd");
  });

  it("a damaged file throws (the worker records the reason, it does not guess)", async () => {
    await expect(extractFileText(Buffer.from("không phải file zip"), "docx")).rejects.toThrow();
    await expect(extractFileText(Buffer.from("%PDF-1.4 hỏng"), "pdf")).rejects.toThrow();
  });
});
