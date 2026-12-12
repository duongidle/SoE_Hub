import type { Emit } from "./template-sync";
import type { TableSchema } from "./table-schema";
import type { SelectOption, Stored } from "./types";

/**
 * `deal.status.changed` (design module13 5, 11): ONE place says that the Status of a deal changed, whoever wrote it (by hand, import, API, an Automation, the
 * system that sets Won). It is called by `applyRowOps`, the single writer of rows, with what the write did. The column is the one with the role `trang_thai`;
 * the sides of the change are told by the MEANING of the option (open, won, lost...), never by its name. A row created with a status counts as a change from nothing.
 */
export interface StatusChange {
  row_id: string;
  from_option: string | null;
  to_option: string | null;
  from_meaning: string | null;
  to_meaning: string | null;
}

const MAX_EVENTS_PER_WRITE = 5000;

export function statusChangesOf(
  schema: TableSchema,
  created: string[],
  updated: string[],
  loaded: Map<string, { data: Record<string, Stored> }>,
  newData: Map<string, Record<string, Stored>>,
): StatusChange[] {
  const col = schema.alive.find((c) => c.role === "trang_thai" && c.type === "single_select");
  if (!col) return [];
  const options = (col.config.options as SelectOption[] | undefined) ?? [];
  const meaning = (v: unknown): string | null => (typeof v === "string" ? options.find((o) => o.id === v)?.meaning ?? null : null);
  const id = (v: unknown): string | null => (typeof v === "string" ? v : null);
  const out: StatusChange[] = [];
  for (const rowId of [...created, ...updated]) {
    const from = created.includes(rowId) ? null : id(loaded.get(rowId)?.data[col.key]);
    const to = id(newData.get(rowId)?.[col.key]);
    if (from === to) continue;
    out.push({ row_id: rowId, from_option: from, to_option: to, from_meaning: meaning(from), to_meaning: meaning(to) });
    if (out.length >= MAX_EVENTS_PER_WRITE) break;
  }
  return out;
}

export async function emitStatusChanges(emit: Emit, tableId: string, changes: StatusChange[]): Promise<void> {
  for (const c of changes) await emit("deal.status.changed", { aggregateType: "datahub_table", aggregateId: tableId, payload: { table_id: tableId, ...c } });
}
