import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { AppError, type Actor, type FilterNode } from "@soe/shared";
import { compileFilter, type Executor, type FieldType } from "@soe/db";
import type { TableAccess } from "../datahub/access";
import { effectiveType, isComputedType } from "../datahub/cell-values";
import { loadLookups, toCell, type Col, type Lookups } from "../datahub/export-job";
import { listRows } from "../datahub/rows-read";
import { TableSchema } from "../datahub/table-schema";
import type { DhColumn } from "../datahub/types";
import { asOwner } from "./editors";
import { internalApiOf, internalApiOn, type Scalar } from "./internal-apis";
import { EXTERNAL_SETTING, loadCredential, runExternal, sentQuestionIds } from "./external";
import { hostOf } from "./external-request";
import { readSetting } from "../system/settings-catalog";
import { flatten, isEmptyAnswer, questionsOf, usedSourceKeys, visibleBlocks, type DatahubSource, type FormConfig, type InternalSource, type Question, type ResultBlock, type Source } from "./config";
import { ownTable, type FormIssue } from "./ops";
import { liveColumns, stableJson, type FormRow } from "./shared";

/**
 * Data sources of a form (design module7 2.5-2.8 and 7S-2): the ONE place that checks a source and the ONE place that runs it
 * (filling inside the company, filling by a stranger, the preview of the editor and the check at submit all come here).
 * A source runs with the rights of the OWNER of the form. The browser only ever sends the id of the source, the answers and a position:
 * never a filter, a column, a table or a number of rows. Nothing that names a table, a column or a fixed condition leaves this file.
 */

type Db = { db: Executor };
type Raw = Record<string, unknown>;

// ---------------------------------------------------------------------------------------------
// the table of a source: ONE check (on save, on publish, on every run)
// ---------------------------------------------------------------------------------------------

export const SOURCE_TABLE_MESSAGE = "Nguồn chỉ đọc bảng của chính chủ form: không dùng bảng của Quản lý Deal, bảng người khác chia sẻ, bảng gộp, bảng template hay bảng đã xoá.";

/** The owner of the form is still an active person (a source runs with their rights). */
async function ownerActive(db: Executor, ownerId: string): Promise<void> {
  const r = await db.execute(sql`/*scope:system*/ SELECT kind, status FROM users WHERE id = ${ownerId}::uuid`);
  const u = r.rows[0] as { kind: string; status: string } | undefined;
  if (!u || u.kind !== "person" || u.status !== "active") throw new AppError("validation_error", "Chủ form không còn hoạt động nên nguồn dữ liệu không chạy được.", { reason: "source_owner" });
}

/**
 * THE check of the table of a data source: a live table of a datahub the owner of the form OWNS, which is not the datahub "Quản lý Deal", not shared by someone else,
 * not a merged or template table. Called when a source is saved, when the form is published and every time a source runs (a table that changed after
 * publishing stops the source). Failing is a `validation_error` with the reason `source_table_forbidden`.
 */
export async function sourceTable(ctx: Db, owner: { ownerId: string }, tableId: string | null): Promise<TableAccess> {
  if (!tableId) throw new AppError("validation_error", "Nguồn chưa chọn bảng. Chọn lại bảng.", { reason: "source_table_missing" });
  await ownerActive(ctx.db, owner.ownerId);
  try {
    return await ownTable(asOwner(ctx, owner as FormRow) as never, tableId);
  } catch (e) {
    if (e instanceof AppError) throw new AppError("validation_error", SOURCE_TABLE_MESSAGE, { reason: "source_table_forbidden", cause: (e.details as { reason?: string } | undefined)?.reason ?? e.code });
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------
// columns a source may use, questions that may drive it
// ---------------------------------------------------------------------------------------------

/** Column types that never go into a source: files, and the ones read from the row itself (who/when). */
const BLOCKED_TYPES = new Set(["attachment", "row_id", "created_time", "created_by", "modified_time", "modified_by", "field_modified", "next_task", "next_task_due"]);
/** A computed column whose RESULT would need a label of its own type (person, link, file, choice) is left out, like the submissions of Onboarding do. */
const LABELLED = new Set(["user", "relation", "attachment", "single_select", "multi_select", "created_by", "modified_by"]);

/** Why a column cannot be used by a source (null = it can). */
export function columnUnusable(c: DhColumn): string | null {
  if (c.deletedAt) return "cột đã bị xoá";
  if (BLOCKED_TYPES.has(c.type)) return "kiểu cột này không dùng làm nguồn";
  if (c.storage === "person") return "cột riêng từng người không dùng làm nguồn";
  if (isComputedType(c.type) && LABELLED.has(effectiveType(c))) return "cột tính ra người, liên kết hoặc lựa chọn không dùng làm nguồn";
  return null;
}

type PKind = "string" | "number" | "date" | "datetime" | "boolean" | "select" | "multi";
const PARAM_KIND: Record<string, PKind> = {
  text: "string", long_text: "string", email: "string", phone: "string", url: "string",
  number: "number", currency: "number", percent: "number", rating: "number", scale: "number",
  date: "date", datetime: "datetime", checkbox: "boolean", single_select: "select", multi_select: "multi",
};
/** The inputs a question may have to drive a source: a person, a linked row or a file cannot. */
export const PARAM_INPUTS = Object.keys(PARAM_KIND);
const SCALAR_OPS = ["eq", "neq", "gt", "gte", "lt", "lte"] as const;
/** Operators a question of this kind may use on a field of this type (the editor offers exactly these; a range is two questions, `gte` and `lte`). */
export function paramOps(input: string, ft: FieldType): string[] {
  const kind = PARAM_KIND[input];
  if (!kind) return [];
  const want = (...kinds: PKind[]) => kinds.includes(kind);
  switch (ft) {
    case "text":
      return want("string", "select") ? ["eq", "neq", "contains", "starts_with", "in", "nin"] : want("multi") ? ["in", "nin"] : [];
    case "number":
      return want("number") ? [...SCALAR_OPS, "in", "nin"] : [];
    case "date":
      return want("date") ? [...SCALAR_OPS] : [];
    case "datetime":
      return want("datetime") ? [...SCALAR_OPS] : [];
    case "boolean":
      return want("boolean") ? ["eq", "neq"] : [];
    case "enum":
    case "set":
      return want("string", "select") ? ["eq", "neq", "in", "nin"] : want("multi") ? ["in", "nin"] : [];
    default:
      return [];
  }
}

/** The field type a column filters as (null = it cannot be filtered). */
export const fieldTypeOf = (schema: TableSchema, c: DhColumn): FieldType | null => schema.fieldMap()[c.key]?.type ?? null;

function leavesOf(n: FilterNode, out: { field: string }[] = []): { field: string }[] {
  if ("and" in n) n.and.forEach((x) => leavesOf(x, out));
  else if ("or" in n) n.or.forEach((x) => leavesOf(x, out));
  else out.push(n);
  return out;
}

/** A problem with the fixed condition of a source (null = fine): it may only name live, usable columns by key, and must compile for their types. */
export function fixedProblem(schema: TableSchema, fixed: FilterNode | undefined): string | null {
  if (!fixed) return null;
  for (const l of leavesOf(fixed)) {
    const c = schema.alive.find((x) => x.key === l.field);
    if (!c) return "điều kiện cố định trỏ tới một cột không còn trong bảng.";
    const why = columnUnusable(c);
    if (why) return "điều kiện cố định dùng cột \"" + c.name + "\": " + why + ".";
  }
  try {
    compileFilter(schema.normalizeFilter(fixed), schema.fieldMap());
  } catch (e) {
    if (e instanceof AppError) return e.message;
    throw e;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// the check of the references (no database): blocks and questions that point at sources
// ---------------------------------------------------------------------------------------------

const issue = (code: string, message: string, extra: Partial<FormIssue> = {}): FormIssue => ({ code, message, ...extra });

/** What does not need the database: every block and question points at a source and a field that exist, a parameter is a question that exists. */
export function sourceRefIssues(cfg: FormConfig): FormIssue[] {
  const out: FormIssue[] = [];
  const sources = new Map((cfg.sources ?? []).map((s) => [s.id, s] as const));
  const questions = new Map(questionsOf(cfg).map((q) => [q.id, q] as const));
  const hasKey = (s: Source, key: string) => s.fields.some((x) => x.key === key);
  for (const { block } of flatten(cfg.blocks)) {
    if (block.type === "result") {
      const r = block as ResultBlock;
      const s = sources.get(r.source_id);
      if (!s) {
        out.push(issue("source_missing", "Khối kết quả trỏ tới một nguồn dữ liệu không còn.", { block_id: r.id }));
        continue;
      }
      const keys = [...(r.fields ?? []).map((x) => x.key), ...(r.title_key ? [r.title_key] : []), ...(r.detail_keys ?? []), ...(r.variants ? [r.variants.key] : [])];
      for (const k of new Set(keys)) if (!hasKey(s, k)) out.push(issue("source_field_missing", "Khối kết quả dùng trường \"" + k + "\" mà nguồn \"" + s.name + "\" không có.", { block_id: r.id, source_id: s.id }));
    } else if (block.type === "question") {
      const q = block as Question;
      if (q.param_only && q.column_id) out.push(issue("param_only_linked", "Câu \"" + (q.label || q.id) + "\" chỉ dùng cho nguồn dữ liệu thì không nối cột.", { block_id: q.id }));
      for (const [what, ref] of [["lấy lựa chọn từ nguồn", q.options_from], ["tự điền từ nguồn", q.autofill]] as const) {
        if (!ref) continue;
        const s = sources.get(ref.source_id);
        if (!s) out.push(issue("source_missing", "Câu \"" + (q.label || q.id) + "\" " + what + " không còn.", { block_id: q.id }));
        else if (!hasKey(s, ref.key)) out.push(issue("source_field_missing", "Câu \"" + (q.label || q.id) + "\" " + what + " \"" + s.name + "\" dùng trường \"" + ref.key + "\" không còn.", { block_id: q.id, source_id: s.id }));
      }
      if (q.options_from && q.input !== "single_select") out.push(issue("options_from_input", "Câu \"" + (q.label || q.id) + "\" lấy lựa chọn từ nguồn thì phải là câu Một lựa chọn.", { block_id: q.id }));
    }
  }
  for (const s of sources.values()) {
    const params = s.kind === "datahub" ? s.params.map((p) => p.question_id) : s.params.flatMap((p) => (p.question_id ? [p.question_id] : []));
    for (const qid of params) {
      const q = questions.get(qid);
      if (!q) {
        out.push(issue("source_param_question", "Nguồn \"" + s.name + "\" lấy tham số từ một câu hỏi không còn.", { source_id: s.id }));
        continue;
      }
      if (!PARAM_INPUTS.includes(q.input)) out.push(issue("source_param_input", "Nguồn \"" + s.name + "\": câu \"" + (q.label || q.id) + "\" (kiểu " + q.input + ") không dùng làm tham số được.", { source_id: s.id, block_id: q.id }));
      // A question fed by the source cannot also be its parameter: the source would wait for its own answer.
      if (q.options_from?.source_id === s.id || q.autofill?.source_id === s.id) out.push(issue("source_param_loop", "Câu \"" + (q.label || q.id) + "\" vừa là tham số vừa lấy dữ liệu từ nguồn \"" + s.name + "\".", { source_id: s.id, block_id: q.id }));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// the check of the sources against the database (publish, and the preview of the editor)
// ---------------------------------------------------------------------------------------------

/** Everything wrong with the sources of a config that needs the database: tables, columns, operators, internal APIs. One entry per problem. */
export async function checkSources(ctx: Db, f: FormRow, cfg: FormConfig): Promise<FormIssue[]> {
  const out: FormIssue[] = [];
  const questions = new Map(questionsOf(cfg).map((q) => [q.id, q] as const));
  for (const s of cfg.sources ?? []) {
    const bad = (code: string, message: string) => out.push(issue(code, "Nguồn \"" + s.name + "\": " + message, { source_id: s.id }));
    if (s.kind === "internal") {
      const api = internalApiOf(s.operation);
      if (!api) {
        bad("source_api_unknown", "API nội bộ \"" + s.operation + "\" không có trong danh sách cho phép.");
        continue;
      }
      if (!(await internalApiOn(ctx.db, s.operation))) bad("source_api_off", "Admin đã tắt API \"" + api.label + "\".");
      for (const p of s.params) if (!api.params.some((d) => d.name === p.name)) bad("source_param_unknown", "API không có tham số \"" + p.name + "\".");
      for (const d of api.params) if (d.required && !s.params.some((p) => p.name === d.name)) bad("source_param_required", "tham số \"" + d.label + "\" của API là bắt buộc.");
      for (const fl of s.fields) if (!api.fields.some((d) => d.path === fl.path)) bad("source_field_unknown", "API không có trường \"" + fl.path + "\".");
      continue;
    }
    if (s.kind === "external") {
      if (!(await readSetting(ctx.db, EXTERNAL_SETTING))) bad("source_external_off", "Admin đã tắt việc gọi API bên ngoài.");
      if (s.credential_id) {
        const c = await loadCredential(ctx.db, f.id, s.credential_id);
        if (!c) bad("source_credential_missing", "key đã bị xoá, nhập lại key.");
        else if (c.host !== hostOf(s.url)) bad("source_credential_host", "địa chỉ đã đổi sang tên miền khác với tên miền của key nên key không được gửi, nhập lại key.");
      }
      if (!s.id_path && questionsOf(cfg).some((q) => q.autofill?.source_id === s.id && q.autofill.locked)) out.push({ ...issue("source_no_id_path", "Nguồn \"" + s.name + "\": chưa chọn trường mã nên câu \"Khoá\" chỉ khoá trên giao diện, server ghi theo giá trị gửi lên.", { source_id: s.id }), severity: "warning" });
      continue;
    }
    let acc: TableAccess;
    try {
      acc = await sourceTable(ctx, f, s.table_id);
    } catch (e) {
      if (e instanceof AppError) {
        bad((e.details as { reason?: string } | undefined)?.reason ?? "source_table_forbidden", e.message);
        continue;
      }
      throw e;
    }
    const schema = await TableSchema.load(ctx.db, acc);
    const fm = schema.fieldMap();
    const col = (id: string) => schema.alive.find((c) => c.key === id);
    for (const fl of s.fields) {
      const c = col(fl.column_id);
      if (!c) bad("source_column_missing", "trường \"" + (fl.label || fl.key) + "\" trỏ tới một cột không còn trong bảng.");
      else if (columnUnusable(c)) bad("source_column_unusable", "trường \"" + (fl.label || fl.key) + "\" (cột " + c.name + "): " + columnUnusable(c) + ".");
    }
    const fixed = fixedProblem(schema, s.fixed);
    if (fixed) bad("source_fixed_invalid", fixed);
    for (const so of s.sort) {
      const c = col(so.column_id);
      if (!c || columnUnusable(c) || !fm[c.key] || fm[c.key]!.sortable === false) bad("source_sort_invalid", "sắp xếp theo một cột không còn hoặc không sắp xếp được.");
    }
    for (const p of s.params) {
      const q = questions.get(p.question_id);
      const c = col(p.column_id);
      if (!c) {
        bad("source_column_missing", "tham số trỏ tới một cột không còn trong bảng.");
        continue;
      }
      const why = columnUnusable(c);
      const ft = fieldTypeOf(schema, c);
      if (why || !ft) bad("source_column_unusable", "cột " + c.name + (why ? ": " + why : " không lọc được") + ".");
      else if (q && PARAM_INPUTS.includes(q.input) && !paramOps(q.input, ft).includes(p.op)) bad("source_param_op", "câu \"" + (q.label || q.id) + "\" không so sánh được với cột " + c.name + " bằng phép \"" + p.op + "\".");
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// running a source
// ---------------------------------------------------------------------------------------------

export interface SourceItem {
  /** The id of the result: the row of the table, or the article. The only id that leaves. */
  id: string;
  values: Record<string, unknown>;
}
export interface SourceField {
  key: string;
  label: string;
  type: string;
  /** A choice field: the choices of the column that appear in the results, with their colors. */
  options?: { name: string; color: string | null }[];
}
export type SourceRun =
  | { status: "ok"; items: SourceItem[]; fields: SourceField[]; total: number | null; next_cursor: string | null }
  /** A required question of the source is still empty: nothing was run. */
  | { status: "incomplete"; missing: string[] }
  /** The source cannot run (broken setting, table or column gone, API off). `detail` is for the editor only. */
  | { status: "error"; reason: string; detail?: string };

export interface RunOpts {
  /** Position of the next page (a number as text). */
  cursor?: string;
  /** Keep only the result with this id (the result a person chose). */
  only?: string;
  /** Keep only results whose field `key` has this value (the value of a choice question). */
  match?: { key: string; value: string };
  /** Return every field of the source (the preview of the editor), not only the ones something on the form uses. */
  all?: boolean;
  /** The caller holds a database transaction while this runs (the check at submit): an external call is limited more tightly. */
  held?: boolean;
}

const MAX_OFFSET = 100_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** What a person filling the form is told when a source cannot run: never a name of a table or a column. */
const GENERIC: Record<string, string> = {
  source_table_forbidden: "Nguồn dữ liệu không dùng được. Báo chủ form.",
  source_table_missing: "Nguồn dữ liệu chưa chọn bảng. Báo chủ form.",
  source_column_missing: "Nguồn dữ liệu đang lỗi cấu hình. Báo chủ form.",
  source_owner: "Nguồn dữ liệu không chạy được lúc này.",
  source_api_off: "Nguồn dữ liệu đang tắt.",
  source_api_unknown: "Nguồn dữ liệu đang lỗi cấu hình. Báo chủ form.",
  param_invalid: "Giá trị tra cứu chưa hợp lệ.",
  source_off: "Nguồn dữ liệu đang tắt.",
  outbound_blocked: "Nguồn dữ liệu đang tắt.",
  source_busy: "Nguồn dữ liệu đang bận, thử lại sau ít giây.",
  credential_missing: "Nguồn dữ liệu chưa có key. Báo chủ form.",
  credential_host: "Nguồn dữ liệu đang lỗi cấu hình. Báo chủ form.",
  api_blocked: "Nguồn dữ liệu đang lỗi cấu hình. Báo chủ form.",
  api_status: "Nguồn dữ liệu đang lỗi, thử lại sau.",
  api_timeout: "Nguồn dữ liệu trả lời quá chậm, thử lại sau.",
  api_network: "Không kết nối được nguồn dữ liệu, thử lại sau.",
  api_too_large: "Nguồn dữ liệu trả về quá lớn.",
  api_redirects: "Nguồn dữ liệu đang lỗi cấu hình. Báo chủ form.",
  api_not_json: "Nguồn dữ liệu trả về nội dung không đọc được.",
  api_list_missing: "Nguồn dữ liệu trả về nội dung không đọc được.",
  source_invalid: "Nguồn dữ liệu đang lỗi cấu hình. Báo chủ form.",
};
export const sourceErrorMessage = (reason: string): string => GENERIC[reason] ?? GENERIC.source_invalid!;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const optionLabel = (q: Question, v: unknown): string => String((q.options ?? []).find((o) => o.id === v)?.label ?? v);

/** One answer as the value of a condition (the filter compiler checks it again against the column). skip = no condition, bad = the answer cannot be used. */
function paramValue(q: Question, v: unknown, op: string): { skip: true } | { bad: true } | { value: unknown } {
  const kind = PARAM_KIND[q.input];
  const list = op === "in" || op === "nin";
  const wrap = (x: unknown) => ({ value: list ? [x] : x });
  if (isEmptyAnswer(v)) return { skip: true };
  switch (kind) {
    case "string": {
      const s = String(v).trim();
      return s ? wrap(s) : { skip: true };
    }
    case "number": {
      const n = num(v);
      return n === null ? { bad: true } : wrap(n);
    }
    case "date":
    case "datetime":
      return typeof v === "string" && v.trim() ? wrap(v.trim()) : { bad: true };
    case "boolean":
      // An unticked box is "no condition"; a ticked one filters on true.
      return v === true ? wrap(true) : v === false ? { skip: true } : { bad: true };
    case "select":
      return wrap(optionLabel(q, v));
    case "multi": {
      const arr = (Array.isArray(v) ? v : [v]).map((x) => optionLabel(q, x));
      return list && arr.length ? { value: arr } : { bad: true };
    }
    default:
      return { bad: true };
  }
}

const NEEDS_NAME = new Set(["user", "relation"]);
/** A stored cell as it is shown: a choice by its name, a person by name (never the email or the id), a linked row by its label, a list as a list; the rest as it is. */
function cellShown(c: DhColumn, v: unknown, lk: Lookups): unknown {
  if (v === null || v === undefined || v === "") return null;
  if (NEEDS_NAME.has(c.type)) {
    const cell = toCell({ key: c.key, name: c.name, type: c.type, config: c.config as Raw }, v, lk);
    return cell.kind === "text" ? cell.v : null;
  }
  if (Array.isArray(v)) return v.filter((x) => typeof x === "string" || typeof x === "number");
  if (typeof v === "object") return null;
  return v;
}
const newLookups = (): Lookups => ({ users: new Map(), emails: new Map(), links: new Map(), files: new Map() });
const colOf = (c: DhColumn): Col => ({ key: c.key, name: c.name, type: c.type, config: c.config as Raw });
export const offsetOf = (cursor: string | undefined): number => {
  const n = cursor === undefined ? 0 : /^\d{1,6}$/.test(cursor) ? Number(cursor) : -1;
  if (n < 0 || n > MAX_OFFSET) throw new AppError("validation_error", "Vị trí trang không hợp lệ.", { reason: "param_invalid" });
  return n;
};
/** The colors of the choices of a choice column, only for the choices that are in the results (nothing about the others leaves). */
function choiceColors(c: DhColumn, items: SourceItem[], key: string): { options?: { name: string; color: string | null }[] } {
  if (c.type !== "single_select" && c.type !== "multi_select") return {};
  const shown = new Set<string>();
  for (const it of items) { const v = it.values[key]; for (const x of Array.isArray(v) ? v : [v]) if (typeof x === "string") shown.add(x); }
  const all = (c.config as { options?: { name: string; color?: string }[] } | null)?.options ?? [];
  return { options: all.filter((o) => shown.has(o.name)).map((o) => ({ name: o.name, color: o.color ?? null })) };
}

const EMPTY_OK: SourceRun = { status: "ok", items: [], fields: [], total: 0, next_cursor: null };

async function runDatahub(ctx: Db, f: FormRow, cfg: FormConfig, s: DatahubSource, answers: Raw, o: RunOpts, keys: Set<string>): Promise<SourceRun> {
  const acc = await sourceTable(ctx, f, s.table_id);
  const schema = await TableSchema.load(ctx.db, acc);
  const fm = schema.fieldMap();
  const wanted = s.fields.filter((x) => o.all || keys.has(x.key));
  const cols = wanted.map((fl) => {
    const c = schema.alive.find((x) => x.key === fl.column_id);
    if (!c || columnUnusable(c)) throw new AppError("validation_error", "Cột của nguồn không dùng được.", { reason: "source_column_missing" });
    return { fl, c };
  });
  const fixed = fixedProblem(schema, s.fixed);
  if (fixed) throw new AppError("validation_error", fixed, { reason: "source_invalid" });
  const questions = new Map(questionsOf(cfg).map((q) => [q.id, q] as const));
  const leaves: FilterNode[] = [];
  const missing: string[] = [];
  for (const p of s.params) {
    const q = questions.get(p.question_id);
    const c = schema.alive.find((x) => x.key === p.column_id);
    const ft = c ? fm[c.key]?.type : undefined;
    if (!q || !c || !ft || columnUnusable(c) || !paramOps(q.input, ft).includes(p.op)) throw new AppError("validation_error", "Tham số của nguồn không hợp lệ.", { reason: "source_invalid" });
    const r = paramValue(q, answers[q.id], p.op);
    if ("bad" in r) throw new AppError("validation_error", "Giá trị tra cứu chưa hợp lệ.", { reason: "param_invalid" });
    if ("skip" in r) {
      if (p.required) missing.push(q.id);
      continue;
    }
    leaves.push({ field: c.key, op: p.op as never, value: r.value as never });
  }
  if (missing.length) return { status: "incomplete", missing };
  if (o.only !== undefined) {
    if (!UUID.test(o.only)) return EMPTY_OK;
    leaves.push({ field: "_id", op: "eq", value: o.only });
  }
  let scan: { c: DhColumn; value: string } | null = null;
  if (o.match) {
    const fl = s.fields.find((x) => x.key === o.match!.key);
    const c = fl && schema.alive.find((x) => x.key === fl.column_id);
    const ft = c ? fm[c.key]?.type : undefined;
    if (!c || !ft || columnUnusable(c)) throw new AppError("validation_error", "Trường của nguồn không dùng được.", { reason: "source_column_missing" });
    if (ft === "number") {
      const n = num(o.match.value);
      if (n === null) return EMPTY_OK;
      leaves.push({ field: c.key, op: "eq", value: n });
    } else if (ft === "text" || ft === "enum" || ft === "set" || ft === "date" || ft === "datetime") leaves.push({ field: c.key, op: "eq", value: o.match.value });
    else scan = { c, value: o.match.value };
  }
  const filter: FilterNode | undefined = !s.fixed && !leaves.length ? undefined : { and: [...(s.fixed ? [s.fixed] : []), ...leaves] };
  const offset = offsetOf(o.cursor);
  // The order the owner chose, then the row number, so that a page never repeats or skips a row. The position of a page is a number: a cursor of the table would carry the values of the sorted column.
  const sort = JSON.stringify([...s.sort.map((x) => ({ field: x.column_id, dir: x.dir })), { field: "_row_no", dir: "asc" }]);
  const limit = Math.min(s.limit, 500);
  const select = cols.length ? [...new Set(cols.map((x) => x.c.key))].join(",") : "_id";
  if (scan) {
    // A column that cannot be compared in SQL (a person, a linked row): compare what is shown, over the first 500 results.
    const sp = await listRows(ctx.db, acc, schema, { filter, sort, fields: scan.c.key, limit: 500, offset: 0, labels: true });
    const lk = newLookups();
    await loadLookups(ctx.db, [colOf(scan.c)], sp.items as unknown as Raw[], acc.datahub.ownerId, () => sql``, lk);
    const hit = sp.items.filter((r) => String(cellShown(scan!.c, (r.data as Raw)[scan!.c.key], lk)) === scan!.value);
    return { status: "ok", items: hit.map((r) => ({ id: r.id as string, values: {} })), fields: [], total: hit.length, next_cursor: null };
  }
  const page = await listRows(ctx.db, acc, schema, { filter, sort, fields: select, limit, offset, labels: true, includeTotal: true });
  const lk = newLookups();
  await loadLookups(ctx.db, cols.map((x) => colOf(x.c)), page.items as unknown as Raw[], acc.datahub.ownerId, () => sql``, lk);
  const items: SourceItem[] = page.items.map((r) => ({ id: r.id as string, values: Object.fromEntries(cols.map((x) => [x.fl.key, cellShown(x.c, (r.data as Raw)[x.c.key], lk)])) }));
  const total = page.total ?? items.length;
  return {
    status: "ok",
    items,
    fields: cols.map((x) => ({ key: x.fl.key, label: x.fl.label || x.c.name, type: effectiveType(x.c), ...choiceColors(x.c, items, x.fl.key) })),
    total,
    next_cursor: offset + limit < total ? String(offset + limit) : null,
  };
}

const internalValue = (q: Question, v: unknown): string => (Array.isArray(v) ? v.map((x) => optionLabel(q, x)).join(",") : q.input === "single_select" ? optionLabel(q, v) : String(v));

async function runInternal(ctx: Db, f: FormRow, cfg: FormConfig, s: InternalSource, answers: Raw, o: RunOpts, keys: Set<string>): Promise<SourceRun> {
  const api = internalApiOf(s.operation);
  if (!api) throw new AppError("validation_error", "API nội bộ không có trong danh sách.", { reason: "source_api_unknown" });
  if (!(await internalApiOn(ctx.db, s.operation))) throw new AppError("validation_error", "API nội bộ đang tắt.", { reason: "source_api_off" });
  await ownerActive(ctx.db, f.ownerId);
  const questions = new Map(questionsOf(cfg).map((q) => [q.id, q] as const));
  const params: Record<string, Scalar> = {};
  const missing: string[] = [];
  for (const p of s.params) {
    const def = api.params.find((d) => d.name === p.name);
    if (!def) throw new AppError("validation_error", "Tham số của API không hợp lệ.", { reason: "source_invalid" });
    let v: Scalar | undefined = p.value;
    if (p.question_id) {
      const q = questions.get(p.question_id);
      if (!q) throw new AppError("validation_error", "Tham số của API không hợp lệ.", { reason: "source_invalid" });
      const a = answers[q.id];
      if (isEmptyAnswer(a)) {
        if (p.required || def.required) missing.push(q.id);
        continue;
      }
      v = internalValue(q, a);
    }
    if (v === undefined || v === "") continue;
    if (def.type === "enum" && !(def.values ?? []).includes(String(v))) throw new AppError("validation_error", "Giá trị tra cứu chưa hợp lệ.", { reason: "param_invalid" });
    if (def.type === "id" && !UUID.test(String(v))) throw new AppError("validation_error", "Giá trị tra cứu chưa hợp lệ.", { reason: "param_invalid" });
    params[def.name] = typeof v === "string" ? v.slice(0, 200) : v;
  }
  if (missing.length) return { status: "incomplete", missing };
  for (const d of api.params) if (d.required && !(d.name in params)) throw new AppError("validation_error", "Thiếu tham số bắt buộc của API.", { reason: "source_invalid" });
  const fieldDefs = new Map(api.fields.map((d) => [d.path, d] as const));
  const wanted = s.fields.filter((x) => o.all || keys.has(x.key));
  const offset = offsetOf(o.cursor);
  const limit = Math.min(s.limit, 500);
  const matchDef = o.match ? fieldDefs.get(s.fields.find((x) => x.key === o.match!.key)?.path ?? "") : undefined;
  if (o.match && !matchDef) throw new AppError("validation_error", "Trường của nguồn không dùng được.", { reason: "source_invalid" });
  const r = await api.run({ db: ctx.db, ownerId: f.ownerId }, params, { limit: o.match ? 500 : limit, offset: o.match ? 0 : offset, ids: o.only !== undefined ? [o.only] : undefined, need: new Set(wanted.map((x) => x.path ?? "")) });
  let rows = r.items;
  if (o.match && matchDef) rows = rows.filter((it) => String(matchDef.get(it)) === o.match!.value);
  const items: SourceItem[] = rows.map((it) => ({ id: String(it.id), values: Object.fromEntries(wanted.map((x) => [x.key, fieldDefs.get(x.path)?.get(it) ?? null])) }));
  return {
    status: "ok",
    items,
    fields: wanted.map((x) => ({ key: x.key, label: x.label || fieldDefs.get(x.path)?.label || x.key, type: fieldDefs.get(x.path)?.type ?? "text" })),
    total: null,
    next_cursor: !o.match && r.next !== null ? String(r.next) : null,
  };
}

/**
 * Runs one source of a (published) config for the answers given. The answers are the raw answers of the browser: this reads the ones of the questions that are shown
 * (a hidden question counts as empty), turns them into conditions after checking their kind, and returns at most `limit` results of the fields something on the form uses.
 * It does not throw for a source that cannot run (`status: "error"`), so a form is never stopped by its source.
 */
export async function runSource(ctx: Db, f: FormRow, cfg: FormConfig, sourceId: string, given: Raw, o: RunOpts = {}): Promise<SourceRun> {
  const s = (cfg.sources ?? []).find((x) => x.id === sourceId);
  if (!s) throw new AppError("not_found", "Không tìm thấy nguồn dữ liệu.");
  const { answers } = visibleBlocks(cfg, given);
  const keys = usedSourceKeys(cfg).get(s.id) ?? new Set<string>();
  try {
    if (s.kind === "datahub") return await runDatahub(ctx, f, cfg, s, answers, o, keys);
    if (s.kind === "internal") return await runInternal(ctx, f, cfg, s, answers, o, keys);
    return await runExternal(ctx, f, s, { questions: new Map(questionsOf(cfg).map((q) => [q.id, q] as const)), answers, o, keys, offset: offsetOf(o.cursor) });
  } catch (e) {
    if (e instanceof AppError && ["validation_error", "invalid_filter", "forbidden", "not_found"].includes(e.code)) {
      const reason = (e.details as { reason?: string } | undefined)?.reason ?? "source_invalid";
      return { status: "error", reason: reason in GENERIC ? reason : "source_invalid", detail: e.message };
    }
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------
// the check at submit: choices and chosen results (design module7 2.7, 7S-2)
// ---------------------------------------------------------------------------------------------

/** A value of a source as the answer of a question: text for a text question, a number for a number question. */
const asAnswer = (q: Question, v: unknown): unknown => {
  if (v === null || v === undefined || v === "") return undefined;
  const kind = PARAM_KIND[q.input];
  if (Array.isArray(v)) return v.join(", ");
  if (kind === "number") return num(v) ?? undefined;
  if (kind === "boolean") return typeof v === "boolean" ? v : undefined;
  return String(v);
};

/**
 * What the data sources say about a submission. For each shown question: a choice question (`options_from`) must hold a value the source really offers;
 * an autofill question takes its value from the result the person chose (`picks[source_id]`, an id), read again by the server under the conditions of the source;
 * a LOCKED one never takes what the browser sent. A source that cannot run does not stop the form: its questions come out empty, and only a required one is an error.
 */
export async function verifySources(
  ctx: Db,
  f: FormRow,
  cfg: FormConfig,
  answers: Raw,
  isShown: (q: Question) => boolean,
  picks: Record<string, string>,
): Promise<{ set: Map<string, unknown>; clear: Set<string>; issues: { question_id: string; message: string }[] }> {
  const set = new Map<string, unknown>();
  const clear = new Set<string>();
  const issues: { question_id: string; message: string }[] = [];
  const picked = new Map<string, SourceRun>();
  const pickOf = async (sourceId: string) => {
    if (!picked.has(sourceId)) picked.set(sourceId, await runSource(ctx, f, cfg, sourceId, answers, { only: picks[sourceId], held: true }));
    return picked.get(sourceId)!;
  };
  // An API outside without a field that identifies a result cannot be asked "is this the one that was chosen": a locked answer stays what the browser sent (checkSources warns the owner).
  const unchecked = (sourceId: string): boolean => (cfg.sources ?? []).some((x) => x.id === sourceId && x.kind === "external" && !x.id_path);
  for (const q of questionsOf(cfg)) {
    if (!isShown(q)) continue;
    const name = q.label || q.id;
    if (q.options_from && !isEmptyAnswer(answers[q.id])) {
      const r = await runSource(ctx, f, cfg, q.options_from.source_id, answers, { match: { key: q.options_from.key, value: String(answers[q.id]) }, held: true });
      if (r.status === "error") {
        clear.add(q.id);
        if (q.required) issues.push({ question_id: q.id, message: "Chưa lấy được danh sách lựa chọn, thử lại sau." });
      } else if (r.status !== "ok" || r.items.length === 0) issues.push({ question_id: q.id, message: "Lựa chọn của câu \"" + name + "\" không hợp lệ." });
    }
    if (q.autofill && !unchecked(q.autofill.source_id)) {
      const pick = picks[q.autofill.source_id];
      if (pick) {
        const r = await pickOf(q.autofill.source_id);
        if (r.status === "ok" && r.items.length === 1) {
          if (q.autofill.locked) {
            const v = asAnswer(q, r.items[0]!.values[q.autofill.key]);
            if (v === undefined) clear.add(q.id);
            else set.set(q.id, v);
          }
        } else if (r.status === "error") {
          if (q.autofill.locked) clear.add(q.id);
          if (q.autofill.locked && q.required) issues.push({ question_id: q.id, message: "Chưa lấy được dữ liệu cho câu này, thử lại sau." });
        } else issues.push({ question_id: q.id, message: "Kết quả đã chọn cho câu \"" + name + "\" không còn hợp lệ." });
      } else if (q.autofill.locked) clear.add(q.id);
    }
  }
  return { set, clear, issues };
}

// ---------------------------------------------------------------------------------------------
// what a public form shows to strangers: the exposure box and its confirmation
// ---------------------------------------------------------------------------------------------

export interface ExposureItem {
  source_id: string;
  name: string;
  kind: "datahub" | "internal" | "external";
  /** Questions of the form whose answers are SENT to the domain (external only): the answers of the people leave the system. */
  sent_questions?: string[];
  /** datahub: the name of the table. internal: what the API shows. external: the domain. */
  table: string | null;
  columns: string[];
  conditions: { column: string; op: string; value?: unknown }[];
  /** Questions of the form drive these columns (a condition the person fills). */
  params: { column: string; op: string; required: boolean }[];
  /** No fixed condition and no required question: the person opening the form can read every row. */
  unfiltered: boolean;
}

const hashOf = (x: unknown): string => createHash("sha256").update(stableJson(x)).digest("hex").slice(0, 32);

/** What the used sources of this config show: the table, the fixed conditions, the columns. `hash` changes when the table, a condition, a parameter or a shown column changes. */
export async function exposureOf(ctx: Db, cfg: FormConfig): Promise<{ items: ExposureItem[]; hash: string }> {
  const used = usedSourceKeys(cfg);
  const items: ExposureItem[] = [];
  const structure: unknown[] = [];
  for (const s of cfg.sources ?? []) {
    const keys = used.get(s.id);
    if (!keys) continue;
    if (s.kind === "external") {
      const fields = s.fields.filter((x) => keys.has(x.key));
      const label = new Map(questionsOf(cfg).map((q) => [q.id, q.label || q.id] as const));
      items.push({
        source_id: s.id,
        name: s.name,
        kind: "external",
        table: hostOf(s.url) ?? s.url,
        columns: fields.map((x) => x.label || x.path),
        conditions: [],
        params: s.params.filter((p) => p.question_id).map((p) => ({ column: p.name, op: "eq", required: p.required === true })),
        unfiltered: false,
        sent_questions: sentQuestionIds(s).map((id) => label.get(id) ?? id),
      });
      structure.push({ id: s.id, k: "e", url: s.url, method: s.method, query: s.query, headers: s.headers, body: s.body ?? null, params: s.params, key: !!s.credential_id, fields: fields.map((x) => x.path).sort() });
      continue;
    }
    if (s.kind === "internal") {
      const fields = s.fields.filter((x) => keys.has(x.key));
      const api = internalApiOf(s.operation);
      const paramLabel = (name: string) => api?.params.find((d) => d.name === name)?.label ?? name;
      items.push({
        source_id: s.id,
        name: s.name,
        kind: "internal",
        table: api?.exposes ?? s.operation,
        columns: fields.map((x) => api?.fields.find((d) => d.path === x.path)?.label ?? x.path),
        conditions: s.params.filter((p) => p.value !== undefined).map((p) => ({ column: paramLabel(p.name), op: "eq", value: p.value })),
        params: s.params.filter((p) => p.question_id).map((p) => ({ column: paramLabel(p.name), op: "eq", required: p.required === true })),
        unfiltered: !s.params.some((p) => p.value !== undefined || p.required),
      });
      structure.push({ id: s.id, k: "i", op: s.operation, params: s.params, fields: fields.map((x) => x.path).sort() });
      continue;
    }
    const fields = s.fields.filter((x) => keys.has(x.key));
    const cols = await liveColumns(ctx.db, s.table_id);
    const tn = s.table_id ? ((await ctx.db.execute(sql`/*scope:system*/ SELECT name FROM dh_tables WHERE id = ${s.table_id}::uuid`)).rows[0] as { name: string } | undefined)?.name ?? null : null;
    const nameOf = (id: string) => cols.get(id)?.name ?? "(cột đã xoá)";
    items.push({
      source_id: s.id,
      name: s.name,
      kind: "datahub",
      table: tn,
      columns: fields.map((x) => nameOf(x.column_id)),
      conditions: s.fixed ? leavesOf(s.fixed).map((l) => ({ column: nameOf(l.field), op: (l as unknown as { op: string }).op, value: (l as unknown as { value?: unknown }).value })) : [],
      params: s.params.map((p) => ({ column: nameOf(p.column_id), op: p.op, required: p.required === true })),
      unfiltered: !s.fixed && !s.params.some((p) => p.required),
    });
    structure.push({ id: s.id, k: "d", table: s.table_id, fixed: s.fixed ?? null, params: s.params.map((p) => [p.column_id, p.op, p.required === true]), cols: fields.map((x) => x.column_id).sort() });
  }
  return { items, hash: hashOf(structure) };
}

export const EXPOSURE_MESSAGE = "Form công khai này cho người lạ xem dữ liệu từ nguồn. Xem danh sách dữ liệu sẽ lộ ra và xác nhận trên web.";

/**
 * The confirmation of a public form (design module7 7S-2). `targets` = the configs that become visible to strangers (the draft being published; the draft and the published copy when a form becomes public).
 * A target that shows nothing from a source, or whose exposure the owner already confirmed (its hash is in `forms.exposure_acks`), passes. Otherwise throws `validation_error` with the reason
 * `exposure_confirm`, the list and a `hash` to send back as `confirm_exposure`. A connection of an AI or an automation can never confirm. Returns the hashes to remember once the action went through.
 */
export async function exposureGate(ctx: Db & { actor: Actor }, f: FormRow, targets: { scope: "draft" | "published"; cfg: FormConfig }[], confirm: string | undefined): Promise<string[]> {
  const pending: { scope: string; hash: string; items: ExposureItem[] }[] = [];
  for (const t of targets) {
    const e = await exposureOf(ctx, t.cfg);
    if (!e.items.length || f.exposureAcks.includes(e.hash) || pending.some((p) => p.hash === e.hash)) continue;
    pending.push({ scope: t.scope, hash: e.hash, items: e.items });
  }
  if (!pending.length) return [];
  const token = hashOf(pending.map((p) => p.hash).sort());
  const viaAi = ctx.actor.via === "mcp" || ctx.actor.via === "automation" || ctx.actor.connectionId !== null;
  // Only the OWNER confirms: the data is the owner's, a co-organiser could otherwise publish it to strangers.
  const notOwner = ctx.actor.userId !== f.ownerId;
  if (viaAi || notOwner || confirm !== token) {
    throw new AppError("validation_error", notOwner ? "Chờ chủ form xác nhận dữ liệu sẽ lộ ra." : viaAi ? EXPOSURE_MESSAGE + " Kết nối AI không tự xác nhận được, nhờ chủ form xác nhận trên web." : EXPOSURE_MESSAGE, {
      reason: "exposure_confirm",
      confirm_on_web: viaAi,
      owner_only: notOwner,
      hash: token,
      exposure: pending.map((p) => ({ scope: p.scope, items: p.items })),
    });
  }
  return pending.map((p) => p.hash);
}

/** Remembers the confirmed hashes of a form (the latest 10). */
export async function ackExposure(ctx: Db, f: FormRow, hashes: string[]): Promise<void> {
  if (!hashes.length) return;
  const next = [...f.exposureAcks.filter((h) => !hashes.includes(h)), ...hashes].slice(-10);
  await ctx.db.execute(sql`/*scope:system*/ UPDATE forms SET exposure_acks = ${`{${next.join(",")}}`}::text[] WHERE id = ${f.id}::uuid`);
}

// ---------------------------------------------------------------------------------------------
// who may change the sources
// ---------------------------------------------------------------------------------------------

/**
 * Only the OWNER adds, changes or removes a source: a source runs with the owner's rights, so a co-organiser who could edit it would read every table of the owner.
 * A co-organiser still uses the fields that were declared (in blocks and questions). Every way to write a draft (save, JSON, MCP, discard) calls this with the draft about to be written.
 * For the owner: the table of every source that is new or changed has to pass `sourceTable`.
 */
export async function guardSourceChange(ctx: Db & { actor: Actor }, f: FormRow, next: FormConfig): Promise<void> {
  const before = f.draft.sources ?? [];
  const after = next.sources ?? [];
  if (stableJson(before) === stableJson(after)) return;
  if (ctx.actor.userId !== f.ownerId) throw new AppError("forbidden", "Chỉ chủ form mới thêm, sửa hay xoá nguồn dữ liệu.", { reason: "sources_owner_only" });
  const prior = new Map(before.map((s) => [s.id, stableJson(s)] as const));
  for (const s of after) {
    if (prior.get(s.id) === stableJson(s)) continue;
    if (s.kind === "datahub" && s.table_id) await sourceTable(ctx, f, s.table_id);
    // A key belongs to ONE form: a JSON or a copy cannot point a source at the key of another form.
    if (s.kind === "external" && s.credential_id && !(await loadCredential(ctx.db, f.id, s.credential_id))) throw new AppError("validation_error", "Key của nguồn \"" + s.name + "\" không có ở form này. Nhập lại key trên web.", { reason: "credential_not_found" });
  }
}

/**
 * A config that comes from outside (a JSON, a copy) keeps its sources, but a table the person does not own is dropped ("Chọn lại bảng"): the column ids and conditions stay
 * so the person sees what was set, but the source cannot run until a table of theirs is chosen. Returns the sources that need it.
 */
export async function dropForeignTables(ctx: Db, ownerId: string, cfg: FormConfig): Promise<{ cfg: FormConfig; reset: { source_id: string; name: string }[]; keyReset: { source_id: string; name: string }[] }> {
  const reset: { source_id: string; name: string }[] = [];
  const keyReset: { source_id: string; name: string }[] = [];
  if (!cfg.sources?.length) return { cfg, reset, keyReset };
  const sources: Source[] = [];
  for (const s of cfg.sources) {
    if (s.kind === "external") {
      // A key never travels with a JSON or a copy: the person enters it again.
      if (s.credential_id) {
        keyReset.push({ source_id: s.id, name: s.name });
        const { credential_id: _k, ...rest } = s;
        sources.push(rest);
      } else sources.push(s);
      continue;
    }
    if (s.kind !== "datahub" || !s.table_id) {
      sources.push(s);
      continue;
    }
    try {
      await sourceTable(ctx, { ownerId }, s.table_id);
      sources.push(s);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      reset.push({ source_id: s.id, name: s.name });
      sources.push({ ...s, table_id: null });
    }
  }
  return { cfg: { ...cfg, sources }, reset, keyReset };
}

// ---------------------------------------------------------------------------------------------
// the limit of lookups (design module7 2.5): 30 a minute for a person, or for an IP on a form for strangers
// ---------------------------------------------------------------------------------------------

export const LOOKUP = { perMinute: 30 };
const lookupHits = new Map<string, number[]>();
export const resetLookupState = () => lookupHits.clear();
/** Counts one lookup of `key`; false when it is over the limit. */
export function lookupAllowed(key: string, max: number = LOOKUP.perMinute): boolean {
  const now = Date.now();
  const list = (lookupHits.get(key) ?? []).filter((t) => now - t < 60_000);
  list.push(now);
  lookupHits.set(key, list);
  if (lookupHits.size > 5000) for (const [k, v] of lookupHits) if (v.every((t) => now - t >= 60_000)) lookupHits.delete(k);
  return list.length <= max;
}
