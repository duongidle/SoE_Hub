import { and, eq, sql, type SQL } from "drizzle-orm";
import { assertFileDownload } from "../system/file-gate";
import { z } from "zod";
import { AppError, idToPath } from "@soe/shared";
import { newId, commentVersions, comments, wsTasks, type Executor } from "@soe/db";
import { AccessContext, PrincipalLoader, systemScope } from "../../auth/access";
import type { Config } from "../../config";
import type { StorageDriver } from "../../storage/types";
import { defineCommand, defineQuery } from "../../core/registry";
import { addAnchorMark, anchorState, AnchorIn, AnchorRangeIn, collectAnchors, type AnchorRangeT, type AnchorT } from "./comment-anchors";
import { freshMentions } from "./content-mentions";
import { CommentFileOut, commentFiles, MAX_COMMENT_FILES, setCommentFiles, trashCommentFiles } from "./comment-files";
import { emitComment, emitContentMention } from "./events";
import { addNoteAnchor, loadList } from "./lists";
import { assertRowSeen } from "./row-access";
import { addContentAnchor, assertPeople, insertWatcher, isOpen, loadTask, MAX_WATCHERS, rightsOf, watcherIds, type Ctx } from "./tasks";
import { fold } from "./quick-add";
import { recomputePrivacy, viewerOf } from "./visibility";

/**
 * Comments (design module10 6): one engine for a task, a list and a row of a Datahub table. Who sees the object sees its comments and may write
 * (permission `workspace:task:*`, decided when coding: the rule is "whoever sees the object", the object check below is the real gate). Nobody edits or deletes
 * another person's comment. Two levels only (a root and its answers). A mention must name a person who sees the object, or the call fails (so nobody learns
 * of an object by being named). The text lives only here: the audit log and the events carry ids and a short excerpt, never the whole text of a private task.
 */
export const OBJECT_TYPES = ["task", "list", "row"] as const;
export type ObjectType = (typeof OBJECT_TYPES)[number];
const Id = z.uuid();
const MAX_BODY = 10_000;
const MAX_MENTIONS = 20;
const MAX_LIST = 1000;
const EXCERPT = 160;
const MENTIONABLE_MAX = 20;

interface Target {
  type: ObjectType;
  id: string;
  /** The Datahub table of a row. */
  tableId: string | null;
  /** A task opened FROM the row it is attached to (design 4, rule 7): `"attached"` = the row the task is attached to (a comment already written). */
  viaRow?: string;
}

interface Seen {
  label: string;
  link: string;
  /** Who is told about a new comment besides the ones named or answered (task: giver, receiver, followers; list: its managers; row: nobody). */
  audience: string[];
  isPrivate: boolean;
}

/** A context that acts as another person, to ask the same access questions the person's own call would ask. */
const asUser = (ctx: Ctx, userId: string): Ctx => {
  const actor = { ...ctx.actor, userId };
  return { ...ctx, actor, access: new AccessContext(actor, ctx.db, new PrincipalLoader(ctx.db)) } as Ctx;
};

const isNotFound = (e: unknown): boolean => e instanceof AppError && (e.code === "not_found" || e.code === "forbidden" || e.code === "unauthenticated");

/** What the person sees of the object, or null. A task is seen by the shared visibility, or (a public one) through the row it is attached to. */
async function seeObject(c: Ctx, t: Target): Promise<Seen | null> {
  try {
    const v = await viewerOf(c);
    if (!v.member) return null;
    if (t.type === "task") {
      let rowId = t.viaRow;
      if (rowId === "attached") {
        const [a] = await c.db.select({ rowId: wsTasks.rowId }).from(wsTasks).where(and(systemScope(), eq(wsTasks.id, t.id))).limit(1);
        rowId = a?.rowId ?? undefined;
      }
      const row = await loadTask(c, v, t.id, rowId);
      const w = await c.db.execute(sql`SELECT user_id FROM ws_task_watchers WHERE /*scope:system*/ task_id = ${row.id}::uuid`);
      const audience = row.isPrivate ? [] : [...new Set([row.assignerId, ...(row.assigneeId ? [row.assigneeId] : []), ...(w.rows as { user_id: string }[]).map((x) => x.user_id)])];
      return { label: row.name, link: `/workhub?viec=${idToPath(row.id)}`, audience, isPrivate: row.isPrivate };
    }
    if (t.type === "list") {
      const l = await loadList(c, t.id, "open");
      const m = await c.db.execute(sql`SELECT user_id FROM ws_list_members WHERE /*scope:system*/ list_id = ${t.id}::uuid AND role = 'manager'`);
      return { label: l.list.name, link: `/workhub?list=${idToPath(t.id)}`, audience: [...new Set([l.list.ownerId, ...(m.rows as { user_id: string }[]).map((x) => x.user_id)])], isPrivate: false };
    }
    if (!t.tableId) return null;
    await assertRowSeen(c, t.tableId, t.id);
    const r = await c.db.execute(sql`SELECT t.name, t.role_set, (SELECT r.data ->> c.key FROM dh_rows r JOIN dh_columns c ON c.table_id = r.table_id AND c.role = 'ten_cong_ty' AND c.deleted_at IS NULL WHERE /*scope:system*/ r.id = ${t.id}::uuid LIMIT 1) AS title
      FROM dh_tables t WHERE /*scope:system*/ t.id = ${t.tableId}::uuid`);
    const x = r.rows[0] as { name: string; role_set: string | null; title: string | null } | undefined;
    return { label: x?.title || x?.name || "dòng", link: x?.role_set === "deals" ? `/quan-ly-deal/${idToPath(t.tableId)}` : `/datahub/bang/${idToPath(t.tableId)}`, audience: [], isPrivate: false };
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

const gone = (t: Target): AppError => new AppError("not_found", t.type === "task" ? "Không tìm thấy việc này." : t.type === "list" ? "Không tìm thấy list này." : "Không tìm thấy dòng này.");

const forOthers = (t: Target): Target => (t.type === "task" ? { ...t, viaRow: "attached" } : t);

async function mustSee(ctx: Ctx, t: Target): Promise<Seen> {
  const s = await seeObject(ctx, t);
  if (!s) throw gone(t);
  return s;
}

/** Every named person must see the object, or the call fails and says who (design 6: "báo lỗi ngay ở ô nhập"). */
async function checkMentions(ctx: Ctx, t: Target, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const blind: string[] = [];
  // Another person sees a task attached to a row also through that row (as before), so their check uses the attached row.
  const other = forOthers(t);
  await Promise.all(ids.map(async (id) => ((await seeObject(asUser(ctx, id), other)) ? undefined : void blind.push(id))));
  if (blind.length > 0) throw new AppError("validation_error", "Có người được nhắc tên không xem được nội dung này.", { reason: "mention_cannot_see", user_ids: blind });
}

/**
 * A comment of a task that names people (Dương 18/12): the people named who are not in the task (not the giver, the receiver, the current approver or a follower) become followers, in the same
 * transaction. A person who already sees the task is always allowed; a person who does not see it is allowed only when the writer may add followers (the giver's side or the receiver) and the person is
 * in the writer's tree. A private task becomes public by this (the named person sees it), so it needs `confirm_public`. 20 followers: those who see the task are named without being added, the others are refused.
 * Returns the people to add; `applyWatchers` adds them. Anything that is not a task keeps the old rule (every person named must see the object).
 */
async function planMentions(ctx: Ctx, t: Target, ids: string[], confirmPublic: boolean | undefined): Promise<string[]> {
  if (t.type !== "task") { await checkMentions(ctx, t, ids); return []; }
  if (ids.length === 0) return [];
  const v = await viewerOf(ctx);
  const task = await loadTask(ctx, v, t.id);
  const r = await rightsOf(ctx, v, task);
  const cur = await watcherIds(ctx.db, task.id);
  const inTask = new Set([task.assignerId, ...(task.assigneeId ? [task.assigneeId] : []), ...(task.currentApproverId ? [task.currentApproverId] : []), ...cur]);
  const other = forOthers(t);
  const seen = await Promise.all(ids.map(async (id) => !!(await seeObject(asUser(ctx, id), other))));
  const blind = ids.filter((_, k) => !seen[k]);
  if (blind.length > 0 && !r.full && !r.isAssignee) throw new AppError("validation_error", "Có người được nhắc tên không xem được nội dung này.", { reason: "mention_cannot_see", user_ids: blind });
  if (blind.length > 0) {
    // Someone outside the writer's tree (or not using Workhub) cannot be added: the old refusal.
    try { await assertPeople(ctx, blind); } catch { throw new AppError("validation_error", "Có người được nhắc tên không xem được nội dung này.", { reason: "mention_cannot_see", user_ids: blind }); }
  }
  const add = ids.filter((id) => !inTask.has(id));
  if (add.length === 0) return [];
  const addBlind = add.filter((id) => blind.includes(id));
  if (!isOpen(task.status)) {
    if (addBlind.length > 0) throw new AppError("validation_error", "Việc đã đóng: không thêm được người theo dõi.", { reason: "task_closed" });
    return [];
  }
  const room = MAX_WATCHERS - cur.length;
  if (addBlind.length > room) throw new AppError("validation_error", `Tối đa ${MAX_WATCHERS} người theo dõi.`, { reason: "too_many_watchers" });
  const toAdd = [...addBlind, ...add.filter((id) => !blind.includes(id))].slice(0, Math.max(room, 0));
  if (toAdd.length > 0 && task.isPrivate && !confirmPublic) throw new AppError("validation_error", "Việc riêng tư sẽ thành việc công khi nhắc người khác. Xác nhận để tiếp tục.", { reason: "private_task_needs_confirm", user_ids: toAdd });
  return toAdd;
}

async function applyWatchers(ctx: Ctx, t: Target, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const v = await viewerOf(ctx);
  const task = await loadTask(ctx, v, t.id);
  let cur = await watcherIds(ctx.db, task.id);
  for (const id of ids) cur = (await insertWatcher(ctx, task, id, cur, { quiet: true })).watchers;
}

const excerpt = (s: string): string => (s.length > EXCERPT ? `${s.slice(0, EXCERPT - 1)}…` : s);

// ---- shapes -------------------------------------------------------------------------------------------------------------------------------------

const Body = z.string().trim().min(1, "Bình luận không được để trống.").max(MAX_BODY);
const Mentions = z.array(Id).max(MAX_MENTIONS).default([]);
const Obj = {
  object_type: z.enum(OBJECT_TYPES),
  object_id: Id,
  table_id: Id.optional().describe("Mã bảng Datahub, bắt buộc khi object_type là row."),
  row_id: Id.optional().describe("Chỉ với object_type = task: mở việc từ dòng Datahub nó gắn vào (người xem được dòng đọc và bình luận được việc công của dòng đó)."),
};

export const CommentOut = z.object({
  id: Id,
  object_type: z.enum(OBJECT_TYPES),
  object_id: Id,
  parent_id: Id.nullable(),
  author_id: Id.nullable(),
  author_name: z.string().nullable(),
  /** Empty when the comment was deleted. */
  body: z.string(),
  mentions: z.array(Id),
  created_at: z.string(),
  edited_at: z.string().nullable(),
  deleted: z.boolean(),
  deleted_at: z.string().nullable(),
  deleted_by: Id.nullable(),
  deleted_by_name: z.string().nullable(),
  /** `{ region, mark_id, quote }` of a comment on a piece of text (task: description | result; list: note), else null. */
  anchor: z.unknown().nullable(),
  /** From the live content: `ok`, `changed` (đoạn gốc đã đổi), `removed` (đoạn đã bị xoá); null without an anchor. */
  anchor_state: z.enum(["ok", "changed", "removed"]).nullable(),
  /** The words the mark covers now (null when removed). */
  anchor_current: z.string().nullable(),
  resolved: z.boolean(),
  files: z.array(CommentFileOut),
});
type CommentOutT = z.infer<typeof CommentOut>;

interface DbComment {
  id: string; object_type: ObjectType; object_id: string; table_id: string | null; parent_id: string | null; created_by: string | null; author_name: string | null; body: string; mentions: string[];
  created_at: Date; edited_at: Date | null; deleted_at: Date | null; deleted_by: string | null; deleted_by_name: string | null; anchor: unknown; resolved: boolean;
}

const SELECT = sql`SELECT c.id, c.object_type, c.object_id, c.table_id, c.parent_id, c.created_by, u.full_name AS author_name, c.body, c.mentions, c.created_at, c.edited_at, c.deleted_at, c.deleted_by, d.full_name AS deleted_by_name, c.anchor, c.resolved
  FROM comments c LEFT JOIN users u ON u.id = c.created_by LEFT JOIN users d ON d.id = c.deleted_by`;

const iso = (d: Date | string | null): string | null => (d ? new Date(d).toISOString() : null);
const out = (r: DbComment): CommentOutT => ({
  id: r.id, object_type: r.object_type, object_id: r.object_id, parent_id: r.parent_id, author_id: r.created_by, author_name: r.author_name,
  body: r.deleted_at ? "" : r.body, mentions: r.deleted_at ? [] : r.mentions, created_at: iso(r.created_at)!, edited_at: iso(r.edited_at), deleted: r.deleted_at !== null, deleted_at: iso(r.deleted_at),
  deleted_by: r.deleted_by, deleted_by_name: r.deleted_by_name, anchor: r.anchor ?? null, anchor_state: null, anchor_current: null, resolved: r.resolved, files: [],
});

const targetOf = (i: { object_type: ObjectType; object_id: string; table_id?: string; row_id?: string }): Target => {
  if (i.object_type === "row" && !i.table_id) throw new AppError("validation_error", "Bình luận trên dòng cần mã bảng.", { reason: "table_required" });
  return { type: i.object_type, id: i.object_id, tableId: i.object_type === "row" ? (i.table_id ?? null) : null, ...(i.object_type === "task" && i.row_id ? { viaRow: i.row_id } : {}) };
};

/** A comment of an object the caller sees (the object check runs first, so a comment of an unseen object is not_found). */
async function loadComment(ctx: Ctx, id: string): Promise<{ row: DbComment; target: Target; seen: Seen }> {
  const r = await ctx.db.execute(sql`${SELECT} WHERE /*scope:system*/ c.id = ${id}::uuid`);
  const row = r.rows[0] as unknown as DbComment | undefined | undefined;
  if (!row) throw new AppError("not_found", "Không tìm thấy bình luận này.");
  const target: Target = { type: row.object_type, id: row.object_id, tableId: row.table_id, ...(row.object_type === "task" ? { viaRow: "attached" } : {}) };
  const seen = await seeObject(ctx, target);
  if (!seen) throw new AppError("not_found", "Không tìm thấy bình luận này.");
  return { row, target, seen };
}

/** Adds the live parts to comments: their files, and for a comment on a piece of text the state of its anchor against the content now (one place: `comment-anchors.ts`). */
async function decorate(ctx: Ctx, items: CommentOutT[]): Promise<CommentOutT[]> {
  const live = items.filter((x) => !x.deleted);
  const fmap = await commentFiles(ctx.db, live.map((x) => x.id));
  const marks = new Map<string, Map<string, string>>();
  const marksOf = async (type: ObjectType, id: string, region: string): Promise<Map<string, string>> => {
    const key = `${type}:${id}:${region}`;
    let m = marks.get(key);
    if (!m) {
      let doc: unknown = null;
      if (type === "task") doc = ((await ctx.db.execute(sql`SELECT content FROM ws_task_contents WHERE /*scope:system*/ task_id = ${id}::uuid AND region = ${region}`)).rows[0] as { content: unknown } | undefined)?.content;
      else if (type === "list") doc = ((await ctx.db.execute(sql`SELECT note FROM ws_lists WHERE /*scope:system*/ id = ${id}::uuid`)).rows[0] as { note: unknown } | undefined)?.note;
      m = collectAnchors(doc);
      marks.set(key, m);
    }
    return m;
  };
  for (const x of live) {
    x.files = fmap.get(x.id) ?? [];
    const a = AnchorIn.safeParse(x.anchor);
    if (!a.success) continue;
    const r = anchorState(a.data, await marksOf(x.object_type, x.object_id, a.data.region));
    x.anchor_state = r.state;
    x.anchor_current = r.current;
  }
  return items;
}

const oneOf = async (ctx: Ctx, id: string): Promise<CommentOutT> => (await decorate(ctx, [out((await ctx.db.execute(sql`${SELECT} WHERE /*scope:system*/ c.id = ${id}::uuid`)).rows[0] as unknown as DbComment)]))[0]!;

const ANCHOR_REGIONS_OF: Record<ObjectType, readonly string[]> = { task: ["description", "result"], list: ["note"], row: [] };

function checkAnchorShape(t: Target, region: string, parentId: string | undefined): void {
  if (parentId) throw new AppError("validation_error", "Trả lời không gắn vào đoạn chữ: chỉ bình luận gốc có neo.", { reason: "anchor_on_reply" });
  if (!ANCHOR_REGIONS_OF[t.type].includes(region)) throw new AppError("validation_error", "Không bình luận theo đoạn ở vùng này.", { reason: "anchor_region_invalid", object_type: t.type, region });
}

/**
 * A comment on a piece of text from ANY viewer of the object (design module10 6): the viewer sends the range they selected and the `version` of the content they see; the
 * SERVER puts the mark into the saved content, in the same transaction as the comment, without a new content version and without changing a word. A different version:
 * `conflict` (the viewer reloads). Rights: who sees the object (the caller has passed `mustSee`). Returns the anchor to keep on the comment.
 */
async function placeAnchor(ctx: Ctx, t: Target, a: AnchorRangeT, parentId: string | undefined): Promise<AnchorT> {
  checkAnchorShape(t, a.region, parentId);
  const markId = newId();
  const apply = (doc: unknown): unknown => {
    const next = addAnchorMark(doc, a.from, a.to, a.quote, markId);
    if (!next) throw new AppError("validation_error", "Đoạn đã chọn không còn khớp với nội dung. Tải lại rồi chọn lại.", { reason: "anchor_range_invalid" });
    return next;
  };
  if (t.type === "task") await addContentAnchor(ctx, t.id, a.region as "description" | "result", a.content_version, apply);
  else await addNoteAnchor(ctx, t.id, a.content_version, apply);
  return { region: a.region, mark_id: markId, quote: a.quote };
}

/**
 * People newly named with "@" in a saved Description, Result or list note (design module10 3.2, 7): compared with the text before the save, told only if they see the object
 * (the test a mention in a comment uses), never the one who saved, nobody for a private task. Silent for the ones who do not see it (the editor warned at the pick).
 */
export async function notifyContentMentions(ctx: Ctx, o: { type: "task" | "list"; id: string; region: "description" | "result" | "note"; before: unknown; after: unknown }): Promise<void> {
  const fresh = freshMentions(o.before, o.after, ctx.actor.userId);
  if (fresh.length === 0) return;
  const t: Target = { type: o.type, id: o.id, tableId: null };
  const seen = await seeObject(ctx, t);
  if (!seen || seen.isPrivate) return;
  const other = forOthers(t);
  const sees = await Promise.all(fresh.map(async (id) => ((await seeObject(asUser(ctx, id), other)) ? id : null)));
  const ids = sees.filter((x): x is string => x !== null);
  if (ids.length === 0) return;
  await emitContentMention(ctx, { object_type: o.type, object_id: o.id, region: o.region, object_label: seen.label, link: seen.link, author_id: ctx.actor.userId, mention_ids: ids, is_private: false });
}

/** An anchor is valid on a root comment of a task or a list, in a region of that object, and only when the mark is already in the saved content (so the text is highlighted for everyone). */
async function checkAnchor(ctx: Ctx, t: Target, a: AnchorT, parentId: string | undefined): Promise<void> {
  checkAnchorShape(t, a.region, parentId);
  const now = await ctx.db.execute(
    t.type === "task"
      ? sql`SELECT content AS doc FROM ws_task_contents WHERE /*scope:system*/ task_id = ${t.id}::uuid AND region = ${a.region}`
      : sql`SELECT note AS doc FROM ws_lists WHERE /*scope:system*/ id = ${t.id}::uuid`,
  );
  if (!collectAnchors((now.rows[0] as { doc: unknown } | undefined)?.doc).has(a.mark_id)) throw new AppError("validation_error", "Đoạn chữ này chưa được lưu: lưu nội dung rồi bình luận.", { reason: "anchor_mark_missing", mark_id: a.mark_id });
}

// ---- commands -----------------------------------------------------------------------------------------------------------------------------------

const READ = "workspace:task:read" as const;
const WRITE = "workspace:task:write" as const;

export function workspaceCommentOperations(cfg: Config, storage: StorageDriver) {
  return [
  defineQuery({
    name: "workspace.comment.list",
    summary: "Bình luận của một việc, list hoặc dòng Datahub, cũ trước mới sau; bình luận đã xoá vẫn có mặt (trống nội dung, kèm người xoá).",
    description: "Ai xem được đối tượng thì xem được bình luận (dòng Datahub theo khoá phân chia); không xem được: not_found. Trả tối đa 1000 bình luận, kèm tổng số bình luận chưa xoá (để hiện ở đầu ngăn). Bình luận theo đoạn có `anchor` và `anchor_state` (ok | changed | removed) tính từ nội dung hiện hành; mỗi bình luận kèm `files`.",
    permission: READ,
    aiAllowed: true,
    input: z.object(Obj),
    output: z.object({ items: z.array(CommentOut), total: z.number().int() }),
    http: { method: "GET", path: "/workspace/comments" },
    handler: async (ctx, i) => {
      const t = targetOf(i);
      await mustSee(ctx, t);
      const r = await ctx.db.execute(sql`${SELECT} WHERE /*scope:system*/ c.object_type = ${t.type} AND c.object_id = ${t.id}::uuid ORDER BY c.created_at, c.id LIMIT ${MAX_LIST}`);
      const items = await decorate(ctx, (r.rows as unknown as DbComment[]).map(out));
      return { items, total: items.filter((x) => !x.deleted).length };
    },
  }),

  defineQuery({
    name: "workspace.comment.mentionable",
    summary: "Gợi ý người để nhắc tên (@) trên một việc, list hoặc dòng Datahub: chỉ người trong cây xem được đối tượng đó.",
    description: "Lọc theo `q` (không phân biệt dấu, khớp một phần tên), tối đa 20 người, xếp theo tên. Mỗi người được kiểm bằng đúng luật xem của đối tượng như lúc gửi bình luận nên không gợi ý người sẽ bị từ chối. Đối tượng không xem được: not_found.",
    permission: READ,
    aiAllowed: true,
    input: z.object({ ...Obj, q: z.string().trim().max(60).default("") }),
    output: z.object({ items: z.array(z.object({ id: Id, full_name: z.string(), will_watch: z.boolean().optional().describe("Chỉ với việc: người này chưa nằm trong việc, nhắc tên sẽ thêm vào người theo dõi.") })) }),
    http: { method: "GET", path: "/workspace/comments/mentionable" },
    handler: async (ctx, i) => {
      const t = targetOf(i);
      await mustSee(ctx, t);
      const principal = await ctx.access.requirePrincipal();
      if (!principal.managerId) return { items: [] };
      const key = fold(i.q);
      const r = await ctx.db.execute(sql`SELECT u.id, u.full_name FROM users u JOIN org_memberships m ON m.user_id = u.id /*scope:system*/
        WHERE m.manager_id = ${principal.managerId}::uuid AND m.valid_to IS NULL AND u.kind = 'person' AND u.status = 'active' AND u.roles && ARRAY['manager','leader','user']::text[] ORDER BY u.full_name, u.id`);
      const hits = (r.rows as { id: string; full_name: string }[]).filter((u) => key === "" || fold(u.full_name).includes(key));
      const out: { id: string; full_name: string; will_watch?: boolean }[] = [];
      // A task: the writer who may add followers (giver's side, receiver) also gets the people of the tree who do not see it yet (they become followers); people already in the task come first.
      let canAdd = false;
      let inTask = new Set<string>();
      if (t.type === "task") {
        const v = await viewerOf(ctx);
        const task = await loadTask(ctx, v, t.id);
        const r = await rightsOf(ctx, v, task);
        canAdd = (r.full || r.isAssignee) && isOpen(task.status);
        inTask = new Set([task.assignerId, ...(task.assigneeId ? [task.assigneeId] : []), ...(task.currentApproverId ? [task.currentApproverId] : []), ...(await watcherIds(ctx.db, task.id))]);
      }
      // The first people by name that really see the object; the test is the one `create` uses, so a suggestion is never refused later.
      const ordered = [...hits.filter((u) => inTask.has(u.id)), ...hits.filter((u) => !inTask.has(u.id))];
      for (let at = 0; at < ordered.length && out.length < MENTIONABLE_MAX; at += 20) {
        const batch = ordered.slice(at, at + 20);
        const seen = await Promise.all(batch.map((u) => seeObject(asUser(ctx, u.id), forOthers(t))));
        batch.forEach((u, k) => {
          if (out.length >= MENTIONABLE_MAX) return;
          if (t.type === "task" && !inTask.has(u.id) && (canAdd || seen[k])) out.push({ ...u, will_watch: true });
          else if (seen[k]) out.push(u);
        });
      }
      return { items: out };
    },
  }),

  defineCommand({
    name: "workspace.comment.create",
    summary: "Viết bình luận trên việc, list hoặc dòng Datahub; trả lời một bình luận gốc (tối đa hai cấp); nhắc tên bằng mentions.",
    description: "Người được nhắc phải xem được đối tượng, nếu không lỗi validation_error (reason mention_cannot_see, kèm user_ids). Thông báo: người được nhắc, người được trả lời; việc: người giao, người nhận, người theo dõi; list: Quản lý list; dòng Datahub: chỉ người được nhắc. Không báo cho người viết. Việc riêng tư: chỉ chủ bình luận.",
    permission: WRITE,
    aiAllowed: true,
    audit: "write",
    input: z.object({ ...Obj, body: Body, mentions: Mentions, confirm_public: z.boolean().optional().describe("Việc riêng tư: nhắc người khác sẽ thành việc công, gửi true để xác nhận (thiếu thì lỗi reason private_task_needs_confirm)."), parent_id: Id.optional(), anchor: AnchorIn.optional().describe("Bình luận gắn vào một đoạn chữ của Mô tả, Kết quả hoặc Ghi chú list: id của mark `commentAnchor` đã lưu trong nội dung, kèm trích đoạn gốc. Dùng khi người viết đã tự lưu mark; người chỉ đọc vùng dùng `anchor_range`."), anchor_range: AnchorRangeIn.optional().describe("Bình luận theo đoạn cho MỌI người xem được đối tượng (kể cả người chỉ đọc vùng): vị trí đoạn đã chọn và phiên bản nội dung đang xem; máy chủ tự gắn mark vào nội dung trong cùng giao dịch, không tạo phiên bản nội dung, không đổi chữ. Lệch phiên bản: conflict. Không dùng cùng `anchor`."), file_ids: z.array(Id).max(MAX_COMMENT_FILES).default([]).describe("File đã tải lên (Module 0), của chính bạn, tối đa 5.") }),
    output: CommentOut,
    http: { method: "POST", path: "/workspace/comments" },
    handler: async (ctx, i) => {
      const t = targetOf(i);
      const seen = await mustSee(ctx, t);
      if (i.anchor && i.anchor_range) throw new AppError("validation_error", "Chỉ gửi một trong anchor và anchor_range.", { reason: "anchor_both" });
      if (i.anchor) await checkAnchor(ctx, t, i.anchor, i.parent_id);
      const me = ctx.actor.userId;
      let replyTo: string | null = null;
      if (i.parent_id) {
        const [p] = (await ctx.db.execute(sql`SELECT object_type, object_id, parent_id, created_by, deleted_at FROM comments WHERE /*scope:system*/ id = ${i.parent_id}::uuid`)).rows as { object_type: string; object_id: string; parent_id: string | null; created_by: string | null; deleted_at: Date | null }[];
        if (!p || p.object_type !== t.type || p.object_id !== t.id) throw new AppError("not_found", "Không tìm thấy bình luận cần trả lời.");
        if (p.parent_id) throw new AppError("validation_error", "Chỉ trả lời được bình luận gốc (tối đa hai cấp).", { reason: "reply_depth" });
        replyTo = p.created_by;
      }
      const mentions = [...new Set(i.mentions)];
      const toWatch = await planMentions(ctx, t, mentions.filter((x) => x !== me), i.confirm_public);
      await applyWatchers(ctx, t, toWatch);
      // The mark goes into the content last of the checks and first of the writes, in the same transaction as the comment: a refused comment leaves no mark.
      const anchor = i.anchor_range ? await placeAnchor(ctx, t, i.anchor_range, i.parent_id) : (i.anchor ?? null);
      const id = newId();
      await ctx.db.insert(comments).values({ id, objectType: t.type, objectId: t.id, tableId: t.tableId, body: i.body, mentions, parentId: i.parent_id ?? null, createdBy: me, updatedBy: me, anchor });
      if (i.file_ids.length > 0) await setCommentFiles(ctx, cfg, id, i.file_ids);
      ctx.audit({ type: "ws_comment", id, details: { action: "create", object_type: t.type, object_id: t.id, ...(anchor ? { anchor_region: anchor.region } : {}), ...(i.file_ids.length ? { files: i.file_ids.length } : {}), ...(seen.isPrivate ? {} : { mentions: mentions.length }) } });
      const named = new Set(mentions);
      const reply = replyTo && !named.has(replyTo) ? replyTo : null;
      const audience = t.type === "row" ? [] : seen.audience.filter((x) => !named.has(x) && x !== reply);
      await emitComment(ctx, { comment_id: id, object_type: t.type, object_id: t.id, table_id: t.tableId, object_label: seen.label, link: seen.link, state: "created", author_id: me, parent_id: i.parent_id ?? null, reply_to_id: reply, mention_ids: mentions, audience_ids: audience, excerpt: excerpt(i.body), is_private: seen.isPrivate });
      return oneOf(ctx, id);
    },
  }),

  defineCommand({
    name: "workspace.comment.update",
    summary: "Sửa bình luận của chính mình: hiện \"đã sửa lúc …\", bản cũ vào lịch sử. Người được nhắc thêm mới nhận thông báo.",
    description: "Không ai sửa bình luận của người khác (forbidden); bình luận đã xoá không sửa được (not_found).",
    permission: WRITE,
    aiAllowed: true,
    audit: "write",
    input: z.object({ id: Id, body: Body, mentions: Mentions, confirm_public: z.boolean().optional().describe("Như workspace.comment.create."), file_ids: z.array(Id).max(MAX_COMMENT_FILES).optional().describe("Đủ bộ file mới của bình luận (bỏ file nào thì file đó vào thùng rác); bỏ trống = giữ nguyên.") }),
    output: CommentOut,
    http: { method: "PATCH", path: "/workspace/comments/:id" },
    handler: async (ctx, i) => {
      const { row, target, seen } = await loadComment(ctx, i.id);
      if (row.deleted_at) throw new AppError("not_found", "Không tìm thấy bình luận này.");
      if (row.created_by !== ctx.actor.userId) throw new AppError("forbidden", "Chỉ người viết sửa được bình luận của mình.");
      const mentions = [...new Set(i.mentions)];
      const fresh = mentions.filter((x) => !row.mentions.includes(x) && x !== ctx.actor.userId);
      const toWatch = await planMentions(ctx, target, fresh, i.confirm_public);
      await applyWatchers(ctx, target, toWatch);
      if (i.file_ids) await setCommentFiles(ctx, cfg, row.id, i.file_ids);
      if (i.body === row.body && mentions.length === row.mentions.length && fresh.length === 0) return oneOf(ctx, row.id);
      await ctx.db.insert(commentVersions).values({ commentId: row.id, body: row.body, savedBy: ctx.actor.userId });
      await ctx.db.execute(sql`UPDATE comments SET body = ${i.body}, mentions = ${`{${mentions.join(",")}}`}::uuid[], edited_at = now(), updated_at = now(), updated_by = ${ctx.actor.userId}::uuid, version = version + 1 WHERE /*scope:system*/ id = ${row.id}::uuid`);
      ctx.audit({ type: "ws_comment", id: row.id, details: { action: "update", object_type: target.type, object_id: target.id } });
      await emitComment(ctx, { comment_id: row.id, object_type: target.type, object_id: target.id, table_id: target.tableId, object_label: seen.label, link: seen.link, state: "updated", author_id: ctx.actor.userId, parent_id: row.parent_id, reply_to_id: null, mention_ids: fresh, audience_ids: [], excerpt: excerpt(i.body), is_private: seen.isPrivate });
      return oneOf(ctx, row.id);
    },
  }),

  defineCommand({
    name: "workspace.comment.delete",
    summary: "Xoá bình luận của chính mình: hiện \"Đã xoá\" kèm người xoá và lúc xoá; nội dung cũ vào lịch sử.",
    description: "Xoá mềm. Không ai xoá bình luận của người khác (forbidden). Xoá bình luận gốc không xoá các trả lời.",
    permission: WRITE,
    aiAllowed: true,
    audit: "write",
    input: z.object({ id: Id }),
    output: CommentOut,
    http: { method: "DELETE", path: "/workspace/comments/:id" },
    handler: async (ctx, i) => {
      const { row, target, seen } = await loadComment(ctx, i.id);
      if (row.deleted_at) return out(row);
      if (row.created_by !== ctx.actor.userId) throw new AppError("forbidden", "Chỉ người viết xoá được bình luận của mình.");
      await trashCommentFiles(ctx, row.id);
      await ctx.db.insert(commentVersions).values({ commentId: row.id, body: row.body, savedBy: ctx.actor.userId });
      await ctx.db.execute(sql`UPDATE comments SET deleted_at = now(), deleted_by = ${ctx.actor.userId}::uuid, updated_at = now(), updated_by = ${ctx.actor.userId}::uuid, version = version + 1 WHERE /*scope:system*/ id = ${row.id}::uuid`);
      ctx.audit({ type: "ws_comment", id: row.id, details: { action: "delete", object_type: target.type, object_id: target.id } });
      await emitComment(ctx, { comment_id: row.id, object_type: target.type, object_id: target.id, table_id: target.tableId, object_label: seen.label, link: seen.link, state: "deleted", author_id: ctx.actor.userId, parent_id: row.parent_id, reply_to_id: null, mention_ids: [], audience_ids: [], excerpt: "", is_private: seen.isPrivate });
      return oneOf(ctx, row.id);
    },
  }),

  defineCommand({
    name: "workspace.comment.resolve",
    summary: "Đánh dấu bình luận gốc là đã giải quyết, hoặc mở lại. Ai xem được đối tượng đều làm được.",
    description: "Chỉ bình luận gốc (không phải trả lời) và chưa xoá. Không đổi nội dung nên không tạo bản cũ; không gửi thông báo.",
    permission: WRITE,
    aiAllowed: true,
    audit: "write",
    input: z.object({ id: Id, resolved: z.boolean() }),
    output: CommentOut,
    http: { method: "PUT", path: "/workspace/comments/:id/resolved" },
    handler: async (ctx, i) => {
      const { row, target, seen } = await loadComment(ctx, i.id);
      if (row.deleted_at) throw new AppError("not_found", "Không tìm thấy bình luận này.");
      if (row.parent_id) throw new AppError("validation_error", "Chỉ bình luận gốc đánh dấu được đã giải quyết.", { reason: "resolve_reply" });
      if (row.resolved === i.resolved) return oneOf(ctx, row.id);
      await ctx.db.execute(sql`UPDATE comments SET resolved = ${i.resolved}, updated_at = now(), updated_by = ${ctx.actor.userId}::uuid, version = version + 1 WHERE /*scope:system*/ id = ${row.id}::uuid`);
      ctx.audit({ type: "ws_comment", id: row.id, details: { action: i.resolved ? "resolve" : "reopen", object_type: target.type, object_id: target.id } });
      await emitComment(ctx, { comment_id: row.id, object_type: target.type, object_id: target.id, table_id: target.tableId, object_label: seen.label, link: seen.link, state: "updated", author_id: ctx.actor.userId, parent_id: row.parent_id, reply_to_id: null, mention_ids: [], audience_ids: [], excerpt: "", is_private: seen.isPrivate });
      return oneOf(ctx, row.id);
    },
  }),

  defineQuery({
    name: "workspace.comment.file.url",
    summary: "Link tải có hạn một file đính kèm của bình luận. Ai xem được đối tượng của bình luận thì tải được.",
    description: "Không xem được đối tượng, bình luận đã xoá hoặc file không thuộc bình luận: not_found.",
    permission: READ,
    aiAllowed: true,
    input: z.object({ id: Id, file_id: Id }),
    output: z.object({ url: z.string(), expires_at: z.string() }),
    http: { method: "GET", path: "/workspace/comments/:id/files/:file_id/download-url" },
    handler: async (ctx, i) => {
      const { row, target } = await loadComment(ctx, i.id);
      const f = row.deleted_at
        ? undefined
        : ((await ctx.db.execute(sql`SELECT f.storage_key, f.filename, f.content_type FROM comment_attachments a JOIN files f ON f.id = a.file_id /*scope:system*/
            WHERE a.comment_id = ${row.id}::uuid AND a.file_id = ${i.file_id}::uuid AND f.status = 'ready' AND f.deleted_at IS NULL`)).rows[0] as { storage_key: string; filename: string; content_type: string } | undefined);
      if (!f) throw new AppError("not_found", "Không tìm thấy tệp đính kèm.");
      await assertFileDownload(ctx, i.file_id);
      const d = await storage.createDownloadUrl({ key: f.storage_key, filename: f.filename, contentType: f.content_type, ttlSeconds: cfg.DOWNLOAD_URL_TTL_SECONDS });
      ctx.audit({ type: "ws_comment", id: row.id, details: { action: "file_download", object_type: target.type, object_id: target.id, file_id: i.file_id } });
      return { url: d.url, expires_at: d.expiresAt.toISOString() };
    },
  }),

  defineQuery({
    name: "workspace.comment.versions",
    summary: "Các bản cũ của một bình luận (trước mỗi lần sửa hoặc xoá), mới nhất trước.",
    description: "Ai xem được đối tượng xem được bản cũ.",
    permission: READ,
    aiAllowed: true,
    input: z.object({ id: Id }),
    output: z.object({ items: z.array(z.object({ id: Id, body: z.string(), saved_at: z.string(), saved_by: Id.nullable() })) }),
    http: { method: "GET", path: "/workspace/comments/:id/versions" },
    handler: async (ctx, i) => {
      await loadComment(ctx, i.id);
      const r = await ctx.db.execute(sql`SELECT id, body, saved_at, saved_by FROM comment_versions WHERE /*scope:system*/ comment_id = ${i.id}::uuid ORDER BY saved_at DESC, id DESC`);
      return { items: (r.rows as { id: string; body: string; saved_at: Date; saved_by: string | null }[]).map((x) => ({ id: x.id, body: x.body, saved_at: iso(x.saved_at)!, saved_by: x.saved_by })) };
    },
  }),
  ];
}

/**
 * Workhub's part of a hard delete in Datahub (the nightly trash job). `comments` and `ws_tasks.row_id` have no foreign key to `dh_rows`, so the rows that are about to go
 * (given as a SQL set of row ids) take their comments with them and the tasks attached to them let go: the link is cleared and the privacy of the task is computed again
 * (a self-assigned task kept public by a Deals row is private again). A Deals row is never purged (design 6), a Deals TABLE neither, but a table of a purged datahub is.
 */
async function releaseRows(ex: Executor, doomed: SQL): Promise<void> {
  await ex.execute(sql`DELETE FROM comment_versions WHERE /*scope:system*/ comment_id IN (SELECT id FROM comments WHERE object_type = 'row' AND object_id IN (${doomed}))`);
  await ex.execute(sql`DELETE FROM comment_attachments WHERE /*scope:system*/ comment_id IN (SELECT id FROM comments WHERE object_type = 'row' AND object_id IN (${doomed}))`);
  await ex.execute(sql`DELETE FROM comments WHERE /*scope:system*/ object_type = 'row' AND parent_id IS NOT NULL AND object_id IN (${doomed})`);
  await ex.execute(sql`DELETE FROM comments WHERE /*scope:system*/ object_type = 'row' AND object_id IN (${doomed})`);
  const freed = await ex.execute(sql`UPDATE ws_tasks SET row_table_id = NULL, row_id = NULL WHERE /*scope:system*/ row_id IN (${doomed}) RETURNING id`);
  await recomputePrivacy(ex, { ids: (freed.rows as { id: string }[]).map((x) => x.id) });
}

/** Rows in the trash past the cutoff (called before `dh_rows` is purged). */
export const purgeRowComments = (ex: Executor, cutoff: Date): Promise<void> =>
  releaseRows(ex, sql`SELECT id FROM dh_rows WHERE /*scope:system*/ deleted_at IS NOT NULL AND deleted_at < ${cutoff}`);

/** Tables in the trash past the cutoff, and the tables of datahubs in the trash past it (called before `dh_tables` and `dh_datahubs` are purged; their rows go by cascade). */
export const purgeTableComments = (ex: Executor, cutoff: Date): Promise<void> =>
  releaseRows(ex, sql`SELECT r.id FROM dh_rows r JOIN dh_tables t ON t.id = r.table_id WHERE /*scope:system*/ NOT t.protected AND NOT t.archived AND t.deleted_at IS NOT NULL AND t.deleted_at < ${cutoff}`);

export const purgeDatahubComments = (ex: Executor, cutoff: Date): Promise<void> =>
  releaseRows(ex, sql`SELECT r.id FROM dh_rows r JOIN dh_tables t ON t.id = r.table_id JOIN dh_datahubs d ON d.id = t.datahub_id WHERE /*scope:system*/ d.system_key IS NULL AND d.deleted_at IS NOT NULL AND d.deleted_at < ${cutoff}`);
