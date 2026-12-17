import { sql } from "drizzle-orm";
import { loadPrincipal } from "../../auth/access";
import type { ActorRef } from "@soe/shared";
import { automationRuns, newId, type AutomationRow, type Db, type Executor, type OutboxRow } from "@soe/db";
import type { Subscriber } from "../../core/outbox-dispatcher";
import { nodeDef } from "./node-catalog";
import { MAX_CHAIN_DEPTH, loadActive, settingsOf, wakeRunner, type RunTrigger, type TriggerKind } from "./run-model";
import { evaluateCondition, type ConditionSpec } from "./expressions";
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
  /** The table the trigger watches (a row trigger: the one the user chose; a deal trigger: the Deals table of the tree; others: empty). */
  tableId: string;
  /** Trigger columns (keys) of an "updated" trigger; empty = any column. */
  columns: string[];
  needsMatch: boolean;
  /** The condition of the trigger, when the matcher can check it before queueing (see `prefilterOf`); null = the runner alone checks it. */
  pre: Prefilter | null;
  /** The configuration of the trigger node (filters of an event trigger: meanings, form, list...). */
  cfg: Record<string, unknown>;
}
interface Index {
  byTable: Map<string, Entry[]>;
  /** Triggers that listen to an event of another module, by event name (design module13 5). */
  byEvent: Map<string, Entry[]>;
  count: number;
}

/**
 * What the matcher may check of a trigger condition before queueing a run (module13 13F-A). It is only an optimisation: the runner checks the condition again, as the automation
 * (its rights: a column it cannot see is blank there). So the matcher may only drop a run that the runner would surely drop too. That holds when
 * every rule is "positive" (equals, greater, greater or equal, contains, starts or ends with, against a non-empty fixed text): a blank value makes it false, so a column the
 * automation cannot see never turns a "no" of the matcher into a "yes" of the runner. The columns must also be of a type whose label is its stored value (text, number...) and not a formula
 * (not computed yet when the event arrives). "Not equal", "empty", "in", formulas and "from old value" conditions are left to the runner.
 */
export interface Prefilter {
  nodeId: string;
  condition: ConditionSpec;
  /** Column keys the rules read, from `row` (current cell) or from `changes`. */
  keys: string[];
  usesRow: boolean;
}
const PRE_OPS = new Set(["eq", "gt", "gte", "contains", "starts_with", "ends_with"]);
const PRE_TYPES = new Set(["text", "long_text", "number", "currency", "percent", "email", "phone", "url"]);
const LEFT = /^\{([^.{}]+)\.(row|changes)\.([^.{}]+)(\.new|\.old)?\}$/;

export function prefilterOf(nodeId: string, condition: unknown): Prefilter | null {
  const c = condition as ConditionSpec | undefined;
  if (!c || c.mode !== "rules" || c.rules.length === 0) return null;
  const keys = new Set<string>();
  let usesRow = false;
  for (const r of c.rules) {
    const m = LEFT.exec(r.left);
    if (!m || m[1] !== nodeId || !PRE_OPS.has(r.op) || typeof r.right !== "string" || r.right.trim() === "" || r.right.includes("{")) return null;
    if (m[2] === "changes" && !m[4]) return null;
    if (m[2] === "row" && m[4]) return null;
    if (m[2] === "row") usesRow = true;
    keys.add(m[3]!);
  }
  return { nodeId, condition: c, keys: [...keys], usesRow };
}

/** True when the condition is surely false for this row (the run is not worth queueing). A doubt = false (queue it). */
export function surelyNoMatch(p: Prefilter, row: Record<string, unknown> | null, changes: Record<string, { old: unknown; new: unknown }> | undefined, now: Date): boolean {
  if (p.usesRow && !row) return false;
  const r = evaluateCondition(p.condition, { [p.nodeId]: { row: row ?? {}, changes: changes ?? {} } }, now);
  return r.ok && !r.value;
}

/** Trigger types that start from an event other than a row write. */
const EVENT_KINDS: Record<string, { kind: TriggerKind; event: string }> = {
  "trigger.deal.status_changed": { kind: "deal.status_changed", event: "deal.status.changed" },
  "trigger.deal.payment_confirmed": { kind: "deal.payment_confirmed", event: "deal.payment.confirmed" },
  "trigger.form.submitted": { kind: "form.submitted", event: "form.response.submitted" },
  "trigger.task.created": { kind: "task.created", event: "ws.task.created" },
  "trigger.task.status_changed": { kind: "task.status_changed", event: "ws.task.status_changed" },
  "trigger.task.decided": { kind: "task.decided", event: "ws.task.status_changed" },
};
const DEAL_KINDS = new Set<string>(["deal.status_changed", "deal.payment_confirmed", "deal.participants_changed"]);

const ROW_KINDS: Record<string, TriggerKind> = {
  "trigger.row.created": "row.created",
  "trigger.row.updated": "row.updated",
  "trigger.row.changed": "row.changed",
  "trigger.row.deleted": "row.deleted",
};

/**
 * A value built from the database that goes stale: `get` returns a build that began AFTER the last `markDirty`. A build already in flight when `markDirty` was called
 * read the database before that change, so it is never handed to a caller that came later (it would be: the first row after switching an automation on was missed
 * when a build begun by another lane was still running; 13K-L). The stale build still serves the callers that were waiting for it.
 */
export function staleLoader<T>(build: () => Promise<T>): { get(): Promise<T>; markDirty(): void } {
  let value: { v: T } | null = null;
  let dirty = true;
  let epoch = 0;
  let building: { epoch: number; p: Promise<T> } | null = null;
  return {
    markDirty() {
      dirty = true;
      epoch++;
    },
    get() {
      if (value && !dirty) return Promise.resolve(value.v);
      if (!building || building.epoch !== epoch) {
        const e = epoch;
        dirty = false;
        const p: Promise<T> = build()
          .then((v) => {
            // A build that went stale keeps nothing: the dirty mark is already set by markDirty, and a newer build may be running.
            if (epoch === e) value = { v };
            return v;
          })
          .catch((err) => {
            if (epoch === e) dirty = true;
            throw err;
          })
          .finally(() => {
            if (building?.p === p) building = null;
          });
        building = { epoch: e, p };
      }
      return building.p;
    },
  };
}
let indexLoader: ReturnType<typeof staleLoader<Index>> | null = null;

/** The index is rebuilt at the next event after any automation was published, switched or deleted. */
export function markIndexDirty(): void {
  indexLoader?.markDirty();
}

/**
 * The Deals table a deal trigger of this automation watches: the master table of the Deals template of the tree (a tree automation: its Manager; a personal one: the Manager
 * of its owner). The rows the automation may read are checked when it runs, as for any trigger. Null = the tree has no Deals table (the trigger hears nothing).
 */
async function dealsTableOf(db: Db, a: AutomationRow, cache: Map<string, { table: string; people: string[] } | null>): Promise<{ table: string; people: string[] } | null> {
  const manager = a.kind === "tree" ? a.treeManagerId : a.ownerUserId ? (await loadPrincipal(db, a.ownerUserId))?.managerId ?? null : null;
  if (!manager) return null;
  if (cache.has(manager)) return cache.get(manager)!;
  const r = await db.execute(sql`SELECT master_table_id FROM dh_templates WHERE /*scope:system*/ manager_id = ${manager}::uuid AND scope = 'tree' AND role_set = 'deals' AND deleted_at IS NULL AND master_table_id IS NOT NULL ORDER BY created_at LIMIT 1`);
  const table = (r.rows[0] as { master_table_id: string } | undefined)?.master_table_id;
  let out: { table: string; people: string[] } | null = null;
  if (table) {
    const cols = await db.execute(sql`SELECT key FROM dh_columns WHERE /*scope:system*/ table_id = ${table}::uuid AND role = 'nguoi_tham_gia' AND deleted_at IS NULL`);
    out = { table, people: (cols.rows as { key: string }[]).map((c) => c.key) };
  }
  cache.set(manager, out);
  return out;
}

/** The Deals table of the tree an automation belongs to (the one a deal trigger watches); the trial run picks its sample deal from it. Null: the tree has none. */
export async function dealsTableIdOf(db: Executor, a: AutomationRow): Promise<string | null> {
  return (await dealsTableOf(db as Db, a, new Map()))?.table ?? null;
}

async function buildIndex(db: Db): Promise<Index> {
  const byTable = new Map<string, Entry[]>();
  const byEvent = new Map<string, Entry[]>();
  const dealCache = new Map<string, { table: string; people: string[] } | null>();
  let count = 0;
  for (const a of await loadActive(db)) {
    const node = a.flow.nodes.find((n) => n.type.startsWith("trigger."));
    if (!node) continue;
    const parsed = nodeDef(node.type)?.config.safeParse(node.config);
    if (!parsed?.success) continue;
    const base = { auto: a.automation, versionId: a.versionId, settings: settingsOf(a.automation), node, cfg: parsed.data as Record<string, unknown> };
    const rowKind = ROW_KINDS[node.type];
    if (rowKind) {
      const c = base.cfg as { table_id: string; columns?: string[]; condition?: unknown; only_when_becomes_match?: boolean };
      byTable.set(c.table_id, [...(byTable.get(c.table_id) ?? []), { ...base, kind: rowKind, tableId: c.table_id, columns: c.columns ?? [], needsMatch: !!c.condition, pre: rowKind === "row.deleted" ? null : prefilterOf(node.id, c.condition) }]);
      count++;
      continue;
    }
    if (node.type === "trigger.deal.participants_changed") {
      // A change of the people of a deal is a write to the people columns of the Deals table: it listens to the row events of that table, for those columns only.
      const d = await dealsTableOf(db, a.automation, dealCache);
      if (!d || d.people.length === 0) continue;
      byTable.set(d.table, [...(byTable.get(d.table) ?? []), { ...base, kind: "deal.participants_changed", tableId: d.table, columns: d.people, needsMatch: false, pre: null }]);
      count++;
      continue;
    }
    const ev = EVENT_KINDS[node.type];
    if (!ev) continue;
    let tableId = "";
    if (DEAL_KINDS.has(ev.kind)) {
      const d = await dealsTableOf(db, a.automation, dealCache);
      if (!d) continue;
      tableId = d.table;
    }
    byEvent.set(ev.event, [...(byEvent.get(ev.event) ?? []), { ...base, kind: ev.kind, tableId, columns: [], needsMatch: false, pre: null }]);
    count++;
  }
  return { byTable, byEvent, count };
}

let indexDb: Db | null = null;
export function getIndex(db: Db): Promise<Index> {
  indexDb = db;
  indexLoader ??= staleLoader(() => buildIndex(indexDb!));
  return indexLoader.get();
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

interface PreShared {
  types: Map<string, string> | null;
  rows: Map<string, Record<string, unknown>> | null;
}

/**
 * What the prefilter of one trigger needs: null when a column it reads is not a plain one (the runner decides alone), else the rows of the event (read once per event and
 * table, for all the automations that listen to it). The column types are read once per event and table too.
 */
async function prefilterData(db: Db, tableId: string, pre: Prefilter, rowIds: string[], shared: PreShared): Promise<{ rows: Map<string, Record<string, unknown>> | null } | null> {
  shared.types ??= new Map(((await db.execute(sql`SELECT key, type FROM dh_columns WHERE /*scope:system*/ table_id = ${tableId}::uuid AND deleted_at IS NULL`)).rows as { key: string; type: string }[]).map((c) => [c.key, c.type]));
  if (!pre.keys.every((k) => PRE_TYPES.has(shared.types!.get(k) ?? ""))) return null;
  if (!pre.usesRow) return { rows: null };
  shared.rows ??= new Map(((await db.execute(sql`SELECT id, data FROM dh_rows WHERE /*scope:system*/ table_id = ${tableId}::uuid AND deleted_at IS NULL AND id = ANY(${`{${rowIds.join(",")}}`}::uuid[])`)).rows as { id: string; data: Record<string, unknown> }[]).map((r) => [r.id, r.data]));
  return { rows: shared.rows };
}

interface Candidate {
  /** The record the run is about (a row, a deal, a task): serialises the runs of one automation on it. */
  rowId: string;
  /** The table of the row, when it is not the one of the trigger. */
  tableId?: string;
  /** What tells this candidate apart inside one event (default: the row id). */
  key?: string;
  seq?: number;
  changes?: RunTrigger["changes"];
  data?: Record<string, unknown>;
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
    triggerKey: `${ev.id}:${r.key ?? r.rowId}`,
    trigger: { kind: e.kind, node_id: e.node.id, event_id: ev.id, table_id: r.tableId ?? (e.tableId || undefined), row_id: r.rowId, seq: r.seq, changes: r.changes, needs_match: e.needsMatch, ...(r.data ? { data: r.data } : {}) } satisfies RunTrigger,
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
  if (made > 0) wakeRunner();
  return made;
}

type Payload = Record<string, unknown>;

/** The ids of a task the automation may hear of: private tasks never (design 3); a tree automation: tasks of a list of its tree or of people of its tree; a personal one: tasks it concerns its owner. */
async function taskInScope(db: Db, e: Entry, p: { task_id: string; list_id: string | null; assigner_id: string; assignee_id: string | null; watcher_ids: string[]; current_approver_id: string | null }): Promise<boolean> {
  if (e.auto.kind === "personal") {
    const me = e.auto.ownerUserId;
    return !!me && (p.assigner_id === me || p.assignee_id === me || p.current_approver_id === me || p.watcher_ids.includes(me));
  }
  const mgr = e.auto.treeManagerId;
  if (!mgr) return false;
  const people = [p.assigner_id, p.assignee_id].filter((x): x is string => !!x);
  const r = await db.execute(sql`SELECT 1 FROM ws_lists l WHERE /*scope:system*/ ${p.list_id}::uuid IS NOT NULL AND l.id = ${p.list_id}::uuid AND l.tree_id = ${mgr}::uuid
    UNION ALL SELECT 1 FROM org_memberships m WHERE m.user_id = ANY(${`{${people.join(",")}}`}::uuid[]) AND m.manager_id = ${mgr}::uuid AND m.valid_to IS NULL LIMIT 1`);
  return r.rows.length > 0;
}

const MEANINGS_OK = (wanted: unknown, got: string | null): boolean => !Array.isArray(wanted) || wanted.length === 0 || (got !== null && wanted.includes(got));

/** The candidates an event gives one event-trigger entry (the filters of the trigger config applied). */
async function candidatesOf(db: Db, ev: OutboxRow, e: Entry): Promise<Candidate[]> {
  const p = ev.payload as Payload;
  if (e.kind === "deal.status_changed") {
    const q = p as { table_id: string; row_id: string; from_meaning: string | null; to_meaning: string | null; from_option: string | null; to_option: string | null };
    if (q.table_id !== e.tableId || !MEANINGS_OK(e.cfg.to, q.to_meaning) || !MEANINGS_OK(e.cfg.from, q.from_meaning)) return [];
    return [{ rowId: q.row_id, data: { from_meaning: q.from_meaning, to_meaning: q.to_meaning, from_option: q.from_option, to_option: q.to_option } }];
  }
  if (e.kind === "deal.payment_confirmed") {
    const q = p as { table_id: string; deals: { deal_id: string; payment_ids?: string[]; items?: { payment_id: string; amount: number }[] }[] };
    if (q.table_id !== e.tableId) return [];
    return q.deals.flatMap((d): Candidate[] => {
      const items = d.items ?? (d.payment_ids ?? []).map((id) => ({ payment_id: id, amount: null as number | null }));
      return items.length === 0 ? [{ rowId: d.deal_id, data: { payment_id: null, amount: null } }] : items.map((it) => ({ rowId: d.deal_id, key: it.payment_id, data: { payment_id: it.payment_id, amount: it.amount } }));
    });
  }
  if (e.kind === "form.submitted") {
    const q = p as { form_id: string; user_id: string | null; response_id?: string; table_id?: string | null; row_id?: string | null };
    if (q.form_id !== e.cfg.form_id || !q.response_id) return [];
    return [{ rowId: q.row_id ?? q.response_id, tableId: q.table_id ?? undefined, key: q.response_id, data: { form_id: q.form_id, response_id: q.response_id, user_id: q.user_id } }];
  }
  // Workhub tasks (`ws.task.*`): carry the whole picture of the task after the change.
  const t = p as { task_id: string; name: string; status: string; list_id: string | null; assigner_id: string; assignee_id: string | null; current_approver_id: string | null; watcher_ids: string[]; due_at: string | null; row_table_id: string | null; row_id: string | null; is_private: boolean; actor_id: string | null; from?: string; to?: string; reason?: string | null };
  if (t.is_private) return [];
  if (e.cfg.list_id && e.cfg.list_id !== t.list_id) return [];
  let extra: Record<string, unknown> = {};
  if (e.kind === "task.status_changed") {
    if (e.cfg.to_status && e.cfg.to_status !== t.to) return [];
    extra = { previous_status: t.from ?? null };
  } else if (e.kind === "task.decided") {
    // An approval ends in "done" (approved) or goes back to "doing" (returned), from the status "review" (module10 3.5).
    if (t.from !== "review" || (t.to !== "done" && t.to !== "doing")) return [];
    const decision = t.to === "done" ? "approved" : "returned";
    if (e.cfg.decision && e.cfg.decision !== "any" && e.cfg.decision !== decision) return [];
    extra = { decision, decided_by: t.actor_id };
  }
  if (!(await taskInScope(db, e, t))) return [];
  return [{ rowId: t.task_id, data: { task_id: t.task_id, title: t.name, status: t.status, assignee_id: t.assignee_id, assigner_id: t.assigner_id, list_id: t.list_id, due_at: t.due_at, row_table_id: t.row_table_id, row_id: t.row_id, ...extra } }];
}

const WATCHED_EVENTS = new Set(["datahub.row.created", "datahub.row.updated", "datahub.row.deleted", "datahub.formula.recalculated", "deal.status.changed", "deal.payment.confirmed", "form.response.submitted", "ws.task.created", "ws.task.status_changed"]);

/** The subscriber (name `automation.match`, in `defaultSubscribers`). */
export const automationMatcher: Subscriber = {
  name: "automation.match",
  match: (event) => event.startsWith("automation.automation.") || WATCHED_EVENTS.has(event),
  async handle(ev, db) {
    if (ev.event.startsWith("automation.automation.")) {
      markIndexDirty();
      return;
    }
    const idx = await getIndex(db);
    if (idx.count === 0) return;
    const actor = (ev.actor ?? null) as ActorRef | null;
    const depth = actor?.chainDepth ?? 0;

    // An event of another module: the triggers that listen to it by name.
    if (!ev.event.startsWith("datahub.")) {
      for (const e of idx.byEvent.get(ev.event) ?? []) {
        // What the automation did itself, or an import, only when its settings ask (design 8.3).
        if (actor?.automationId === e.auto.id && e.settings.ignore_own_changes) continue;
        if (actor?.bulk && !e.settings.include_bulk_import) continue;
        await makeRuns(db, ev, e, await candidatesOf(db, ev, e), depth);
      }
      return;
    }
    const p = ev.payload as { table_id: string; row_ids?: string[]; columns?: string[]; seq?: number; state?: string; reader?: string; changes?: { row_id: string; column: string; old: unknown; new: unknown }[] };
    const entries = idx.byTable.get(p.table_id);
    if (!entries?.length) return;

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
      ev.event === "datahub.row.created" ? e.kind === "row.created" || e.kind === "row.changed" || e.kind === "deal.participants_changed" : ev.event === "datahub.row.updated" ? e.kind === "row.updated" || e.kind === "row.changed" || e.kind === "deal.participants_changed" : e.kind === "row.deleted";
    const rowIds = p.row_ids ?? [];
    let history: History | null = null;
    const shared: PreShared = { types: null, rows: null };
    for (const e of entries.filter(wanted)) {
      // What the automation did itself, or an import, only when its settings ask (design 8.3).
      if (actor?.automationId === e.auto.id && e.settings.ignore_own_changes) continue;
      if (actor?.bulk && !e.settings.include_bulk_import) continue;
      // "updated" and the people of a deal (a deal made with people counts: they were set) listen to their columns only.
      const byColumns = e.columns.length > 0 && (ev.event === "datahub.row.updated" || e.kind === "deal.participants_changed");
      if (byColumns && !(p.columns ?? []).some((c) => e.columns.includes(c))) continue;
      history ??= await historyOf(ev, db, p.table_id, rowIds);
      const pre = e.pre ? await prefilterData(db, p.table_id, e.pre, rowIds, shared) : null;
      const cands: Candidate[] = [];
      for (const rowId of rowIds) {
        const h = history.get(rowId);
        if (byColumns && !e.columns.some((c) => h?.changes[c])) continue;
        const changes = ev.event === "datahub.row.created" ? undefined : h?.changes;
        if (e.pre && pre && surelyNoMatch(e.pre, pre.rows?.get(rowId) ?? null, changes, new Date())) continue;
        cands.push({ rowId, seq: p.seq, changes });
      }
      await makeRuns(db, ev, e, cands, depth);
    }
  },
};
