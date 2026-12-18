import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Logger } from "pino";
import { businessDate, isAppError, toActorRef, type Actor, type EdgeHandle, type Flow, type FlowNode } from "@soe/shared";
import { enqueueOutbox, newId, writeAudit, type AutomationRow, type Db, type Executor } from "@soe/db";
import type { OperationExecutor } from "../../core/executor";
import type { Registry } from "../../core/registry";
import { notify, NOTIFICATION_TYPES, stableId } from "../notification";
import { vnShow } from "../notification/due-engine";
import { loadTableAccess } from "../datahub/access";
import { TableSchema } from "../datahub/table-schema";
import { columnTypeDef } from "../datahub/column-types";
import { type StepData } from "./expressions";
import { isOperationAllowedForAutomation } from "./policy";
import { markIndexDirty } from "./matcher";
import { setJsPoolSize } from "./js-pool";
import { nodeDef, NO_VARIABLE_KEYS, stepName } from "./node-catalog";
import { lastRowSample, usableSource } from "./sheet-steps";
import { MAX_ITERATION, STEP_FUNCTIONS, StepError, stepConfig, type StepEnv, type StepOutcome } from "./steps";
import { evaluateCondition, resolveDeep, type ConditionSpec } from "./expressions";
import { MAX_STEPS_PER_RUN, STALE_RUN_MS, setRunnerWaker, wakeRunner, STATE_OUT_MAX_CHARS, STEP_IO_MAX_CHARS, automationActor, buildTree, canRunAs, parseFlow, runAsUser, runOf, settingsOf, type FlowTree, type Run, type RunTrigger } from "./run-model";

/**
 * The runner (design module13 8.2, steps 3-6, 8.3). A run is a row of `automation_runs`; the table is the queue: `claimRun` takes the oldest `queued` run whose
 * record has no run before it (the same automation and record go one after the other), `executeRun` walks the pinned flow, writes every step as soon as it is done and
 * ends the run. A run left `running` by a dead worker is queued again (`resumeStaleRuns`); the steps it already did are not done again (their outputs are in `state.out`, and
 * what a step writes carries an `Idempotency-Key` made of the run, the node and the iteration).
 */

export const NO_MATCH_REASON = "Không khớp điều kiện của trigger.";
export const NO_ACCESS_REASON = "Người chạy không còn xem được dòng này.";
const CANCELLED = Symbol("cancelled");

export interface RunnerDeps {
  db: Db;
  executor: OperationExecutor;
  registry: Registry;
  logger: Logger;
  /** Base of the wait between two tries of a step (ms); tests use a small one. */
  retryBaseMs?: number;
  /** Key that opens the saved Connections of the HTTP node (`AUTH_SECRET`). */
  authSecret?: string;
  /** Tests only: the HTTP node may call a local server. */
  allowLocalHttp?: boolean;
  /** `APP_ENV` of the instance (`test` blocks the HTTP node). */
  appEnv?: "prod" | "test";
}

// ---- storing a step ----------------------------------------------------------------------------------------------------------------------

const SECRET_KEY = /secret|password|passwd|token|authorization|api[_-]?key|cookie/i;
/** Hides what looks like a secret and cuts the value to 16 KB (design 8.1). */
export function maskForStore(value: unknown): unknown {
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > 8) return "…";
    if (Array.isArray(v)) return v.slice(0, 200).map((x) => walk(x, depth + 1));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEY.test(k) ? "***" : walk(x, depth + 1)]));
    return v;
  };
  const masked = walk(value, 0);
  const s = JSON.stringify(masked ?? null);
  return s.length <= STEP_IO_MAX_CHARS ? masked : { _truncated: true, text: s.slice(0, STEP_IO_MAX_CHARS) };
}

export interface StepRecord {
  node_id: string;
  type: string;
  label: string;
  iteration: number;
  status: "succeeded" | "failed" | "skipped";
  input: unknown;
  output: unknown;
  error: { code: string; message: string; details?: unknown } | null;
  attempts: number;
  started_at: string;
  finished_at: string;
}

function toStepError(e: unknown, logger?: Logger): StepError {
  if (e instanceof StepError) return e;
  if (isAppError(e)) return new StepError(e.code, e.message, e.details);
  logger?.error({ err: e }, "automation step crashed");
  return new StepError("internal_error", "Lỗi hệ thống khi chạy bước.", undefined, true);
}
/** Codes a second try cannot change. */
const NO_RETRY = new Set(["js_error", "js_timeout", "js_memory", "js_output_too_large", "http_blocked", "http_disabled", "http_too_large", "http_redirects", "invalid_url", "invalid_list", "too_many_items", "delay_too_long", "invalid_date", "not_configured", "forbidden", "not_found", "validation_error", "period_locked", "conflict", "invalid_config", "missing_value", "formula_error", "not_supported", "automation_forbidden", "ai_not_allowed", "quota_exceeded",
  // Google Sheet (13K-S1): a missing file, tab, column or right, a made-up value, and above all a write that may or may not have reached Google (never done twice by itself)
  "sheet_gone", "sheet_range", "sheet_write_unknown", "sheet_column_missing", "sheet_column_duplicate", "sheet_not_found", "sheet_ambiguous", "sheet_too_big", "sheet_source_forbidden", "sheet_source_gone", "sheet_owner_inactive", "sheet_not_bound",
  "google_not_linked", "google_revoked", "google_drive_off", "google_not_configured", "outbound_blocked", "invalid_value"]);

// ---- the walk -----------------------------------------------------------------------------------------------------------------------------

export interface FlowResult {
  /** `waiting`: a Delay step was reached; the run sleeps until `resumeAt` and then goes on (the steps above are kept). */
  status: "succeeded" | "failed" | "skipped" | "waiting" | "yield";
  reason: string | null;
  steps: StepRecord[];
  resumeAt?: Date;
  /** `yield`: the run leaves this lane and waits in the queue of `toLane` (13G); what it did is kept in `state.out`. */
  toLane?: "internal" | "http";
}

export interface FlowRun {
  deps: Pick<RunnerDeps, "registry" | "logger" | "retryBaseMs" | "authSecret" | "allowLocalHttp" | "appEnv"> & { executor: OperationExecutor };
  db: Executor;
  auto: AutomationRow;
  run: { id: string; chainDepth: number; trigger: RunTrigger };
  tree: FlowTree;
  mode: "real" | "test";
  /** The step to stop after (a trial run of one node: only the path to it runs). */
  until?: string;
  /** The lane this walk runs in (13G): a real run in the internal lane leaves it before an HTTP step, and one in the HTTP lane leaves it right after. Absent = no lanes (trial runs, tests). */
  lane?: "internal" | "http";
  /** Done steps taken from an earlier try of this run: `<node id>#<iteration>` -> output and branch. */
  saved?: Record<string, { output: unknown; handle?: EdgeHandle | null }>;
  /** Called after each step: false = stop (the run was cancelled). */
  onStep?(rec: StepRecord, saved: { key: string; output: unknown; handle: EdgeHandle | null | undefined } | null): Promise<boolean>;
  /** Outcome of the trigger stage (the first node); a string = the run ends as skipped with that reason. */
  start(env: StepEnv): Promise<unknown | string>;
}

const ancestors = (tree: FlowTree, id: string): Set<string> => {
  const parent = new Map<string, string>();
  for (const [s, es] of tree.children) for (const e of es) parent.set(e.target, s);
  const out = new Set<string>([id]);
  for (let cur = parent.get(id); cur; cur = parent.get(cur)) out.add(cur);
  return out;
};

export async function runFlow(f: FlowRun): Promise<FlowResult> {
  const data: StepData = {};
  const steps: StepRecord[] = [];
  const registry = f.deps.registry;
  const actor: Actor = automationActor(f.auto, f.run);
  /** What the delays that already ran took (their saved outputs): the 30 days of a run count all of them. */
  const delayedMs = (): number => {
    let sum = 0;
    for (const [key, v] of Object.entries(f.saved ?? {})) {
      const node = f.tree.nodes.get(key.slice(0, key.lastIndexOf("#")));
      if (node?.type === "logic.delay") sum += Number((v.output as { waited_ms?: number } | null)?.waited_ms) || 0;
    }
    return sum;
  };
  const env: StepEnv = {
    db: f.db, registry, auto: f.auto, run: f.run, tree: f.tree, data, actor, mode: f.mode, now: new Date(),
    runtime: { authSecret: f.deps.authSecret, allowLocalHttp: f.deps.allowLocalHttp, appEnv: f.deps.appEnv }, delayedMs,
    async call(op, input, at) {
      const o = registry.get(op);
      const allowed = isOperationAllowedForAutomation(o);
      if (!allowed.allowed) throw new StepError("automation_forbidden", allowed.message);
      const key = `run:${f.run.id}:${at.node}:${at.iteration}${at.tag ? `:${at.tag}` : ""}`.slice(0, 200);
      try {
        const r = await f.deps.executor.execute(op, input, { actor, requestId: randomUUID(), idempotencyKey: o!.kind === "command" ? key : null });
        return r.result;
      } catch (e) {
        if (isAppError(e)) throw new StepError(e.code, e.message, e.details);
        throw e;
      }
    },
  };
  const keep = f.until ? ancestors(f.tree, f.until) : null;
  let count = 0;
  let end: FlowResult | null = null;

  const record = async (node: FlowNode, iteration: number, started: Date, attempts: number, status: StepRecord["status"], input: unknown, output: unknown, error: StepRecord["error"], saved: { key: string; output: unknown; handle: EdgeHandle | null | undefined } | null): Promise<boolean> => {
    const rec: StepRecord = { node_id: node.id, type: node.type, label: node.label, iteration, status, input: maskForStore(input ?? null), output: maskForStore(output ?? null), error, attempts, started_at: started.toISOString(), finished_at: new Date().toISOString() };
    steps.push(rec);
    return (await f.onStep?.(rec, saved)) !== false;
  };

  /** Runs one node and everything below it. False = the run ends here (`end` is set). */
  const walk = async (nodeId: string, iteration: number): Promise<boolean> => {
    const node = f.tree.nodes.get(nodeId)!;
    if (keep && !keep.has(nodeId)) return true;
    if (++count > MAX_STEPS_PER_RUN) {
      end = { status: "failed", reason: `Vượt ${MAX_STEPS_PER_RUN} bước trong một lượt.`, steps };
      return false;
    }
    const key = `${nodeId}#${iteration}`;
    const prior = f.saved?.[key];
    let outcome: StepOutcome;
    if (prior) {
      data[nodeId] = prior.output;
      outcome = { output: prior.output, handle: prior.handle };
      // The list of a loop is not kept: read it again (the same steps above gave the same outputs).
      if (node.type === "logic.loop") outcome.items = (await STEP_FUNCTIONS["logic.loop"]!(env, node, stepConfig(node), iteration)).items;
    } else {
      if (node.type === "http.request" && f.mode === "real" && f.lane === "internal") {
        end = { status: "yield", reason: null, steps, toLane: "http" };
        return false;
      }
      const def = nodeDef(node.type);
      const policy = node.on_error ?? { mode: "stop" as const, retries: 3 };
      const maxTries = policy.mode === "retry" && def?.retryable ? 1 + policy.retries : 1;
      const started = new Date();
      let attempt = 0;
      let input: unknown = null;
      for (;;) {
        attempt++;
        try {
          if (f.mode === "test" && node.type === "logic.delay") {
            outcome = { output: { skipped: true, resumed_at: new Date().toISOString() } };
          } else if (f.mode === "test" && node.type === "http.request") {
            const cfg = stepConfig(node);
            outcome = { input: { method: cfg.method, url: cfg.url }, output: { status: 200, headers: {}, body: cfg.response_sample ?? null, sample: true } };
          } else if (node.type.startsWith("trigger.")) {
            const r = await f.start(env);
            if (typeof r === "string") {
              end = { status: "skipped", reason: r, steps };
              return false;
            }
            outcome = { output: r };
          } else {
            const fn = STEP_FUNCTIONS[node.type];
            if (!fn) throw new StepError("not_supported", `Loại bước "${def?.label ?? node.type}" chưa chạy được.`);
            outcome = await fn(env, node, stepConfig(node), iteration);
          }
          break;
        } catch (e) {
          if (e === CANCELLED) throw e;
          const err = toStepError(e, f.deps.logger);
          if (attempt < maxTries && !NO_RETRY.has(err.code)) {
            await new Promise((r) => setTimeout(r, (f.deps.retryBaseMs ?? 1000) * 2 ** (attempt - 1) * (0.75 + Math.random() * 0.5)));
            continue;
          }
          const error = { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) };
          const inHttpLane = f.lane === "http" && node.type === "http.request";
          // A failed step still says what it meant to do: its settings with the variables filled in (an empty one shows up empty).
          const planned = input ?? resolveDeep(node.config, data, NO_VARIABLE_KEYS);
          const cont = await record(node, iteration, started, attempt, "failed", planned, null, error, inHttpLane && policy.mode === "skip" ? { key, output: { error: error.message }, handle: null } : null);
          if (!cont) throw CANCELLED;
          if (policy.mode === "skip") {
            data[nodeId] = { error: error.message };
            if (inHttpLane) {
              end = { status: "yield", reason: null, steps, toLane: "internal" };
              return false;
            }
            return walkChildren(node, iteration, undefined);
          }
          end = { status: "failed", reason: `Bước "${stepName(node)}" lỗi: ${err.message}`, steps };
          return false;
        }
      }
      input = outcome.input;
      data[nodeId] = outcome.output;
      const big = JSON.stringify(outcome.output ?? null).length > STATE_OUT_MAX_CHARS;
      const cont = await record(node, iteration, started, attempt, "succeeded", input, outcome.output, null, big ? null : { key, output: outcome.output, handle: outcome.handle });
      if (!cont) throw CANCELLED;
      if (f.lane === "http" && node.type === "http.request" && !big) {
        end = { status: "yield", reason: null, steps, toLane: "internal" };
        return false;
      }
    }
    if (outcome.stop) {
      end = { status: outcome.stop.status, reason: outcome.stop.reason, steps };
      return false;
    }
    if (outcome.wait && !prior) {
      end = { status: "waiting", reason: null, steps, resumeAt: outcome.wait.until };
      return false;
    }
    if (f.until === nodeId) return true;
    if (node.type === "logic.loop") return walkLoop(node, iteration, outcome.items ?? []);
    return walkChildren(node, iteration, outcome.handle);
  };

  /** The body once per element (its steps carry the iteration number: it is part of their Idempotency-Key and of the stored step), then "Xong". */
  const walkLoop = async (node: FlowNode, iteration: number, items: unknown[]): Promise<boolean> => {
    const total = items.length;
    const edgesOf = (handle: EdgeHandle) => (f.tree.children.get(node.id) ?? []).filter((e) => e.handle === handle);
    for (let i = 0; i < total; i++) {
      const inner = iteration * 1000 + i + 1;
      if (inner > MAX_ITERATION) {
        end = { status: "failed", reason: `Vòng lặp "${stepName(node)}" lồng quá sâu.`, steps };
        return false;
      }
      data[node.id] = { item: items[i], index: i, total };
      for (const e of edgesOf("body")) if (!(await walk(e.target, inner))) return false;
    }
    data[node.id] = { item: null, index: total - 1, total };
    for (const e of edgesOf("done")) if (!(await walk(e.target, iteration))) return false;
    return true;
  };

  const walkChildren = async (node: FlowNode, iteration: number, handle: EdgeHandle | null | undefined): Promise<boolean> => {
    const def = nodeDef(node.type);
    const edges = (f.tree.children.get(node.id) ?? []).filter((e) => (def && def.handles.length > 0 ? e.handle === handle : e.handle === null));
    for (const e of edges) if (!(await walk(e.target, iteration))) return false;
    return true;
  };

  try {
    await walk(f.tree.triggerId, 0);
  } catch (e) {
    if (e === CANCELLED) return { status: "skipped", reason: "Đã huỷ.", steps };
    throw e;
  }
  return end ?? { status: "succeeded", reason: null, steps };
}

// ---- the trigger stage ---------------------------------------------------------------------------------------------------------------------

/** Turns changes of the history (stored values) into names, with the columns the automation sees. */
async function labelled(db: Executor, actor: Actor, tableId: string, values: Record<string, unknown>): Promise<Record<string, unknown>> {
  const acc = await loadTableAccess({ db, actor } as never, tableId, "view");
  const schema = await TableSchema.load(db, acc);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    const c = schema.tryResolve(k);
    if (!c) continue;
    const def = columnTypeDef(c.type);
    out[k] = def?.toLabel ? def.toLabel(v as never, c) : v;
  }
  return out;
}

/** The name of a row as people call it: the company name of a deal, else the first text column that has a value (only cells the automation can read are in `row`). Cut to 80 characters. */
async function rowTitle(db: Executor, tableId: string, row: Record<string, unknown>): Promise<string | null> {
  const cols = (await db.execute(sql`SELECT key FROM dh_columns WHERE /*scope:system*/ table_id = ${tableId}::uuid AND deleted_at IS NULL AND (type = 'text' OR role = 'ten_cong_ty') ORDER BY (role IS NOT DISTINCT FROM 'ten_cong_ty') DESC, position, id`)).rows as { key: string }[];
  for (const c of cols) {
    const v = row[c.key];
    if (typeof v === "string" && v.trim()) return v.trim().slice(0, 80);
  }
  return null;
}

/**
 * The first node: reads the row of the trigger as the automation (its rights), waits for the formulas of the write (`consistent_after`), then checks the condition of
 * the trigger and "only when it becomes true". A string back = the run ends as skipped with that reason.
 */
export function triggerStart(f: Pick<FlowRun, "tree" | "auto" | "run" | "mode">, sample?: { row_id?: string; payload?: unknown }): (env: StepEnv) => Promise<unknown | string> {
  return async (env) => {
    const t = f.run.trigger;
    const node = f.tree.nodes.get(f.tree.triggerId)!;
    const cfg = stepConfig(node) as { table_id?: string; condition?: ConditionSpec; only_when_becomes_match?: boolean };
    if (t.kind === "schedule") return { scheduled_at: t.scheduled_at ?? new Date().toISOString() };
    if (node.type === "trigger.webhook") return f.mode === "test" ? { body: sample?.payload ?? null, headers: {} } : { body: t.body ?? null, headers: t.headers ?? {} };
    // A new row of a Google Sheet (design module13 16.4): the poll put the row in the run; a trial run takes the last row there is. The file is checked again here: the run may have waited in the queue.
    if (node.type === "trigger.sheet.row_added") {
      const sc = cfg as unknown as { source_id: string; sheet_id: number };
      if (f.mode === "test") return lastRowSample(env, sc);
      await usableSource(env, sc.source_id);
      return t.data ?? {};
    }
    const D: Record<string, unknown> = t.data ?? (sample?.payload && typeof sample.payload === "object" ? (sample.payload as Record<string, unknown>) : {});
    // A Workhub task event carries the whole picture of the task: nothing to read (design module13 5).
    if (t.kind.startsWith("task.")) return D;
    const rowId = sample?.row_id ?? t.row_id;
    let tableId = t.table_id ?? cfg.table_id;
    if (!tableId && rowId) tableId = ((await env.db.execute(sql`SELECT table_id FROM dh_rows WHERE /*scope:system*/ id = ${rowId}::uuid`)).rows[0] as { table_id: string } | undefined)?.table_id;
    if (!tableId || !rowId) return {};
    const call = (op: string, input: Record<string, unknown>) => env.call(op, input, { node: node.id, iteration: 0, tag: op });
    let out: { row_id: string; row: Record<string, unknown>; changes: Record<string, unknown>; row_title?: string | null };
    try {
      if (t.kind === "row.deleted") {
        const old = Object.fromEntries(Object.entries(t.changes ?? {}).map(([k, c]) => [k, c.old]));
        out = { row_id: rowId, row: await labelled(env.db, env.actor, tableId, old), changes: {} };
      } else {
        const row = (await call("datahub.row.get", { table_id: tableId, row_id: rowId, labels: "true", ...(t.seq ? { consistent_after: t.seq } : {}) })) as { data: Record<string, unknown> };
        const ch: Record<string, unknown> = {};
        if (t.changes) {
          const olds = await labelled(env.db, env.actor, tableId, Object.fromEntries(Object.entries(t.changes).map(([k, c]) => [k, c.old])));
          const news = await labelled(env.db, env.actor, tableId, Object.fromEntries(Object.entries(t.changes).map(([k, c]) => [k, c.new])));
          for (const k of Object.keys(t.changes)) if (k in news) ch[k] = { old: olds[k] ?? null, new: news[k] ?? null };
        }
        out = { row_id: rowId, row: row.data, changes: ch };
      }
    } catch (e) {
      if (e instanceof StepError && (e.code === "not_found" || e.code === "forbidden")) return NO_ACCESS_REASON;
      throw e;
    }
    out.row_title = await rowTitle(env.db, tableId, out.row);
    if (t.needs_match && f.mode === "real" && cfg.condition) {
      const now = evaluateCondition(cfg.condition, { [node.id]: out }, env.now);
      if (!now.ok) throw new StepError("formula_error", now.error.message, now.error);
      if (!now.value) return NO_MATCH_REASON;
      // A new row has no "before"; a deleted row has no changes, so "before" would equal "now" and the flag would stop every run: both ignore it.
      if (cfg.only_when_becomes_match && t.kind !== "row.created" && t.kind !== "row.deleted") {
        const before = { ...out.row, ...Object.fromEntries(Object.entries(out.changes).map(([k, c]) => [k, (c as { old: unknown }).old])) };
        const was = evaluateCondition(cfg.condition, { [node.id]: { ...out, row: before } }, env.now);
        if (was.ok && was.value) return NO_MATCH_REASON;
      }
    }
    return richTriggerOutput(env, t, D, tableId, out);
  };
}

/** The status of a deal as the trigger tells it: the meaning and the name of the option of the column with the role `trang_thai` (the option id given, or the one the row holds now). */
async function statusOf(db: Executor, tableId: string, rowId: string, optionId?: string | null): Promise<{ meaning: string | null; name: string | null }> {
  const col = (await db.execute(sql`SELECT key, config FROM dh_columns WHERE /*scope:system*/ table_id = ${tableId}::uuid AND role = 'trang_thai' AND deleted_at IS NULL LIMIT 1`)).rows[0] as { key: string; config: { options?: { id: string; name: string; meaning?: string }[] } } | undefined;
  if (!col) return { meaning: null, name: null };
  let id = optionId;
  if (id === undefined) id = ((await db.execute(sql`SELECT data ->> ${col.key} AS v FROM dh_rows WHERE /*scope:system*/ id = ${rowId}::uuid`)).rows[0] as { v: string | null } | undefined)?.v ?? null;
  const o = (col.config.options ?? []).find((x) => x.id === id);
  return { meaning: o?.meaning ?? null, name: o?.name ?? null };
}

/** What the trigger nodes of the deals and the forms add to the row they read (the fields the catalog promises: `outputSchema`). */
/** The deal a row belongs to: the row itself in a Deals table, the deal of an instalment (column with the role `deal`) in the Đợt thanh toán table; null in another table. */
async function dealOfRow(env: StepEnv, tableId: string, out: { row_id: string; row: Record<string, unknown> }): Promise<{ deal_id: string | null; deal_name: string | null }> {
  const cols = (await env.db.execute(sql`SELECT c.key, c.role FROM dh_columns c WHERE /*scope:system*/ c.table_id = ${tableId}::uuid AND c.role IN ('ten_cong_ty', 'deal') AND c.deleted_at IS NULL`)).rows as { key: string; role: string }[];
  const name = cols.find((c) => c.role === "ten_cong_ty");
  const link = cols.find((c) => c.role === "deal");
  let dealId: string | null = null;
  let nameOf: unknown = null;
  if (name) {
    dealId = out.row_id;
    nameOf = out.row[name.key];
  } else if (link) {
    const v = out.row[link.key];
    const first = Array.isArray(v) ? v[0] : v;
    dealId = typeof first === "string" ? first : typeof first === "object" && first !== null ? ((first as { id?: string }).id ?? null) : null;
    if (dealId) {
      const r = (await env.db.execute(sql`SELECT r.data ->> n.key AS name FROM dh_rows r JOIN dh_columns n ON n.table_id = r.table_id AND n.role = 'ten_cong_ty' AND n.deleted_at IS NULL WHERE /*scope:system*/ r.id = ${dealId}::uuid LIMIT 1`)).rows[0] as { name: string | null } | undefined;
      nameOf = r?.name ?? null;
    }
  }
  return { deal_id: dealId, deal_name: typeof nameOf === "string" && nameOf ? nameOf : null };
}

/** The date the trigger counts from (the cell of its column) as people write it in Vietnam, `20/07/2027`; null when the cell is empty. The same text the old due reminders showed. */
async function dateVn(env: StepEnv, tableId: string, row: Record<string, unknown>): Promise<string | null> {
  const ref = String((env.tree.nodes.get(env.tree.triggerId)?.config as { column?: string } | undefined)?.column ?? "").trim();
  const col = (await env.db.execute(sql`SELECT key FROM dh_columns WHERE /*scope:system*/ table_id = ${tableId}::uuid AND deleted_at IS NULL AND (key = ${ref} OR lower(btrim(name)) = lower(${ref})) ORDER BY (key = ${ref}) DESC LIMIT 1`)).rows[0] as { key: string } | undefined;
  const v = col ? row[col.key] : null;
  if (typeof v !== "string" || !v) return null;
  const day = v.length === 10 ? v : businessDate(new Date(v));
  return vnShow(day);
}

async function richTriggerOutput(env: StepEnv, t: RunTrigger, D: Record<string, unknown>, tableId: string, out: { row_id: string; row: Record<string, unknown>; changes: Record<string, unknown>; row_title?: string | null }): Promise<unknown> {
  if (t.kind === "date_offset") return { ...out, due_at: t.due_at ?? null, offset_index: t.offset_index ?? 0, date_vn: await dateVn(env, tableId, out.row), ...(await dealOfRow(env, tableId, out)) };
  if (t.kind.startsWith("deal.")) {
    const base = { ...out, deal_id: out.row_id, deal_name: (await dealOfRow(env, tableId, out)).deal_name, deal: out.row };
    if (t.kind === "deal.status_changed") {
      const to = await statusOf(env.db, tableId, out.row_id, (D.to_option as string | null | undefined) ?? null);
      return { ...base, status: (D.to_meaning as string | null | undefined) ?? to.meaning, status_name: to.name, previous_status: (D.from_meaning as string | null | undefined) ?? null };
    }
    const now = await statusOf(env.db, tableId, out.row_id);
    if (t.kind === "deal.payment_confirmed") return { ...base, status: now.meaning, status_name: now.name, payment_id: D.payment_id ?? null, amount: D.amount ?? null };
    const people = (await env.db.execute(sql`SELECT c.key FROM dh_columns c WHERE /*scope:system*/ c.table_id = ${tableId}::uuid AND c.role = 'nguoi_tham_gia' AND c.deleted_at IS NULL ORDER BY c.position`)).rows as { key: string }[];
    return { ...base, status: now.meaning, status_name: now.name, participants: people.flatMap((c) => { const v = out.row[c.key]; return Array.isArray(v) ? v : v ? [v] : []; }) };
  }
  if (t.kind === "form.submitted") {
    const score = D.response_id ? ((await env.db.execute(sql`SELECT score FROM form_scores WHERE /*scope:system*/ response_id = ${D.response_id as string}::uuid ORDER BY attempt_no DESC LIMIT 1`)).rows[0] as { score: number | null } | undefined)?.score ?? null : null;
    return { ...out, form_id: D.form_id ?? null, response_id: D.response_id ?? null, table_id: tableId, answers: out.row, score, submitter_id: D.user_id ?? null };
  }
  return out;
}

// ---- queue --------------------------------------------------------------------------------------------------------------------------------

/**
 * Takes the next queued run that may start: due, and with no earlier run of the same automation and record still queued or running.
 * Fair (13G): with a `round` (kept by the loop) it takes the oldest run of an automation that has not had its turn in this round; when every automation with work
 * has had one the round starts again. One automation with thousands of runs waiting so does not keep the others behind it. Runs wait in one of two queues: the HTTP
 * lanes take the runs whose next step is an HTTP call (`state.lane = 'http'`), the internal lanes take the others.
 */
export async function claimRun(db: Db, lane: "internal" | "http" = "internal", round?: Set<string>): Promise<Run | null> {
  let run = round?.size ? await claimOnce(db, lane, [...round]) : null;
  if (!run) {
    round?.clear();
    run = await claimOnce(db, lane, []);
  }
  if (run) round?.add(run.automationId);
  return run;
}

async function claimOnce(db: Db, lane: "internal" | "http", exclude: string[]): Promise<Run | null> {
  const laneSql = lane === "http" ? sql`q.state->>'lane' = 'http'` : sql`coalesce(q.state->>'lane', '') <> 'http'`;
  const skipSql = exclude.length ? sql`AND NOT (q.automation_id = ANY(${`{${exclude.join(",")}}`}::uuid[]))` : sql``;
  return db.transaction(async (tx) => {
    // A `waiting` run (a Delay step) is taken up like a queued one once its time has come.
    const r = await tx.execute(sql`SELECT q.id FROM automation_runs q WHERE /*scope:system*/ q.status IN ('queued', 'waiting') AND q.available_at <= now() AND ${laneSql} ${skipSql}
      AND NOT EXISTS (SELECT 1 FROM automation_runs o WHERE o.automation_id = q.automation_id AND q.record_key IS NOT NULL AND o.record_key = q.record_key AND o.id <> q.id
        AND (o.status = 'running' OR (o.status IN ('queued', 'waiting') AND o.available_at <= now() AND (o.created_at, o.id) < (q.created_at, q.id))))
      ORDER BY q.created_at, q.id LIMIT 1 FOR UPDATE OF q SKIP LOCKED`);
    const id = (r.rows[0] as { id: string } | undefined)?.id;
    if (!id) return null;
    const u = await tx.execute(sql`UPDATE automation_runs SET status = 'running', started_at = coalesce(started_at, now()), heartbeat_at = now() WHERE /*scope:system*/ id = ${id}::uuid RETURNING *`);
    return mapRun(u.rows[0] as Record<string, unknown>);
  });
}

function mapRun(r: Record<string, unknown>): Run {
  return runOf({
    id: r.id as string, automationId: r.automation_id as string, versionId: (r.version_id as string | null) ?? null, triggerKey: r.trigger_key as string, trigger: r.trigger as never,
    status: r.status as string, reason: (r.reason as string | null) ?? null, chainDepth: r.chain_depth as number, nextNode: (r.next_node as string | null) ?? null, recordKey: (r.record_key as string | null) ?? null,
    availableAt: r.available_at as Date, heartbeatAt: (r.heartbeat_at as Date | null) ?? null, dismissedAt: (r.dismissed_at as Date | null) ?? null, dismissedBy: (r.dismissed_by as string | null) ?? null,
    state: r.state as never, startedAt: (r.started_at as Date | null) ?? null, finishedAt: (r.finished_at as Date | null) ?? null, createdAt: r.created_at as Date,
  });
}

/** Queues again the runs a dead worker left `running` (no heartbeat for 10 minutes). */
export async function resumeStaleRuns(db: Db, staleMs = STALE_RUN_MS): Promise<number> {
  const r = await db.execute(sql`UPDATE automation_runs SET status = 'queued' WHERE /*scope:system*/ status = 'running' AND coalesce(heartbeat_at, started_at, created_at) < now() - make_interval(secs => ${staleMs / 1000})`);
  return r.rowCount ?? 0;
}

async function setRun(db: Executor, id: string, status: string, reason: string | null): Promise<void> {
  await db.execute(sql`UPDATE automation_runs SET status = ${status}, reason = ${reason}, finished_at = now() WHERE /*scope:system*/ id = ${id}::uuid AND status IN ('queued', 'running')`);
}

/**
 * The hourly cap counts the runs that really started (their trigger condition held), not the ones waiting in the queue or ending as "no match" (module13 13F-A).
 * One counter per (automation, clock hour), raised in one statement: no `count(*)` over the runs, and two workers never miss each other. Returns the count including this run.
 */
export async function countStartedRun(db: Executor, automationId: string, now = new Date()): Promise<number> {
  const hour = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);
  const r = await db.execute(sql`INSERT INTO automation_hour_counters (automation_id, hour_start, runs) VALUES (${automationId}::uuid, ${hour.toISOString()}::timestamptz, 1)
    ON CONFLICT (automation_id, hour_start) DO UPDATE SET runs = automation_hour_counters.runs + 1 RETURNING runs`);
  return (r.rows[0] as { runs: number }).runs;
}

/** Over its hourly cap an automation pauses itself and tells its owner (design 8.3). */
async function pauseOverCap(deps: RunnerDeps, auto: AutomationRow, run: Run, cap: number, n: number): Promise<void> {
  const reason = `Vượt ${cap} lượt chạy trong một giờ (${n} lượt). Kiểm tra lại điều kiện của trigger rồi bật lại.`;
  const paused = await deps.db.transaction(async (tx) => {
    const u = await tx.execute(sql`UPDATE automations SET status = 'paused', paused_reason = ${reason}, version = version + 1, updated_at = now() WHERE /*scope:system*/ id = ${auto.id}::uuid AND status = 'active' RETURNING id`);
    if (!u.rows.length) return false;
    const actor = automationActor(auto, run);
    await enqueueOutbox(tx, { event: "automation.automation.status_changed", eventVersion: 1, aggregateType: "automation", aggregateId: auto.id, payload: { automation_id: auto.id, kind: auto.kind, owner_user_id: auto.ownerUserId, tree_manager_id: auto.treeManagerId, version_id: auto.publishedVersionId, status: "paused" }, actor: toActorRef(actor), requestId: null });
    await writeAudit(tx, { command: "automation.automation.auto_pause", result: "success", actor, targetType: "automation", targetId: auto.id, details: { reason, cap, runs_last_hour: n } });
    return true;
  });
  markIndexDirty();
  const to = runAsUser(auto);
  if (paused && to) {
    await notify.send(deps.db, {
      type: NOTIFICATION_TYPES.automationPaused, recipients: [to], actor: toActorRef(automationActor(auto, run)), object: { type: "automation", id: auto.id },
      sourceEventId: stableId("automation.paused", auto.id, String(Math.floor(Date.now() / 3_600_000))),
      render: () => ({ title: `Automation "${auto.name}" đã tự tạm dừng`, body: reason, link: `/automation/${auto.id}`, data: { automation_id: auto.id } }),
    }).catch((e) => deps.logger.error({ err: e }, "pause notice failed"));
  }
}

async function tellFailure(deps: RunnerDeps, auto: AutomationRow, run: Run, reason: string): Promise<void> {
  const to = runAsUser(auto);
  if (!to || settingsOf(auto).notify_on_error === "off") return;
  await notify.send(deps.db, {
    type: NOTIFICATION_TYPES.automationRunFailed, recipients: [to], actor: toActorRef(automationActor(auto, run)), object: { type: "automation", id: auto.id },
    // One notice an hour for an automation (the same source and person make one notification).
    sourceEventId: stableId("automation.run_failed", auto.id, String(Math.floor(Date.now() / 3_600_000))),
    render: () => ({ title: `Automation "${auto.name}" chạy lỗi`, body: reason.slice(0, 500), link: `/automation/${auto.id}/runs/${run.id}`, data: { automation_id: auto.id, run_id: run.id } }),
  }).catch((e) => deps.logger.error({ err: e }, "failure notice failed"));
}

/** Runs one claimed run to its end and stores how it ended. Never throws (a crash ends the run as failed). */
export async function executeRun(deps: RunnerDeps, run: Run): Promise<void> {
  try {
    const [row] = (await deps.db.execute(sql`SELECT a.*, v.flow FROM automations a LEFT JOIN automation_versions v ON v.id = ${run.versionId}::uuid WHERE /*scope:system*/ a.id = ${run.automationId}::uuid AND a.deleted_at IS NULL`)).rows as Record<string, unknown>[];
    if (!row) return void (await setRun(deps.db, run.id, "cancelled", "Automation đã bị xoá."));
    const auto = autoOf(row);
    if (auto.status !== "active") return void (await setRun(deps.db, run.id, "cancelled", auto.status === "paused" ? "Automation đang tạm dừng." : "Automation không chạy."));
    if (!row.flow) return void (await setRun(deps.db, run.id, "failed", "Lượt chạy không có phiên bản luồng."));
    if (!(await canRunAs(deps.db, auto))) return void (await setRun(deps.db, run.id, "skipped", "Người chạy automation không còn hoạt động."));
    const settings = settingsOf(auto);
    const flow: Flow = parseFlow(row.flow);
    const tree = buildTree(flow);
    const base = { deps, db: deps.db as Executor, auto, run: { id: run.id, chainDepth: run.chainDepth, trigger: run.trigger }, tree, mode: "real" as const };
    const lane = run.state?.lane === "http" ? ("http" as const) : ("internal" as const);
    let overCap = 0;
    const out = await runFlow({
      ...base,
      lane,
      saved: ((run.state?.out ?? {}) as Record<string, { output: unknown; handle?: EdgeHandle | null }>),
      start: async (env) => {
        const r = await triggerStart(base)(env);
        if (typeof r === "string") return r;
        // The trigger held: this run really starts, so it counts toward the hourly cap.
        const n = await countStartedRun(deps.db, auto.id);
        if (n <= settings.hourly_cap) return r;
        overCap = n;
        return "Automation vượt trần lượt chạy mỗi giờ.";
      },
      async onStep(rec, saved) {
        await deps.db.execute(sql`INSERT INTO automation_run_steps (id, run_id, node_id, iteration, status, input, output, error, attempts, started_at, finished_at)
          VALUES (${newId()}::uuid, ${run.id}::uuid, ${rec.node_id}, ${rec.iteration}, ${rec.status}, ${JSON.stringify(rec.input)}::jsonb, ${JSON.stringify(rec.output)}::jsonb, ${rec.error ? JSON.stringify(rec.error) : null}::jsonb, ${rec.attempts}, ${rec.started_at}::timestamptz, ${rec.finished_at}::timestamptz)`);
        const patch = saved ? JSON.stringify({ [saved.key]: { output: saved.output, handle: saved.handle ?? null } }) : "{}";
        const u = await deps.db.execute(sql`UPDATE automation_runs SET heartbeat_at = now(), state = jsonb_set(state, '{out}', coalesce(state -> 'out', '{}'::jsonb) || ${patch}::jsonb) WHERE /*scope:system*/ id = ${run.id}::uuid RETURNING status`);
        return (u.rows[0] as { status: string } | undefined)?.status === "running";
      },
    });
    if (overCap > 0) {
      await setRun(deps.db, run.id, "skipped", out.reason);
      return void (await pauseOverCap(deps, auto, run, settings.hourly_cap, overCap));
    }
    if (out.status === "skipped" && out.reason === "Đã huỷ.") return;
    if (out.status === "yield") {
      // Changes lane (13G): the run goes back to the queue (same age, so it keeps its place among older runs) with the steps done kept in `state.out`.
      const patch = out.toLane === "http" ? sql`jsonb_set(state, '{lane}', '"http"')` : sql`state - 'lane'`;
      await deps.db.execute(sql`UPDATE automation_runs SET status = 'queued', state = ${patch}, heartbeat_at = now() WHERE /*scope:system*/ id = ${run.id}::uuid AND status = 'running'`);
      wakeRunner();
      return;
    }
    if (out.status === "waiting") {
      // A Delay step: the run sleeps until its time (`available_at`); the steps above are in `state.out` and are not run again.
      await deps.db.execute(sql`UPDATE automation_runs SET status = 'waiting', available_at = ${out.resumeAt!.toISOString()}::timestamptz, heartbeat_at = now() WHERE /*scope:system*/ id = ${run.id}::uuid AND status = 'running'`);
      return;
    }
    await setRun(deps.db, run.id, out.status, out.reason);
    if (out.status === "failed") await tellFailure(deps, auto, run, out.reason ?? "Lỗi.");
  } catch (e) {
    deps.logger.error({ err: e, runId: run.id }, "automation run crashed");
    await setRun(deps.db, run.id, "failed", "Lỗi hệ thống khi chạy automation.").catch(() => undefined);
  }
}

function autoOf(r: Record<string, unknown>): AutomationRow {
  return {
    id: r.id as string, createdAt: r.created_at as Date, createdBy: (r.created_by as string | null) ?? null, updatedAt: r.updated_at as Date, updatedBy: (r.updated_by as string | null) ?? null, version: r.version as number,
    deletedAt: (r.deleted_at as Date | null) ?? null, deletedBy: (r.deleted_by as string | null) ?? null, kind: r.kind as string, ownerUserId: (r.owner_user_id as string | null) ?? null,
    treeManagerId: (r.tree_manager_id as string | null) ?? null, name: r.name as string, description: (r.description as string | null) ?? null, status: r.status as string,
    pausedReason: (r.paused_reason as string | null) ?? null, settings: r.settings, draft: r.draft, draftEtag: r.draft_etag as string, publishedVersionId: (r.published_version_id as string | null) ?? null,
  } as AutomationRow;
}

/** Runs queued runs one after the other until none can start now (tests and the `--once` use; the worker uses the loop). Returns the number of runs (a run that changes lane counts once). */
export async function processQueuedRuns(deps: RunnerDeps, max = 10_000): Promise<number> {
  const seen = new Set<string>();
  const rounds = { internal: new Set<string>(), http: new Set<string>() };
  for (let i = 0; i < max * 3; i++) {
    const run = (await claimRun(deps.db, "internal", rounds.internal)) ?? (await claimRun(deps.db, "http", rounds.http));
    if (!run) break;
    seen.add(run.id);
    await executeRun(deps, run);
  }
  return seen.size;
}

export interface LaneSizes {
  /** Runs at once in the internal lanes (every step but the HTTP call). */
  internal: number;
  /** HTTP steps at once. */
  http: number;
  /** Threads of the JavaScript step. */
  js?: number;
}

/**
 * The worker loop (design 8.2, 13G): up to `lanes().internal` runs at once in the internal lanes and `lanes().http` in the HTTP lanes, polled every `pollMs`; each lane takes
 * runs in turns between automations. A run left running by a dead worker is queued again at start and every minute. A plain number = internal lanes only.
 */
export function startAutomationLoop(deps: RunnerDeps, pollMs: number, lanes: () => Promise<LaneSizes | number>) {
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let lastResume = 0;
  const active = { internal: new Set<Promise<void>>(), http: new Set<Promise<void>>() };
  const rounds = { internal: new Set<string>(), http: new Set<string>() };
  let sizes: { at: number; v: LaneSizes } | null = null;
  let ticking = false;
  let again = false;
  const sizesNow = async (): Promise<LaneSizes> => {
    if (sizes && Date.now() - sizes.at < 5000) return sizes.v;
    const raw = await lanes();
    const v = typeof raw === "number" ? { internal: raw, http: 2 } : raw;
    sizes = { at: Date.now(), v };
    if (v.js !== undefined) setJsPoolSize(v.js);
    return v;
  };
  const tick = async (): Promise<void> => {
    if (stopped) return;
    if (ticking) {
      again = true;
      return;
    }
    ticking = true;
    try {
      if (Date.now() - lastResume > 60_000) {
        lastResume = Date.now();
        const n = await resumeStaleRuns(deps.db);
        if (n > 0) deps.logger.warn({ runs: n }, "automation runs queued again after a stalled worker");
      }
      const max = await sizesNow();
      for (const lane of ["internal", "http"] as const) {
        while (!stopped && active[lane].size < max[lane]) {
          const run = await claimRun(deps.db, lane, rounds[lane]);
          if (!run) break;
          const p: Promise<void> = executeRun(deps, run).finally(() => {
            active[lane].delete(p);
            if (!stopped) void tick();
          });
          active[lane].add(p);
        }
      }
    } catch (e) {
      deps.logger.error({ err: e }, "automation loop failed");
    }
    ticking = false;
    if (again && !stopped) {
      again = false;
      return tick();
    }
    if (!stopped) {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void tick(), pollMs);
    }
  };
  void tick();
  setRunnerWaker(() => void tick());
  return {
    async stop() {
      stopped = true;
      setRunnerWaker(null);
      if (timer) clearTimeout(timer);
      await Promise.all([...active.internal, ...active.http]);
    },
  };
}
