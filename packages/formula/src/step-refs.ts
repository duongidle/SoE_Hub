import { toStoredFormula } from "./refs";
import type { Node } from "./ast";

/** Formulas of an automation refer to the output of a step as `[<node id>.<path>]`: one compiler, used by the server (runner, publish check) and by the builder. */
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
