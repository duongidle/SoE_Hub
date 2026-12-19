// Pure logic of the data sources of a form (design module7 2.5-2.8, 7S-3): what a dropped field becomes, what removing a source touches, how a chosen
// result fills the questions, and the state of a lookup that never lets an old answer cover a new one. No React here (tests: src/pages/form/source-model.test.ts).
import { type Block, flat, type FormConfig, insertBlock, isEmptyAnswer, mapBlocks, normalizeRows, placeBlock, type DropTarget, type Question, type ResultBlock, rid, type SourceDef } from "./model";

export const TEMP_ID = "__field";
export interface FieldMeta { key: string; label: string; type: string }
export interface LookupItem { id: string; values: Record<string, unknown> }
export interface LookupResult { status: "ok" | "incomplete" | "error"; items: LookupItem[]; fields: FieldMeta[]; total: number | null; next_cursor: string | null; missing: string[]; message: string | null; detail?: string | null }

/** The id of a field of a source while it is dragged (a dnd-kit id). */
export const fieldId = (sid: string, key: string) => "field:" + sid + ":" + key;
export const parseFieldId = (id: string): { source_id: string; key: string } | null => { const m = /^field:([^:]+):(.+)$/.exec(id); return m ? { source_id: m[1]!, key: m[2]! } : null; };

export const sourcesOf = (cfg: FormConfig): SourceDef[] => cfg.sources ?? [];
export const sourceOf = (cfg: FormConfig, id: string): SourceDef | undefined => sourcesOf(cfg).find((s) => s.id === id);
export const resultBlocks = (cfg: FormConfig): ResultBlock[] => flat(cfg.blocks).map((f) => f.block).filter((b): b is ResultBlock => b.type === "result");
export const questionList = (cfg: FormConfig): Question[] => flat(cfg.blocks).map((f) => f.block).filter((b): b is Question => b.type === "question");

/** The kind of question icon that stands for a type of field (a Datahub type, or one of an internal API: text, number, date, tags). */
export function kindOfField(type: string): string {
  switch (type) {
    case "enum": return "single_select";
    case "set": case "tags": return "multi_select";
    case "boolean": return "checkbox";
    case "auto_number": case "rating": return "number";
    case "text": case "long_text": case "number": case "currency": case "percent": case "date": case "datetime": case "checkbox": case "single_select": case "multi_select": case "user": case "relation": case "email": case "phone": case "url": case "attachment": return type;
    default: return "text";
  }
}
const LISTS = new Set(["multi_select", "set", "tags", "user", "relation", "attachment"]);
const NUMBERS = new Set(["number", "currency", "percent", "auto_number", "rating"]);
const DATES = new Set(["date", "datetime"]);
const TEXTS = new Set(["text", "long_text", "email", "phone", "url", "single_select", "enum"]);
/** A field may be the choices of a "Một lựa chọn" question: one plain value per result (text, a choice, a number). */
export const choiceFits = (q: Question, type: string): boolean => q.input === "single_select" && !q.autofill && !q.options_from && !LISTS.has(type) && type !== "checkbox";
/** A field may fill a question: the value must go into the kind of the answer. */
export function autofillFits(q: Question, type: string): boolean {
  if (q.options_from || q.autofill) return false;
  switch (q.input) {
    case "text": case "long_text": case "email": case "phone": case "url": return TEXTS.has(type) || NUMBERS.has(type) || DATES.has(type) || (LISTS.has(type) && type !== "attachment");
    case "number": case "currency": case "percent": return NUMBERS.has(type);
    case "date": case "datetime": return DATES.has(type);
    case "checkbox": return type === "checkbox";
    default: return false;
  }
}

// ---------- editing ----------
/** A new field key: lower case letters, digits and "_", at most 40, unique inside the source. */
export function newFieldKey(source: { fields: { key: string }[] }, base: string): string {
  const slug = base.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "truong";
  const taken = new Set(source.fields.map((f) => f.key));
  let k = slug, n = 2;
  while (taken.has(k)) k = slug + "_" + n++;
  return k;
}
export const newSourceId = (): string => rid("s");

export function newResultBlock(sourceId: string, keys: string[], id: string = rid("r")): ResultBlock {
  return { id, type: "result", source_id: sourceId, mode: "repeat", display: "list", fields: keys.map((key) => ({ key })) } as ResultBlock;
}
/** A field dropped on the sheet: a new result block with that field at `target`. null when the place is not allowed. */
export function dropField(cfg: FormConfig, sourceId: string, key: string, target: DropTarget): { cfg: FormConfig; id: string } | null {
  const id = rid("r");
  const next = placeBlock({ ...cfg, blocks: [...cfg.blocks, newResultBlock(sourceId, [key], id)] }, id, target, true);
  return next ? { cfg: next, id } : null;
}
/** The form with a temporary result block at its end: how the editor asks "where may this field land" (placeBlock with fresh). */
export const withTemp = (cfg: FormConfig, sourceId: string, key: string): FormConfig => ({ ...cfg, blocks: [...cfg.blocks, newResultBlock(sourceId, [key], TEMP_ID)] });
/** A new result block at the end of the form, or right after `afterId` (Enter or a double click on a field). */
export function appendResult(cfg: FormConfig, sourceId: string, keys: string[], afterId?: string | null): { cfg: FormConfig; id: string } {
  const b = newResultBlock(sourceId, keys);
  return { cfg: insertBlock(cfg, b, afterId ?? null), id: b.id };
}
export function addFieldToResult(cfg: FormConfig, blockId: string, key: string): FormConfig {
  return { ...cfg, blocks: mapBlocks(cfg.blocks, (b) => {
    if (b.id !== blockId || b.type !== "result") return b;
    const r = b as ResultBlock;
    return r.fields?.some((f) => f.key === key) ? b : ({ ...r, fields: [...(r.fields ?? []), { key }] } as Block);
  }) };
}

/** What a source holds up on the form: its result blocks, the choice and autofill questions. */
export function usage(cfg: FormConfig, sourceId: string): { blocks: number; questions: number } {
  const qs = questionList(cfg).filter((q) => q.options_from?.source_id === sourceId || q.autofill?.source_id === sourceId);
  return { blocks: resultBlocks(cfg).filter((b) => b.source_id === sourceId).length, questions: qs.length };
}
const defaultOptions = () => [{ id: rid("o_"), label: "Lựa chọn 1" }, { id: rid("o_"), label: "Lựa chọn 2" }];
/** Removes a source with what hangs on it: its result blocks go, a choice question gets its own choices back, an autofill question stops filling. */
export function removeSource(cfg: FormConfig, sourceId: string): FormConfig {
  const blocks = normalizeRows(mapBlocks(cfg.blocks, (b) => {
    if (b.type === "result" && (b as ResultBlock).source_id === sourceId) return null;
    if (b.type !== "question") return b;
    const { options_from, autofill, ...rest } = b as Question;
    const dropChoice = options_from?.source_id === sourceId, dropFill = autofill?.source_id === sourceId;
    if (!dropChoice && !dropFill) return b;
    return { ...rest, ...(options_from && !dropChoice ? { options_from } : {}), ...(autofill && !dropFill ? { autofill } : {}), ...(dropChoice ? { options: defaultOptions() } : {}) } as Block;
  }));
  const sources = sourcesOf(cfg).filter((s) => s.id !== sourceId);
  const { sources: _s, ...rest } = cfg;
  return { ...rest, blocks, ...(sources.length ? { sources } : {}) };
}
/** A field made the choices of a question: no choices of its own, no link to a column that cannot hold the words. */
export function setChoiceFrom(cfg: FormConfig, questionId: string, sourceId: string, key: string): FormConfig {
  return { ...cfg, blocks: mapBlocks(cfg.blocks, (b) => {
    if (b.id !== questionId) return b;
    const { options: _o, reveal: _r, answer: _a, column_id: _c, autofill: _f, ...rest } = b as Question;
    return { ...rest, options_from: { source_id: sourceId, key } } as Block;
  }) };
}
export function clearChoiceFrom(cfg: FormConfig, questionId: string): FormConfig {
  return { ...cfg, blocks: mapBlocks(cfg.blocks, (b) => { if (b.id !== questionId) return b; const { options_from: _o, ...rest } = b as Question; return { ...rest, options: defaultOptions() } as Block; }) };
}
/** A field set to fill a question; the result blocks of that source become choosable (nothing to pick otherwise). */
export function setAutofill(cfg: FormConfig, questionId: string, sourceId: string, key: string, locked: boolean): FormConfig {
  return { ...cfg, blocks: mapBlocks(cfg.blocks, (b) => {
    if (b.id === questionId) return { ...(b as Question), autofill: { source_id: sourceId, key, locked } } as Block;
    if (b.type === "result" && (b as ResultBlock).source_id === sourceId && !(b as ResultBlock).select) return { ...b, select: true } as Block;
    return b;
  }) };
}
export function clearAutofill(cfg: FormConfig, questionId: string): FormConfig {
  return { ...cfg, blocks: mapBlocks(cfg.blocks, (b) => { if (b.id !== questionId) return b; const { autofill: _f, ...rest } = b as Question; return rest as Block; }) };
}

// ---------- filling ----------
/** A value of a result as the answer of a question: text for a text question, a number for a number question, a list as "a, b". */
export function answerFrom(q: Question, v: unknown): unknown {
  if (v === null || v === undefined || v === "") return undefined;
  switch (q.input) {
    case "number": case "currency": case "percent": { const n = typeof v === "number" ? v : Number(v); return Number.isFinite(n) ? n : undefined; }
    case "checkbox": return typeof v === "boolean" ? v : undefined;
    default: return Array.isArray(v) ? v.join(", ") : String(v);
  }
}
/**
 * The answers after a result was chosen (next) or let go (null) in source sourceId. A question the person typed into by hand keeps its text, unless
 * it is locked (nobody can type into it). edited holds the questions typed into by hand.
 */
export function applyPick(cfg: FormConfig, sourceId: string, next: LookupItem | null, answers: Record<string, unknown>, edited: ReadonlySet<string>): Record<string, unknown> {
  const out = { ...answers };
  for (const q of questionList(cfg)) {
    const a = q.autofill;
    if (!a || a.source_id !== sourceId) continue;
    if (edited.has(q.id) && !a.locked) continue;
    const v = next ? answerFrom(q, next.values[a.key]) : undefined;
    if (v === undefined) delete out[q.id]; else out[q.id] = v;
  }
  return out;
}
/** Questions whose answer changed between two sets of answers. */
export const changedIds = (a: Record<string, unknown>, b: Record<string, unknown>): string[] => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));

/** A form without a question that is saved: it only looks things up (no "Gửi" button). */
export function lookupOnly(cfg: FormConfig): boolean {
  return resultBlocks(cfg).length > 0 && questionList(cfg).every((q) => q.param_only);
}

// ---------- the state of a lookup ----------
export interface SourceState { status: "idle" | "loading" | "ok" | "error" | "limited"; seq: number; sig: string; items: LookupItem[]; fields: FieldMeta[]; total: number | null; next: string | null; message: string | null; detail: string | null; more: boolean }
export const IDLE: SourceState = { status: "idle", seq: 0, sig: "", items: [], fields: [], total: null, next: null, message: null, detail: null, more: false };
export type LookupEvent =
  | { type: "start"; seq: number; sig: string; append: boolean }
  | { type: "result"; seq: number; result: LookupResult; append: boolean }
  | { type: "fail"; seq: number; message: string; limited: boolean }
  | { type: "reset"; seq: number; sig: string };
/** Only the newest request may change the state: an answer that comes back late (older seq) is dropped. */
export function lookupReducer(s: SourceState, e: LookupEvent): SourceState {
  switch (e.type) {
    case "start": return { ...s, status: e.append ? s.status : "loading", seq: e.seq, sig: e.sig, more: e.append, ...(e.append ? {} : { message: null, detail: null }) };
    case "reset": return { ...IDLE, seq: e.seq, sig: e.sig };
    case "result": {
      if (e.seq !== s.seq) return s;
      const r = e.result;
      if (r.status === "incomplete") return { ...IDLE, seq: s.seq, sig: s.sig };
      if (r.status === "error") return { ...s, status: "error", items: [], next: null, total: null, more: false, message: r.message ?? "Không tra cứu được.", detail: r.detail ?? null };
      return { ...s, status: "ok", more: false, items: e.append ? [...s.items, ...r.items.filter((x) => !s.items.some((y) => y.id === x.id))] : r.items, fields: r.fields.length ? r.fields : s.fields, total: r.total, next: r.next_cursor, message: null, detail: null };
    }
    case "fail": return e.seq !== s.seq ? s : { ...s, status: e.limited ? "limited" : "error", more: false, message: e.message, ...(s.more ? {} : { items: [], next: null }) };
  }
}
/** What decides whether the source must run again: the answers of the questions that feed it. */
export function paramSignature(source: { params: { question_id?: string }[] }, answers: Record<string, unknown>, visible: ReadonlySet<string>): string {
  const ids = [...new Set(source.params.map((p) => p.question_id).filter((x): x is string => !!x))].sort();
  return JSON.stringify(ids.map((id) => [id, visible.has(id) && !isEmptyAnswer(answers[id]) ? answers[id] : null]));
}
/** A required parameter that is still empty (or hidden): the source does not run. */
export const missingRequired = (source: { params: { question_id?: string; required?: boolean }[] }, answers: Record<string, unknown>, visible: ReadonlySet<string>): boolean =>
  source.params.some((p) => p.required && p.question_id && !(visible.has(p.question_id) && !isEmptyAnswer(answers[p.question_id])));
/** The chosen result is no longer among the results (and the list is whole): the choice goes. */
export const pickGone = (s: SourceState, pickId: string): boolean => s.status === "ok" && s.next === null && !s.items.some((i) => i.id === pickId);

// ---------- the setting of a source ----------
/** Questions that may feed a source (a person, a linked row or a file cannot): same list as the server. */
export const PARAM_INPUT_LIST = ["text", "long_text", "email", "phone", "url", "number", "currency", "percent", "rating", "scale", "date", "datetime", "checkbox", "single_select", "multi_select"];
export const OP_LABEL: Record<string, string> = { eq: "bằng", neq: "khác", gt: "lớn hơn", gte: "từ", lt: "nhỏ hơn", lte: "đến", in: "nằm trong", nin: "không nằm trong", contains: "chứa", starts_with: "bắt đầu bằng", between: "trong khoảng", is_empty: "để trống", is_not_empty: "đã điền" };
/** The field keys a source still has: whatever points at another key (a block, a title, a colour rule, a choice, an autofill) is dropped. */
export function pruneFieldRefs(cfg: FormConfig, sourceId: string): FormConfig {
  const keys = new Set(sourceOf(cfg, sourceId)?.fields.map((f) => f.key) ?? []);
  const blocks = mapBlocks(cfg.blocks, (b) => {
    if (b.type === "result" && (b as ResultBlock).source_id === sourceId) {
      const r = b as ResultBlock;
      const { title_key, variants, detail_keys, ...rest } = r;
      return { ...rest, fields: (r.fields ?? []).filter((f) => keys.has(f.key)), ...(title_key && keys.has(title_key) ? { title_key } : {}), ...(variants && keys.has(variants.key) ? { variants } : {}), ...(detail_keys ? { detail_keys: detail_keys.filter((k) => keys.has(k)) } : {}) } as Block;
    }
    if (b.type !== "question") return b;
    const q = b as Question;
    const dropChoice = q.options_from?.source_id === sourceId && !keys.has(q.options_from.key);
    const dropFill = q.autofill?.source_id === sourceId && !keys.has(q.autofill.key);
    if (!dropChoice && !dropFill) return b;
    const { options_from, autofill, ...rest } = q;
    return { ...rest, ...(dropChoice ? { options: defaultOptions() } : options_from ? { options_from } : {}), ...(dropFill ? {} : autofill ? { autofill } : {}) } as Block;
  });
  return { ...cfg, blocks };
}
/** The question parameters of a source that no longer exist (a question deleted): dropped when the source is saved. */
export const cleanParams = (s: SourceDef, cfg: FormConfig): SourceDef => {
  const ids = new Set(questionList(cfg).map((q) => q.id));
  return { ...s, params: s.params.filter((p) => !p.question_id || ids.has(p.question_id)) };
};
