import { err, evaluate, FError, parseFormula, toStoredFormula, type EvalContext, type Node, type Value } from "@soe/formula";
import { findVariables } from "@soe/shared";

/**
 * Variables and expressions of an automation (design module13 6.6).
 * - Text: `{<node id>.<path>}` is replaced by the value found in the output of that step. A cell that is only one variable keeps the type
 *   of the value (number, list, object); a variable inside longer text becomes text.
 * - Formula: the language of the Datahub formulas (`packages/formula`) with references `[<node id>.<path>]`. The stored form replaces every
 *   reference by a short key (`{r1}`) and keeps the table key -> (node, path), so a formula keeps working when a step is renamed.
 * Pure functions, no database: the runner (13A-2) and `publish_check` both use them.
 */

/** The output of the steps already run, by node id. */
export type StepData = Record<string, unknown>;

const SEGMENT = /([^.[\]]+)|\[(\d+)\]/g;

/** Reads `a.b[0].c` or `a.b.0.c` from a value. Returns `undefined` when a part is missing. */
export function getPath(value: unknown, path: string): unknown {
  let cur: unknown = value;
  for (const m of path.matchAll(SEGMENT)) {
    if (cur === null || cur === undefined) return undefined;
    const key = m[1] ?? m[2]!;
    if (Array.isArray(cur)) cur = cur[Number(key)];
    else if (typeof cur === "object") cur = (cur as Record<string, unknown>)[key];
    else return undefined;
  }
  return cur;
}

function lookup(data: StepData, nodeId: string, path: string): unknown {
  return Object.prototype.hasOwnProperty.call(data, nodeId) ? getPath(data[nodeId], path) : undefined;
}

const asText = (v: unknown): string => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

export interface TemplateResult {
  value: unknown;
  /** Variables that found nothing (the step is absent or the path is empty), as written. */
  missing: string[];
}

/** Replaces the variables of one text. */
export function resolveTemplate(text: string, data: StepData): TemplateResult {
  const refs = findVariables(text);
  if (refs.length === 0) return { value: text, missing: [] };
  const missing: string[] = [];
  if (refs.length === 1 && refs[0]!.start === 0 && refs[0]!.end === text.length) {
    const v = lookup(data, refs[0]!.nodeId, refs[0]!.path);
    if (v === undefined) missing.push(refs[0]!.raw);
    return { value: v === undefined ? null : v, missing };
  }
  let out = "";
  let at = 0;
  for (const r of refs) {
    out += text.slice(at, r.start);
    const v = lookup(data, r.nodeId, r.path);
    if (v === undefined) missing.push(r.raw);
    out += asText(v);
    at = r.end;
  }
  return { value: out + text.slice(at), missing };
}

/** Replaces the variables in every text of a value (objects and lists are walked). Keys listed in `skip` are left as they are (code, samples). */
export function resolveDeep(value: unknown, data: StepData, skip: ReadonlySet<string> = new Set(), missing: string[] = []): unknown {
  if (typeof value === "string") {
    const r = resolveTemplate(value, data);
    missing.push(...r.missing);
    return r.value;
  }
  if (Array.isArray(value)) return value.map((x) => resolveDeep(x, data, skip, missing));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = skip.has(k) ? v : resolveDeep(v, data, skip, missing);
    return out;
  }
  return value;
}

// ---- formulas ----------------------------------------------------------------------------------------------------------------

export interface FormulaRef {
  nodeId: string;
  path: string;
}
export interface CompiledFormula {
  /** Stored form: references replaced by `{r1}`, `{r2}`... */
  stored: string;
  ast: Node;
  refs: Record<string, FormulaRef>;
}
export type CompileResult = { ok: true; compiled: CompiledFormula } | { ok: false; error: { message: string; start: number; end: number } };

/** Compiles a formula written with `[<node id>.<path>]`. */
export function compileFormula(source: string): CompileResult {
  const refs: Record<string, FormulaRef> = {};
  const alias = new Map<string, string>();
  const r = toStoredFormula(source, (parts) => {
    if (parts.length !== 1) return { error: "Tham chiếu dạng [bước.trường], ví dụ [n2.row.so_tien]." };
    const name = parts[0]!;
    const dot = name.indexOf(".");
    if (dot <= 0 || dot === name.length - 1) return { error: `Tham chiếu [${name}] cần dạng [bước.trường].` };
    let key = alias.get(name);
    if (!key) {
      key = `r${alias.size + 1}`;
      alias.set(name, key);
      refs[key] = { nodeId: name.slice(0, dot), path: name.slice(dot + 1) };
    }
    return { table: null, key };
  });
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, compiled: { stored: r.stored, ast: r.ast, refs } };
}

/** The node ids a formula refers to (empty when it does not parse): for `publish_check`. */
export function formulaNodeIds(source: string): string[] {
  const c = compileFormula(source);
  return c.ok ? [...new Set(Object.values(c.compiled.refs).map((r) => r.nodeId))] : [];
}

/** A JSON value as a formula value: lists stay lists, objects become their JSON text, `undefined` is empty. */
export function toFormulaValue(v: unknown): Value {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
  if (Array.isArray(v)) return v.map(toFormulaValue);
  return JSON.stringify(v);
}

export interface ExprError {
  code: string;
  message: string;
}
export type ExprResult = { ok: true; value: string | number | boolean | null } | { ok: false; error: ExprError };

const evalContext = (c: CompiledFormula, data: StepData, now: Date): EvalContext => ({
  now,
  cell: (key) => {
    const ref = c.refs[key];
    if (!ref) throw err.ref(`Không có tham chiếu ${key}.`);
    return toFormulaValue(lookup(data, ref.nodeId, ref.path));
  },
  range: () => {
    throw err.ref("Công thức của automation không đọc cả cột của bảng.");
  },
  rowInfo: () => ({ id: "", rowNo: 0, createdAt: null, modifiedAt: null }),
});

/** Evaluates a formula (source text or compiled) on the output of the steps. A formula error comes back as a structured error, never thrown. */
export function evaluateFormula(formula: string | CompiledFormula, data: StepData, now: Date = new Date()): ExprResult {
  let c: CompiledFormula;
  if (typeof formula === "string") {
    const r = compileFormula(formula);
    if (!r.ok) return { ok: false, error: { code: "formula_syntax", message: r.error.message } };
    c = r.compiled;
  } else c = formula;
  const v = evaluate(c.ast, evalContext(c, data, now));
  if (v instanceof FError) return { ok: false, error: { code: v.code, message: v.detail ?? v.code } };
  return { ok: true, value: v };
}

/** Checks a formula without data: syntax and references. Returns the message of the first problem, or null. */
export function checkFormula(source: string): string | null {
  if (source.trim() === "" || source.trim() === "=") return "Công thức đang trống.";
  const p = parseFormula(source);
  if (!p.ok) return p.error.message;
  const c = compileFormula(source);
  return c.ok ? null : c.error.message;
}

// ---- values and conditions ---------------------------------------------------------------------------------------------------

/** A cell that is a fixed value (may hold variables) or a formula. */
export interface ValueSpec {
  mode: "fixed" | "formula";
  value?: unknown;
  formula?: string;
}

export function resolveValue(spec: ValueSpec, data: StepData, now?: Date): ExprResult | { ok: true; value: unknown } {
  if (spec.mode === "formula") return evaluateFormula(spec.formula ?? "", data, now);
  return { ok: true, value: resolveDeep(spec.value, data) };
}

export const CONDITION_OPS = ["eq", "neq", "gt", "gte", "lt", "lte", "contains", "not_contains", "starts_with", "ends_with", "empty", "not_empty", "in"] as const;
export type ConditionOp = (typeof CONDITION_OPS)[number];
export interface ConditionRule {
  left: string;
  op: ConditionOp;
  right?: string;
}
export type ConditionSpec = { mode: "rules"; match: "all" | "any"; rules: ConditionRule[] } | { mode: "formula"; formula: string };

const isBlank = (v: unknown): boolean => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
const numeric = (v: unknown): number | null => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

function compare(op: ConditionOp, l: unknown, r: unknown): boolean {
  switch (op) {
    case "empty":
      return isBlank(l);
    case "not_empty":
      return !isBlank(l);
    case "eq":
    case "neq": {
      const ln = numeric(l);
      const rn = numeric(r);
      const same = ln !== null && rn !== null ? ln === rn : asText(l).trim().toLowerCase() === asText(r).trim().toLowerCase();
      return op === "eq" ? same : !same;
    }
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const ln = numeric(l);
      const rn = numeric(r);
      const [a, b] = ln !== null && rn !== null ? [ln, rn] : [asText(l), asText(r)];
      return op === "gt" ? a > b : op === "gte" ? a >= b : op === "lt" ? a < b : a <= b;
    }
    case "contains":
    case "not_contains": {
      const has = Array.isArray(l) ? l.some((x) => asText(x).toLowerCase() === asText(r).toLowerCase()) : asText(l).toLowerCase().includes(asText(r).toLowerCase());
      return op === "contains" ? has : !has;
    }
    case "starts_with":
      return asText(l).toLowerCase().startsWith(asText(r).toLowerCase());
    case "ends_with":
      return asText(l).toLowerCase().endsWith(asText(r).toLowerCase());
    case "in": {
      const list = Array.isArray(r) ? r : asText(r).split(",").map((x) => x.trim());
      return list.some((x) => asText(x).trim().toLowerCase() === asText(l).trim().toLowerCase());
    }
  }
}

/** Decides a condition (a filter or a formula) on the output of the steps. A formula that fails is an error, not "false". */
export function evaluateCondition(spec: ConditionSpec, data: StepData, now?: Date): { ok: true; value: boolean } | { ok: false; error: ExprError } {
  if (spec.mode === "formula") {
    const r = evaluateFormula(spec.formula, data, now);
    if (!r.ok) return r;
    const v = r.value;
    return { ok: true, value: typeof v === "boolean" ? v : typeof v === "number" ? v !== 0 : typeof v === "string" ? ["true", "1", "đúng"].includes(v.trim().toLowerCase()) : false };
  }
  const results = spec.rules.map((rule) => compare(rule.op, resolveTemplate(rule.left, data).value, rule.right === undefined ? undefined : resolveTemplate(rule.right, data).value));
  return { ok: true, value: spec.rules.length === 0 ? true : spec.match === "all" ? results.every(Boolean) : results.some(Boolean) };
}
