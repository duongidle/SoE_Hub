import { sql } from "drizzle-orm";
import type { Executor } from "@soe/db";
import { z } from "zod";
import { AppError, idToPath } from "@soe/shared";
import { findSecrets, hasEmail } from "../publish/secrets";
import { registerKind } from "../publish/kinds";
import type { CheckResult, PostIssue, PostKind } from "../publish/types";
import { normTags } from "../knowledge/kind";
import { cleanPath, fileKind, frontmatter, isForbiddenName, normFiles, PERSONAL_PATH_RE, referencedPaths, type SkillFile } from "./package";

export const GROUPS = ["sales", "data", "docs", "dev", "other"] as const;
export const GROUP_LABEL: Record<(typeof GROUPS)[number], string> = { sales: "Sales", data: "Data", docs: "Tài liệu", dev: "Lập trình", other: "Khác" };
export const CLIENTS = ["claude_code", "claude_desktop", "claude_ai", "other"] as const;
export const SIMILAR = 0.6;
const SEMVER = /^\d+\.\d+\.\d+$/;
/** Icons a skill may pick for its card (lucide names; the web draws them). */
export const SKILL_ICONS = ["sparkles", "handshake", "calculator", "file-spreadsheet", "presentation", "mail", "pen-tool", "bar-chart", "file-text", "message-square", "search", "code"] as const;
export const SIDE_EFFECTS = ["none", "writes"] as const;
export const PROMPTS_MAX = 5;
export const PROMPT_MAX = 200;
export const STEPS_MAX = 6;
export const SOURCES_MAX = 10;
export const STOPS_MAX = 6;
/** "Ví dụ thực tế" of a skill page: what the user says, what the AI does, and the result (a file of the package, or a short text). */
export interface SkillExample { user_says: string; steps: { text: string; detail: string }[]; result_file: string | null; result_text: string }

/** Stored content of a skill version (design module8 4.1). `name` and `description` are read from the YAML header of SKILL.md. */
export interface SkillContent {
  files: SkillFile[];
  name: string;
  description: string;
  /** Tên hiển thị tiếng Việt (Dương 14/12): tuỳ chọn, ≤ 80 ký tự; `name` vẫn là tên kỹ thuật trong SKILL.md. */
  display_name: string;
  group: (typeof GROUPS)[number] | null;
  tags: string[];
  clients: (typeof CLIENTS)[number][];
  version: string;
  change_note: string;
  /** Post id of the published skill this one replaces (a new version of "skill X" made as its own post). */
  replaces: string | null;
  /** The fields below are optional (redesign 16/12); an empty one is not drawn on the skill page. */
  icon: (typeof SKILL_ICONS)[number] | null;
  /** Sentences a user can say to their AI to use the skill. */
  sample_prompts: string[];
  example: SkillExample | null;
  /** Post ids of published Knowledge articles the skill takes its figures and rules from. Their authors are not told; the skill's author is told when one of them gets a new version. */
  knowledge_sources: string[];
  /** When the skill stops and asks the user. */
  stop_conditions: string[];
  /** Does the skill send or write anything by itself? "none": it only drafts; "writes": mail, messages, Datahub... (reviewers look closer). */
  side_effects: (typeof SIDE_EFFECTS)[number] | null;
  /** When the files of the package were last sent (ISO time; set by `parse` whenever `files` is given). The stale-source warning compares the sources against it. */
  package_at?: string | null;
}

export const DISPLAY_NAME_MAX = 80;
export const SkillFields = {
  display_name: z.string().max(DISPLAY_NAME_MAX).nullable().optional(),
  files: z.array(z.strictObject({ path: z.string().max(300), content: z.string(), encoding: z.enum(["utf8", "base64"]).optional() })).max(200).optional(),
  group: z.enum(GROUPS).nullable().optional(),
  tags: z.array(z.string().max(60)).max(10).optional(),
  clients: z.array(z.enum(CLIENTS)).max(4).optional(),
  version: z.string().max(30).optional(),
  change_note: z.string().max(2000).optional(),
  replaces: z.uuid().nullable().optional(),
  icon: z.enum(SKILL_ICONS).nullable().optional(),
  sample_prompts: z.array(z.string().max(1000)).max(PROMPTS_MAX).optional(),
  example: z.strictObject({
    user_says: z.string().max(1000),
    steps: z.array(z.strictObject({ text: z.string().max(300), detail: z.string().max(300).optional() })).max(STEPS_MAX).optional(),
    result_file: z.string().max(300).nullable().optional(),
    result_text: z.string().max(4000).optional(),
  }).nullable().optional(),
  knowledge_sources: z.array(z.uuid()).max(SOURCES_MAX).optional(),
  stop_conditions: z.array(z.string().max(1000)).max(STOPS_MAX).optional(),
  side_effects: z.enum(SIDE_EFFECTS).nullable().optional(),
};
const Patch = z.strictObject(SkillFields);

const empty = (): SkillContent => ({ files: [], name: "", description: "", display_name: "", group: null, tags: [], clients: [], version: "1.0.0", change_note: "", replaces: null, icon: null, sample_prompts: [], example: null, knowledge_sources: [], stop_conditions: [], side_effects: null, package_at: null });
/** Content saved before the optional fields existed has none of them. */
export const withExtras = (c: SkillContent): SkillContent => ({ ...c, icon: c.icon ?? null, sample_prompts: c.sample_prompts ?? [], example: c.example ?? null, knowledge_sources: c.knowledge_sources ?? [], stop_conditions: c.stop_conditions ?? [], side_effects: c.side_effects ?? null, package_at: c.package_at ?? null });
const oneLine = (v: string | undefined | null) => (v ?? "").replace(/\s+/g, " ").trim();
const lines = (xs: string[]) => [...new Set(xs.map(oneLine).filter(Boolean))];
/** The text of the optional fields, for search and the secret scan. */
export function extrasText(c: SkillContent): string {
  const e = c.example;
  return [...c.sample_prompts, ...(e ? [e.user_says, ...e.steps.map((x) => `${x.text} ${x.detail}`), e.result_text] : []), ...c.stop_conditions].filter(Boolean).join("\n");
}
export const skillMd = (c: Pick<SkillContent, "files">): SkillFile | undefined => c.files.find((f) => f.path === "SKILL.md");

function parse(input: unknown, current: SkillContent | null): SkillContent {
  const r = Patch.safeParse(input ?? {});
  if (!r.success) throw new AppError("validation_error", "Gói skill không hợp lệ.", { issues: r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
  const p = r.data;
  const out: SkillContent = { ...(current ?? empty()) };
  if (p.files !== undefined) {
    out.files = normFiles(p.files);
    out.package_at = new Date().toISOString();
  }
  if (p.display_name !== undefined) out.display_name = (p.display_name ?? "").normalize("NFC").trim().replace(/\s+/g, " ");
  if (p.group !== undefined) out.group = p.group;
  if (p.tags !== undefined) out.tags = normTags(p.tags);
  if (p.clients !== undefined) out.clients = [...new Set(p.clients)];
  if (p.version !== undefined) out.version = p.version.trim();
  if (p.change_note !== undefined) out.change_note = p.change_note.trim();
  if (p.replaces !== undefined) out.replaces = p.replaces;
  if (p.icon !== undefined) out.icon = p.icon;
  if (p.sample_prompts !== undefined) out.sample_prompts = lines(p.sample_prompts);
  if (p.example !== undefined) {
    const e = p.example;
    const ex: SkillExample | null = e ? { user_says: oneLine(e.user_says), steps: (e.steps ?? []).map((x) => ({ text: oneLine(x.text), detail: oneLine(x.detail) })).filter((x) => x.text || x.detail), result_file: e.result_file?.trim() || null, result_text: (e.result_text ?? "").trim() } : null;
    out.example = ex && (ex.user_says || ex.steps.length || ex.result_file || ex.result_text) ? ex : null;
  }
  if (p.knowledge_sources !== undefined) out.knowledge_sources = [...new Set(p.knowledge_sources)];
  if (p.stop_conditions !== undefined) out.stop_conditions = lines(p.stop_conditions);
  if (p.side_effects !== undefined) out.side_effects = p.side_effects;
  Object.assign(out, withExtras(out));
  const md = skillMd(out);
  const fm = md && md.encoding === "utf8" ? frontmatter(md.content) : null;
  out.name = fm?.ok ? fm.name.trim() : "";
  out.description = fm?.ok ? fm.description.trim() : "";
  return out;
}

const issue = (code: string, path: string, message: string, hint: string, extra: Record<string, unknown> = {}): PostIssue => ({ code, message, path, hint, ...extra });

async function check(ctx: Parameters<PostKind<SkillContent>["check"]>[0], content: SkillContent): Promise<CheckResult> {
  const c = withExtras(content);
  const errors: PostIssue[] = [];
  const warnings: PostIssue[] = [];
  await checkExtras(ctx, c, errors, warnings);
  const md = skillMd(c);
  const paths = new Set(c.files.map((f) => f.path));
  if (!c.files.length) errors.push(issue("files_required", "files", "Gói chưa có file nào.", "Gửi các file của skill, trong đó có SKILL.md ở gốc."));
  if (!md) {
    if (c.files.length) errors.push(issue("skill_md_missing", "SKILL.md", "Thiếu SKILL.md ở gốc gói.", "Thêm file SKILL.md ở gốc, đầu file có YAML với name và description."));
  } else {
    const fm = frontmatter(md.content);
    if (!fm.ok) errors.push(issue("frontmatter_invalid", "SKILL.md", fm.error ?? "Đầu YAML không hợp lệ.", "Đầu SKILL.md dạng: ---\\nname: ten-skill\\ndescription: Mô tả khi nào dùng\\n---"));
    else {
      if (!/^[a-z0-9-]{1,64}$/.test(c.name)) errors.push(issue("name_invalid", "SKILL.md#name", `name "${c.name.slice(0, 70)}" không hợp lệ.`, "Chỉ chữ thường, số, gạch ngang; 1-64 ký tự."));
      if (c.description.length < 20 || c.description.length > 1024) errors.push(issue("description_length", "SKILL.md#description", `description dài ${c.description.length} ký tự, cần 20-1024.`, "Mô tả skill làm gì và dùng khi nào."));
      else if (!/\b(khi|dùng khi|when|use when)\b/i.test(c.description)) warnings.push(issue("description_no_trigger", "SKILL.md#description", "description chưa nói khi nào nên dùng skill.", "Thêm câu như \"Dùng khi ...\" để AI biết lúc nào gọi skill."));
      for (const ref of referencedPaths(fm.body)) {
        let p: string;
        try {
          p = cleanPath(ref, "SKILL.md");
        } catch {
          errors.push(issue("reference_missing", "SKILL.md", `SKILL.md nhắc tới "${ref}" nhưng đường dẫn không hợp lệ.`, "Dùng đường dẫn tương đối trong gói.", { ref }));
          continue;
        }
        if (!paths.has(p)) errors.push(issue("reference_missing", "SKILL.md", `SKILL.md nhắc tới "${p}" nhưng gói không có file này.`, "Thêm file vào gói hoặc sửa đường dẫn.", { ref: p }));
      }
      if (md.content.split("\n").length > 500) warnings.push(issue("skill_md_long", "SKILL.md", "SKILL.md dài hơn 500 dòng.", "Tách phần chi tiết sang references/ và chỉ dẫn tới đó."));
    }
  }
  if (!c.group) errors.push(issue("group_required", "group", "Chưa chọn nhóm.", `Chọn một trong: ${GROUPS.join(", ")}.`));
  if (!SEMVER.test(c.version)) errors.push(issue("version_invalid", "version", `Phiên bản "${c.version.slice(0, 20)}" không đúng dạng 1.0.0.`, "Dùng dạng số.số.số, ví dụ 1.0.0."));
  let emailAt: string | null = null;
  for (const f of c.files) {
    if (isForbiddenName(f.path)) errors.push(issue("forbidden_file", f.path, `File ${f.path} thường chứa bí mật (.env, .pem, id_rsa).`, "Xoá file khỏi gói."));
    const kind = fileKind(f.path);
    if (kind === "other") errors.push(issue("file_type_not_allowed", f.path, `Không nhận loại file của ${f.path}.`, "Chỉ nhận file chữ (.md, .txt, .py, .js, .ts, .sh, .json, .yaml, .csv...) và ảnh."));
    if (kind !== "text" || f.encoding !== "utf8") continue;
    const found = findSecrets(f.content);
    if (found.length) errors.push(issue("secret_found", f.path, `Có chuỗi giống key/token/khoá riêng (${found.join(", ")}) trong ${f.path}.`, "Xoá chuỗi đó, thay bằng chỗ giữ chỗ như <API_KEY>. Nếu là key thật, đổi key ngay.", { kinds: found }));
    const pm = PERSONAL_PATH_RE.exec(f.content);
    if (pm) warnings.push(issue("personal_path", f.path, `${f.path} có đường dẫn máy cá nhân ("${pm[0].slice(0, 40)}").`, "Đổi thành đường dẫn chung hoặc biến, ví dụ <thư-mục-làm-việc>."));
    if (!emailAt && hasEmail(f.content)) emailAt = f.path;
  }
  if (emailAt) warnings.push(issue("contains_email", emailAt, `${emailAt} có địa chỉ email.`, "Bỏ thông tin cá nhân nếu không cần."));
  if (c.replaces) {
    const authorId = await postAuthor(ctx.db, ctx.postId, ctx.authorId);
    const problem = await replacesProblem(ctx.db, c.replaces, authorId, ctx.postId);
    if (problem) errors.push(issue("replaces_invalid", "replaces", problem, "Bỏ đánh dấu, hoặc chọn một skill đang xuất bản do chính bạn là tác giả."));
  }
  if (c.name) {
    const r = await ctx.db.execute(sql`SELECT id, live_title, live_summary,
        GREATEST(similarity(soe_unaccent(lower(live_title)), soe_unaccent(lower(${c.name}))), similarity(soe_unaccent(lower(live_summary)), soe_unaccent(lower(${c.description})))) AS sim
      FROM posts WHERE /*scope:system*/ kind = 'skill' AND status = 'published' AND archived_at IS NULL AND deleted_at IS NULL
        ${ctx.postId ? sql`AND id <> ${ctx.postId}::uuid` : sql``} ${c.replaces ? sql`AND id <> ${c.replaces}::uuid` : sql``}
        AND (live_title = ${c.name} OR similarity(soe_unaccent(lower(live_title)), soe_unaccent(lower(${c.name}))) >= ${SIMILAR} OR similarity(soe_unaccent(lower(live_summary)), soe_unaccent(lower(${c.description}))) >= ${SIMILAR})
      ORDER BY sim DESC LIMIT 3`);
    const similar = (r.rows as { id: string; live_title: string; sim: number }[]).map((x) => ({ id: x.id, name: x.live_title, similarity: Math.round(Number(x.sim) * 100) / 100 }));
    if (similar.length) warnings.push(issue("similar_skill", "SKILL.md#name", `Tên hoặc mô tả gần giống skill đã xuất bản: "${similar[0]!.name}".`, "Xem skill đó trước. Nếu đây là bản mới của nó, đánh dấu \"phiên bản mới của skill\" (replaces); nếu khác thì đổi tên, mô tả cho rõ.", { similar }));
  }
  return { errors, warnings };
}

/** Rules of the optional fields of the skill page (redesign 16/12). All rule-based: nothing here asks an AI. */
async function checkExtras(ctx: Parameters<PostKind<SkillContent>["check"]>[0], c: SkillContent, errors: PostIssue[], warnings: PostIssue[]) {
  if (!c.sample_prompts.length) warnings.push(issue("prompts_missing", "sample_prompts", "Chưa có câu mẫu để người dùng nhờ AI.", "Thêm 2-3 câu người dùng có thể nói với AI để dùng skill, ví dụ \"Làm báo giá cho 30 user\"."));
  c.sample_prompts.forEach((t, i) => { if (t.length > PROMPT_MAX) errors.push(issue("prompt_too_long", `sample_prompts.${i}`, `Câu mẫu thứ ${i + 1} dài ${t.length} ký tự, tối đa ${PROMPT_MAX}.`, "Viết câu ngắn như lời nói thường.")); });
  const e = c.example;
  if (!e) warnings.push(issue("example_missing", "example", "Chưa có ví dụ thực tế.", "Thêm một ví dụ: người dùng nói gì, AI làm các bước nào, kết quả ra sao. Dùng tên khách giả."));
  else {
    if (!e.user_says) errors.push(issue("example_user_says_required", "example.user_says", "Ví dụ chưa có câu người dùng nói.", "Điền câu người dùng nói với AI."));
    if (!e.steps.length) errors.push(issue("example_steps_required", "example.steps", "Ví dụ chưa có bước nào AI làm.", "Liệt kê 2-4 bước AI làm, ví dụ \"Đọc bảng giá\"."));
    if (e.steps.some((x) => !x.text)) errors.push(issue("example_step_incomplete", "example.steps", "Có bước của ví dụ chưa có nội dung.", "Điền nội dung bước hoặc xoá bước đó."));
    if (e.result_file && !c.files.some((f) => f.path === e.result_file)) errors.push(issue("example_result_file_missing", "example.result_file", `Kết quả ví dụ lấy từ "${e.result_file}" nhưng gói không có file này.`, "Thêm file vào gói hoặc chọn file khác.", { ref: e.result_file }));
    if (!e.result_file && !e.result_text) warnings.push(issue("example_result_missing", "example", "Ví dụ chưa có kết quả.", "Chọn một file kết quả trong gói (ví dụ examples/...md) hoặc viết kết quả ngắn."));
    if (hasEmail([e.user_says, e.result_text].join("\n"))) warnings.push(issue("example_contains_email", "example", "Ví dụ có địa chỉ email.", "Dùng tên và thông tin khách giả trong ví dụ."));
  }
  c.stop_conditions.forEach((t, i) => { if (t.length > PROMPT_MAX) errors.push(issue("stop_too_long", `stop_conditions.${i}`, `Điểm dừng thứ ${i + 1} dài ${t.length} ký tự, tối đa ${PROMPT_MAX}.`, "Viết ngắn gọn một điều kiện.")); });
  if (!c.side_effects) warnings.push(issue("side_effects_missing", "side_effects", "Chưa nói skill có tự gửi hay ghi dữ liệu không.", "Chọn \"Chỉ soạn\" hoặc \"Có gửi hoặc ghi dữ liệu\" để người dùng và người duyệt biết."));
  else if (c.side_effects === "writes" && !c.stop_conditions.length) errors.push(issue("stop_required", "stop_conditions", "Skill có gửi hoặc ghi dữ liệu nhưng chưa nêu khi nào dừng lại hỏi.", "Thêm ít nhất một điểm dừng, ví dụ \"Trước khi gửi email cho khách\"."));
  const found = findSecrets(extrasText(c));
  if (found.length) errors.push(issue("secret_found", "example", `Có chuỗi giống key/token/khoá riêng (${found.join(", ")}) trong câu mẫu, ví dụ hoặc điểm dừng.`, "Xoá chuỗi đó, thay bằng chỗ giữ chỗ như <API_KEY>.", { kinds: found }));
  if (!c.knowledge_sources.length) return;
  const r = await ctx.db.execute(sql`SELECT id, live_title, live_at FROM posts WHERE /*scope:system*/ id = ANY(${`{${c.knowledge_sources.join(",")}}`}::uuid[]) AND kind = 'article' AND status = 'published' AND archived_at IS NULL AND deleted_at IS NULL`);
  const live = new Map((r.rows as { id: string; live_title: string; live_at: Date | string | null }[]).map((x) => [x.id, x]));
  for (const id of c.knowledge_sources) if (!live.has(id)) errors.push(issue("source_invalid", "knowledge_sources", `Bài Knowledge ${id} không có hoặc chưa xuất bản.`, "Chỉ gắn bài Knowledge đang xuất bản, hoặc bỏ bài này khỏi danh sách nguồn.", { post_id: id }));
  // Stale source (R17-SH): the package is older than a newer published version of a source article. "Older" counts from when the files were
  // last sent (`package_at`); content saved before that field existed falls back to the last publish of the skill.
  let since: number | null = c.package_at ? new Date(c.package_at).getTime() : null;
  if (since === null && ctx.postId) {
    const me = (await ctx.db.execute(sql`SELECT live_at FROM posts WHERE /*scope:system*/ id = ${ctx.postId}::uuid AND published_version IS NOT NULL`)).rows[0] as { live_at: Date | string | null } | undefined;
    if (me?.live_at) since = new Date(me.live_at).getTime();
  }
  if (since === null) return;
  for (const a of live.values()) {
    if (!a.live_at || new Date(a.live_at).getTime() <= since) continue;
    const days = Math.max(1, Math.round((new Date(a.live_at).getTime() - since) / 86_400_000));
    warnings.push(issue("source_updated_since", "knowledge_sources", `Gói cũ hơn bài Knowledge "${a.live_title}" ${days} ngày.`, "Mở bài xem đã đổi gì, rồi cập nhật các file trong gói chép từ bài này trước khi gửi.", { post_id: a.id, days }));
  }
}

/** Author of the post being sent (the actor may be a reviewer); a new post has no row yet: the actor is the author. */
async function postAuthor(db: Executor, postId: string | null, fallback: string): Promise<string> {
  if (!postId) return fallback;
  const r = await db.execute(sql`SELECT author_id FROM posts WHERE /*scope:system*/ id = ${postId}::uuid`);
  return (r.rows[0] as { author_id: string } | undefined)?.author_id ?? fallback;
}

/** `replaces` must be a live skill of the same author (Dương 04/12). Returns the message, or null when it is fine. */
async function replacesProblem(db: Executor, replaces: string, authorId: string, postId: string | null): Promise<string | null> {
  const r = await db.execute(sql`SELECT author_id FROM posts WHERE /*scope:system*/ id = ${replaces}::uuid AND kind = 'skill' AND status = 'published' AND archived_at IS NULL AND deleted_at IS NULL AND id <> ${postId ?? "00000000-0000-0000-0000-000000000000"}::uuid`);
  const row = r.rows[0] as { author_id: string } | undefined;
  if (!row) return "Skill được đánh dấu thay thế không có hoặc chưa xuất bản.";
  if (row.author_id !== authorId) return "Chỉ chọn được skill do chính bạn là tác giả.";
  return null;
}

const MD_FILE_CAP = 4000;
const MD_TOTAL_CAP = 60_000;

const skill: PostKind<SkillContent> = {
  kind: "skill",
  menu: "aihub",
  label: "skill AI Hub",
  perms: { read: "aihub:skill:read", post: "aihub:skill:post", review: "aihub:skill:review" },
  guestFacet: null,
  derivedFields: ["name", "description", "package_at"],
  parse,
  summarize: (c) => ({
    title: c.name,
    summary: c.description,
    tags: c.tags,
    text: [c.display_name ?? "", skillMd(c)?.content ?? "", c.files.map((f) => f.path).join(" "), extrasText(withExtras(c))].join("\n"),
    facets: { name: c.name, display_name: c.display_name || null, group: c.group, clients: c.clients, version: c.version, replaces: c.replaces, icon: c.icon ?? null, knowledge_sources: c.knowledge_sources ?? [] },
  }),
  check,
  webPath: (id) => `/ai-hub/${idToPath(id)}`,
  markdown: (c) => {
    const meta = [c.group ? GROUP_LABEL[c.group] : null, `v${c.version}`, c.clients.length ? `client: ${c.clients.join(", ")}` : null, c.tags.length ? `thẻ: ${c.tags.join(", ")}` : null].filter(Boolean).join(" · ");
    let left = MD_TOTAL_CAP;
    const others = c.files
      .filter((f) => f.path !== "SKILL.md" && fileKind(f.path) === "text")
      .map((f) => {
        const t = f.content.slice(0, Math.min(MD_FILE_CAP, left));
        left -= t.length;
        return `### ${f.path}${t.length < f.content.length ? " (cắt bớt)" : ""}\n\`\`\`\n${t}\n\`\`\``;
      });
    const x = withExtras(c);
    const ex = x.example;
    const extras = [
      x.sample_prompts.length ? `## Câu mẫu\n${x.sample_prompts.map((t) => `- ${t}`).join("\n")}` : "",
      ex ? [`## Ví dụ`, `Người dùng nói: ${ex.user_says}`, ...ex.steps.map((s, i) => `${i + 1}. ${s.text}${s.detail ? ` (${s.detail})` : ""}`), ex.result_file ? `Kết quả: ${ex.result_file}` : "", ex.result_text ? `Kết quả:\n${ex.result_text}` : ""].filter(Boolean).join("\n") : "",
      x.stop_conditions.length ? `## Dừng lại hỏi khi\n${x.stop_conditions.map((t) => `- ${t}`).join("\n")}` : "",
      x.side_effects ? `Tự gửi hoặc ghi dữ liệu: ${x.side_effects === "writes" ? "có" : "không, chỉ soạn"}` : "",
      x.knowledge_sources.length ? `Bài Knowledge nguồn (id): ${x.knowledge_sources.join(", ")}` : "",
    ];
    return [`# ${c.display_name || c.name || "(chưa có name)"}`, c.display_name ? `Tên skill: ${c.name}` : "", `_${meta}_`, c.change_note ? `Ghi chú thay đổi: ${c.change_note}` : "", ...extras, `Cây file: ${c.files.map((f) => f.path).join(", ")}`, `## SKILL.md\n${skillMd(c)?.content ?? ""}`, ...others].filter(Boolean).join("\n\n");
  },
  fileIds: () => [],
  async beforePublish(ctx, c) {
    if (c.replaces) {
      const problem = await replacesProblem(ctx.db, c.replaces, await postAuthor(ctx.db, ctx.postId, ""), ctx.postId);
      if (problem) throw new AppError("validation_error", problem, { reason: "check_failed", errors: [issue("replaces_invalid", "replaces", problem, "Trả lại để tác giả bỏ đánh dấu, hoặc chọn skill do chính họ là tác giả.")], warnings: [] });
    }
    if (!c.name) return;
    const r = await ctx.db.execute(sql`SELECT id FROM posts WHERE /*scope:system*/ kind = 'skill' AND status = 'published' AND archived_at IS NULL AND deleted_at IS NULL AND live_title = ${c.name} AND id <> ${ctx.postId}::uuid`);
    const other = (r.rows[0] as { id: string } | undefined)?.id;
    if (!other) return;
    if (c.replaces !== other) throw new AppError("conflict", `Đã có skill xuất bản tên "${c.name}". Trả lại để tác giả đổi tên, hoặc để tác giả đánh dấu đây là phiên bản mới của skill đó.`, { reason: "skill_name_taken", existing_post_id: other });
    await ctx.db.execute(sql`UPDATE posts SET archived_at = now(), updated_at = now(), version = version + 1 WHERE /*scope:system*/ id = ${other}::uuid`);
  },
};

registerKind(skill);
export const skillKind = skill as unknown as PostKind;
