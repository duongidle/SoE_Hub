import { sql } from "drizzle-orm";
import { AppError } from "@soe/shared";
import { newId, SYSTEM_USER_ID, writeAudit, type Db, type Executor } from "@soe/db";
import type { Logger } from "pino";
import { assertRoleOfSet } from "../datahub/column-roles";
import { columnTx } from "../datahub/change-queue";
import { setShareOptions } from "../datahub/split-ops";
import { addTemplateColumn, createTemplateCore, masterAccess, setTemplateColumnRole } from "../datahub/template-ops";
import { loadTemplate, systemCtx, workerEmit, type Emit } from "../datahub/template-sync";
import { readSetting, type SettingDef } from "../system/settings-catalog";
import { writeSetting } from "../notification/due-engine";
import { ensureDealDashboardForTree, patchForecastMatchForAllTrees } from "./default-dashboard";
import { BUILTIN_DEFAULT_SET, DefaultColumnSchema, DefaultSetSchema, EXTERNAL_ID_COLUMN, KPI_DATA_COLUMN, KPI_TONG, DOANH_THU_TEAM, DOANH_THU_TEAM_DESCRIPTION, DOANH_THU_CA_NHAN, REVENUE_DEAL_TYPE, LEDGER_COM, LEGACY_FORMULAS, TI_LE_COM_SALE, TRAN_COM, type DefaultTable, type DefaultTableSchema } from "./default-templates";
import { COM_CAP_ROLE, COM_FIXED_ROLE, COM_MIN_ROLE, COM_REQUEST_ROLE, COM_WARN_ROLE } from "./com-cap";
import { displayConfig, OwnerIndex } from "../datahub/computed";
import { updateColumn } from "../datahub/columns";
import { loadTableAccess } from "../datahub/access";
import type { DhColumn } from "../datahub/types";
import { columnFromDb, TableSchema } from "../datahub/table-schema";
import type { z } from "zod";

type Table = z.output<typeof DefaultTableSchema>;

/** The set the Admin edits (module4 3.1): the built-in set until the Admin saves another. A new tree copies the set as it is NOW; trees that exist keep theirs. */
export const DEAL_SETTINGS = {
  defaultTemplates: {
    key: "deal.default_templates",
    label: "Bộ template mặc định của Quản lý Deal",
    description:
      "Danh sách bảng template (cột, công thức, vai trò, khoá phân chia) sinh cho mỗi cây khi Manager mới vào org chart. Sửa chỉ ảnh hưởng cây tạo sau; cây đang chạy sửa ở trang Template. Thứ tự bảng là thứ tự dựng: bảng được công thức đọc phải đứng trước.",
    schema: DefaultSetSchema,
    default: DefaultSetSchema.parse(BUILTIN_DEFAULT_SET),
  } satisfies SettingDef<Table[]>,
} as const;

type Ctx = ReturnType<typeof systemCtx>;

/** The master table of a template of this tree, by name (a link column of the set points at a table by name; the id differs per tree). */
async function treeTableId(db: Executor, managerId: string, name: string): Promise<string> {
  const r = await db.execute(sql`SELECT master_table_id FROM dh_templates WHERE /*scope:system*/ manager_id = ${managerId}::uuid AND scope = 'tree' AND deleted_at IS NULL AND lower(btrim(name)) = lower(btrim(${name}))`);
  const id = (r.rows[0] as { master_table_id: string | null } | undefined)?.master_table_id;
  if (!id) throw new AppError("validation_error", `Bộ mặc định: bảng "${name}" chưa có trong cây (thứ tự bảng sai?).`);
  return id;
}

type Column = Table["columns"][number];
type Tpl = NonNullable<Awaited<ReturnType<typeof loadTemplate>>>;

/** One column of the set, by the same code as any template column; a link column names its target table (`config.target_table`), turned into the id here. */
async function addColumnOf(ctx: Ctx, managerId: string, tpl: Tpl, acc: Awaited<ReturnType<typeof masterAccess>>, roleSet: string | null, c: Column): Promise<void> {
  if (c.role) {
    const role = assertRoleOfSet(roleSet, c.role);
    const shown = c.type === "formula" ? String((c.config as { result_type?: string } | undefined)?.result_type ?? "number") : c.type;
    // A roll-up or lookup acts as the type of its result, known only once it is built: the engine checks it on the first edit.
    if (!["rollup", "lookup"].includes(shown) && !role.types.includes(shown)) throw new AppError("validation_error", `Bộ mặc định: cột "${c.name}" kiểu ${shown} không đúng vai trò "${role.label}".`);
  }
  let config = c.config;
  if (c.type === "relation" && config && typeof config.target_table === "string") {
    const { target_table, ...rest } = config;
    config = { ...rest, target_table_id: await treeTableId(ctx.db, managerId, target_table) };
  }
  await addTemplateColumn(
    ctx,
    tpl,
    acc,
    { name: c.name, type: c.type as never, config, required: c.required, default_value: c.default_value, description: c.description ?? null, allow_edit: c.allow_edit, ...(c.display ? { display: c.display } : {}), layer: c.layer, layer_roles: c.layer_roles, storage: c.storage, role: c.role, autofill: c.autofill },
    null,
  );
}

/** Builds one table of the set for a tree: the table, its columns, its split lock and its default view. */
async function buildTable(ctx: Ctx, managerId: string, def: Table): Promise<string> {
  const { id } = await createTemplateCore(ctx, { name: def.name, kind: def.kind, scope: "tree", managerId, leaderId: null, memberPermission: def.member_permission, roleSet: def.role_set ?? null, actorId: managerId });
  // Built in one transaction `created_at` is the same for every table, so the order of the list is the `position`: after the tables the tree already has.
  await ctx.db.execute(sql`UPDATE dh_templates SET position = (SELECT coalesce(max(position) + 1, 0) FROM dh_templates WHERE /*scope:system*/ manager_id = ${managerId}::uuid AND scope = 'tree' AND deleted_at IS NULL AND id <> ${id}::uuid) WHERE /*scope:system*/ id = ${id}::uuid`);
  await fillTable(ctx, managerId, def, id);
  return id;
}

/** The columns, the split lock and the hidden columns of a table of the set, on a template that exists (a new one, or a half-built one found by `isUnfilled`). */
async function fillTable(ctx: Ctx, managerId: string, def: Table, templateId: string): Promise<void> {
  if (def.leader_can_add_columns) await ctx.db.execute(sql`UPDATE dh_templates SET leader_can_add_columns = true WHERE /*scope:system*/ id = ${templateId}::uuid`);
  const tpl = (await loadTemplate(ctx.db, templateId))!;
  const acc = await masterAccess(ctx, tpl);
  for (const c of def.columns) await addColumnOf(ctx, managerId, tpl, acc, def.role_set ?? null, c);
  if (def.split) await setShareOptions(ctx, { table_id: tpl.masterTableId!, key_split: true, key_columns: def.split.columns, key_primary: def.split.primary ?? def.split.columns[0]!, members_bulk_create: false });
  await hideColumns(ctx, tpl.masterTableId!, def.columns);
}

/**
 * A table of the tree that a build stopped inside: the master table has none of the columns of the set, not even a deleted one (a Manager who deleted or renamed
 * columns still leaves their rows, so this never matches a table somebody edited). A table that has some columns is left as it is: the set only reaches new trees.
 */
async function unfilledTemplateId(db: Executor, managerId: string, def: Table): Promise<string | null> {
  if (!def.columns.length) return null;
  const r = await db.execute(sql`SELECT t.id, t.master_table_id,
      NOT EXISTS (SELECT 1 FROM dh_columns c WHERE /*scope:system*/ c.table_id = t.master_table_id AND lower(btrim(c.name)) = ANY(${`{${def.columns.map((c) => `"${c.name.trim().toLowerCase().replace(/(["\\])/g, "\\$1")}"`).join(",")}}`}::text[])) AS empty
    FROM dh_templates t WHERE /*scope:system*/ t.manager_id = ${managerId}::uuid AND t.scope = 'tree' AND t.deleted_at IS NULL AND lower(btrim(t.name)) = lower(btrim(${def.name}))`);
  const row = r.rows[0] as { id: string; master_table_id: string | null; empty: boolean } | undefined;
  return row && row.master_table_id && row.empty ? row.id : null;
}

async function hideColumns(ctx: Ctx, tableId: string, columns: Column[]): Promise<void> {
  const hidden = columns.filter((c) => c.hidden).map((c) => c.name);
  if (!hidden.length) return;
  await ctx.db.execute(sql`UPDATE dh_views SET config = jsonb_set(config, '{hidden}', coalesce(config->'hidden', '[]'::jsonb) || coalesce((SELECT jsonb_agg(c.key) FROM dh_columns c WHERE /*scope:system*/ c.table_id = ${tableId}::uuid AND c.deleted_at IS NULL AND c.name = ANY(${`{${hidden.map((h) => `"${h.replace(/"/g, '\\"')}"`).join(",")}}`}::text[])), '[]'::jsonb))
    WHERE /*scope:system*/ table_id = ${tableId}::uuid AND owner_id IS NULL AND kind = 'grid'`);
}

/** The columns a table of the set adds after every table exists (two tables linking to each other); a column the table already has by name is left alone. */
async function addLateColumns(ctx: Ctx, managerId: string, def: Table): Promise<void> {
  if (!def.late_columns?.length) return;
  const r = await ctx.db.execute(sql`SELECT id FROM dh_templates WHERE /*scope:system*/ manager_id = ${managerId}::uuid AND scope = 'tree' AND deleted_at IS NULL AND lower(btrim(name)) = lower(btrim(${def.name}))`);
  const id = (r.rows[0] as { id: string } | undefined)?.id;
  if (!id) return;
  const tpl = (await loadTemplate(ctx.db, id))!;
  const acc = await masterAccess(ctx, tpl);
  const have = await ctx.db.execute(sql`SELECT lower(btrim(name)) AS n FROM dh_columns WHERE /*scope:system*/ table_id = ${tpl.masterTableId!}::uuid AND deleted_at IS NULL`);
  const names = new Set((have.rows as { n: string }[]).map((x) => x.n));
  const todo = def.late_columns.filter((c) => !names.has(c.name.trim().toLowerCase()));
  for (const c of todo) await addColumnOf(ctx, managerId, tpl, acc, def.role_set ?? null, c);
  await hideColumns(ctx, tpl.masterTableId!, todo);
}

/**
 * The default set for the tree of one Manager. Idempotent: a table whose name the tree already has (any template of that tree, live) is left alone, so a
 * rerun finishes a half-built set and never doubles a table. Returns the names it made.
 */
export async function ensureTreeTemplates(db: Executor, emit: Emit, managerId: string, setOverride?: DefaultTable[]): Promise<string[]> {
  // Called on the pool (not inside a transaction), the whole set is built in ONE transaction: a build that fails halfway leaves nothing behind.
  if (typeof (db as { rollback?: unknown }).rollback !== "function") {
    return columnTx(db as Db, (tx) => ensureTreeTemplates(tx, workerEmit(tx), managerId, setOverride), { bulk: true });
  }
  const set = setOverride ? DefaultSetSchema.parse(setOverride) : await readSetting(db, DEAL_SETTINGS.defaultTemplates);
  const ctx = systemCtx(db, emit, managerId);
  const made: string[] = [];
  for (const def of set) {
    const have = await db.execute(sql`SELECT 1 FROM dh_templates WHERE /*scope:system*/ manager_id = ${managerId}::uuid AND scope = 'tree' AND deleted_at IS NULL AND lower(btrim(name)) = lower(btrim(${def.name}))`);
    if (have.rows.length) {
      // A tree left half-built by an older failed run (the table exists, none of its columns): finish it.
      const half = await unfilledTemplateId(db, managerId, def);
      if (half) {
        await fillTable(ctx, managerId, def, half);
        made.push(def.name);
      }
      continue;
    }
    await buildTable(ctx, managerId, def);
    made.push(def.name);
  }
  // Second pass: link columns whose target table is built later in the set.
  for (const def of set) await addLateColumns(ctx, managerId, def);
  // The default dashboard of the tree (module4 13): a system write like the tables, made once.
  await ensureDealDashboardForTree(db, managerId);
  return made;
}

/** Every active Manager that has no tree templates yet gets the set; `only` limits it to one person. */
export async function ensureAllTrees(db: Db, only?: string): Promise<number> {
  const res = await db.execute(sql`SELECT u.id FROM users u WHERE /*scope:system*/ u.kind = 'person' AND u.status = 'active' AND 'manager' = ANY(u.roles) ${only ? sql`AND u.id = ${only}::uuid` : sql``}
    AND NOT EXISTS (SELECT 1 FROM dh_templates t WHERE t.manager_id = u.id AND t.scope = 'tree')`);
  let n = 0;
  for (const r of res.rows as { id: string }[]) {
    await columnTx(db, async (tx) => {
      const emit = workerEmit(tx);
      await ensureTreeTemplates(tx, emit, r.id);
      await emit("org.member.changed", { aggregateType: "user", aggregateId: r.id, payload: { user_id: r.id, change: "default_templates" } });
    }, { bulk: true });
    n++;
  }
  return n;
}

/**
 * A tree that already runs gets the tables the set gained since it was built (module4 7: Tiền về, Đợt thanh toán, Sổ com). Idempotent (a table the tree
 * has by name is left alone), so it runs every beat of the loop; a tree with nothing missing costs one query. `ensureAllTrees` only serves Managers with NO tree.
 * An existing table is never changed: a column the set changed in a table that exists (the roll-ups of Deals) stays as the tree has it, the Manager edits it on the Template page.
 */
export async function ensureMissingTables(db: Db, only?: string): Promise<number> {
  const set = await readSetting(db, DEAL_SETTINGS.defaultTemplates);
  const names = set.map((d) => d.name.trim().toLowerCase());
  const res = await db.execute(sql`SELECT t.manager_id, array_agg(lower(btrim(t.name))) AS have FROM dh_templates t WHERE /*scope:system*/ t.scope = 'tree' AND t.deleted_at IS NULL ${only ? sql`AND t.manager_id = ${only}::uuid` : sql``} GROUP BY t.manager_id`);
  let n = 0;
  for (const r of res.rows as { manager_id: string; have: string[] }[]) {
    if (names.every((x) => r.have.includes(x))) continue;
    await columnTx(db, async (tx) => {
      const emit = workerEmit(tx);
      const made = await ensureTreeTemplates(tx, emit, r.manager_id);
      if (made.length) await emit("org.member.changed", { aggregateType: "user", aggregateId: r.manager_id, payload: { user_id: r.manager_id, change: "default_templates" } });
    }, { bulk: true });
    n++;
  }
  return n;
}

// ------------------------------------------------------------------------------------------------
// "Việc tiếp theo" for trees that exist (design module10 5.1, 17): the two system columns and the view "Chưa có việc tiếp theo"
// ------------------------------------------------------------------------------------------------

const NEXT_ROLES = ["viec_tiep_theo", "han_viec_tiep_theo"];
export const NEXT_TASK_VIEW = "Chưa có việc tiếp theo";

/** The two columns as the built-in set declares them (the set the Admin edited may lack them; a tree that exists must have them). */
const nextColumns = (): Column[] => (BUILTIN_DEFAULT_SET.find((t) => t.role_set === "deals")?.columns ?? []).filter((c) => c.role && NEXT_ROLES.includes(c.role)).map((c) => DefaultColumnSchema.parse(c));

/**
 * Adds the two columns to the Deals template of a tree that lacks them (a column with the role is never doubled), and the view "Chưa có việc tiếp theo".
 * A column of the Manager that already has the name of one of ours keeps it: ours is added as "<name> (Workhub)". The worker fills the new columns from the
 * tasks already attached to the deals (`requestNextTaskRefill` on column creation). Idempotent. Returns what it added.
 */
export async function ensureNextTaskForTree(ctx: Ctx, managerId: string): Promise<{ columns: number; view: boolean }> {
  const r = await ctx.db.execute(sql`SELECT id, master_table_id FROM dh_templates WHERE /*scope:system*/ manager_id = ${managerId}::uuid AND scope = 'tree' AND role_set = 'deals' AND deleted_at IS NULL LIMIT 1`);
  const tpl0 = r.rows[0] as { id: string; master_table_id: string | null } | undefined;
  if (!tpl0?.master_table_id) return { columns: 0, view: false };
  const have = await ctx.db.execute(sql`SELECT role, lower(btrim(name)) AS n FROM dh_columns /*scope:system*/ WHERE table_id = ${tpl0.master_table_id}::uuid AND deleted_at IS NULL`);
  const rows = have.rows as { role: string | null; n: string }[];
  const roles = new Set(rows.map((x) => x.role));
  const names = new Set(rows.map((x) => x.n));
  const todo = nextColumns().filter((c) => !roles.has(c.role ?? ""));
  let columns = 0;
  if (todo.length > 0) {
    const tpl = (await loadTemplate(ctx.db, tpl0.id))!;
    const acc = await masterAccess(ctx, tpl);
    for (const c of todo) {
      await addColumnOf(ctx, managerId, tpl, acc, "deals", { ...c, name: names.has(c.name.trim().toLowerCase()) ? `${c.name} (Workhub)` : c.name });
      columns++;
    }
  }
  return { columns, view: await ensureNextTaskView(ctx.db, managerId, tpl0.master_table_id) };
}

/** The shared view "Chưa có việc tiếp theo" on the Deals table: Status open and no next task. Made once; a view the Manager renamed or deleted is made again only by name. */
async function ensureNextTaskView(db: Executor, managerId: string, tableId: string): Promise<boolean> {
  const cols = await db.execute(sql`SELECT role, key, config FROM dh_columns /*scope:system*/ WHERE table_id = ${tableId}::uuid AND deleted_at IS NULL AND role IN ('trang_thai', 'viec_tiep_theo')`);
  const status = (cols.rows as { role: string; key: string; config: { options?: { id: string; meaning?: string }[] } }[]).find((c) => c.role === "trang_thai");
  const next = (cols.rows as { role: string; key: string }[]).find((c) => c.role === "viec_tiep_theo");
  if (!status || !next) return false;
  const open = (status.config.options ?? []).filter((o) => o.meaning === "open").map((o) => o.id);
  if (open.length === 0) return false;
  const have = await db.execute(sql`SELECT 1 FROM dh_views /*scope:system*/ WHERE table_id = ${tableId}::uuid AND owner_id IS NULL AND deleted_at IS NULL AND name = ${NEXT_TASK_VIEW}`);
  if (have.rows.length > 0) return false;
  const config = { filter: { and: [{ field: status.key, op: "in", value: open }, { field: next.key, op: "is_empty" }] } };
  await db.execute(sql`INSERT INTO dh_views /*scope:system*/ (id, table_id, owner_id, name, kind, position, config, created_by, updated_by)
    VALUES (${newId()}::uuid, ${tableId}::uuid, NULL, ${NEXT_TASK_VIEW}, 'grid', (SELECT coalesce(max(position), -1) + 1 FROM dh_views WHERE table_id = ${tableId}::uuid AND deleted_at IS NULL), ${JSON.stringify(config)}::jsonb, ${managerId}::uuid, ${managerId}::uuid)`);
  return true;
}

/** Marker "this Deals table got its columns and view": the catch-up runs ONCE per Deals table, so a column or view the Manager or Admin removed later does not come back (Opus 10/12). */
const filledKey = (tableId: string): string => `deal.next_task_filled:${tableId}`;

/**
 * Every Deals template that was not caught up yet gets the two columns (when missing) and the view, then the marker is set. Cheap when every tree is marked
 * (one query and one settings read per tree), so it runs every beat of the loop. Returns the number of trees touched.
 */
export async function ensureNextTaskForAllTrees(db: Db, only?: string): Promise<number> {
  const res = await db.execute(sql`SELECT t.manager_id, t.master_table_id FROM dh_templates t /*scope:system*/ WHERE t.scope = 'tree' AND t.role_set = 'deals' AND t.deleted_at IS NULL AND t.master_table_id IS NOT NULL ${only ? sql`AND t.manager_id = ${only}::uuid` : sql``}
    AND NOT EXISTS (SELECT 1 FROM system_settings s WHERE s.key = 'deal.next_task_filled:' || t.master_table_id::text)`);
  let n = 0;
  for (const r of res.rows as { manager_id: string; master_table_id: string }[]) {
    await columnTx(db, async (tx) => {
      const ctx = systemCtx(tx, workerEmit(tx), r.manager_id);
      const made = await ensureNextTaskForTree(ctx, r.manager_id);
      if (made.columns > 0) await workerEmit(tx)("org.member.changed", { aggregateType: "user", aggregateId: r.manager_id, payload: { user_id: r.manager_id, change: "default_templates" } });
      await writeSetting(tx as Db, filledKey(r.master_table_id), { at: new Date().toISOString() });
    }, { bulk: true });
    n++;
  }
  return n;
}

// ------------------------------------------------------------------------------------------------
// "Mã ngoài" of a deal for trees that exist (design module13 11): the column that `deal.upsert` finds a deal by
// ------------------------------------------------------------------------------------------------

/** Adds the column with the role `ma_ngoai` to the Deals template of a tree that lacks it (a column that holds the role is never doubled). Returns true when it added one. */
export async function ensureExternalIdForTree(ctx: Ctx, managerId: string): Promise<boolean> {
  const r = await ctx.db.execute(sql`SELECT id, master_table_id FROM dh_templates WHERE /*scope:system*/ manager_id = ${managerId}::uuid AND scope = 'tree' AND role_set = 'deals' AND deleted_at IS NULL LIMIT 1`);
  const tpl0 = r.rows[0] as { id: string; master_table_id: string | null } | undefined;
  if (!tpl0?.master_table_id) return false;
  const have = await ctx.db.execute(sql`SELECT role, lower(btrim(name)) AS n FROM dh_columns /*scope:system*/ WHERE table_id = ${tpl0.master_table_id}::uuid AND deleted_at IS NULL`);
  const rows = have.rows as { role: string | null; n: string }[];
  if (rows.some((x) => x.role === EXTERNAL_ID_COLUMN.role)) return false;
  const tpl = (await loadTemplate(ctx.db, tpl0.id))!;
  const acc = await masterAccess(ctx, tpl);
  const c = DefaultColumnSchema.parse(EXTERNAL_ID_COLUMN);
  await addColumnOf(ctx, managerId, tpl, acc, "deals", { ...c, name: rows.some((x) => x.n === c.name.toLowerCase()) ? `${c.name} (hệ thống)` : c.name });
  await hideColumns(ctx, tpl0.master_table_id, [c]);
  return true;
}

const externalFilledKey = (tableId: string): string => `deal.ma_ngoai_filled:${tableId}`;

/** Every Deals template not caught up yet gets the column once, then the marker is set (a column the Manager removed later does not come back). Returns the trees touched. */
export async function ensureExternalIdForAllTrees(db: Db, only?: string): Promise<number> {
  const res = await db.execute(sql`SELECT t.manager_id, t.master_table_id FROM dh_templates t /*scope:system*/ WHERE t.scope = 'tree' AND t.role_set = 'deals' AND t.deleted_at IS NULL AND t.master_table_id IS NOT NULL ${only ? sql`AND t.manager_id = ${only}::uuid` : sql``}
    AND NOT EXISTS (SELECT 1 FROM system_settings s WHERE s.key = 'deal.ma_ngoai_filled:' || t.master_table_id::text)`);
  let n = 0;
  for (const r of res.rows as { manager_id: string; master_table_id: string }[]) {
    await columnTx(db, async (tx) => {
      const ctx = systemCtx(tx, workerEmit(tx), r.manager_id);
      if (await ensureExternalIdForTree(ctx, r.manager_id)) await workerEmit(tx)("org.member.changed", { aggregateType: "user", aggregateId: r.manager_id, payload: { user_id: r.manager_id, change: "default_templates" } });
      await writeSetting(tx as Db, externalFilledKey(r.master_table_id), { at: new Date().toISOString() });
    }, { bulk: true });
    n++;
  }
  return n;
}

// ------------------------------------------------------------------------------------------------
// Role `doanh_thu_du_kien` for trees that exist (design module6 3.2: "Deal bạn Leading bị người khác sửa" watches it)
// ------------------------------------------------------------------------------------------------

const expectedRevenueKey = (tableId: string): string => `deal.doanh_thu_du_kien_role:${tableId}`;
const EXPECTED_REVENUE = { name: "Doanh thu dự kiến", role: "doanh_thu_du_kien" } as const;

/**
 * Gives the role to the Deals column of the default set, once per tree. Finding a column by NAME is the one exception to "columns by role": the role is new,
 * so no column holds it yet, and the column of the default set carries exactly this name. Only a live currency/number column of the tree template's own
 * layers (`basic`, or `role`, which only the roles it names see) with no role is taken: never a person's private column (`custom`) or a team column that
 * happens to carry the name. A member who does not see a `role` column is not told about it (the notice names only the columns each person sees). Nothing
 * happens when another column already holds the role or the tree has no such column. Runs as the system (no notification, no "template changed"); the
 * change is written to the audit log with the system account.
 */
export async function ensureExpectedRevenueRoleForTree(ctx: Ctx, managerId: string): Promise<boolean> {
  const ref = await tplOfRoleSet(ctx.db, managerId, "deals");
  if (!ref) return false;
  const cols = (await ctx.db.execute(sql`SELECT * FROM dh_columns /*scope:system*/ WHERE table_id = ${ref.tableId}::uuid AND deleted_at IS NULL
    AND (role = ${EXPECTED_REVENUE.role} OR (name = ${EXPECTED_REVENUE.name} AND role IS NULL AND type IN ('currency', 'number') AND layer IN ('basic', 'role')))`)).rows as Record<string, unknown>[];
  if (cols.length !== 1 || cols[0]!.role) return false;
  const tpl = (await loadTemplate(ctx.db, ref.id))!;
  const acc = await masterAccess(ctx, tpl);
  const col = columnFromDb(cols[0]!);
  await setTemplateColumnRole(ctx, tpl, acc, col, EXPECTED_REVENUE.role);
  await writeAudit(ctx.db, {
    command: "deal.backfill.expected_revenue_role",
    result: "success",
    actor: { userId: SYSTEM_USER_ID, via: "worker", connectionId: null, automationId: null, sessionId: null, scopes: [], ip: null, userAgent: "soe-worker" },
    targetType: "datahub_template",
    targetId: tpl.id,
    details: { column: col.name, role: EXPECTED_REVENUE.role, backfill: true },
  });
  return true;
}

/** Every Deals template not caught up yet, once (marker per table): a role the Manager moves or takes off later is left alone. Returns the trees looked at. */
export async function ensureExpectedRevenueRoleForAllTrees(db: Db, only?: string): Promise<number> {
  const res = await db.execute(sql`SELECT t.manager_id, t.master_table_id FROM dh_templates t /*scope:system*/ WHERE t.scope = 'tree' AND t.role_set = 'deals' AND t.deleted_at IS NULL AND t.master_table_id IS NOT NULL ${only ? sql`AND t.manager_id = ${only}::uuid` : sql``}
    AND NOT EXISTS (SELECT 1 FROM system_settings s WHERE s.key = 'deal.doanh_thu_du_kien_role:' || t.master_table_id::text)`);
  let n = 0;
  for (const r of res.rows as { manager_id: string; master_table_id: string }[]) {
    await columnTx(db, async (tx) => {
      const ctx = systemCtx(tx, workerEmit(tx), r.manager_id);
      await ensureExpectedRevenueRoleForTree(ctx, r.manager_id);
      await writeSetting(tx as Db, expectedRevenueKey(r.master_table_id), { at: new Date().toISOString() });
    }, { bulk: true });
    n++;
  }
  return n;
}

// ------------------------------------------------------------------------------------------------
// The com rules of 13/12/2026 for trees that exist (module4 4.1 mục 17e-17f, 4.5, 6, 9): the Deals columns, the formulas, the KPI Data column
// ------------------------------------------------------------------------------------------------

const comRulesMarker = (tableId: string): string => `deal.com_rules_v4:${tableId}`;
const squash = (s: string): string => s.replace(/\s+/g, "");

interface TplRef {
  id: string;
  tableId: string;
}
async function tplOfRoleSet(db: Executor, managerId: string, roleSet: string): Promise<TplRef | null> {
  const r = await db.execute(sql`SELECT id, master_table_id FROM dh_templates WHERE /*scope:system*/ manager_id = ${managerId}::uuid AND scope = 'tree' AND role_set = ${roleSet} AND deleted_at IS NULL LIMIT 1`);
  const x = r.rows[0] as { id: string; master_table_id: string | null } | undefined;
  return x?.master_table_id ? { id: x.id, tableId: x.master_table_id } : null;
}

/** Adds the columns (by name) that a table of the tree lacks, hiding those that are hidden in the set. A column that already holds the role is never doubled. Returns how many it added. */
async function addMissingColumns(ctx: Ctx, managerId: string, ref: TplRef, roleSet: string, cols: Column[]): Promise<number> {
  const have = await ctx.db.execute(sql`SELECT role, lower(btrim(name)) AS n FROM dh_columns /*scope:system*/ WHERE table_id = ${ref.tableId}::uuid AND deleted_at IS NULL`);
  const rows = have.rows as { role: string | null; n: string }[];
  const roles = new Set(rows.map((x) => x.role));
  const names = new Set(rows.map((x) => x.n));
  const todo = cols.filter((c) => (c.role ? !roles.has(c.role) : !names.has(c.name.trim().toLowerCase())));
  if (todo.length === 0) return 0;
  const tpl = (await loadTemplate(ctx.db, ref.id))!;
  const acc = await masterAccess(ctx, tpl);
  const added: Column[] = [];
  for (const c of todo) {
    const name = names.has(c.name.trim().toLowerCase()) ? `${c.name} (hệ thống)` : c.name;
    await addColumnOf(ctx, managerId, tpl, acc, roleSet, { ...c, name });
    added.push({ ...c, name });
  }
  await hideColumns(ctx, ref.tableId, added);
  return added.length;
}

/** `legacyFormula`: one old formula of the set, or the list of every old generation a tree may still have. */
interface PatchChange {
  legacyFormula?: string | string[];
  formula?: string;
  legacyDescription?: string;
  description?: string;
}

/**
 * Changes the formula or the description of a column of a template table ONLY when it is still what the set had before (a formula the Manager edited stays).
 * `find` picks the column by role or by name. Returns true when it changed something.
 */
async function patchColumn(ctx: Ctx, ref: TplRef, find: { role?: string; name?: string }, change: PatchChange): Promise<boolean> {
  const tpl = (await loadTemplate(ctx.db, ref.id))!;
  const acc = await masterAccess(ctx, tpl);
  const schema = await TableSchema.load(ctx.db, acc);
  const col = schema.alive.find((c) => (find.role ? c.role === find.role : c.name.trim().toLowerCase() === find.name!.trim().toLowerCase()));
  if (!col) return false;
  const changed = await patchOne(ctx, acc, col, change);
  // A personal template (Index) has one copy per person, and the sync does not rewrite a formula of a copy: each copy is patched by the same rule (an edited copy stays).
  if (tpl.kind === "personal") {
    const copies = await ctx.db.execute(sql`SELECT c.id, c.table_id, d.owner_id FROM dh_columns c /*scope:system*/ JOIN dh_tables t ON t.id = c.table_id JOIN dh_datahubs d ON d.id = t.datahub_id WHERE c.template_column_id = ${col.id}::uuid AND c.deleted_at IS NULL`);
    for (const r of copies.rows as { id: string; table_id: string; owner_id: string }[]) {
      const cctx = systemCtx(ctx.db, ctx.emit as Emit, r.owner_id);
      const cacc = await loadTableAccess(cctx, r.table_id, "owner");
      const ccol = (await TableSchema.load(ctx.db, cacc)).alive.find((c) => c.id === r.id);
      if (ccol) await patchOne(cctx, cacc, ccol, change);
    }
  }
  return changed;
}

/** One column: the formula changes only when it is still the old one of the set; the description likewise. */
async function patchOne(ctx: Ctx, acc: Awaited<ReturnType<typeof masterAccess>>, col: DhColumn, change: PatchChange): Promise<boolean> {
  const input: { config?: Record<string, unknown>; description?: string } = {};
  if (change.formula && change.legacyFormula && col.type === "formula") {
    const shown = displayConfig(col, await OwnerIndex.load(ctx.db, acc.datahub.ownerId)).formula;
    if (typeof shown === "string" && [change.legacyFormula].flat().some((l) => squash(shown) === squash(l))) input.config = { formula: change.formula, result_type: col.config.result_type };
  }
  if (change.description && (col.description ?? "") === (change.legacyDescription ?? "")) input.description = change.description;
  if (!input.config && input.description === undefined) return false;
  await updateColumn(ctx, acc, col, input);
  return true;
}

const dealsColumn = (role: string): Column => DefaultColumnSchema.parse(BUILTIN_DEFAULT_SET.find((t) => t.role_set === "deals")!.columns.find((c) => c.role === role)!);

/**
 * Brings the Deals, Sổ com, Probation KPI and Index templates of ONE tree to the com rules of 13/12/2026: the columns `Mức com tối thiểu`, `% com SoE theo Request`,
 * `Com cố định`, `Cảnh báo com` on Deals, `KPI Data` on Probation KPI, `Doanh thu Data` on Index; the formulas `Trần % com` (100%), `Tỉ lệ com sale` (Data),
 * `Com` of Sổ com (fixed commission), `KPI tổng`; and the cap that the % com cell of `Người tham gia` took from `Tỉ lệ SoE` (now only a minimum). A formula
 * the Manager edited is left alone. Idempotent. Returns what it changed (for the log).
 */
export async function ensureComRulesForTree(ctx: Ctx, managerId: string): Promise<{ columns: number; formulas: number }> {
  let columns = 0;
  let formulas = 0;
  const deals = await tplOfRoleSet(ctx.db, managerId, "deals");
  if (deals) {
    columns += await addMissingColumns(ctx, managerId, deals, "deals", [COM_MIN_ROLE, COM_REQUEST_ROLE, COM_FIXED_ROLE, COM_WARN_ROLE].map(dealsColumn));
    if (await patchColumn(ctx, deals, { role: COM_CAP_ROLE }, { legacyFormula: LEGACY_FORMULAS.tranCom(), formula: TRAN_COM, legacyDescription: LEGACY_TRAN_DESCRIPTION, description: dealsColumn(COM_CAP_ROLE).description })) formulas++;
    if (await patchColumn(ctx, deals, { name: "Tỉ lệ com sale" }, { legacyFormula: LEGACY_FORMULAS.tiLeComSale(), formula: TI_LE_COM_SALE })) formulas++;
    await patchAttrCap(ctx, deals);
  }
  const ledger = await tplOfRoleSet(ctx.db, managerId, "ledger");
  if (ledger && (await patchColumn(ctx, ledger, { role: "com" }, { legacyFormula: LEGACY_FORMULAS.ledgerCom, formula: LEDGER_COM }))) formulas++;
  const kpi = await tplOfRoleSet(ctx.db, managerId, "kpi");
  if (kpi) {
    columns += await addMissingColumns(ctx, managerId, kpi, "kpi", [DefaultColumnSchema.parse(KPI_DATA_COLUMN)]);
    if (await patchColumn(ctx, kpi, { name: "KPI tổng" }, { legacyFormula: LEGACY_FORMULAS.kpiTong, formula: KPI_TONG })) formulas++;
  }
  const index = await tplOfRoleSet(ctx.db, managerId, "index");
  if (index) {
    // the lookup `Loại deal` of the revenue table comes first: the personal revenue columns (and "Doanh thu Data" below) read it
    const rev = await tplOfRoleSet(ctx.db, managerId, "revenue");
    if (rev) columns += await addMissingColumns(ctx, managerId, rev, "revenue", [DefaultColumnSchema.parse(REVENUE_DEAL_TYPE)]);
    const col = BUILTIN_DEFAULT_SET.find((t) => t.role_set === "index")!.late_columns?.find((c) => c.name === "Doanh thu Data");
    if (col) columns += await addMissingColumns(ctx, managerId, index, "index", [DefaultColumnSchema.parse(col)]);
    // "Doanh thu Tổng" includes Data, like "KPI tổng" (Opus 13/12/2026)
    if (await patchColumn(ctx, index, { name: "Doanh thu Tổng" }, { legacyFormula: LEGACY_FORMULAS.doanhThuTong(), formula: LEGACY_FORMULAS.doanhThuTongNew() })) formulas++;
    // The team figure reads "Doanh thu theo người" (Dương 14/12/2026); only a tree whose column is still the old one of the set (and a tree that has the table).
    if (await tplOfRoleSet(ctx.db, managerId, "revenue")) {
      const changed = await patchColumn(ctx, index, { name: "Doanh thu Tổng (team)" }, { legacyFormula: LEGACY_FORMULAS.doanhThuTeam(), formula: DOANH_THU_TEAM, legacyDescription: LEGACY_FORMULAS.doanhThuTeamDescription, description: DOANH_THU_TEAM_DESCRIPTION });
      if (changed) formulas++;
      // Personal revenue reads the same table (Dương 18/12/2026): the groups and Tổng (a column the owner edited stays, in the master and in each copy); the lookup `Loại deal` was added above.
      for (const c of DOANH_THU_CA_NHAN) {
        if (await patchColumn(ctx, index, { name: c.name }, { legacyFormula: LEGACY_FORMULAS.doanhThuCaNhan(c.name), formula: c.formula })) formulas++;
      }
    }
  }
  return { columns, formulas };
}

const LEGACY_TRAN_DESCRIPTION = "Mức trần tổng % com của người tham gia deal: deal PS lấy `Trần chia PS`, deal khác lấy `Tỉ lệ SoE` (Tham số com, bản hiệu lực theo ngày chốt). Trống khi chưa có tham số: không chặn. Manager sửa công thức khi đổi luật.";

/** The % com cell of `Người tham gia` no longer takes a cap from the parameter `Tỉ lệ SoE` (it is a minimum now); the cap comes from `Trần % com` of the row only. */
async function patchAttrCap(ctx: Ctx, ref: TplRef): Promise<boolean> {
  const tpl = (await loadTemplate(ctx.db, ref.id))!;
  const acc = await masterAccess(ctx, tpl);
  const schema = await TableSchema.load(ctx.db, acc);
  const col = schema.alive.find((c) => c.role === "nguoi_tham_gia");
  const attrs = (col?.config.attrs as Record<string, unknown>[] | undefined) ?? [];
  if (!col || !attrs.some((a) => a.cap_param)) return false;
  const next = attrs.map(({ cap_param: _p, ...a }) => a);
  await updateColumn(ctx, acc, col, { config: { ...col.config, attrs: next } });
  return true;
}

/** Every Deals template not caught up yet gets the com rules once, then the marker is set (a column the Manager removed later does not come back). Returns the trees touched. */
export async function ensureComRulesForAllTrees(db: Db, only?: string): Promise<number> {
  const res = await db.execute(sql`SELECT t.manager_id, t.master_table_id FROM dh_templates t /*scope:system*/ WHERE t.scope = 'tree' AND t.role_set = 'deals' AND t.deleted_at IS NULL AND t.master_table_id IS NOT NULL ${only ? sql`AND t.manager_id = ${only}::uuid` : sql``}
    AND NOT EXISTS (SELECT 1 FROM system_settings s WHERE s.key = 'deal.com_rules_v4:' || t.master_table_id::text)`);
  let n = 0;
  for (const r of res.rows as { manager_id: string; master_table_id: string }[]) {
    await columnTx(db, async (tx) => {
      const ctx = systemCtx(tx, workerEmit(tx), r.manager_id);
      const made = await ensureComRulesForTree(ctx, r.manager_id);
      if (made.columns > 0 || made.formulas > 0) await workerEmit(tx)("org.member.changed", { aggregateType: "user", aggregateId: r.manager_id, payload: { user_id: r.manager_id, change: "default_templates" } });
      await writeSetting(tx as Db, comRulesMarker(r.master_table_id), { at: new Date().toISOString() });
    }, { bulk: true });
    n++;
  }
  return n;
}

/**
 * A new Manager in the org chart gets the default set (module4 3.1); an existing tree keeps what it has.
 * Building the set is heavy (several tables in one transaction), so it is NOT an outbox subscriber: the dispatcher handles events one after another, and
 * a build inside it delayed every later event (the activation code notification among them). A loop of its own picks up the Managers without a tree
 * (the query is the queue, so a crash loses nothing) and `ensureAllTrees` emits `org.member.changed` for each, so the template sync shares the new tables with the members.
 */
export async function dealDefaultsBeat(d: Db): Promise<void> {
  await ensureAllTrees(d);
  await ensureMissingTables(d);
  await ensureNextTaskForAllTrees(d);
  await ensureExternalIdForAllTrees(d);
  await ensureExpectedRevenueRoleForAllTrees(d);
  await ensureComRulesForAllTrees(d);
  await patchForecastMatchForAllTrees(d);
}

export function startDealDefaultsLoop(db: Db, log: Logger, intervalMs: number, run: (db: Db) => Promise<unknown> = dealDefaultsBeat): { stop(): Promise<void> } {
  let stopped = false;
  let current: Promise<void> | null = null;
  const timer = setInterval(() => {
    // A build slower than the interval is not queued behind itself: the beat is skipped.
    if (stopped || current) return;
    current = run(db)
      .then(() => undefined)
      .catch((err) => log.error({ err }, "deal default templates loop error"))
      .finally(() => {
        current = null;
      });
  }, intervalMs);
  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      await current;
    },
  };
}
