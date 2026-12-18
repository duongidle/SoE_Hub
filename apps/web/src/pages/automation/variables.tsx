import { useQueries } from "@tanstack/react-query";
import { Braces } from "lucide-react";
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AutomationKind, Flow, FlowNode } from "@soe/shared";
import { Input, Textarea } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { api, qs } from "@/lib/api";
import { cn } from "@/lib/utils";
import { auKeys, auSheet, loadColumns, type Catalog, type SheetColumns, type JsonSchema, type OutputField } from "./api";
import { ancestorsOf, defOf, stepNumbers } from "./model";
import { stepName, varLabel, type Lookups } from "./describe";
import { encodeColumnKey } from "@soe/shared";
import { sheetKey } from "./sheet-model";
import { fieldFits, kindOfColumn, kindOfOutputType, TEXT_KIND, type Want, type ValueKind } from "./field-kinds";

/** What a field of the panel needs to offer variables: the flow, the node being edited and the catalog. */
export interface ScopeValue {
  flow: Flow;
  nodeId: string;
  catalog: Catalog | undefined;
  readOnly?: boolean;
  /** Saves the draft before the person leaves the builder for another page (to connect Google); the page they come back to has the same draft. */
  beforeLeave?: () => Promise<unknown>;
  /** The automation that is open: its kind and (for a tree) the Manager who owns it; the API keys of its HTTP step follow them. */
  automation?: { kind: AutomationKind; treeManagerId: string | null };
  /** Names for the chips (tables, columns, people...). */
  lk: Lookups;
}
export const ScopeContext = createContext<ScopeValue | null>(null);
export const useScope = (): ScopeValue | null => useContext(ScopeContext);

export interface ScopeItem {
  node: FlowNode;
  title: string;
  fields: OutputField[];
}

const SAMPLE_KEYS = ["sample", "response_sample", "output_sample"];
const parseSample = (v: unknown): unknown => {
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};
/** Fields from a sample JSON (what the person pasted): the keys of an object, two levels deep. */
export function fieldsFromSample(sample: unknown, prefix = "", depth = 0): OutputField[] {
  if (!sample || typeof sample !== "object" || Array.isArray(sample) || depth > 2) return [];
  return Object.entries(sample as Record<string, unknown>).map(([k, v]) => {
    const kids = fieldsFromSample(v, `${prefix}${k}.`, depth + 1);
    const type = Array.isArray(v) ? "list" : typeof v === "object" && v ? "json" : typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : "text";
    return { path: `${prefix}${k}`, label: k, type, ...(kids.length ? { children: kids } : {}) };
  });
}
/** Fields from the output schema of an operation (JSON Schema), two levels deep. */
export function fieldsFromSchema(s: JsonSchema | null | undefined, prefix = "", depth = 0): OutputField[] {
  if (!s?.properties || depth > 2) return [];
  return Object.entries(s.properties).map(([k, v]) => {
    const kids = v.type === "object" ? fieldsFromSchema(v, `${prefix}${k}.`, depth + 1) : [];
    return { path: `${prefix}${k}`, label: k, type: v.type === "array" ? "list" : (v.type ?? "json"), ...(kids.length ? { children: kids } : {}) };
  });
}

interface ExpandLookups {
  /** The columns of a sheet tab by `source:tab`, from row 1. */
  sheets: Map<string, string[]>;
  columns: Map<string, { key: string; name: string; type?: string; config?: { options?: { name: string }[] } }[]>;
  operations: Map<string, JsonSchema | null>;
}

/** Fills the `dynamic` fields of a node: the columns of its table, the keys of its sample, the output of its operation. */
function expand(fields: OutputField[], config: Record<string, unknown>, look: ExpandLookups): OutputField[] {
  return fields.map((f) => {
    const d = f.dynamic;
    if (!d) return f.children ? { ...f, children: expand(f.children, config, look) } : f;
    const { dynamic: _drop, ...rest } = f;
    void _drop;
    if (d.kind === "table_columns") {
      const t = d.table_id ?? (typeof config.table_id === "string" ? config.table_id : null);
      const cols = t ? (look.columns.get(t) ?? []) : [];
      const isChanges = f.path === "changes";
      // A column keeps its kind (a select knows its options, a date its calendar): the rules and the boxes that take its value ask for it.
      return {
        ...rest,
        children: cols.map((c) => {
          const kind = kindOfColumn(c);
          return isChanges ? { path: `changes.${c.key}`, label: c.name, type: "json", children: [{ path: `changes.${c.key}.old`, label: "Giá trị cũ", type: "text", kind }, { path: `changes.${c.key}.new`, label: "Giá trị mới", type: "text", kind }] } : { path: `${f.path}.${c.key}`, label: c.name, type: "text", kind };
        }),
      };
    }
    if (d.kind === "json_sample") {
      const sample = d.sample ?? SAMPLE_KEYS.map((k) => parseSample(config[k])).find((x) => x != null);
      return { ...rest, children: fieldsFromSample(sample, `${f.path}.`) };
    }
    if (d.kind === "sheet_columns") {
      const names = look.sheets.get(sheetKey(d.source_id ?? config.source_id, d.sheet_id ?? config.sheet_id)) ?? [];
      // The person sees the name as the sheet has it; the path holds it in a form the variable text can (`encodeColumnKey`).
      return { ...rest, children: names.map((n) => ({ path: `${f.path}.${encodeColumnKey(n)}`, label: n, type: "text" as const })) };
    }
    if (d.kind !== "operation_output") return { ...rest, children: [] };
    const op = d.operation ?? (typeof config.operation === "string" ? config.operation : null);
    return { ...rest, children: op ? fieldsFromSchema(look.operations.get(op), `${f.path}.`) : [] };
  });
}

/** The steps above a node with the fields each one hands on (the columns of a table and the output of an operation are fetched). */
export function useScopeItems(scope: ScopeValue | null): ScopeItem[] {
  // A trigger has nothing above it, but its own condition may use its own fields (publish_check allows it).
  const self = scope?.flow.nodes.find((n) => n.id === scope.nodeId);
  const ids = scope ? (self?.type.startsWith("trigger.") ? [scope.nodeId] : ancestorsOf(scope.flow, scope.nodeId)) : [];
  const nodes = ids.map((id) => scope!.flow.nodes.find((n) => n.id === id)).filter((n): n is FlowNode => !!n);
  const tableIds = [...new Set(nodes.map((n) => (typeof n.config.table_id === "string" ? n.config.table_id : null)).filter((x): x is string => !!x))];
  const opNames = [...new Set(nodes.map((n) => (n.type === "operation.call" && typeof n.config.operation === "string" ? n.config.operation : null)).filter((x): x is string => !!x))];
  const cols = useQueries({ queries: tableIds.map((id) => ({ queryKey: ["automation", "columns", id], staleTime: 60_000, queryFn: () => loadColumns(id) })) });
  const sheetPairs = [...new Map(nodes.filter((n) => typeof n.config.source_id === "string" && typeof n.config.sheet_id === "number").map((n) => [sheetKey(n.config.source_id, n.config.sheet_id), { source: n.config.source_id as string, sheet: n.config.sheet_id as number }] as const)).values()];
  const sheets = useQueries({ queries: sheetPairs.map((p) => ({ queryKey: auSheet.columns(p.source, p.sheet), staleTime: 60_000, retry: false, queryFn: () => api<SheetColumns>("GET", `/automation-sheet-sources/${p.source}/columns${qs({ sheet_id: p.sheet })}`) })) });
  const ops = useQueries({ queries: opNames.map((n) => ({ queryKey: auKeys.operation(n), staleTime: 5 * 60_000, queryFn: () => api<Catalog>("GET", `/automation-node-catalog${qs({ operation: n })}`).then((c) => c.operation_detail ?? null) })) });
  const colSig = cols.map((c) => c.dataUpdatedAt).join();
  const opSig = ops.map((c) => c.dataUpdatedAt).join() + "|" + sheets.map((c) => c.dataUpdatedAt).join();
  return useMemo(() => {
    if (!scope) return [];
    const look: ExpandLookups = { sheets: new Map(sheetPairs.map((p, i) => [sheetKey(p.source, p.sheet), (sheets[i]?.data?.columns ?? []).map((c) => c.name)])), columns: new Map(tableIds.map((id, i) => [id, cols[i]?.data ?? []])), operations: new Map(opNames.map((n, i) => [n, ops[i]?.data?.output_schema ?? null])) };
    const items = nodes.map((node) => {
      const def = defOf(scope.catalog, node.type);
      return { node, title: stepName(node, scope.catalog, scope.lk), fields: expand(def?.output_fields ?? [], node.config, look) };
    });
    // The trigger first (as the flow reads), then the steps nearest to this one.
    return [...items.filter((i) => i.node.type.startsWith("trigger.")), ...items.filter((i) => !i.node.type.startsWith("trigger."))];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope?.flow, scope?.nodeId, scope?.catalog, colSig, opSig]);
}


/** The kind of the value a variable `{step.path}` stands for (text when it is not known): what a rule compares it with is entered by that kind. */
export function kindOfRef(items: ScopeItem[], nodeId: string, path: string): ValueKind {
  const find = (fs: OutputField[]): OutputField | undefined => { for (const f of fs) { if (f.path === path) return f; const k = f.children ? find(f.children) : undefined; if (k) return k; } return undefined; };
  const it = items.find((i) => i.node.id === nodeId);
  const f = it ? find(it.fields) : undefined;
  return f ? (f.kind ?? kindOfOutputType(f.type)) : TEXT_KIND;
}
/** The step and the path of a value that is exactly one variable. */
export const refOf = (value: string): { nodeId: string; path: string } | null => { const m = REF_ONE.exec(value); return m ? { nodeId: m[1]!, path: m[2]! } : null; };
/** The fields that fit what the box wants, flat; a field that fits is not opened (a list is one choice, not its columns). */
const fitting = (fields: OutputField[], want: Want, needle: string): OutputField[] =>
  fields.flatMap((f) => (fieldFits(f, want) ? (!needle || f.label.toLowerCase().includes(needle) ? [f] : []) : f.children?.length ? fitting(f.children, want, needle) : []));

/** Every variable above the node that fits what the box wants (flat), with the step it comes from. */
export function fittingRefs(items: ScopeItem[], want: Want): { nodeId: string; path: string; trigger: boolean }[] {
  return items.flatMap((it) => fitting(it.fields, want, "").map((f) => ({ nodeId: it.node.id, path: f.path, trigger: it.node.type.startsWith("trigger.") })));
}

const flat = (fields: OutputField[], needle: string): OutputField[] => fields.flatMap((f) => (f.children?.length ? [f, ...flat(f.children, needle)] : [f])).filter((f) => !needle || f.label.toLowerCase().includes(needle));

/** The value the sample row gives a field (from the last trial run), and the sentence that says whose it is; null value: the sample has nothing there. */
export interface SampleValues {
  valueOf: (nodeId: string, path: string) => string | null;
  /** True when the last trial run has an output for this step. */
  has: (nodeId: string) => boolean;
  note: string;
}
export const SampleContext = createContext<SampleValues | null>(null);

function FieldRow({ f, onPick, depth, nodeId, sample }: { f: OutputField; onPick: (path: string) => void; depth: number; nodeId: string; sample: SampleValues | null }) {
  const shown = sample && !f.children?.length ? sample.valueOf(nodeId, f.path) : null;
  return (
    <button type="button" onClick={() => onPick(f.path)} data-testid="var-field" style={{ paddingLeft: 8 + depth * 14 }} className="flex w-full min-w-0 items-center gap-2 rounded-md py-1.5 pr-2 text-left text-sm hover:bg-primary-soft">
      <span className="truncate">{f.label}</span>
      {sample && !f.children?.length && <span data-testid="var-sample" className={cn("ml-auto max-w-[45%] shrink-0 truncate text-right text-xs", shown === null ? "italic text-faint" : "text-muted-foreground")}>{shown ?? "trống"}</span>}
    </button>
  );
}
function FieldTree({ fields, onPick, nodeId, sample, depth = 0 }: { fields: OutputField[]; onPick: (path: string) => void; nodeId: string; sample: SampleValues | null; depth?: number }) {
  return (
    <>
      {fields.map((f) => (
        <div key={f.path}>
          <FieldRow f={f} onPick={onPick} depth={depth} nodeId={nodeId} sample={sample} />
          {f.children?.length ? <FieldTree fields={f.children} onPick={onPick} nodeId={nodeId} sample={sample} depth={depth + 1} /> : null}
        </div>
      ))}
    </>
  );
}

/** The "{ } Chèn dữ liệu" link: a list of the steps above the node, each with the fields it hands on, with a search box; with a sample row chosen, each field shows its value. */
export function VarPicker({ onPick, variant = "icon", value, invalid, want }: { onPick: (nodeId: string, path: string) => void; variant?: "icon" | "field" | "link"; value?: string; invalid?: boolean; /** Offer only the data that fits (a list, a date, an id); "Hiện tất cả" opens the rest. */ want?: Want }) {
  const scope = useScope();
  const items = useScopeItems(scope);
  const sample = useContext(SampleContext);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const trig = useRef<HTMLSpanElement>(null);
  const needle = q.trim().toLowerCase();
  const narrow = !!want && !all;
  const numbers = useMemo(() => (scope ? stepNumbers(scope.flow, scope.catalog) : new Map<string, number>()), [scope?.flow, scope?.catalog]); // eslint-disable-line react-hooks/exhaustive-deps
  const ref1 = value ? REF_ONE.exec(value) : null;
  const pickedLabel = ref1 && scope ? varLabel(scope.flow, scope.lk, ref1[1]!, ref1[2]!) : null;
  if (!scope || scope.readOnly) return variant === "field" ? <span className="flex min-h-9 w-full items-center rounded-[9px] border border-border bg-muted px-3 text-sm text-muted-foreground">{pickedLabel?.s ?? value ?? ""}</span> : null;
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) { setQ(""); setAll(false); }
      }}
      label="Chọn dữ liệu"
      width="w-80"
      align={variant === "icon" || variant === "link" ? "end" : "start"}
      trigger={
        // A span, not a button: the field sits inside a <label>, and a click anywhere in a label is passed to its first button (it would open this list by itself).
        variant === "icon" ? (
          <span ref={trig} role="button" tabIndex={0} onMouseDown={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} data-testid="var-insert" aria-label="Chèn dữ liệu" title="Chèn dữ liệu" className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-faint hover:bg-primary-soft hover:text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary">
            <Braces size={15} aria-hidden />
          </span>
        ) : variant === "link" ? (
          <span ref={trig} role="button" tabIndex={0} onMouseDown={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} data-testid="var-change" className="cursor-pointer text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:underline">Đổi</span>
        ) : (
          <span ref={trig} role="button" tabIndex={0} onMouseDown={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} data-testid="var-pick-field" aria-label="Chọn dữ liệu" className={cn("flex min-h-9 w-full cursor-pointer items-center gap-1 rounded-[9px] border bg-card px-3 text-sm hover:border-primary-border focus-visible:outline-none focus-visible:border-primary", invalid ? "border-bad" : "border-border")}>
            {pickedLabel ? <span className="max-w-full truncate rounded-full border border-primary-border bg-primary-soft px-2 text-xs leading-[18px] text-primary" title={pickedLabel.s} data-testid="var-chip">{pickedLabel.field}</span> : value ? <span className="truncate">{value}</span> : <span className="text-faint">Chọn dữ liệu</span>}
          </span>
        )
      }
    >
      <div className="flex flex-col gap-2">
        <div className="relative">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm trường" aria-label="Tìm dữ liệu" className="!min-h-9 !pr-12 !text-sm" />
          <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-faint">Esc</span>
        </div>
        {items.length === 0 ? (
          <p className="px-1 py-2 text-xs text-muted-foreground">Chưa có bước nào phía trên để lấy dữ liệu.</p>
        ) : (
          <div className="flex max-h-72 flex-col gap-2 overflow-y-auto">
            {narrow && items.every((it) => fitting(it.fields, want!, needle).length === 0) && <p className="px-1 py-2 text-xs text-muted-foreground" data-testid="var-none-fit">Chưa có dữ liệu phù hợp ở các bước phía trên.</p>}
            {items.map((it) => {
              const shown = narrow ? fitting(it.fields, want!, needle) : needle ? flat(it.fields, needle) : it.fields;
              if (narrow && shown.length === 0) return null;
              if (needle && shown.length === 0 && !it.title.toLowerCase().includes(needle)) return null;
              const isTrigger = it.node.type.startsWith("trigger.");
              const pick = (p: string) => { onPick(it.node.id, p); setOpen(false); };
              return (
                <section key={it.node.id} className="flex flex-col">
                  <h4 className="flex items-center gap-1.5 px-2 pb-0.5 text-xs font-medium text-muted-foreground">
                    <span className="inline-flex h-4 min-w-4 items-center justify-center rounded bg-muted px-1 text-xs font-medium text-muted-foreground">{isTrigger ? "KHI" : numbers.get(it.node.id)}</span>
                    <span className="truncate text-foreground">{it.title}</span>
                    {sample && !sample.has(it.node.id) && <span className="ml-auto shrink-0 font-normal text-faint">không có dữ liệu</span>}
                  </h4>
                  {shown.length === 0 ? <p className="px-2 pb-1 text-xs text-faint">Bước này chưa có trường nào để chọn.</p> : needle || narrow ? shown.map((f) => <FieldRow key={f.path} f={f} depth={0} nodeId={it.node.id} sample={sample} onPick={pick} />) : <FieldTree fields={it.fields} nodeId={it.node.id} sample={sample} onPick={pick} />}
                </section>
              );
            })}
          </div>
        )}
        {want && items.length > 0 && <button type="button" onClick={() => setAll((a) => !a)} data-testid="var-all" className="self-start px-1 text-xs font-medium text-primary hover:underline">{all ? "Chỉ hiện dữ liệu phù hợp" : "Hiện tất cả dữ liệu"}</button>}
        {sample && <p className="border-t border-border-soft px-1 pt-2 text-xs text-muted-foreground" data-testid="var-sample-note">{sample.note}</p>}
      </div>
    </Popover>
  );
}

// ---- the text field with chips inside ---------------------------------------------------------------------------------------------------

const ZW = String.fromCharCode(0x200b);
const CHIP_CLS = "mx-0.5 inline-flex max-w-[16rem] select-none items-center truncate rounded-full border border-primary-border bg-primary-soft px-2 align-baseline text-xs leading-[18px] text-primary";
const BAD_CHIP_CLS = "mx-0.5 inline-flex max-w-[16rem] select-none items-center truncate rounded-full border border-bad-border bg-bad-bg px-2 align-baseline text-xs leading-[18px] text-bad";
const REF_ONE = /^\{([A-Za-z][A-Za-z0-9_-]{0,31})\.([A-Za-z0-9_.[\]-]+)\}$/;
const REF_RE = /\{([A-Za-z][A-Za-z0-9_-]{0,31})\.([A-Za-z0-9_.[\]-]+)\}/g;
const REF_BRACKET_RE = /\[([A-Za-z][A-Za-z0-9_-]{0,31})\.([A-Za-z0-9_.[\]-]+)\]/g;

function serialize(root: Node): string {
  let out = "";
  root.childNodes.forEach((n) => {
    if (n.nodeType === Node.TEXT_NODE) out += (n.textContent ?? "").split(ZW).join("");
    else if (n instanceof HTMLElement) {
      if (n.dataset.raw) out += n.dataset.raw;
      else if (n.tagName === "BR") out += "\n";
      else out += serialize(n);
    }
  });
  return out;
}

/**
 * A text field whose variables are chips ("Có dòng mới › Vốn"), not codes: the value stays the plain text with {id.path} (or [id.path] for a
 * formula); the chips are drawn over it. The `{ }` button at the corner puts a chip at the cursor.
 */
export function VarInput({ value, onChange, multiline, mono, placeholder, bracket, noVars, label, rows = 3, onBlur, invalid, want, counts }: { counts?: boolean; want?: Want; invalid?: boolean; value: string; onChange: (v: string) => void; multiline?: boolean; mono?: boolean; placeholder?: string; bracket?: boolean; noVars?: boolean; label: string; rows?: number; onBlur?: () => void }) {
  const scope = useScope();
  const disabled = !!scope?.readOnly;
  if (noVars) {
    return multiline
      ? <Textarea value={value} rows={rows} disabled={disabled} aria-label={label} placeholder={placeholder} onBlur={onBlur} onChange={(e) => onChange(e.target.value)} className={cn("!text-sm", mono && "font-mono")} />
      : <Input value={value} disabled={disabled} aria-label={label} placeholder={placeholder} onBlur={onBlur} onChange={(e) => onChange(e.target.value)} className={cn("!min-h-9 !text-sm", mono && "font-mono")} />;
  }
  return <ChipField value={value} onChange={onChange} multiline={multiline} placeholder={placeholder} bracket={bracket} label={label} rows={rows} onBlur={onBlur} invalid={invalid} want={want} counts={counts} />;
}

/** The one made-up variable of a grouped notice: written `{count}`, shown as a chip. */
const COUNT_RAW = "{count}";
const COUNT_LABEL = "Số thông báo";

function ChipField({ value, onChange, multiline, placeholder, bracket, label, rows, onBlur, invalid, want, counts }: { counts?: boolean; want?: Want; invalid?: boolean; value: string; onChange: (v: string) => void; multiline?: boolean; placeholder?: string; bracket?: boolean; label: string; rows: number; onBlur?: () => void }) {
  const scope = useScope();
  const items = useScopeItems(scope);
  const ref = useRef<HTMLDivElement>(null);
  const saved = useRef<Range | null>(null);
  const disabled = !!scope?.readOnly;
  const labelOf = (nodeId: string, path: string) => (scope ? varLabel(scope.flow, scope.lk, nodeId, path) : { s: path, bad: false });
  const mkChip = (raw: string, nodeId: string, path: string): HTMLElement => {
    const l = labelOf(nodeId, path);
    const el = document.createElement("span");
    el.contentEditable = "false";
    el.dataset.raw = raw;
    el.dataset.node = nodeId;
    el.dataset.path = path;
    el.setAttribute("data-testid", "var-chip");
    el.className = l.bad ? BAD_CHIP_CLS : CHIP_CLS;
    el.title = l.s;
    el.textContent = l.s;
    return el;
  };
  const mkCount = (): HTMLElement => {
    const el = document.createElement("span");
    el.contentEditable = "false";
    el.dataset.raw = COUNT_RAW;
    el.dataset.special = "count";
    el.setAttribute("data-testid", "var-chip");
    el.className = CHIP_CLS;
    el.textContent = COUNT_LABEL;
    return el;
  };
  const build = (el: HTMLElement) => {
    el.textContent = "";
    const re = new RegExp(counts ? `${REF_RE.source}|\\{count\\}` : (bracket ? REF_BRACKET_RE : REF_RE).source, "g");
    let at = 0;
    for (let m = re.exec(value); m; m = re.exec(value)) {
      if (m.index > at) el.append(document.createTextNode(value.slice(at, m.index)));
      el.append(m[0] === COUNT_RAW ? mkCount() : mkChip(m[0], m[1]!, m[2]!));
      at = m.index + m[0].length;
    }
    if (at < value.length) el.append(document.createTextNode(value.slice(at)));
    if (el.lastChild && el.lastChild.nodeType !== Node.TEXT_NODE) el.append(document.createTextNode(ZW));
  };
  const itemsKey = items.map((i) => i.fields.length).join() + (scope?.lk.table("x") ?? "");
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (serialize(el) !== value) build(el);
    else el.querySelectorAll<HTMLElement>("[data-raw]").forEach((c) => { if (c.dataset.special) return; const l = labelOf(c.dataset.node!, c.dataset.path!); if (c.textContent !== l.s) c.textContent = l.s; c.className = l.bad ? BAD_CHIP_CLS : CHIP_CLS; });
    el.dataset.empty = value === "" ? "true" : "false";
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, itemsKey, scope?.flow]);
  const remember = () => {
    const s = window.getSelection();
    if (s && s.rangeCount && ref.current?.contains(s.anchorNode)) saved.current = s.getRangeAt(0).cloneRange();
  };
  const insert = (nodeId: string, path: string) => {
    const el = ref.current;
    if (!el) return;
    const raw = bracket ? `[${nodeId}.${path}]` : `{${nodeId}.${path}}`;
    el.focus();
    const sel = window.getSelection();
    let r = saved.current && el.contains(saved.current.startContainer) ? saved.current : null;
    if (!r) { r = document.createRange(); r.selectNodeContents(el); r.collapse(false); }
    r.deleteContents();
    const chip = mkChip(raw, nodeId, path);
    r.insertNode(chip);
    const after = document.createTextNode(ZW);
    chip.after(after);
    r.setStart(after, 1);
    r.collapse(true);
    sel?.removeAllRanges();
    sel?.addRange(r);
    saved.current = r.cloneRange();
    onChange(serialize(el));
  };
  return (
    <div className={cn("relative [&>[role=textbox]]:pr-9", invalid && "[&>[role=textbox]]:!border-bad")}>
      <div
        ref={ref}
        role="textbox"
        aria-multiline={!!multiline}
        aria-label={label}
        aria-disabled={disabled}
        data-testid="var-field-input"
        data-placeholder={placeholder}
        contentEditable={disabled ? false : "plaintext-only"}
        suppressContentEditableWarning
        spellCheck={false}
        style={multiline ? { minHeight: `${Math.max(2, rows) * 1.45 + 0.9}rem` } : undefined}
        onInput={(e) => onChange(serialize(e.currentTarget))}
        onKeyUp={remember}
        onMouseUp={remember}
        onBlur={() => { remember(); onBlur?.(); }}
        onKeyDown={(e) => { if (e.key === "Enter" && !multiline) e.preventDefault(); }}
        onPaste={(e) => { e.preventDefault(); const txt = e.clipboardData.getData("text/plain"); document.execCommand("insertText", false, multiline ? txt : txt.replace(/\s*\n\s*/g, " ")); }}
        className={cn("w-full whitespace-pre-wrap rounded-[9px] border border-border bg-card px-3 py-[7px] text-sm leading-[1.45] outline-none transition-colors [overflow-wrap:anywhere] hover:border-primary-border focus:border-primary data-[empty=true]:before:pointer-events-none data-[empty=true]:before:text-faint data-[empty=true]:before:content-[attr(data-placeholder)]", !multiline && "min-h-9", disabled && "bg-muted text-muted-foreground")}
      />
      {!disabled && <div className="absolute right-1 top-1"><VarPicker onPick={insert} variant="icon" want={want} /></div>}
    </div>
  );
}
