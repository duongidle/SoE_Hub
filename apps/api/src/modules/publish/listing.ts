import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";

/**
 * Listing rules shared by every kind of post (Knowledge, AI Hub; design module8 3.2, 4.1): the "Thời gian cập nhật" filter and the order by update.
 * "Updated" is `posts.live_at` = when the live version was published (a new post or a new version). One place, so both libraries agree.
 */
export const UPDATED_WITHIN = ["7d", "6m", "9m", "12m", "custom"] as const;
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** A query-string boolean: "false" and "0" are false (z.coerce.boolean() would read them as true). */
export const boolQ = z.preprocess((x) => (x === "false" || x === "0" ? false : x === "true" || x === "1" ? true : x), z.boolean());
/** The input fields of the filter; spread them into a search query's `input`. */
export const updatedFilterInput = {
  updated_within: z.enum(UPDATED_WITHIN).optional(),
  updated_from: Day.optional(),
  updated_to: Day.optional(),
};
export interface UpdatedFilter { updated_within?: (typeof UPDATED_WITHIN)[number]; updated_from?: string; updated_to?: string }

/** The WHERE clause of the filter (null = no filter). `custom` needs at least one of the two days; days are Vietnam days. */
export function updatedWhere(i: UpdatedFilter) {
  const at = sql`(p.live_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;
  const within = i.updated_within ?? (i.updated_from || i.updated_to ? "custom" : undefined);
  if (!within) return null;
  if (within === "custom") {
    if (!i.updated_from && !i.updated_to) throw new AppError("invalid_filter", "Tuỳ chỉnh cần ngày bắt đầu hoặc ngày kết thúc.");
    const parts = [];
    if (i.updated_from) parts.push(sql`${at} >= ${i.updated_from}::date`);
    if (i.updated_to) parts.push(sql`${at} <= ${i.updated_to}::date`);
    return sql.join(parts, sql` AND `);
  }
  const span = { "7d": "7 days", "6m": "6 months", "9m": "9 months", "12m": "12 months" }[within];
  return sql`p.live_at >= now() - ${span}::interval`;
}

/** The sort values that order by update. `newest` is the old name of `updated_desc`. Returns null for any other value. */
export function updatedOrder(sort: string) {
  if (sort === "newest" || sort === "updated_desc") return sql`p.live_at DESC, p.id`;
  if (sort === "updated_asc") return sql`p.live_at ASC, p.id`;
  return null;
}
