import { compileFormula, FUNCTION_CATALOG, validateCalls } from "@soe/formula";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { FormulaBox, type FormulaBoxHandle } from "@/components/formula-box";
import { nameKey } from "@/lib/datahub/cells";
import { openBracket, suggest, type FormulaIssue, type FormulaScope, type Suggestion } from "@/lib/datahub/formula-assist";
import type { OutputField } from "./api";
import { SampleContext, useScope, useScopeItems, VarPicker } from "./variables";
import { useContext } from "react";

/** One thing a formula can read: a field of a step above, written `[Tên bước.Trường]` on screen and `[<node id>.<path>]` in the draft. */
interface Ref {
  display: string;
  raw: string;
  group: string;
  label: string;
  nodeId: string;
  path: string;
}

const NO_SCOPE: FormulaScope = { current: { id: "", name: "", columns: [] }, datahub: { id: "", name: "", tables: [] }, others: [] };
const RAW_REF = /\[([A-Za-z][A-Za-z0-9_-]{0,31})\.([A-Za-z0-9_.[\]-]+)\]/g;
const ANY_REF = /\[([^[\]]+)\]/g;

function flat(fields: OutputField[], title: string, nodeId: string, labels: string[], out: Ref[]): void {
  for (const f of fields) {
    // A bracket in a column name would end the reference early: it is shown as a parenthesis.
    const ls = [...labels, f.label.replace(/\[/g, "(").replace(/\]/g, ")")];
    out.push({ display: `${title}.${ls.join(".")}`, raw: `${nodeId}.${f.path}`, group: title, label: ls.join("."), nodeId, path: f.path });
    if (f.children?.length) flat(f.children, title, nodeId, ls, out);
  }
}

/** Is the offset inside a "text" of the formula (a bracket there is not a reference)? */
const inString = (text: string, at: number): boolean => {
  let s = false;
  for (let i = 0; i < at; i++) if (text[i] === '"') s = !s;
  return s;
};

/** Problems of a formula written with step names: syntax and calls (the compiler of `packages/formula`), then references that match no field above. */
export function formulaIssues(text: string, known: Set<string>): FormulaIssue[] {
  if (text.trim() === "") return [];
  const c = compileFormula(text);
  if (!c.ok) return [{ message: c.error.message, start: c.error.start, end: c.error.end }];
  const out: FormulaIssue[] = validateCalls(c.compiled.ast).map((i) => ({ message: i.message, start: i.start, end: i.end }));
  for (const m of text.matchAll(ANY_REF)) {
    if (inString(text, m.index!) || known.has(nameKey(m[1]!))) continue;
    out.push({ message: `Không tìm thấy "${m[1]}" ở các bước phía trên. Gõ [ để chọn dữ liệu.`, start: m.index!, end: m.index! + m[0].length });
  }
  return out;
}

const useDebounced = <T,>(value: T, ms: number): T => {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
};

/**
 * The formula box of an automation: the box of the Datahub (functions, syntax, underlined problems) with the fields of the steps above as the
 * names to suggest ("[Có dòng mới.Vốn]", with the sample value beside it). The draft keeps `[<node id>.<path>]`, so a renamed step keeps working
 * (the server stores it as keys, `compileFormula`); only the screen shows names.
 */
export function FormulaInput({ value, onChange, label, placeholder, invalid }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; invalid?: boolean }) {
  const scope = useScope();
  const items = useScopeItems(scope);
  const sample = useContext(SampleContext);
  const id = useId();
  const box = useRef<FormulaBoxHandle>(null);
  const refs = useMemo(() => {
    const out: Ref[] = [];
    // Two steps with the same name would give the same text: the later one gets its place in the flow.
    const seen = new Map<string, number>();
    for (const it of items) seen.set(it.title, (seen.get(it.title) ?? 0) + 1);
    const used = new Map<string, number>();
    for (const it of items) {
      const n = (used.get(it.title) ?? 0) + 1;
      used.set(it.title, n);
      flat(it.fields, (seen.get(it.title) ?? 0) > 1 ? `${it.title} (${n})` : it.title, it.node.id, [], out);
    }
    return out;
  }, [items]);
  const byDisplay = useMemo(() => new Map(refs.map((r) => [nameKey(r.display), r])), [refs]);
  const byRaw = useMemo(() => new Map(refs.map((r) => [r.raw, r])), [refs]);
  const toDisplay = (stored: string) => stored.replace(RAW_REF, (m, n: string, p: string) => (byRaw.has(`${n}.${p}`) ? `[${byRaw.get(`${n}.${p}`)!.display}]` : m));
  const toStored = (shown: string) => shown.replace(ANY_REF, (m, inner: string) => (byDisplay.has(nameKey(inner)) ? `[${byDisplay.get(nameKey(inner))!.raw}]` : m));
  const shown = toDisplay(value);

  const suggestAt = useCallback(
    (text: string, caret: number) => {
      const br = openBracket(text, caret);
      if (br) {
        const typed = nameKey(text.slice(br.start + 1, caret));
        const hits = refs.filter((r) => typed === "" || nameKey(r.display).includes(typed));
        const ranked = [...hits.filter((r) => typed && nameKey(r.label).startsWith(typed)), ...hits.filter((r) => !(typed && nameKey(r.label).startsWith(typed)))].slice(0, 40);
        if (!ranked.length) return null;
        const to = text[caret] === "]" ? caret + 1 : caret;
        const items: Suggestion[] = ranked.map((r) => ({ kind: "column", label: r.label, group: r.group, detail: sample?.valueOf(r.nodeId, r.path) ?? undefined, insert: `${r.display}]` }));
        return { from: br.start + 1, to, items };
      }
      return suggest(text, caret, NO_SCOPE, FUNCTION_CATALOG);
    },
    [refs, sample],
  );

  const debounced = useDebounced(shown, 450);
  const known = useMemo(() => new Set(refs.map((r) => nameKey(r.display))), [refs]);
  const issues = useMemo(() => (debounced === shown ? formulaIssues(shown, known) : []), [debounced, shown, known]);
  const ro = !!scope?.readOnly;

  return (
    <FormulaBox
      ref={box}
      id={id}
      label={label}
      value={shown}
      onChange={(t) => onChange(toStored(t))}
      fns={FUNCTION_CATALOG}
      suggest={suggestAt}
      issues={issues}
      invalid={invalid}
      readOnly={ro}
      minHeight="min-h-16"
      placeholder={placeholder ?? "IF([Có dòng mới.Vốn] > 500000000, 1, 0)"}
      help="Gõ [ để chọn dữ liệu của các bước phía trên, gõ tên hàm để xem gợi ý."
      corner={<VarPicker variant="icon" onPick={(n, p) => box.current?.insert(`[${byRaw.get(`${n}.${p}`)?.display ?? `${n}.${p}`}]`)} />}
    />
  );
}
