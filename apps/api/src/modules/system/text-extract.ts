import JSZip from "jszip";

/**
 * Text out of a file, in pure JavaScript (design module0 15, module10 2.5): PDF with text, DOCX, XLSX, PPTX, Markdown, plain text (CSV and JSON too).
 * No outside tool on the server, no OCR (a PDF of scanned images has no text and gives an empty result). The result is capped at MAX_TEXT_CHARS.
 */
export const MAX_TEXT_CHARS = 1_000_000;
/** The biggest XML part of an office file read into memory (a zip of a few bytes can hold gigabytes). */
const MAX_PART_BYTES = 40 * 1024 * 1024;

export type TextKind = "pdf" | "docx" | "xlsx" | "pptx" | "text";

const OFFICE = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
} as const;

/** What kind of text a file holds, by content type then by extension; null when it holds none to take (images, binaries). */
export function textKindOf(contentType: string, filename: string): TextKind | null {
  const ct = contentType.toLowerCase().split(";")[0]!.trim();
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  if (ct === "application/pdf" || ext === "pdf") return "pdf";
  if (ct === OFFICE.docx || ext === "docx") return "docx";
  if (ct === OFFICE.xlsx || ext === "xlsx") return "xlsx";
  if (ct === OFFICE.pptx || ext === "pptx") return "pptx";
  if (ct.startsWith("text/") || ct === "application/json" || ["txt", "md", "markdown", "csv", "json"].includes(ext)) return "text";
  return null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Text of the runs (<w:t>, <a:t>, <t>) of an OOXML part, a line break at the end of each paragraph tag named in para. */
function runsOf(xml: string, run: string, para: string): string {
  const withBreaks = xml.replace(new RegExp("</" + para + ">", "g"), "\n").replace(/<w:tab\/>/g, "\t").replace(/<w:br\/>/g, "\n");
  const out: string[] = [];
  const re = new RegExp("<" + run + "(?:\\s[^>]*)?>([^<]*)</" + run + ">|\\n|\\t", "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(withBreaks))) out.push(m[1] !== undefined ? decodeEntities(m[1]) : m[0]);
  return out.join("");
}

async function partOf(zip: JSZip, name: string): Promise<string> {
  const e = zip.file(name);
  if (!e) return "";
  const size = (e as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
  if (size > MAX_PART_BYTES) throw new Error("Phần " + name + " của file quá lớn để đọc.");
  return e.async("string");
}

const byNumber = (a: string, b: string): number => Number(a.replace(/\D+/g, "")) - Number(b.replace(/\D+/g, ""));

async function officeText(kind: "docx" | "xlsx" | "pptx", bytes: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  if (kind === "docx") return runsOf(await partOf(zip, "word/document.xml"), "w:t", "w:p");
  if (kind === "pptx") {
    const slides = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort(byNumber);
    const parts: string[] = [];
    for (const s of slides) parts.push(runsOf(await partOf(zip, s), "a:t", "a:p").trim());
    return parts.join("\n");
  }
  // xlsx: the shared strings hold every text cell; sheet names come from the workbook.
  const shared = await partOf(zip, "xl/sharedStrings.xml");
  const strings = shared.split(/<\/si>/).map((si) => runsOf(si, "t", "si")).filter((s) => s.trim() !== "");
  const wb = await partOf(zip, "xl/workbook.xml");
  const sheets = [...wb.matchAll(/<sheet\s[^>]*?name="([^"]*)"/g)].map((m) => decodeEntities(m[1]!));
  const inline: string[] = [];
  for (const n of Object.keys(zip.files).filter((x) => /^xl\/worksheets\/sheet\d+\.xml$/.test(x)).sort(byNumber)) {
    const xml = await partOf(zip, n);
    for (const m of xml.matchAll(/<is>([\s\S]*?)<\/is>/g)) inline.push(runsOf(m[1]!, "t", "is"));
  }
  return [...sheets, ...strings, ...inline].join("\n");
}

async function pdfText(bytes: Buffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  try {
    const r = await extractText(pdf, { mergePages: true });
    return r.text;
  } finally {
    await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.();
  }
}

/** The text of bytes (cut at MAX_TEXT_CHARS, truncated says it was longer). Throws when the file cannot be read (damaged, locked): the caller records the reason. */
export async function extractFileText(bytes: Buffer, kind: TextKind): Promise<{ text: string; truncated: boolean }> {
  const raw = kind === "pdf" ? await pdfText(bytes) : kind === "text" ? bytes.toString("utf8") : await officeText(kind, bytes);
  // NUL cannot be stored in a Postgres text column.
  const clean = raw.split(String.fromCharCode(0)).join(" ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return clean.length > MAX_TEXT_CHARS ? { text: clean.slice(0, MAX_TEXT_CHARS), truncated: true } : { text: clean, truncated: false };
}
