import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { AppError, BUSINESS_TIMEZONE, filterParam, jsonParam, listParamsShape, MAX_PAGE_LIMIT, TimeFilterSchema } from "@soe/shared";
import type { ListOutput } from "../../core/types";
import { loadTableAccess } from "../datahub/access";
import { dateOfCell, leadingOfRows } from "../deal/due";
import { listRows } from "../datahub/rows-read";
import { TableSchema } from "../datahub/table-schema";
import { listTasks } from "./queries";
import { seenRowIds } from "./row-access";
import { DateStr, KINDS, OPEN_STATUSES, STATUSES } from "./task-consts";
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

export const SOON_DAYS = 7;
export interface DealCounts { /** Open deals in the scope. */ open: number; /** Open deals with at least one unfinished task the caller may open that is past due. */ overdue: number; /** Open deals with no unfinished task the caller may open. */ no_next_task: number; /** Open deals whose expected close date (role ngay_du_kien_chot) is from today to `SOON_DAYS` days ahead. */ closing_soon: number }

/**
 * The counters of the pills of "Việc theo deal", over the same deals the list reads (the caller's scope, 500 at most; no new permission rule).
 * "Open" is what the Deals table itself calls open: a status option whose meaning is not a closed one (as the due reminders read it).
 * "No next task": no task of the deal in an open status among the tasks the caller may open (the same ids the list shows).
 */
export async function dealCounts(ctx: Ctx, v: Viewer, tableId: string, dealIds: string[]): Promise<DealCounts> {
  const zero = { open: 0, overdue: 0, no_next_task: 0, closing_soon: 0 };
  if (dealIds.length === 0) return zero;
  const cols = (await ctx.db.execute(sql`SELECT role, key, config FROM dh_columns /*scope:system*/ WHERE table_id = ${tableId}::uuid AND role IN ('trang_thai', 'ngay_du_kien_chot') AND deleted_at IS NULL`)).rows as { role: string; key: string; config: { options?: { id: string; meaning?: string | null }[] } | null }[];
  const status = cols.find((c) => c.role === "trang_thai");
  const exp = cols.find((c) => c.role === "ngay_du_kien_chot");
  const closed = (status?.config?.options ?? []).filter((o) => o.meaning && o.meaning !== "open").map((o) => o.id);
  const openCond = status && closed.length ? sql`coalesce(data ->> ${status.key}::text, '') <> ALL(${`{${closed.join(",")}}`}::text[])` : sql`true`;
  const soon = exp ? sql`(${dateOfCell(exp.key)}) BETWEEN (now() AT TIME ZONE ${BUSINESS_TIMEZONE}::text)::date AND (now() AT TIME ZONE ${BUSINESS_TIMEZONE}::text)::date + ${SOON_DAYS}::int` : sql`false`;
  const rows = (await ctx.db.execute(sql`SELECT id, (${soon}) AS soon FROM dh_rows /*scope:system*/ WHERE table_id = ${tableId}::uuid AND deleted_at IS NULL AND id = ANY(${uuidArray(dealIds)}) AND ${openCond}`)).rows as { id: string; soon: boolean | null }[];
  if (rows.length === 0) return zero;
  const taskIds = await openableTaskIds(ctx, v, tableId, rows.map((r) => r.id));
  const busy = new Set<string>();
  const late = new Set<string>();
  if (taskIds.length > 0) {
    const t = await ctx.db.execute(sql`SELECT row_id, ((due_at IS NOT NULL AND due_at < now()) OR (due_at IS NULL AND due_date < (now() AT TIME ZONE ${BUSINESS_TIMEZONE}::text)::date)) AS late FROM ws_tasks /*scope:system*/ WHERE id = ANY(${uuidArray(taskIds)}) AND status = ANY(${`{${OPEN_STATUSES.join(",")}}`}::text[]) AND deleted_at IS NULL`);
    for (const x of t.rows as { row_id: string; late: boolean | null }[]) { busy.add(x.row_id); if (x.late) late.add(x.row_id); }
  }
  return { open: rows.length, overdue: rows.filter((r) => late.has(r.id)).length, no_next_task: rows.filter((r) => !busy.has(r.id)).length, closing_soon: rows.filter((r) => r.soon === true).length };
}

export interface DealInfo { name: string | null; stage: string | null; /** Colour name and position of the stage option in the column, so the screen shows the chip the Deals table shows. */ stage_color: string | null; stage_index: number | null; revenue: number | null; leading: string[] | null }

/**
 * The head of a deal card: stage (column role `trang_thai`), revenue (`doanh_thu`) and who is Leading. Read through the same table access and schema the Deals
 * grid reads with (`TableSchema.load` keeps only the columns the person may see; `listRows` applies the row rule), so a column the person cannot see gives null.
 * Leading comes from the Deal module's own reader and only when the people column is visible.
 */
async function dealInfos(ctx: Ctx, tableId: string, rowIds: string[]): Promise<Record<string, DealInfo>> {
  if (rowIds.length === 0) return {};
  const acc = await loadTableAccess(ctx, tableId, "view");
  const schema = await TableSchema.load(ctx.db, acc);
  const col = (role: string) => schema.alive.find((c) => c.role === role);
  const status = col("trang_thai");
  const revenue = col("doanh_thu");
  const nameCol = col("ten_cong_ty");
  const keys = [status?.key, revenue?.key, nameCol?.key].filter((k): k is string => !!k);
  const out: Record<string, DealInfo> = Object.fromEntries(rowIds.map((id) => [id, { name: null, stage: null, stage_color: null, stage_index: null, revenue: null, leading: null }]));
  if (keys.length > 0) {
    const page = await listRows(ctx.db, acc, schema, { filter: { field: "_id", op: "in", value: rowIds } as never, fields: keys.join(","), limit: rowIds.length });
    const options = (status?.config as { options?: { id: string; name: string; color?: string | null }[] } | undefined)?.options ?? [];
    for (const x of page.items) {
      const d = x.data as Record<string, unknown>;
      const cell = status ? d[status.key] : null;
      const info = out[x.id as string];
      if (!info) continue;
      const at = typeof cell === "string" ? options.findIndex((o) => o.id === cell) : -1;
      info.stage = at >= 0 ? options[at]!.name : null;
      info.stage_color = at >= 0 ? (options[at]!.color ?? null) : null;
      info.stage_index = at >= 0 ? at : null;
      const nm = nameCol ? d[nameCol.key] : null;
      info.name = typeof nm === "string" && nm !== "" ? nm : null;
      const rev = revenue ? d[revenue.key] : null;
      info.revenue = typeof rev === "number" ? rev : null;
    }
  }
  if (col("nguoi_tham_gia")) {
    const leading = await leadingOfRows(ctx.db, acc.datahub.ownerId, tableId, rowIds);
    for (const [id, l] of leading) if (out[id]) out[id].leading = l;
  }
  return out;
}

/** Tasks of one page of deals are read whole (a deal rarely has more than a few dozen); this caps a pathological page. */
const MAX_PAGE_TASKS = 5000;

/**
 * The screen "Việc theo deal": EVERY deal of the choice (picked deals, or the rows of a saved view; the ones the caller sees, 500 at most), paged BY DEAL
 * (`limit` deals a page, `cursor` = how many deals were given). Each deal has its head in `deals` and its tasks in `items` (a deal may have none: the screen
 * shows it as "Chưa có việc tiếp theo"). `deal_order` is the order of the deals of this page. The counters of the pills (`deal_counts`) are over all the deals.
 */
export async function dealTasks(ctx: Ctx, i: z.output<typeof DealTasksInput>): Promise<ListOutput> {
  const v = await viewerOf(ctx);
  if (!v.member) throw new AppError("forbidden", "Bạn không dùng được Workhub.");
  if (!i.row_ids && !i.row_filter && !i.row_time_filter && !i.row_search) throw new AppError("validation_error", "Chọn deal hoặc view cần xem.", { reason: "deals_required" });
  const deals = await pickedDeals(ctx, i);
  const offset = i.cursor === undefined ? 0 : Number(i.cursor);
  if (!Number.isInteger(offset) || offset < 0) throw new AppError("validation_error", "Con trỏ trang không đúng.", { reason: "bad_cursor" });
  const pageDeals = deals.slice(offset, offset + i.limit);
  const items: unknown[] = [];
  let cursor: string | undefined;
  do {
    const part = await listOfRows(ctx, v, i.table_id, pageDeals, { ...i, limit: MAX_PAGE_LIMIT, cursor });
    items.push(...part.items);
    cursor = part.nextCursor ?? undefined;
  } while (cursor && items.length < MAX_PAGE_TASKS);
  return {
    items,
    nextCursor: offset + i.limit < deals.length ? String(offset + i.limit) : null,
    extra: { deal_counts: await dealCounts(ctx, v, i.table_id, deals), deal_order: pageDeals, deals: await dealInfos(ctx, i.table_id, pageDeals) },
  };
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
