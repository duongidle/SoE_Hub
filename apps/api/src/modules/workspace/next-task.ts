import { sql } from "drizzle-orm";
import { enqueueOutbox, rowHistory, SYSTEM_USER_ID, type Db, type Executor } from "@soe/db";
import { toActorRef, type Actor } from "@soe/shared";
import type { Subscriber } from "../../core/outbox-dispatcher";
import { columnTx, nextChangeSeq } from "../datahub/change-queue";
import { recordChanges, type RowChange } from "../datahub/partial";
import { uuidArray } from "./visibility";

/**
 * The columns "Việc tiếp theo" and "Hạn việc tiếp theo" of a Datahub table (design module10 5.1, Dương 09/12): system column types `next_task` and
 * `next_task_due`, read only. ONE place computes the value: `nextTaskOf` below picks, among the OPEN tasks attached to a row, the one that comes first.
 * Every writer of the column goes through `refreshNextTask`, which the outbox subscriber below runs after each Workhub task event, and the column
 * creation runs once to fill a table that already has tasks (the "bù cột" of a tree that exists).
 *
 * Which tasks count (decided when coding, `module10-quyet-dinh-khi-code.md` 10DA): public tasks only (a private task is its owner's, and a Datahub table may
 * be shared with others who read this column); tasks without a parent (the steps of a task are not the next thing to do on a deal); status Cần làm,
 * Đang làm, Chờ duyệt (a meeting counts until it is closed). Order: earliest deadline (no deadline last), higher priority, older creation.
 */
export const NEXT_TASK_TYPE = "next_task";
export const NEXT_TASK_DUE_TYPE = "next_task_due";
const OPEN = sql`t.status IN ('todo', 'doing', 'review')`;
const BATCH = 2000;
const EVENT_ROWS = 500;

const actor: Actor = { userId: SYSTEM_USER_ID, via: "worker", connectionId: null, automationId: null, sessionId: null, scopes: [], ip: null, userAgent: "soe-next-task" };

export interface NextTask {
  name: string;
  due_date: string | null;
}

/** The "next task" of each of these rows (a row with none is absent from the map). The single definition of the rule above. */
export async function nextTaskOf(db: Executor, tableId: string, rowIds: string[]): Promise<Map<string, NextTask>> {
  if (rowIds.length === 0) return new Map();
  const r = await db.execute(sql`SELECT DISTINCT ON (t.row_id) t.row_id, t.name, t.due_date::text AS due_date FROM ws_tasks t /*scope:system*/
    WHERE t.row_table_id = ${tableId}::uuid AND t.row_id = ANY(${uuidArray(rowIds)}) AND t.deleted_at IS NULL AND NOT t.is_private AND t.parent_id IS NULL AND ${OPEN}
    ORDER BY t.row_id, t.due_date ASC NULLS LAST, CASE t.priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, t.created_at, t.id`);
  return new Map((r.rows as { row_id: string; name: string; due_date: string | null }[]).map((x) => [x.row_id, { name: x.name, due_date: x.due_date }]));
}

interface Keys {
  next: string[];
  due: string[];
}

async function keysOf(db: Executor, tableId: string): Promise<Keys> {
  const r = await db.execute(sql`SELECT key, type FROM dh_columns /*scope:system*/ WHERE table_id = ${tableId}::uuid AND deleted_at IS NULL AND type IN ('next_task', 'next_task_due')`);
  const rows = r.rows as { key: string; type: string }[];
  return { next: rows.filter((x) => x.type === NEXT_TASK_TYPE).map((x) => x.key), due: rows.filter((x) => x.type === NEXT_TASK_DUE_TYPE).map((x) => x.key) };
}

/**
 * Sets the two columns of the given rows of one table to their current value (`rowIds` empty or null: every row that has a task attached or holds a
 * value now). Writes only rows whose value changes: a new row version with the system as actor, a history entry, the dependants queued, one
 * `datahub.row.updated` event. Idempotent: a second call writes nothing. Returns the number of rows written.
 */
export async function refreshNextTask(db: Db, tableId: string, rowIds?: string[] | null): Promise<number> {
  const k = await keysOf(db, tableId);
  const all = [...k.next, ...k.due];
  if (all.length === 0) return 0;
  const hold = sql.join(all.map((key) => sql`r.data ? ${key}::text`), sql` OR `);
  let ids: string[];
  if (rowIds && rowIds.length > 0) ids = [...new Set(rowIds)];
  else {
    const r = await db.execute(sql`SELECT r.id FROM dh_rows r /*scope:system*/ WHERE r.table_id = ${tableId}::uuid AND r.deleted_at IS NULL
      AND (${hold} OR EXISTS (SELECT 1 FROM ws_tasks t WHERE t.row_table_id = r.table_id AND t.row_id = r.id AND t.deleted_at IS NULL AND NOT t.is_private AND t.parent_id IS NULL AND ${OPEN}))`);
    ids = (r.rows as { id: string }[]).map((x) => x.id);
  }
  let written = 0;
  for (let i = 0; i < ids.length; i += BATCH) written += await refreshBatch(db, tableId, k, ids.slice(i, i + BATCH));
  return written;
}

async function refreshBatch(db: Db, tableId: string, k: Keys, ids: string[]): Promise<number> {
  return columnTx(db, async (tx) => {
    const rows = await tx.execute(sql`SELECT id, data FROM dh_rows /*scope:system*/ WHERE table_id = ${tableId}::uuid AND deleted_at IS NULL AND id = ANY(${uuidArray(ids)}) FOR UPDATE`);
    const live = rows.rows as { id: string; data: Record<string, unknown> }[];
    const best = await nextTaskOf(tx, tableId, live.map((x) => x.id));
    const patches: { id: string; patch: Record<string, string>; unset: string[]; old: Record<string, unknown>; changes: { field: string; old: unknown; new: unknown }[] }[] = [];
    for (const row of live) {
      const want = best.get(row.id);
      const patch: Record<string, string> = {};
      const unset: string[] = [];
      const changes: { field: string; old: unknown; new: unknown }[] = [];
      const set = (key: string, value: string | null) => {
        const cur = typeof row.data[key] === "string" ? (row.data[key] as string) : null;
        if (cur === value) return;
        if (value === null) unset.push(key);
        else patch[key] = value;
        changes.push({ field: key, old: cur, new: value });
      };
      for (const key of k.next) set(key, want?.name ?? null);
      for (const key of k.due) set(key, want?.due_date ?? null);
      if (changes.length > 0) patches.push({ id: row.id, patch, unset, old: row.data, changes });
    }
    if (patches.length === 0) return 0;
    const res = await tx.execute(sql`UPDATE dh_rows r SET data = (r.data - v.unset) || v.patch, version = r.version + 1 /*scope:system*/
      FROM jsonb_to_recordset(${JSON.stringify(patches.map((p) => ({ id: p.id, patch: p.patch, unset: p.unset })))}::jsonb) AS v(id uuid, patch jsonb, unset text[])
      WHERE r.id = v.id AND r.table_id = ${tableId}::uuid RETURNING r.id, r.version, r.data`);
    const after = new Map((res.rows as { id: string; version: number; data: Record<string, unknown> }[]).map((x) => [x.id, x]));
    const hist = patches.filter((p) => after.has(p.id));
    for (let i = 0; i < hist.length; i += 1000) {
      await tx.insert(rowHistory).values(hist.slice(i, i + 1000).map((p) => ({ tableId, rowId: p.id, version: after.get(p.id)!.version, op: "update", changes: p.changes, actor: toActorRef(actor) })));
    }
    const seq = await nextChangeSeq(tx);
    const changed: RowChange[] = hist.map((p) => ({ rowId: p.id, kind: "update", old: p.old, new: after.get(p.id)!.data }));
    await recordChanges(tx, tableId, changed, seq);
    const columns = [...k.next, ...k.due];
    const done = hist.map((p) => p.id);
    for (let i = 0; i < done.length; i += EVENT_ROWS) {
      await enqueueOutbox(tx, { event: "datahub.row.updated", aggregateType: "datahub_table", aggregateId: tableId, payload: { table_id: tableId, row_ids: done.slice(i, i + EVENT_ROWS), columns, seq }, requestId: null });
    }
    return hist.length;
  });
}

/** Asks the worker to fill the columns of a table (a column of these types was just created on a table that may already have tasks attached to its rows). */
export const REFILL_EVENT = "ws.next_task.refill";
export async function requestNextTaskRefill(db: Executor, tableId: string, requestId: string | null): Promise<void> {
  await enqueueOutbox(db, { event: REFILL_EVENT, aggregateType: "datahub_table", aggregateId: tableId, payload: { table_id: tableId }, requestId });
}

// ---- the subscriber -------------------------------------------------------------------------------------------------------------------------------

interface TaskPayload {
  row_table_id?: string | null;
  row_id?: string | null;
  parent_id?: string | null;
  changes?: { field: string; old: unknown; new: unknown }[];
}

/** The (table, row) pairs an event may have changed: the row now attached and the row the task left. A sub-task never counts. */
export function rowsOfEvent(p: TaskPayload): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (table: unknown, row: unknown) => {
    if (typeof table !== "string" || typeof row !== "string") return;
    if (!out.has(table)) out.set(table, new Set());
    out.get(table)!.add(row);
  };
  add(p.row_table_id, p.row_id);
  // A field that did not change has no entry: the old table is then the current one.
  const tableChange = p.changes?.find((c) => c.field === "row_table_id");
  const oldTable = tableChange ? tableChange.old : p.row_table_id;
  const oldRow = p.changes?.find((c) => c.field === "row_id")?.old;
  add(oldTable, oldRow);
  return out;
}

/** After every Workhub task event, the rows the task is (or was) attached to get their columns recomputed. At-least-once delivery is fine: the refresh is idempotent. */
export const nextTaskSubscriber: Subscriber = {
  name: "workspace.next_task",
  match: (e) => e === "ws.task.created" || e === "ws.task.updated" || e === "ws.task.status_changed" || e === REFILL_EVENT,
  async handle(ev, db) {
    if (ev.event === REFILL_EVENT) {
      await refreshNextTask(db, (ev.payload as { table_id: string }).table_id, null);
      return;
    }
    const p = ev.payload as TaskPayload;
    if (p.parent_id) return;
    for (const [table, rows] of rowsOfEvent(p)) await refreshNextTask(db, table, [...rows]);
  },
};
