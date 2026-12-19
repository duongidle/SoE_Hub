import { z } from "zod";
import { AppError } from "@soe/shared";
import type { Executor } from "@soe/db";
import { loadPrincipal } from "../../auth/access";
import { readSetting, registerSettings, type SettingDef } from "../system/settings-catalog";
import { ARTICLE_TYPES, articleKind, CATEGORIES, CATEGORY_LABEL, TYPE_LABEL } from "../knowledge/kind";
import { searchArticlesFor } from "../knowledge/search";
import { sql } from "drizzle-orm";

/**
 * The list of INTERNAL APIs a form may use as a data source (design module7 2.5 and 7S-2). It is declared here, in code: only queries (reads) are ever listed, never a command.
 * Each entry says which parameters it takes and which fields of a result may be shown; a form can only name a field that is listed (a result is never passed on as it is).
 * The Admin switch of each entry is the setting `form.internal_apis` (on by default; the screen for it comes with 7S-4).
 */
export type Scalar = string | number | boolean;
export interface InternalParamDef {
  name: string;
  label: string;
  type: "text" | "enum" | "id";
  values?: readonly string[];
  required?: boolean;
  description: string;
}
export interface InternalFieldDef {
  path: string;
  label: string;
  /** "doc": a rich document (the body of an article): only the detail pane of a result shows it. */
  type: "text" | "number" | "boolean" | "date" | "tags" | "doc";
  get(item: Record<string, unknown>): unknown;
}
export interface InternalEnv {
  db: Executor;
  /** The owner of the form: the API runs with this person's rights. */
  ownerId: string;
}
export interface InternalApi {
  operation: string;
  label: string;
  description: string;
  /** What the exposure box of a public form says about the data this API shows. */
  exposes: string;
  params: InternalParamDef[];
  fields: InternalFieldDef[];
  /** Runs the query. `ids` keeps only these results (the check of a chosen result), the other conditions still apply. Each item has an `id`. */
  run(env: InternalEnv, params: Record<string, Scalar>, o: { limit: number; offset: number; ids?: string[]; /** The paths of the fields something on the form shows: heavy fields are loaded only when named. */ need?: ReadonlySet<string> }): Promise<{ items: Record<string, unknown>[]; next: number | null }>;
}

/** `{ "<operation>": false }` switches an API off for forms; an API not named is on. */
export const FORM_API_SETTING = {
  key: "form.internal_apis",
  label: "API nội bộ cho Nguồn dữ liệu của form",
  description: "Bật hoặc tắt từng API nội bộ mà form được dùng làm nguồn dữ liệu (ví dụ knowledge.article.search). API không có trong danh sách này mặc định bật.",
  schema: z.record(z.string().max(80), z.boolean()),
  default: {} as Record<string, boolean>,
} satisfies SettingDef<Record<string, boolean>>;
registerSettings(FORM_API_SETTING);

export async function internalApiOn(db: Executor, operation: string): Promise<boolean> {
  return (await readSetting(db, FORM_API_SETTING))[operation] !== false;
}

/** The owner as a reader of published articles: an active person who may read Knowledge (a Guest only reads what is "Cho sale"). */
async function articleViewer(env: InternalEnv) {
  const p = await loadPrincipal(env.db, env.ownerId);
  if (!p || p.kind !== "person" || p.status !== "active" || !p.permissions.has(articleKind.perms.read)) throw new AppError("forbidden", "Chủ form không đọc được Knowledge.", { reason: "source_owner" });
  return { userId: p.userId, roles: p.roles as string[], permissions: p.permissions };
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const ARTICLE_FIELDS: InternalFieldDef[] = [
  { path: "title", label: "Tiêu đề", type: "text", get: (x) => str(x.title) },
  { path: "summary", label: "Tóm tắt", type: "text", get: (x) => str(x.summary) },
  { path: "tags", label: "Thẻ", type: "tags", get: (x) => (Array.isArray(x.tags) ? (x.tags as unknown[]).filter((t): t is string => typeof t === "string") : []) },
  { path: "category", label: "Danh mục", type: "text", get: (x) => CATEGORY_LABEL[x.category as keyof typeof CATEGORY_LABEL] ?? null },
  { path: "type", label: "Loại bài", type: "text", get: (x) => TYPE_LABEL[x.type as keyof typeof TYPE_LABEL] ?? null },
  { path: "author_name", label: "Tác giả", type: "text", get: (x) => str((x.author as { name?: unknown } | undefined)?.name) },
  { path: "published_at", label: "Ngày đăng", type: "date", get: (x) => str(x.published_at) },
  { path: "updated_at", label: "Cập nhật", type: "date", get: (x) => str(x.updated_at) },
  { path: "view_count", label: "Lượt xem", type: "number", get: (x) => (typeof x.view_count === "number" ? x.view_count : null) },
  { path: "body", label: "Nội dung bài", type: "doc", get: (x) => (x.body && typeof x.body === "object" ? x.body : null) },
];
// ---- the body of an article: a document that is cleaned here and drawn by the page with the editor's read-only view ----
const BODY_ITEM_MAX = 80_000; // bytes of JSON per article
const BODY_TOTAL_MAX = 1_000_000; // bytes per call: the rest of the results come without a body
const ATTRS = new Set(["level", "href", "src", "alt", "title", "start", "checked", "colspan", "rowspan", "language", "textAlign"]);
const URL_ATTR = new Set(["href", "src"]);
function cleanNode(n: unknown, depth: number): Record<string, unknown> | null {
  if (!n || typeof n !== "object" || depth > 30) return null;
  const x = n as Record<string, unknown>;
  if (typeof x.type !== "string") return null;
  const out: Record<string, unknown> = { type: x.type };
  if (typeof x.text === "string") out.text = x.text;
  if (x.attrs && typeof x.attrs === "object") {
    const a: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x.attrs as Record<string, unknown>)) {
      if (!ATTRS.has(k)) continue;
      if (URL_ATTR.has(k)) { if (typeof v === "string" && /^https?:\/\//i.test(v)) a[k] = v; continue; }
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") a[k] = v;
    }
    out.attrs = a;
  }
  if (Array.isArray(x.marks)) out.marks = x.marks.map((m) => cleanNode(m, depth + 1)).filter(Boolean);
  if (Array.isArray(x.content)) out.content = x.content.map((c) => cleanNode(c, depth + 1)).filter(Boolean);
  return out;
}
/** Attaches `body` (the published version's document, cleaned) to the results, newest first, until the size of the call is used up. */
async function withBodies(db: Executor, items: Record<string, unknown>[]): Promise<Record<string, unknown>[]> {
  const ids = items.map((x) => String(x.id)).filter((id) => z.uuid().safeParse(id).success);
  if (!ids.length) return items;
  const r = await db.execute(sql`SELECT p.id, v.content->'body' AS body FROM posts p JOIN post_versions v ON v.post_id = p.id AND v.version = p.published_version
    WHERE /*scope:system*/ p.id = ANY(${`{${ids.join(",")}}`}::uuid[])`);
  const bodies = new Map((r.rows as { id: string; body: unknown }[]).map((x) => [x.id, x.body] as const));
  let used = 0;
  return items.map((it) => {
    const doc = bodies.get(String(it.id));
    const clean = doc && typeof doc === "object" ? cleanNode(doc, 0) : null;
    const size = clean ? JSON.stringify(clean).length : 0;
    if (!clean || size > BODY_ITEM_MAX || used + size > BODY_TOTAL_MAX) return { ...it, body: null };
    used += size;
    return { ...it, body: clean };
  });
}

const EXPOSES_ARTICLES = "Bài Knowledge đã xuất bản mà chủ form đọc được";

const articleSearch: InternalApi = {
  operation: "knowledge.article.search",
  label: "Tìm bài Knowledge",
  description: "Tìm toàn văn các bài đã xuất bản mà chủ form đọc được; lọc theo danh mục, loại bài, thẻ.",
  exposes: EXPOSES_ARTICLES,
  params: [
    { name: "q", label: "Từ khoá", type: "text", description: "Tìm toàn văn (không dấu, sai chính tả nhẹ vẫn ra)." },
    { name: "category", label: "Danh mục", type: "enum", values: CATEGORIES, description: "base_app, business hoặc changelog." },
    { name: "type", label: "Loại bài", type: "enum", values: ARTICLE_TYPES, description: "guide hoặc use_case." },
    { name: "tag", label: "Thẻ", type: "text", description: "Một thẻ của bài." },
  ],
  fields: ARTICLE_FIELDS,
  async run(env, p, o) {
    const r = await searchArticlesFor(env.db, await articleViewer(env), {
      q: typeof p.q === "string" ? p.q : undefined,
      category: typeof p.category === "string" ? p.category : undefined,
      type: typeof p.type === "string" ? p.type : undefined,
      tag: typeof p.tag === "string" ? p.tag : undefined,
      sort: "relevance",
      limit: o.limit,
      offset: o.offset,
      ids: o.ids,
    });
    return { items: o.need?.has("body") ? await withBodies(env.db, r.items) : r.items, next: r.next };
  },
};

const articleGet: InternalApi = {
  operation: "knowledge.article.get",
  label: "Đọc một bài Knowledge",
  description: "Lấy một bài đã xuất bản theo mã bài (mã lấy từ một câu hỏi của form).",
  exposes: EXPOSES_ARTICLES,
  params: [{ name: "id", label: "Mã bài", type: "id", required: true, description: "Mã của bài Knowledge." }],
  fields: ARTICLE_FIELDS,
  async run(env, p, o) {
    const id = typeof p.id === "string" ? p.id : "";
    const ids = o.ids ? o.ids.filter((x) => x === id) : [id];
    if (!z.uuid().safeParse(id).success) return { items: [], next: null };
    const r = await searchArticlesFor(env.db, await articleViewer(env), { sort: "relevance", limit: 1, offset: 0, ids });
    return { items: o.need?.has("body") ? await withBodies(env.db, r.items) : r.items, next: null };
  },
};

export const INTERNAL_APIS: readonly InternalApi[] = [articleSearch, articleGet];
export const internalApiOf = (operation: string): InternalApi | undefined => INTERNAL_APIS.find((a) => a.operation === operation);
