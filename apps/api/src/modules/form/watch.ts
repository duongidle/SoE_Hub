import { sql } from "drizzle-orm";
import { z } from "zod";
import type { OutboxRow, Db } from "@soe/db";
import { AppError, idToPath, type ActorRef } from "@soe/shared";
import { defineCommand, defineQuery } from "../../core/registry";
import type { Subscriber } from "../../core/outbox-dispatcher";
import { notify, NOTIFICATION_TYPES, stableId } from "../notification";
import { canEditForm } from "./editors";
import { Id, loadFormRow, type FormRow } from "./shared";

/**
 * "Nhận thông báo khi có phản hồi mới" (design module7, v1.2). A switch of each PERSON on each form, off by default; the row of `form_response_watches`
 * is the switch and also the state of the grouping, so it lives through a restart of the worker. Per person and form there is at most one notice in
 * `WATCH_WINDOW_MINUTES`: the first response after a quiet time tells at once, the next ones are only counted (`pending`) and the job
 * `runResponseWatchFlush` tells them in one notice when the window ends. A notice never holds an answer.
 */
export const WATCH_WINDOW_MINUTES = 60;
const SEEN_KEEP = 50;

/**
 * Who may see the responses of a form: the owner, and the co-organisers (the form shares the result table with them at `edit_data`, so they read the
 * responses as rows). A game has no such switch. The one place that decides it, for the switch and for every send.
 */
export async function canViewResponses(db: Db, f: FormRow, userId: string): Promise<boolean> {
  if (f.deletedAt !== null || f.kind !== "form") return false;
  return f.ownerId === userId || (await canEditForm(db, f.id, userId));
}

const countText = (n: number): string => (n > 1 ? `${n} phản hồi mới` : "phản hồi mới");
/**
 * Where the notice leads: the owner to the Phản hồi step; a co-organiser has no such step, so to the result table they share (the table gone: the form).
 */
async function render(db: Db, f: FormRow, n: number, userId: string) {
  let link = `/form/${f.id}?buoc=phan-hoi`;
  if (f.ownerId !== userId && f.tableId) {
    const alive = (await db.execute(sql`/*scope:system*/ SELECT 1 FROM dh_tables WHERE id = ${f.tableId}::uuid AND deleted_at IS NULL`)).rows.length > 0;
    if (alive) link = `/datahub/bang/${idToPath(f.tableId)}`;
  }
  return { title: "Có phản hồi mới", body: `Form "${f.name}" có ${countText(n)}.`, link, data: { form_id: f.id, count: n } };
}

interface Claim {
  count: number;
}

/**
 * Counts one response for one watcher inside a transaction and says whether a notice is due now. A retried event (already in `seen_events`) counts
 * nothing. The first response after the window (or ever) takes the responses that waited with it and opens a new window.
 */
async function claimEvent(tx: Db, formId: string, userId: string, evId: string): Promise<Claim | null> {
  const r = await tx.execute(sql`/*scope:system*/ WITH old AS (
      SELECT form_id, user_id, pending, (window_until IS NULL OR window_until <= now()) AS due FROM form_response_watches
      WHERE form_id = ${formId}::uuid AND user_id = ${userId}::uuid AND NOT (${evId}::text = ANY(seen_events)) FOR UPDATE)
    UPDATE form_response_watches w SET
      seen_events = (array_append(w.seen_events, ${evId}::text))[greatest(1, cardinality(w.seen_events) + 2 - ${SEEN_KEEP}::int):],
      pending = CASE WHEN old.due THEN 0 ELSE w.pending + 1 END,
      window_until = CASE WHEN old.due THEN now() + make_interval(mins => ${WATCH_WINDOW_MINUTES}::int) ELSE w.window_until END
    FROM old WHERE w.form_id = old.form_id AND w.user_id = old.user_id
    RETURNING old.due AS due, old.pending AS was`);
  const row = r.rows[0] as { due: boolean; was: number } | undefined;
  return row && row.due ? { count: row.was + 1 } : null;
}

/** Worker: a response came in, tell the people who switched it on (one at once, the rest counted). */
export const formResponseWatchSubscriber: Subscriber = {
  name: "form.response.watch",
  match: (event) => event === "form.response.submitted",
  handle: async (ev: OutboxRow, db: Db) => {
    const p = ev.payload as { form_id: string; user_id: string | null };
    const watchers = (await db.execute(sql`SELECT user_id FROM form_response_watches WHERE /*scope:system*/ form_id = ${p.form_id}::uuid`)).rows as { user_id: string }[];
    if (watchers.length === 0) return;
    const f = await loadFormRow(db, sql`id = ${p.form_id}::uuid`);
    if (!f || f.kind !== "form") return;
    for (const w of watchers) {
      // Her own response, or a person who lost the right to see responses: nothing counted, nothing told.
      if (w.user_id === p.user_id || !(await canViewResponses(db, f, w.user_id))) continue;
      // Count and tell in ONE transaction: a failed send gives the count back, so the retry of the event tells it.
      await db.transaction(async (tx) => {
        const c = await claimEvent(tx as unknown as Db, f.id, w.user_id, ev.id);
        if (!c) return;
        await notify.send(tx as never, {
          type: NOTIFICATION_TYPES.formResponseNew,
          recipients: [w.user_id],
          actor: (ev.actor as ActorRef | null) ?? null,
          sourceEventId: stableId("form.response.new", f.id, w.user_id, ev.id),
          render: (uid) => render(tx as unknown as Db, f, c.count, uid),
        });
      });
    }
  },
};

/** Job (every minute): tells the responses that waited in a window that ended. Two workers cannot tell the same one (`FOR UPDATE SKIP LOCKED`), and a failed send leaves it for the next run. Returns the notices made. */
export async function runResponseWatchFlush(db: Db): Promise<number> {
  const due = (await db.execute(sql`SELECT form_id, user_id FROM form_response_watches WHERE /*scope:system*/ pending > 0 AND window_until <= now() ORDER BY window_until LIMIT 500`)).rows as { form_id: string; user_id: string }[];
  let sent = 0;
  for (const d of due) {
    await db.transaction(async (tx) => {
      const r = await tx.execute(sql`/*scope:system*/ WITH old AS (SELECT form_id, user_id, pending, window_until FROM form_response_watches
          WHERE form_id = ${d.form_id}::uuid AND user_id = ${d.user_id}::uuid AND pending > 0 AND window_until <= now() FOR UPDATE SKIP LOCKED)
        UPDATE form_response_watches w SET pending = 0, window_until = now() + make_interval(mins => ${WATCH_WINDOW_MINUTES}::int)
        FROM old WHERE w.form_id = old.form_id AND w.user_id = old.user_id RETURNING old.pending AS n, old.window_until AS until`);
      const row = r.rows[0] as { n: number; until: Date | string } | undefined;
      if (!row) return;
      const f = await loadFormRow(tx as unknown as Db, sql`id = ${d.form_id}::uuid`);
      if (!f || !(await canViewResponses(tx as unknown as Db, f, d.user_id))) return;
      sent += await notify.send(tx as never, {
        type: NOTIFICATION_TYPES.formResponseNew,
        recipients: [d.user_id],
        sourceEventId: stableId("form.response.new.flush", d.form_id, d.user_id, new Date(row.until).toISOString()),
        render: (uid) => render(tx as unknown as Db, f, row.n, uid),
      });
    });
  }
  return sent;
}

const notFound = () => new AppError("not_found", "Không tìm thấy form.");
const FormId = z.object({ form_id: Id });
const WatchOut = z.object({ enabled: z.boolean() });
const MANAGE = { permission: "form:form:create" as const, menu: "form" as const, aiAllowed: false };

export const formWatchOperations = [
  defineQuery({
    name: "form.watch.get",
    summary: "Tôi có đang nhận thông báo khi form có phản hồi mới không (mặc định tắt, mỗi người một công tắc riêng).",
    ...MANAGE,
    input: FormId,
    output: WatchOut,
    http: { method: "GET", path: "/forms/:form_id/watch" },
    handler: async (ctx, i) => {
      const f = await loadFormRow(ctx.db, sql`id = ${i.form_id}::uuid`);
      if (!f || !(await canViewResponses(ctx.db as never, f, ctx.actor.userId))) throw notFound();
      const r = await ctx.db.execute(sql`/*scope:system*/ SELECT 1 FROM form_response_watches WHERE form_id = ${f.id}::uuid AND user_id = ${ctx.actor.userId}::uuid`);
      return { enabled: r.rows.length > 0 };
    },
  }),
  defineCommand({
    name: "form.watch.set",
    summary: "Bật hoặc tắt thông báo khi form có phản hồi mới, chỉ cho chính tôi.",
    description: "Ai xem được phản hồi của form (chủ form và đồng tổ chức) thì bật được cho mình; không bật hộ người khác. Mỗi form tối đa một thông báo trong 60 phút: phản hồi đầu tiên sau quãng yên lặng báo ngay, các phản hồi sau gom lại và báo một lần kèm số lượng khi hết 60 phút. Thông báo không có nội dung trả lời. Form game không có công tắc này.",
    ...MANAGE,
    input: FormId.extend({ enabled: z.boolean() }),
    output: WatchOut,
    http: { method: "PUT", path: "/forms/:form_id/watch" },
    handler: async (ctx, i) => {
      const f = await loadFormRow(ctx.db, sql`id = ${i.form_id}::uuid`);
      if (!f || !(await canViewResponses(ctx.db as never, f, ctx.actor.userId))) throw notFound();
      if (i.enabled && !f.tableId) throw new AppError("validation_error", "Form chưa có nơi lưu nên chưa có phản hồi để báo. Chọn nơi lưu trước.", { reason: "needs_table" });
      if (i.enabled) await ctx.db.execute(sql`/*scope:system*/ INSERT INTO form_response_watches (form_id, user_id) VALUES (${f.id}::uuid, ${ctx.actor.userId}::uuid) ON CONFLICT DO NOTHING`);
      else await ctx.db.execute(sql`/*scope:system*/ DELETE FROM form_response_watches WHERE form_id = ${f.id}::uuid AND user_id = ${ctx.actor.userId}::uuid`);
      ctx.audit({ type: "form", id: f.id, details: { name: f.name, watch: i.enabled } });
      return { enabled: i.enabled };
    },
  }),
];
