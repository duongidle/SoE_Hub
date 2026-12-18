import { sql } from "drizzle-orm";
import { AppError } from "@soe/shared";
import { EISENHOWER_CELLS, buildEisenhower, buildEisenhowerRowIds, shapeEisenhower, type Eisenhower, type EisenhowerCell, type EisenhowerCellView, type EisenhowerItem, type QueryOverrides } from "@soe/metrics";
import { loadTableAccess } from "../datahub/access";
import { listRows } from "../datahub/rows-read";
import { TableSchema } from "../datahub/table-schema";
import { WORKHUB_TABLE_ID } from "../workspace/metric-source";
import { resolveSource, type Ctx, type ResolvedSource } from "./context";
import { diagnoseJoins, planFull, type MetricAnswer, type MetricSpec, type RowIds } from "./engine";
import { runSql } from "./runner";

/**
 * The Eisenhower matrix (design module3 7.1). The four numbers (and the sum of a column, and the rows with missing data) come from ONE grouped
 * statement run with the OWNER's rights (`cctx`), like every number of a dashboard. The first rows of each cell come from a second statement run
 * with the READER's rights (`vctx`): their rows, and only columns they can read (a column hidden from them is missing from their source, so the
 * statement fails to build and the cell shows its number only). A Guest (`vctx` null), a reader without the source table, or without a column
 * of the matrix, gets numbers only. Nothing the reader's list holds comes from the owner's answer.
 */

const PER_CELL = 20;
const WORKHUB_NAME = "Tên việc";
const TEXT_TYPES = new Set(["text", "long_text", "email", "phone", "url"]);

/** The Workhub source names its rows by the task name (no `name_field` needed). */
const withName = (rs: ResolvedSource, e: Eisenhower): Eisenhower => (rs.base.id === WORKHUB_TABLE_ID && !e.name_field ? { ...e, name_field: WORKHUB_NAME } : e);

export type ListReason = "guest" | "no_access" | "no_column";

export interface EisenhowerAnswer {
  view: Record<string, unknown>;
  ms: number;
  diagnostics: MetricAnswer["diagnostics"];
}

const isCellKey = (v: unknown): v is EisenhowerCell => typeof v === "string" && (EISENHOWER_CELLS as readonly string[]).includes(v);
export const eisenhowerCell = (v: unknown): EisenhowerCell => {
  if (!isCellKey(v)) throw new AppError("validation_error", "Ô của ma trận Eisenhower là q1, q2, q3 hoặc q4.", { reason: "bad_group" });
  return v;
};

/** The first rows of each cell the reader may see; `reason` says why there are none. */
async function readerItems(vctx: Ctx | null, def: { source?: unknown }, spec: MetricSpec, ov: QueryOverrides, e: Eisenhower, datahubId: string, now: Date): Promise<{ items: Map<string, EisenhowerItem[]> | null; reason: ListReason | null; ms: number; source: { table_id: string; deal: boolean } | null }> {
  if (!vctx) return { items: null, reason: "guest", ms: 0, source: null };
  try {
    const rs = await resolveSource(vctx, def.source as never, datahubId);
    const { plan, tables } = await planFull(vctx, rs, spec, ov, now, 1);
    const workhub = rs.base.id === WORKHUB_TABLE_ID;
    const q = buildEisenhower(plan, withName(rs, e), { perCell: PER_CELL, names: workhub });
    const res = await runSql(vctx, q.rows, tables);
    const rows = res.rows as { id: string; q: string; d: string | null; nm: string | null }[];
    let names = new Map<string, string | null>(rows.map((r) => [r.id, r.nm]));
    let source: { table_id: string; deal: boolean } | null = null;
    if (!workhub && rows.length) {
      const access = await loadTableAccess(vctx, rs.base.id);
      const hub = (await vctx.db.execute(sql`/*scope:system*/ SELECT system_key FROM dh_datahubs WHERE id = ${access.table.datahubId}::uuid`)).rows[0] as { system_key: string | null } | undefined;
      source = { table_id: access.table.id, deal: hub?.system_key === "deal" };
      const schema = await TableSchema.load(vctx.db, access);
      const col = e.name_field ? schema.tryResolve(e.name_field) : (schema.alive.find((c) => TEXT_TYPES.has(c.type)) ?? schema.alive[0]);
      if (!col) return { items: null, reason: "no_column", ms: res.ms, source: null };
      const ids = rows.map((r) => r.id);
      const page = await listRows(vctx.db, access, schema, { filter: { field: "_id", op: "in", value: ids }, labels: true, limit: ids.length });
      names = new Map(page.items.map((it) => [it.id as string, labelOf(it.data[col.key])]));
    }
    const items = new Map<string, EisenhowerItem[]>(EISENHOWER_CELLS.map((k) => [k, []]));
    for (const r of rows) items.get(r.q)?.push({ id: r.id, name: names.get(r.id) ?? null, date: r.d });
    return { items, reason: null, ms: res.ms, source };
  } catch (err) {
    if (err instanceof AppError) {
      if (err.code === "not_found" || err.code === "forbidden") return { items: null, reason: "no_access", ms: 0, source: null };
      if (err.code === "validation_error" || err.code === "invalid_filter") return { items: null, reason: "no_column", ms: 0, source: null };
    }
    throw err;
  }
}

const labelOf = (v: unknown): string | null => {
  if (v === null || v === undefined || v === "") return null;
  if (Array.isArray(v)) return v.map((x) => labelOf(x) ?? "").filter(Boolean).join(", ") || null;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return labelOf(o.name ?? o.label ?? o.full_name ?? null);
  }
  return String(v);
};

export async function runEisenhower(cctx: Ctx, vctx: Ctx | null, def: { source?: unknown }, spec: MetricSpec, ov: QueryOverrides, e: Eisenhower, datahubId: string, now: Date): Promise<EisenhowerAnswer> {
  const rs = await resolveSource(cctx, def.source as never, datahubId);
  const { plan, tables, skipped } = await planFull(cctx, rs, spec, ov, now, 1);
  const q = buildEisenhower(plan, withName(rs, e), { perCell: PER_CELL, names: false });
  const joins = await diagnoseJoins(cctx, rs);
  const counts = await runSql(cctx, q.counts, tables);
  const shaped = shapeEisenhower(counts.rows as never, !!e.total_field);
  const list = await readerItems(vctx, def, spec, ov, e, datahubId, now);
  const cells: EisenhowerCellView[] = shaped.cells.map((c) => ({ ...c, items: list.items ? (list.items.get(c.key) ?? []) : null }));
  return {
    view: { kind: "eisenhower", cells, rows: shaped.rows, missing: shaped.missing, dated: q.dated, days: e.urgent.kind === "date" ? e.urgent.days : null, has_total: !!e.total_field, list_reason: list.reason, source: list.source, workhub: rs.base.id === WORKHUB_TABLE_ID },
    ms: counts.ms + list.ms,
    diagnostics: { range: q.range, joins, ...(skipped.length ? { skipped_filters: skipped } : {}) },
  };
}

/** Ids of the rows of one cell, in the reader's own scope (the rows behind a number). */
export async function runEisenhowerRowIds(ctx: Ctx, rs: ResolvedSource, spec: MetricSpec, ov: QueryOverrides, e: Eisenhower, cell: EisenhowerCell, limit: number, offset: number, now: Date = new Date()): Promise<RowIds> {
  const { plan, tables } = await planFull(ctx, rs, spec, ov, now, 1);
  const r = await runSql(ctx, buildEisenhowerRowIds(plan, e, cell, limit, offset), tables);
  const rows = r.rows as { id: string; row_no: number; total: number }[];
  return { items: rows.map((x) => ({ id: x.id, row_no: Number(x.row_no) })), total: rows[0]?.total ?? (offset > 0 ? -1 : 0) };
}

/** Builds the statements without running them: a column that does not exist, or of the wrong type, is an error now (when the chart is saved). */
export async function validateEisenhower(ctx: Ctx, datahubId: string, def: { source?: unknown }, spec: MetricSpec, e: Eisenhower, now: Date = new Date()): Promise<void> {
  const rs = await resolveSource(ctx, def.source as never, datahubId);
  const { plan } = await planFull(ctx, rs, spec, {}, now, 1);
  buildEisenhower(plan, withName(rs, e), { perCell: PER_CELL, names: false });
}
