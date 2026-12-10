import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { AppError, filterParam, jsonParam, listParamsShape, TimeFilterSchema } from "@soe/shared";
import type { ListOutput } from "../../core/types";
import { loadTableAccess } from "../datahub/access";
import { listRows } from "../datahub/rows-read";
import { TableSchema } from "../datahub/table-schema";
import { listTasks } from "./queries";
import { seenRowIds } from "./row-access";
import { DateStr, KINDS, STATUSES } from "./task-consts";
import type { Ctx } from "./tasks";
import { taskVisibleSql, uuidArray, viewerOf, type Viewer } from "./visibility";

/**
 * Tasks opened FROM a Datahub row (design module10 4 rule 7, 5.1): the Datahub row pane (section "Việc") and the screen "Việc theo deal". Anyone who sees
 * the row sees every PUBLIC task attached to it, whatever their role on the task; a private task is still its owner's only. The row is checked ONCE
 * (`seenRowIds`, the same row rule every read of rows uses), then the tasks are read by `row_id` (an index) and listed through the shared list reader.
 * This branch is deliberately NOT in `taskVisibleSql`: search, Ctrl+K, the shared views and the metric source never use it.
 */
const Id = z.uuid();
export const MAX_DEALS = 500;
const MAX_TASK_IDS = 20_000;

const TaskFilters = {
  status: z.enum([...STATUSES, "open", "closed", "all"]).default("all"),
  assignee_id: Id.optional(),
  assigner_id: Id.optional(),
  list_id: Id.optional(),
  kind: z.enum(KINDS).optional(),
  due_from: DateStr.optional(),
  due_to: DateStr.optional(),
};

export const RowTasksInput = z.object({ ...listParamsShape, table_id: Id, row_id: Id, ...TaskFilters });
export const DealTasksInput = z.object({
  ...listParamsShape,
  /** The Deals table (role set `deals`) the deals are in. */
  table_id: Id,
  /** Some deals by id, or the filter / time filter / search of a saved view of the table (500 deals at most either way). */
  row_ids: jsonParam(z.array(Id).min(1).max(MAX_DEALS)),
  row_filter: filterParam,
  row_time_filter: jsonParam(TimeFilterSchema),
  row_search: z.string().max(200).optional(),
  ...TaskFilters,
});

/** The tasks of these rows the caller may open: every public one, plus the private ones the shared function lets them see (their own). */
async function openableTaskIds(ctx: Ctx, v: Viewer, tableId: string, rowIds: string[]): Promise<string[]> {
  if (rowIds.length === 0) return [];
  const r = await ctx.db.execute(sql`SELECT t.id, t.is_private FROM ws_tasks t /*scope:system*/ WHERE t.deleted_at IS NULL AND t.row_table_id = ${tableId}::uuid AND t.row_id = ANY(${uuidArray(rowIds)}) LIMIT ${MAX_TASK_IDS}`);
  const all = r.rows as { id: string; is_private: boolean }[];
  const out = all.filter((x) => !x.is_private).map((x) => x.id);
  const priv = all.filter((x) => x.is_private).map((x) => x.id);
  if (priv.length > 0) {
    const mine = await ctx.db.execute(sql`${taskVisibleSql(v, { ids: priv })}`);
    for (const m of mine.rows as { id: string }[]) out.push(m.id);
  }
  return out;
}

async function listOfRows(ctx: Ctx, v: Viewer, tableId: string, rowIds: string[], i: Record<string, unknown>, extra: SQL[] = []): Promise<ListOutput> {
  const ids = await openableTaskIds(ctx, v, tableId, rowIds);
  const visible = sql`SELECT x::uuid AS id FROM unnest(${uuidArray(ids)}) AS x`;
  return listTasks(ctx, i as never, v, [sql`t.row_table_id = ${tableId}::uuid`, ...extra], { visible });
}

/** The section "Việc" of the row pane: the tasks of one row. A row the caller does not see is `not_found`. */
export async function rowTasks(ctx: Ctx, i: z.output<typeof RowTasksInput>): Promise<ListOutput> {
  const v = await viewerOf(ctx);
  if (!v.member) throw new AppError("forbidden", "Bạn không dùng được Workhub.");
  const seen = await seenRowIds(ctx, i.table_id, [i.row_id]);
  if (!seen.has(i.row_id)) throw new AppError("not_found", "Không tìm thấy dòng này.");
  return listOfRows(ctx, v, i.table_id, [i.row_id], i);
}

/** The deals the caller picked, or the rows of a saved view of the Deals table: the ids of rows the caller sees (500 at most). */
async function pickedDeals(ctx: Ctx, i: z.output<typeof DealTasksInput>): Promise<string[]> {
  const acc = await loadTableAccess(ctx, i.table_id, "view");
  if (acc.table.roleSet !== "deals") throw new AppError("validation_error", "Bảng này không phải bảng Deals.", { reason: "not_deals_table" });
  if (i.row_ids) return [...(await seenRowIds(ctx, i.table_id, i.row_ids))];
  const schema = await TableSchema.load(ctx.db, acc);
  const page = await listRows(ctx.db, acc, schema, { filter: i.row_filter, timeFilter: i.row_time_filter, search: i.row_search, fields: "_id", limit: MAX_DEALS + 1 });
  if (page.items.length > MAX_DEALS) throw new AppError("validation_error", "Chọn tối đa " + MAX_DEALS + " deal mỗi lần: thu hẹp view hoặc bộ lọc.", { reason: "too_many_deals", max: MAX_DEALS });
  return page.items.map((x) => x.id as string);
}

/** The screen "Việc theo deal": the tasks of one or many deals (or of a saved view of the Deals table). */
export async function dealTasks(ctx: Ctx, i: z.output<typeof DealTasksInput>): Promise<ListOutput> {
  const v = await viewerOf(ctx);
  if (!v.member) throw new AppError("forbidden", "Bạn không dùng được Workhub.");
  if (!i.row_ids && !i.row_filter && !i.row_time_filter && !i.row_search) throw new AppError("validation_error", "Chọn deal hoặc view cần xem.", { reason: "deals_required" });
  return listOfRows(ctx, v, i.table_id, await pickedDeals(ctx, i), i);
}

export interface DealCandidate {
  table_id: string;
  row_id: string;
  name: string;
  code: string | null;
}

/**
 * The deals the text after `$` may mean, for quick add (design 9.3): deals the caller sees (the row rule), found by company name or deal code, at most 8.
 * No Deals table in the caller's tree, or nothing found: an empty list (the screen shows "không tìm thấy").
 */
export async function dealCandidates(ctx: Ctx, treeId: string | null, query: string): Promise<DealCandidate[]> {
  if (!treeId || query.trim() === "") return [];
  const t = await ctx.db.execute(sql`SELECT t.id FROM dh_tables t JOIN dh_datahubs d ON d.id = t.datahub_id /*scope:system*/
    WHERE t.role_set = 'deals' AND t.deleted_at IS NULL AND d.deleted_at IS NULL AND d.system_key = 'deal' AND d.owner_id = ${treeId}::uuid LIMIT 1`);
  const tableId = (t.rows[0] as { id: string } | undefined)?.id;
  if (!tableId) return [];
  const acc = await loadTableAccess(ctx, tableId, "view").catch((e) => {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) return null;
    throw e;
  });
  if (!acc) return [];
  const schema = await TableSchema.load(ctx.db, acc);
  const nameCol = schema.alive.find((c) => c.role === "ten_cong_ty");
  const codeCol = schema.alive.find((c) => c.role === "ma_deal");
  if (!nameCol) return [];
  const fields = [nameCol.key, ...(codeCol ? [codeCol.key] : [])].join(",");
  const page = await listRows(ctx.db, acc, schema, { search: query, fields, limit: 8 });
  return page.items.map((x) => ({
    table_id: tableId,
    row_id: x.id as string,
    name: String((x.data as Record<string, unknown>)[nameCol.key] ?? ""),
    code: codeCol ? (((x.data as Record<string, unknown>)[codeCol.key] as string | null) ?? null) : null,
  }));
}
