import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, idToPath, toActorRef } from "@soe/shared";
import { notify, NOTIFICATION_TYPES, stableId } from "../notification";
import { BODY_MAX_BYTES, extractText, firstImageSrc, fromMarkdown, isDoc, toMarkdown } from "../publish/tiptap";
import { findSecrets, hasEmail, hasPhone } from "../publish/secrets";
import { registerKind } from "../publish/kinds";
import type { CheckResult, PostIssue, PostKind } from "../publish/types";

export const CATEGORIES = ["base_app", "business", "changelog"] as const;
export const ARTICLE_TYPES = ["guide", "use_case"] as const;
export const CATEGORY_LABEL: Record<(typeof CATEGORIES)[number], string> = { base_app: "Ứng dụng Base", business: "Nghiệp vụ", changelog: "Cập nhật tính năng" };
export const TYPE_LABEL: Record<(typeof ARTICLE_TYPES)[number], string> = { guide: "Hướng dẫn", use_case: "Use case" };
export const TITLE_MAX = 150;
export const SUMMARY_MAX = 300;
export const BODY_MIN_CHARS = 200;
export const MAX_FILES = 10;
export const SIMILAR_TITLE = 0.6;
/** Image types a cover may have (design module8 3.1). */
export const COVER_TYPES = ["image/jpeg", "image/png", "image/webp"];
/** Limits of the structured blocks of the reading page (redesign 16/12): "Nắm nhanh", worked examples, FAQ, a question to ask one's own AI. */
export const FACTS_MAX = 3;
export const FACT_VALUE_MAX = 12;
export const FACT_LABEL_MAX = 60;
export const FACT_SUB_MAX = 80;
export const FACTS_NOTE_MAX = 300;
export const EXAMPLES_MAX = 5;
export const EXAMPLE_LINES_MAX = 8;
export const FAQ_MAX = 10;
export const AI_PROMPT_MAX = 200;

/** One figure of the "Nắm nhanh trong 30 giây" block: the figure ("8%"), what it is ("Bán mới"), and what it applies to ("trên tiền về đợt 1"). */
export interface KeyFact { value: string; label: string; sub: string }
/** A worked example: lines of label/value, then the result line. */
export interface ArticleExample { title: string; intro: string; lines: { label: string; value: string }[]; result: { label: string; value: string } }
export interface FaqItem { q: string; a: string }

/** Stored content of an article (design module8 3.1). A draft may be incomplete: the rules in `check` decide when it may be sent. */
export interface ArticleContent {
  title: string;
  summary: string;
  /** Tiptap document. */
  body: Record<string, unknown> | null;
  category: (typeof CATEGORIES)[number] | null;
  type: (typeof ARTICLE_TYPES)[number] | null;
  tags: string[];
  for_sale: boolean;
  file_ids: string[];
  /** Cover image: id of a file of the author (jpg/png/webp). Null = the first image of the body, else a drawn cover. */
  cover: string | null;
  /** The blocks below are optional: an empty one is not drawn on the reading page. */
  key_facts: KeyFact[];
  /** One line under the figures ("Gia hạn trễ quá 30 ngày thì tính như bán mới"). */
  facts_note: string;
  examples: ArticleExample[];
  faq: FaqItem[];
  /** A question a reader can copy to ask their own AI about the article (shown beside the article). */
  ai_prompt: string;
}

/** The fields an author sends. Every one is optional: a patch over the current content. `body` is a Tiptap document or Markdown text. */
export const ArticleFields = {
  title: z.string().max(1000).optional(),
  summary: z.string().max(3000).optional(),
  body: z.union([z.string().max(BODY_MAX_BYTES), z.record(z.string(), z.unknown())]).nullable().optional(),
  category: z.enum(CATEGORIES).nullable().optional(),
  type: z.enum(ARTICLE_TYPES).nullable().optional(),
  tags: z.array(z.string().max(60)).max(10).optional(),
  for_sale: z.boolean().optional(),
  file_ids: z.array(z.uuid()).max(MAX_FILES).optional(),
  cover: z.uuid().nullable().optional(),
  key_facts: z.array(z.strictObject({ value: z.string().max(100), label: z.string().max(300), sub: z.string().max(300).optional() })).max(FACTS_MAX).optional(),
  facts_note: z.string().max(3000).optional(),
  examples: z.array(z.strictObject({
    title: z.string().max(300),
    intro: z.string().max(1000).optional(),
    lines: z.array(z.strictObject({ label: z.string().max(300), value: z.string().max(100) })).max(EXAMPLE_LINES_MAX).optional(),
    result: z.strictObject({ label: z.string().max(300), value: z.string().max(100) }).optional(),
  })).max(EXAMPLES_MAX).optional(),
  faq: z.array(z.strictObject({ q: z.string().max(500), a: z.string().max(3000) })).max(FAQ_MAX).optional(),
  ai_prompt: z.string().max(2000).optional(),
};
const Patch = z.strictObject(ArticleFields);

const empty = (): ArticleContent => ({ title: "", summary: "", body: null, category: null, type: null, tags: [], for_sale: false, file_ids: [], cover: null, key_facts: [], facts_note: "", examples: [], faq: [], ai_prompt: "" });
const line = (v: string | undefined) => (v ?? "").replace(/\s+/g, " ").trim();
const para = (v: string | undefined) => (v ?? "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();

/** The text of the structured blocks, for search, the secret scan and the "figure appears in the article" check. */
export function blocksText(c: Pick<ArticleContent, "key_facts" | "facts_note" | "examples" | "faq" | "ai_prompt">): string {
  const out: string[] = [];
  for (const f of c.key_facts ?? []) out.push([f.value, f.label, f.sub].filter(Boolean).join(" "));
  if (c.facts_note) out.push(c.facts_note);
  for (const e of c.examples ?? []) out.push([e.title, e.intro, ...e.lines.map((l) => `${l.label} ${l.value}`), `${e.result.label} ${e.result.value}`].filter(Boolean).join("\n"));
  for (const f of c.faq ?? []) out.push(`${f.q}\n${f.a}`);
  if (c.ai_prompt) out.push(c.ai_prompt);
  return out.join("\n");
}

export function normTags(tags: string[]): string[] {
  const seen = new Set<string>();
  for (const t of tags) {
    const n = t.trim().replace(/\s+/g, " ").toLowerCase();
    if (n) seen.add(n.slice(0, 30));
  }
  return [...seen];
}

function parse(input: unknown, current: ArticleContent | null): ArticleContent {
  const r = Patch.safeParse(input ?? {});
  if (!r.success) throw new AppError("validation_error", "Nội dung bài không hợp lệ.", { issues: r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
  const p = r.data;
  const out = { ...(current ?? empty()) };
  if (p.title !== undefined) out.title = p.title.trim();
  if (p.summary !== undefined) out.summary = p.summary.trim();
  if (p.body !== undefined) {
    if (p.body === null) out.body = null;
    else if (typeof p.body === "string") out.body = fromMarkdown(p.body) as Record<string, unknown>;
    else if (isDoc(p.body) && JSON.stringify(p.body).length <= BODY_MAX_BYTES) out.body = p.body as Record<string, unknown>;
    else throw new AppError("validation_error", "Nội dung phải là văn bản Markdown hoặc tài liệu Tiptap {type:\"doc\", content:[...]} không quá 500 KB.", { issues: [{ path: "body", message: "invalid_body" }] });
  }
  if (p.category !== undefined) out.category = p.category;
  if (p.type !== undefined) out.type = p.type;
  if (p.tags !== undefined) out.tags = normTags(p.tags);
  if (p.for_sale !== undefined) out.for_sale = p.for_sale;
  if (p.file_ids !== undefined) out.file_ids = [...new Set(p.file_ids)];
  if (p.cover !== undefined) out.cover = p.cover;
  if (p.key_facts !== undefined) out.key_facts = p.key_facts.map((f) => ({ value: line(f.value), label: line(f.label), sub: line(f.sub) })).filter((f) => f.value || f.label || f.sub);
  if (p.facts_note !== undefined) out.facts_note = line(p.facts_note);
  if (p.examples !== undefined) {
    out.examples = p.examples
      .map((e) => ({ title: line(e.title), intro: para(e.intro), lines: (e.lines ?? []).map((l) => ({ label: line(l.label), value: line(l.value) })).filter((l) => l.label || l.value), result: { label: line(e.result?.label), value: line(e.result?.value) } }))
      .filter((e) => e.title || e.intro || e.lines.length || e.result.label || e.result.value);
  }
  if (p.faq !== undefined) out.faq = p.faq.map((f) => ({ q: line(f.q), a: para(f.a) })).filter((f) => f.q || f.a);
  if (p.ai_prompt !== undefined) out.ai_prompt = line(p.ai_prompt);
  // Content saved before covers and the structured blocks existed.
  out.cover ??= null;
  out.key_facts ??= [];
  out.facts_note ??= "";
  out.examples ??= [];
  out.faq ??= [];
  out.ai_prompt ??= "";
  return out;
}

const issue = (code: string, path: string, message: string, hint: string, extra: Record<string, unknown> = {}): PostIssue => ({ code, message, path, hint, ...extra });

/** Content saved before the structured blocks existed has none of their fields. */
export const withBlocks = (c: ArticleContent): ArticleContent => ({ ...c, key_facts: c.key_facts ?? [], facts_note: c.facts_note ?? "", examples: c.examples ?? [], faq: c.faq ?? [], ai_prompt: c.ai_prompt ?? "" });
const squash = (s: string) => s.toLowerCase().replace(/\s+/g, "");

/** Rules of the optional blocks: a block that is started must be whole; a figure of "Nắm nhanh" should also appear in the body or an example (a figure that appears nowhere else is often a typo). */
function checkBlocks(c: ArticleContent, bodyText: string, errors: PostIssue[], warnings: PostIssue[]) {
  const elsewhere = squash([bodyText, c.facts_note, ...c.examples.map((e) => [e.intro, ...e.lines.map((l) => `${l.label} ${l.value}`), e.result.label, e.result.value].join(" ")), ...c.faq.map((f) => f.a)].join(" "));
  c.key_facts.forEach((f, i) => {
    const path = `key_facts.${i}`;
    if (!f.value || !f.label) errors.push(issue("fact_incomplete", path, `Con số thứ ${i + 1} của khối Nắm nhanh thiếu ${!f.value ? "con số" : "nghĩa của con số"}.`, "Mỗi con số cần cả số (ví dụ 8%) và nghĩa của nó (ví dụ Bán mới), hoặc xoá ô đó."));
    if (f.value.length > FACT_VALUE_MAX) warnings.push(issue("fact_value_long", path, `Con số "${f.value.slice(0, 20)}" dài ${f.value.length} ký tự, nên tối đa ${FACT_VALUE_MAX} để hiện to và rõ.`, "Rút gọn, ví dụ \"3,6 tr\" thay vì \"3.600.000 đồng\"; phần giải thích đưa vào dòng phụ."));
    if (f.label.length > FACT_LABEL_MAX) errors.push(issue("fact_label_long", path, `Nghĩa của con số dài ${f.label.length} ký tự, tối đa ${FACT_LABEL_MAX}.`, "Rút gọn, phần chi tiết đưa vào dòng phụ."));
    if (f.sub.length > FACT_SUB_MAX) errors.push(issue("fact_sub_long", path, `Dòng phụ của con số dài ${f.sub.length} ký tự, tối đa ${FACT_SUB_MAX}.`, "Rút gọn dòng phụ."));
    if (f.value && !elsewhere.includes(squash(f.value))) warnings.push(issue("fact_not_in_body", path, `Con số "${f.value}" không xuất hiện trong nội dung hay ví dụ của bài.`, "Kiểm tra lại con số. Nếu đúng, nhắc tới nó trong nội dung để người đọc biết nó từ đâu ra.", { value: f.value }));
  });
  if (c.facts_note.length > FACTS_NOTE_MAX) errors.push(issue("facts_note_long", "facts_note", `Lưu ý đi kèm dài ${c.facts_note.length} ký tự, tối đa ${FACTS_NOTE_MAX}.`, "Rút gọn lưu ý."));
  if (c.facts_note && !c.key_facts.length) warnings.push(issue("facts_note_alone", "facts_note", "Có lưu ý đi kèm nhưng chưa có con số nào ở khối Nắm nhanh.", "Thêm con số, hoặc chuyển lưu ý vào nội dung."));
  c.examples.forEach((e, i) => {
    const path = `examples.${i}`;
    if (!e.title) errors.push(issue("example_title_required", path, `Ví dụ thứ ${i + 1} chưa có tên.`, "Đặt tên ngắn, ví dụ \"Gia hạn đúng hạn\"."));
    if (!e.result.label || !e.result.value) errors.push(issue("example_result_required", path, `Ví dụ "${e.title || i + 1}" chưa có dòng kết quả.`, "Điền dòng kết quả, ví dụ \"Com nhận được: 3.600.000 ₫\"."));
    if (e.lines.some((l) => !l.label || !l.value)) errors.push(issue("example_line_incomplete", path, `Ví dụ "${e.title || i + 1}" có dòng thiếu tên hoặc giá trị.`, "Mỗi dòng cần cả tên và giá trị, hoặc xoá dòng đó."));
  });
  c.faq.forEach((f, i) => {
    if (!f.q || !f.a) errors.push(issue("faq_incomplete", `faq.${i}`, `Câu hỏi thường gặp thứ ${i + 1} thiếu ${!f.q ? "câu hỏi" : "câu trả lời"}.`, "Điền đủ cả hỏi và đáp, hoặc xoá câu đó."));
  });
  if (c.ai_prompt.length > AI_PROMPT_MAX) errors.push(issue("ai_prompt_long", "ai_prompt", `Câu gợi ý hỏi AI dài ${c.ai_prompt.length} ký tự, tối đa ${AI_PROMPT_MAX}.`, "Viết một câu hỏi ngắn, cụ thể."));
}

async function check(ctx: Parameters<PostKind<ArticleContent>["check"]>[0], content: ArticleContent): Promise<CheckResult> {
  const c = withBlocks(content);
  const errors: PostIssue[] = [];
  const warnings: PostIssue[] = [];
  const text = extractText(c.body);
  if (!c.title) errors.push(issue("title_required", "title", "Thiếu tiêu đề.", "Viết tiêu đề ngắn, nêu rõ bài nói về gì (tối đa 150 ký tự)."));
  else if (c.title.length > TITLE_MAX) errors.push(issue("title_too_long", "title", `Tiêu đề dài ${c.title.length} ký tự, tối đa ${TITLE_MAX}.`, "Rút gọn tiêu đề."));
  if (!c.summary) errors.push(issue("summary_required", "summary", "Thiếu tóm tắt.", "Viết 1-2 câu tóm tắt (tối đa 300 ký tự), hiện ở thẻ bài và kết quả tìm."));
  else if (c.summary.length > SUMMARY_MAX) errors.push(issue("summary_too_long", "summary", `Tóm tắt dài ${c.summary.length} ký tự, tối đa ${SUMMARY_MAX}.`, "Rút gọn tóm tắt."));
  if (!c.category) errors.push(issue("category_required", "category", "Chưa chọn danh mục.", `Chọn một trong: ${CATEGORIES.join(", ")}.`));
  if (!c.type) errors.push(issue("type_required", "type", "Chưa chọn loại bài.", `Chọn một trong: ${ARTICLE_TYPES.join(", ")}.`));
  const chars = text.replace(/\s/g, "").length;
  if (chars < BODY_MIN_CHARS) errors.push(issue("body_too_short", "body", `Nội dung mới có ${chars} ký tự chữ, cần tối thiểu ${BODY_MIN_CHARS}.`, "Viết đầy đủ hơn: bối cảnh, các bước, ví dụ."));
  const blocks = blocksText(c);
  checkBlocks(c, text, errors, warnings);
  for (const [path, value] of [["title", c.title], ["summary", c.summary], ["body", text], ["blocks", blocks]] as const) {
    const found = findSecrets(value);
    if (found.length) errors.push(issue("secret_found", path, `Có chuỗi giống key/token/khoá riêng (${found.join(", ")}).`, "Xoá chuỗi đó khỏi bài, thay bằng chỗ giữ chỗ như <API_KEY>. Nếu là key thật, đổi key ngay.", { kinds: found }));
  }
  if (c.file_ids.length) {
    const r = await ctx.db.execute(sql`SELECT id FROM files WHERE /*scope:system*/ id = ANY(${`{${c.file_ids.join(",")}}`}::uuid[]) AND owner_id = ${ctx.authorId}::uuid AND status = 'ready' AND deleted_at IS NULL`);
    const ok = new Set((r.rows as { id: string }[]).map((x) => x.id));
    for (const f of c.file_ids) if (!ok.has(f)) errors.push(issue("attachment_invalid", "file_ids", `File ${f} không có, chưa tải xong hoặc không phải của tác giả.`, "Tải file lên bằng file.upload.init rồi đính lại.", { file_id: f }));
  }
  if (c.cover) {
    const r = await ctx.db.execute(sql`SELECT content_type FROM files WHERE /*scope:system*/ id = ${c.cover}::uuid AND owner_id = ${ctx.authorId}::uuid AND status = 'ready' AND deleted_at IS NULL`);
    const f = r.rows[0] as { content_type: string } | undefined;
    if (!f) errors.push(issue("cover_invalid", "cover", "Ảnh bìa không có, chưa tải xong hoặc không phải của tác giả.", "Tải ảnh lên bằng file.upload.init rồi chọn lại, hoặc gỡ ảnh bìa.", { file_id: c.cover }));
    else if (!COVER_TYPES.includes(f.content_type)) errors.push(issue("cover_not_image", "cover", `Ảnh bìa phải là jpg, png hoặc webp (file này là ${f.content_type}).`, "Chọn một ảnh jpg, png hoặc webp.", { file_id: c.cover }));
  }
  if (c.title) {
    const r = await ctx.db.execute(sql`SELECT id, live_title, similarity(soe_unaccent(lower(live_title)), soe_unaccent(lower(${c.title}))) AS sim FROM posts
      WHERE /*scope:system*/ kind = 'article' AND status = 'published' AND archived_at IS NULL AND deleted_at IS NULL ${ctx.postId ? sql`AND id <> ${ctx.postId}::uuid` : sql``}
        AND similarity(soe_unaccent(lower(live_title)), soe_unaccent(lower(${c.title}))) >= ${SIMILAR_TITLE} ORDER BY sim DESC LIMIT 3`);
    const similar = (r.rows as { id: string; live_title: string; sim: number }[]).map((x) => ({ id: x.id, title: x.live_title, similarity: Math.round(Number(x.sim) * 100) / 100 }));
    if (similar.length) warnings.push(issue("similar_title", "title", `Tiêu đề gần giống bài đã xuất bản: "${similar[0]!.title}".`, "Xem bài đó trước: nếu cùng nội dung thì sửa bài cũ thay vì đăng mới, nếu khác thì đổi tiêu đề cho rõ.", { similar }));
  }
  if (c.for_sale) {
    const all = [c.title, c.summary, text, blocks].join("\n");
    if (hasEmail(all) || hasPhone(all)) warnings.push(issue("for_sale_contact_info", "body", "Bài mở cho sale nhưng có email hoặc số điện thoại.", "Bỏ thông tin liên hệ cá nhân, hoặc tắt \"Cho sale\"."));
  }
  return { errors, warnings };
}

/** Markdown of the blocks for AI readers: "Nắm nhanh" before the body, examples and FAQ after it. */
function blocksMarkdown(c: ArticleContent, part: "facts" | "rest"): string {
  if (part === "facts") {
    if (!c.key_facts.length) return "";
    return ["## Nắm nhanh", ...c.key_facts.map((f) => `- **${f.value}** ${f.label}${f.sub ? ` (${f.sub})` : ""}`), c.facts_note ? `\nLưu ý: ${c.facts_note}` : ""].filter(Boolean).join("\n");
  }
  const out: string[] = [];
  if (c.examples.length) {
    out.push("## Ví dụ tính từng bước");
    for (const e of c.examples) out.push([`### ${e.title}`, e.intro, ...e.lines.map((l) => `- ${l.label}: ${l.value}`), `- **${e.result.label}: ${e.result.value}**`].filter(Boolean).join("\n"));
  }
  if (c.faq.length) out.push(["## Câu hỏi thường gặp", ...c.faq.map((f) => `**${f.q}**\n${f.a}`)].join("\n\n"));
  return out.join("\n\n");
}

const article: PostKind<ArticleContent> = {
  kind: "article",
  menu: "knowledge",
  label: "bài Knowledge",
  perms: { read: "knowledge:article:read", post: "knowledge:article:post", review: "knowledge:article:review" },
  guestFacet: "for_sale",
  parse,
  summarize: (c) => ({ title: c.title, summary: c.summary, tags: c.tags, text: [extractText(c.body), blocksText(withBlocks(c))].filter(Boolean).join("\n"), facets: { category: c.category, type: c.type, for_sale: c.for_sale, cover_file: c.cover ?? null, cover_src: c.cover ? null : firstImageSrc(c.body) } }),
  check,
  webPath: (id) => `/knowledge/${idToPath(id)}`,
  markdown: (c) => {
    const meta = [c.category ? CATEGORY_LABEL[c.category] : null, c.type ? TYPE_LABEL[c.type] : null, c.tags.length ? `thẻ: ${c.tags.join(", ")}` : null].filter(Boolean).join(" · ");
    return [`# ${c.title}`, meta ? `_${meta}_` : "", c.summary ? `> ${c.summary}` : "", blocksMarkdown(withBlocks(c), "facts"), toMarkdown(c.body), blocksMarkdown(withBlocks(c), "rest")].filter(Boolean).join("\n\n");
  },
  fileIds: (c) => c.file_ids ?? [],
  afterPublish: notifySkillAuthors,
};

/**
 * A new live version of an article tells the authors of published skills that cite it (redesign 16/12), so they can check what their
 * skill copied from it. A skill can only cite a published article, so a first publish finds none. Not to the article's author or the one who
 * published it (they know); one notice per skill author per article version.
 */
async function notifySkillAuthors(ctx: Parameters<NonNullable<PostKind<ArticleContent>["afterPublish"]>>[0]): Promise<void> {
  const r = await ctx.db.execute(sql`SELECT DISTINCT author_id FROM posts WHERE /*scope:system*/ kind = 'skill' AND status = 'published' AND archived_at IS NULL AND deleted_at IS NULL
    AND live_facets->'knowledge_sources' @> ${JSON.stringify([ctx.postId])}::jsonb`);
  const skip = new Set([ctx.authorId, ctx.actor.userId]);
  const recipients = (r.rows as { author_id: string }[]).map((x) => x.author_id).filter((id) => !skip.has(id));
  if (!recipients.length) return;
  await notify.send(ctx.db as never, {
    type: NOTIFICATION_TYPES.skillSourceUpdated, recipients, actor: toActorRef(ctx.actor), object: { type: "post", id: ctx.postId },
    sourceEventId: stableId("skill.source_updated", `${ctx.postId}:${ctx.version}`),
    render: () => ({ title: "Bài nguồn của skill có bản mới", body: `"${ctx.title}" vừa có bản mới. Xem bài đã đổi gì và cập nhật skill nếu cần.`.slice(0, 400), link: `/knowledge/${idToPath(ctx.postId)}`, data: { post_id: ctx.postId, version: ctx.version } }),
  });
}

registerKind(article);
/** The kind as the engine sees it (content as a plain record). */
export const articleKind = article as unknown as PostKind;
