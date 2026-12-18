import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { newId, type Executor } from "@soe/db";
import { defineCommand, defineQuery } from "../../core/registry";
import { canReadLive, liveFilter, loadPost, viewerOf } from "../publish/engine";
import { readingOf } from "../publish/reading";
import type { Viewer } from "../publish/types";
import { articleKind } from "./kind";

/**
 * Reading paths of Knowledge (R17). A path = ordered stages of ordered article ids (`reading_paths.stages`), shown to the people its audience
 * names. Progress is per person: a row of `post_reads` when the reader presses "Đã đọc" (opening an article never marks it). Only articles the viewer
 * can read count, so a path never leaks a title and the totals match what the person can open. One place computes position and progress
 * (`pathView`, `positionOf`); the home page, the reading page and MCP read it.
 */
type Raw = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const Id = z.uuid();
export const PATH_ROLES = ["admin", "manager", "leader", "user", "guest"] as const;
const STAGES_MAX = 10;
const PER_STAGE_MAX = 30;
const TOTAL_MAX = 100;

interface StageDef { name: string; article_ids: string[] }
interface PathDef { id: string; name: string; description: string; audience_kind: string; audience_roles: string[]; audience_trees: string[]; stages: StageDef[]; enabled: boolean; position: number }
interface Item { id: string; title: string; minutes: number; read: boolean }

/** Enabled paths whose audience includes the viewer, in the order they are offered. */
async function pathsFor(db: Executor, v: Viewer): Promise<PathDef[]> {
  const r = await db.execute(sql`SELECT id, name, description, audience_kind, audience_roles, audience_trees, stages, enabled, position FROM reading_paths
    WHERE /*scope:system*/ deleted_at IS NULL AND enabled AND (audience_kind = 'all'
      OR (audience_kind = 'role' AND audience_roles && ${`{${v.roles.join(",")}}`}::text[])
      OR (audience_kind = 'team' AND EXISTS (SELECT 1 FROM org_memberships m WHERE m.user_id = ${v.userId}::uuid AND m.valid_to IS NULL AND m.manager_id = ANY(reading_paths.audience_trees))))
    ORDER BY position, created_at, id`);
  return r.rows as unknown as PathDef[];
}

/** The articles of these ids the viewer can read now (title, minutes), and which of them the viewer has marked read. */
async function itemsOf(db: Executor, v: Viewer, ids: string[]): Promise<Map<string, Item>> {
  const out = new Map<string, Item>();
  if (!ids.length) return out;
  const arr = `{${[...new Set(ids)].join(",")}}`;
  const live = await db.execute(sql`SELECT p.id, p.live_title, p.live_text FROM posts p WHERE /*scope:system*/ ${liveFilter(v, articleKind)} AND p.id = ANY(${arr}::uuid[])`);
  const reads = new Set(((await db.execute(sql`SELECT post_id FROM post_reads WHERE /*scope:system*/ user_id = ${v.userId}::uuid AND post_id = ANY(${arr}::uuid[])`)).rows as { post_id: string }[]).map((x) => x.post_id));
  for (const x of live.rows as { id: string; live_title: string; live_text: string | null }[]) out.set(x.id, { id: x.id, title: x.live_title, minutes: readingOf(x.live_text).minutes, read: reads.has(x.id) });
  return out;
}

export interface PathView {
  id: string;
  name: string;
  description: string;
  total: number;
  read: number;
  done: boolean;
  /** Index (in `stages`) of the stage being read: the first one not finished; null when everything is read. */
  current_stage: number | null;
  stages: { index: number; name: string; total: number; read: number; state: "done" | "reading" | "todo"; articles: Item[] }[];
  /** First unread article in path order. */
  next: { id: string; title: string; stage: string } | null;
}

/** One path as the viewer sees it. Stages with nothing readable are left out. */
function pathView(p: PathDef, items: Map<string, Item>): PathView {
  const stages = (p.stages ?? [])
    .map((s) => ({ name: s.name, articles: s.article_ids.map((id) => items.get(id)).filter((x): x is Item => !!x) }))
    .filter((s) => s.articles.length)
    .map((s, index) => ({ index, name: s.name, articles: s.articles, total: s.articles.length, read: s.articles.filter((a) => a.read).length }));
  const cur = stages.findIndex((s) => s.read < s.total);
  const total = stages.reduce((n, s) => n + s.total, 0);
  const read = stages.reduce((n, s) => n + s.read, 0);
  const nextStage = cur >= 0 ? stages[cur]! : null;
  const nextArticle = nextStage?.articles.find((a) => !a.read) ?? null;
  return {
    id: p.id, name: p.name, description: p.description, total, read, done: total > 0 && read === total, current_stage: cur >= 0 ? cur : null,
    stages: stages.map((s, i) => ({ ...s, state: s.read === s.total ? "done" : i === cur ? "reading" : "todo" })),
    next: nextStage && nextArticle ? { id: nextArticle.id, title: nextArticle.title, stage: nextStage.name } : null,
  };
}

async function viewsFor(db: Executor, v: Viewer): Promise<PathView[]> {
  const paths = await pathsFor(db, v);
  const items = await itemsOf(db, v, paths.flatMap((p) => (p.stages ?? []).flatMap((s) => s.article_ids)));
  return paths.map((p) => pathView(p, items)).filter((x) => x.total > 0);
}

export interface PathPosition {
  path_id: string;
  name: string;
  /** 1-based place of the article among the readable articles of the path. */
  position: number;
  total: number;
  read: number;
  stage: string;
  article_read: boolean;
  /** The article after this one in path order (readable), whether read or not. */
  next: { id: string; title: string } | null;
  /** The path is fully read. */
  done: boolean;
}

/** Where an article sits in the first path of the viewer that holds it (readable articles only); null when none does. */
export async function positionOf(db: Executor, v: Viewer, articleId: string): Promise<PathPosition | null> {
  for (const view of await viewsFor(db, v)) {
    const flat = view.stages.flatMap((s) => s.articles.map((a) => ({ ...a, stage: s.name })));
    const i = flat.findIndex((a) => a.id === articleId);
    if (i < 0) continue;
    const nx = flat[i + 1];
    return { path_id: view.id, name: view.name, position: i + 1, total: view.total, read: view.read, stage: flat[i]!.stage, article_read: flat[i]!.read, next: nx ? { id: nx.id, title: nx.title } : null, done: view.done };
  }
  return null;
}

/** The viewer's path to show: the first one (by position) that still has an unread article. */
export async function myPath(db: Executor, v: Viewer): Promise<PathView | null> {
  return (await viewsFor(db, v)).find((x) => !x.done) ?? null;
}

async function readableLive(ctx: Parameters<typeof viewerOf>[0], id: string) {
  const v = await viewerOf(ctx);
  const post = await loadPost(ctx.db, id);
  if (post.kind !== articleKind.kind || !post.publishedVersion || post.archivedAt || !canReadLive(v, articleKind, post.liveFacets)) throw new AppError("not_found", "Không tìm thấy bài.");
  return { v, post };
}
export { readableLive };

const Audience = z.strictObject({ kind: z.enum(["all", "role", "team"]), roles: z.array(z.enum(PATH_ROLES)).max(5).optional(), tree_ids: z.array(Id).max(50).optional() });
const StageIn = z.strictObject({ name: z.string().min(1).max(60), article_ids: z.array(Id).max(PER_STAGE_MAX) });

async function checkPathInput(db: Executor, stages: z.infer<typeof StageIn>[] | undefined, audience: z.infer<typeof Audience> | undefined) {
  if (stages) {
    const all = stages.flatMap((s) => s.article_ids);
    if (new Set(all).size !== all.length) throw new AppError("validation_error", "Một bài chỉ xuất hiện một lần trong lộ trình.", { reason: "duplicate_article" });
    if (all.length > TOTAL_MAX) throw new AppError("validation_error", `Lộ trình tối đa ${TOTAL_MAX} bài.`, { reason: "too_many_articles" });
    if (all.length) {
      const r = await db.execute(sql`SELECT id FROM posts WHERE /*scope:system*/ kind = 'article' AND deleted_at IS NULL AND id = ANY(${`{${all.join(",")}}`}::uuid[])`);
      const ok = new Set((r.rows as { id: string }[]).map((x) => x.id));
      const bad = all.filter((x) => !ok.has(x));
      if (bad.length) throw new AppError("validation_error", "Có bài không tồn tại trong lộ trình.", { reason: "article_not_found", ids: bad });
    }
  }
  if (audience?.kind === "role" && !audience.roles?.length) throw new AppError("validation_error", "Chọn ít nhất một vai trò.", { reason: "audience_roles_required" });
  if (audience?.kind === "team") {
    const ids = audience.tree_ids ?? [];
    if (!ids.length) throw new AppError("validation_error", "Chọn ít nhất một team.", { reason: "audience_trees_required" });
    const r = await db.execute(sql`SELECT id FROM users WHERE /*scope:system*/ id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND 'manager' = ANY(roles)`);
    if (r.rows.length !== new Set(ids).size) throw new AppError("validation_error", "Team phải là cây của một Manager.", { reason: "audience_tree_invalid" });
  }
}

/** A path with its articles' titles, for the manager screen. `live` = the article can be read today. */
async function adminView(db: Executor, rows: Raw[]) {
  const ids = [...new Set(rows.flatMap((p) => ((p.stages ?? []) as StageDef[]).flatMap((s) => s.article_ids)))];
  const info = new Map<string, { title: string | null; live: boolean }>();
  if (ids.length) {
    const r = await db.execute(sql`SELECT p.id, COALESCE(p.live_title, (SELECT v.title FROM post_versions v WHERE v.post_id = p.id ORDER BY v.version DESC LIMIT 1)) AS live_title, (p.status = 'published' AND p.archived_at IS NULL) AS live FROM posts p WHERE /*scope:system*/ p.id = ANY(${`{${ids.join(",")}}`}::uuid[])`);
    for (const x of r.rows as { id: string; live_title: string | null; live: boolean }[]) info.set(x.id, { title: x.live_title, live: !!x.live });
  }
  return rows.map((p) => ({
    id: p.id, name: p.name, description: p.description, enabled: p.enabled, position: p.position, version: p.version,
    audience: { kind: p.audience_kind, roles: p.audience_roles ?? [], tree_ids: p.audience_trees ?? [] },
    stages: ((p.stages ?? []) as StageDef[]).map((s) => ({ name: s.name, articles: s.article_ids.map((id) => ({ id, title: info.get(id)?.title ?? null, live: info.get(id)?.live ?? false })) })),
  }));
}

/** Admin and the people who review Knowledge manage paths. Admin holds no review right, so the registry only asks for the read right and this decides. */
async function requireManage(ctx: Parameters<typeof viewerOf>[0]): Promise<Viewer> {
  const v = await viewerOf(ctx);
  if (!v.roles.includes("admin") && !v.permissions.has(articleKind.perms.review)) throw new AppError("forbidden", "Chỉ Admin và người duyệt Knowledge quản lý lộ trình đọc.");
  return v;
}

export function pathOperations() {
  return [
    defineQuery({
      name: "knowledge.path.mine",
      summary: "Lộ trình đọc của tôi: lộ trình đầu tiên khớp tôi mà còn bài chưa đọc (chặng, số bài, trạng thái từng chặng, bài tiếp theo, đã đọc/tổng). Null nếu không có.",
      description: "Chỉ tính các bài tôi đọc được. `stages[].state`: done (đã đọc hết), reading (chặng đang đọc: chặng đầu tiên chưa xong), todo. `next` = bài chưa đọc đầu tiên theo thứ tự lộ trình. Đánh dấu đã đọc bằng `knowledge.article.mark_read`.",
      permission: "knowledge:article:read",
      aiAllowed: true,
      input: z.object({}),
      http: { method: "GET", path: "/knowledge/paths/mine" },
      handler: async (ctx) => ({ path: await myPath(ctx.db, await viewerOf(ctx)) }),
    }),
    defineCommand({
      name: "knowledge.article.mark_read",
      summary: "Đánh dấu đã đọc (hoặc bỏ đánh dấu, read=false) một bài đang xuất bản. Trả vị trí bài trong lộ trình của tôi sau khi đổi.",
      description: "Chỉ gọi khi người đọc bấm \"Đã đọc\"; mở bài không tự đánh dấu. Trả `path` giống `knowledge.article.get` (null nếu bài không thuộc lộ trình nào của tôi) và `my_path` = lộ trình đang đọc (như `knowledge.path.mine`) để biết bài tiếp theo.",
      permission: "knowledge:article:read",
      aiAllowed: true,
      audit: "none",
      input: z.object({ id: Id, read: z.boolean().default(true) }),
      http: { method: "POST", path: "/knowledge/articles/:id/read" },
      handler: async (ctx, i) => {
        const { v, post } = await readableLive(ctx, i.id);
        if (i.read) await ctx.db.execute(sql`INSERT INTO post_reads (post_id, user_id) /*scope:system*/ VALUES (${post.id}::uuid, ${v.userId}::uuid) ON CONFLICT DO NOTHING`);
        else await ctx.db.execute(sql`DELETE FROM post_reads /*scope:system*/ WHERE post_id = ${post.id}::uuid AND user_id = ${v.userId}::uuid`);
        return { id: post.id, read: i.read, path: await positionOf(ctx.db, v, post.id), my_path: await myPath(ctx.db, v) };
      },
    }),
    defineQuery({
      name: "knowledge.path.list",
      summary: "Mọi lộ trình đọc (cả đã tắt) để quản lý: tên, đối tượng, các chặng kèm tên bài. Admin và người duyệt Knowledge.",
      permission: "knowledge:article:read",
      aiAllowed: true,
      input: z.object({}),
      http: { method: "GET", path: "/knowledge/paths" },
      handler: async (ctx) => {
        await requireManage(ctx);
        const r = await ctx.db.execute(sql`SELECT * FROM reading_paths WHERE /*scope:system*/ deleted_at IS NULL ORDER BY position, created_at, id`);
        return { items: await adminView(ctx.db, r.rows as Raw[]) };
      },
    }),
    defineCommand({
      name: "knowledge.path.save",
      summary: "Tạo lộ trình đọc, hoặc sửa một lộ trình (gửi id, chỉ trường cần đổi). Admin và người duyệt Knowledge.",
      description: "`audience`: {kind: all} mọi người; {kind: role, roles} theo vai trò; {kind: team, tree_ids} theo cây của Manager. `stages`: [{name, article_ids}] theo thứ tự, mỗi bài một lần trong cả lộ trình, tối đa 10 chặng, 30 bài mỗi chặng, 100 bài. Khi sửa, `stages` thay cả danh sách chặng. `position` nhỏ hơn thì được đề nghị trước. `version` (tuỳ chọn, khi sửa): số phiên bản đang xem; lệch thì lỗi conflict, không ghi đè.",
      permission: "knowledge:article:read",
      aiAllowed: true,
      input: z.strictObject({
        id: Id.optional(), name: z.string().min(1).max(80).optional(), description: z.string().max(300).optional(), audience: Audience.optional(),
        stages: z.array(StageIn).min(1).max(STAGES_MAX).optional(), enabled: z.boolean().optional(), position: z.number().int().min(0).max(10000).optional(),
        version: z.number().int().min(1).optional(),
      }),
      http: { method: "POST", path: "/knowledge/paths" },
      handler: async (ctx, i) => {
        const me = (await requireManage(ctx)).userId;
        await checkPathInput(ctx.db, i.stages, i.audience);
        const aud = i.audience;
        if (!i.id) {
          if (!i.name || !i.stages) throw new AppError("validation_error", "Lộ trình mới cần tên và các chặng.", { reason: "name_stages_required" });
          const id = newId();
          await ctx.db.execute(sql`INSERT INTO reading_paths (id, name, description, audience_kind, audience_roles, audience_trees, stages, enabled, position, created_by, updated_by)
            VALUES (${id}::uuid, ${i.name.trim()}, ${(i.description ?? "").trim()}, ${aud?.kind ?? "all"}, ${`{${(aud?.kind === "role" ? aud.roles! : []).join(",")}}`}::text[], ${`{${(aud?.kind === "team" ? aud.tree_ids! : []).join(",")}}`}::uuid[],
              ${JSON.stringify(i.stages)}::jsonb, ${i.enabled ?? true}, ${i.position ?? 0}, ${me}::uuid, ${me}::uuid)`);
          ctx.audit({ type: "reading_path", id, details: { action: "create" } });
          return (await adminView(ctx.db, (await ctx.db.execute(sql`SELECT * FROM reading_paths WHERE /*scope:system*/ id = ${id}::uuid`)).rows as Raw[]))[0];
        }
        const cur = (await ctx.db.execute(sql`SELECT id, version FROM reading_paths WHERE /*scope:system*/ id = ${i.id}::uuid AND deleted_at IS NULL FOR UPDATE`)).rows[0] as { version: number } | undefined;
        if (!cur) throw new AppError("not_found", "Không tìm thấy lộ trình.");
        if (i.version !== undefined && i.version !== cur.version) throw new AppError("conflict", "Lộ trình vừa được người khác sửa. Tải lại rồi sửa tiếp.", { reason: "version_mismatch", current_version: cur.version });
        const set: ReturnType<typeof sql>[] = [sql`updated_at = now()`, sql`updated_by = ${me}::uuid`, sql`version = version + 1`];
        if (i.name !== undefined) set.push(sql`name = ${i.name.trim()}`);
        if (i.description !== undefined) set.push(sql`description = ${i.description.trim()}`);
        if (aud) set.push(sql`audience_kind = ${aud.kind}`, sql`audience_roles = ${`{${(aud.kind === "role" ? aud.roles! : []).join(",")}}`}::text[]`, sql`audience_trees = ${`{${(aud.kind === "team" ? aud.tree_ids! : []).join(",")}}`}::uuid[]`);
        if (i.stages) set.push(sql`stages = ${JSON.stringify(i.stages)}::jsonb`);
        if (i.enabled !== undefined) set.push(sql`enabled = ${i.enabled}`);
        if (i.position !== undefined) set.push(sql`position = ${i.position}`);
        await ctx.db.execute(sql`UPDATE reading_paths SET ${sql.join(set, sql`, `)} WHERE /*scope:system*/ id = ${i.id}::uuid`);
        ctx.audit({ type: "reading_path", id: i.id, details: { action: "save" } });
        return (await adminView(ctx.db, (await ctx.db.execute(sql`SELECT * FROM reading_paths WHERE /*scope:system*/ id = ${i.id}::uuid`)).rows as Raw[]))[0];
      },
    }),
    defineCommand({
      name: "knowledge.path.reorder",
      summary: "Đổi thứ tự các lộ trình đọc: gửi danh sách id theo thứ tự mới; `position` của từng lộ trình thành vị trí trong danh sách (một lần ghi). Admin và người duyệt Knowledge.",
      permission: "knowledge:article:read",
      aiAllowed: false,
      input: z.strictObject({ ids: z.array(Id).min(1).max(200) }),
      http: { method: "POST", path: "/knowledge/paths/reorder" },
      handler: async (ctx, i) => {
        await requireManage(ctx);
        if (new Set(i.ids).size !== i.ids.length) throw new AppError("validation_error", "Một lộ trình chỉ xuất hiện một lần.", { reason: "duplicate_id" });
        await ctx.db.execute(sql`UPDATE reading_paths t SET position = v.ord - 1, updated_at = now(), updated_by = ${ctx.actor.userId}::uuid FROM unnest(${`{${i.ids.join(",")}}`}::uuid[]) WITH ORDINALITY AS v(id, ord) WHERE /*scope:system*/ t.id = v.id AND t.deleted_at IS NULL`);
        ctx.audit({ type: "reading_path", id: i.ids[0]!, details: { action: "reorder", count: i.ids.length } });
        return { ids: i.ids };
      },
    }),
    defineCommand({
      name: "knowledge.path.delete",
      summary: "Xoá một lộ trình đọc (người đọc không còn thấy; dấu đã đọc của bài giữ nguyên).",
      permission: "knowledge:article:read",
      aiAllowed: false,
      input: z.object({ id: Id }),
      http: { method: "DELETE", path: "/knowledge/paths/:id" },
      handler: async (ctx, i) => {
        await requireManage(ctx);
        const r = await ctx.db.execute(sql`UPDATE reading_paths SET deleted_at = now(), deleted_by = ${ctx.actor.userId}::uuid, updated_at = now(), version = version + 1 WHERE /*scope:system*/ id = ${i.id}::uuid AND deleted_at IS NULL`);
        if (!r.rowCount) throw new AppError("not_found", "Không tìm thấy lộ trình.");
        ctx.audit({ type: "reading_path", id: i.id, details: { action: "delete" } });
        return { id: i.id, deleted: true };
      },
    }),
  ];
}
