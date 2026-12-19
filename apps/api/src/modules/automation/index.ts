import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, AUTOMATION_FORMAT, AUTOMATION_KINDS, AUTOMATION_MAX_NODES, AutomationSettingsSchema, EMPTY_FLOW, RUN_STATUSES, toActorRef, type Flow, type RunStatus } from "@soe/shared";
import { automationRuns, automations, automationVersions, newId, softDelete, versionedUpdate, type AutomationRow, type Executor } from "@soe/db";
import { loadPrincipal, systemScope, type Principal } from "../../auth/access";
import { registerOwnedTable } from "../../auth/query-guard";
import { defineCommand, defineQuery, type Registry } from "../../core/registry";
import type { EventDef } from "../../core/events";
import type { ListOutput } from "../../core/types";
import { notify, NOTIFICATION_TYPES, stableId } from "../notification";
import { namesOf } from "../org/view";
import { readSetting } from "../system/settings-catalog";
import { AUTOMATION_SETTINGS } from "./settings";
import { canManage, load, visibleSql, who, type Ctx, type Who } from "./access";
import { allNodeDefs, appLabel, NODE_GROUP_LABELS, NODE_GROUPS, nodeDef, TRIGGER_APPS } from "./node-catalog";
import { AUTOMATION_OPERATIONS, isOperationOfferedToAutomation, operationApp, operationGroupLabel, operationLabel } from "./policy";
import { checkFlow, FlowIssueSchema, parseFlowStructure, type CheckEnv, type FlowIssue } from "./publish-check";
import { ensureWebhooks } from "./webhooks";
import { SAMPLE_NAMES } from "./samples";
import { assertSourcesInScope, sheetIssues } from "./sheet-check";
import { formIssues } from "./form-check";
import { resetSheetCursor } from "./sheet";
import { nextScheduleRun, type ScheduleConfig } from "./maintenance";
import { AUTOMATION_TEMPLATES, TEMPLATE_KEYS } from "./templates";
import type { Config } from "../../config";

/** Module 13 (13A-1): automation as data: the model, who may edit it, the draft, publishing and versions. Running it is 13A-2. Design `module13-automation.md` 3, 8.1, 8.6, 10. */
for (const t of ["automations", "automation_versions", "automation_runs", "automation_run_steps", "automation_connections", "automation_webhooks"]) registerOwnedTable(t);

export { AUTOMATION_SETTINGS };
export { canManage };
export { automationMatcher } from "./matcher";
import { dealsTableIdOf } from "./matcher";
export { automationRunOperations, bindAutomationExecutor } from "./run-ops";
import { NO_MATCH_REASON } from "./runner";
export { claimRun, executeRun, processQueuedRuns, resumeStaleRuns, startAutomationLoop, type LaneSizes, type RunnerDeps } from "./runner";
export { ensureTreeSamples, ensureTreeSamplesForAllTrees } from "./samples";
export { purgeRuns, runScheduleTick, runDateOffsetTick } from "./maintenance";
export { automationConnectionOperations } from "./connections";
export { automationSheetOperations } from "./sheet-ops";
export { bindSheetConfig } from "./sheet";
export { runSheetTick } from "./sheet-trigger";
export { automationWebhookOperations, registerHookRoutes } from "./webhooks";
export { closeJsPool, setJsPoolSize } from "./js-pool";

const PERM = "automation:automation:use" as const;
const Id = z.uuid();
const iso = (d: Date | string | null): string | null => (d ? new Date(d).toISOString() : null);
const Name = z.string().trim().min(1, "Tên automation không được để trống.").max(120);

// ---- events (the matcher of 13A-2 reloads on them) -----------------------------------------------------------------------------------------

const lifecycle = z.object({ automation_id: Id, kind: z.enum(AUTOMATION_KINDS), owner_user_id: Id.nullable(), tree_manager_id: Id.nullable(), version_id: Id.nullable().optional(), status: z.string().optional() });
const owners = (p: z.infer<typeof lifecycle>): { users: string[] } => ({ users: [p.owner_user_id ?? p.tree_manager_id].filter((x): x is string => !!x) });
export const automationEvents: EventDef[] = [
  { name: "automation.automation.published", version: 1, schema: lifecycle, description: "Một automation được phát hành (có phiên bản mới).", audience: owners },
  { name: "automation.automation.status_changed", version: 1, schema: lifecycle, description: "Automation được bật, tạm dừng.", audience: owners },
  { name: "automation.automation.deleted", version: 1, schema: lifecycle, description: "Automation bị xoá.", audience: owners },
];
const lifecyclePayload = (a: AutomationRow, extra: { version_id?: string | null; status?: string } = {}) => ({ automation_id: a.id, kind: a.kind as "tree" | "personal", owner_user_id: a.ownerUserId, tree_manager_id: a.treeManagerId, ...extra });

// ---- who may touch what --------------------------------------------------------------------------------------------------------------------

/** The Manager a tree automation belongs to: must be an active Manager at the root of a tree. */
async function assertTreeManager(db: Executor, id: string): Promise<Principal> {
  const p = await loadPrincipal(db, id);
  if (!p || p.status !== "active" || !p.roles.includes("manager") || p.managerId !== p.userId) throw new AppError("validation_error", "Chọn một Manager đang hoạt động làm chủ cây.", { reason: "tree_manager_invalid" });
  return p;
}

async function assertPersonalQuota(ctx: Ctx, ownerId: string): Promise<void> {
  const max = await readSetting(ctx.db, AUTOMATION_SETTINGS.maxPersonal);
  const r = await ctx.db.execute(sql`SELECT count(*)::int AS n FROM automations WHERE /*scope:system*/ kind = 'personal' AND owner_user_id = ${ownerId}::uuid AND deleted_at IS NULL`);
  if ((r.rows[0] as { n: number }).n >= max) throw new AppError("quota_exceeded", `Mỗi người tối đa ${max} automation cá nhân. Xoá bớt hoặc liên hệ Admin.`, { limit: max });
}

const registryEnv = (reg: () => Registry) => ({ operation: (name: string) => reg().get(name) });

/** Admin edits an automation of a tree: the owner of the tree is told (design 3). The audit row is written by the executor. */
async function tellTreeOwner(ctx: Ctx, w: Who, a: AutomationRow, action: string, key: string): Promise<void> {
  if (!w.admin || a.kind !== "tree" || !a.treeManagerId || a.treeManagerId === w.userId) return;
  const [me] = [...(await namesOf(ctx.db, [w.userId])).values()];
  await notify.send(ctx.db as never, {
    type: NOTIFICATION_TYPES.automationChangedByAdmin,
    recipients: [a.treeManagerId],
    actor: toActorRef(ctx.actor),
    object: { type: "automation", id: a.id },
    sourceEventId: stableId("automation.changed_by_admin", a.id, key),
    render: () => ({ title: "Admin đã sửa automation của cây bạn", body: `${me?.full_name ?? "Admin"} ${action} automation "${a.name}".`, link: `/automation/${a.id}`, data: { automation_id: a.id, action } }),
  });
}

// ---- output --------------------------------------------------------------------------------------------------------------------------------------

const Summary = z.object({
  id: Id,
  kind: z.enum(AUTOMATION_KINDS),
  name: z.string(),
  description: z.string().nullable(),
  status: z.enum(["draft", "active", "paused"]),
  paused_reason: z.string().nullable(),
  owner_user_id: Id.nullable(),
  tree_manager_id: Id.nullable(),
  owner_name: z.string().nullable(),
  node_count: z.number().int(),
  published_version: z.number().int().nullable(),
  version: z.number().int(),
  created_at: z.string(),
  updated_at: z.string(),
  /** The latest run that is not a hidden "no match" one (null: never ran). */
  last_run_at: z.string().nullable(),
  /** Failed runs of the last 24 hours (hidden "no match" runs are not counted). */
  failed_24h: z.number().int(),
  /** Runs of the last 24 hours (hidden "no match" runs are not counted). */
  runs_24h: z.number().int(),
  /** Statuses of the last 20 runs people see, oldest first (the list draws them as a strip; hidden "no match" runs are left out). */
  recent_runs: z.array(z.enum(RUN_STATUSES)),
  /** How many of the latest runs failed in a row (0: the latest did not fail); the list says "3 lượt gần nhất bị lỗi" from it. */
  fail_streak: z.number().int(),
  /** The trigger of the running version (the draft when it was never published): the list prints its sentence without loading each draft. */
  trigger: z.object({ id: z.string(), type: z.string(), label: z.string().optional(), config: z.record(z.string(), z.unknown()) }).nullable(),
  /** The first steps after the trigger, in the order the flow runs them (at most `OUTLINE_STEPS`); the list draws them as chips, `node_count` says how many more there are. */
  steps: z.array(z.object({ id: z.string(), type: z.string(), label: z.string().optional(), config: z.record(z.string(), z.unknown()) })),
  /** A sample automation the tree got by itself (not one a person made). */
  from_sample: z.boolean(),
  /** For a draft that was never published: how many cells `publish_check` still finds empty (null: published, or not computed). */
  fill_gaps: z.number().int().nullable(),
  /** The next time a running automation with a schedule trigger fires (null: not scheduled, paused or draft). */
  next_run_at: z.string().nullable(),
});
const Detail = Summary.extend({ deals_table_id: z.string().nullable(), settings: AutomationSettingsSchema, draft: z.unknown(), draft_etag: z.string() });

type TriggerOut = { id: string; type: string; label?: string; config: Record<string, unknown> };
const OUTLINE_STEPS = 2;
const outNode = (n: { id: string; type: string; label?: string; config?: unknown }): TriggerOut => ({ id: n.id, type: n.type, ...(n.label ? { label: n.label } : {}), config: (n.config ?? {}) as Record<string, unknown> });
/** The trigger and the first steps of a flow, in the order it runs them (the first branch first, a step is listed once). The list draws these as chips. */
export function flowOutline(flow: Flow | null | undefined): { trigger: TriggerOut | null; steps: TriggerOut[] } {
  const nodes = flow?.nodes ?? [];
  const trig = nodes.find((x) => x.type.startsWith("trigger."));
  if (!trig) return { trigger: null, steps: [] };
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const kids = new Map<string, string[]>();
  for (const e of flow?.edges ?? []) kids.set(e.source, [...(kids.get(e.source) ?? []), e.target]);
  const steps: TriggerOut[] = [];
  const seen = new Set<string>([trig.id]);
  const walk = (id: string) => {
    for (const k of kids.get(id) ?? []) {
      if (steps.length >= OUTLINE_STEPS) return;
      const n = byId.get(k);
      if (!n || seen.has(k)) continue;
      seen.add(k);
      steps.push(outNode(n));
      walk(k);
    }
  };
  walk(trig.id);
  return { trigger: outNode(trig), steps };
}
const SCHEDULE_FREQUENCIES = ["hourly", "daily", "weekly", "monthly"];
function nextRunOf(a: AutomationRow, t: TriggerOut | null): string | null {
  if (a.status !== "active" || !a.publishedVersionId) return null;
  if (t?.type !== "trigger.schedule" || !SCHEDULE_FREQUENCIES.includes(String(t.config.frequency))) return null;
  return nextScheduleRun(t.config as unknown as ScheduleConfig)?.toISOString() ?? null;
}
async function publishedNumbers(db: Executor, rows: AutomationRow[]): Promise<Map<string, { version: number; outline: ReturnType<typeof flowOutline> }>> {
  const ids = rows.map((r) => r.publishedVersionId).filter((x): x is string => !!x);
  if (!ids.length) return new Map();
  const r = await db.execute(sql`SELECT id, version, flow FROM automation_versions WHERE /*scope:system*/ id = ANY(${`{${ids.join(",")}}`}::uuid[])`);
  return new Map((r.rows as { id: string; version: number; flow: Flow }[]).map((x) => [x.id, { version: x.version, outline: flowOutline(x.flow) }]));
}
const nodeCount = (a: AutomationRow): number => ((a.draft as Flow | null)?.nodes?.length ?? 0);
/** `env` (the list passes it) lets a never-published draft say how many cells are still empty; without it `fill_gaps` is null. */
async function summaries(db: Executor, rows: AutomationRow[], env?: CheckEnv) {
  const nums = await publishedNumbers(db, rows);
  const stats = await runStats(db, rows.map((r) => r.id));
  const recent = await recentRuns(db, rows.map((r) => r.id));
  const names = await namesOf(db, [...new Set(rows.flatMap((r) => [r.ownerUserId ?? r.treeManagerId]).filter((x): x is string => !!x))]);
  return rows.map((a) => {
    const o = (a.publishedVersionId ? nums.get(a.publishedVersionId)?.outline : null) ?? flowOutline(a.draft as Flow | null);
    return {
    id: a.id, kind: a.kind as "tree" | "personal", name: a.name, description: a.description, status: a.status as "draft" | "active" | "paused", paused_reason: a.pausedReason,
    owner_user_id: a.ownerUserId, tree_manager_id: a.treeManagerId, owner_name: names.get((a.ownerUserId ?? a.treeManagerId)!)?.full_name ?? null,
    node_count: nodeCount(a), published_version: a.publishedVersionId ? (nums.get(a.publishedVersionId)?.version ?? null) : null, version: a.version,
    trigger: o.trigger,
    steps: o.steps,
    from_sample: a.kind === "tree" && SAMPLE_NAMES.includes(a.name),
    next_run_at: nextRunOf(a, o.trigger),
    fill_gaps: env && !a.publishedVersionId && nodeCount(a) > 0 ? checkFlow(a.draft, env, a.kind as "tree" | "personal").length : null,
    created_at: iso(a.createdAt)!, updated_at: iso(a.updatedAt)!,
    last_run_at: stats.get(a.id)?.last ?? null, failed_24h: stats.get(a.id)?.failed ?? 0, runs_24h: stats.get(a.id)?.runs ?? 0,
    recent_runs: recent.get(a.id) ?? [],
    fail_streak: failStreak(recent.get(a.id) ?? []),
    };
  });
}
/** The latest run and the failures of 24 hours of many automations, in one grouped query (no query per automation). A "no match" run (a trigger that looked at a row and let it go) is not a run people see. */
async function runStats(db: Executor, ids: string[]): Promise<Map<string, { last: string | null; failed: number; runs: number }>> {
  if (!ids.length) return new Map();
  const r = await db.execute(sql`SELECT automation_id, max(created_at) AS last, count(*) FILTER (WHERE status = 'failed' AND created_at > now() - interval '24 hours')::int AS failed,
      count(*) FILTER (WHERE created_at > now() - interval '24 hours')::int AS runs
    FROM automation_runs WHERE /*scope:system*/ automation_id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND NOT (status = 'skipped' AND reason = ${NO_MATCH_REASON}) GROUP BY automation_id`);
  return new Map((r.rows as { automation_id: string; last: Date | string | null; failed: number; runs: number }[]).map((x) => [x.automation_id, { last: x.last ? new Date(x.last).toISOString() : null, failed: x.failed, runs: x.runs }]));
}
/** Failed runs in a row at the newest end of `runs` (oldest first). */
export function failStreak(runs: RunStatus[]): number {
  let n = 0;
  for (let i = runs.length - 1; i >= 0 && runs[i] === "failed"; i--) n++;
  return n;
}
/** The statuses of the last `RECENT_RUNS` runs of many automations, oldest first: one query, at most 20 index reads per automation (`automation_runs_automation_idx`). */
const RECENT_RUNS = 20;
async function recentRuns(db: Executor, ids: string[]): Promise<Map<string, RunStatus[]>> {
  if (!ids.length) return new Map();
  const r = await db.execute(sql`SELECT a.id AS automation_id, x.status FROM unnest(${`{${ids.join(",")}}`}::uuid[]) AS a(id)
    CROSS JOIN LATERAL (SELECT status, created_at, id FROM automation_runs WHERE /*scope:system*/ automation_id = a.id AND NOT (status = 'skipped' AND reason = ${NO_MATCH_REASON})
      ORDER BY created_at DESC, id DESC LIMIT ${RECENT_RUNS}) x
    ORDER BY a.id, x.created_at, x.id`);
  const out = new Map<string, RunStatus[]>();
  for (const x of r.rows as { automation_id: string; status: RunStatus }[]) {
    const list = out.get(x.automation_id) ?? [];
    list.push(x.status);
    out.set(x.automation_id, list);
  }
  return out;
}
async function detail(db: Executor, a: AutomationRow) {
  const [s] = await summaries(db, [a]);
  return { ...s!, deals_table_id: await dealsTableIdOf(db, a), settings: AutomationSettingsSchema.parse(a.settings ?? {}), draft: a.draft, draft_etag: a.draftEtag };
}

/** Connections never travel in an export or an import (they belong to a scope); a draft keeps its own. */
/** An export or an import never carries what belongs to a scope: the key of an HTTP step, the Google Sheet file of a Sheet step (it is chosen again by whoever uses the flow). */
function stripConnections(flow: Flow): Flow {
  return {
    ...flow,
    nodes: flow.nodes.map((n) => {
      if (n.type === "http.request" && n.config.connection_id !== undefined) return { ...n, config: { ...n.config, connection_id: undefined } };
      if ((n.type.startsWith("sheet.") || n.type === "trigger.sheet.row_added") && n.config.source_id !== undefined) return { ...n, config: { ...n.config, source_id: undefined, sheet_id: undefined } };
      return n;
    }),
  };
}
function structureOrThrow(raw: unknown): Flow {
  const r = parseFlowStructure(raw);
  if (!r.ok) throw new AppError("validation_error", r.issues[0]?.message ?? "Luồng không hợp lệ.", { reason: "flow_invalid", issues: r.issues });
  return r.flow;
}

const ExportDoc = z.object({ format: z.literal(AUTOMATION_FORMAT), name: Name, description: z.string().nullable().optional(), settings: z.unknown().optional(), flow: z.unknown() });
const Etag = z.string().min(1).max(64);
const newEtag = (): string => newId();

// ---- operations ----------------------------------------------------------------------------------------------------------------------------------

export const automationOperations = (registry: () => Registry, config: Config) => {
  const env = registryEnv(registry);
  /** The plain check of the flow and the ones that need the database and Google (the Sheet nodes). */
  const allIssues = async (db: Executor, row: AutomationRow, e: CheckEnv): Promise<FlowIssue[]> => {
    const base = checkFlow(row.draft, e, row.kind as "tree" | "personal");
    const p = parseFlowStructure(row.draft);
    return p.ok ? [...base, ...(await sheetIssues(db, config, row, p.flow)), ...(await formIssues(db, p.flow))] : base;
  };
  return [
    defineQuery({
      name: "automation.automation.list",
      summary: "Danh sách automation của tôi và của cây tôi (Admin: mọi cây), mới sửa trước.",
      description: "`scope`: `mine` (cá nhân của tôi), `tree` (automation của Quản lý Deal), `all` (mặc định).",
      permission: PERM,
      aiAllowed: true,
      list: true,
      input: z.object({ scope: z.enum(["mine", "tree", "all"]).default("all"), status: z.enum(["draft", "active", "paused"]).optional(), limit: z.coerce.number().int().min(1).max(500).optional() }),
      output: Summary,
      http: { method: "GET", path: "/automations" },
      handler: async (ctx, i): Promise<ListOutput> => {
        const w = await who(ctx);
        const cond = [systemScope(), isNull(automations.deletedAt), visibleSql(w)];
        if (i.scope === "mine") cond.push(eq(automations.kind, "personal"));
        if (i.scope === "tree") cond.push(eq(automations.kind, "tree"));
        if (i.status) cond.push(eq(automations.status, i.status));
        const rows = await ctx.db.select().from(automations).where(and(...cond)).orderBy(desc(automations.updatedAt), desc(automations.id)).limit(i.limit ?? 200);
        return { items: await summaries(ctx.db, rows, env), nextCursor: null, total: rows.length };
      },
    }),

    defineQuery({
      name: "automation.automation.health",
      summary: "Số lượt chạy 24 giờ qua và tỉ lệ chạy tốt, chỉ tính các automation tôi thấy.",
      description: "`ok_percent` = lượt xong / (lượt xong + lượt lỗi), làm tròn; null khi chưa có lượt nào xong hay lỗi. Lượt bỏ qua (trigger xem dòng rồi bỏ) không tính.",
      permission: PERM,
      aiAllowed: true,
      input: z.object({}),
      output: z.object({ runs_24h: z.number().int(), failed_24h: z.number().int(), ok_percent: z.number().int().nullable() }),
      http: { method: "GET", path: "/automation-health" },
      handler: async (ctx) => {
        const w = await who(ctx);
        const [r] = await ctx.db
          .select({
            runs: sql<number>`count(*)::int`,
            ok: sql<number>`(count(*) FILTER (WHERE ${automationRuns.status} = 'succeeded'))::int`,
            failed: sql<number>`(count(*) FILTER (WHERE ${automationRuns.status} = 'failed'))::int`,
          })
          .from(automationRuns)
          .innerJoin(automations, eq(automations.id, automationRuns.automationId))
          .where(and(systemScope(), isNull(automations.deletedAt), visibleSql(w), sql`${automationRuns.createdAt} > now() - interval '24 hours'`, sql`NOT (${automationRuns.status} = 'skipped' AND ${automationRuns.reason} = ${NO_MATCH_REASON})`));
        const done = (r?.ok ?? 0) + (r?.failed ?? 0);
        return { runs_24h: r?.runs ?? 0, failed_24h: r?.failed ?? 0, ok_percent: done ? Math.round(((r?.ok ?? 0) * 100) / done) : null };
      },
    }),

    defineQuery({
      name: "automation.automation.table_names",
      summary: "Tên bảng và tên cột để viết câu mô tả bước (\"Khi có deal mới ở Deals\"), cho các bảng mà automation tôi thấy đang dùng.",
      description: "`table_ids`: các mã bảng, cách nhau dấu phẩy (tối đa 50). Chỉ trả bảng được nhắc tới trong bản nháp hoặc bản đã phát hành của một automation tôi thấy (bảng Deals của cây không nằm trong Datahub của mọi người xem automation); mã khác bị bỏ qua.",
      permission: PERM,
      aiAllowed: true,
      input: z.object({ table_ids: z.string().min(1).max(2000) }),
      output: z.object({ tables: z.array(z.object({ id: z.string(), name: z.string(), deal_tree: z.string().nullable(), columns: z.array(z.object({ key: z.string(), name: z.string(), type: z.string(), options: z.array(z.string()) })) })) }),
      http: { method: "GET", path: "/automation-table-names" },
      handler: async (ctx, i) => {
        const w = await who(ctx);
        const ids = [...new Set(i.table_ids.split(",").map((x) => x.trim()).filter((x) => Id.safeParse(x).success))].slice(0, 50);
        const tables: { id: string; name: string; deal_tree: string | null; columns: { key: string; name: string; type: string; options: string[] }[] }[] = [];
        for (const id of ids) {
          const like = `%${id}%`;
          const used = await ctx.db.execute(sql`SELECT 1 FROM automations WHERE /*scope:system*/ automations.deleted_at IS NULL AND ${visibleSql(w)} AND (automations.draft::text LIKE ${like} OR EXISTS (SELECT 1 FROM automation_versions v WHERE v.id = automations.published_version_id AND v.flow::text LIKE ${like})) LIMIT 1`);
          if (!used.rows.length) continue;
          // A table made from a tree's "Deals" template (role set `deals`) is that tree's Deals table: `deal_tree` is the Manager's name.
          const t = (await ctx.db.execute(sql`SELECT t.name, mu.full_name AS deal_tree FROM dh_tables t LEFT JOIN dh_templates tp ON tp.id = t.template_id AND tp.role_set = 'deals' AND tp.kind = 'shared' AND tp.scope = 'tree' LEFT JOIN users mu ON mu.id = tp.manager_id WHERE /*scope:system*/ t.id = ${id}::uuid AND t.deleted_at IS NULL`)).rows[0] as { name: string; deal_tree: string | null } | undefined;
          if (!t) continue;
          // The type and the names of the options go with the name: a rule on a select column offers its options, even to a person who cannot open the table itself.
          const cols = (await ctx.db.execute(sql`SELECT key, name, type, config FROM dh_columns WHERE /*scope:system*/ table_id = ${id}::uuid AND deleted_at IS NULL ORDER BY position, id`)).rows as { key: string; name: string; type: string; config: { options?: { name?: unknown }[] } | null }[];
          tables.push({ id, name: t.name, deal_tree: t.deal_tree, columns: cols.map((c) => ({ key: c.key, name: c.name, type: c.type, options: (c.config?.options ?? []).map((o) => o.name).filter((n): n is string => typeof n === "string") })) });
        }
        return { tables };
      },
    }),

    defineQuery({
      name: "automation.automation.get",
      summary: "Chi tiết một automation: bản nháp (luồng), mã etag của nháp, cài đặt, bản đang chạy.",
      permission: PERM,
      aiAllowed: true,
      input: z.object({ id: Id }),
      output: Detail,
      http: { method: "GET", path: "/automations/:id" },
      handler: async (ctx, i) => detail(ctx.db, (await load(ctx, i.id)).row),
    }),

    defineCommand({
      name: "automation.automation.create",
      summary: "Tạo automation (bản nháp). Cá nhân: của tôi. Quản lý Deal: Admin hoặc Manager chủ cây.",
      description: "`tree_manager_id`: chỉ Admin cần chọn (Manager chủ cây); Manager chủ cây tự là chính mình. `flow` không bắt buộc, tối đa 60 bước.",
      permission: PERM,
      aiAllowed: true,
      input: z.object({ kind: z.enum(AUTOMATION_KINDS), name: Name, description: z.string().trim().max(500).nullable().optional(), tree_manager_id: Id.optional(), flow: z.unknown().optional(), settings: AutomationSettingsSchema.partial().optional() }),
      output: Detail,
      http: { method: "POST", path: "/automations", status: 201 },
      handler: async (ctx, i) => {
        const w = await who(ctx);
        let treeManagerId: string | null = null;
        let ownerId: string | null = null;
        if (i.kind === "personal") {
          if (i.tree_manager_id) throw new AppError("validation_error", "Automation cá nhân không thuộc cây nào.", { reason: "tree_manager_not_allowed" });
          ownerId = w.userId;
          await assertPersonalQuota(ctx, w.userId);
        } else {
          if (!w.admin && !w.treeOwner) throw new AppError("forbidden", "Chỉ Manager chủ cây hoặc Admin tạo automation của Quản lý Deal.");
          treeManagerId = i.tree_manager_id ?? (w.treeOwner ? w.userId : null);
          if (!treeManagerId) throw new AppError("validation_error", "Chọn Manager chủ cây.", { reason: "tree_manager_required" });
          if (!w.admin && treeManagerId !== w.userId) throw new AppError("forbidden", "Chỉ tạo automation cho cây của chính bạn.");
          await assertTreeManager(ctx.db, treeManagerId);
        }
        const flow = i.flow === undefined ? EMPTY_FLOW : structureOrThrow(i.flow);
        await assertSourcesInScope(ctx.db, { kind: i.kind, ownerUserId: ownerId, treeManagerId }, flow);
        const [row] = await ctx.db
          .insert(automations)
          .values({ kind: i.kind, ownerUserId: ownerId, treeManagerId, name: i.name, description: i.description ?? null, settings: AutomationSettingsSchema.parse(i.settings ?? {}), draft: flow, draftEtag: newEtag(), createdBy: w.userId, updatedBy: w.userId })
          .returning();
        ctx.audit({ type: "automation", id: row!.id, details: { kind: i.kind, name: i.name, tree_manager_id: treeManagerId } });
        await tellTreeOwner(ctx, w, row!, "tạo", stableId("create", row!.id));
        return detail(ctx.db, row!);
      },
    }),

    defineCommand({
      name: "automation.automation.update",
      summary: "Đổi tên, mô tả, cài đặt của automation (không đổi luồng: dùng bản nháp).",
      permission: PERM,
      aiAllowed: true,
      input: z.object({ id: Id, version: z.coerce.number().int().min(1), name: Name.optional(), description: z.string().trim().max(500).nullable().optional(), settings: AutomationSettingsSchema.partial().optional() }),
      output: Detail,
      http: { method: "PATCH", path: "/automations/:id" },
      handler: async (ctx, i) => {
        const { row, who: w } = await load(ctx, i.id);
        const set: Partial<AutomationRow> = {};
        if (i.name !== undefined) set.name = i.name;
        if (i.description !== undefined) set.description = i.description;
        if (i.settings) set.settings = AutomationSettingsSchema.parse({ ...(row.settings as object), ...i.settings });
        const next = await versionedUpdate(ctx.db, automations, { id: row.id, expectedVersion: i.version, set, actor: toActorRef(ctx.actor), where: systemScope() });
        ctx.audit({ type: "automation", id: row.id, details: { name: row.name, fields: Object.keys(set) } });
        await tellTreeOwner(ctx, w, row, "sửa thông tin", stableId("update", row.id, ctx.requestId));
        return detail(ctx.db, next as AutomationRow);
      },
    }),

    defineCommand({
      name: "automation.automation.delete",
      summary: "Xoá automation (xoá mềm). Các lượt chạy cũ còn trong lịch sử.",
      permission: PERM,
      aiAllowed: false,
      emits: ["automation.automation.deleted"],
      input: z.object({ id: Id, version: z.coerce.number().int().min(1) }),
      output: z.object({ id: Id, deleted: z.literal(true) }),
      http: { method: "DELETE", path: "/automations/:id" },
      handler: async (ctx, i) => {
        const { row, who: w } = await load(ctx, i.id);
        await softDelete(ctx.db, automations, { id: row.id, expectedVersion: i.version, actor: toActorRef(ctx.actor), where: systemScope() });
        await ctx.emit("automation.automation.deleted", { aggregateType: "automation", aggregateId: row.id, payload: lifecyclePayload(row) });
        ctx.audit({ type: "automation", id: row.id, details: { name: row.name, kind: row.kind } });
        await tellTreeOwner(ctx, w, row, "xoá", stableId("delete", row.id));
        return { id: row.id, deleted: true as const };
      },
    }),

    defineCommand({
      name: "automation.automation.duplicate",
      summary: "Nhân bản automation: sao chép bản nháp và cài đặt thành một automation mới ở trạng thái Nháp.",
      permission: PERM,
      aiAllowed: true,
      input: z.object({ id: Id, name: Name.optional() }),
      output: Detail,
      http: { method: "POST", path: "/automations/:id/duplicate", status: 201 },
      handler: async (ctx, i) => {
        const { row, who: w } = await load(ctx, i.id);
        if (row.kind === "personal") await assertPersonalQuota(ctx, w.userId);
        const [copy] = await ctx.db
          .insert(automations)
          .values({ kind: row.kind, ownerUserId: row.ownerUserId, treeManagerId: row.treeManagerId, name: i.name ?? `${row.name} (bản sao)`.slice(0, 120), description: row.description, settings: row.settings, draft: row.draft as Flow, draftEtag: newEtag(), createdBy: w.userId, updatedBy: w.userId })
          .returning();
        ctx.audit({ type: "automation", id: copy!.id, details: { from: row.id, name: copy!.name } });
        await tellTreeOwner(ctx, w, copy!, "nhân bản", stableId("duplicate", copy!.id));
        return detail(ctx.db, copy!);
      },
    }),

    defineCommand({
      name: "automation.draft.save",
      summary: "Lưu luồng của bản nháp. `etag` là mã nháp lúc đọc: nháp đã đổi thì báo xung đột (không ghi đè).",
      description: "Chỉ kiểm cấu trúc (loại bước, mã, tối đa 60 bước) để lưu được khi bước còn dở; cấu hình đầy đủ kiểm ở `publish_check`.",
      permission: PERM,
      aiAllowed: true,
      input: z.object({ id: Id, etag: Etag, flow: z.unknown() }),
      output: z.object({ id: Id, etag: z.string(), node_count: z.number().int(), saved_at: z.string() }),
      http: { method: "PUT", path: "/automations/:id/draft" },
      handler: async (ctx, i) => {
        const { row, who: w } = await load(ctx, i.id);
        const flow = structureOrThrow(i.flow);
        await assertSourcesInScope(ctx.db, row, flow);
        const etag = newEtag();
        const upd = await ctx.db
          .update(automations)
          .set({ draft: flow, draftEtag: etag, version: sql`${automations.version} + 1`, updatedAt: sql`now()`, updatedBy: w.userId })
          .where(and(systemScope(), eq(automations.id, row.id), eq(automations.draftEtag, i.etag), isNull(automations.deletedAt)))
          .returning({ updatedAt: automations.updatedAt });
        if (!upd[0]) throw new AppError("conflict", "Bản nháp đã được sửa ở nơi khác. Tải lại rồi sửa tiếp.", { reason: "draft_etag", current_etag: row.draftEtag });
        ctx.audit({ type: "automation", id: row.id, details: { name: row.name, nodes: flow.nodes.length } });
        // one notice per hour per Admin while editing, not one per save
        await tellTreeOwner(ctx, w, row, "sửa luồng của", stableId("draft", row.id, w.userId, new Date().toISOString().slice(0, 13)));
        return { id: row.id, etag, node_count: flow.nodes.length, saved_at: iso(upd[0].updatedAt)! };
      },
    }),

    defineQuery({
      name: "automation.automation.publish_check",
      summary: "Kiểm bản nháp trước khi phát hành: một trigger, luồng hình cây, đủ ô bắt buộc, biến trỏ lên trên, không thao tác bị cấm. Trả danh sách lỗi theo bước.",
      permission: PERM,
      aiAllowed: true,
      input: z.object({ id: Id }),
      output: z.object({ ok: z.boolean(), issues: z.array(FlowIssueSchema) }),
      http: { method: "GET", path: "/automations/:id/publish-check" },
      handler: async (ctx, i) => {
        const { row } = await load(ctx, i.id);
        const issues = await allIssues(ctx.db, row, env);
        return { ok: issues.length === 0, issues };
      },
    }),

    defineCommand({
      name: "automation.automation.publish",
      summary: "Phát hành bản nháp thành phiên bản mới. Lần đầu thì automation chuyển sang Đang chạy; đang Tạm dừng thì vẫn Tạm dừng.",
      description: "`etag`: mã của nháp người dùng vừa kiểm; nháp đã đổi thì báo xung đột. Lượt đang chờ (Trì hoãn) chạy tiếp theo phiên bản cũ.",
      permission: PERM,
      aiAllowed: false,
      emits: ["automation.automation.published"],
      input: z.object({ id: Id, etag: Etag }),
      output: z.object({ id: Id, version: z.number().int(), version_id: Id, status: z.enum(["draft", "active", "paused"]), webhooks: z.array(z.object({ node_id: z.string(), path: z.string(), secret: z.string() })) }),
      http: { method: "POST", path: "/automations/:id/publish" },
      handler: async (ctx, i) => {
        const { row, who: w } = await load(ctx, i.id);
        if (row.draftEtag !== i.etag) throw new AppError("conflict", "Bản nháp đã đổi sau lần kiểm. Tải lại rồi phát hành.", { reason: "draft_etag", current_etag: row.draftEtag });
        const issues = await allIssues(ctx.db, row, env);
        if (issues.length) throw new AppError("validation_error", `Chưa phát hành được: ${issues[0]!.message}`, { reason: "publish_check", issues: issues.slice(0, 50) as FlowIssue[], issue_count: issues.length });
        const [last] = (await ctx.db.execute(sql`SELECT coalesce(max(version), 0)::int AS v FROM automation_versions WHERE /*scope:system*/ automation_id = ${row.id}::uuid`)).rows as { v: number }[];
        const number = (last?.v ?? 0) + 1;
        const [ver] = await ctx.db.insert(automationVersions).values({ automationId: row.id, version: number, flow: row.draft, publishedBy: w.userId }).returning();
        const status = row.status === "draft" ? "active" : row.status;
        await ctx.db.update(automations).set({ publishedVersionId: ver!.id, status, pausedReason: status === "active" ? null : row.pausedReason, version: sql`${automations.version} + 1`, updatedAt: sql`now()`, updatedBy: w.userId }).where(and(systemScope(), eq(automations.id, row.id)));
        await resetSheetCursor(ctx.db, row.id);
        await ctx.emit("automation.automation.published", { aggregateType: "automation", aggregateId: row.id, payload: lifecyclePayload(row, { version_id: ver!.id, status }) });
        ctx.audit({ type: "automation", id: row.id, details: { name: row.name, version: number } });
        await tellTreeOwner(ctx, w, row, `phát hành phiên bản ${number} của`, stableId("publish", row.id, String(number)));
        // A webhook node gets its address and secret the first time it is published; the secret is shown here, once (`automation.webhook.rotate_secret` makes a new one).
        const webhooks = await ensureWebhooks(ctx.db, config.AUTH_SECRET, row.id, row.draft as Flow);
        return { id: row.id, version: number, version_id: ver!.id, status: status as "draft" | "active" | "paused", webhooks };
      },
    }),

    defineCommand({
      name: "automation.automation.set_status",
      summary: "Bật (Đang chạy) hoặc Tạm dừng automation đã phát hành.",
      permission: PERM,
      aiAllowed: false,
      emits: ["automation.automation.status_changed"],
      input: z.object({ id: Id, status: z.enum(["active", "paused"]), reason: z.string().trim().max(300).optional() }),
      output: z.object({ id: Id, status: z.enum(["draft", "active", "paused"]) }),
      http: { method: "POST", path: "/automations/:id/status" },
      handler: async (ctx, i) => {
        const { row, who: w } = await load(ctx, i.id);
        if (i.status === "active" && !row.publishedVersionId) throw new AppError("validation_error", "Phát hành ít nhất một phiên bản rồi mới bật được.", { reason: "not_published" });
        await ctx.db.update(automations).set({ status: i.status, pausedReason: i.status === "paused" ? (i.reason ?? "Tạm dừng thủ công") : null, version: sql`${automations.version} + 1`, updatedAt: sql`now()`, updatedBy: w.userId }).where(and(systemScope(), eq(automations.id, row.id)));
        await resetSheetCursor(ctx.db, row.id);
        await ctx.emit("automation.automation.status_changed", { aggregateType: "automation", aggregateId: row.id, payload: lifecyclePayload(row, { status: i.status }) });
        ctx.audit({ type: "automation", id: row.id, details: { name: row.name, status: i.status } });
        await tellTreeOwner(ctx, w, row, i.status === "active" ? "bật" : "tạm dừng", stableId("status", row.id, ctx.requestId));
        return { id: row.id, status: i.status };
      },
    }),

    defineQuery({
      name: "automation.version.list",
      summary: "Các phiên bản đã phát hành của một automation, mới nhất trước.",
      permission: PERM,
      aiAllowed: true,
      list: true,
      input: z.object({ automation_id: Id }),
      output: z.object({ id: Id, version: z.number().int(), published_by: Id.nullable(), published_by_name: z.string().nullable(), published_at: z.string(), is_current: z.boolean() }),
      http: { method: "GET", path: "/automations/:automation_id/versions" },
      handler: async (ctx, i): Promise<ListOutput> => {
        const { row } = await load(ctx, i.automation_id);
        const r = await ctx.db.select().from(automationVersions).where(and(systemScope(), eq(automationVersions.automationId, row.id))).orderBy(desc(automationVersions.version));
        const names = await namesOf(ctx.db, r.map((v) => v.publishedBy).filter((x): x is string => !!x));
        return {
          items: r.map((v) => ({ id: v.id, version: v.version, published_by: v.publishedBy, published_by_name: v.publishedBy ? (names.get(v.publishedBy)?.full_name ?? null) : null, published_at: iso(v.publishedAt)!, is_current: v.id === row.publishedVersionId })),
          nextCursor: null,
          total: r.length,
        };
      },
    }),

    defineQuery({
      name: "automation.version.get",
      summary: "Một phiên bản đã phát hành, kèm luồng của nó.",
      permission: PERM,
      aiAllowed: true,
      input: z.object({ id: Id }),
      output: z.object({ id: Id, automation_id: Id, version: z.number().int(), flow: z.unknown(), published_by: Id.nullable(), published_at: z.string(), is_current: z.boolean() }),
      http: { method: "GET", path: "/automation-versions/:id" },
      handler: async (ctx, i) => {
        const [v] = await ctx.db.select().from(automationVersions).where(and(systemScope(), eq(automationVersions.id, i.id))).limit(1);
        if (!v) throw new AppError("not_found", "Không tìm thấy phiên bản này.");
        const { row } = await load(ctx, v.automationId);
        return { id: v.id, automation_id: v.automationId, version: v.version, flow: v.flow, published_by: v.publishedBy, published_at: iso(v.publishedAt)!, is_current: v.id === row.publishedVersionId };
      },
    }),

    defineQuery({
      name: "automation.automation.export",
      summary: "Xuất automation ra JSON `soe-automation/1` (luồng và cài đặt, không kèm khoá hay Kết nối).",
      description: "`source`: `draft` (mặc định) hoặc `published` (bản đang chạy).",
      permission: PERM,
      aiAllowed: true,
      audit: "always",
      input: z.object({ id: Id, source: z.enum(["draft", "published"]).default("draft") }),
      output: ExportDoc,
      http: { method: "GET", path: "/automations/:id/export" },
      handler: async (ctx, i) => {
        const { row } = await load(ctx, i.id);
        let flow = row.draft as Flow;
        if (i.source === "published") {
          if (!row.publishedVersionId) throw new AppError("validation_error", "Automation chưa phát hành.", { reason: "not_published" });
          const [v] = await ctx.db.select().from(automationVersions).where(and(systemScope(), eq(automationVersions.id, row.publishedVersionId))).limit(1);
          flow = v!.flow as Flow;
        }
        ctx.audit({ type: "automation", id: row.id, details: { name: row.name, source: i.source } });
        return { format: AUTOMATION_FORMAT, name: row.name, description: row.description, settings: row.settings, flow: stripConnections(flow) };
      },
    }),

    defineCommand({
      name: "automation.automation.import",
      summary: "Nhập automation từ JSON `soe-automation/1` thành một automation mới ở trạng thái Nháp.",
      permission: PERM,
      aiAllowed: true,
      input: z.object({ kind: z.enum(AUTOMATION_KINDS), tree_manager_id: Id.optional(), name: Name.optional(), document: z.unknown() }),
      output: Detail,
      http: { method: "POST", path: "/automations/import", status: 201 },
      handler: async (ctx, i) => {
        const d = ExportDoc.safeParse(i.document);
        if (!d.success) throw new AppError("validation_error", `Tệp không phải ${AUTOMATION_FORMAT}: ${d.error.issues[0]?.message ?? "sai định dạng"}.`, { reason: "import_format" });
        const settings = AutomationSettingsSchema.partial().safeParse(d.data.settings ?? {});
        const create = registry().get("automation.automation.create");
        // The same rules as creating by hand (who, quota, tree owner): reuse the command handler instead of copying its checks.
        return (await create!.handler(ctx as never, { kind: i.kind, name: i.name ?? d.data.name, description: d.data.description ?? null, tree_manager_id: i.tree_manager_id, flow: stripConnections(structureOrThrow(d.data.flow)), settings: settings.success ? settings.data : undefined })) as never;
      },
    }),

    defineQuery({
      name: "automation.template.list",
      summary: "Thư viện mẫu cho automation cá nhân (bốn mẫu): tên, mô tả, việc cần điền sau khi dùng.",
      permission: PERM,
      aiAllowed: true,
      input: z.object({}),
      output: z.object({ items: z.array(z.object({ key: z.enum(TEMPLATE_KEYS), name: z.string(), description: z.string(), to_fill: z.array(z.string()), node_count: z.number().int(), trigger_type: z.string().nullable() })) }),
      http: { method: "GET", path: "/automation-templates" },
      handler: async (ctx) => ({
        items: AUTOMATION_TEMPLATES.map((x) => {
          const nodes = x.build(ctx.actor.userId ?? "").nodes;
          return { key: x.key, name: x.name, description: x.description, to_fill: x.to_fill, node_count: nodes.length, trigger_type: nodes.find((n) => n.type.startsWith("trigger."))?.type ?? null };
        }),
      }),
    }),

    defineCommand({
      name: "automation.template.create",
      summary: "Dùng một mẫu: tạo automation cá nhân mới ở trạng thái Nháp từ mẫu, các ô còn trống để người dùng điền.",
      permission: PERM,
      aiAllowed: true,
      input: z.object({ key: z.enum(TEMPLATE_KEYS), name: Name.optional() }),
      output: Detail,
      http: { method: "POST", path: "/automation-templates/:key/use", status: 201 },
      handler: async (ctx, i) => {
        const tpl = AUTOMATION_TEMPLATES.find((x) => x.key === i.key)!;
        const create = registry().get("automation.automation.create");
        // The same rules as creating by hand (quota, who): reuse the command handler.
        return (await create!.handler(ctx as never, { kind: "personal", name: i.name ?? tpl.name, description: tpl.description, flow: tpl.build(ctx.actor.userId ?? "") })) as never;
      },
    }),

    defineQuery({
      name: "automation.node_catalog.list",
      summary: "Danh mục bước (node) của automation: nhóm, tên, schema cấu hình (JSON Schema), nhánh, và các thao tác mà bước Gọi thao tác được chọn.",
      description: "`operation`: trả thêm schema vào/ra của một thao tác. `output_for`: trả các trường đầu ra của một bước theo cấu hình hiện tại (cho bộ chọn biến).",
      permission: PERM,
      aiAllowed: true,
      input: z.object({ operation: z.string().optional(), output_for: z.object({ type: z.string(), config: z.record(z.string(), z.unknown()).default({}) }).optional() }),
      http: { method: "GET", path: "/automation-node-catalog" },
      handler: async (ctx, i) => {
        void ctx;
        const schema = (s: z.ZodType | undefined, io: "input" | "output") => {
          if (!s) return null;
          try {
            return z.toJSONSchema(s, { unrepresentable: "any", io, reused: "inline" });
          } catch {
            return null;
          }
        };
        const ops = registry().list().filter((o) => isOperationOfferedToAutomation(o).allowed);
        const picked = i.operation ? registry().get(i.operation) : undefined;
        const outFor = i.output_for ? nodeDef(i.output_for.type)?.outputSchema(i.output_for.config) : undefined;
        return {
          groups: NODE_GROUPS.map((g) => ({ key: g, label: NODE_GROUP_LABELS[g] })),
          apps: TRIGGER_APPS.map((a) => ({ key: a.key, label: a.label })),
          limits: { max_nodes: AUTOMATION_MAX_NODES },
          nodes: allNodeDefs().map((d) => ({ type: d.type, group: d.group, app: d.app, app_label: appLabel(d.app), label: d.label, description: d.description, handles: d.handles, on_error: d.onError, retryable: d.retryable, config_schema: schema(d.config, "input"), output_fields: d.outputSchema({}) })),
          operations: ops.map((o) => ({ name: o.name, summary: o.summary, kind: o.kind, label: AUTOMATION_OPERATIONS[o.name] ?? operationLabel(o.summary), group: o.ai?.menu ?? "none", group_label: operationGroupLabel(o.ai?.menu ?? "none"), app: operationApp(o.ai?.menu ?? "none").key, app_label: operationApp(o.ai?.menu ?? "none").label })),
          operation_detail: picked && isOperationOfferedToAutomation(picked).allowed ? { name: picked.name, summary: picked.summary, description: picked.description ?? null, kind: picked.kind, input_schema: schema(picked.input, "input"), output_schema: schema(picked.output, "output") } : null,
          output_fields: outFor ?? null,
        };
      },
    }),
  ];
};
