import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { AppError, FilterSchema, type Actor, type FilterNode } from "@soe/shared";
import type { Executor } from "@soe/db";
import { AccessContext, loadPrincipal } from "../../auth/access";
import { defineCommand, defineQuery } from "../../core/registry";
import { advFromInput, formatAdv, prepareAdv, type Prepared } from "./filters";
import type { Ctx } from "./tasks";
import { inboxPred, taskVisibleSql, viewerOf, viewerOfPrincipal, type Viewer } from "./visibility";

/**
 * The Inbox of one person: its display name and the EXTRA criteria (design module10 2.1, V1-S2). The Inbox is the fixed minimum (`inboxPred`) OR the extra
 * filter: the extra criteria only widen it, the minimum cannot be switched off. One place builds the whole condition: `inboxWhere`. The extra filter is the
 * advanced filter of Workhub (`prepareAdv`, the same translator as the saved views); it reads only tasks the person already sees.
 */
export const DEFAULT_INBOX_NAME = "Inbox";
const READ = "workspace:task:read" as const;
const WRITE = "workspace:task:write" as const;
const OPEN = sql`('todo', 'doing', 'review')`;

interface Prefs { name: string | null; filter: FilterNode | null; version: number }

async function loadPrefs(db: Executor, userId: string): Promise<Prefs> {
  const [r] = (await db.execute(sql`SELECT name, filter, version FROM ws_inbox_prefs /*scope:system*/ WHERE user_id = ${userId}::uuid`)).rows as unknown as (Prefs | undefined)[];
  return r ?? { name: null, filter: null, version: 0 };
}

/**
 * The extra criteria of `v` ready to be used as SQL, or null (none). A stored filter that no longer fits (a list it names was deleted) widens nothing:
 * the minimum still holds, and `workspace.inbox.get` reports `valid: false` so the person can fix it. Only that one error is turned into "no extra".
 */
export async function inboxExtra(ctx: Ctx, v: Viewer): Promise<Prepared | null> {
  const p = await loadPrefs(ctx.db, v.userId);
  if (!p.filter) return null;
  try {
    return await prepareAdv(ctx, v, p.filter);
  } catch (e) {
    if (e instanceof AppError && e.code === "invalid_filter") return null;
    throw e;
  }
}

/** The condition "this task is in the Inbox of `v`" over the alias `a`: the minimum, OR (open, and the extra filter). */
export function inboxWhere(v: Viewer, a: SQL, extra: Prepared | null, o: { all?: boolean } = {}): SQL {
  const min = inboxPred(v.userId, a);
  if (!extra) return min;
  return sql`(${min} OR (${a}.deleted_at IS NULL AND ${a}.status IN ${OPEN} AND ${extra.where(a, undefined, o)}))`;
}

/** Inbox counts of several people for the 08:00 digest (no request, so a context is made for each person who has extra criteria). */
export async function inboxCounts(db: Executor, ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const withExtra = new Set(((await db.execute(sql`SELECT user_id FROM ws_inbox_prefs /*scope:system*/ WHERE filter IS NOT NULL AND user_id = ANY(${`{${ids.join(",")}}`}::uuid[])`)).rows as { user_id: string }[]).map((r) => r.user_id));
  for (const id of ids) {
    let where: SQL = inboxPred(id, sql.raw("t"));
    if (withExtra.has(id)) {
      const principal = await loadPrincipal(db, id);
      if (principal) {
        const actor: Actor = { userId: id, via: "worker", connectionId: null, automationId: null, sessionId: null, scopes: [], ip: null, userAgent: "soe-worker" };
        const ctx = { db, actor, access: new AccessContext(actor, db, { get: async () => principal } as never) } as unknown as Ctx;
        const v = await viewerOfPrincipal(db, principal);
        const extra = await inboxExtra(ctx, v);
        // The extra tasks must be ones this person sees (the digest has no request to check it for us).
        if (extra) where = sql`(${where} OR (t.deleted_at IS NULL AND t.status IN ${OPEN} AND ${extra.where(sql.raw("t"))} AND t.id IN (${taskVisibleSql(v, { where: (a) => extra.where(a) })})))`;
      }
    }
    const [r] = (await db.execute(sql`SELECT count(*)::int AS n FROM ws_tasks t WHERE /*scope:system*/ ${where}`)).rows as { n: number }[];
    out.set(id, r?.n ?? 0);
  }
  return out;
}

const Out = z.object({
  name: z.string().describe("Tên hiển thị của Inbox (mặc định \"Inbox\")."),
  default_name: z.string(),
  filter: z.unknown().nullable().describe("Tiêu chí thêm, bộ lọc nâng cao dạng cây đã chuẩn hoá; null là không có."),
  filter_expr: z.string().nullable(),
  valid: z.boolean().describe("false: bộ lọc đã lưu không còn dùng được (ví dụ list nó nhắc tới đã bị xoá); khi đó nó chưa mở rộng Inbox, sửa hoặc xoá nó."),
  version: z.number().int(),
});

async function outOf(ctx: Ctx, v: Viewer, p: Prefs): Promise<z.infer<typeof Out>> {
  let valid = true;
  let expr: string | null = null;
  if (p.filter) {
    try {
      await prepareAdv(ctx, v, p.filter);
      expr = await formatAdv(ctx, v, p.filter);
    } catch (e) {
      if (!(e instanceof AppError && e.code === "invalid_filter")) throw e;
      valid = false;
    }
  }
  return { name: p.name ?? DEFAULT_INBOX_NAME, default_name: DEFAULT_INBOX_NAME, filter: p.filter ?? null, filter_expr: expr, valid, version: p.version };
}

export const inboxPrefsOperations = [
  defineQuery({
    name: "workspace.inbox.get",
    summary: "Inbox của tôi: tên hiển thị và tiêu chí thêm.",
    description: "Inbox luôn gồm tiêu chí tối thiểu (việc mở thiếu nơi chứa, ưu tiên, thời hạn hoặc người nhận) và, nếu có, tiêu chí thêm: tiêu chí thêm chỉ mở rộng. Riêng từng người.",
    permission: READ,
    aiAllowed: true,
    input: z.object({}),
    output: Out,
    http: { method: "GET", path: "/workspace/inbox/prefs" },
    handler: async (ctx) => {
      const v = await viewerOf(ctx);
      if (!v.member) throw new AppError("forbidden", "Bạn không dùng được Workhub.");
      return outOf(ctx, v, await loadPrefs(ctx.db, v.userId));
    },
  }),
  defineCommand({
    name: "workspace.inbox.set",
    summary: "Đổi tên Inbox và/hoặc tiêu chí thêm của tôi. Chỉ gửi trường cần đổi; `name` null (hoặc rỗng) về tên mặc định, `filter` null xoá tiêu chí thêm.",
    description: "`filter` (cây) hoặc `filter_expr` (biểu thức) cùng cú pháp bộ lọc nâng cao của Workhub, kiểm và lưu dạng chuẩn hoá; sai thì `invalid_filter` kèm vị trí. Tiêu chí thêm chỉ mở rộng Inbox, không bỏ được tiêu chí tối thiểu. Tên tối đa 40 ký tự.",
    permission: WRITE,
    aiAllowed: false,
    audit: "none",
    input: z.object({ name: z.string().max(200).nullish(), filter: FilterSchema.nullish().describe("Tiêu chí thêm: bộ lọc nâng cao dạng cây (và/hoặc, một cấp nhóm)."), filter_expr: z.string().max(2000).optional(), version: z.number().int().optional() }),
    output: Out,
    http: { method: "PUT", path: "/workspace/inbox/prefs" },
    handler: async (ctx, i) => {
      const v = await viewerOf(ctx);
      if (!v.member) throw new AppError("forbidden", "Bạn không dùng được Workhub.");
      const cur = await loadPrefs(ctx.db, v.userId);
      if (i.version !== undefined && cur.version !== 0 && i.version !== cur.version) throw new AppError("conflict", "Inbox đã được sửa ở nơi khác. Tải lại rồi sửa tiếp.");
      let name = cur.name;
      if (i.name !== undefined) {
        const t = i.name === null ? "" : i.name.normalize("NFC").replace(/\s+/g, " ").trim();
        if (t.length > 40) throw new AppError("validation_error", "Tên Inbox tối đa 40 ký tự.", { reason: "name_too_long" });
        name = t === "" || t === DEFAULT_INBOX_NAME ? null : t;
      }
      let filter = cur.filter;
      if (i.filter === null) filter = null;
      else if (i.filter !== undefined || i.filter_expr !== undefined) {
        const p = await advFromInput(ctx, v, { adv: i.filter ?? undefined, adv_expr: i.filter_expr });
        filter = p ? p.tree : null;
      }
      await ctx.db.execute(sql`INSERT INTO ws_inbox_prefs (user_id, name, filter) /*scope:system*/ VALUES (${v.userId}::uuid, ${name}, ${filter ? JSON.stringify(filter) : null}::jsonb)
        ON CONFLICT (user_id) DO UPDATE SET name = EXCLUDED.name, filter = EXCLUDED.filter, version = ws_inbox_prefs.version + 1, updated_at = now()`);
      return outOf(ctx, v, await loadPrefs(ctx.db, v.userId));
    },
  }),
];
