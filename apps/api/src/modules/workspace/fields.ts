import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { AppError, type FilterNode } from "@soe/shared";
import { compileFilter, newId, type Executor, type FieldMap, type FieldSpec } from "@soe/db";
import { columnTypeDef, normalizeConfig, type ColCtx } from "../datahub/column-types";
import { CellError, type Stored } from "../datahub/types";
import { userIdsOf } from "../datahub/user-values";
import { currentRound } from "./approval";
import { emitTaskUpdated } from "./events";
import { loadList, nameKey, who } from "./lists";
import { assertPeople, logHistory, type Change, type Ctx, type Rights, type TaskRow } from "./tasks";
import { taskVisibleSql, viewerOf, type Viewer } from "./visibility";

/**
 * Custom fields of a task (design module10 3.3, Stage 10H). A list defines its own set; a task with no list uses the default set of its tree (the Manager's).
 * Three regions: `description` (the giver fills), `result` (the receiver and followers fill; a required field blocks "Báo xong"), `review` (the current approver fills, one
 * "phiếu duyệt" per approval chain; a required field blocks Duyệt and Trả lại). The type of a field is a column type of Module 2 and the SAME code (`columnTypeDef`)
 * checks, normalises, filters and sorts the value: nothing about the types is written here. A field is never deleted, only hidden; its values stay.
 */
export const FIELD_REGIONS = ["description", "result", "review"] as const;
export type FieldRegion = (typeof FIELD_REGIONS)[number];
export const MAX_FIELDS_PER_SET = 50;
/** Groups of Module 2 types a field may use (design 3.3): basic, select, contact, file. Link, lookup, rollup and formula need a real Datahub table. */
const ALLOWED_GROUPS = new Set(["basic", "select", "contact", "file"]);

const Id = z.uuid();
const invalid = (reason: string, message: string, details: Record<string, unknown> = {}): AppError => new AppError("validation_error", message, { reason, ...details });

export interface FieldDef {
  id: string;
  treeId: string;
  listId: string | null;
  region: FieldRegion;
  type: string;
  name: string;
  hint: string | null;
  required: boolean;
  defaultValue: unknown;
  config: Record<string, unknown>;
  position: number;
  hidden: boolean;
  version: number;
}

interface DefRaw {
  id: string; tree_id: string; list_id: string | null; region: FieldRegion; type: string; name: string; hint: string | null; required: boolean;
  default_value: unknown; config: Record<string, unknown>; position: number; hidden: boolean; version: number;
}
const defOf = (r: DefRaw): FieldDef => ({ id: r.id, treeId: r.tree_id, listId: r.list_id, region: r.region, type: r.type, name: r.name, hint: r.hint, required: r.required, defaultValue: r.default_value, config: r.config ?? {}, position: r.position, hidden: r.hidden, version: r.version });
const COLS = sql.raw("d.id, d.tree_id, d.list_id, d.region, d.type, d.name, d.hint, d.required, d.default_value, d.config, d.position, d.hidden, d.version");
const REGION_ORDER = sql.raw("CASE d.region WHEN 'description' THEN 1 WHEN 'result' THEN 2 ELSE 3 END");

export const FieldOut = z.object({
  id: Id,
  list_id: Id.nullable(),
  region: z.enum(FIELD_REGIONS),
  type: z.string(),
  name: z.string(),
  hint: z.string().nullable(),
  required: z.boolean(),
  default_value: z.unknown(),
  config: z.record(z.string(), z.unknown()),
  position: z.number().int(),
  hidden: z.boolean(),
  version: z.number().int(),
});
export const fieldOut = (d: FieldDef): z.infer<typeof FieldOut> => ({ id: d.id, list_id: d.listId, region: d.region, type: d.type, name: d.name, hint: d.hint, required: d.required, default_value: d.defaultValue ?? null, config: d.config, position: d.position, hidden: d.hidden, version: d.version });

// ---- types and values: Module 2's code ------------------------------------------------------------------------------------------------------------

const colOf = (d: Pick<FieldDef, "name" | "config">): ColCtx => ({ key: "v", name: d.name, config: d.config });

/** Is this column type allowed for a field? Same registry as Datahub, so a new type added there is here too. */
export function assertFieldType(type: string): void {
  let ok = false;
  try {
    const t = columnTypeDef(type);
    ok = t.available && t.writable && !t.virtual && ALLOWED_GROUPS.has(t.group);
  } catch {
    ok = false;
  }
  if (!ok) throw invalid("field_type_not_allowed", "Kiểu trường này không dùng được ở Workhub (chỉ nhóm Cơ bản, Lựa chọn, Liên hệ, File).", { type });
}

/** The config of a type, normalised by Module 2 (select options get ids). A person field takes no per-person attributes. */
function configFor(type: string, raw: unknown): Record<string, unknown> {
  const cfg = normalizeConfig(type, raw ?? undefined);
  if (type === "user" && cfg.attrs !== undefined) throw invalid("field_config_invalid", "Trường người dùng ở Workhub không có thuộc tính theo người.");
  return cfg;
}

/** Validates and normalises one value with the column type; `null` for empty. */
export function parseFieldValue(d: Pick<FieldDef, "id" | "type" | "name" | "config">, raw: unknown): Stored {
  try {
    return columnTypeDef(d.type).parse(raw, colOf(d));
  } catch (e) {
    if (e instanceof CellError) throw invalid("field_value_invalid", `Trường "${d.name}": ${e.message}`, { field_id: d.id, field: d.name });
    throw e;
  }
}

/** An empty value, for the "required" rule: nothing, an empty text or list, or an unticked checkbox. */
export function isEmptyValue(type: string, v: unknown): boolean {
  if (v === null || v === undefined || v === "") return true;
  if (Array.isArray(v)) return v.length === 0;
  return type === "checkbox" && v === false;
}

// ---- which fields a task has ------------------------------------------------------------------------------------------------------------------------

/** The fields a task has: its list's set, or (no list) the default set of its tree. Hidden ones only when asked. */
export async function defsOfTask(db: Executor, t: Pick<TaskRow, "listId" | "assignerId">, o: { hidden?: boolean } = {}): Promise<FieldDef[]> {
  const live = o.hidden ? sql`true` : sql`NOT d.hidden`;
  const where = t.listId
    ? sql`d.list_id = ${t.listId}::uuid`
    : sql`d.list_id IS NULL AND d.tree_id = (SELECT manager_id FROM org_memberships WHERE user_id = ${t.assignerId}::uuid AND valid_to IS NULL LIMIT 1)`;
  const r = await db.execute(sql`SELECT ${COLS} FROM ws_field_defs d WHERE /*scope:system*/ d.deleted_at IS NULL AND ${live} AND ${where} ORDER BY ${REGION_ORDER}, d.position, d.id`);
  return (r.rows as unknown as DefRaw[]).map(defOf);
}

/** The visible fields of one list (template saving and list duplication read them here). */
export const listFieldDefs = (db: Executor, listId: string): Promise<FieldDef[]> => defsOfSet(db, { listId, treeId: "" });

async function defsOfSet(db: Executor, set: { listId: string | null; treeId: string }, o: { hidden?: boolean } = {}): Promise<FieldDef[]> {
  const live = o.hidden ? sql`true` : sql`NOT d.hidden`;
  const where = set.listId ? sql`d.list_id = ${set.listId}::uuid` : sql`d.list_id IS NULL AND d.tree_id = ${set.treeId}::uuid`;
  const r = await db.execute(sql`SELECT ${COLS} FROM ws_field_defs d WHERE /*scope:system*/ d.deleted_at IS NULL AND ${live} AND ${where} ORDER BY ${REGION_ORDER}, d.position, d.id`);
  return (r.rows as unknown as DefRaw[]).map(defOf);
}

/** A new task starts with the default values of its fields (Description and Result). Called by `createTask`; people and files have no default. */
export async function applyFieldDefaults(ctx: Pick<Ctx, "db" | "actor">, t: Pick<TaskRow, "id" | "listId" | "assignerId">): Promise<void> {
  const where = t.listId
    ? sql`d.list_id = ${t.listId}::uuid`
    : sql`d.list_id IS NULL AND d.tree_id = (SELECT manager_id FROM org_memberships WHERE user_id = ${t.assignerId}::uuid AND valid_to IS NULL LIMIT 1)`;
  await ctx.db.execute(sql`INSERT INTO ws_field_values (task_id, field_id, round, value, version, updated_by) /*scope:system*/
    SELECT ${t.id}::uuid, d.id, 0, d.default_value, 1, ${ctx.actor.userId}::uuid FROM ws_field_defs d
    WHERE d.deleted_at IS NULL AND NOT d.hidden AND d.default_value IS NOT NULL AND d.region IN ('description', 'result') AND ${where}`);
}

/** A recurring task keeps the values of the Description region; Result and Review start empty (design 3.7). */
export async function copyDescriptionFields(ctx: Pick<Ctx, "db" | "actor">, fromId: string, toId: string): Promise<void> {
  await ctx.db.execute(sql`INSERT INTO ws_field_values (task_id, field_id, round, value, version, updated_by) /*scope:system*/
    SELECT ${toId}::uuid, v.field_id, 0, v.value, 1, ${ctx.actor.userId}::uuid FROM ws_field_values v JOIN ws_field_defs d ON d.id = v.field_id
    WHERE v.task_id = ${fromId}::uuid AND v.round = 0 AND d.region = 'description'`);
}

// ---- who may fill which region --------------------------------------------------------------------------------------------------------------------

/** Description: the giver's side. Result: the receiver, the followers and the giver's side. Review: the current approver while the task waits for approval. */
export function canFillRegion(region: FieldRegion, v: Pick<Viewer, "userId">, t: Pick<TaskRow, "status" | "currentApproverId" | "assigneeId">, r: Pick<Rights, "full" | "self" | "isAssignee" | "isWatcher">): boolean {
  if (region === "description") return r.full || r.self;
  if (region === "result") return r.full || r.isAssignee || r.isWatcher || r.self;
  return t.status === "review" && t.currentApproverId === v.userId && t.assigneeId !== v.userId;
}

// ---- reading values ---------------------------------------------------------------------------------------------------------------------------------

interface ValueRaw { field_id: string; round: number; value: unknown; version: number }

/** The latest value of each field of a task (the review region: the latest chain that has one). */
async function valuesOf(db: Executor, taskId: string): Promise<Map<string, ValueRaw>> {
  const r = await db.execute(sql`SELECT DISTINCT ON (field_id) field_id, round, value, version FROM ws_field_values WHERE /*scope:system*/ task_id = ${taskId}::uuid ORDER BY field_id, round DESC`);
  return new Map((r.rows as unknown as ValueRaw[]).map((x) => [x.field_id, x]));
}

export const FieldValueOut = FieldOut.extend({
  value: z.unknown(),
  /** File fields only: name and size of each file the value holds (download with `workspace.task.attachment.url`). */
  files: z.array(z.object({ id: Id, filename: z.string(), size_bytes: z.number().int() })).optional(),
  /** The value as a person reads it (select names instead of option ids). */
  label: z.unknown(),
  round: z.number().int(),
  can_edit: z.boolean(),
});

/** What `workspace.task.get` returns for the fields: every visible field of the task with its value and whether the caller fills it now. */
export async function fieldsOfTask(ctx: Ctx, v: Viewer, t: TaskRow, r: Rights, o: { readOnly?: boolean } = {}): Promise<z.infer<typeof FieldValueOut>[]> {
  const defs = await defsOfTask(ctx.db, t);
  if (defs.length === 0) return [];
  const vals = await valuesOf(ctx.db, t.id);
  // The names of the files held by file fields.
  const fileIds = [...new Set(defs.filter((d) => d.type === "attachment").flatMap((d) => { const x = vals.get(d.id)?.value; return Array.isArray(x) ? (x as string[]) : []; }))];
  const meta = new Map<string, { id: string; filename: string; size_bytes: number }>();
  if (fileIds.length > 0) {
    const r = await ctx.db.execute(sql`SELECT id, filename, size_bytes::int AS size_bytes FROM files WHERE /*scope:system*/ id = ANY(${`{${fileIds.join(",")}}`}::uuid[]) AND deleted_at IS NULL`);
    for (const f of r.rows as { id: string; filename: string; size_bytes: number }[]) meta.set(f.id, f);
  }
  return defs.map((d) => {
    const x = vals.get(d.id);
    const value = (x?.value ?? null) as Stored;
    const td = columnTypeDef(d.type);
    const files = d.type === "attachment" && Array.isArray(value) ? { files: (value as string[]).flatMap((id) => meta.get(id) ?? []) } : {};
    return { ...fieldOut(d), ...files, value, label: value === null ? null : (td.toLabel ? td.toLabel(value, colOf(d)) : value), round: x?.round ?? 0, can_edit: !o.readOnly && canFillRegion(d.region, v, t, r) };
  });
}

// ---- writing values ---------------------------------------------------------------------------------------------------------------------------------

/** The key of a value in a request: the id of the field, or its name (as the AI writes it). */
function resolveDef(defs: FieldDef[], key: string): FieldDef {
  const hit = Id.safeParse(key).success ? defs.find((d) => d.id === key) : defs.find((d) => nameKey(d.name) === nameKey(key));
  if (!hit) throw invalid("field_not_found", `Việc này không có trường "${key}".`, { field: key });
  return hit;
}

async function assertNewFilesAreMine(ctx: Ctx, userId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const r = await ctx.db.execute(sql`SELECT id FROM files WHERE /*scope:system*/ id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND owner_id = ${userId}::uuid AND status = 'ready' AND deleted_at IS NULL`);
  const ok = new Set((r.rows as { id: string }[]).map((x) => x.id));
  const bad = ids.filter((x) => !ok.has(x));
  if (bad.length > 0) throw invalid("attachment_invalid", "File không có, chưa tải xong, hoặc không phải của bạn.", { file_ids: bad });
}

/**
 * Sets values of fields of a task (`values`: field id or name -> value; null or empty clears). Each field is checked against its region (who fills it), then
 * by the column type of Module 2. A review value goes to the current approval chain. One history row per changed value (`field:<id>`, review: `field:<id>:<round>`).
 * Nothing is written when any value is refused (the command runs in one transaction).
 */
export async function setTaskFields(ctx: Ctx, v: Viewer, t: TaskRow, r: Rights, values: Record<string, unknown>, o: { emit?: boolean } = {}): Promise<Change[]> {
  const keys = Object.keys(values);
  if (keys.length === 0) return [];
  const defs = await defsOfTask(ctx.db, t);
  let round: number | null = null;
  const plan: { def: FieldDef; stored: Stored; round: number }[] = [];
  const seen = new Set<string>();
  for (const key of keys) {
    const d = resolveDef(defs, key);
    if (seen.has(d.id)) throw invalid("field_duplicate", `Trường "${d.name}" xuất hiện hai lần trong yêu cầu.`, { field: d.name });
    seen.add(d.id);
    if (!canFillRegion(d.region, v, t, r)) {
      throw new AppError("forbidden", d.region === "review" ? "Chỉ người duyệt hiện tại điền được phiếu duyệt." : "Bạn không điền được trường này.", { reason: "field_forbidden", field: d.name, region: d.region });
    }
    const stored = parseFieldValue(d, values[key]);
    if (d.region === "review") round ??= await currentRound(ctx.db, t.id);
    plan.push({ def: d, stored: isEmptyValue(d.type, stored) ? null : stored, round: d.region === "review" ? round! : 0 });
  }
  // People must be in the tree and may use Workhub; files are the writer's own (a file id already in the value stays, whoever put it there).
  const people = [...new Set(plan.flatMap((p) => (p.def.type === "user" && p.stored !== null ? userIdsOf(p.stored) : [])))];
  if (people.length > 0) await assertPeople(ctx, people);
  const old = await ctx.db.execute(sql`SELECT field_id, round, value FROM ws_field_values WHERE /*scope:system*/ task_id = ${t.id}::uuid AND field_id = ANY(${`{${plan.map((p) => p.def.id).join(",")}}`}::uuid[])`);
  const oldOf = new Map((old.rows as { field_id: string; round: number; value: unknown }[]).map((x) => [`${x.field_id}:${x.round}`, x.value ?? null]));
  const changes: Change[] = [];
  for (const p of plan) {
    const before = oldOf.get(`${p.def.id}:${p.round}`) ?? null;
    if (JSON.stringify(before) === JSON.stringify(p.stored)) continue;
    if (p.def.type === "attachment" && Array.isArray(p.stored)) {
      const had = new Set(Array.isArray(before) ? (before as string[]) : []);
      await assertNewFilesAreMine(ctx, v.userId, (p.stored as string[]).filter((x) => !had.has(x)));
    }
    if (p.stored === null) {
      await ctx.db.execute(sql`DELETE FROM ws_field_values WHERE /*scope:system*/ task_id = ${t.id}::uuid AND field_id = ${p.def.id}::uuid AND round = ${p.round}`);
    } else {
      await ctx.db.execute(sql`INSERT INTO ws_field_values (task_id, field_id, round, value, version, updated_by) /*scope:system*/
        VALUES (${t.id}::uuid, ${p.def.id}::uuid, ${p.round}, ${JSON.stringify(p.stored)}::jsonb, 1, ${ctx.actor.userId}::uuid)
        ON CONFLICT (task_id, field_id, round) DO UPDATE SET value = EXCLUDED.value, version = ws_field_values.version + 1, updated_at = now(), updated_by = EXCLUDED.updated_by`);
    }
    changes.push({ field: p.def.region === "review" ? `field:${p.def.id}:${p.round}` : `field:${p.def.id}`, old: before, new: p.stored });
  }
  await logHistory(ctx, t.id, changes);
  if (changes.length > 0) {
    ctx.audit({ type: "ws_task", id: t.id, details: { action: "fields", fields: changes.length } });
    if (o.emit !== false) await emitTaskUpdated(ctx, t, changes);
  }
  return changes;
}

/**
 * A required field of the region must have a value before the step: "Báo xong" (region `result`), Duyệt and Trả lại (`review`, the value of the chain `round`).
 * The error lists every missing field. Hidden fields never block.
 */
export async function assertRequiredFilled(ctx: Pick<Ctx, "db">, t: Pick<TaskRow, "id" | "listId" | "assignerId">, region: FieldRegion, round = 0): Promise<void> {
  const where = t.listId
    ? sql`d.list_id = ${t.listId}::uuid`
    : sql`d.list_id IS NULL AND d.tree_id = (SELECT manager_id FROM org_memberships WHERE user_id = ${t.assignerId}::uuid AND valid_to IS NULL LIMIT 1)`;
  const r = await ctx.db.execute(sql`SELECT d.id, d.name, d.type, v.value FROM ws_field_defs d
    LEFT JOIN ws_field_values v ON v.field_id = d.id AND v.task_id = ${t.id}::uuid AND v.round = ${round}
    WHERE /*scope:system*/ d.deleted_at IS NULL AND NOT d.hidden AND d.required AND d.region = ${region} AND ${where} ORDER BY d.position, d.id`);
  const missing = (r.rows as { id: string; name: string; type: string; value: unknown }[]).filter((x) => isEmptyValue(x.type, x.value));
  if (missing.length === 0) return;
  const what = region === "result" ? "Báo xong" : "Duyệt hoặc Trả lại";
  throw invalid("required_fields_missing", `Còn trường bắt buộc chưa điền, chưa ${what} được: ${missing.map((m) => m.name).join(", ")}.`, { region, fields: missing.map((m) => ({ id: m.id, name: m.name })) });
}

// ---- list, filter, sort, group over a field --------------------------------------------------------------------------------------------------------

/** Field name of a custom field in the filter and sort of `workspace.task.list`: `cf_` and the id without dashes. */
export const cfName = (id: string): string => `cf_${id.replace(/-/g, "")}`;
const CF_RE = /^cf_([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/;
export const cfIdOf = (name: string): string | null => {
  const m = CF_RE.exec(name);
  return m ? m.slice(1).join("-") : null;
};

/** The custom fields a filter or a sort names (`cf_<id>`). */
export function cfRefs(filter: FilterNode | null | undefined, sort: string | null | undefined): string[] {
  const ids = new Set<string>();
  const walk = (n: FilterNode): void => {
    if ("and" in n) n.and.forEach(walk);
    else if ("or" in n) n.or.forEach(walk);
    else {
      const id = cfIdOf(n.field);
      if (id) ids.add(id);
    }
  };
  if (filter) walk(filter);
  for (const part of (sort ?? "").split(",")) {
    const id = cfIdOf(part.split(":")[0]!.trim());
    if (id) ids.add(id);
  }
  return [...ids];
}

/** The fields of the caller's tree with these ids (hidden ones too: their values stay filterable). */
export async function loadCfDefs(ctx: Pick<Ctx, "db" | "access">, ids: string[]): Promise<FieldDef[]> {
  if (ids.length === 0) return [];
  const p = await ctx.access.requirePrincipal();
  if (!p.managerId) return [];
  const r = await ctx.db.execute(sql`SELECT ${COLS} FROM ws_field_defs d WHERE /*scope:system*/ d.deleted_at IS NULL AND d.tree_id = ${p.managerId}::uuid AND d.id = ANY(${`{${ids.join(",")}}`}::uuid[])`);
  return (r.rows as unknown as DefRaw[]).map(defOf);
}

/** The value of a field of the task `a` as a typed SQL expression, from the SAME type code Datahub uses (`expr`, `sortExpr` of the column type; key `v`). */
function valueExpr(d: FieldDef, a: SQL, pick: (key: string) => SQL): SQL {
  return sql`(SELECT ${pick("v")} FROM (SELECT jsonb_build_object('v', fv.value) AS data FROM ws_field_values fv WHERE /*scope:system*/ fv.task_id = ${a}.id AND fv.field_id = ${d.id}::uuid ORDER BY fv.round DESC LIMIT 1) q)`;
}

/** Filter and sort specs of custom fields over the task alias `a`. A type that cannot be filtered or sorted is left out (Module 2 says which). */
export function cfFieldMap(defs: FieldDef[], a: SQL): FieldMap {
  const map: FieldMap = {};
  for (const d of defs) {
    const td = columnTypeDef(d.type);
    if (!td.fieldType) continue;
    const sortInner = td.sortable ? td.sortExpr?.(colOf(d)) : null;
    const spec: FieldSpec = {
      type: td.fieldType,
      expr: valueExpr(d, a, (k) => td.expr(k)),
      ...(sortInner ? { sortExpr: valueExpr(d, a, () => sortInner) } : {}),
      sortable: td.sortable,
      selectable: false,
      ...(td.fieldType === "enum" ? { values: ((d.config.options as { id: string }[] | undefined) ?? []).map((o) => o.id) } : {}),
    };
    map[cfName(d.id)] = spec;
  }
  return map;
}

/** The custom-field conditions of the top-level `and` chain of a filter, as one condition over the alias given by the visibility branches (pushed into each branch). */
export function cfPushdown(filter: FilterNode | null | undefined, defs: FieldDef[]): ((a: SQL) => SQL) | null {
  const conds: FilterNode[] = [];
  const walk = (n: FilterNode): void => {
    if ("and" in n) n.and.forEach(walk);
    else if (!("or" in n) && cfIdOf(n.field)) conds.push(n);
  };
  if (filter) walk(filter);
  if (conds.length === 0) return null;
  return (a) => compileFilter({ and: conds }, cfFieldMap(defs, a)) ?? sql`true`;
}

export const FieldGroupsInput = z.object({
  field_id: Id,
  list_id: Id.optional(),
  status: z.enum(["open", "closed", "all"]).default("open"),
  assignee_id: Id.optional(),
});

/** Counts of the tasks the caller sees, grouped by the value of one field (a multi-select counts a task in each of its values; no value = `null`). */
export async function fieldGroups(ctx: Ctx, i: z.output<typeof FieldGroupsInput>) {
  const v = await viewerOf(ctx);
  const [d] = await loadCfDefs(ctx, [i.field_id]);
  if (!d) throw new AppError("not_found", "Không tìm thấy trường này.");
  const td = columnTypeDef(d.type);
  const seen = taskVisibleSql(v, { status: i.status, ...(i.list_id ? { listIds: [i.list_id] } : {}), ...(i.assignee_id ? { assigneeIds: [i.assignee_id] } : {}) });
  const val = sql`(SELECT fv.value FROM ws_field_values fv WHERE /*scope:system*/ fv.task_id = t.id AND fv.field_id = ${d.id}::uuid ORDER BY fv.round DESC LIMIT 1)`;
  const multi = td.fieldType === "set";
  const res = multi
    ? await ctx.db.execute(sql`SELECT x.value AS value, count(*)::int AS n FROM ws_tasks t LEFT JOIN LATERAL jsonb_array_elements_text(coalesce(${val}, '[]'::jsonb)) AS x(value) ON true WHERE t.id IN (${seen}) GROUP BY x.value`)
    : await ctx.db.execute(sql`SELECT ${val} AS value, count(*)::int AS n FROM ws_tasks t WHERE t.id IN (${seen}) GROUP BY 1`);
  const options = (d.config.options as { id: string; name: string }[] | undefined) ?? [];
  const rank = (x: unknown): number => (options.length ? (options.findIndex((o) => o.id === x) + 1 || 9999) : 0);
  const groups = (res.rows as { value: unknown; n: number }[])
    .map((g) => ({ value: g.value ?? null, label: g.value === null || g.value === undefined ? null : (options.find((o) => o.id === g.value)?.name ?? g.value), count: g.n }))
    .sort((a, b) => (a.value === null ? 1 : b.value === null ? -1 : rank(a.value) - rank(b.value) || String(a.value).localeCompare(String(b.value))));
  return { field_id: d.id, groups };
}

export const FieldValuesInput = z.object({
  field_id: Id,
  list_id: Id.optional(),
  status: z.enum(["open", "closed", "all"]).default("all"),
});

/** The most tasks `fieldValues` returns; the caller is told when there are more. */
export const FIELD_VALUES_CAP = 5000;

/**
 * The value of one field on each task the caller sees (optionally of one list), for grouping, filtering and sorting a list by that field. Tasks with no value are
 * left out. Goes through the shared visibility function, like `fieldGroups`.
 */
export async function fieldValues(ctx: Ctx, i: z.output<typeof FieldValuesInput>) {
  const v = await viewerOf(ctx);
  const [d] = await loadCfDefs(ctx, [i.field_id]);
  if (!d) throw new AppError("not_found", "Không tìm thấy trường này.");
  const seen = taskVisibleSql(v, { status: i.status, ...(i.list_id ? { listIds: [i.list_id] } : {}) });
  const res = await ctx.db.execute(sql`SELECT t.id AS task_id, x.value AS value FROM ws_tasks t
    CROSS JOIN LATERAL (SELECT fv.value FROM ws_field_values fv WHERE /*scope:system*/ fv.task_id = t.id AND fv.field_id = ${d.id}::uuid ORDER BY fv.round DESC LIMIT 1) x
    WHERE t.id IN (${seen}) ${i.list_id ? sql`AND t.list_id = ${i.list_id}::uuid` : sql``} LIMIT ${FIELD_VALUES_CAP + 1}`);
  const rows = res.rows as { task_id: string; value: unknown }[];
  return { field_id: d.id, items: rows.slice(0, FIELD_VALUES_CAP), truncated: rows.length > FIELD_VALUES_CAP };
}

// ---- definitions: list, create, change, order, hide ----------------------------------------------------------------------------------------------------

/** The set a request names: a list (the caller opens it, or manages it to change) or the default set of the caller's tree (any member reads; only its Manager changes). */
async function setOf(ctx: Ctx, listId: string | undefined, need: "read" | "write"): Promise<{ listId: string | null; treeId: string }> {
  if (listId) {
    const a = await loadList(ctx, listId, need === "write" ? "manage" : "open");
    return { listId, treeId: a.list.treeId ?? a.p.managerId ?? "" };
  }
  const { v, p } = await who(ctx);
  if (!p.managerId) throw invalid("no_tree", "Bạn chưa thuộc cây tổ chức nào.");
  if (need === "write" && !(v.isManager && p.managerId === v.userId)) throw new AppError("forbidden", "Chỉ Manager của cây đặt được bộ trường mặc định của cây.");
  return { listId: null, treeId: p.managerId };
}

async function loadDef(ctx: Ctx, id: string): Promise<FieldDef> {
  const r = await ctx.db.execute(sql`SELECT ${COLS} FROM ws_field_defs d WHERE /*scope:system*/ d.id = ${id}::uuid AND d.deleted_at IS NULL`);
  const row = r.rows[0] as unknown as DefRaw | undefined;
  if (!row) throw new AppError("not_found", "Không tìm thấy trường này.");
  const d = defOf(row);
  // A field of someone else's tree or of a list the caller cannot open is "not found", with no hint that it exists.
  if (d.listId) await loadList(ctx, d.listId, "open");
  else if ((await ctx.access.requirePrincipal()).managerId !== d.treeId) throw new AppError("not_found", "Không tìm thấy trường này.");
  return d;
}

async function assertNameFree(db: Executor, set: { listId: string | null; treeId: string }, name: string, exceptId?: string): Promise<string> {
  const key = nameKey(name);
  if (!key) throw invalid("name_empty", "Tên trường không được để trống.");
  const where = set.listId ? sql`d.list_id = ${set.listId}::uuid` : sql`d.list_id IS NULL AND d.tree_id = ${set.treeId}::uuid`;
  const except = exceptId ? sql` AND d.id <> ${exceptId}::uuid` : sql``;
  const r = await db.execute(sql`SELECT 1 FROM ws_field_defs d WHERE /*scope:system*/ d.deleted_at IS NULL AND NOT d.hidden AND d.name_key = ${key} AND ${where}${except} LIMIT 1`);
  if (r.rows.length > 0) throw invalid("field_name_taken", `Đã có trường tên "${name}" ở đây.`, { name });
  return key;
}

/** A default value is parsed by the type; a person or a file cannot be a default. */
function parseDefault(d: Pick<FieldDef, "id" | "type" | "name" | "config">, raw: unknown): unknown {
  if (raw === undefined || raw === null || raw === "") return null;
  if (d.type === "user" || d.type === "attachment") throw invalid("default_not_supported", "Trường người dùng và file không có giá trị mặc định.", { field: d.name });
  return parseFieldValue(d, raw);
}

export const ListFieldsInput = z.object({ list_id: Id.optional(), include_hidden: z.coerce.boolean().default(false) });

export async function listFields(ctx: Ctx, i: z.output<typeof ListFieldsInput>) {
  const set = await setOf(ctx, i.list_id, "read");
  const defs = await defsOfSet(ctx.db, set, { hidden: i.include_hidden });
  return { list_id: set.listId, items: defs.map(fieldOut) };
}

export const CreateFieldInput = z.object({
  list_id: Id.optional().describe("List của trường; để trống = bộ trường mặc định của cây (Manager đặt)."),
  region: z.enum(FIELD_REGIONS),
  type: z.string().min(1).max(30).describe("Kiểu cột của Module 2: text, long_text, number, currency, percent, date, datetime, checkbox, rating, single_select, multi_select, user, email, phone, url, attachment."),
  name: z.string().trim().min(1, "Tên trường không được để trống.").max(100),
  hint: z.string().trim().max(300).nullish(),
  required: z.boolean().default(false),
  default_value: z.unknown().optional(),
  config: z.record(z.string(), z.unknown()).optional().describe("Cấu hình của kiểu (ví dụ lựa chọn: {options:[{name,color?}]})."),
});

export async function createField(ctx: Ctx, i: z.output<typeof CreateFieldInput>): Promise<FieldDef> {
  const set = await setOf(ctx, i.list_id, "write");
  assertFieldType(i.type);
  const config = configFor(i.type, i.config);
  const key = await assertNameFree(ctx.db, set, i.name);
  const all = await defsOfSet(ctx.db, set, { hidden: true });
  if (all.length >= MAX_FIELDS_PER_SET) throw invalid("too_many_fields", `Một bộ trường có tối đa ${MAX_FIELDS_PER_SET} trường (kể cả trường đã ẩn).`);
  const id = newId();
  const draft = { id, type: i.type, name: i.name, config };
  const def = parseDefault(draft, i.default_value);
  const position = all.reduce((m, d) => Math.max(m, d.position), -1) + 1;
  await ctx.db.execute(sql`INSERT INTO ws_field_defs (id, created_by, updated_by, tree_id, list_id, region, type, name, name_key, hint, required, default_value, config, position) /*scope:system*/
    VALUES (${id}::uuid, ${ctx.actor.userId}::uuid, ${ctx.actor.userId}::uuid, ${set.treeId}::uuid, ${set.listId}, ${i.region}, ${i.type}, ${i.name}, ${key}, ${i.hint ?? null}, ${i.required},
      ${def === null ? null : JSON.stringify(def)}::jsonb, ${JSON.stringify(config)}::jsonb, ${position})`);
  ctx.audit({ type: "ws_field", id, details: { action: "create", region: i.region, type: i.type, list_id: set.listId } });
  return loadDef(ctx, id);
}

export const UpdateFieldInput = z.object({
  id: Id,
  name: z.string().trim().min(1, "Tên trường không được để trống.").max(100).optional(),
  hint: z.string().trim().max(300).nullish(),
  required: z.boolean().optional(),
  default_value: z.unknown().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  version: z.coerce.number().int().min(1).optional(),
});

/** Rename, hint, required, default, config (options). Region and type never change. The tasks already done keep their values untouched (nothing is rewritten). */
export async function updateField(ctx: Ctx, i: z.output<typeof UpdateFieldInput>): Promise<FieldDef> {
  const d = await loadDef(ctx, i.id);
  const set = await setOf(ctx, d.listId ?? undefined, "write");
  if (d.hidden) throw invalid("field_hidden", "Trường đang ẩn: bỏ ẩn trước khi sửa.");
  if (i.version !== undefined && i.version !== d.version) throw new AppError("conflict", undefined, { current_version: d.version, sent_version: i.version });
  const config = i.config !== undefined ? configFor(d.type, i.config) : d.config;
  const name = i.name ?? d.name;
  const key = i.name !== undefined ? await assertNameFree(ctx.db, set, i.name, d.id) : nameKey(d.name);
  const probe = { id: d.id, type: d.type, name, config };
  // A new default is checked by the type; an old default must still fit a changed config (an option removed), else the caller names a new one.
  const def = i.default_value !== undefined ? parseDefault(probe, i.default_value) : d.defaultValue === null || d.defaultValue === undefined ? null : parseDefaultKept(probe, d.defaultValue);
  const required = i.required ?? d.required;
  const hint = i.hint !== undefined ? i.hint : d.hint;
  await ctx.db.execute(sql`UPDATE ws_field_defs SET name = ${name}, name_key = ${key}, hint = ${hint}, required = ${required}, default_value = ${def === null ? null : JSON.stringify(def)}::jsonb,
    config = ${JSON.stringify(config)}::jsonb, version = version + 1, updated_at = now(), updated_by = ${ctx.actor.userId}::uuid WHERE /*scope:system*/ id = ${d.id}::uuid`);
  ctx.audit({ type: "ws_field", id: d.id, details: { action: "update" } });
  return loadDef(ctx, d.id);
}

function parseDefaultKept(d: Pick<FieldDef, "id" | "type" | "name" | "config">, kept: unknown): unknown {
  try {
    return parseFieldValue(d, kept);
  } catch (e) {
    if (e instanceof AppError) throw invalid("default_invalid_for_config", `Giá trị mặc định của "${d.name}" không còn hợp lệ với cấu hình mới: đặt lại giá trị mặc định.`, { field: d.name });
    throw e;
  }
}

export const ReorderFieldsInput = z.object({ list_id: Id.optional(), ids: z.array(Id).min(1).max(MAX_FIELDS_PER_SET) });

/** The order of the visible fields of a set (all three regions together; each region shows its own in that order). `ids` names every visible field once. */
export async function reorderFields(ctx: Ctx, i: z.output<typeof ReorderFieldsInput>): Promise<{ ids: string[] }> {
  const set = await setOf(ctx, i.list_id, "write");
  const have = new Set((await defsOfSet(ctx.db, set)).map((d) => d.id));
  if (new Set(i.ids).size !== i.ids.length || i.ids.length !== have.size || i.ids.some((x) => !have.has(x))) throw invalid("reorder_invalid", "Danh sách trường phải gồm đủ các trường đang hiện của bộ này.");
  for (const [n, id] of i.ids.entries()) await ctx.db.execute(sql`UPDATE ws_field_defs SET position = ${n}, version = version + 1, updated_at = now() WHERE /*scope:system*/ id = ${id}::uuid`);
  ctx.audit({ type: "ws_field", id: i.ids[0]!, details: { action: "reorder", list_id: set.listId } });
  return { ids: i.ids };
}

export const HideFieldInput = z.object({ id: Id, hidden: z.boolean() });

/** "Xoá" a field is hiding it: the values stay, the field leaves the screens and no longer blocks a step. Showing it again needs a free name. */
export async function hideField(ctx: Ctx, i: z.output<typeof HideFieldInput>): Promise<FieldDef> {
  const d = await loadDef(ctx, i.id);
  const set = await setOf(ctx, d.listId ?? undefined, "write");
  if (d.hidden === i.hidden) return d;
  if (!i.hidden) await assertNameFree(ctx.db, set, d.name, d.id);
  await ctx.db.execute(sql`UPDATE ws_field_defs SET hidden = ${i.hidden}, version = version + 1, updated_at = now(), updated_by = ${ctx.actor.userId}::uuid WHERE /*scope:system*/ id = ${d.id}::uuid`);
  ctx.audit({ type: "ws_field", id: d.id, details: { action: i.hidden ? "hide" : "unhide" } });
  return loadDef(ctx, d.id);
}

