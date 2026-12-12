import { randomUUID } from "node:crypto";
import { and, desc, eq, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { AppError, FilterSchema } from "@soe/shared";
import { automationRuns, automations, automationRunSteps, automationVersions, newId, type AutomationRow, type Db } from "@soe/db";
import { systemScope } from "../../auth/access";
import type { OperationExecutor } from "../../core/executor";
import { defineCommand, defineQuery, type Registry } from "../../core/registry";
import type { ListOutput } from "../../core/types";
import { loadTableAccess } from "../datahub/access";
import { listRows } from "../datahub/rows-read";
import { TableSchema } from "../datahub/table-schema";
import { load, visibleSql, who, type Ctx } from "./access";
import { nodeDef } from "./node-catalog";
import { parseFlowStructure } from "./publish-check";
import { NO_MATCH_REASON, runFlow, triggerStart, type FlowResult } from "./runner";
import { buildTree, parseFlow, type RunTrigger, type TriggerKind } from "./run-model";

/** Module 13 (13A-2): reading and handling runs, running by hand, the trial run. Design `module13-automation.md` 4, 5, 8.5. */
const PERM = "automation:automation:use" as const;
const Id = z.uuid();
const iso = (d: Date | string | null): string | null => (d ? new Date(d).toISOString() : null);
const RUN_STATUS = z.enum(["queued", "running", "waiting", "succeeded", "failed", "skipped", "cancelled"]);

/** The executor of this process, for the trial run (it runs the steps on one transaction it rolls back). Bound by `createContainer`. */
let runtimeExecutor: OperationExecutor | null = null;
export function bindAutomationExecutor(e: OperationExecutor): void {
  runtimeExecutor = e;
}

const RunOut = z.object({
  id: Id,
  automation_id: Id,
  automation_name: z.string(),
  kind: z.enum(["tree", "personal"]),
  status: RUN_STATUS,
  reason: z.string().nullable(),
  trigger: z.unknown(),
  chain_depth: z.number().int(),
  version: z.number().int().nullable(),
  created_at: z.string(),
  started_at: z.string().nullable(),
  finished_at: z.string().nullable(),
  dismissed: z.boolean(),
});
type RunRowJoined = { run: typeof automationRuns.$inferSelect; name: string; kind: string; versionNo: number | null };
const runOut = (r: RunRowJoined) => ({
  id: r.run.id, automation_id: r.run.automationId, automation_name: r.name, kind: r.kind as "tree" | "personal", status: r.run.status as z.infer<typeof RUN_STATUS>, reason: r.run.reason, trigger: r.run.trigger,
  chain_depth: r.run.chainDepth, version: r.versionNo, created_at: iso(r.run.createdAt)!, started_at: iso(r.run.startedAt), finished_at: iso(r.run.finishedAt), dismissed: !!r.run.dismissedAt,
});
const runSelect = { run: automationRuns, name: automations.name, kind: automations.kind, versionNo: automationVersions.version };

/** A run the person may see: its automation is theirs (the rule of `canManage`). */
async function loadRun(ctx: Ctx, id: string): Promise<RunRowJoined> {
  const w = await who(ctx);
  const [r] = await ctx.db
    .select(runSelect)
    .from(automationRuns)
    .innerJoin(automations, eq(automations.id, automationRuns.automationId))
    .leftJoin(automationVersions, eq(automationVersions.id, automationRuns.versionId))
    .where(and(systemScope(), eq(automationRuns.id, id), isNull(automations.deletedAt), visibleSql(w)))
    .limit(1);
  if (!r) throw new AppError("not_found", "Không tìm thấy lượt chạy này.");
  return r;
}

const encodeCursor = (t: Date, id: string): string => Buffer.from(JSON.stringify({ t: t.toISOString(), id })).toString("base64url");
function decodeCursor(c: string): { t: string; id: string } {
  try {
    const v = JSON.parse(Buffer.from(c, "base64url").toString()) as { t: string; id: string };
    if (typeof v.t === "string" && typeof v.id === "string" && !Number.isNaN(new Date(v.t).getTime())) return v;
  } catch {
    /* falls through */
  }
  throw new AppError("validation_error", "Con trỏ phân trang không hợp lệ.", { reason: "bad_cursor" });
}

const KIND_OF: Record<string, TriggerKind> = { "trigger.row.created": "row.created", "trigger.row.updated": "row.updated", "trigger.row.changed": "row.changed", "trigger.row.deleted": "row.deleted", "trigger.schedule": "schedule", "trigger.manual": "manual" };
const MANUAL_MAX = 1000;

/** Throws out of the trial transaction so it rolls back, carrying the result. */
class Rollback extends Error {
  constructor(readonly result: FlowResult) {
    super("rollback");
  }
}

export const automationRunOperations = (registry: () => Registry) => [
  defineQuery({
    name: "automation.run.list",
    summary: "Lượt chạy của các automation tôi quản lý, mới trước (lọc theo automation, trạng thái, thời gian).",
    description: "Lượt \"không khớp điều kiện\" không hiện trừ khi gửi `include_no_match=true`. Phân trang keyset: gửi `cursor` của trang trước.",
    permission: PERM,
    aiAllowed: true,
    list: true,
    input: z.object({
      automation_id: Id.optional(),
      status: RUN_STATUS.optional(),
      from: z.string().datetime({ offset: true }).optional(),
      to: z.string().datetime({ offset: true }).optional(),
      include_no_match: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
      limit: z.coerce.number().int().min(1).max(200).default(50),
      cursor: z.string().max(500).optional(),
    }),
    output: RunOut,
    http: { method: "GET", path: "/automation-runs" },
    handler: async (ctx, i): Promise<ListOutput> => {
      const w = await who(ctx);
      const cond: (SQL | undefined)[] = [systemScope(), isNull(automations.deletedAt), visibleSql(w)];
      if (i.automation_id) cond.push(eq(automationRuns.automationId, i.automation_id));
      if (i.status) cond.push(eq(automationRuns.status, i.status));
      if (i.from) cond.push(sql`${automationRuns.createdAt} >= ${i.from}::timestamptz`);
      if (i.to) cond.push(sql`${automationRuns.createdAt} < ${i.to}::timestamptz`);
      if (!i.include_no_match) cond.push(sql`NOT (${automationRuns.status} = 'skipped' AND ${automationRuns.reason} = ${NO_MATCH_REASON})`);
      if (i.cursor) {
        const c = decodeCursor(i.cursor);
        cond.push(sql`(${automationRuns.createdAt}, ${automationRuns.id}) < (${c.t}::timestamptz, ${c.id}::uuid)`);
      }
      const rows = await ctx.db
        .select(runSelect)
        .from(automationRuns)
        .innerJoin(automations, eq(automations.id, automationRuns.automationId))
        .leftJoin(automationVersions, eq(automationVersions.id, automationRuns.versionId))
        .where(and(...cond))
        .orderBy(desc(automationRuns.createdAt), desc(automationRuns.id))
        .limit(i.limit + 1);
      const page = rows.slice(0, i.limit);
      const last = page[page.length - 1];
      return { items: page.map(runOut), nextCursor: rows.length > i.limit && last ? encodeCursor(last.run.createdAt, last.run.id) : null };
    },
  }),

  defineQuery({
    name: "automation.run.get",
    summary: "Một lượt chạy kèm từng bước (đầu vào, đầu ra đã che khoá và cắt, lỗi, số lần thử) và luồng của phiên bản đã chạy.",
    permission: PERM,
    aiAllowed: true,
    input: z.object({ id: Id }),
    output: RunOut.extend({ steps: z.array(z.object({ node_id: z.string(), iteration: z.number().int(), status: z.string(), input: z.unknown(), output: z.unknown(), error: z.unknown(), attempts: z.number().int(), started_at: z.string().nullable(), finished_at: z.string().nullable() })), flow: z.unknown() }),
    http: { method: "GET", path: "/automation-runs/:id" },
    handler: async (ctx, i) => {
      const r = await loadRun(ctx, i.id);
      const steps = await ctx.db.select().from(automationRunSteps).where(and(systemScope(), eq(automationRunSteps.runId, i.id))).orderBy(automationRunSteps.startedAt, automationRunSteps.id);
      const [v] = r.run.versionId ? await ctx.db.select({ flow: automationVersions.flow }).from(automationVersions).where(and(systemScope(), eq(automationVersions.id, r.run.versionId))).limit(1) : [];
      return {
        ...runOut(r),
        steps: steps.map((s) => ({ node_id: s.nodeId, iteration: s.iteration, status: s.status, input: s.input, output: s.output, error: s.error, attempts: s.attempts, started_at: iso(s.startedAt), finished_at: iso(s.finishedAt) })),
        flow: v?.flow ?? null,
      };
    },
  }),

  defineCommand({
    name: "automation.run.retry",
    summary: "Chạy lại một lượt lỗi, bị huỷ hoặc bị bỏ qua: tạo lượt mới cùng phiên bản và cùng trigger.",
    description: "Automation phải đang chạy. Lượt mới có `retry_of` ở trigger. Lượt \"không khớp điều kiện\" không chạy lại được.",
    permission: PERM,
    aiAllowed: false,
    input: z.object({ id: Id }),
    output: z.object({ id: Id }),
    http: { method: "POST", path: "/automation-runs/:id/retry", status: 201 },
    handler: async (ctx, i) => {
      const r = await loadRun(ctx, i.id);
      if (!["failed", "cancelled", "skipped"].includes(r.run.status) || r.run.reason === NO_MATCH_REASON) throw new AppError("conflict", "Chỉ chạy lại được lượt lỗi, bị huỷ hoặc bị bỏ qua.", { reason: "run_not_retryable" });
      const [a] = await ctx.db.select().from(automations).where(and(systemScope(), eq(automations.id, r.run.automationId))).limit(1);
      if (!a || a.status !== "active") throw new AppError("conflict", "Hãy bật automation trước khi chạy lại.", { reason: "automation_not_active" });
      const id = newId();
      await ctx.db.insert(automationRuns).values({
        id, automationId: r.run.automationId, versionId: r.run.versionId, triggerKey: `retry:${r.run.id}:${id}`, trigger: { ...(r.run.trigger as RunTrigger), retry_of: r.run.id }, status: "queued", chainDepth: r.run.chainDepth, recordKey: r.run.recordKey,
      });
      ctx.audit({ type: "automation_run", id, details: { retry_of: r.run.id, automation_id: r.run.automationId } });
      return { id };
    },
  }),

  defineCommand({
    name: "automation.run.cancel",
    summary: "Huỷ một lượt đang xếp hàng, đang chờ hoặc đang chạy (lượt đang chạy dừng sau bước hiện tại).",
    permission: PERM,
    aiAllowed: true,
    input: z.object({ id: Id }),
    output: z.object({ id: Id, status: z.literal("cancelled") }),
    http: { method: "POST", path: "/automation-runs/:id/cancel" },
    handler: async (ctx, i) => {
      const r = await loadRun(ctx, i.id);
      const u = await ctx.db.execute(sql`UPDATE automation_runs SET status = 'cancelled', reason = 'Đã huỷ bởi người dùng.', finished_at = now() WHERE /*scope:system*/ id = ${r.run.id}::uuid AND status IN ('queued', 'running', 'waiting') RETURNING id`);
      if (!u.rows.length) throw new AppError("conflict", "Lượt này đã kết thúc, không huỷ được.", { reason: "run_finished" });
      ctx.audit({ type: "automation_run", id: r.run.id, details: { automation_id: r.run.automationId } });
      return { id: r.run.id, status: "cancelled" as const };
    },
  }),

  defineCommand({
    name: "automation.run.dismiss",
    summary: "Đánh dấu một lượt lỗi là đã xử lý (hết hiện ở Cần xử lý).",
    permission: PERM,
    aiAllowed: true,
    input: z.object({ id: Id }),
    output: z.object({ id: Id, dismissed: z.literal(true) }),
    http: { method: "POST", path: "/automation-runs/:id/dismiss" },
    handler: async (ctx, i) => {
      const r = await loadRun(ctx, i.id);
      if (r.run.status !== "failed") throw new AppError("conflict", "Chỉ đánh dấu đã xử lý được lượt lỗi.", { reason: "run_not_failed" });
      await ctx.db.execute(sql`UPDATE automation_runs SET dismissed_at = coalesce(dismissed_at, now()), dismissed_by = ${ctx.actor.userId}::uuid WHERE /*scope:system*/ id = ${r.run.id}::uuid`);
      ctx.audit({ type: "automation_run", id: r.run.id, details: { automation_id: r.run.automationId } });
      return { id: r.run.id, dismissed: true as const };
    },
  }),

  defineQuery({
    name: "automation.attention.list",
    summary: "Cần xử lý: lượt lỗi chưa đánh dấu đã xử lý (90 ngày gần đây) và automation đang tạm dừng.",
    permission: PERM,
    aiAllowed: true,
    input: z.object({ limit: z.coerce.number().int().min(1).max(200).default(100) }),
    output: z.object({ runs: z.array(RunOut), paused: z.array(z.object({ id: Id, name: z.string(), kind: z.enum(["tree", "personal"]), paused_reason: z.string().nullable(), updated_at: z.string() })) }),
    http: { method: "GET", path: "/automation-attention" },
    handler: async (ctx, i) => {
      const w = await who(ctx);
      const failed = await ctx.db
        .select(runSelect)
        .from(automationRuns)
        .innerJoin(automations, eq(automations.id, automationRuns.automationId))
        .leftJoin(automationVersions, eq(automationVersions.id, automationRuns.versionId))
        .where(and(systemScope(), isNull(automations.deletedAt), visibleSql(w), eq(automationRuns.status, "failed"), isNull(automationRuns.dismissedAt), sql`${automationRuns.createdAt} > now() - interval '90 days'`))
        .orderBy(desc(automationRuns.createdAt), desc(automationRuns.id))
        .limit(i.limit);
      const paused = await ctx.db.select().from(automations).where(and(systemScope(), isNull(automations.deletedAt), visibleSql(w), eq(automations.status, "paused"))).orderBy(desc(automations.updatedAt)).limit(i.limit);
      return { runs: failed.map(runOut), paused: paused.map((a) => ({ id: a.id, name: a.name, kind: a.kind as "tree" | "personal", paused_reason: a.pausedReason, updated_at: iso(a.updatedAt)! })) };
    },
  }),

  defineCommand({
    name: "automation.automation.run_manual",
    summary: "Chạy tay một automation có trigger Chạy tay: trên các dòng đã chọn hoặc các dòng khớp bộ lọc (tối đa 1.000), mỗi dòng một lượt.",
    description: "Cần phiên bản đã phát hành và automation đang chạy. Bạn phải xem được các dòng; lượt chạy dùng quyền của automation. Không gửi `row_ids` và `filter` thì chạy một lượt không gắn dòng.",
    permission: PERM,
    aiAllowed: false,
    input: z.object({ id: Id, table_id: Id.optional(), row_ids: z.array(Id).max(MANUAL_MAX).optional(), filter: FilterSchema.optional() }),
    output: z.object({ runs: z.number().int(), run_ids: z.array(Id) }),
    http: { method: "POST", path: "/automations/:id/run", status: 201 },
    handler: async (ctx, i) => {
      const { row: a } = await load(ctx, i.id);
      if (a.status !== "active" || !a.publishedVersionId) throw new AppError("conflict", "Phát hành và bật automation trước khi chạy tay.", { reason: "automation_not_active" });
      const [v] = await ctx.db.select().from(automationVersions).where(and(systemScope(), eq(automationVersions.id, a.publishedVersionId))).limit(1);
      const flow = parseFlow(v?.flow);
      const tree = buildTree(flow);
      const node = tree.nodes.get(tree.triggerId)!;
      if (node.type !== "trigger.manual") throw new AppError("validation_error", "Automation này không có trigger Chạy tay.", { reason: "not_manual" });
      const tableId = ((nodeDef(node.type)!.config.parse(node.config) as { table_id?: string }).table_id) ?? i.table_id;
      let rowIds: (string | null)[] = [null];
      if (i.row_ids?.length || i.filter) {
        if (!tableId) throw new AppError("validation_error", "Chọn bảng để chạy trên dòng.", { reason: "table_required" });
        const acc = await loadTableAccess(ctx, tableId, "view");
        const schema = await TableSchema.load(ctx.db, acc);
        const found: string[] = [];
        let cursor: string | undefined;
        const filter = i.filter ?? { field: "_id", op: "in" as const, value: i.row_ids! };
        do {
          const page = await listRows(ctx.db, acc, schema, { filter, limit: 500, cursor, fields: "_id" });
          for (const r of page.items as unknown as { id: string }[]) found.push(r.id);
          cursor = page.nextCursor ?? undefined;
        } while (cursor && found.length <= MANUAL_MAX);
        if (found.length > MANUAL_MAX) throw new AppError("validation_error", `Bộ lọc khớp hơn ${MANUAL_MAX.toLocaleString("vi-VN")} dòng. Thu hẹp bộ lọc.`, { reason: "too_many_rows", limit: MANUAL_MAX });
        if (i.row_ids && !i.filter && found.length !== new Set(i.row_ids).size) throw new AppError("not_found", "Có dòng không tồn tại hoặc bạn không xem được.", { reason: "rows_not_visible" });
        rowIds = found;
      }
      const runIds: string[] = [];
      for (const rowId of rowIds) {
        const id = newId();
        const trigger: RunTrigger = { kind: "manual", node_id: node.id, ...(tableId ? { table_id: tableId } : {}), ...(rowId ? { row_id: rowId } : {}), by: ctx.actor.userId };
        const res = await ctx.db.insert(automationRuns).values({ id, automationId: a.id, versionId: a.publishedVersionId, triggerKey: `manual:${ctx.requestId}:${rowId ?? "-"}`, trigger, status: "queued", recordKey: rowId }).onConflictDoNothing().returning({ id: automationRuns.id });
        if (res.length) runIds.push(id);
      }
      ctx.audit({ type: "automation", id: a.id, details: { manual_runs: runIds.length } });
      return { runs: runIds.length, run_ids: runIds };
    },
  }),

  defineCommand({
    name: "automation.draft.test",
    summary: "Chạy thử bản nháp trên một dòng mẫu (hoặc nội dung mẫu cho webhook): chạy thật trong một giao dịch rồi huỷ hết, không ghi lượt chạy.",
    description: "Đọc, ghi, thông báo chạy thật để kiểm quyền và dữ liệu, rồi rollback. HTTP không gọi (trả đầu ra mẫu đã khai), Trì hoãn bỏ qua. `node_id`: chỉ chạy tới bước đó. Trả kết quả từng bước.",
    permission: PERM,
    aiAllowed: true,
    input: z.object({ id: Id, sample: z.object({ row_id: Id.optional(), payload: z.unknown().optional() }).default({}), node_id: z.string().max(32).optional() }),
    output: z.object({ status: z.enum(["succeeded", "failed", "skipped"]), reason: z.string().nullable(), rolled_back: z.literal(true), steps: z.array(z.object({ node_id: z.string(), type: z.string(), label: z.string(), iteration: z.number().int(), status: z.string(), input: z.unknown(), output: z.unknown(), error: z.unknown(), attempts: z.number().int(), started_at: z.string(), finished_at: z.string() })) }),
    http: { method: "POST", path: "/automations/:id/test" },
    handler: async (ctx, i) => {
      const { row: a } = await load(ctx, i.id);
      if (!runtimeExecutor) throw new Error("Bộ chạy automation chưa được gắn.");
      const parsed = parseFlowStructure(a.draft);
      if (!parsed.ok) throw new AppError("validation_error", parsed.issues[0]?.message ?? "Luồng không hợp lệ.", { reason: "flow_invalid", issues: parsed.issues });
      const tree = buildTree(parsed.flow);
      if (i.node_id && !tree.nodes.has(i.node_id)) throw new AppError("not_found", "Không có bước này trong luồng.");
      const node = tree.nodes.get(tree.triggerId)!;
      const kind = KIND_OF[node.type];
      const cfg = (nodeDef(node.type)?.config.safeParse(node.config).data ?? {}) as { table_id?: string };
      // A sample row stands for "the row that changed": a deleted-row trigger reads it as it is now.
      const trigger: RunTrigger = { kind: kind === "row.deleted" ? "row.updated" : (kind ?? "manual"), node_id: node.id, ...(cfg.table_id ? { table_id: cfg.table_id } : {}), ...(i.sample.row_id ? { row_id: i.sample.row_id } : {}), by: ctx.actor.userId };
      const run = { id: randomUUID(), chainDepth: 0, trigger };
      const base = { auto: a as AutomationRow, run, tree, mode: "test" as const };
      try {
        await ctx.outside.transaction(async (tx) => {
          const out = await runFlow({
            ...base, db: tx, until: i.node_id,
            deps: { executor: runtimeExecutor!.withDb(tx as unknown as Db), registry: registry(), logger: ctx.log, retryBaseMs: 1 },
            start: triggerStart(base, { row_id: i.sample.row_id, payload: i.sample.payload }),
          });
          throw new Rollback(out);
        });
      } catch (e) {
        if (e instanceof Rollback) {
          ctx.audit({ type: "automation", id: a.id, details: { test: true, status: e.result.status, steps: e.result.steps.length } });
          return { status: e.result.status === "waiting" ? ("succeeded" as const) : e.result.status, reason: e.result.reason, rolled_back: true as const, steps: e.result.steps };
        }
        throw e;
      }
      throw new Error("unreachable");
    },
  }),
];
