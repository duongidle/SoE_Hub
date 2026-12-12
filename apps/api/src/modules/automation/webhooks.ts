import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, type Flow } from "@soe/shared";
import { automationWebhooks, newId, type Db, type Executor } from "@soe/db";
import { systemScope } from "../../auth/access";
import { decrypt, encrypt, randomToken, safeEqual } from "../../auth/crypto";
import { defineCommand, defineQuery } from "../../core/registry";
import type { Config } from "../../config";
import type { ListOutput } from "../../core/types";
import { load } from "./access";
import { getPath } from "./expressions";
import { nodeDef } from "./node-catalog";
import { signatureMatches } from "./signature";
import type { RunTrigger } from "./run-model";

/**
 * Incoming webhooks (design module13 7). Each `trigger.webhook` node of a published flow has a row of `automation_webhooks`: a random path `/hooks/<code>` and a secret
 * (kept encrypted: a signature needs the value, so it is not a hash). The secret is shown once, when the flow is published or when it is rotated. The route is outside `/api` and has
 * no session: the secret (header `X-SoE-Secret`) or the HMAC signature (`X-SoE-Signature`, see `signature.ts`) is the only credential.
 */
const PERM = "automation:automation:use" as const;
const Id = z.uuid();
const WEBHOOK_BODY_MAX = 1024 * 1024;
const WEBHOOK_PER_MINUTE = 60;
const SYNC_WAIT_MS = 10_000;
const iso = (d: Date | string | null): string | null => (d ? new Date(d).toISOString() : null);
const hookPath = (code: string): string => `/hooks/${code}`;
const newSecret = (): string => `whsec_${randomToken(24)}`;

export interface CreatedWebhook {
  node_id: string;
  path: string;
  secret: string;
}

/** At publish: every webhook trigger node gets its address and secret once; a node that has them keeps them. Returns the ones just made (their secrets are shown now, not again). */
export async function ensureWebhooks(db: Executor, secretKey: string, automationId: string, flow: Flow): Promise<CreatedWebhook[]> {
  const made: CreatedWebhook[] = [];
  for (const n of flow.nodes) {
    if (n.type !== "trigger.webhook") continue;
    const code = randomToken(18);
    const secret = newSecret();
    const res = await db
      .insert(automationWebhooks)
      .values({ id: newId(), automationId, nodeId: n.id, pathCode: code, secretEnc: encrypt(secretKey, secret) })
      .onConflictDoNothing()
      .returning({ id: automationWebhooks.id });
    if (res.length) made.push({ node_id: n.id, path: hookPath(code), secret });
  }
  return made;
}

export const WebhookOut = z.object({ node_id: z.string(), label: z.string(), path: z.string(), url: z.string(), created_at: z.string() });

export const automationWebhookOperations = (config: Config) => [
  defineQuery({
    name: "automation.webhook.list",
    summary: "Địa chỉ webhook của một automation (mỗi bước Webhook vào một địa chỉ). Không trả secret.",
    description: "Địa chỉ chỉ có sau khi phát hành. Secret chỉ hiện một lần lúc phát hành hoặc lúc đổi secret.",
    permission: PERM,
    aiAllowed: true,
    list: true,
    input: z.object({ automation_id: Id }),
    output: WebhookOut,
    http: { method: "GET", path: "/automations/:automation_id/webhooks" },
    handler: async (ctx, i): Promise<ListOutput> => {
      const { row } = await load(ctx, i.automation_id);
      const flow = (row.draft as Flow | null) ?? { nodes: [], edges: [] };
      const rows = await ctx.db.select().from(automationWebhooks).where(and(systemScope(), eq(automationWebhooks.automationId, row.id)));
      const items = rows.map((w) => ({ node_id: w.nodeId, label: flow.nodes.find((n) => n.id === w.nodeId)?.label ?? w.nodeId, path: hookPath(w.pathCode), url: `${config.PUBLIC_URL.replace(/\/$/, "")}${hookPath(w.pathCode)}`, created_at: iso(w.createdAt)! }));
      return { items, nextCursor: null, total: items.length };
    },
  }),

  defineCommand({
    name: "automation.webhook.rotate_secret",
    summary: "Đổi secret của một webhook. Secret mới chỉ hiện một lần; hệ thống ngoài phải đổi theo.",
    permission: PERM,
    aiAllowed: false,
    input: z.object({ automation_id: Id, node_id: z.string().min(1).max(32) }),
    output: z.object({ node_id: z.string(), path: z.string(), secret: z.string() }),
    http: { method: "POST", path: "/automations/:automation_id/webhooks/:node_id/rotate-secret" },
    handler: async (ctx, i) => {
      const { row } = await load(ctx, i.automation_id);
      const secret = newSecret();
      const res = await ctx.db
        .update(automationWebhooks)
        .set({ secretEnc: encrypt(config.AUTH_SECRET, secret) })
        .where(and(systemScope(), eq(automationWebhooks.automationId, row.id), eq(automationWebhooks.nodeId, i.node_id)))
        .returning({ pathCode: automationWebhooks.pathCode });
      if (!res[0]) throw new AppError("not_found", "Chưa có webhook này. Phát hành automation trước để có địa chỉ.");
      ctx.audit({ type: "automation", id: row.id, details: { name: row.name, webhook_node: i.node_id, action: "rotate_secret" } });
      return { node_id: i.node_id, path: hookPath(res[0].pathCode), secret };
    },
  }),
];

// ---- the route -----------------------------------------------------------------------------------------------------------------------------

/** Headers kept in the trigger of a run (what a sender adds, not the credentials). */
const DROP_HEADERS = new Set(["authorization", "cookie", "x-soe-secret", "x-soe-signature", "x-soe-timestamp", "host", "content-length", "connection"]);
const headerOf = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);
const DONE = new Set(["succeeded", "failed", "skipped", "cancelled"]);

interface HookRow {
  automation_id: string;
  node_id: string;
  secret_enc: string;
  status: string;
  version_id: string | null;
  flow: Flow | null;
  [k: string]: unknown;
}

export async function registerHookRoutes(app: FastifyInstance, deps: { config: Config; db: Db }): Promise<void> {
  const { config, db } = deps;
  await app.register(async (scope) => {
    // The body stays raw (the signature covers the bytes) and is parsed here, once checked.
    scope.addContentTypeParser("application/json", { parseAs: "buffer", bodyLimit: WEBHOOK_BODY_MAX }, (_req, body, done) => done(null, body));
    scope.post<{ Params: { code: string } }>(
      "/hooks/:code",
      { config: { rateLimit: { max: WEBHOOK_PER_MINUTE, timeWindow: "1 minute", keyGenerator: (req: { params?: unknown }) => `hook:${(req.params as { code?: string } | undefined)?.code ?? ""}` } } },
      async (req, reply) => {
        const [hook] = (await db.execute(sql`SELECT w.automation_id, w.node_id, w.secret_enc, a.status, a.published_version_id AS version_id, v.flow
          FROM automation_webhooks w JOIN automations a ON a.id = w.automation_id LEFT JOIN automation_versions v ON v.id = a.published_version_id
          WHERE /*scope:system*/ w.path_code = ${req.params.code} AND a.deleted_at IS NULL`)).rows as HookRow[];
        if (!hook) throw new AppError("not_found", "Không có webhook này.");
        if (req.body !== undefined && !String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) throw new AppError("unsupported_media_type", "Webhook chỉ nhận body application/json.");
        const raw = (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
        const secret = decrypt(config.AUTH_SECRET, hook.secret_enc);
        const given = headerOf(req.headers["x-soe-secret"]);
        const sig = headerOf(req.headers["x-soe-signature"]);
        const ok = given !== undefined ? safeEqual(given, secret) : sig !== undefined ? signatureMatches(secret, raw, sig, headerOf(req.headers["x-soe-timestamp"])) : false;
        if (!ok) throw new AppError("unauthenticated", "Sai secret hoặc chữ ký của webhook.");
        if (hook.status !== "active" || !hook.version_id || !hook.flow) throw new AppError("conflict", "Automation này đang không chạy.", { reason: "automation_not_active" });
        const node = hook.flow.nodes.find((n) => n.id === hook.node_id);
        if (!node || node.type !== "trigger.webhook") throw new AppError("conflict", "Phiên bản đang chạy không còn bước Webhook vào này.", { reason: "webhook_not_in_flow" });
        const cfg = (nodeDef(node.type)!.config.safeParse(node.config).data ?? {}) as { sync?: boolean; idempotency_field?: string };

        let body: unknown = null;
        if (raw.length > 0) {
          try {
            body = JSON.parse(raw.toString("utf8"));
          } catch {
            throw new AppError("validation_error", "Nội dung gửi tới không phải JSON.");
          }
        }
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(req.headers)) if (!DROP_HEADERS.has(k) && v !== undefined) headers[k] = Array.isArray(v) ? v.join(", ") : v;

        // The same key never makes a second run: the header, or the field the owner chose in the body.
        const idHeader = headerOf(req.headers["idempotency-key"]);
        const field = cfg.idempotency_field ? getPath(body, cfg.idempotency_field) : undefined;
        const triggerKey = idHeader && /^[\x20-\x7E]{8,200}$/.test(idHeader) ? `webhook:key:${idHeader}` : field !== undefined && field !== null && typeof field !== "object" ? `webhook:field:${String(field).slice(0, 200)}` : `webhook:${randomUUID()}`;
        const trigger: RunTrigger = { kind: "webhook", node_id: node.id, body, headers };
        const id = newId();
        const made = await db.execute(sql`INSERT INTO automation_runs (id, automation_id, version_id, trigger_key, trigger, status, chain_depth, record_key)
          VALUES (${id}::uuid, ${hook.automation_id}::uuid, ${hook.version_id}::uuid, ${triggerKey}, ${JSON.stringify(trigger)}::jsonb, 'queued', 0, NULL)
          ON CONFLICT (automation_id, trigger_key) DO NOTHING RETURNING id`);
        if (made.rows.length === 0) {
          const [old] = (await db.execute(sql`SELECT id FROM automation_runs WHERE /*scope:system*/ automation_id = ${hook.automation_id}::uuid AND trigger_key = ${triggerKey}`)).rows as { id: string }[];
          return reply.code(202).send({ run_id: old?.id ?? id, duplicate: true });
        }
        if (!cfg.sync) return reply.code(202).send({ run_id: id });

        // Synchronous: wait for the run (up to 10 s) and answer with what the "Trả lời webhook" step set.
        const until = Date.now() + SYNC_WAIT_MS;
        for (let wait = 40; Date.now() < until; wait = Math.min(wait * 1.5, 250)) {
          const [r] = (await db.execute(sql`SELECT status, reason FROM automation_runs WHERE /*scope:system*/ id = ${id}::uuid`)).rows as { status: string; reason: string | null }[];
          if (r && DONE.has(r.status)) {
            if (r.status === "failed") return reply.code(500).send({ run_id: id, status: "failed" });
            const responders = hook.flow.nodes.filter((n) => n.type === "webhook.respond").map((n) => n.id);
            const [step] = responders.length
              ? ((await db.execute(sql`SELECT output FROM automation_run_steps WHERE /*scope:system*/ run_id = ${id}::uuid AND node_id = ANY(${`{${responders.join(",")}}`}::text[]) AND status = 'succeeded' ORDER BY started_at DESC LIMIT 1`)).rows as { output: { status?: number; body?: unknown } | null }[])
              : [];
            if (step?.output) {
              const status = Number(step.output.status ?? 200);
              reply.code(status >= 100 && status <= 599 ? status : 200);
              return typeof step.output.body === "string" ? reply.type("text/plain; charset=utf-8").send(step.output.body) : reply.send(step.output.body ?? null);
            }
            return reply.code(200).send({ run_id: id, status: r.status });
          }
          await new Promise((res) => setTimeout(res, wait));
        }
        return reply.code(202).send({ run_id: id });
      },
    );
  });
}
