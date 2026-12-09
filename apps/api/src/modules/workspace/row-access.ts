import { sql } from "drizzle-orm";
import { AppError } from "@soe/shared";
import { loadTableAccess } from "../datahub/access";
import type { Ctx } from "./tasks";

/**
 * "Can this person see this row of a Datahub table" (design module10 4, rule 7; 5.1). ONE place that asks the Datahub engine: the table level (a table the
 * person cannot see is `not_found`) and the row rule of the split lock (`TableAccess.rows`, the same condition every read of rows uses).
 * A Guest never gets here (the callers refuse non-members first).
 */
export async function seenRowIds(ctx: Pick<Ctx, "db" | "actor" | "access">, tableId: string, rowIds: string[]): Promise<Set<string>> {
  if (rowIds.length === 0) return new Set();
  const acc = await loadTableAccess(ctx as Ctx, tableId, "view");
  const res = await ctx.db.execute(sql`SELECT r.id FROM dh_rows r WHERE ${acc.rows("r")} AND r.deleted_at IS NULL AND r.id = ANY(${`{${[...new Set(rowIds)].join(",")}}`}::uuid[])`);
  return new Set((res.rows as { id: string }[]).map((x) => x.id));
}

/** The row must exist and be seen by the caller, or `not_found` (no hint that it exists). */
export async function assertRowSeen(ctx: Pick<Ctx, "db" | "actor" | "access">, tableId: string, rowId: string): Promise<void> {
  const seen = await seenRowIds(ctx, tableId, [rowId]).catch((e) => {
    if (e instanceof AppError && e.code === "not_found") return new Set<string>();
    throw e;
  });
  if (!seen.has(rowId)) throw new AppError("not_found", "Không tìm thấy dòng này.");
}
