import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import type { Executor } from "@soe/db";
import { defineCommand, defineQuery } from "../../core/registry";
import { canReadLive, checkOnly, isReviewer, listMine, liveFilter, loadPost, POST_STATES, readPost, saveDraft, submit, viewerOf } from "../publish/engine";
import { articleKind, ArticleFields, ARTICLE_TYPES, CATEGORIES, withBlocks } from "./kind";
import type { ArticleContent } from "./kind";
import { skillKind } from "../aihub/kind";
import { noteOpened } from "../home/recent";
import { updatedFilterInput } from "../publish/listing";
import { relatedArticles, searchArticles, suggestTags } from "./search";
import { pathOperations, positionOf, readableLive } from "./paths";
import { aiOf } from "../publish/ai-fields";
import { readingOf } from "../publish/reading";
import { coverSource, withCovers } from "./cover";
import type { Config } from "../../config";
import type { StorageDriver } from "../../storage/types";

const Id = z.uuid();
const offsetOf = (cursor: string | undefined): number => {
  const n = cursor ? Number(cursor) : 0;
  if (!Number.isInteger(n) || n < 0) throw new AppError("invalid_filter", "Con trỏ phân trang không hợp lệ.");
  return n;
};
const k = articleKind;
/** A query-string boolean: "false" and "0" are false (z.coerce.boolean() would read them as true). */
const boolQ = z.preprocess((x) => (x === "false" || x === "0" ? false : x === "true" || x === "1" ? true : x), z.boolean());
const fieldsOf = (i: Record<string, unknown>) => {
  const { id: _id, post_version: _pv, check_only: _co, ...fields } = i;
  return fields;
};
const SaveInput = z.strictObject({ id: Id.optional(), post_version: z.number().int().min(1).optional(), ...ArticleFields });

/** Module 8 (Stage 8A): Knowledge articles on the post engine (`modules/publish`). Rules of an article: `kind.ts`; search: `search.ts`. */
export function knowledgeOperations(cfg: Config, storage: StorageDriver) {
  const covers = (ctx: { db: Executor }) => ({ db: ctx.db, cfg, storage });
  return [
  defineCommand({
    name: "knowledge.article.save",
    summary: "Tạo bài Knowledge (nháp) hoặc sửa nháp của chính mình. Chỉ gửi những trường cần đổi. Sửa bài đã xuất bản tạo bản sửa, bản đang xuất bản vẫn hiện.",
    description: "body là Markdown hoặc tài liệu Tiptap. Trả về kết quả kiểm tra tự động (errors, warnings) của bản vừa lưu.",
    permission: "knowledge:article:post",
    aiAllowed: true,
    input: SaveInput,
    http: { method: "POST", path: "/knowledge/articles" },
    handler: async (ctx, i) => saveDraft(ctx, k, { postId: i.id, expectedVersion: i.post_version, input: fieldsOf(i) }),
  }),
  defineCommand({
    name: "knowledge.article.submit",
    summary: "Gửi bài Knowledge chờ duyệt (kiểm tra tự động chạy trước). Kèm nội dung thì lưu nháp rồi gửi; check_only chỉ kiểm tra, không lưu gì.",
    description: "Lỗi thì không gửi và không lưu, trả errors [{code,message,path,hint}] kèm warnings. Cảnh báo không chặn, đi kèm bài tới người duyệt. Người có quyền duyệt Knowledge đăng bài của mình thì xuất bản ngay.",
    permission: "knowledge:article:post",
    aiAllowed: true,
    input: z.strictObject({ id: Id.optional(), post_version: z.number().int().min(1).optional(), check_only: z.boolean().default(false), ...ArticleFields }),
    http: { method: "POST", path: "/knowledge/articles/submit" },
    handler: async (ctx, i) => {
      const fields = fieldsOf(i);
      if (i.check_only) {
        const c = await checkOnly(ctx, k, { postId: i.id, input: fields });
        return { check_only: true, ok: c.errors.length === 0, errors: c.errors, warnings: c.warnings };
      }
      let id = i.id;
      if (Object.keys(fields).length || !id) id = (await saveDraft(ctx, k, { postId: id, expectedVersion: i.post_version, input: fields })).post_id;
      return submit(ctx, k, id!);
    },
  }),
  defineQuery({
    name: "knowledge.article.get",
    summary: "Đọc một bài Knowledge (bản đang xuất bản; tác giả đọc được bản đang sửa bằng source=working). Đọc bản đang xuất bản tính một lượt xem.",
    permission: "knowledge:article:read",
    aiAllowed: true,
    input: z.object({ id: Id, version: z.coerce.number().int().min(1).optional(), source: z.enum(["live", "working"]).optional() }),
    http: { method: "GET", path: "/knowledge/articles/:id" },
    handler: async (ctx, i) => {
      const d = await readPost(ctx, k, i.id, { version: i.version, source: i.source });
      await noteOpened(ctx, "article", i.id);
      const ids = articleKind.fileIds(d.content);
      const files = ids.length
        ? ((await ctx.db.execute(sql`SELECT id, filename, content_type, size_bytes FROM files WHERE /*scope:system*/ id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND status = 'ready' AND deleted_at IS NULL`)).rows as Record<string, unknown>[])
        : [];
      const [withCover] = await withCovers(covers(ctx), [coverSource(d.content as Record<string, unknown>)]);
      // Published skills that cite this article as a source (redesign 16/12); only the ones the viewer can read.
      const v = await viewerOf(ctx);
      const used = (await ctx.db.execute(sql`SELECT p.id, p.live_title AS name, p.live_facets->>'display_name' AS display_name, p.live_facets->>'icon' AS icon FROM posts p
        WHERE /*scope:system*/ ${liveFilter(v, skillKind)} AND p.live_facets->'knowledge_sources' @> ${JSON.stringify([i.id])}::jsonb ORDER BY p.download_count DESC, p.live_at DESC LIMIT 10`)).rows as Record<string, unknown>[];
      const [saved] = (await ctx.db.execute(sql`SELECT EXISTS (SELECT 1 FROM post_saves /*scope:system*/ WHERE post_id = ${i.id}::uuid AND user_id = ${v.userId}::uuid) AS saved`)).rows as { saved: boolean }[];
      const [readRow] = (await ctx.db.execute(sql`SELECT EXISTS (SELECT 1 FROM post_reads /*scope:system*/ WHERE post_id = ${i.id}::uuid AND user_id = ${v.userId}::uuid) AS r`)).rows as { r: boolean }[];
      return {
        ...d, content: withBlocks(d.content as unknown as ArticleContent), cover_url: withCover!.cover_url,
        ...readingOf(articleKind.summarize(d.content).text), saved: !!saved?.saved, read: !!readRow?.r, path: await positionOf(ctx.db, v, i.id), ai: aiOf(d.content),
        attachments: files.map((f) => ({ id: f.id, filename: f.filename, content_type: f.content_type, size_bytes: Number(f.size_bytes) })),
        used_by_skills: used.map((x) => ({ id: x.id, name: x.name, display_name: x.display_name || null, icon: x.icon ?? null })),
      };
    },
  }),
  defineQuery({
    name: "knowledge.article.mine",
    summary: "Bài Knowledge của tôi, kèm trạng thái bản đang sửa (nháp, chờ duyệt, bị trả lại kèm lý do). Lọc theo trạng thái.",
    permission: "knowledge:article:read",
    aiAllowed: true,
    list: true,
    input: z.object({ state: z.enum(POST_STATES).optional(), limit: z.coerce.number().int().min(1).max(100).default(50), cursor: z.string().max(20).optional() }),
    http: { method: "GET", path: "/knowledge/mine" },
    handler: async (ctx, i) => {
      const r = await listMine(ctx, k, { state: i.state, limit: i.limit, offset: offsetOf(i.cursor) });
      return { items: r.items, nextCursor: r.next === null ? null : String(r.next) };
    },
  }),
  defineQuery({
    name: "knowledge.article.search",
    summary: "Tìm và lọc bài Knowledge đã xuất bản: tìm toàn văn (không dấu, sai chính tả nhẹ vẫn ra), lọc danh mục, loại, thẻ, tác giả, cho sale; sắp theo độ khớp, mới cập nhật (updated_desc; newest là tên cũ), cũ nhất (updated_asc), xem nhiều. updated_within: 7d, 6m, 9m, 12m hoặc custom (kèm updated_from/updated_to, YYYY-MM-DD); cập nhật = lần xuất bản gần nhất.",
    description: "Không có q thì là danh sách. Kết quả có snippet (HTML đã thoát, từ khoá trong <b>) và cover_url (ảnh bìa: ảnh tác giả chọn, không có thì ảnh đầu tiên trong nội dung, không có ảnh nào thì null; link ảnh bìa tải lên có hạn khoảng 1 giờ).",
    permission: "knowledge:article:read",
    aiAllowed: true,
    list: true,
    input: z.object({
      q: z.string().max(200).optional(),
      category: z.enum(CATEGORIES).optional(),
      type: z.enum(ARTICLE_TYPES).optional(),
      tag: z.string().max(60).optional(),
      author_id: Id.optional(),
      for_sale: z.coerce.boolean().optional(),
      saved: boolQ.optional(),
      sort: z.enum(["relevance", "newest", "updated_desc", "updated_asc", "views", "saved_desc"]).default("relevance"),
      ...updatedFilterInput,
      limit: z.coerce.number().int().min(1).max(50).default(20),
      cursor: z.string().max(20).optional(),
    }),
    http: { method: "GET", path: "/knowledge/search" },
    handler: async (ctx, i) => {
      const r = await searchArticles(ctx, { ...i, offset: offsetOf(i.cursor) });
      return { items: await withCovers(covers(ctx), r.items), nextCursor: r.next === null ? null : String(r.next) };
    },
  }),
  defineQuery({
    name: "knowledge.tag.suggest",
    summary: "Gợi ý thẻ đã có trong các bài đã xuất bản, theo ký tự đang gõ.",
    permission: "knowledge:article:read",
    aiAllowed: true,
    input: z.object({ q: z.string().max(30).optional(), limit: z.coerce.number().int().min(1).max(50).default(15) }),
    http: { method: "GET", path: "/knowledge/tags" },
    handler: async (ctx, i) => ({ items: await suggestTags(ctx, i.q, i.limit) }),
  }),
  defineQuery({
    name: "knowledge.article.related",
    summary: "Bài liên quan (cùng thẻ, cùng danh mục) của một bài đã xuất bản.",
    permission: "knowledge:article:read",
    aiAllowed: true,
    input: z.object({ id: Id, limit: z.coerce.number().int().min(1).max(20).default(5) }),
    http: { method: "GET", path: "/knowledge/articles/:id/related" },
    handler: async (ctx, i) => {
      await loadPost(ctx.db, i.id);
      return { items: await withCovers(covers(ctx), await relatedArticles(ctx, i.id, i.limit)) };
    },
  }),
  defineCommand({
    name: "knowledge.article.bookmark",
    summary: "Lưu bài đang xuất bản vào danh sách của tôi (saved=true, mặc định) hoặc bỏ lưu (saved=false). Danh sách đã lưu: knowledge.article.search với saved=true.",
    description: "Riêng của từng người. Chỉ lưu được bài đang xuất bản mà tôi đọc được; bỏ lưu luôn được.",
    permission: "knowledge:article:read",
    aiAllowed: false,
    audit: "none",
    input: z.object({ id: Id, saved: z.boolean().default(true) }),
    http: { method: "POST", path: "/knowledge/articles/:id/bookmark" },
    handler: async (ctx, i) => {
      const me = (await viewerOf(ctx)).userId;
      if (i.saved) {
        const { post } = await readableLive(ctx, i.id);
        await ctx.db.execute(sql`INSERT INTO post_saves (post_id, user_id) /*scope:system*/ VALUES (${post.id}::uuid, ${me}::uuid) ON CONFLICT DO NOTHING`);
      } else await ctx.db.execute(sql`DELETE FROM post_saves /*scope:system*/ WHERE post_id = ${i.id}::uuid AND user_id = ${me}::uuid`);
      return { id: i.id, saved: i.saved };
    },
  }),
  defineCommand({
    name: "knowledge.article.feedback",
    summary: "Góp ý một bài đã xuất bản: \"Có\" (bài giúp ích) hoặc \"Chưa\" kèm lý do một dòng. Mỗi người một phiếu mỗi bài, gửi lại thì đổi phiếu.",
    description: "`helpful`: true là Có, false là Chưa. `reason` (tối đa 300 ký tự, một dòng; xuống dòng đổi thành dấu cách) chỉ giữ khi `helpful = false`. Chỉ bài đang xuất bản người gọi đọc được; tác giả không góp ý bài của chính mình. Tác giả và người duyệt xem tổng và lý do ở `knowledge.article.feedback_get`, không thấy tên người góp ý.",
    permission: "knowledge:article:read",
    aiAllowed: false,
    audit: "none",
    input: z.object({ id: Id, helpful: z.boolean(), reason: z.string().max(1000).optional() }),
    http: { method: "POST", path: "/knowledge/articles/:id/feedback" },
    handler: async (ctx, i) => {
      const v = await viewerOf(ctx);
      const post = await loadPost(ctx.db, i.id);
      if (post.kind !== k.kind || !post.publishedVersion || post.archivedAt || !canReadLive(v, k, post.liveFacets as Record<string, unknown>)) throw new AppError("not_found", "Không tìm thấy bài.");
      if (post.authorId === v.userId) throw new AppError("validation_error", "Bạn không góp ý bài của chính mình.", { reason: "own_article" });
      const reason = i.helpful ? null : ((i.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || null);
      await ctx.db.execute(sql`INSERT INTO post_feedback (post_id, user_id, helpful, reason) /*scope:system*/ VALUES (${post.id}::uuid, ${v.userId}::uuid, ${i.helpful}, ${reason})
        ON CONFLICT (post_id, user_id) DO UPDATE SET helpful = EXCLUDED.helpful, reason = EXCLUDED.reason, updated_at = now()`);
      return { id: post.id, helpful: i.helpful, reason };
    },
  }),
  defineQuery({
    name: "knowledge.article.feedback_get",
    summary: "Góp ý của tôi về một bài, và (tác giả, người duyệt) tổng Có/Chưa cùng các lý do.",
    description: "`mine`: phiếu của người gọi hoặc null. `summary`: chỉ tác giả và người có quyền duyệt Knowledge, còn lại null; gồm `yes`, `no`, `reasons` (lý do của phiếu Chưa, mới nhất trước, tối đa 100, KHÔNG kèm tên người góp ý).",
    permission: "knowledge:article:read",
    aiAllowed: false,
    input: z.object({ id: Id }),
    http: { method: "GET", path: "/knowledge/articles/:id/feedback" },
    handler: async (ctx, i) => {
      const v = await viewerOf(ctx);
      const post = await loadPost(ctx.db, i.id);
      const privileged = post.authorId === v.userId || isReviewer(v, k);
      if (post.kind !== k.kind || (!privileged && !(post.publishedVersion && !post.archivedAt && canReadLive(v, k, post.liveFacets as Record<string, unknown>)))) throw new AppError("not_found", "Không tìm thấy bài.");
      const [m] = (await ctx.db.execute(sql`SELECT helpful, reason FROM post_feedback /*scope:system*/ WHERE post_id = ${post.id}::uuid AND user_id = ${v.userId}::uuid`)).rows as { helpful: boolean; reason: string | null }[];
      let summary: { yes: number; no: number; reasons: { reason: string; at: string }[] } | null = null;
      if (privileged) {
        const [t] = (await ctx.db.execute(sql`SELECT (count(*) FILTER (WHERE helpful))::int AS yes, (count(*) FILTER (WHERE NOT helpful))::int AS no FROM post_feedback /*scope:system*/ WHERE post_id = ${post.id}::uuid`)).rows as { yes: number; no: number }[];
        const rs = (await ctx.db.execute(sql`SELECT reason, updated_at FROM post_feedback /*scope:system*/ WHERE post_id = ${post.id}::uuid AND NOT helpful AND reason IS NOT NULL ORDER BY updated_at DESC LIMIT 100`)).rows as { reason: string; updated_at: Date | string }[];
        summary = { yes: t?.yes ?? 0, no: t?.no ?? 0, reasons: rs.map((r) => ({ reason: r.reason, at: new Date(r.updated_at).toISOString() })) };
      }
      return { mine: m ? { helpful: m.helpful, reason: m.reason } : null, summary };
    },
  }),
  defineQuery({
    name: "knowledge.article.counts",
    summary: "Số bài cho cây danh mục: bài đã xuất bản theo danh mục và loại (đúng phạm vi bài người gọi đọc được như `knowledge.article.search`), và Bài viết của tôi theo trạng thái.",
    description: "`total`, `by_category`, `by_type`, `for_sale`: bài đang xuất bản người gọi đọc được. `saved`: số bài tôi đã lưu mà tôi còn đọc được. `mine`: bài của người gọi (chưa xoá): `draft`, `pending`, `returned`, `published`, `archived` và `total` (không tính lưu trữ), cùng cách chia trạng thái với `knowledge.article.mine`.",
    permission: "knowledge:article:read",
    aiAllowed: true,
    input: z.object({}),
    http: { method: "GET", path: "/knowledge/counts" },
    handler: async (ctx) => {
      const v = await viewerOf(ctx);
      const rows = (await ctx.db.execute(sql`SELECT p.live_facets->>'category' AS category, p.live_facets->>'type' AS type, (p.live_facets->>'for_sale') = 'true' AS for_sale, count(*)::int AS n
        FROM posts p WHERE /*scope:system*/ ${liveFilter(v, articleKind)} GROUP BY 1, 2, 3`)).rows as { category: string | null; type: string | null; for_sale: boolean; n: number }[];
      const by = (key: "category" | "type") => { const o: Record<string, number> = {}; for (const r of rows) if (r[key]) o[r[key]!] = (o[r[key]!] ?? 0) + r.n; return o; };
      const mineRows = (await ctx.db.execute(sql`SELECT CASE WHEN archived_at IS NOT NULL THEN 'archived' ELSE status END AS state, count(*)::int AS n FROM posts
        WHERE /*scope:system*/ author_id = ${v.userId}::uuid AND kind = ${k.kind} AND deleted_at IS NULL GROUP BY 1`)).rows as { state: string; n: number }[];
      const [sv] = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM post_saves sv JOIN posts p ON p.id = sv.post_id WHERE /*scope:system*/ sv.user_id = ${v.userId}::uuid AND ${liveFilter(v, articleKind)}`)).rows as { n: number }[];
      const mine: Record<string, number> = { draft: 0, pending: 0, returned: 0, published: 0, archived: 0 };
      for (const r of mineRows) mine[r.state] = r.n;
      return { total: rows.reduce((s, r) => s + r.n, 0), by_category: by("category"), by_type: by("type"), for_sale: rows.filter((r) => r.for_sale).reduce((s, r) => s + r.n, 0), saved: sv?.n ?? 0, mine: { ...mine, total: mine.draft! + mine.pending! + mine.returned! + mine.published! } };
    },
  }),
  ...pathOperations(),
  ];
}
