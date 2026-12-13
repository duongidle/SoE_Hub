import { sql } from "drizzle-orm";
import { AppError } from "@soe/shared";
import { DashboardConfigSchema, findColumn, MetricDefSchema, parseDerived, parseJson, type ChartDef, type DashboardConfig, type MetricDef } from "@soe/metrics";
import { guestCanAccess } from "../guest";
import { resolveSource, type Ctx } from "./context";
import { normName } from "../datahub/table-schema";
import { BUILTIN_DEFAULT_SET } from "../deal/default-templates";
type Raw = Record<string, unknown>;

/**
 * Who may look at a dashboard, and with whose rights its numbers are computed (design module3 section 9).
 * - `owner`: the owner of the datahub.
 * - `shared`: a person the owner shared this dashboard with.
 * - `guest`: a Guest whose data grant (type `dashboard`, channel web) covers the owner's place, for a dashboard the owner opened to Guests.
 * Anyone else gets `not_found`. The numbers are always computed as the OWNER (`computeCtx`); the rows behind a number are read as the viewer.
 */
export type DashRole = "owner" | "shared" | "guest";

export interface ViewedDash {
  row: Raw;
  role: DashRole;
  ownerId: string;
  ownerName: string | null;
  datahubId: string;
  datahubName: string;
  config: DashboardConfig;
}

export const GUEST_DATA_TYPE = "dashboard";

/** Does the person have a share of the datahub (any table)? */
async function readsDatahub(ctx: Ctx, datahubId: string, userId: string): Promise<boolean> {
  const r = await ctx.db.execute(sql`SELECT 1 FROM dh_shares s WHERE /*scope*/ s.datahub_id = ${datahubId}::uuid AND s.grantee_id = ${userId}::uuid LIMIT 1`);
  return r.rows.length > 0;
}

export async function viewDash(ctx: Ctx, id: string): Promise<ViewedDash> {
  const me = ctx.actor.userId;
  const res = await ctx.db.execute(sql`SELECT d.id, d.datahub_id, d.name, d.position, d.version, d.updated_at, d.config, h.owner_id, h.name AS datahub_name, u.full_name AS owner_name,
      EXISTS (SELECT 1 FROM mt_dashboard_shares s WHERE /*scope*/ s.dashboard_id = d.id AND s.grantee_id = ${me}::uuid) AS shared
    FROM mt_dashboards d JOIN dh_datahubs h ON h.id = d.datahub_id LEFT JOIN users u ON u.id = h.owner_id
    WHERE /*scope*/ d.id = ${id}::uuid AND d.deleted_at IS NULL AND h.deleted_at IS NULL`);
  const row = res.rows[0] as Raw | undefined;
  if (!row) throw new AppError("not_found", "Không tìm thấy dashboard.");
  const ownerId = row.owner_id as string;
  const config = parseJson(DashboardConfigSchema, row.config ?? {}, "Cấu hình dashboard");
  let role: DashRole | null = null;
  if (ownerId === me) role = "owner";
  else if (row.shared) role = "shared";
  else if (config.as_viewer && (await readsDatahub(ctx, row.datahub_id as string, me))) role = "shared";
  else if (config.guest_visible && (await guestCanAccess(ctx.db as never, { guestUserId: me, dataType: GUEST_DATA_TYPE, channel: "web", ownerUserId: ownerId }))) role = "guest";
  if (!role) throw new AppError("not_found", "Không tìm thấy dashboard.");
  return { row, role, ownerId, ownerName: (row.owner_name as string | null) ?? null, datahubId: row.datahub_id as string, datahubName: row.datahub_name as string, config };
}

/** The context numbers are computed in: the owner's rights (for the owner it is the caller's own). */
export function computeCtx(ctx: Ctx, v: Pick<ViewedDash, "role" | "ownerId"> & { config?: DashboardConfig }): Ctx {
  return v.role === "owner" || v.config?.as_viewer ? ctx : { db: ctx.db, actor: { ...ctx.actor, userId: v.ownerId } };
}

export async function chartRowsOf(ctx: Ctx, dashboardId: string): Promise<{ id: string; config: ChartDef }[]> {
  const res = await ctx.db.execute(sql`SELECT id, config FROM mt_charts WHERE /*scope*/ dashboard_id = ${dashboardId}::uuid AND deleted_at IS NULL ORDER BY position, id`);
  return (res.rows as Raw[]).map((r) => ({ id: r.id as string, config: r.config as ChartDef }));
}

/** A chart of a dashboard the person may view (its dashboard is checked with `viewDash`). */
export async function viewChart(ctx: Ctx, chartId: string): Promise<{ chart: ChartDef; dash: ViewedDash; version: number }> {
  const res = await ctx.db.execute(sql`SELECT c.config, c.version, c.dashboard_id FROM mt_charts c WHERE /*scope*/ c.id = ${chartId}::uuid AND c.deleted_at IS NULL`);
  const row = res.rows[0] as Raw | undefined;
  if (!row) throw new AppError("not_found", "Không tìm thấy biểu đồ.");
  const dash = await viewDash(ctx, row.dashboard_id as string);
  return { chart: row.config as ChartDef, dash, version: row.version as number };
}

/** Definitions of the saved metrics the series of these charts name (by id), read with the owner's rights. */
export async function savedMetricDefs(cctx: Ctx, datahubId: string, charts: ChartDef[]): Promise<Map<string, { name: string; def: MetricDef }>> {
  const ids = [...new Set(charts.flatMap((c) => c.series.map((s) => s.metric_id).filter((x): x is string => !!x)))];
  const out = new Map<string, { name: string; def: MetricDef }>();
  if (!ids.length) return out;
  const res = await cctx.db.execute(sql`SELECT id, name, config FROM mt_metrics WHERE /*scope*/ datahub_id = ${datahubId}::uuid AND id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND deleted_at IS NULL`);
  for (const r of res.rows as Raw[]) out.set(r.id as string, { name: r.name as string, def: parseJson(MetricDefSchema, r.config, `Chỉ số "${r.name as string}"`) });
  return out;
}

export interface ChartTimeColumns {
  chart_id: string;
  /** The date columns (time.field) the dashboard's common time range filters this chart by; empty when none of its series has one. */
  columns: string[];
  /** The chart asked to ignore the common filters. */
  ignored: boolean;
}

const TIME_DEPTH = 5;

/** Vietnamese label of a column role, from the definitions of the built-in template tables (the first column that holds the role). */
let roleNames: Map<string, string> | null = null;
function roleLabel(role: string): string | null {
  if (!roleNames) {
    roleNames = new Map();
    for (const t of BUILTIN_DEFAULT_SET) for (const c of t.columns) if (c.role && !roleNames.has(c.role)) roleNames.set(c.role, c.name);
  }
  return roleNames.get(role) ?? null;
}

/**
 * The name a person reads for a time field: a plain column is its own name; `role:<x>` (a metric of a template table, which follows the role to
 * whatever column holds it) is resolved with the same lookup the metric engine uses (`findColumn` on the source table), so the label is the name of
 * the column as that table shows it. When the source cannot be read here, the role's Vietnamese label from the template definition; never the code.
 */
async function timeLabel(cctx: Ctx, datahubId: string, def: MetricDef, field: string): Promise<string> {
  if (def.source !== undefined) {
    try {
      const rs = await resolveSource(cctx, def.source, datahubId);
      const col = findColumn(rs.base, field);
      if (col) return col.name;
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
    }
  }
  return field.startsWith("role:") ? (roleLabel(field.slice(5).trim()) ?? "Cột ngày theo vai trò") : field;
}

/** The date columns of a metric definition: its own `time.field` (a series may override it), or, for a derived metric, those of the metrics in its formula. */
async function timeFieldsOf(cctx: Ctx, datahubId: string, def: MetricDef, override: string | undefined, depth: number, out: Set<string>): Promise<void> {
  if (def.formula === undefined) {
    const f = override ?? def.time?.field;
    if (f) out.add(await timeLabel(cctx, datahubId, def, f));
    return;
  }
  if (depth >= TIME_DEPTH) return;
  for (const name of parseDerived(def.formula).names) {
    const r = await cctx.db.execute(sql`SELECT config FROM mt_metrics WHERE /*scope*/ datahub_id = ${datahubId}::uuid AND name_norm = ${normName(name)} AND deleted_at IS NULL`);
    const row = r.rows[0] as { config: unknown } | undefined;
    if (row) await timeFieldsOf(cctx, datahubId, parseJson(MetricDefSchema, row.config, `Chỉ số "${name}"`), undefined, depth + 1, out);
  }
}

/** Per chart: which date columns the common time range of the dashboard filters (for the label under the time picker and the chart's tooltip). Note charts are left out. */
export async function dashTimeColumns(cctx: Ctx, datahubId: string, charts: { id: string; chart: ChartDef }[]): Promise<ChartTimeColumns[]> {
  const saved = await savedMetricDefs(cctx, datahubId, charts.map((c) => c.chart));
  const res: ChartTimeColumns[] = [];
  for (const c of charts) {
    if (c.chart.type === "note") continue;
    if (c.chart.options?.ignore_filters) { res.push({ chart_id: c.id, columns: [], ignored: true }); continue; }
    const cols = new Set<string>();
    for (const s of c.chart.series) {
      const def = s.metric ?? (s.metric_id ? saved.get(s.metric_id)?.def : undefined);
      if (def) await timeFieldsOf(cctx, datahubId, def, s.time?.field, 0, cols);
    }
    res.push({ chart_id: c.id, columns: [...cols], ignored: false });
  }
  return res;
}

export interface FilterField {
  name: string;
  kind: "enum" | "text" | "boolean";
  options?: string[];
}

const MAX_FIELDS = 40;

/**
 * Columns a viewer may filter the whole dashboard by: the Một lựa chọn, văn bản and checkbox columns of the tables the charts read (merged by
 * name, so a filter on "Loại" reaches every chart whose table has a column of that name). Read with the owner's rights.
 */
export async function dashFields(cctx: Ctx, datahubId: string, charts: ChartDef[]): Promise<FilterField[]> {
  const saved = await savedMetricDefs(cctx, datahubId, charts);
  const byName = new Map<string, FilterField>();
  const doneTables = new Set<string>();
  for (const c of charts) {
    for (const s of c.series) {
      const def = s.metric ?? (s.metric_id ? saved.get(s.metric_id)?.def : undefined);
      if (!def || def.formula !== undefined || def.source === undefined) continue;
      let rs;
      try {
        rs = await resolveSource(cctx, def.source, datahubId);
      } catch (e) {
        if (e instanceof AppError) continue; // a source that cannot be read here shows up as that chart's own error
        throw e;
      }
      if (doneTables.has(rs.base.id)) continue;
      doneTables.add(rs.base.id);
      for (const col of rs.base.columns) {
        if (col.meta || (col.kind !== "enum" && col.kind !== "text" && col.kind !== "boolean")) continue;
        const key = col.name.toLowerCase();
        const have = byName.get(key);
        if (!have) byName.set(key, { name: col.name, kind: col.kind, ...(col.kind === "enum" ? { options: (col.options ?? []).map((o) => o.name) } : {}) });
        else if (have.kind === "enum" && col.kind === "enum") have.options = [...new Set([...(have.options ?? []), ...(col.options ?? []).map((o) => o.name)])];
        else if (have.kind !== col.kind) byName.set(key, { name: have.name, kind: "text" });
      }
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, "vi")).slice(0, MAX_FIELDS);
}

/** What a person who only views a dashboard gets of a chart: how it is drawn, not how it is computed (no metric definitions, tables or filters). */
export function viewerChart(chart: ChartDef): ChartDef {
  return {
    type: chart.type,
    ...(chart.title ? { title: chart.title } : {}),
    series: chart.series.map((s) => ({ ...(s.label ? { label: s.label } : {}), ...(s.axis ? { axis: s.axis } : {}), ...(s.kind ? { kind: s.kind } : {}), ...(s.step ? { step: s.step } : {}), ...(s.compare ? { compare: s.compare } : {}) })) as ChartDef["series"],
    ...(chart.text ? { text: chart.text } : {}),
    ...(chart.options ? { options: chart.options } : {}),
    ...(chart.layout ? { layout: chart.layout } : {}),
  };
}

const norm = (s: string) => s.normalize("NFC").trim().toLowerCase();
const notAllowed = (message: string, details: Record<string, unknown>): never => {
  throw new AppError("forbidden", message, { reason: "filter_field_not_allowed", ...details });
};

/**
 * Someone who only looks at a dashboard computes numbers with the OWNER's rights, so a free filter would let them probe any column of the
 * source table ("Doanh thu = 12345"). For a non-owner the filters are limited to what the dashboard itself offers: conditions on the columns of
 * `dashFields` (text columns only by exact value, never "contains"), and cross filters on the group axes of the charts of this dashboard.
 * A filter outside that is refused, not silently dropped. The date range is free. The owner is not limited.
 */
export async function checkViewerFilters(
  cctx: Ctx,
  v: Pick<ViewedDash, "role" | "datahubId" | "row">,
  f: { conditions?: { field: string; op: string }[]; cross?: { field: string; chart_id?: string }[] } | undefined,
): Promise<void> {
  if (v.role === "owner" || !f || (!f.conditions?.length && !f.cross?.length)) return;
  const rows = await chartRowsOf(cctx, v.row.id as string);
  const charts = rows.map((r) => r.config);
  if (f.conditions?.length) {
    const kinds = new Map((await dashFields(cctx, v.datahubId, charts)).map((x) => [norm(x.name), x.kind]));
    for (const c of f.conditions) {
      const kind = kinds.get(norm(c.field));
      if (!kind) notAllowed(`Bộ lọc theo cột "${c.field}" không dùng được trên dashboard này.`, { field: c.field });
      if (c.op === "contains") notAllowed(`Cột "${c.field}" chỉ lọc theo giá trị chính xác (chọn một giá trị), không lọc theo "chứa".`, { field: c.field, op: c.op });
    }
  }
  if (f.cross?.length) {
    const saved = await savedMetricDefs(cctx, v.datahubId, charts);
    const axes = new Set<string>();
    for (const c of charts) {
      for (const s of c.series) {
        const def = s.metric ?? (s.metric_id ? saved.get(s.metric_id)?.def : undefined);
        for (const g of [...(s.group_by ?? []), ...(def?.group_by ?? [])]) axes.add(norm(typeof g === "string" ? g : g.field));
        const t = { ...def?.time, ...s.time };
        if (t.field && t.bucket) axes.add(norm(t.field));
      }
    }
    const ids = new Set(rows.map((r) => r.id));
    for (const c of f.cross) {
      if (c.chart_id && !ids.has(c.chart_id)) notAllowed("Lọc chéo từ một biểu đồ không thuộc dashboard này.", { chart_id: c.chart_id });
      if (!axes.has(norm(c.field))) notAllowed(`Lọc chéo theo cột "${c.field}" không dùng được: chỉ lọc theo cột mà một biểu đồ của dashboard nhóm theo.`, { field: c.field });
    }
  }
}
