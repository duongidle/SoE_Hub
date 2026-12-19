// Pure logic of the "API bên ngoài" source of a form (design module7 2.5, 7S-4B): the names of the parameters made from questions, which of them a template
// uses, the host of the address, the field that most likely identifies a result, and what each failure tells the person to do. No React here.
import type { Question, SourceDef } from "./model";
import { questionTitle } from "./names";

const NAME = /^[a-z][a-z0-9_]{0,39}$/;
export const FIELD_TYPE_LABEL: Record<string, string> = { text: "Chữ", number: "Số", currency: "Tiền", percent: "Phần trăm", date: "Ngày", url: "Link", label: "Nhãn" };

/** A name of a parameter from the title of a question: lower case letters, digits and "_" ("Mã số thuế" -> "ma_so_thue"). */
export function slugName(title: string): string {
  const s = title.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30);
  const out = /^[a-z]/.test(s) ? s : "cau_" + s;
  return NAME.test(out) ? out : "cau";
}
/** The parameter of a question: the one it already has, else a new name that no other parameter uses. */
export function paramOfQuestion(params: SourceDef["params"], q: Question): { name: string; params: SourceDef["params"] } {
  const have = params.find((p) => p.question_id === q.id);
  if (have?.name) return { name: have.name, params };
  const base = slugName(questionTitle(q));
  let name = base;
  for (let i = 2; params.some((p) => p.name === name); i++) name = base.slice(0, 36) + "_" + i;
  return { name, params: [...params, { name, question_id: q.id }] };
}
const REF = /\{([a-z][a-z0-9_]*)\}/g;
/** The names a template of the source uses: address, values of the URL query, the headers and the JSON body. */
export function usedNames(s: Pick<SourceDef, "url" | "query" | "headers" | "body">, bodyText?: string): Set<string> {
  const text = [s.url ?? "", ...(s.query ?? []).map((x) => x.value), ...(s.headers ?? []).map((x) => x.value), bodyText ?? (s.body === undefined ? "" : JSON.stringify(s.body))].join("\n");
  return new Set([...text.matchAll(REF)].map((m) => m[1]!));
}
/** The source as it is saved: parameters nothing uses are dropped (a parameter from a question deleted would stop the form from saving), a blank row of the query is dropped. */
export function tidyExternal(s: SourceDef, bodyText: string): SourceDef {
  const used = usedNames(s, bodyText);
  return { ...s, params: s.params.filter((p) => !!p.name && used.has(p.name)), query: finishedRows(s.query ?? []), headers: (s.headers ?? []).filter((x) => x.name.trim()) };
}
/** The body text as the JSON it stands for: undefined when empty, null when it is not an object or a list. */
export function parseBody(text: string): Record<string, unknown> | unknown[] | undefined | null {
  if (!text.trim()) return undefined;
  try { const v = JSON.parse(text) as unknown; return v !== null && typeof v === "object" ? (v as Record<string, unknown> | unknown[]) : null; } catch { return null; }
}
export function hostOf(url: string | undefined): string {
  try { return new URL(url ?? "").hostname; } catch { return ""; }
}
/** The field that most likely identifies a result: "id", "uuid", "code", "ma", or ends with "_id". Undefined when none looks like it. */
export function suggestIdPath(paths: string[]): string | undefined {
  const last = (p: string) => p.split(".").at(-1)!.toLowerCase();
  const rank = (p: string) => (last(p) === "id" ? 0 : /^(uuid|code|ma)$/.test(last(p)) ? 1 : /(_id|id)$/.test(last(p)) ? 2 : 9);
  const best = [...paths].sort((a, b) => rank(a) - rank(b) || a.split(".").length - b.split(".").length)[0];
  return best !== undefined && rank(best) < 9 ? best : undefined;
}
const REASONS: Record<string, string> = {
  source_off: "Admin đã tắt API bên ngoài cho Dynamic Form.",
  outbound_blocked: "Máy chủ này không được gọi ra ngoài.",
  credential_missing: "Chưa có key, hoặc key đã bị xoá. Gắn key lại.",
  credential_host: "Địa chỉ đã đổi sang tên miền khác nên key không được gửi. Nhập lại key cho tên miền mới.",
  api_blocked: "Địa chỉ này bị chặn. Chỉ dùng địa chỉ https công khai, cổng 443.",
  api_status: "API báo lỗi. Kiểm tra địa chỉ, tham số và key.",
  api_timeout: "API trả lời quá 10 giây. Thử lại sau, hoặc hỏi bên làm API.",
  api_network: "Không nối được tới API. Kiểm tra lại địa chỉ.",
  api_too_large: "Câu trả lời quá lớn (trên 1 MB). Thêm tham số để lọc bớt.",
  api_redirects: "API chuyển hướng quá nhiều lần. Dùng đúng địa chỉ cuối.",
  api_not_json: "API không trả về JSON.",
  api_list_missing: "Không thấy danh sách ở đường dẫn đã nhập. Mở Nâng cao để sửa.",
  param_invalid: "Giá trị mẫu chưa hợp lệ.",
  source_busy: "Đang bận. Thử lại sau ít giây.",
  rate_limited: "Gọi thử nhiều quá. Đợi một phút rồi thử lại.",
};
export const externalError = (reason: string | null | undefined, fallback: string): string => (reason && REASONS[reason]) || fallback;

// ---- rows of "Tham số" (URL query, flat JSON body): name | "Lấy từ" | value | "Bắt buộc" ----
export interface KV { name: string; value: string }
/** A row that takes its value from a question, with no question chosen yet. */
export const UNSET = "{}";
export interface RowEdit { name?: string; mode?: "question" | "value"; question_id?: string; text?: string; required?: boolean }
const WHOLE = /^\{([a-z][a-z0-9_]*)\}$/;
/** How a row reads: from a question (`value` is exactly "{name}" of a parameter that has a question, or nothing chosen yet), else a fixed value. */
export function rowView(r: KV, params: SourceDef["params"]): { mode: "question" | "value"; question_id: string; required: boolean } {
  if (r.value === UNSET) return { mode: "question", question_id: "", required: false };
  const m = WHOLE.exec(r.value);
  const p = m ? params.find((x) => x.name === m[1] && x.question_id) : undefined;
  return p ? { mode: "question", question_id: p.question_id!, required: !!p.required } : { mode: "value", question_id: "", required: false };
}
/** One edit of one row: the rows and the parameters after it (the parameter of a question is made or reused; "required" lives on the parameter). */
export function editRow(rows: KV[], params: SourceDef["params"], i: number, ch: RowEdit, questions: Question[]): { rows: KV[]; params: SourceDef["params"] } {
  const cur = rows[i];
  if (!cur) return { rows, params };
  let value = cur.value;
  let ps = params;
  const view = rowView(cur, params);
  if (ch.mode === "question" && view.mode !== "question") value = UNSET;
  if (ch.mode === "value" && view.mode !== "value") value = "";
  if (ch.question_id !== undefined) {
    const q = questions.find((x) => x.id === ch.question_id);
    if (q) { const r = paramOfQuestion(ps, q); ps = r.params; value = "{" + r.name + "}"; if (view.required) ps = ps.map((p) => (p.name === r.name ? { ...p, required: true } : p)); } else value = UNSET;
  }
  if (ch.text !== undefined) value = ch.text;
  if (ch.required !== undefined) { const m = WHOLE.exec(value); if (m) ps = ps.map((p) => (p.name === m[1] && p.question_id ? { ...p, required: ch.required || undefined } : p)); }
  return { rows: rows.map((r, j) => (j === i ? { name: ch.name ?? r.name, value } : r)), params: ps };
}
/** Rows ready to save or to send for a trial: no row without a name, none waiting for a question. */
export const finishedRows = (rows: KV[]): KV[] => rows.filter((r) => r.name.trim() && r.value !== UNSET);
/** A flat JSON body (only text values) as rows; null when it is anything else (nested, a list, numbers, invalid). */
export function bodyToRows(text: string): KV[] | null {
  if (!text.trim()) return [];
  const v = parseBody(text);
  if (!v || Array.isArray(v)) return null;
  const out: KV[] = [];
  for (const [k, x] of Object.entries(v)) { if (typeof x !== "string") return null; out.push({ name: k, value: x }); }
  return out;
}
export const rowsToBody = (rows: KV[]): string => { const f = finishedRows(rows); return f.length ? JSON.stringify(Object.fromEntries(f.map((r) => [r.name.trim(), r.value])), null, 2) : ""; };
/** An address with "?a=1&b=2" in it: the address without it and the pairs as rows. */
export function splitQuery(url: string): { url: string; rows: KV[] } {
  const at = url.indexOf("?");
  if (at < 0) return { url, rows: [] };
  const rest = url.slice(at + 1).split("#")[0]!;
  const rows: KV[] = [];
  for (const part of rest.split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const dec = (t: string) => { try { return decodeURIComponent(t.replace(/\+/g, " ")); } catch { return t; } };
    const name = dec(eq < 0 ? part : part.slice(0, eq));
    if (name) rows.push({ name, value: eq < 0 ? "" : dec(part.slice(eq + 1)) });
  }
  return { url: url.slice(0, at), rows };
}
