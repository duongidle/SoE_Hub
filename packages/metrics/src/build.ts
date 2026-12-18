import { sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { compileFilter, type FieldMap } from "@soe/db";
import { AppError, dateRangeNode, type DateRange, type FilterNode } from "@soe/shared";
import { findColumn, normRef, optionId, valueExpr, type MColumn, type MTable, type TableRef, type ValueKind } from "./columns";
import { RangeSchema, parseJson, type Bucket, type CollapseAgg, type Cohort, type Eisenhower, type Group, type Measure, type TimeSpec } from "./schema";
import { bucketLabel, bucketStart, dayOf, periodIndex, resolveRange, type Shift } from "./time";

/**
 * One metric -> ONE grouped SQL statement on Postgres (design module3 section 6). The statement reads `dh_rows` of the base table
 * (with the scope marker of the table access, so the data scope of the person applies), joins the other tables of the datahub
 * folded to one row per base row, filters, groups and aggregates. Nothing here runs SQL: the API runs `Built.sql` and calls `shape`.
 */

export interface PlanJoin {
  /** Name inside the metric (`Alias.Column`). */
  alias: string;
  table: MTable;
  /** Relation column of the base table, or key pairs. */
  link?: string;
  on?: { left: string; right: string }[];
  collapse?: Record<string, CollapseAgg>;
}

export interface PlanInput {
  base: MTable;
  joins: PlanJoin[];
  measure: Measure;
  filter?: FilterNode;
  time?: TimeSpec;
  group_by?: Group[];
  order?: "group" | "value_desc" | "value_asc";
  limit: number;
  fiscalStartMonth: number;
  /** Vietnam-time date of "today" (relative ranges resolve against it). */
  today: string;
  /** Read an earlier period instead of the range: the same days moved back, the time bucket moved forward so it lines up with the current one. */
  shift?: Shift;
  /** Cohort mode (section 5.3): groups are the start period and the number of periods until the event, then `group_by`. */
  cohort?: Cohort;
  /** Keep only values inside (`inside`) or outside (`outside`) these bounds of the measure column (IQR outliers). */
  outliers?: { lower: number; upper: number; keep: "inside" | "outside" };
  /** Totals: group only by these positions of the groups (the aggregate runs over all rows of each wider group, so it is right for every measure). */
  keepGroups?: number[];
  /** "Khác": read only the rows whose FIRST group is not one of these values (the groups kept as the top N). Needs exactly one group. */
  excludeFirst?: (string | number | boolean | null)[];
  /** Eisenhower matrix (design module3 7.1): the conditions are resolved with the other columns, so joined columns are folded. Only `buildEisenhower*` set it. */
  eisenhower?: Eisenhower;
}

export interface GroupInfo {
  /** The column as written by the caller, resolved to its name. */
  column: string;
  kind: ValueKind;
  bucket?: Bucket;
  options?: { id: string; name: string }[];
}

export type ValueType = "number" | "date" | "datetime" | "text";

export interface Built {
  sql: SQL;
  groups: GroupInfo[];
  valueType: ValueType;
  range: { field: string; from: string | null; to: string | null } | null;
  limit: number;
  fiscalStartMonth: number;
  /** Aliases of the joined tables the statement reads. */
  joined: string[];
}

const NUMERIC_AGGS = new Set(["sum", "avg", "median", "percentile", "trimmed_mean", "stddev", "stddev_pop"]);

function bad(message: string, details: Record<string, unknown>, code: "validation_error" | "invalid_filter" = "validation_error"): never {
  throw new AppError(code, message, details);
}

interface Resolved {
  t: number;
  col: MColumn;
  expr: SQL;
}

const kindAfter = (col: MColumn, agg: CollapseAgg): ValueKind => (agg === "count" || agg === "sum" || agg === "avg" ? "number" : col.kind);

/** Default way a joined column is folded to one value per base row. */
const defaultCollapse = (col: MColumn): CollapseAgg => (col.kind === "number" ? "sum" : col.kind === "boolean" ? "max" : "min");

class Resolver {
  readonly refs: TableRef[];
  /** Per joined table (index 1...): the columns used and how each is folded. */
  readonly used: Map<string, { col: MColumn; agg: CollapseAgg }>[];

  constructor(
    readonly base: MTable,
    readonly joins: PlanJoin[],
  ) {
    this.refs = [{ alias: "b", data: "b.data", isBase: true }, ...joins.map((_, i) => ({ alias: `j${i + 1}`, data: `j${i + 1}.data`, isBase: false }))];
    this.used = [new Map(), ...joins.map(() => new Map<string, { col: MColumn; agg: CollapseAgg }>())];
  }

  available(): string[] {
    return [...this.base.columns.filter((c) => !c.meta).map((c) => c.name), ...this.joins.flatMap((j) => j.table.columns.filter((c) => !c.meta).map((c) => `${j.alias}.${c.name}`))].slice(0, 60);
  }

  resolve(ref: string, code: "validation_error" | "invalid_filter" = "validation_error"): Resolved {
    const own = findColumn(this.base, ref);
    if (own) return { t: 0, col: own, expr: valueExpr(this.refs[0]!, own) };
    const n = normRef(ref);
    for (let i = 0; i < this.joins.length; i++) {
      const j = this.joins[i]!;
      const prefix = `${normRef(j.alias)}.`;
      if (!n.startsWith(prefix)) continue;
      const col = findColumn(j.table, ref.slice(prefix.length));
      if (!col) bad(`Bảng "${j.alias}" không có cột "${ref.slice(prefix.length)}".`, { reason: "unknown_column", column: ref, available: this.available() }, code);
      if (col.meta) bad(`Cột "${ref}" là trường chuẩn của dòng, chỉ dùng được ở bảng chính.`, { reason: "unsupported_column", column: ref }, code);
      if (col.kind === "set") bad(`Cột "${ref}" (${col.typeLabel ?? "nhiều giá trị"}) không dùng được trong bảng ghép.`, { reason: "unsupported_column", column: ref }, code);
      const agg = j.collapse && Object.entries(j.collapse).find(([k]) => normRef(k) === normRef(col.name) || k === col.key)?.[1] || defaultCollapse(col);
      if ((agg === "sum" || agg === "avg") && col.kind !== "number") bad(`Không "${agg}" được cột "${ref}": chỉ cột số mới cộng hoặc lấy trung bình.`, { reason: "bad_collapse", column: ref, collapse: agg }, code);
      const kind = kindAfter(col, agg);
      const exposed: MColumn = { ...col, kind };
      this.used[i + 1]!.set(col.key, { col, agg });
      return { t: i + 1, col: exposed, expr: valueExpr(this.refs[i + 1]!, exposed) };
    }
    return bad(`Không có cột "${ref}".`, { reason: "unknown_column", column: ref, available: this.available() }, code);
  }
}

/** Folds the filter (columns by name, options by name) to field ids of the statement and collects the field map. */
function normalizeFilter(rs: Resolver, node: FilterNode, fm: FieldMap): FilterNode {
  const walk = (n: FilterNode): FilterNode => {
    if ("and" in n) return { and: n.and.map(walk) };
    if ("or" in n) return { or: n.or.map(walk) };
    const r = rs.resolve(n.field, "invalid_filter");
    const id = `${r.t}:${r.col.key}`;
    fm[id] = { type: r.col.kind, expr: r.expr, sortable: false };
    const { op } = n;
    let { value } = n;
    if ((op === "eq" || op === "neq") && value === null) return { field: id, op: op === "eq" ? "is_empty" : "is_not_empty" };
    if (r.col.kind === "enum" && value !== undefined && value !== null) {
      const one = (v: unknown): string => optionId(r.col, v) ?? bad(`Lựa chọn không có trong cột "${r.col.name}".`, { reason: "unknown_option", column: r.col.name, options: (r.col.options ?? []).map((o) => o.name) }, "invalid_filter");
      value = Array.isArray(value) ? value.map(one) : one(value);
    }
    return value === undefined ? { field: id, op } : { field: id, op, value };
  };
  return walk(node);
}

const lit = (n: number): SQL => {
  if (!Number.isFinite(n)) throw new AppError("internal_error", "Giá trị số không hợp lệ.");
  return sql.raw(String(n));
};

function expectKind(m: Measure, col: MColumn, ok: ValueKind[], hint: string): void {
  if (!ok.includes(col.kind)) {
    bad(`Phép "${m.agg}" không dùng được cho cột "${col.name}" (${col.typeLabel ?? col.kind}). ${hint}`, { reason: "bad_measure", agg: m.agg, column: col.name, column_kind: col.kind, allowed_kinds: ok }, "validation_error");
  }
}

/** The aggregate over the value `x` of the measure column and the type of the result. */
function aggregate(m: Measure, col: MColumn | null, x: SQL | null): { sql: SQL; type: ValueType } {
  if (m.agg === "count") {
    if (!col || !x) return { sql: sql`count(*)`, type: "number" };
    switch (col.kind) {
      case "text":
      case "enum": return { sql: sql`count(NULLIF(${x}, ''))`, type: "number" };
      case "set": return { sql: sql`count(*) FILTER (WHERE ${x} IS NOT NULL AND ${x} <> '[]'::jsonb)`, type: "number" };
      case "boolean": return { sql: sql`count(*) FILTER (WHERE ${x})`, type: "number" };
      default: return { sql: sql`count(${x})`, type: "number" };
    }
  }
  if (!col || !x) throw new AppError("internal_error", "Thiếu cột cho phép tổng hợp.");
  if (m.agg === "count_distinct") {
    expectKind(m, col, ["number", "date", "datetime", "text", "enum", "boolean", "uuid"], "Cột nhiều giá trị (nhiều lựa chọn, liên kết, đính kèm) không đếm không trùng được.");
    if (col.kind === "text") return { sql: sql`count(DISTINCT NULLIF(soe_unaccent(lower(btrim(${x}))), ''))`, type: "number" };
    return { sql: sql`count(DISTINCT ${x})`, type: "number" };
  }
  if (NUMERIC_AGGS.has(m.agg)) expectKind(m, col, ["number"], "Chỉ cột số, tiền, phần trăm hoặc công thức cho ra số mới dùng được. Muốn đếm thì dùng count hoặc count_distinct.");
  switch (m.agg) {
    case "sum": return { sql: sql`sum(${x})`, type: "number" };
    case "avg": return { sql: sql`avg(${x})`, type: "number" };
    case "stddev": return { sql: sql`stddev_samp(${x})`, type: "number" };
    case "stddev_pop": return { sql: sql`stddev_pop(${x})`, type: "number" };
    case "median": return { sql: sql`percentile_cont(0.5) WITHIN GROUP (ORDER BY (${x})::float8)`, type: "number" };
    case "percentile": return { sql: sql`percentile_cont(${lit((m.p ?? 50) / 100)}) WITHIN GROUP (ORDER BY (${x})::float8)`, type: "number" };
    case "min":
    case "max": {
      expectKind(m, col, ["number", "date", "datetime", "text", "enum"], "Cột nhiều giá trị hoặc checkbox không có nhỏ nhất / lớn nhất.");
      const f = m.agg === "min" ? sql`min` : sql`max`;
      if (col.kind === "number") return { sql: sql`${f}(${x})`, type: "number" };
      if (col.kind === "date") return { sql: sql`${f}(${x})::text`, type: "date" };
      if (col.kind === "datetime") return { sql: sql`to_char(${f}(${x}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`, type: "datetime" };
      return { sql: sql`${f}((${x})::text)`, type: "text" };
    }
    // Trimmed mean is planned apart (window functions); this entry only tells the caller that the result is a number.
    case "trimmed_mean": return { sql: sql`NULL`, type: "number" };
  }
}

/** Folds a column of the joined table to one jsonb value for each key. */
function collapseExpr(col: MColumn, agg: CollapseAgg, ref: TableRef, rowNo: SQL): SQL {
  const x = valueExpr(ref, col);
  switch (agg) {
    case "count": return sql`to_jsonb(count(${col.kind === "text" || col.kind === "enum" ? sql`NULLIF(${x}, '')` : x}))`;
    case "sum": return sql`to_jsonb(sum(${x}))`;
    case "avg": return sql`to_jsonb(avg(${x}))`;
    case "first": return sql`to_jsonb((array_agg(${x} ORDER BY ${rowNo}))[1])`;
    case "last": return sql`to_jsonb((array_agg(${x} ORDER BY ${rowNo} DESC))[1])`;
    case "min":
    case "max": {
      if (col.kind === "boolean") return agg === "min" ? sql`to_jsonb(bool_and(${x}))` : sql`to_jsonb(bool_or(${x}))`;
      const f = agg === "min" ? sql`min` : sql`max`;
      if (col.kind === "uuid") return sql`to_jsonb(${f}((${x})::text))`;
      return sql`to_jsonb(${f}(${x}))`;
    }
  }
}

const normPart = (x: SQL): SQL => sql`coalesce(soe_unaccent(lower(btrim((${x})::text))), '')`;

/** Normalised key of a row from key values: accents removed, not case sensitive, trimmed; null when every part is empty. */
function keyOf(parts: SQL[]): SQL {
  const cat = sql`concat_ws(chr(31), ${sql.join(parts.map(normPart), sql`, `)})`;
  // COLLATE "C": keys are only compared for equality (bytes), never ordered for people. Under a locale collation Postgres sorts and
  // merge-joins 100,000 keys in about 300 ms each; with "C" it is a memcmp (3x faster statement, same result, design module3 6.1).
  return sql`((CASE WHEN replace(${cat}, chr(31), '') = '' THEN NULL ELSE ${cat} END) COLLATE "C")`;
}

/** Checks the join definition against the tables and returns the key columns, or the relation column. */
function joinParts(base: MTable, j: PlanJoin): { link?: MColumn; pairs: { left: MColumn; right: MColumn }[] } {
  if (j.link) {
    const c = findColumn(base, j.link);
    if (!c || c.kind !== "set" || !c.relationTarget) bad(`"${j.link}" không phải cột Liên kết của bảng "${base.name}".`, { reason: "bad_join", join: j.alias, link: j.link }, "validation_error");
    if (c.relationTarget !== j.table.id) bad(`Cột Liên kết "${c.name}" không trỏ tới bảng "${j.table.name}".`, { reason: "bad_join", join: j.alias, link: c.name, hint: "Chọn đúng cột Liên kết trỏ tới bảng cần ghép, hoặc ghép bằng cặp cột khoá (on)." }, "validation_error");
    return { link: c, pairs: [] };
  }
  const pairs = (j.on ?? []).map((p) => {
    const left = findColumn(base, p.left);
    const right = findColumn(j.table, p.right);
    if (!left) bad(`Bảng "${base.name}" không có cột khoá "${p.left}".`, { reason: "bad_join", join: j.alias, column: p.left }, "validation_error");
    if (!right) bad(`Bảng "${j.table.name}" không có cột khoá "${p.right}".`, { reason: "bad_join", join: j.alias, column: p.right }, "validation_error");
    if (left.kind === "set" || right.kind === "set") bad("Cột khoá không được là cột nhiều giá trị.", { reason: "bad_join", join: j.alias }, "validation_error");
    return { left, right };
  });
  return { pairs };
}

/** `FROM` fragment of a table's rows as the reader sees them. */
const relOf = (t: MTable): SQL => t.rel ?? sql`dh_rows`;

const LINK_ELEMENTS = (ref: TableRef, col: MColumn): SQL => sql`jsonb_array_elements_text(CASE WHEN jsonb_typeof(${valueExpr(ref, col)}) = 'array' THEN ${valueExpr(ref, col)} ELSE '[]'::jsonb END)`;

/** The `JOIN` of one joined table: its used columns folded to one jsonb `data` per base row, left join (a base row with no partner stays, its joined columns are empty). */
function joinSql(rs: Resolver, i: number): { join: SQL; fence?: SQL } {
  const j = rs.joins[i]!;
  const ref = rs.refs[i + 1]!;
  const r = `r${i + 1}`;
  const rRef: TableRef = { alias: r, data: `${r}.data`, isBase: false };
  const parts = joinParts(rs.base, j);
  const fold = sql.join(
    [...rs.used[i + 1]!.values()].flatMap(({ col, agg }) => [sql.raw(`'${col.key}'`), collapseExpr(col, agg, rRef, sql.raw(`${r}.row_no`))]),
    sql`, `,
  );
  const obj = sql`jsonb_build_object(${fold})`;
  const alive = sql`${j.table.scope(r)} AND ${sql.raw(r)}.deleted_at IS NULL`;
  if (parts.link) {
    return { join: sql`LEFT JOIN LATERAL (SELECT ${obj} AS data FROM ${LINK_ELEMENTS(rs.refs[0]!, parts.link)} AS l(id) JOIN ${relOf(j.table)} ${sql.raw(r)} ON ${sql.raw(r)}.id = l.id::uuid AND ${alive} HAVING count(*) > 0) ${sql.raw(ref.alias)} ON true` };
  }
  const jkey = keyOf(parts.pairs.map((p) => valueExpr(rRef, p.right)));
  const bkey = keyOf(parts.pairs.map((p) => valueExpr(rs.refs[0]!, p.left)));
  // The key of the base row is computed ONCE per row inside the fenced subquery of `prepare` (column jkN); written in the ON clause
  // Postgres evaluates it again for every probe and every equality check (about 2x slower on 100,000 rows).
  const col = sql.raw(`jk${i + 1}`);
  // A base narrowed by the split lock reads a small part of the joined table: only the keys that part holds are folded (a hash semi-join), not the
  // whole joined table once for every reader.
  if (rs.base.narrow && j.table.fold) {
    const q = new PgDialect().sqlToQuery(sql`SELECT ${jkey} AS k, ${obj} AS data FROM ${relOf(j.table)} ${sql.raw(r)} WHERE ${alive} AND ${jkey} IS NOT NULL GROUP BY 1`);
    const name = j.table.fold({ sql: q.sql, params: q.params });
    return { join: sql`LEFT JOIN ${sql.raw(name)} ${sql.raw(ref.alias)} ON ${sql.raw(ref.alias)}.k = b.${col}`, fence: sql`${bkey} AS ${col}` };
  }
  const only = rs.base.narrow ? sql` AND ${jkey} IN (SELECT ${bkey} FROM ${relOf(rs.base)} b WHERE ${rs.base.scope("b")} AND b.deleted_at IS NULL)` : sql``;
  return { join: sql`LEFT JOIN (SELECT ${jkey} AS k, ${obj} AS data FROM ${relOf(j.table)} ${sql.raw(r)} WHERE ${alive} AND ${jkey} IS NOT NULL${only} GROUP BY 1) ${sql.raw(ref.alias)} ON ${sql.raw(ref.alias)}.k = b.${col}`, fence: sql`${bkey} AS ${col}` };
}

interface Prepared {
  rs: Resolver;
  mCol: MColumn | null;
  x: SQL | null;
  agg: { sql: SQL; type: ValueType };
  groups: GroupInfo[];
  gSql: SQL[];
  from: SQL;
  where: SQL[];
  range: Built["range"];
  sm: number;
  eis?: EisCols;
}

/** Resolves every column, the groups and the rows of the statement (scope, filter, range, cohort and outlier conditions). */
function prepare(p: PlanInput, mode: "main" | "cohort_sizes" | "outlier_bounds" = "main"): Prepared {
  const aliases = new Set<string>();
  for (const j of p.joins) {
    const a = normRef(j.alias);
    if (aliases.has(a)) bad(`Hai bảng ghép cùng tên "${j.alias}". Đặt tên khác bằng "as".`, { reason: "bad_join", alias: j.alias });
    aliases.add(a);
  }
  const rs = new Resolver(p.base, p.joins);
  const sm = p.fiscalStartMonth;

  // The measure.
  let mCol: MColumn | null = null;
  let x: SQL | null = null;
  if (p.measure.field) {
    const r = rs.resolve(p.measure.field);
    mCol = r.col;
    x = r.expr;
  }
  const agg = aggregate(p.measure, mCol, x);

  // The groups: the time bucket first, then the columns.
  const groups: GroupInfo[] = [];
  const gSql: SQL[] = [];
  const time = p.time;
  if (time?.range && !time.field) bad("Có khoảng thời gian (range) thì phải chỉ rõ cột ngày (time.field).", { reason: "bad_time" });
  if (time?.bucket && !time.field) bad("Có nhóm theo thời gian (bucket) thì phải chỉ rõ cột ngày (time.field).", { reason: "bad_time" });
  const timeCol = time?.field ? rs.resolve(time.field) : null;
  if (timeCol && timeCol.col.kind !== "date" && timeCol.col.kind !== "datetime") {
    bad(`Cột "${timeCol.col.name}" không phải cột ngày nên không dùng làm trục thời gian được.`, { reason: "bad_time", column: timeCol.col.name, column_kind: timeCol.col.kind });
  }
  // The days of the range, resolved before the groups: `match: "to_end"` drops the lower bound of the filter (module3 5.3) and folds the days before it into the first time group.
  let dr: DateRange | null = null;
  if (timeCol && time?.range) {
    dr = p.shift ? { from: p.shift.from, to: p.shift.to } : resolveRange(parseJson(RangeSchema, time.range, "Khoảng thời gian"), p.today, sm);
    if (dr.from && dr.to && dr.from > dr.to) bad("Ngày bắt đầu phải trước hoặc cùng ngày kết thúc.", { reason: "bad_time", from: dr.from, to: dr.to });
  }
  const toEnd = time?.match === "to_end" && dr !== null;
  const addGroup = (r: Resolved, bucket?: Bucket, shifted = false) => {
    const k = r.col.kind;
    if (k === "set") bad(`Không nhóm theo cột "${r.col.name}" (${r.col.typeLabel ?? "nhiều giá trị"}) được.`, { reason: "bad_group", column: r.col.name });
    if (k === "date" || k === "datetime") {
      const b = bucket ?? "day";
      groups.push({ column: r.col.name, kind: k, bucket: b });
      const day0 = dayOf(r.expr, k);
      const day = shifted && toEnd && dr?.from ? sql`GREATEST(${day0}, ${dr.from}::date)` : day0;
      gSql.push(sql`(${bucketStart(shifted && p.shift ? sql`(${day} + ${sql.raw(`interval '${p.shift.interval}'`)})::date` : day, b, sm)})::text`);
    } else {
      groups.push({ column: r.col.name, kind: k, ...(k === "enum" ? { options: r.col.options ?? [] } : {}) });
      gSql.push(k === "uuid" ? sql`(${r.expr})::text` : k === "number" ? sql`(${r.expr})::text` : r.expr);
    }
  };
  // Cohort: the start period, then the number of periods until the event (0 = the same period).
  const cohortWhere: SQL[] = [];
  if (p.cohort && mode !== "outlier_bounds") {
    const c = p.cohort;
    const bucket = c.bucket ?? "month";
    const start = rs.resolve(c.start);
    const event = rs.resolve(c.event);
    for (const [label, r] of [["start", start], ["event", event]] as const) {
      if (r.col.kind !== "date" && r.col.kind !== "datetime") bad(`Cohort.${label}: cột "${r.col.name}" không phải cột ngày.`, { reason: "bad_cohort", column: r.col.name, column_kind: r.col.kind });
    }
    const sDay = dayOf(start.expr, start.col.kind as "date" | "datetime");
    const eDay = dayOf(event.expr, event.col.kind as "date" | "datetime");
    addGroup(start, bucket);
    const off = sql`(${periodIndex(eDay, bucket, sm)} - ${periodIndex(sDay, bucket, sm)})`;
    if (mode === "main") {
      groups.push({ column: `Kỳ sau ${start.col.name}`, kind: "number" });
      gSql.push(sql`(${off})::text`);
      cohortWhere.push(sql`${event.expr} IS NOT NULL`, sql`${off} >= 0`);
      if (c.max_offset !== undefined) cohortWhere.push(sql`${off} <= ${lit(c.max_offset)}`);
    }
    cohortWhere.push(sql`${start.expr} IS NOT NULL`);
    if (c.mature_after) cohortWhere.push(sql`${periodIndex(sDay, bucket, sm)} <= ${periodIndex(sql`${sql.raw(`DATE '${p.today}'`)}`, bucket, sm)} - ${lit(c.mature_after)}`);
  }
  if (timeCol && time?.bucket) addGroup(timeCol, time.bucket, true);
  for (const g of p.group_by ?? []) {
    const r = rs.resolve(g.field);
    if (g.bucket && r.col.kind !== "date" && r.col.kind !== "datetime") bad(`"bucket" chỉ dùng cho cột ngày, "${r.col.name}" không phải.`, { reason: "bad_group", column: r.col.name });
    addGroup(r, g.bucket);
  }

  // The rows: scope, not deleted, filter, time range.
  const fm: FieldMap = {};
  const where: SQL[] = [p.base.scope("b"), sql`b.deleted_at IS NULL`];
  let nodes: FilterNode[] = [];
  if (p.filter) nodes.push(normalizeFilter(rs, p.filter, fm));
  let range: Built["range"] = null;
  if (timeCol && dr) {
    const filterRange: DateRange = toEnd ? { from: null, to: dr.to } : dr;
    const id = `${timeCol.t}:${timeCol.col.key}`;
    fm[id] = { type: timeCol.col.kind, expr: timeCol.expr, sortable: false };
    nodes.push(dateRangeNode(id, timeCol.col.kind as "date" | "datetime", filterRange));
    range = { field: timeCol.col.name, from: filterRange.from, to: filterRange.to };
  }
  nodes = nodes.filter(Boolean);
  if (nodes.length) where.push(compileFilter(nodes.length === 1 ? nodes[0]! : { and: nodes }, fm)!);

  where.push(...cohortWhere);
  if (p.outliers && mode !== "outlier_bounds") {
    if (!x || !mCol || mCol.kind !== "number") bad("Loại giá trị ngoại lai cần phép đo trên một cột số (measure.field).", { reason: "bad_outliers", ...(mCol ? { column: mCol.name, column_kind: mCol.kind } : {}) });
    const { lower, upper, keep } = p.outliers;
    where.push(keep === "inside" ? sql`(${x} IS NULL OR (${x} >= ${lit(lower)} AND ${x} <= ${lit(upper)}))` : sql`(${x} IS NOT NULL AND (${x} < ${lit(lower)} OR ${x} > ${lit(upper)}))`);
  }

  const eis = p.eisenhower ? prepareEisenhower(rs, p.eisenhower, p.today) : undefined;
  const joins = p.joins.map((_, i) => joinSql(rs, i));
  const fence = joins.flatMap((j) => (j.fence ? [j.fence] : []));
  // `OFFSET 0` keeps Postgres from flattening the subquery back into the join (then the key would be evaluated per probe again).
  const base = fence.length ? sql`(SELECT b.*, ${sql.join(fence, sql`, `)} FROM ${relOf(p.base)} b WHERE ${p.base.scope("b")} AND b.deleted_at IS NULL OFFSET 0) b` : sql`${relOf(p.base)} b`;
  // The fenced subquery already applies the scope and the trash condition (the first two conditions). Repeating them outside makes Postgres
  // multiply their selectivity twice, guess ONE row for the base and pick a nested loop against the whole joined table (10 s+ on 100,000 rows
  // when the split lock narrows the scope); one application gives the right estimate and a hash join.
  if (fence.length) where.splice(0, 2, sql`true`);
  const from = sql`${base} ${sql.join(joins.map((j) => j.join), sql` `)}`;
  if (p.excludeFirst && mode === "main") {
    if (gSql.length !== 1) bad('"top" (nhóm "Khác") cần đúng một cột nhóm (hoặc đúng một trục thời gian).', { reason: "bad_top", groups: gSql.length });
    const g = gSql[0]!;
    const vals = p.excludeFirst.filter((v) => v !== null);
    const hasNull = p.excludeFirst.includes(null);
    const arr = groups[0]!.kind === "number"
      ? sql`((${g})::numeric <> ALL (ARRAY[${sql.join(vals.map((v) => sql`${Number(v)}`), sql`, `)}]::numeric[]))`
      : sql`((${g})::text <> ALL (ARRAY[${sql.join(vals.map((v) => sql`${String(v)}`), sql`, `)}]::text[]))`;
    where.push(hasNull ? sql`((${g}) IS NOT NULL AND ${arr})` : sql`((${g}) IS NULL OR ${arr})`);
  }
  if (p.keepGroups && mode === "main") {
    const keep = p.keepGroups;
    const kept = groups.filter((_, i) => keep.includes(i));
    const keptSql = gSql.filter((_, i) => keep.includes(i));
    groups.splice(0, groups.length, ...kept);
    gSql.splice(0, gSql.length, ...keptSql);
  }
  return { rs, mCol, x, agg, groups, gSql, from, where, range, sm, ...(eis ? { eis } : {}) };
}

/** Plans one metric query. Throws `validation_error` / `invalid_filter` with `details.reason` the caller can act on. */
export function buildMetricQuery(p: PlanInput): Built {
  const { x, mCol, agg, groups, gSql, from, where, range, sm } = prepare(p);
  const wh = sql.join(where, sql` AND `);
  const k = gSql.length;
  const sel = (exprs: SQL[]) => sql.join(exprs.map((e, i) => sql`${e} AS ${sql.raw(`g${i}`)}`), sql`, `);
  const pos = (n: number) => sql.raw(String(n));
  const order =
    p.order === "value_desc" || p.order === "value_asc"
      ? sql` ORDER BY ${pos(k + 1)} ${sql.raw(p.order === "value_desc" ? "DESC" : "ASC")} NULLS LAST${k ? sql`, ${sql.join(gSql.map((_, i) => pos(i + 1)), sql`, `)}` : sql``}`
      : k
        ? sql` ORDER BY ${sql.join(gSql.map((_, i) => sql`${pos(i + 1)} NULLS LAST`), sql`, `)}`
        : sql``;
  const limit = sql` LIMIT ${p.limit + 1}`;

  let stmt: SQL;
  if (p.measure.agg === "trimmed_mean") {
    // Cut the lowest and highest share of the values of each group, then average the rest. Window functions rank the values.
    if (!x || !mCol) throw new AppError("internal_error", "Thiếu cột cho trung bình cắt đuôi.");
    expectKind(p.measure, mCol, ["number"], "Chỉ cột số mới dùng được.");
    const part = k ? sql`PARTITION BY ${sql.join(gSql, sql`, `)}` : sql``;
    const trim = lit(p.measure.trim ?? 0.1);
    const inner = sql`SELECT ${k ? sql`${sel(gSql)}, ` : sql``}${x} AS x, row_number() OVER (${part} ORDER BY ${x} NULLS LAST) AS rn, count(${x}) OVER (${part}) AS nn FROM ${from} WHERE ${wh}`;
    const gcols = sql.join(gSql.map((_, i) => sql.raw(`g${i}`)), sql`, `);
    stmt = sql`SELECT ${k ? sql`${gcols}, ` : sql``}avg(x) FILTER (WHERE x IS NOT NULL AND rn > floor(${trim} * nn) AND rn <= nn - floor(${trim} * nn)) AS value, count(*)::int AS n FROM (${inner}) s${k ? sql` GROUP BY ${gcols}` : sql``}`;
    const ord = p.order === "value_desc" || p.order === "value_asc" ? sql` ORDER BY ${pos(k + 1)} ${sql.raw(p.order === "value_desc" ? "DESC" : "ASC")} NULLS LAST` : k ? sql` ORDER BY ${sql.join(gSql.map((_, i) => sql`${pos(i + 1)} NULLS LAST`), sql`, `)}` : sql``;
    stmt = sql`${stmt}${ord}${limit}`;
  } else {
    stmt = sql`SELECT ${k ? sql`${sel(gSql)}, ` : sql``}${agg.sql} AS value, count(*)::int AS n FROM ${from} WHERE ${wh}${k ? sql` GROUP BY ${sql.join(gSql.map((_, i) => pos(i + 1)), sql`, `)}` : sql``}${order}${limit}`;
  }
  return { sql: stmt, groups, valueType: p.measure.agg === "trimmed_mean" ? "number" : agg.type, range, limit: p.limit, fiscalStartMonth: sm, joined: p.joins.map((j) => j.alias) };
}


/** Number of groups the plan would return (for "top": how many were folded into "Khác"). */
export function countGroupsSql(p: PlanInput): SQL {
  const { gSql, from, where } = prepare({ ...p, excludeFirst: undefined, keepGroups: undefined });
  const sel = sql.join(gSql.map((g, i) => sql`${g} AS ${sql.raw(`g${i}`)}`), sql`, `);
  const by = sql.join(gSql.map((_, i) => sql.raw(String(i + 1))), sql`, `);
  return sql`SELECT count(*)::int AS n FROM (SELECT ${sel} FROM ${from} WHERE ${sql.join(where, sql` AND `)} GROUP BY ${by}) s`;
}

/** Sizes of the cohorts: rows of each start period (same filters, mature cohorts only), by `group_by`. Same shape as a metric without `measure`. */
export function buildCohortSizes(p: PlanInput): Built {
  const { groups, gSql, from, where, range, sm } = prepare({ ...p, measure: { agg: "count" }, outliers: undefined }, "cohort_sizes");
  const k = gSql.length;
  const stmt = sql`SELECT ${sql.join(gSql.map((e, i) => sql`${e} AS ${sql.raw(`g${i}`)}`), sql`, `)}, count(*) AS value, count(*)::int AS n FROM ${from} WHERE ${sql.join(where, sql` AND `)} GROUP BY ${sql.join(gSql.map((_, i) => sql.raw(String(i + 1))), sql`, `)} ORDER BY ${sql.join(gSql.map((_, i) => sql`${sql.raw(String(i + 1))} NULLS LAST`), sql`, `)} LIMIT ${p.limit + 1}`;
  void k;
  return { sql: stmt, groups, valueType: "number", range, limit: p.limit, fiscalStartMonth: sm, joined: p.joins.map((j) => j.alias) };
}

/** Quartiles of the measure column over the rows the metric reads (no groups): the base of IQR outliers. One row: q1, q3, n. */
export function buildOutlierBounds(p: PlanInput): SQL {
  const { x, mCol, from, where } = prepare({ ...p, outliers: undefined, cohort: undefined, group_by: undefined, time: p.time ? { ...p.time, bucket: undefined } : undefined }, "outlier_bounds");
  if (!x || !mCol || mCol.kind !== "number") bad("Loại giá trị ngoại lai cần phép đo trên một cột số (measure.field).", { reason: "bad_outliers", ...(mCol ? { column: mCol.name, column_kind: mCol.kind } : {}) });
  return sql`SELECT percentile_cont(0.25) WITHIN GROUP (ORDER BY (${x})::float8) AS q1, percentile_cont(0.75) WITHIN GROUP (ORDER BY (${x})::float8) AS q3, count(${x})::int AS n FROM ${from} WHERE ${sql.join(where, sql` AND `)}`;
}

/** Part of a statement that is not the metric itself: the groups and how to read their labels. */
export interface Planned {
  sql: SQL;
  groups: GroupInfo[];
  range: Built["range"];
  limit: number;
  fiscalStartMonth: number;
}

/** The plan of a measure over a numeric column with no group and no time bucket (histogram). */
const flatPlan = (p: PlanInput): PlanInput => ({ ...p, cohort: undefined, group_by: undefined, keepGroups: undefined, excludeFirst: undefined, time: p.time ? { ...p.time, bucket: undefined } : undefined });

/**
 * Histogram of the measure column: `bins` equal-width bins between the smallest and the largest value (the largest value falls in the last
 * bin). One row per non-empty bin: lo, hi, n (values), b (bin number from 1), c (values in the bin). The bin edges are computed in
 * `chart-view.ts` from lo, hi and the number of bins.
 */
export function buildHistogram(p: PlanInput, bins: number): SQL {
  const { x, mCol, from, where } = prepare(flatPlan(p), "outlier_bounds");
  if (!x || !mCol || mCol.kind !== "number") bad("Biểu đồ phân bố cần phép đo trên một cột số (measure.field).", { reason: "bad_histogram", ...(mCol ? { column: mCol.name, column_kind: mCol.kind } : {}) });
  const n = lit(Math.max(2, Math.min(50, Math.trunc(bins))));
  return sql`WITH v AS (SELECT (${x})::float8 AS x FROM ${from} WHERE ${sql.join(where, sql` AND `)} AND ${x} IS NOT NULL),
    s AS (SELECT min(x) AS lo, max(x) AS hi, count(*)::int AS n FROM v)
    SELECT s.lo, s.hi, s.n, (CASE WHEN s.hi = s.lo THEN 1 ELSE least(width_bucket(v.x, s.lo, s.hi, ${n}::int), ${n}::int) END)::int AS b, count(*)::int AS c
    FROM v CROSS JOIN s GROUP BY s.lo, s.hi, s.n, 4 ORDER BY 4`;
}

/**
 * Box plot of the measure column for each group (the groups of the plan, or one group): n, min, quartiles, max, the whiskers (the
 * smallest and largest value still inside [Q1 - k*IQR, Q3 + k*IQR]) and the values outside (at most 60 per group, `n_out` counts all of them).
 */
export function buildBoxplot(p: PlanInput, k = 1.5): Planned {
  const { x, mCol, from, where, groups, gSql, range, sm } = prepare({ ...p, cohort: undefined, keepGroups: undefined, excludeFirst: undefined }, "outlier_bounds");
  if (!x || !mCol || mCol.kind !== "number") bad("Box plot cần phép đo trên một cột số (measure.field).", { reason: "bad_boxplot", ...(mCol ? { column: mCol.name, column_kind: mCol.kind } : {}) });
  const g = gSql.map((_, i) => sql.raw(`g${i}`));
  const selV = sql.join([...gSql.map((e, i) => sql`${e} AS ${sql.raw(`g${i}`)}`), sql`(${x})::float8 AS x`], sql`, `);
  const kk = lit(k);
  const lowB = sql`(q.q1 - ${kk} * (q.q3 - q.q1))`;
  const upB = sql`(q.q3 + ${kk} * (q.q3 - q.q1))`;
  const qSel = [...g, sql`percentile_cont(0.25) WITHIN GROUP (ORDER BY x) AS q1`, sql`percentile_cont(0.5) WITHIN GROUP (ORDER BY x) AS med`, sql`percentile_cont(0.75) WITHIN GROUP (ORDER BY x) AS q3`, sql`min(x) AS mn`, sql`max(x) AS mx`, sql`count(*)::int AS n`];
  const join = g.length ? sql`JOIN v ON ${sql.join(g.map((c) => sql`v.${c} IS NOT DISTINCT FROM q.${c}`), sql` AND `)}` : sql`CROSS JOIN v`;
  const qg = g.map((c) => sql`q.${c}`);
  const keep = [...qg, sql`q.q1`, sql`q.med`, sql`q.q3`, sql`q.mn`, sql`q.mx`, sql`q.n`];
  const order = g.length ? sql` ORDER BY ${sql.join(g.map((c) => sql`q.${c} NULLS LAST`), sql`, `)}` : sql``;
  const stmt = sql`WITH v AS (SELECT ${selV} FROM ${from} WHERE ${sql.join(where, sql` AND `)} AND ${x} IS NOT NULL),
    q AS (SELECT ${sql.join(qSel, sql`, `)} FROM v${g.length ? sql` GROUP BY ${sql.join(g, sql`, `)}` : sql``})
    SELECT ${sql.join(keep, sql`, `)},
      min(v.x) FILTER (WHERE v.x >= ${lowB}) AS lw, max(v.x) FILTER (WHERE v.x <= ${upB}) AS uw,
      (array_agg(v.x ORDER BY v.x) FILTER (WHERE v.x < ${lowB} OR v.x > ${upB}))[1:60] AS outs,
      (count(*) FILTER (WHERE v.x < ${lowB} OR v.x > ${upB}))::int AS n_out
    FROM q ${join} GROUP BY ${sql.join(keep, sql`, `)}${order} LIMIT ${p.limit + 1}`;
  return { sql: stmt, groups, range, limit: p.limit, fiscalStartMonth: sm };
}

/**
 * The rows of the base table that make up one number: the rows the plan reads (scope, filter, time range...) whose groups equal
 * `values` (one value per group column, in order; fewer values keep the rest open). Sorted by row number. Each row carries `total`.
 */
export function buildRowsQuery(p: PlanInput, values: (string | number | boolean | null)[], limit: number, offset: number): SQL {
  const { gSql, groups, from, where } = prepare({ ...p, keepGroups: undefined, excludeFirst: undefined });
  if (values.length > gSql.length) bad(`Có ${values.length} giá trị nhóm nhưng biểu đồ chỉ có ${gSql.length} cột nhóm.`, { reason: "bad_group_values", groups: gSql.length });
  const conds = values.map((v, i) => {
    const g = gSql[i]!;
    if (v === null) return sql`(${g}) IS NULL`;
    if (groups[i]!.kind === "boolean") return sql`(${g}) IS NOT DISTINCT FROM ${Boolean(v)}`;
    return sql`(${g})::text = ${String(v)}`;
  });
  return sql`SELECT b.id, b.row_no, count(*) OVER ()::int AS total FROM ${from} WHERE ${sql.join([...where, ...conds], sql` AND `)} ORDER BY b.row_no LIMIT ${limit} OFFSET ${offset}`;
}

// ------------------------------------------------------------------------------------------------
// Eisenhower matrix (design module3 7.1)
// ------------------------------------------------------------------------------------------------

export const EISENHOWER_CELLS = ["q1", "q2", "q3", "q4"] as const;
export type EisenhowerCell = (typeof EISENHOWER_CELLS)[number];

interface EisCols {
  /** Both are plain booleans: a blank cell in a condition is "not met", never NULL, so every row falls in exactly one cell. */
  quad: SQL;
  imp: SQL;
  urg: SQL;
  /** Vietnam-time day of the date column of "Gấp theo ngày". */
  urgDay: SQL | null;
  total: SQL | null;
  name: SQL | null;
  /** True when a column of the two conditions is blank in the row (not counted for a condition that asks for blank on purpose). */
  miss: SQL;
}

const BLANK_OPS = new Set(["is_empty", "is_not_empty"]);

/** Resolves the columns of the two conditions (before the joins are written, so joined columns are folded). */
function prepareEisenhower(rs: Resolver, e: Eisenhower, today: string): EisCols {
  const efm: FieldMap = {};
  const missing: SQL[] = [];
  const blank = (x: SQL): SQL => sql`coalesce(btrim((${x})::text), '') IN ('', '[]')`;
  const walk = (n: FilterNode): void => {
    if ("and" in n) n.and.forEach(walk);
    else if ("or" in n) n.or.forEach(walk);
    else if (!BLANK_OPS.has(n.op) && efm[n.field]) missing.push(blank(efm[n.field]!.expr as SQL));
  };
  const cond = (node: FilterNode): SQL => {
    const norm = normalizeFilter(rs, node, efm);
    walk(norm);
    return sql`coalesce((${compileFilter(norm, efm) ?? sql`false`}), false)`;
  };
  const imp = cond(e.important);
  let urg: SQL;
  let urgDay: SQL | null = null;
  if (e.urgent.kind === "date") {
    const r = rs.resolve(e.urgent.field);
    if (r.col.kind !== "date" && r.col.kind !== "datetime") bad(`Cột "${r.col.name}" không phải cột ngày nên không dùng cho "Gấp theo ngày" được.`, { reason: "bad_eisenhower", column: r.col.name, column_kind: r.col.kind });
    urgDay = dayOf(r.expr, r.col.kind);
    missing.push(sql`(${r.expr}) IS NULL`);
    urg = sql`coalesce((${urgDay} <= (${today}::date + ${lit(e.urgent.days)}::int)), false)`;
  } else urg = cond(e.urgent.filter);
  let total: SQL | null = null;
  if (e.total_field) {
    const r = rs.resolve(e.total_field);
    if (r.col.kind !== "number") bad(`Cột "${r.col.name}" không phải cột số nên không cộng tổng được.`, { reason: "bad_eisenhower", column: r.col.name, column_kind: r.col.kind });
    total = sql`(${r.expr})::numeric`;
  }
  const name = e.name_field ? sql`(${rs.resolve(e.name_field).expr})::text` : null;
  const quad = sql`(CASE WHEN ${imp} AND ${urg} THEN 'q1' WHEN ${imp} THEN 'q2' WHEN ${urg} THEN 'q3' ELSE 'q4' END)`;
  return { quad, imp, urg, urgDay, total, name, miss: missing.length ? sql.join(missing, sql` OR `) : sql`false` };
}

const eisPlan = (p: PlanInput, e: Eisenhower): PlanInput => ({ ...flatPlan(p), measure: { agg: "count" }, outliers: undefined, eisenhower: e });

export interface EisenhowerSql {
  /** One row per (imp, urg) that has rows: imp, urg, n, s (sum of the total column, or null), miss. One statement, grouped. */
  counts: SQL;
  /** The first `perCell` rows of each cell: id, q, d (urgent day, only for "theo ngày"), nm (name, only when asked), rn. */
  rows: SQL;
  dated: boolean;
  range: Built["range"];
}

/**
 * The Eisenhower matrix in two statements: the numbers of the four cells (one grouped query over all rows, so the four cells always add up to the
 * rows left after the filters) and the first rows of each cell (a window query, `perCell` rows per cell). The cell of a row is decided here, in SQL.
 */
export function buildEisenhower(p: PlanInput, e: Eisenhower, o: { perCell: number; names: boolean }): EisenhowerSql {
  const { from, where, eis, range } = prepare(eisPlan(p, e));
  const c = eis!;
  const wh = sql.join(where, sql` AND `);
  const counts = sql`SELECT (${c.imp}) AS imp, (${c.urg}) AS urg, count(*)::int AS n, ${c.total ? sql`sum(${c.total})` : sql`NULL::numeric`} AS s, (count(*) FILTER (WHERE ${c.miss}))::int AS miss FROM ${from} WHERE ${wh} GROUP BY 1, 2`;
  const per = lit(Math.max(1, Math.min(100, Math.trunc(o.perCell))));
  const order = c.urgDay ? sql`${c.urgDay} ASC NULLS LAST, b.row_no DESC` : sql`b.row_no DESC`;
  const rows = sql`SELECT id, q, d, nm FROM (SELECT b.id AS id, ${c.quad} AS q, ${c.urgDay ? sql`(${c.urgDay})::text` : sql`NULL::text`} AS d, ${o.names && c.name ? c.name : sql`NULL::text`} AS nm, row_number() OVER (PARTITION BY ${c.quad} ORDER BY ${order}) AS rn FROM ${from} WHERE ${wh}) s WHERE rn <= ${per} ORDER BY q, rn`;
  return { counts, rows, dated: !!c.urgDay, range };
}

/** The rows of one cell (for "Xem các dòng" and CSV): same order as the cell in the chart; each row carries `total`. */
export function buildEisenhowerRowIds(p: PlanInput, e: Eisenhower, cell: EisenhowerCell, limit: number, offset: number): SQL {
  const { from, where, eis } = prepare(eisPlan(p, e));
  const c = eis!;
  const order = c.urgDay ? sql`${c.urgDay} ASC NULLS LAST, b.row_no DESC` : sql`b.row_no DESC`;
  return sql`SELECT b.id, b.row_no, count(*) OVER ()::int AS total FROM ${from} WHERE ${sql.join([...where, sql`${c.quad} = ${cell}`], sql` AND `)} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`;
}

export interface MetricRow {
  groups: { value: string | number | boolean | null; label: string }[];
  value: number | string | null;
  /** Rows of the source that fall in the group. */
  count: number;
  /** `compare`: the value of the same group in the earlier period, and the change from it (`change_pct` is a ratio: 0.25 = +25%, null when the earlier value is 0 or empty). */
  previous?: number | string | null;
  change?: number | null;
  change_pct?: number | null;
  /** `target`: the target of the group, the share reached (`achieved` is a ratio: 0.85 = 85%) and what is still missing (`gap`, negative when the target is exceeded). */
  target?: number | null;
  achieved?: number | null;
  gap?: number | null;
  /** The row that folds every group outside the top N (`top`): the measure computed over those rows, not a sum of group results. */
  other?: boolean;
  /** Derived metric: the error of the formula for this group (`#DIV/0!`...); `value` is null then. */
  error?: string;
}

export interface MetricTable {
  columns: { column: string; kind: ValueKind; bucket?: Bucket }[];
  value_type: ValueType;
  rows: MetricRow[];
  truncated: boolean;
}

/** The group values of one result row (`g0`, `g1`...) with readable labels: option ids as names, periods as readable labels. */
/** The values of the groups that read as an id (a User column, created by, modified by): the ids whose names the caller loads, then passes to `labelGroups`/`shape` as `names`. */
export function idGroupValues(b: Pick<Built, "groups">, raw: Record<string, unknown>[]): string[] {
  const out = new Set<string>();
  b.groups.forEach((g, i) => { if (g.kind === "uuid" && !g.bucket) for (const r of raw) if (typeof r[`g${i}`] === "string") out.add(r[`g${i}`] as string); });
  return [...out];
}

export function labelGroups(b: Pick<Built, "groups" | "fiscalStartMonth">, r: Record<string, unknown>, names?: ReadonlyMap<string, string>): MetricRow["groups"] {
  return b.groups.map((g, i) => {
    const v = r[`g${i}`] as string | boolean | null;
    if (v === null || v === undefined) return { value: null, label: "(Trống)" };
    if (g.bucket) return { value: v as string, label: bucketLabel(v as string, g.bucket, b.fiscalStartMonth) };
    if (g.kind === "enum") return { value: v as string, label: g.options?.find((o) => o.id === v)?.name ?? (v as string) };
    if (g.kind === "number") return { value: Number(v), label: String(Number(v)) };
    if (g.kind === "boolean") return { value: v as boolean, label: v ? "Có" : "Không" };
    if (g.kind === "uuid") return { value: v as string, label: names?.get(v as string) ?? String(v) };
    return { value: v as string, label: String(v) };
  });
}

/** Turns the rows Postgres returned into the answer: numbers as numbers, option ids as names, periods as readable labels. */
export function shape(b: Built, raw: Record<string, unknown>[], names?: ReadonlyMap<string, string>): MetricTable {
  const truncated = raw.length > b.limit;
  const rows = raw.slice(0, b.limit).map((r): MetricRow => {
    const groups = labelGroups(b, r, names);
    const val = r.value;
    return { groups, value: val === null || val === undefined ? null : b.valueType === "number" ? Number(val) : String(val), count: Number(r.n) };
  });
  return { columns: b.groups.map((g) => ({ column: g.column, kind: g.kind, ...(g.bucket ? { bucket: g.bucket } : {}) })), value_type: b.valueType, rows, truncated };
}

// ------------------------------------------------------------------------------------------------
// join diagnostics (design module3 section 3)
// ------------------------------------------------------------------------------------------------

export interface JoinDiagnosis {
  alias: string;
  table: string;
  kind: "link" | "key";
  /** Rows of the base table the person may read. */
  base_total: number;
  /** Rows that found a partner in the joined table: the ones the metric counts. */
  matched: number;
  unmatched: number;
  /** Key join: base rows with an empty key. */
  empty_key: number;
  /** Key join: keys with more than one row in the joined table. Link join: base rows with more than one link. */
  duplicate_groups: number;
  /** Rows of the joined table inside those groups (link join: links of those rows). */
  duplicate_rows: number;
  duplicate_sample: string[];
  /** True when duplicates exist: the joined columns were folded to one value per base row before the join, so no number is counted twice. */
  folded: boolean;
}

function joinCtes(base: MTable, j: PlanJoin): { with: SQL; kind: "link" | "key" } {
  const parts = joinParts(base, j);
  const bRef: TableRef = { alias: "b", data: "b.data", isBase: true };
  const rRef: TableRef = { alias: "r", data: "r.data", isBase: false };
  if (parts.link) {
    return {
      kind: "link",
      with: sql`bl AS (SELECT b.id, b.row_no, (SELECT count(*) FROM ${LINK_ELEMENTS(bRef, parts.link)} AS l(id) JOIN ${relOf(j.table)} r ON r.id = l.id::uuid AND ${j.table.scope("r")} AND r.deleted_at IS NULL)::int AS n FROM ${relOf(base)} b WHERE ${base.scope("b")} AND b.deleted_at IS NULL)`,
    };
  }
  const bk = keyOf(parts.pairs.map((p) => valueExpr(bRef, p.left)));
  const rk = keyOf(parts.pairs.map((p) => valueExpr(rRef, p.right)));
  return {
    kind: "key",
    with: sql`bk AS (SELECT b.id, b.row_no, ${bk} AS k FROM ${relOf(base)} b WHERE ${base.scope("b")} AND b.deleted_at IS NULL),
      jk AS (SELECT ${rk} AS k FROM ${relOf(j.table)} r WHERE ${j.table.scope("r")} AND r.deleted_at IS NULL),
      jg AS (SELECT k, count(*)::int AS n FROM jk WHERE k IS NOT NULL GROUP BY k)`,
  };
}

/** SQL of the diagnosis of one join: how many base rows found a partner, and where keys repeat. One row. */
export function diagnoseJoinSql(base: MTable, j: PlanJoin): SQL {
  const c = joinCtes(base, j);
  if (c.kind === "link") {
    return sql`WITH ${c.with} SELECT count(*)::int AS base_total, (count(*) FILTER (WHERE n > 0))::int AS matched, 0::int AS empty_key,
      (count(*) FILTER (WHERE n > 1))::int AS duplicate_groups, coalesce(sum(n) FILTER (WHERE n > 1), 0)::int AS duplicate_rows,
      coalesce((SELECT array_agg('#' || x.row_no) FROM (SELECT row_no FROM bl WHERE n > 1 ORDER BY n DESC, row_no LIMIT 5) x), '{}') AS duplicate_sample FROM bl`;
  }
  return sql`WITH ${c.with} SELECT (SELECT count(*) FROM bk)::int AS base_total,
      (SELECT count(*) FROM bk JOIN jg ON jg.k = bk.k)::int AS matched,
      (SELECT count(*) FROM bk WHERE k IS NULL)::int AS empty_key,
      (SELECT count(*) FROM jg WHERE n > 1)::int AS duplicate_groups,
      (SELECT coalesce(sum(n), 0) FROM jg WHERE n > 1)::int AS duplicate_rows,
      coalesce((SELECT array_agg(x.k) FROM (SELECT k FROM jg WHERE n > 1 ORDER BY n DESC, k LIMIT 5) x), '{}') AS duplicate_sample`;
}

export function shapeDiagnosis(j: PlanJoin, kind: "link" | "key", r: Record<string, unknown>): JoinDiagnosis {
  const total = Number(r.base_total);
  const matched = Number(r.matched);
  return {
    alias: j.alias,
    table: j.table.name,
    kind,
    base_total: total,
    matched,
    unmatched: total - matched,
    empty_key: Number(r.empty_key),
    duplicate_groups: Number(r.duplicate_groups),
    duplicate_rows: Number(r.duplicate_rows),
    duplicate_sample: (r.duplicate_sample as string[]) ?? [],
    folded: Number(r.duplicate_groups) > 0,
  };
}

export const joinKind = (j: PlanJoin): "link" | "key" => (j.link ? "link" : "key");

/** SQL listing base rows that found no partner in a join: id and row number, by row number. */
export function unmatchedSql(base: MTable, j: PlanJoin, limit: number, offset: number): SQL {
  const c = joinCtes(base, j);
  if (c.kind === "link") return sql`WITH ${c.with} SELECT id, row_no, count(*) OVER ()::int AS total FROM bl WHERE n = 0 ORDER BY row_no LIMIT ${limit} OFFSET ${offset}`;
  return sql`WITH ${c.with} SELECT bk.id, bk.row_no, count(*) OVER ()::int AS total FROM bk WHERE bk.k IS NULL OR NOT EXISTS (SELECT 1 FROM jg WHERE jg.k = bk.k) ORDER BY bk.row_no LIMIT ${limit} OFFSET ${offset}`;
}

/** Validates a join definition without running anything (used when a source is saved). */
export function checkJoin(base: MTable, j: PlanJoin): void {
  joinParts(base, j);
}
