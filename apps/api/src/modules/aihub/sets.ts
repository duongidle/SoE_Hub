import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { newId, type Executor } from "@soe/db";
import { defineCommand, defineQuery } from "../../core/registry";
import { liveFilter, viewerOf } from "../publish/engine";
import type { Viewer } from "../publish/types";
import { skillKind, SKILL_ICONS, withExtras, type SkillContent } from "./kind";
import { recordDownload } from "./downloads";
import { packSetZip } from "./package";

/**
 * AI Hub, R17-SH: "Team chọn" flag, skill sets ("bộ skill theo vai trò", "Cài cả bộ") and the numbers of the home page.
 * Admin and the people who review AI Hub manage sets and the flag. Admin holds no review right, so the registry only asks for the read right and
 * `requireManage` decides (same as reading paths of Knowledge). A viewer only ever gets the skills they can read (`liveFilter`): counts, names, zip.
 */
type Raw = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const Id = z.uuid();
export const SET_TONES = ["accent", "ok", "warn", "info"] as const;
export const SET_ICONS_MAX = 3;
export const SET_SKILLS_MAX = 12;
const k = skillKind;

async function requireManage(ctx: Parameters<typeof viewerOf>[0]): Promise<Viewer> {
  const v = await viewerOf(ctx);
  if (!v.roles.includes("admin") && !v.permissions.has(k.perms.review)) throw new AppError("forbidden", "Chỉ Admin và người duyệt AI Hub quản lý bộ skill và Team chọn.");
  return v;
}

const arr = (xs: string[]) => `{${xs.join(",")}}`;

/** The skills of these ids the viewer can read now, keyed by id. */
async function readable(db: Executor, v: Viewer, ids: string[]): Promise<Map<string, Raw>> {
  const out = new Map<string, Raw>();
  if (!ids.length) return out;
  const r = await db.execute(sql`SELECT p.id, p.live_title AS name, p.live_facets FROM posts p WHERE /*scope:system*/ ${liveFilter(v, k)} AND p.id = ANY(${arr(ids)}::uuid[])`);
  for (const x of r.rows as Raw[]) out.set(x.id, x);
  return out;
}

const skillBrief = (x: Raw) => ({ id: x.id, name: x.name, display_name: x.live_facets?.display_name ?? null, icon: x.live_facets?.icon ?? null });

/** A set as the viewer sees it; with `manage` also the skills nobody can read yet (marked `live: false`) so the editor shows what is in the list. */
async function viewSets(db: Executor, v: Viewer, rows: Raw[], manage: boolean) {
  const ids = [...new Set(rows.flatMap((s) => s.skill_ids as string[]))];
  const live = await readable(db, v, ids);
  const names = new Map<string, string | null>();
  if (manage && ids.length) for (const x of (await db.execute(sql`SELECT p.id, COALESCE(p.live_title, (SELECT v.title FROM post_versions v WHERE v.post_id = p.id ORDER BY v.version DESC LIMIT 1)) AS live_title FROM posts p WHERE /*scope:system*/ p.id = ANY(${arr(ids)}::uuid[])`)).rows as Raw[]) names.set(x.id, x.live_title);
  return rows
    .map((s) => {
      const skills = (s.skill_ids as string[]).map((id) => live.get(id)).filter((x): x is Raw => !!x).map(skillBrief);
      const icons = (s.icons as string[]).length ? (s.icons as string[]) : skills.map((x) => x.icon).filter((x): x is string => !!x).slice(0, SET_ICONS_MAX);
      return {
        id: s.id, name: s.name, description: s.description, tone: s.tone, icons, skill_count: skills.length, skills, enabled: s.enabled, position: s.position, version: s.version,
        ...(manage ? { items: (s.skill_ids as string[]).map((id) => ({ id, name: names.get(id) ?? null, live: live.has(id) })) } : {}),
      };
    })
    .filter((s) => manage || s.skill_count > 0);
}

const slug = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "bo-skill";

export function setOperations() {
  return [
    defineQuery({
      name: "skill.set.list",
      summary: "Bộ skill theo vai trò (AI Hub): tên, mô tả, tông màu, tối đa 3 icon, số skill và danh sách skill tôi đọc được, theo thứ tự. Bộ không có skill nào tôi đọc được thì ẩn.",
      description: "manage=true (Admin và người duyệt AI Hub): thêm bộ đã tắt và `items` = mọi skill trong danh sách kèm `live` (đang đọc được hay chưa). `tone`: accent | ok | warn | info. Cài cả bộ: `skill.set.download`.",
      permission: "aihub:skill:read",
      aiAllowed: true,
      input: z.object({ manage: z.preprocess((x) => (x === "true" || x === "1" ? true : x === "false" || x === "0" ? false : x), z.boolean()).default(false) }),
      http: { method: "GET", path: "/aihub/sets" },
      handler: async (ctx, i) => {
        const v = i.manage ? await requireManage(ctx) : await viewerOf(ctx);
        const r = await ctx.db.execute(sql`SELECT * FROM skill_sets WHERE /*scope:system*/ deleted_at IS NULL ${i.manage ? sql`` : sql`AND enabled`} ORDER BY position, created_at, id`);
        return { items: await viewSets(ctx.db, v, r.rows as Raw[], i.manage) };
      },
    }),
    defineCommand({
      name: "skill.set.save",
      summary: "Tạo bộ skill, hoặc sửa một bộ (gửi id, chỉ trường cần đổi). Admin và người duyệt AI Hub.",
      description: "`skill_ids`: thứ tự skill trong bộ (tối đa 12, không trùng, phải là skill có thật). Khi sửa, `skill_ids` thay cả danh sách. `icons`: tối đa 3 icon trong bộ icon skill; để trống thì lấy icon của các skill đầu. `tone`: accent | ok | warn | info. `position` nhỏ hơn thì hiện trước. `version` (tuỳ chọn, khi sửa): số phiên bản đang xem; lệch thì lỗi conflict, không ghi đè.",
      permission: "aihub:skill:read",
      aiAllowed: true,
      input: z.strictObject({
        id: Id.optional(), name: z.string().min(1).max(60).optional(), description: z.string().max(200).optional(), tone: z.enum(SET_TONES).optional(),
        icons: z.array(z.enum(SKILL_ICONS)).max(SET_ICONS_MAX).optional(), skill_ids: z.array(Id).max(SET_SKILLS_MAX).optional(), enabled: z.boolean().optional(), position: z.number().int().min(0).max(10000).optional(),
        version: z.number().int().min(1).optional(),
      }),
      http: { method: "POST", path: "/aihub/sets" },
      handler: async (ctx, i) => {
        const v = await requireManage(ctx);
        const me = v.userId;
        if (i.skill_ids) {
          if (new Set(i.skill_ids).size !== i.skill_ids.length) throw new AppError("validation_error", "Một skill chỉ xuất hiện một lần trong bộ.", { reason: "duplicate_skill" });
          if (i.skill_ids.length) {
            const r = await ctx.db.execute(sql`SELECT id FROM posts WHERE /*scope:system*/ kind = 'skill' AND deleted_at IS NULL AND id = ANY(${arr(i.skill_ids)}::uuid[])`);
            const ok = new Set((r.rows as { id: string }[]).map((x) => x.id));
            const bad = i.skill_ids.filter((x) => !ok.has(x));
            if (bad.length) throw new AppError("validation_error", "Có skill không tồn tại trong bộ.", { reason: "skill_not_found", ids: bad });
          }
        }
        const icons = i.icons ? [...new Set(i.icons)] : undefined;
        const get = async (id: string) => (await viewSets(ctx.db, v, (await ctx.db.execute(sql`SELECT * FROM skill_sets WHERE /*scope:system*/ id = ${id}::uuid`)).rows as Raw[], true))[0];
        if (!i.id) {
          if (!i.name || !i.skill_ids) throw new AppError("validation_error", "Bộ mới cần tên và danh sách skill.", { reason: "name_skills_required" });
          const id = newId();
          await ctx.db.execute(sql`INSERT INTO skill_sets (id, name, description, tone, icons, skill_ids, enabled, position, created_by, updated_by)
            VALUES (${id}::uuid, ${i.name.trim()}, ${(i.description ?? "").trim()}, ${i.tone ?? "accent"}, ${arr(icons ?? [])}::text[], ${arr(i.skill_ids)}::uuid[], ${i.enabled ?? true}, ${i.position ?? 0}, ${me}::uuid, ${me}::uuid)`);
          ctx.audit({ type: "skill_set", id, details: { action: "create" } });
          return get(id);
        }
        const cur = (await ctx.db.execute(sql`SELECT id, version FROM skill_sets WHERE /*scope:system*/ id = ${i.id}::uuid AND deleted_at IS NULL FOR UPDATE`)).rows[0] as { version: number } | undefined;
        if (!cur) throw new AppError("not_found", "Không tìm thấy bộ skill.");
        if (i.version !== undefined && i.version !== cur.version) throw new AppError("conflict", "Bộ skill vừa được người khác sửa. Tải lại rồi sửa tiếp.", { reason: "version_mismatch", current_version: cur.version });
        const set: ReturnType<typeof sql>[] = [sql`updated_at = now()`, sql`updated_by = ${me}::uuid`, sql`version = version + 1`];
        if (i.name !== undefined) set.push(sql`name = ${i.name.trim()}`);
        if (i.description !== undefined) set.push(sql`description = ${i.description.trim()}`);
        if (i.tone !== undefined) set.push(sql`tone = ${i.tone}`);
        if (icons) set.push(sql`icons = ${arr(icons)}::text[]`);
        if (i.skill_ids) set.push(sql`skill_ids = ${arr(i.skill_ids)}::uuid[]`);
        if (i.enabled !== undefined) set.push(sql`enabled = ${i.enabled}`);
        if (i.position !== undefined) set.push(sql`position = ${i.position}`);
        await ctx.db.execute(sql`UPDATE skill_sets SET ${sql.join(set, sql`, `)} WHERE /*scope:system*/ id = ${i.id}::uuid`);
        ctx.audit({ type: "skill_set", id: i.id, details: { action: "save" } });
        return get(i.id);
      },
    }),
    defineCommand({
      name: "skill.set.reorder",
      summary: "Đổi thứ tự các bộ skill: gửi danh sách id theo thứ tự mới; `position` của từng bộ thành vị trí trong danh sách (một lần ghi). Admin và người duyệt AI Hub.",
      permission: "aihub:skill:read",
      aiAllowed: false,
      input: z.strictObject({ ids: z.array(Id).min(1).max(200) }),
      http: { method: "POST", path: "/aihub/sets/reorder" },
      handler: async (ctx, i) => {
        await requireManage(ctx);
        if (new Set(i.ids).size !== i.ids.length) throw new AppError("validation_error", "Một bộ chỉ xuất hiện một lần.", { reason: "duplicate_id" });
        await ctx.db.execute(sql`UPDATE skill_sets t SET position = v.ord - 1, updated_at = now(), updated_by = ${ctx.actor.userId}::uuid FROM unnest(${arr(i.ids)}::uuid[]) WITH ORDINALITY AS v(id, ord) WHERE /*scope:system*/ t.id = v.id AND t.deleted_at IS NULL`);
        ctx.audit({ type: "skill_set", id: i.ids[0]!, details: { action: "reorder", count: i.ids.length } });
        return { ids: i.ids };
      },
    }),
    defineCommand({
      name: "skill.set.delete",
      summary: "Xoá một bộ skill (các skill trong bộ giữ nguyên). Admin và người duyệt AI Hub.",
      permission: "aihub:skill:read",
      aiAllowed: false,
      input: z.object({ id: Id }),
      http: { method: "DELETE", path: "/aihub/sets/:id" },
      handler: async (ctx, i) => {
        await requireManage(ctx);
        const r = await ctx.db.execute(sql`UPDATE skill_sets SET deleted_at = now(), deleted_by = ${ctx.actor.userId}::uuid, updated_at = now(), version = version + 1 WHERE /*scope:system*/ id = ${i.id}::uuid AND deleted_at IS NULL`);
        if (!r.rowCount) throw new AppError("not_found", "Không tìm thấy bộ skill.");
        ctx.audit({ type: "skill_set", id: i.id, details: { action: "delete" } });
        return { id: i.id, deleted: true };
      },
    }),
    defineCommand({
      name: "skill.set.download",
      summary: "Cài cả bộ: tải một file zip chứa thư mục của từng skill trong bộ (chỉ skill tôi đọc được), trả base64. Mỗi skill tính một lượt tải như tải lẻ.",
      description: "Giải nén vào ~/.claude/skills/: mỗi skill một thư mục `<name>/` có SKILL.md. Không có skill nào đọc được thì báo not_found.",
      permission: "aihub:skill:read",
      aiAllowed: false,
      audit: "always",
      input: z.object({ id: Id }),
      http: { method: "POST", path: "/aihub/sets/:id/download" },
      handler: async (ctx, i) => {
        const v = await viewerOf(ctx);
        const s = (await ctx.db.execute(sql`SELECT name, skill_ids FROM skill_sets WHERE /*scope:system*/ id = ${i.id}::uuid AND deleted_at IS NULL AND enabled`)).rows[0] as Raw | undefined;
        if (!s) throw new AppError("not_found", "Không tìm thấy bộ skill.");
        const ids = s.skill_ids as string[];
        const r = await ctx.db.execute(sql`SELECT p.id, pv.content FROM posts p JOIN post_versions pv ON pv.post_id = p.id AND pv.version = p.published_version
          WHERE /*scope:system*/ ${liveFilter(v, k)} AND p.id = ANY(${arr(ids)}::uuid[])`);
        const byId = new Map((r.rows as Raw[]).map((x) => [x.id as string, withExtras(x.content as SkillContent)]));
        const skills = ids.filter((id) => byId.has(id)).map((id) => ({ id, content: byId.get(id)! }));
        if (!skills.length) throw new AppError("not_found", "Không có skill nào trong bộ mà bạn đọc được.");
        const zip = await packSetZip(skills.map((x) => ({ name: x.content.name, files: x.content.files })));
        for (const x of skills) await recordDownload(ctx.db, x.id, ctx.actor.userId);
        return { filename: `${slug(s.name as string)}.zip`, content_type: "application/zip", size_bytes: zip.length, skill_count: skills.length, skills: skills.map((x) => ({ id: x.id, name: x.content.name })), content_base64: zip.toString("base64"), install: { claude_code: "unzip -o <file>.zip -d ~/.claude/skills/" } };
      },
    }),
    defineCommand({
      name: "skill.package.team_pick",
      summary: "Bật hoặc tắt nhãn \"Team chọn\" của một skill đang xuất bản. Admin và người duyệt AI Hub.",
      permission: "aihub:skill:read",
      aiAllowed: false,
      input: z.object({ id: Id, pick: z.boolean().default(true) }),
      http: { method: "POST", path: "/aihub/skills/:id/team-pick" },
      handler: async (ctx, i) => {
        await requireManage(ctx);
        const p = (await ctx.db.execute(sql`SELECT status, archived_at FROM posts WHERE /*scope:system*/ id = ${i.id}::uuid AND kind = 'skill' AND deleted_at IS NULL FOR UPDATE`)).rows[0] as Raw | undefined;
        if (!p) throw new AppError("not_found", "Không tìm thấy skill.");
        if (i.pick && (p.status !== "published" || p.archived_at)) throw new AppError("validation_error", "Chỉ chọn được skill đang xuất bản.", { reason: "not_published" });
        await ctx.db.execute(sql`UPDATE posts SET team_pick = ${i.pick} WHERE /*scope:system*/ id = ${i.id}::uuid`);
        ctx.audit({ type: "post", id: i.id, details: { action: "team_pick", pick: i.pick } });
        return { id: i.id, team_pick: i.pick };
      },
    }),
    defineQuery({
      name: "skill.hub.summary",
      summary: "Số liệu đầu trang AI Hub: tổng skill đang xuất bản tôi thấy, số người đang dùng (người tải skill, không trùng), số skill Team chọn.",
      permission: "aihub:skill:read",
      aiAllowed: true,
      input: z.object({}),
      http: { method: "GET", path: "/aihub/summary" },
      handler: async (ctx) => {
        const v = await viewerOf(ctx);
        const a = (await ctx.db.execute(sql`SELECT count(*)::int AS skills, count(*) FILTER (WHERE p.team_pick)::int AS team_picks FROM posts p WHERE /*scope:system*/ ${liveFilter(v, k)}`)).rows[0] as Raw;
        const u = (await ctx.db.execute(sql`SELECT count(DISTINCT d.user_id)::int AS n FROM skill_downloads d JOIN posts p ON p.id = d.post_id WHERE /*scope:system*/ ${liveFilter(v, k)}`)).rows[0] as Raw;
        return { skills_total: Number(a.skills), users_total: Number(u.n), team_picks: Number(a.team_picks) };
      },
    }),
  ];
}
