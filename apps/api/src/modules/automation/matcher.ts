import { sql } from "drizzle-orm";
import type { ActorRef } from "@soe/shared";
import { automationRuns, newId, type AutomationRow, type Db, type OutboxRow } from "@soe/db";
import type { Subscriber } from "../../core/outbox-dispatcher";
import { nodeDef } from "./node-catalog";
import { MAX_CHAIN_DEPTH, loadActive, settingsOf, type RunTrigger, type TriggerKind } from "./run-model";
import type { AutomationSettings, FlowNode } from "@soe/shared";

/**
 * The matcher (design module13 8.2, steps 1-2): a subscriber of the outbox that keeps in memory the active row triggers by table and turns an event that
 * one of them listens to into rows of `automation_runs` (queued). It runs NO step. What it reads is cheap: the history rows of the write when a trigger
 * is there. The condition of the trigger is checked by the runner (after the formulas of the write are done), not here. An event nobody listens to costs a map lookup.
 * Delivery is at-least-once: the trigger key `<event id>:<row id>` is unique per automation, so a delivered-again event makes no second run.
 */

interface Entry {
  auto: AutomationRow;
  versionId: string;
  settings: AutomationSettings;
  node: FlowNode;
  kind: TriggerKind;
  tableId: string;
  /** Trigger columns (keys) of an "updated" trigger; empty = any column. */
  columns: string[];
  needsMatch: boolean;
}
interface Index {
  byTable: Map<string, Entry[]>;
  count: number;
}

const ROW_KINDS: Record<string, TriggerKind> = {
  "trigger.row.created": "row.created",
  "trigger.row.updated": "row.updated",
  "trigger.row.changed": "row.changed",
  "trigger.row.deleted": "row.deleted",
};

let index: Index | null = null;
let dirty = true;
let loading: Promise<Index> | null = null;

/** The index is rebuilt at the next event after any automation was published, switched or deleted. */
export function markIndexDirty(): void {
  dirty = true;
}

async function buildIndex(db: Db): Promise<Index> {
  const byTable = new Map<string, Entry[]>();
  let count = 0;
  for (const a of await loadActive(db)) {
    const node = a.flow.nodes.find((n) => n.type.startsWith("trigger."));
    const kind = node ? ROW_KINDS[node.type] : undefined;
    if (!node || !kind) continue;
    const cfg = nodeDef(node.type)?.config.safeParse(node.config);
    if (!cfg?.success) continue;
    const c = cfg.data as { table_id: string; columns?: string[]; condition?: unknown; only_when_becomes_match?: boolean };
    const entry: Entry = {
      auto: a.automation, versionId: a.versionId, settings: settingsOf(a.automation), node, kind, tableId: c.table_id,
      columns: c.columns ?? [], needsMatch: !!c.condition || !!c.only_when_becomes_match,
    };
    byTable.set(c.table_id, [...(byTable.get(c.table_id) ?? []), entry]);
    count++;
  }
  return { byTable, count };
}

export async function getIndex(db: Db): Promise<Index> {
  if (index && !dirty) return index;
  if (!loading) {
    dirty = false;
    loading = buildIndex(db)
      .then((i) => (index = i))
      .catch((e) => {
        dirty = true;
        throw e;
      })
      .finally(() => {
        loading = null;
      });
  }
  return loading;
}

type History = Map<string, { op: string; changes: Record<string, { old: unknown; new: unknown }> }>;

/** The history rows the write of the event made (history and outbox share the transaction time, to the millisecond: the way the notifications read them). */
async function historyOf(ev: OutboxRow, db: Db, tableId: string, rowIds: string[]): Promise<History> {
  const out: History = new Map();
  if (rowIds.length === 0) return out;
  const rows = (await db.execute(sql`SELECT row_id, op, changes FROM row_history WHERE table_id = ${tableId} AND row_id = ANY(${`{${rowIds.join(",")}}`}::uuid[])
    AND date_trunc('milliseconds', at) = date_trunc('milliseconds', ${ev.createdAt.toISOString()}::timestamptz)`)).rows as { row_id: string; op: string; changes: { field: string; old: unknown; new: unknown }[] }[];
  for (const r of rows) out.set(r.row_id, { op: r.op, changes: Object.fromEntries((r.changes ?? []).map((c) => [c.field, { old: c.old ?? null, new: c.new ?? null }])) });
  return out;
}

interface Candidate {
  rowId: string;
  seq?: number;
  changes?: RunTrigger["changes"];
}

const depthReason = (d: number) => `Chuỗi automation quá sâu (${d} lần, tối đa ${MAX_CHAIN_DEPTH}).`;

/** Makes the runs of one automation for the candidate rows. Returns how many were new. */
async function makeRuns(db: Db, ev: OutboxRow, e: Entry, cands: Candidate[], depth: number): Promise<number> {
  if (cands.length === 0) return 0;
  let rows = cands;
  if (!e.settings.rerun_same_record) {
    const seen = new Set(((await db.execute(sql`SELECT record_key FROM automation_runs WHERE /*scope:system*/ automation_id = ${e.auto.id}::uuid AND record_key = ANY(${`{${rows.map((r) => r.rowId).join(",")}}`}::text[]) AND status NOT IN ('skipped', 'cancelled')`)).rows as { record_key: string }[]).map((r) => r.record_key));
    rows = rows.filter((r) => !seen.has(r.rowId));
  }
  if (rows.length === 0) return 0;
  const tooDeep = depth > MAX_CHAIN_DEPTH;
  const values = rows.map((r) => ({
    id: newId(),
    automationId: e.auto.id,
    versionId: e.versionId,
    triggerKey: `${ev.id}:${r.rowId}`,
    trigger: { kind: e.kind, node_id: e.node.id, event_id: ev.id, table_id: e.tableId, row_id: r.rowId, seq: r.seq, changes: r.changes, needs_match: e.needsMatch } satisfies RunTrigger,
    status: tooDeep ? "skipped" : "queued",
    reason: tooDeep ? depthReason(depth) : null,
    chainDepth: depth,
    recordKey: r.rowId,
    finishedAt: tooDeep ? new Date() : null,
  }));
  let made = 0;
  for (let i = 0; i < values.length; i += 200) {
    const res = await db.insert(automationRuns).values(values.slice(i, i + 200)).onConflictDoNothing().returning({ id: automationRuns.id });
    made += res.length;
  }
  return made;
}

/** The subscriber (name `automation.match`, in `defaultSubscribers`). */
export const automationMatcher: Subscriber = {
  name: "automation.match",
  match: (event) => event.startsWith("automation.automation.") || event === "datahub.row.created" || event === "datahub.row.updated" || event === "datahub.row.deleted" || event === "datahub.formula.recalculated",
  async handle(ev, db) {
    if (ev.event.startsWith("automation.automation.")) {
      markIndexDirty();
      return;
    }
    const idx = await getIndex(db);
    if (idx.count === 0) return;
    const p = ev.payload as { table_id: string; row_ids?: string[]; columns?: string[]; seq?: number; state?: string; reader?: string; changes?: { row_id: string; column: string; old: unknown; new: unknown }[] };
    const entries = idx.byTable.get(p.table_id);
    if (!entries?.length) return;
    const actor = (ev.actor ?? null) as ActorRef | null;
    const depth = actor?.chainDepth ?? 0;

    // A computed column changed (design 5): only an "updated/changed" trigger that names that column hears it.
    if (ev.event === "datahub.formula.recalculated") {
      if (p.state !== "changed" || p.reader || !p.changes?.length) return;
      for (const e of entries) {
        if ((e.kind !== "row.updated" && e.kind !== "row.changed") || e.columns.length === 0) continue;
        const per = new Map<string, Record<string, { old: unknown; new: unknown }>>();
        for (const c of p.changes) if (e.columns.includes(c.column)) per.set(c.row_id, { ...(per.get(c.row_id) ?? {}), [c.column]: { old: c.old ?? null, new: c.new ?? null } });
        await makeRuns(db, ev, e, [...per].map(([rowId, changes]) => ({ rowId, seq: p.seq, changes })), depth);
      }
      return;
    }

    const wanted = (e: Entry): boolean =>
      ev.event === "datahub.row.created" ? e.kind === "row.created" || e.kind === "row.changed" : ev.event === "datahub.row.updated" ? e.kind === "row.updated" || e.kind === "row.changed" : e.kind === "row.deleted";
    const rowIds = p.row_ids ?? [];
    let history: History | null = null;
    for (const e of entries.filter(wanted)) {
      // What the automation did itself, or an import, only when its settings ask (design 8.3).
      if (actor?.automationId === e.auto.id && e.settings.ignore_own_changes) continue;
      if (actor?.bulk && !e.settings.include_bulk_import) continue;
      if (ev.event === "datahub.row.updated" && e.columns.length > 0 && !(p.columns ?? []).some((c) => e.columns.includes(c))) continue;
      history ??= await historyOf(ev, db, p.table_id, rowIds);
      const cands: Candidate[] = [];
      for (const rowId of rowIds) {
        const h = history.get(rowId);
        if (ev.event === "datahub.row.updated" && e.columns.length > 0 && !e.columns.some((c) => h?.changes[c])) continue;
        cands.push({ rowId, seq: p.seq, changes: ev.event === "datahub.row.created" ? undefined : h?.changes });
      }
      await makeRuns(db, ev, e, cands, depth);
    }
  },
};
