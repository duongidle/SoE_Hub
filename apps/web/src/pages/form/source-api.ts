// Questions the source editor asks the server: the tables and columns of the owner, the internal APIs of the list. Only the owner of the form gets answers
// (the tables are the owner's); a co-organiser sees the fields of a source without their types.
import { useQuery, useQueries } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { FormConfig, SourceDef } from "./model";
import { useOwnerKnown } from "./role";
import { sourcesOf } from "./source-model";

export interface SrcTables { datahub_id: string; datahub_name: string; tables: { id: string; name: string }[] }
export interface SrcColumn {
  key: string; name: string; type: string; usable: boolean; reason: string | null; field_type: string | null; fixed_ops: string[];
  param_ops: Record<string, string[]>; options: { id: string; name: string; color: string | null }[];
}
export interface SrcApi {
  operation: string; label: string; description: string; enabled: boolean;
  params: { name: string; label: string; type: "text" | "enum" | "id"; values: string[] | null; required: boolean; description: string }[];
  fields: { path: string; label: string; type: string }[];
}
const KEYS = { tables: ["form-src-tables"] as const, columns: (t: string) => ["form-src-columns", t] as const, apis: ["form-src-apis"] as const };

export function useSourceTables(enabled = true) {
  const owner = useOwnerKnown();
  return useQuery({ queryKey: KEYS.tables, queryFn: () => api<SrcTables[]>("GET", "/forms/source-tables"), enabled: enabled && owner, staleTime: 30_000, retry: false });
}
export function useSourceColumns(tableId: string | null | undefined, enabled = true) {
  const owner = useOwnerKnown();
  return useQuery({ queryKey: KEYS.columns(tableId ?? ""), queryFn: () => api<{ table_id: string; columns: SrcColumn[] }>("GET", "/forms/source-columns?table_id=" + tableId), enabled: enabled && owner && !!tableId, staleTime: 30_000, retry: false });
}
export function useInternalApis(enabled = true) {
  const owner = useOwnerKnown();
  return useQuery({ queryKey: KEYS.apis, queryFn: () => api<SrcApi[]>("GET", "/forms/source-apis"), enabled: enabled && owner, staleTime: 60_000, retry: false });
}

const COMPUTED = new Set(["formula", "lookup", "rollup"]);
/** The type of every field of every source of the form, "sourceId:key" -> type. A field whose type is not known (a co-organiser, a table that is gone) is plain text. */
export function useFieldTypes(cfg: FormConfig, isOwner?: boolean): Map<string, string> {
  const sources = sourcesOf(cfg);
  const ctxOwner = useOwnerKnown();
  const owner = isOwner ?? ctxOwner; // the editor itself sits above the provider of the role: it passes the role it knows
  const tables = [...new Set(sources.map((s) => s.table_id).filter((t): t is string => !!t))];
  const cols = useQueries({ queries: tables.map((t) => ({ queryKey: KEYS.columns(t), queryFn: () => api<{ table_id: string; columns: SrcColumn[] }>("GET", "/forms/source-columns?table_id=" + t), enabled: owner, staleTime: 30_000, retry: false })) });
  const apis = useInternalApis(owner && sources.some((s) => s.kind === "internal"));
  const out = new Map<string, string>();
  for (const s of sources) {
    for (const f of s.fields) {
      let type = "text";
      if (s.kind === "datahub") {
        const col = cols[tables.indexOf(s.table_id ?? "")]?.data?.columns.find((c) => c.key === f.column_id);
        if (col) type = COMPUTED.has(col.type) ? col.field_type ?? "text" : col.type;
      } else if (s.kind === "external") type = f.type ?? "text";
      else type = apis.data?.find((a) => a.operation === s.operation)?.fields.find((x) => x.path === f.path)?.type ?? "text";
      out.set(s.id + ":" + f.key, type);
    }
  }
  return out;
}
export const fieldType = (types: Map<string, string>, s: SourceDef, key: string): string => types.get(s.id + ":" + key) ?? "text";
export const KEY_OF = KEYS;
