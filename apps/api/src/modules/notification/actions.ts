import { and, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { enqueueOutbox, notifications, type Db, type OutboxRow } from "@soe/db";
import { ownedBy } from "../../auth/access";
import { defineCommand } from "../../core/registry";
import { resolversForEvent } from "./notify";

/**
 * "Cần xử lý" (V1-S1): a notification of a type declared with `action` is created `open` and stays in the person's to-do tab until it is `done`.
 * It becomes done in two ways: the person says "Xong" (`notification.action.done`), or the work it is about is handled, which the type declares
 * with `action.resolveOn` (an outbox event + the objects it settles) and `resolveActions` applies: no command carries code for it.
 * "Nhắc lại sau" hides an open one until `snooze_until`; the tab shows it again by itself (the list filter, `openNow`), nothing is sent again.
 */

/** SQL: open and not hidden by "Nhắc lại sau" right now. */
export const openNow = sql`(action_state = 'open' AND (snooze_until IS NULL OR snooze_until <= now()))`;

/**
 * Settles the open notifications that an outbox event is about (see `NotificationDef.action`). Only notifications made BEFORE the event are settled, so
 * the one a handover creates for the new approver in the same event (the subscriber settles first, then delivers) is never closed by a retry.
 * Tells each affected person's open pages (`notification.action.changed`, no data).
 */
export async function resolveActions(db: Db, ev: OutboxRow): Promise<number> {
  let total = 0;
  const people = new Set<string>();
  for (const { def, rules } of resolversForEvent(ev.event)) {
    const objs = rules.flatMap((r) => r.objects(ev));
    if (objs.length === 0) continue;
    const res = await db.execute(sql`/*scope:system*/ UPDATE notifications SET action_state = 'done', done_at = now(), read_at = coalesce(read_at, now())
      WHERE type = ${def.type} AND action_state = 'open' AND created_at <= ${ev.createdAt}
        AND (object_type, object_id) IN (${sql.join(objs.map((o) => sql`(${o.type}, ${o.id})`), sql`, `)}) RETURNING user_id`);
    for (const r of res.rows as { user_id: string }[]) people.add(r.user_id);
    total += res.rows.length;
  }
  for (const userId of people) {
    await enqueueOutbox(db, { event: "notification.action.changed", aggregateType: "notification", aggregateId: userId, payload: { user_id: userId } });
  }
  return total;
}

const Ids = z.object({ ids: z.array(z.uuid()).min(1).max(200) });
const MAX_SNOOZE_DAYS = 90;

export const notificationActionOperations = [
  defineCommand({
    name: "notification.action.done",
    summary: "Đánh dấu Xong cho một hoặc nhiều thông báo Cần xử lý của mình (cũng đánh dấu đã đọc).",
    description: "Chỉ thông báo của mình và đang Cần xử lý. Việc gốc được xử lý thì thông báo tự Xong, không cần gọi lệnh này.",
    permission: "notification:read",
    aiAllowed: true,
    audit: "none",
    input: Ids,
    output: z.object({ done: z.number().int() }),
    http: { method: "POST", path: "/notifications/action/done" },
    handler: async (ctx, i) => {
      const res = await ctx.db
        .update(notifications)
        .set({ actionState: "done", doneAt: sql`now()`, snoozeUntil: null, readAt: sql`coalesce(${notifications.readAt}, now())` })
        .where(and(ownedBy(notifications.userId, ctx.actor.userId), sql`${notifications.actionState} = 'open'`, inArray(notifications.id, i.ids)));
      return { done: res.rowCount ?? 0 };
    },
  }),

  defineCommand({
    name: "notification.action.snooze",
    summary: "Nhắc lại sau: ẩn thông báo Cần xử lý của mình tới giờ `until`, hết giờ thì tự hiện lại ở tab Cần xử lý.",
    description: "`until` là giờ cụ thể (ISO 8601, có múi giờ), phải ở tương lai và không quá 90 ngày. Chỉ thông báo đang Cần xử lý. Không gửi lại thông báo hay đẩy.",
    permission: "notification:read",
    aiAllowed: true,
    audit: "none",
    input: Ids.extend({ until: z.iso.datetime({ offset: true }) }),
    output: z.object({ snoozed: z.number().int(), until: z.string() }),
    http: { method: "POST", path: "/notifications/action/snooze" },
    handler: async (ctx, i) => {
      const until = new Date(i.until);
      const now = Date.now();
      if (until.getTime() <= now) throw new AppError("validation_error", "Giờ nhắc lại phải ở tương lai.", { reason: "snooze_in_past" });
      if (until.getTime() > now + MAX_SNOOZE_DAYS * 86_400_000) throw new AppError("validation_error", `Chỉ nhắc lại được trong ${MAX_SNOOZE_DAYS} ngày.`, { reason: "snooze_too_far" });
      const res = await ctx.db
        .update(notifications)
        .set({ snoozeUntil: until })
        .where(and(ownedBy(notifications.userId, ctx.actor.userId), sql`${notifications.actionState} = 'open'`, inArray(notifications.id, i.ids)));
      return { snoozed: res.rowCount ?? 0, until: until.toISOString() };
    },
  }),

  defineCommand({
    name: "notification.action.reopen",
    summary: "Bỏ Xong (hoàn tác) hoặc bỏ hoãn: đưa thông báo của mình về Cần xử lý, hiện ngay ở tab.",
    permission: "notification:read",
    aiAllowed: true,
    audit: "none",
    input: Ids,
    output: z.object({ reopened: z.number().int() }),
    http: { method: "POST", path: "/notifications/action/reopen" },
    handler: async (ctx, i) => {
      const res = await ctx.db
        .update(notifications)
        .set({ actionState: "open", doneAt: null, snoozeUntil: null })
        .where(and(ownedBy(notifications.userId, ctx.actor.userId), sql`(${notifications.actionState} = 'done' OR (${notifications.actionState} = 'open' AND ${notifications.snoozeUntil} IS NOT NULL))`, inArray(notifications.id, i.ids)));
      return { reopened: res.rowCount ?? 0 };
    },
  }),
];
