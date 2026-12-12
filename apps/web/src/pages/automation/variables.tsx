import { useQueries } from "@tanstack/react-query";
import { Braces, X } from "lucide-react";
import { createContext, useContext, useMemo, useRef, useState } from "react";
import { findVariables, type Flow, type FlowNode } from "@soe/shared";
import { Input, Textarea } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { api, qs } from "@/lib/api";
import { getTable } from "@/lib/datahub/api";
import { cn } from "@/lib/utils";
import { auKeys, type Catalog, type JsonSchema, type OutputField } from "./api";
import { ancestorsOf, defOf } from "./model";

/** What a field of the panel needs to offer variables: the flow, the node being edited and the catalog. */
export interface ScopeValue {
  flow: Flow;
  nodeId: string;
  catalog: Catalog | undefined;
  readOnly?: boolean;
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

interface Lookups {
  columns: Map<string, { key: string; name: string }[]>;
  operations: Map<string, JsonSchema | null>;
}

/** Fills the `dynamic` fields of a node: the columns of its table, the keys of its sample, the output of its operation. */
function expand(fields: OutputField[], config: Record<string, unknown>, look: Lookups): OutputField[] {
  return fields.map((f) => {
    const d = f.dynamic;
    if (!d) return f.children ? { ...f, children: expand(f.children, config, look) } : f;
    const { dynamic: _drop, ...rest } = f;
    void _drop;
    if (d.kind === "table_columns") {
      const t = d.table_id ?? (typeof config.table_id === "string" ? config.table_id : null);
      const cols = t ? (look.columns.get(t) ?? []) : [];
      const isChanges = f.path === "changes";
      return {
        ...rest,
        children: cols.map((c) => (isChanges ? { path: `changes.${c.key}`, label: c.name, type: "json", children: [{ path: `changes.${c.key}.old`, label: "Giá trị cũ", type: "text" }, { path: `changes.${c.key}.new`, label: "Giá trị mới", type: "text" }] } : { path: `${f.path}.${c.key}`, label: c.name, type: "text" })),
      };
    }
    if (d.kind === "json_sample") {
      const sample = d.sample ?? SAMPLE_KEYS.map((k) => parseSample(config[k])).find((x) => x != null);
      return { ...rest, children: fieldsFromSample(sample, `${f.path}.`) };
    }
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
  const cols = useQueries({ queries: tableIds.map((id) => ({ queryKey: ["automation", "columns", id], staleTime: 60_000, queryFn: () => getTable(id).then((t) => t.columns) })) });
  const ops = useQueries({ queries: opNames.map((n) => ({ queryKey: auKeys.operation(n), staleTime: 5 * 60_000, queryFn: () => api<Catalog>("GET", `/automation-node-catalog${qs({ operation: n })}`).then((c) => c.operation_detail ?? null) })) });
  const colSig = cols.map((c) => c.dataUpdatedAt).join();
  const opSig = ops.map((c) => c.dataUpdatedAt).join();
  return useMemo(() => {
    if (!scope) return [];
    const look: Lookups = { columns: new Map(tableIds.map((id, i) => [id, cols[i]?.data ?? []])), operations: new Map(opNames.map((n, i) => [n, ops[i]?.data?.output_schema ?? null])) };
    return nodes.map((node) => {
      const def = defOf(scope.catalog, node.type);
      return { node, title: node.label || def?.label || node.id, fields: expand(def?.output_fields ?? [], node.config, look) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope?.flow, scope?.nodeId, scope?.catalog, colSig, opSig]);
}

const leafLabel = (fields: OutputField[], path: string): string | null => {
  for (const f of fields) {
    if (f.path === path) return f.label;
    const hit = f.children ? leafLabel(f.children, path) : null;
    if (hit) return hit;
  }
  return null;
};

const flat = (fields: OutputField[], needle: string): OutputField[] => fields.flatMap((f) => (f.children?.length ? [f, ...flat(f.children, needle)] : [f])).filter((f) => !needle || (f.label + f.path).toLowerCase().includes(needle));

function FieldRow({ f, onPick, depth }: { f: OutputField; onPick: (path: string) => void; depth: number }) {
  return (
    <button type="button" onClick={() => onPick(f.path)} data-testid="var-field" style={{ paddingLeft: 8 + depth * 14 }} className="flex w-full min-w-0 items-center justify-between gap-2 rounded-md py-1.5 pr-2 text-left text-[13px] hover:bg-primary-soft">
      <span className="truncate">{f.label}</span>
      <span className="shrink-0 text-[11px] text-faint">{f.path.split(".").pop()}</span>
    </button>
  );
}
function FieldTree({ fields, onPick, depth = 0 }: { fields: OutputField[]; onPick: (path: string) => void; depth?: number }) {
  return (
    <>
      {fields.map((f) => (
        <div key={f.path}>
          <FieldRow f={f} onPick={onPick} depth={depth} />
          {f.children?.length ? <FieldTree fields={f.children} onPick={onPick} depth={depth + 1} /> : null}
        </div>
      ))}
    </>
  );
}

/** The "Chèn biến" popover: the steps above the node, each with the fields it hands on. `pick` receives `id` and `path`. */
export function VarPicker({ onPick, label = "Chèn biến" }: { onPick: (nodeId: string, path: string) => void; label?: string }) {
  const scope = useScope();
  const items = useScopeItems(scope);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  if (!scope || scope.readOnly) return null;
  return (
    <Popover
      open={open}
      onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}
      label="Chọn biến"
      width="w-80"
      trigger={
        <button type="button" data-testid="var-insert" className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2 text-xs font-medium text-primary hover:border-primary-border hover:bg-primary-soft">
          <Braces size={13} aria-hidden /> {label}
        </button>
      }
    >
      <div className="flex flex-col gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm bước hoặc trường…" aria-label="Tìm biến" className="!min-h-9 !text-[13px]" />
        {items.length === 0 ? (
          <p className="px-1 py-2 text-xs text-muted-foreground">Chưa có bước nào phía trên để lấy biến.</p>
        ) : (
          <div className="flex max-h-72 flex-col gap-2 overflow-y-auto">
            {items.map((it) => {
              const shown = needle ? flat(it.fields, needle) : it.fields;
              if (needle && shown.length === 0 && !it.title.toLowerCase().includes(needle)) return null;
              return (
                <section key={it.node.id} className="flex flex-col">
                  <h4 className="px-2 pb-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{it.title}</h4>
                  {needle ? shown.map((f) => <FieldRow key={f.path} f={f} depth={0} onPick={(p) => { onPick(it.node.id, p); setOpen(false); }} />) : <FieldTree fields={it.fields} onPick={(p) => { onPick(it.node.id, p); setOpen(false); }} />}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </Popover>
  );
}

/** The chips under a field: each variable of the text with the names of the step and the field instead of the codes. */
export function VarChips({ text, onRemove }: { text: string; onRemove?: (raw: string) => void }) {
  const scope = useScope();
  const items = useScopeItems(scope);
  const refs = findVariables(text);
  if (!refs.length) return null;
  return (
    <div className="flex flex-wrap gap-1" data-testid="var-chips">
      {refs.map((r, i) => {
        const node = scope?.flow.nodes.find((n) => n.id === r.nodeId);
        const it = items.find((x) => x.node.id === r.nodeId);
        const stepName = node ? node.label || defOf(scope?.catalog, node.type)?.label || node.id : r.nodeId;
        const field = it ? leafLabel(it.fields, r.path) : null;
        const known = !!node;
        return (
          <span key={`${r.raw}-${i}`} className={cn("inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]", known ? "border-primary-border bg-primary-soft text-primary" : "border-bad-border bg-bad-bg text-bad")} title={r.raw}>
            <span className="truncate">{stepName} · {field ?? r.path}</span>
            {onRemove && <button type="button" aria-label={`Bỏ biến ${r.raw}`} onClick={() => onRemove(r.raw)} className="shrink-0 opacity-70 hover:opacity-100"><X size={11} aria-hidden /></button>}
          </span>
        );
      })}
    </div>
  );
}

/**
 * A text field that takes variables: the text keeps the code `{id.path}` (formula mode: `[id.path]`); the button puts one at the cursor and the chips
 * under the field show them by name.
 */
export function VarInput({ value, onChange, multiline, mono, placeholder, bracket, noVars, label, rows = 3, onBlur }: { value: string; onChange: (v: string) => void; multiline?: boolean; mono?: boolean; placeholder?: string; bracket?: boolean; noVars?: boolean; label: string; rows?: number; onBlur?: () => void }) {
  const scope = useScope();
  const ref = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const insert = (id: string, path: string) => {
    const code = bracket ? `[${id}.${path}]` : `{${id}.${path}}`;
    const el = ref.current;
    const at = el?.selectionStart ?? value.length;
    const to = el?.selectionEnd ?? at;
    onChange(value.slice(0, at) + code + value.slice(to));
    requestAnimationFrame(() => { el?.focus(); const p = at + code.length; el?.setSelectionRange?.(p, p); });
  };
  const disabled = scope?.readOnly;
  return (
    <div className="flex flex-col gap-1.5">
      {multiline ? (
        <Textarea ref={ref as never} value={value} rows={rows} disabled={disabled} aria-label={label} placeholder={placeholder} onBlur={onBlur} onChange={(e) => onChange(e.target.value)} className={cn("!text-[13px]", mono && "font-mono")} />
      ) : (
        <Input ref={ref as never} value={value} disabled={disabled} aria-label={label} placeholder={placeholder} onBlur={onBlur} onChange={(e) => onChange(e.target.value)} className={cn("!min-h-9 !text-[13px]", mono && "font-mono")} />
      )}
      {!noVars && !disabled && (
        <div className="flex items-start justify-between gap-2">
          {bracket ? <span /> : <VarChips text={value} />}
          <VarPicker onPick={insert} />
        </div>
      )}
    </div>
  );
}
