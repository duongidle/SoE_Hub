import { sql } from "drizzle-orm";
import { AppError, businessDate, parseLocaleDate, parseLocaleDateTime, isAppError, toActorRef, type Actor, type EdgeHandle, type FilterNode, type FlowNode } from "@soe/shared";
import type { AutomationRow, Db, Executor } from "@soe/db";
import { loadPrincipal } from "../../auth/access";
import type { Registry } from "../../core/registry";
import { notify, NOTIFICATION_TYPES, stableId } from "../notification";
import { loadTableAccess, type TableAccess } from "../datahub/access";
import { getRow } from "../datahub/rows-read";
import { TableSchema } from "../datahub/table-schema";
import { userIdsOf } from "../datahub/user-values";
import { peopleOfRow } from "../deal/due";
import { evaluateCondition, getPath, resolveDeep, resolveTemplate, resolveValue, type ConditionSpec, type StepData, type ValueSpec } from "./expressions";
import { nodeDef, stepName, viIssue } from "./node-catalog";
import { runAsUser, type FlowTree, type RunTrigger } from "./run-model";
import { findVariables } from "@soe/shared";
import { batchCounts } from "./group";
import { SafeFetchError, safeFetch } from "../../core/safe-fetch";
import { assertOutboundAllowed, OutboundBlockedError } from "../../core/outbound";
import { readSetting } from "../system/settings-catalog";
import { connectionSecret } from "./connections";
import { jsPool } from "./js-pool";
import { isOperationOfferedToAutomation } from "./policy";
import { AUTOMATION_SETTINGS } from "./settings";
import { signBody } from "./signature";

/**
 * What each step type does when the runner reaches it (design module13 6). A step gets the environment of the run (`StepEnv`), its validated configuration and
 * the loop iteration, calls registry operations through `env.call` (the executor, with the actor of the automation) and returns its output. 13A-2 has the logic,
 * data, notify, Workhub and "Gọi thao tác" steps; 13B adds the others by adding to `STEP_FUNCTIONS` (a type without a function fails with `not_supported`).
 */

/** A failure of a step: a code (the one of an `AppError` when an operation refused), a message for people, and whether trying again can help. */
export class StepError extends Error {
  constructor(readonly code: string, message: string, readonly details?: unknown, readonly retryable = false) {
    super(message);
  }
}

export interface StepOutcome {
  output: unknown;
  /** What the step was asked to do, after the variables were replaced (stored masked and cut). */
  input?: unknown;
  /** The branch to follow (`true`/`false` of a condition). */
  handle?: EdgeHandle | null;
  /** End the run here. */
  stop?: { status: "succeeded" | "failed"; reason: string };
  /** Loop: the elements to walk (not stored; a loop taken up again after a wait reads the list again from the saved outputs above it). */
  items?: unknown[];
  /** Delay: leave the run `waiting` until this time; the steps above are kept and the run goes on from here. */
  wait?: { until: Date };
}

/** What the process running the steps provides besides the database (the worker sets it; a test run has none of it and needs none). */
export interface StepRuntime {
  /** Key that opens the saved Connections (`AUTH_SECRET`). */
  authSecret?: string;
  /** Tests only: the HTTP node may call a local server. */
  allowLocalHttp?: boolean;
  /** `APP_ENV` of the instance: `test` blocks the HTTP node (design ha-tang 7). */
  appEnv?: "prod" | "test";
}

export interface StepEnv {
  /** The database of the run: the pool, or the one transaction of a trial run (what a step writes straight, like a notification, is then rolled back too). */
  db: Executor;
  registry: Registry;
  auto: AutomationRow;
  run: { id: string; chainDepth: number; trigger: RunTrigger };
  tree: FlowTree;
  /** Outputs of the steps run so far, by node id (the variables of the next steps read it). */
  data: StepData;
  actor: Actor;
  /** `test`: a trial run, everything is rolled back, nothing leaves the system. */
  mode: "real" | "test";
  now: Date;
  runtime: StepRuntime;
  /** Waiting already done by the Delay steps of this run (ms). */
  delayedMs(): number;
  /** Runs an operation as the automation (checks that an automation may call it; an `Idempotency-Key` built from the run, the node, the iteration and `tag`). */
  call(op: string, input: Record<string, unknown>, at: { node: string; iteration: number; tag?: string }): Promise<unknown>;
}

export type StepFn = (env: StepEnv, node: FlowNode, cfg: Record<string, unknown>, iteration: number) => Promise<StepOutcome>;

// ---- small helpers -------------------------------------------------------------------------------------------------------------------------

const text = (s: string | undefined, env: StepEnv): unknown => (s === undefined ? undefined : resolveTemplate(s, env.data).value);
function str(s: string | undefined, env: StepEnv): string | null {
  const v = text(s, env);
  if (v === null || v === undefined || v === "") return null;
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}
function need(s: string | undefined, env: StepEnv, what: string): string {
  const v = str(s, env);
  if (!v) throw new StepError("missing_value", `${what} đang trống (biến chưa có giá trị).`, { field: what });
  return v;
}
function valuesOf(values: Record<string, ValueSpec>, env: StepEnv): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, spec] of Object.entries(values)) {
    const r = resolveValue(spec, env.data, env.now);
    if (!r.ok) throw new StepError("formula_error", `Ô "${k}": ${r.error.message}`, r.error);
    out[k] = r.value;
  }
  return out;
}
const rowOf = (r: { id: string; data: Record<string, unknown> }) => ({ row_id: r.id, row: r.data });
const at = (node: FlowNode, iteration: number, tag?: string) => ({ node: node.id, iteration, tag });

const FILTER_OPS: Record<string, string> = { eq: "eq", neq: "neq", gt: "gt", gte: "gte", lt: "lt", lte: "lte", contains: "contains", starts_with: "starts_with", empty: "is_empty", not_empty: "is_not_empty", in: "in" };
/** The filter of "Tìm dòng": in each rule `left` is the column (key or name) of the table, `right` the value (variables replaced). */
function buildFilter(cond: ConditionSpec | undefined, env: StepEnv): FilterNode | undefined {
  if (!cond) return undefined;
  if (cond.mode !== "rules") throw new StepError("not_supported", "Bộ lọc dạng công thức chưa dùng được ở bước tìm dòng. Dùng bộ lọc theo cột.");
  const conds: FilterNode[] = cond.rules.map((rule) => {
    const op = FILTER_OPS[rule.op];
    if (!op) throw new StepError("not_supported", `Phép so sánh "${rule.op}" chưa dùng được ở bước tìm dòng.`);
    const field = rule.left.trim();
    if (op === "is_empty" || op === "is_not_empty") return { field, op } as FilterNode;
    const raw = text(rule.right, env);
    const scalar = (v: unknown): string | number | boolean | null => (v === null || v === undefined ? null : typeof v === "number" || typeof v === "boolean" ? v : typeof v === "object" ? JSON.stringify(v) : String(v));
    const value = op === "in" ? (Array.isArray(raw) ? raw : String(raw ?? "").split(",").map((x) => x.trim())).map(scalar) : scalar(raw);
    return { field, op, value } as FilterNode;
  });
  return conds.length === 1 ? conds[0] : cond.match === "any" ? { or: conds } : { and: conds };
}

// ---- logic -----------------------------------------------------------------------------------------------------------------------------------

const decide = (cfg: Record<string, unknown>, env: StepEnv): boolean => {
  const r = evaluateCondition(cfg.condition as ConditionSpec, env.data, env.now);
  if (!r.ok) throw new StepError("formula_error", r.error.message, r.error);
  return r.value;
};

const condition: StepFn = async (env, _n, cfg) => {
  const result = decide(cfg, env);
  // A "rules" condition keeps the values it compared (the builder says "Đúng: 820 triệu ≥ 500 triệu"); a formula has no values to show.
  const spec = cfg.condition as { mode?: string } | undefined;
  const input = spec?.mode === "rules" ? { condition: resolveDeep(spec, env.data) } : undefined;
  return { output: { result }, handle: result ? "true" : "false", ...(input ? { input } : {}) };
};
const filter: StepFn = async (env, _n, cfg) => {
  const result = decide(cfg, env);
  return { output: { result }, ...(result ? {} : { stop: { status: "succeeded" as const, reason: "Dừng ở bước \"Chỉ tiếp tục nếu\": điều kiện không đúng." } }) };
};
const setVariable: StepFn = async (env, _n, cfg) => {
  const out: Record<string, unknown> = {};
  for (const v of cfg.variables as { name: string; value: ValueSpec }[]) {
    const r = resolveValue(v.value, env.data, env.now);
    if (!r.ok) throw new StepError("formula_error", `Biến "${v.name}": ${r.error.message}`, r.error);
    out[v.name] = r.value;
  }
  return { output: out, input: cfg };
};
const stop: StepFn = async (_env, _n, cfg) => {
  const status = (cfg.status as "succeeded" | "failed" | undefined) ?? "succeeded";
  const message = typeof cfg.message === "string" && cfg.message ? cfg.message : "Dừng bằng bước Dừng.";
  return { output: { status }, stop: { status, reason: message } };
};

// ---- data --------------------------------------------------------------------------------------------------------------------------------------

const find = (many: boolean): StepFn => async (env, node, cfg, iteration) => {
  const tableId = cfg.table_id as string;
  const input = { table_id: tableId, filter: buildFilter(cfg.filter as ConditionSpec | undefined, env), limit: many ? Math.min(Number(cfg.limit ?? 100), 500) : 1, labels: "true" };
  const page = (await env.call("datahub.row.list", input, at(node, iteration))) as { items: { id: string; data: Record<string, unknown> }[] };
  const rows = page.items.map(rowOf);
  return { input, output: many ? { rows, count: rows.length } : { found: rows.length > 0, ...(rows[0] ?? { row_id: null, row: null }) } };
};
const create: StepFn = async (env, node, cfg, iteration) => {
  const input = { table_id: cfg.table_id as string, data: valuesOf(cfg.values as Record<string, ValueSpec>, env), labels: "true" };
  const r = (await env.call("datahub.row.create", input, at(node, iteration))) as { id: string; data: Record<string, unknown> };
  return { input, output: rowOf(r) };
};
const update: StepFn = async (env, node, cfg, iteration) => {
  const tableId = cfg.table_id as string;
  const rowId = need(cfg.row_id as string, env, "Mã dòng");
  const cur = (await env.call("datahub.row.get", { table_id: tableId, row_id: rowId }, at(node, iteration, "get"))) as { version: number };
  const input = { table_id: tableId, row_id: rowId, data: valuesOf(cfg.values as Record<string, ValueSpec>, env), version: cur.version, labels: "true" };
  const r = (await env.call("datahub.row.update", input, at(node, iteration))) as { id: string; data: Record<string, unknown> };
  return { input, output: rowOf(r) };
};
const upsert: StepFn = async (env, node, cfg, iteration) => {
  const input = { table_id: cfg.table_id as string, key: cfg.key_column as string, data: valuesOf(cfg.values as Record<string, ValueSpec>, env), labels: "true" };
  const r = (await env.call("datahub.row.upsert", input, at(node, iteration))) as { outcome: string; row: { id: string; data: Record<string, unknown> } };
  return { input, output: { ...rowOf(r.row), created: r.outcome === "created" } };
};
const remove: StepFn = async (env, node, cfg, iteration) => {
  const input = { table_id: cfg.table_id as string, row_id: need(cfg.row_id as string, env, "Mã dòng") };
  await env.call("datahub.row.delete", input, at(node, iteration));
  return { input, output: { row_id: input.row_id } };
};

// ---- notify ------------------------------------------------------------------------------------------------------------------------------------

type Recipient = { kind: "user"; user_id: string } | { kind: "column"; table_id: string; column: string; row_id: string } | { kind: "deal_leading" | "deal_participants" | "deal_leader"; row_id: string } | { kind: "leader" } | { kind: "manager" };

async function recipientsOf(env: StepEnv, node: FlowNode, list: Recipient[], iteration: number): Promise<string[]> {
  const ids = new Set<string>();
  const me = runAsUser(env.auto);
  const p = me ? await loadPrincipal(env.db, me) : null;
  for (const r of list) {
    if (r.kind === "user") ids.add(r.user_id);
    else if (r.kind === "leader") {
      if (p?.leaderId) ids.add(p.leaderId);
    } else if (r.kind === "manager") {
      if (p?.managerId) ids.add(p.managerId);
    }
    else if (r.kind === "column") {
      const rowId = need(r.row_id, env, "Mã dòng của người nhận");
      const row = (await env.call("datahub.row.get", { table_id: r.table_id, row_id: rowId }, at(node, iteration, "recipient"))) as { data: Record<string, unknown> };
      for (const id of userIdsOf(row.data[r.column])) ids.add(id);
    } else {
      const rowId = need(r.row_id, env, "Mã deal của người nhận");
      const t = (await env.db.execute(sql`/*scope:system*/ SELECT table_id FROM dh_rows WHERE id = ${rowId}::uuid`)).rows[0] as { table_id: string } | undefined;
      // The tree the deal is in: the one of a tree automation, else the Manager of the owner.
      const tree = env.auto.treeManagerId ?? p?.managerId;
      if (t && tree) {
        const who = await peopleOfRow(env.db as Db, tree, t.table_id, rowId);
        for (const id of r.kind === "deal_leading" ? who.leading : r.kind === "deal_participants" ? who.people : who.leaders) ids.add(id);
      }
    }
  }
  return [...ids];
}

/**
 * What one recipient may read of the rows in the variables (design 6.3, Module 6 mục 0): a row they cannot see, or a column they cannot see, shows as "—". The rows are read AS the
 * recipient (their access to the table, their columns, their reader-scoped values), not as the automation.
 */
async function visibleTo(env: StepEnv, recipient: string, tableId: string, rowId: string): Promise<Record<string, unknown> | null> {
  try {
    const ctx = { db: env.db, actor: { ...env.actor, userId: recipient, via: "web" as const, automationId: null, runId: null } };
    const acc: TableAccess = await loadTableAccess(ctx as never, tableId, "view");
    const schema = await TableSchema.load(env.db, acc);
    return (await getRow(env.db, acc, schema, rowId, { labels: true })).data;
  } catch (e) {
    if (e instanceof AppError) return null;
    throw e;
  }
}

async function dataFor(env: StepEnv, recipient: string, used: Set<string>): Promise<StepData> {
  if (recipient === runAsUser(env.auto)) return env.data;
  const out: StepData = { ...env.data };
  for (const nodeId of used) {
    const o = env.data[nodeId] as { row_id?: unknown; row?: unknown; rows?: unknown } | undefined;
    if (!o || typeof o !== "object") continue;
    const tableId = (env.tree.nodes.get(nodeId)?.config as { table_id?: string } | undefined)?.table_id ?? env.run.trigger.table_id;
    if ("rows" in o) out[nodeId] = { ...o, rows: undefined };
    if ("row" in o && typeof o.row_id === "string" && tableId) {
      const mine = await visibleTo(env, recipient, tableId, o.row_id);
      out[nodeId] = { ...(out[nodeId] as object), row: mine ?? undefined, changes: mine ? (o as { changes?: unknown }).changes : undefined };
    }
  }
  return out;
}

function fill(s: string, data: StepData): string {
  const refs = findVariables(s);
  let out = "";
  let pos = 0;
  for (const r of refs) {
    out += s.slice(pos, r.start);
    const v = Object.prototype.hasOwnProperty.call(data, r.nodeId) ? getPath(data[r.nodeId], r.path) : undefined;
    out += v === undefined || v === null || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v);
    pos = r.end;
  }
  return out + s.slice(pos);
}

const notifySend: StepFn = async (env, node, cfg, iteration) => {
  const recipients = await recipientsOf(env, node, cfg.recipients as Recipient[], iteration);
  const title = cfg.title as string;
  const body = cfg.body as string;
  const link = (cfg.link as string | undefined)?.trim();
  const used = new Set([...findVariables(title), ...findVariables(body), ...findVariables(link ?? "")].map((v) => v.nodeId));
  const sourceEventId = stableId("automation.message", env.run.id, node.id, String(iteration));
  // "Cần xử lý" (an instalment to confirm): settled by the work itself, see `notification/catalog.ts`.
  const action = cfg.action as { object_type: string; object_id: string } | undefined;
  const actionObject = action ? { type: action.object_type, id: need(action.object_id, env, "Mã đối tượng của nút Cần xử lý") } : null;
  // Grouping (the old due reminders: over N notices to one person in one tick, one notice with the count): only for the runs of a tick (`trigger.batch`), never in a trial run.
  // A notice that cannot be switched off: the Manager of a tree only (checked again here, the flow may have been stored behind publish_check).
  const mandatory = cfg.mandatory === true;
  if (mandatory && env.auto.kind !== "tree") throw new StepError("mandatory_tree_only", "Thông báo mà người nhận không tắt được chỉ dùng trong automation Quản lý Deal.");
  const group = cfg.group as { over: number; title: string; body: string } | undefined;
  const batch = env.run.trigger.batch;
  const counts = group && batch && env.mode === "real" ? await batchCounts(env, node.id, batch, group.over, (sib) => recipientsOf(sib, node, cfg.recipients as Recipient[], iteration)) : null;
  const grouped = new Set(group && counts ? recipients.filter((u) => (counts.get(u) ?? 0) > group.over) : []);
  const actor = toActorRef(env.actor);
  const linkOf = (): string => (link ? fill(link, env.data) : `/automation/${env.auto.id}`);
  let sent = 0;
  const singles = recipients.filter((u) => !grouped.has(u));
  if (singles.length)
    sent += await notify.send(env.db as Db, {
      type: NOTIFICATION_TYPES.automationMessage,
      ...(mandatory ? { mandatory: true } : {}),
      recipients: singles.map((userId) => ({ userId, key: node.id })),
      actor,
      object: actionObject ?? { type: "automation", id: env.auto.id },
      ...(actionObject ? { action: true } : {}),
      sourceEventId,
      render: async (recipient) => {
        const d = await dataFor(env, recipient, used);
        return { title: fill(title, d).slice(0, 200), body: fill(body, d).slice(0, 2000), link: linkOf(), data: { automation_id: env.auto.id, run_id: env.run.id } };
      },
    });
  if (group && grouped.size) {
    // One notice per person for the whole batch: the same source and person make one notification, so the runs after the first add none.
    const count = (u: string): string => String(counts?.get(u) ?? 0);
    sent += await notify.send(env.db as Db, {
      type: NOTIFICATION_TYPES.automationMessage,
      ...(mandatory ? { mandatory: true } : {}),
      recipients: [...grouped].map((userId) => ({ userId, key: "group" })),
      actor,
      object: { type: "automation", id: env.auto.id },
      sourceEventId: stableId("automation.message.group", env.auto.id, node.id, batch ?? ""),
      render: (u) => ({ title: fill(group.title.replaceAll("{count}", count(u)), env.data).slice(0, 200), body: fill(group.body.replaceAll("{count}", count(u)), env.data).slice(0, 2000), link: linkOf(), data: { automation_id: env.auto.id, count: Number(count(u)), user: u } }),
    });
  }
  return { input: { recipients, title, body }, output: { sent: recipients.length, delivered: sent } };
};

// ---- operation, Workhub ------------------------------------------------------------------------------------------------------------------

const operationCall: StepFn = async (env, node, cfg, iteration) => {
  const missing: string[] = [];
  const input = resolveDeep(cfg.input, env.data, new Set(), missing) as Record<string, unknown>;
  const offered = isOperationOfferedToAutomation(env.registry.get(cfg.operation as string));
  if (!offered.allowed) throw new StepError("automation_forbidden", offered.message);
  const result = await env.call(cfg.operation as string, input, at(node, iteration));
  return { input: { operation: cfg.operation, input }, output: { result } };
};

/** A day from what a person typed (dd/mm/yyyy, yyyy-mm-dd) or a timestamp; throws `invalid_date` otherwise. */
export const dayOf = (v: unknown): string | null => {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v).trim();
  const day = parseLocaleDate(s);
  if (day) return day;
  const at = parseLocaleDateTime(s);
  if (!at) throw new StepError("invalid_date", `Hạn "${s}" không phải ngày.`);
  return businessDate(new Date(at));
};

const taskCreate: StepFn = async (env, node, cfg, iteration) => {
  const due = cfg.due_at ? resolveValue(cfg.due_at as ValueSpec, env.data, env.now) : null;
  if (due && !due.ok) throw new StepError("formula_error", `Hạn: ${due.error.message}`, due.error);
  const input: Record<string, unknown> = {
    name: need(cfg.title as string, env, "Tiêu đề việc"),
    list_id: cfg.list_id as string,
    ...(cfg.assignee_id ? { assignee_id: str(cfg.assignee_id as string, env) } : {}),
    ...(due ? { due_date: dayOf(due.value) } : {}),
    ...(cfg.row_table_id && cfg.row_id ? { row_table_id: cfg.row_table_id as string, row_id: need(cfg.row_id as string, env, "Mã dòng gắn") } : {}),
  };
  const t = (await env.call("workspace.task.create", input, at(node, iteration))) as { id: string };
  // The description is its own region of the task (`workspace.task.content.set`): written right after the task is made, with a key of its own.
  const description = cfg.description ? str(cfg.description as string, env) : null;
  if (description) await env.call("workspace.task.content.set", { id: t.id, region: "description", text: description }, at(node, iteration, "description"));
  return { input: { ...input, ...(description ? { description } : {}) }, output: { task_id: t.id } };
};

const taskApplyTemplate: StepFn = async (env, node, cfg, iteration) => {
  const input = { id: cfg.template_id as string, table_id: cfg.row_table_id as string, row_id: need(cfg.row_id as string, env, "Mã dòng") };
  const r = (await env.call("workspace.template.apply_row", input, at(node, iteration))) as { tasks: { id: string; assignee_id: string | null }[] };
  // "Người nhận" of the node: the tasks the template left without a person (no Leading found: they would sit in the Inbox of the automation) go to this person.
  const assignee = cfg.assignee_id ? str(cfg.assignee_id as string, env) : null;
  if (assignee) {
    for (const t of r.tasks) {
      if (t.assignee_id) continue;
      const cur = (await env.call("workspace.task.get", { id: t.id }, at(node, iteration, `get:${t.id}`))) as { version: number };
      await env.call("workspace.task.update", { id: t.id, version: cur.version, assignee_id: assignee }, at(node, iteration, `assign:${t.id}`));
      t.assignee_id = assignee;
    }
  }
  // One notice for the batch to each person who got tasks (design 6.3): the tasks themselves are marked as made by an automation and send none.
  const per = new Map<string, number>();
  for (const t of r.tasks) if (t.assignee_id) per.set(t.assignee_id, (per.get(t.assignee_id) ?? 0) + 1);
  const row = env.data[env.run.trigger.node_id] as { row_id?: string } | undefined;
  await notify.send(env.db as Db, {
    type: NOTIFICATION_TYPES.automationMessage,
    recipients: [...per.keys()].map((userId) => ({ userId, key: `${node.id}:${userId}` })),
    actor: toActorRef(env.actor),
    object: { type: "automation", id: env.auto.id },
    sourceEventId: stableId("automation.apply_template", env.run.id, node.id, String(iteration)),
    render: (userId) => ({ title: `Bạn có ${per.get(userId) ?? 0} việc mới`, body: `Automation "${env.auto.name}" vừa tạo ${per.get(userId) ?? 0} việc cho bạn.`, link: "/workhub", data: { automation_id: env.auto.id, run_id: env.run.id, row_id: row?.row_id ?? input.row_id } }),
  });
  return { input, output: { task_ids: r.tasks.map((t) => t.id), count: r.tasks.length } };
};

/** The states the Workhub commands can move a task to (design module13 6.3): one command each. */
export const TASK_STATUS_CHOICES = ["todo", "doing", "done", "cancelled", "wont_do", "reopen"] as const;
const taskSetStatus: StepFn = async (env, node, cfg, iteration) => {
  const id = need(cfg.task_id as string, env, "Mã việc");
  const status = need(cfg.status as string, env, "Trạng thái").toLowerCase().replace(/[\s-]+/g, "_");
  const where = at(node, iteration);
  if (status === "todo" || status === "doing") await env.call("workspace.task.status.set", { id, status }, where);
  else if (status === "done" || status === "complete") await env.call("workspace.task.complete", { id, children: "keep" }, where);
  else if (status === "cancelled" || status === "cancel") await env.call("workspace.task.cancel", { id, reason: str(cfg.reason as string | undefined, env) ?? `Huỷ bởi automation "${env.auto.name}".`.slice(0, 500), recurrence: "stop" }, where);
  else if (status === "wont_do") await env.call("workspace.task.wont_do", { id }, where);
  else if (status === "reopen") await env.call("workspace.task.reopen", { id }, where);
  else throw new StepError("not_supported", `Trạng thái "${status}" không có. Dùng một trong: ${TASK_STATUS_CHOICES.join(", ")}.`);
  return { input: { id, status }, output: { task_id: id, status } };
};

const commentCreate: StepFn = async (env, node, cfg, iteration) => {
  const input = { object_type: "task", object_id: need(cfg.task_id as string, env, "Mã việc"), body: need(cfg.body as string, env, "Nội dung bình luận") };
  const c = (await env.call("workspace.comment.create", input, at(node, iteration))) as { id: string };
  return { input, output: { comment_id: c.id } };
};

// ---- external, code, logic with time ---------------------------------------------------------------------------------------------------

const MS = { minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000 } as const;
/** Total waiting of one run (design 6.1). */
export const MAX_DELAY_MS = 30 * MS.day;
/** Elements of one loop (design 6.1). */
export const MAX_LOOP_ITEMS = 500;
/** A loop inside a loop numbers its iterations `outer * 1000 + inner + 1`; this is as deep as a number of 32 bits goes. */
export const MAX_ITERATION = 2_000_000_000;

/** A date or a date-time from a variable: a date alone means the start of that day in Vietnam time. */
export function parseWhen(v: unknown): Date {
  const s = String(v ?? "").trim();
  const iso = s ? parseLocaleDateTime(s) : null;
  const d = iso ? new Date(iso) : new Date(Number.NaN);
  if (!s || Number.isNaN(d.getTime())) throw new StepError("invalid_date", `"${s}" không phải ngày giờ.`);
  return d;
}

const logicDelay: StepFn = async (env, _n, cfg) => {
  let waitMs: number;
  if (cfg.mode === "until") waitMs = Math.max(0, parseWhen(text(cfg.until as string, env)).getTime() - env.now.getTime());
  else waitMs = Number(cfg.amount) * MS[cfg.unit as keyof typeof MS];
  // What the earlier delays of this run already took (their outputs were kept) counts too.
  const before = env.delayedMs();
  if (before + waitMs > MAX_DELAY_MS) throw new StepError("delay_too_long", "Tổng thời gian trì hoãn của một lượt tối đa 30 ngày.", { waited_ms: before, asked_ms: waitMs });
  const until = new Date(env.now.getTime() + waitMs);
  return { input: { wait_ms: waitMs }, output: { resumed_at: until.toISOString(), waited_ms: waitMs }, ...(waitMs > 0 ? { wait: { until } } : {}) };
};

const logicLoop: StepFn = async (env, _n, cfg) => {
  let items: unknown[];
  if (cfg.source === "count") items = Array.from({ length: Number(cfg.count) }, (_, i) => i);
  else {
    const v = text(cfg.list as string, env);
    if (v === null || v === undefined || v === "") items = [];
    else if (Array.isArray(v)) items = v;
    else throw new StepError("invalid_list", "Giá trị để lặp không phải là một danh sách.", { type: typeof v });
  }
  if (items.length > MAX_LOOP_ITEMS) throw new StepError("too_many_items", `Danh sách có ${items.length} phần tử, một vòng lặp tối đa ${MAX_LOOP_ITEMS}.`, { total: items.length });
  return { input: { source: cfg.source }, output: { item: null, index: -1, total: items.length }, items };
};

const REPLY_HEADERS = ["content-type", "location", "retry-after", "etag"];
const httpRequest: StepFn = async (env, node, cfg) => {
  try {
    assertOutboundAllowed({ APP_ENV: env.runtime.appEnv }, "automation không gọi HTTP ra ngoài");
  } catch (e) {
    if (e instanceof OutboundBlockedError) throw new StepError("outbound_blocked", e.message);
    throw e;
  }
  if (!(await readSetting(env.db, AUTOMATION_SETTINGS.httpEnabled))) throw new StepError("http_disabled", "Admin đã tắt việc gọi HTTP ra ngoài.");
  const method = String(cfg.method ?? "GET").toUpperCase();
  let url: URL;
  try {
    url = new URL(need(cfg.url as string, env, "Địa chỉ"));
  } catch (e) {
    if (e instanceof StepError) throw e;
    throw new StepError("invalid_url", "Địa chỉ không hợp lệ (sau khi thay biến).");
  }
  for (const q of cfg.query as { name: string; value: string }[]) url.searchParams.append(q.name, str(q.value, env) ?? "");
  const headers: Record<string, string> = {};
  for (const h of cfg.headers as { name: string; value: string }[]) headers[h.name.trim()] = str(h.value, env) ?? "";

  let payload: string | undefined;
  if (cfg.body_mode !== "none" && cfg.body !== undefined && method !== "GET") {
    const raw = typeof cfg.body === "string" ? text(cfg.body, env) : resolveDeep(cfg.body, env.data);
    if (cfg.body_mode === "form") {
      payload = typeof raw === "string" ? raw : new URLSearchParams(Object.entries((raw ?? {}) as Record<string, unknown>).map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : String(v ?? "")])).toString();
      if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) headers["Content-Type"] = "application/x-www-form-urlencoded";
    } else {
      payload = typeof raw === "string" ? raw : JSON.stringify(raw ?? null);
      if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) headers["Content-Type"] = "application/json";
    }
  }
  const input = { method, url: url.origin + url.pathname, query: Object.fromEntries(url.searchParams), headers, body: payload === undefined ? undefined : payload.slice(0, 2000) };

  const sent = { ...headers };
  let secret: string | null = null;
  if (cfg.connection_id) {
    if (!env.runtime.authSecret) throw new StepError("not_configured", "Bộ chạy chưa có khoá để mở khoá API.");
    const c = await connectionSecret(env.db, env.runtime.authSecret, env.auto, cfg.connection_id as string).catch((e) => {
      throw new StepError(isAppError(e) ? e.code : "internal_error", isAppError(e) ? e.message : "Không đọc được khoá API.");
    });
    secret = c.secret;
    if (c.authKind === "api_key_header") sent[c.headerName] = c.secret;
    else if (c.authKind === "bearer") sent.Authorization = `Bearer ${c.secret}`;
    else sent.Authorization = `Basic ${Buffer.from(c.secret).toString("base64")}`;
  }
  if (cfg.sign_hmac) {
    if (!secret) throw new StepError("invalid_config", "Ký HMAC cần chọn một khoá API (khoá dùng để ký).");
    const ts = String(Math.floor(Date.now() / 1000));
    sent["X-SoE-Timestamp"] = ts;
    sent["X-SoE-Signature"] = signBody(secret, payload ?? "", ts);
  }

  let res;
  try {
    res = await safeFetch(url.toString(), { method, headers: sent, body: payload, allowAddresses: env.runtime.allowLocalHttp ? ["127.0.0.1", "::1"] : [] });
  } catch (e) {
    if (e instanceof SafeFetchError) throw new StepError(e.code === "blocked_address" ? "http_blocked" : e.code === "invalid_url" ? "invalid_url" : e.code === "too_large" ? "http_too_large" : e.code === "too_many_redirects" ? "http_redirects" : "http_network", e.message, undefined, e.code === "timeout" || e.code === "network");
    throw e;
  }
  const textBody = res.body.toString("utf8");
  let body: unknown = textBody;
  if (/json/i.test(res.headers["content-type"] ?? "") || /^\s*[[{]/.test(textBody)) {
    try {
      body = JSON.parse(textBody);
    } catch {
      body = textBody;
    }
  }
  const headersOut = Object.fromEntries(REPLY_HEADERS.filter((k) => res.headers[k] !== undefined).map((k) => [k, res.headers[k]!]));
  // The server failed or asked us to slow down: a failure of the step (so "Thử lại" has a meaning). Any other status is an answer the flow can read (`{id.status}`).
  if (res.status >= 500 || res.status === 429 || res.status === 408) throw new StepError("http_status", `Máy chủ trả mã ${res.status}.`, { status: res.status, body: typeof body === "string" ? body.slice(0, 500) : body }, true);
  void node;
  return { input, output: { status: res.status, ok: res.status >= 200 && res.status < 300, headers: headersOut, body } };
};

const webhookRespond: StepFn = async (env, _n, cfg) => {
  const status = Number(cfg.status ?? 200);
  const body = cfg.body === undefined ? null : typeof cfg.body === "string" ? text(cfg.body, env) : resolveDeep(cfg.body, env.data);
  return { input: { status }, output: { status, body } };
};

const codeJs: StepFn = async (env, _n, cfg) => {
  const input: Record<string, unknown> = {};
  for (const i of cfg.inputs as { name: string; value: string }[]) input[i.name] = text(i.value, env) ?? null;
  const r = await jsPool().run(cfg.code as string, input, Number(cfg.timeout_ms ?? 1000));
  if (!r.ok) throw new StepError(r.code, r.message);
  return { input: { inputs: input }, output: { result: JSON.parse(r.json) as unknown } };
};

// ---- Quản lý Deal ----------------------------------------------------------------------------------------------------------------------------

/** Money from a cell or a variable: a number, or text such as "100,000,000" (commas and spaces are dropped). */
function money(raw: string | undefined, env: StepEnv, what: string): number {
  const v = text(raw, env);
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[,\s]/g, ""));
  if (v === null || v === undefined || v === "" || !Number.isFinite(n)) throw new StepError("invalid_amount", `${what} không phải số tiền hợp lệ.`);
  return n;
}

const dealUpsert: StepFn = async (env, node, cfg, iteration) => {
  const people = (cfg.participants as { email: string; role?: string; revenue_percent?: number; com_percent?: number }[] | undefined) ?? [];
  const input = {
    source: need(cfg.source as string, env, "Nguồn"),
    external_id: need(cfg.external_id as string, env, "Mã ngoài"),
    data: valuesOf(cfg.values as Record<string, ValueSpec>, env),
    ...(people.length
      ? { participants: people.map((p) => ({ email: need(p.email, env, "Email người tham gia"), ...(p.role ? { role: p.role } : {}), ...(p.revenue_percent !== undefined ? { revenue_pct: p.revenue_percent / 100 } : {}), ...(p.com_percent !== undefined ? { com_pct: p.com_percent / 100 } : {}) })) }
      : {}),
  };
  const r = (await env.call("deal.upsert", input, at(node, iteration))) as { deal_id: string; created: boolean };
  return { input, output: { deal_id: r.deal_id, created: r.created } };
};

interface Candidate {
  payment_id: string;
  strong: boolean;
}
const paymentMatch: StepFn = async (env, node, cfg, iteration) => {
  const optional = (s: string | undefined) => (s === undefined ? undefined : (str(s, env) ?? undefined));
  const received = dayOf(text(cfg.received_on as string | undefined, env));
  const input = {
    amount: money(cfg.amount as string, env, "Số tiền"),
    ...(optional(cfg.reference as string | undefined) ? { content: optional(cfg.reference as string | undefined) } : {}),
    ...(optional(cfg.payer_name as string | undefined) ? { payer_name: optional(cfg.payer_name as string | undefined) } : {}),
    ...(optional(cfg.account_no as string | undefined) ? { account_no: optional(cfg.account_no as string | undefined) } : {}),
    ...(optional(cfg.tax_code as string | undefined) ? { tax_code: optional(cfg.tax_code as string | undefined) } : {}),
    ...(received ? { received_on: received } : {}),
  };
  const found = (await env.call("payment.match_candidates", input, at(node, iteration))) as Candidate[];
  // "Exactly one strong match" is the only case a flow may confirm by itself (design 2: the rest goes to a person).
  const strong = found.filter((c) => c.strong);
  return { input, output: { candidates: found, count: found.length, strong_payment_id: strong.length === 1 ? strong[0]!.payment_id : null } };
};

const paymentConfirm: StepFn = async (env, node, cfg, iteration) => {
  const optional = (s: string | undefined) => (s === undefined ? undefined : (str(s, env) ?? undefined));
  const paymentId = need(cfg.payment_id as string, env, "Mã đợt");
  const gross = money(cfg.amount as string, env, "Số tiền");
  const net = cfg.amount_ex_vat ? money(cfg.amount_ex_vat as string, env, "Số tiền chưa VAT") : gross;
  const input = {
    received_on: dayOf(text(cfg.received_on as string | undefined, env)) ?? businessDate(env.now),
    receipt: {
      amount: gross,
      ...(optional(cfg.payer_name as string | undefined) ? { payer_name: optional(cfg.payer_name as string | undefined) } : {}),
      ...(optional(cfg.account_no as string | undefined) ? { account_no: optional(cfg.account_no as string | undefined) } : {}),
      ...(optional(cfg.reference as string | undefined) ? { content: optional(cfg.reference as string | undefined) } : {}),
    },
    allocations: [{ payment_id: paymentId, amount: net, ...(net !== gross ? { amount_received: gross } : {}) }],
  };
  const r = (await env.call("payment.confirm", input, at(node, iteration))) as { receipt_id: string; won_deal_ids: string[] };
  return { input, output: { payment_id: paymentId, confirmed: true, receipt_id: r.receipt_id, won: r.won_deal_ids.length > 0 } };
};

export const STEP_FUNCTIONS: Partial<Record<string, StepFn>> = {
  "deal.upsert": dealUpsert,
  "payment.match": paymentMatch,
  "payment.confirm": paymentConfirm,
  "logic.condition": condition,
  "logic.filter": filter,
  "logic.set_variable": setVariable,
  "logic.stop": stop,
  "data.row.find_one": find(false),
  "data.row.find_many": find(true),
  "data.row.create": create,
  "data.row.update": update,
  "data.row.upsert": upsert,
  "data.row.delete": remove,
  "notify.send": notifySend,
  "operation.call": operationCall,
  "task.create": taskCreate,
  "task.apply_template": taskApplyTemplate,
  "task.set_status": taskSetStatus,
  "comment.create": commentCreate,
  "logic.delay": logicDelay,
  "logic.loop": logicLoop,
  "http.request": httpRequest,
  "webhook.respond": webhookRespond,
  "code.js": codeJs,
};

/** Validates the configuration of a step with the schema of the catalog; a failure is a step error, not a crash. */
export function stepConfig(node: FlowNode): Record<string, unknown> {
  const def = nodeDef(node.type);
  if (!def) throw new StepError("unknown_node", `Loại bước "${node.type}" không có trong danh mục.`);
  const r = def.config.safeParse(node.config);
  if (!r.success) throw new StepError("invalid_config", `Cấu hình bước "${stepName(node)}" không hợp lệ: ${r.error.issues[0] ? viIssue(r.error.issues[0]) : "sai dữ liệu"}.`);
  return r.data as Record<string, unknown>;
}
