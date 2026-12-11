import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { newId } from "@soe/db";
import type { Config } from "../../config";
import type { StorageDriver } from "../../storage/types";
import { addFileVersion, createFileDoc, restoreFileVersion, retryTextExtract, trashFileDoc, trashFileVersion, versionFile, versionsOf, type VersionOut } from "../system/file-docs";
import { docCan, docRightSql, type DocCan, type DocViewer } from "./doc-rights";
import { emitList } from "./events";
import { loadList, permissionMatrix, roleAllows } from "./lists";
import { assertPeople, requireMember, type Ctx } from "./tasks";
import { viewerOf, visiblePred } from "./visibility";
import { driveIdOf, driveKindOf, isDriveUrl, resolveDriveLink } from "./google/drive";

/**
 * Documents of a list (design module10 2.5): files and Google Drive links, gathered from the attachments of the tasks of the list and uploaded straight to
 * the list. The versions and the text of a file are Module 0 (system/file-docs.ts); here are the list, the search, the rights of each document
 * (doc-rights.ts) and the commands. A document of a task attachment is made by the attachment code (attachments.ts, ensureTaskDoc).
 */
const Id = z.uuid();
const invalid = (reason: string, message: string, details: Record<string, unknown> = {}): AppError => new AppError("validation_error", message, { reason, ...details });
const iso = (d: unknown): string => new Date(d as string).toISOString();

export const MAX_SNIPPET_ROWS = 20;
/** Text sent to a viewer who cannot download (an office file shown as its text). */
export const MAX_VIEW_CHARS = 300_000;
const PREVIEW_TTL_SECONDS = 120;
const INLINE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"]);

export const DocOut = z.object({
  id: Id,
  name: z.string(),
  note: z.string().nullable(),
  kind: z.enum(["file", "drive"]),
  source: z.enum(["task", "upload"]),
  list_id: Id,
  list_name: z.string(),
  task: z.object({ id: Id, name: z.string(), status: z.string() }).nullable(),
  region: z.enum(["description", "result"]).nullable(),
  filename: z.string().nullable(),
  content_type: z.string().nullable(),
  size_bytes: z.number().nullable(),
  version: z.number().int().nullable(),
  version_count: z.number().int(),
  drive_url: z.string().nullable(),
  /** Google Drive link: file id, MIME type and the kind of icon (docs, sheets, slides, forms, pdf, folder, image, video, file) when known. */
  drive_file_id: z.string().nullable(),
  drive_mime: z.string().nullable(),
  drive_icon: z.string().nullable(),
  uploaded_by: z.object({ id: Id.nullable(), name: z.string().nullable() }),
  block_download: z.boolean(),
  text: z.object({ status: z.enum(["pending", "done", "skipped", "failed"]), truncated: z.boolean() }).nullable(),
  can: z.object({ edit: z.boolean(), download: z.boolean(), new_version: z.boolean(), delete: z.boolean(), set_perms: z.boolean() }),
  created_at: z.string(),
  updated_at: z.string(),
  row_version: z.number().int(),
  /** Search only: what matched (name, note, task name, or the text inside the file) and an excerpt around the words found in it. */
  match: z.enum(["name", "note", "task", "content"]).nullable(),
  snippet: z.string().nullable(),
});
export type DocOutT = z.infer<typeof DocOut>;

interface Raw extends Record<string, unknown> {
  id: string;
  is_uploader: boolean;
  is_manage: boolean;
  is_editor: boolean;
  has_editors: boolean;
  list_upload: boolean;
}

async function dviewer(ctx: Ctx): Promise<DocViewer> {
  const v = await viewerOf(ctx);
  requireMember(v);
  return { v, p: await ctx.access.requirePrincipal() };
}

function docOut(x: Raw, score?: number): DocOutT {
  const kind = x.kind as "file" | "drive";
  const can: DocCan = docCan(x as unknown as Parameters<typeof docCan>[0], { kind, block_download: x.block_download as boolean });
  const taskName = x.task_name as string | null;
  const match = score === undefined ? null : score >= 30 ? "name" : score === 21 ? "task" : score === 20 ? "note" : "content";
  return {
    id: x.id, name: x.name as string, note: (x.note as string | null) ?? null, kind, source: x.task_id ? "task" : "upload", list_id: x.list_id as string, list_name: x.list_name as string,
    task: x.task_id && taskName !== null ? { id: x.task_id as string, name: taskName, status: x.task_status as string } : null,
    region: (x.region as "description" | "result" | null) ?? null,
    filename: (x.filename as string | null) ?? null, content_type: (x.content_type as string | null) ?? null,
    size_bytes: x.size_bytes === null || x.size_bytes === undefined ? null : Number(x.size_bytes),
    version: x.doc_version === null || x.doc_version === undefined ? null : Number(x.doc_version),
    version_count: Number(x.version_count ?? 0), drive_url: (x.drive_url as string | null) ?? null,
    drive_file_id: (x.drive_file_id as string | null) ?? null, drive_mime: (x.drive_mime as string | null) ?? null, drive_icon: (x.drive_icon as string | null) ?? null,
    uploaded_by: { id: (x.created_by as string | null) ?? null, name: (x.uploader_name as string | null) ?? null },
    block_download: x.block_download as boolean,
    text: x.text_status ? { status: x.text_status as "pending" | "done" | "skipped" | "failed", truncated: x.text_truncated === true } : null,
    can, created_at: iso(x.created_at), updated_at: iso(x.updated_at), row_version: Number(x.version), match, snippet: null,
  };
}

interface SelectOpts {
  /** A select of id (and score) of the documents to look at: an index narrows it before the rights are checked. */
  candidates: SQL;
  where?: SQL[];
  order: SQL;
  limit: number;
  /** Keyset page: only the documents after this one in the order (updated_at DESC, id DESC); `total` still counts every document the caller sees. */
  after?: { updatedAt: string; id: string };
}

/** The documents the caller sees among the candidates, with their rights. Every read of documents goes through here. */
async function selectDocs(ctx: Ctx, dv: DocViewer, o: SelectOpts): Promise<{ rows: (Raw & { total: number; score: number | null })[] }> {
  const me = dv.v.userId;
  const rights = docRightSql(dv);
  const where = [rights.view, ...(o.where ?? [])];
  // The page is cut first (rights, count and order need only the light joins); the heavy ones (versions, text state, uploader) run on the page's rows only.
  const r = await ctx.db.execute(sql`SELECT x.*, up.full_name AS uploader_name, cf.filename, cf.content_type, cf.size_bytes, cf.doc_version,
      (SELECT count(*)::int FROM files v WHERE v.doc_id = x.file_doc_id AND v.deleted_at IS NULL AND v.status = 'ready') AS version_count,
      ft.status AS text_status, ft.truncated AS text_truncated
    FROM (SELECT * FROM (SELECT d.id, d.name, d.note, d.kind, d.region, d.task_id, d.drive_url, d.drive_file_id, d.drive_mime, d.drive_icon, d.block_download, d.created_by, d.created_at, d.updated_at, d.version, d.updated_at::text AS upd_raw, d.file_doc_id,
        l.id AS list_id, l.name AS list_name,
        CASE WHEN d.task_id IS NOT NULL AND ${visiblePredOf(dv)} THEN t.name END AS task_name, t.status AS task_status,
        c.score, count(*) OVER () AS total, ${rights.flags}
      FROM (${o.candidates}) c
      JOIN ws_list_docs d ON d.id = c.id AND d.deleted_at IS NULL
      LEFT JOIN ws_tasks t ON t.id = d.task_id AND t.deleted_at IS NULL
      JOIN ws_lists l ON l.id = COALESCE(d.list_id, t.list_id) AND l.deleted_at IS NULL
      LEFT JOIN ws_list_members m ON m.list_id = l.id AND m.user_id = ${me}::uuid
      LEFT JOIN ws_doc_perms pp ON pp.doc_id = d.id AND pp.user_id = ${me}::uuid
      WHERE ${sql.join(where, sql` AND `)}) x
      ${o.after ? sql`WHERE (x.updated_at, x.id) < (${o.after.updatedAt}::timestamptz, ${o.after.id}::uuid)` : sql``}
      ORDER BY ${o.order}
      LIMIT ${o.limit}) x
    LEFT JOIN file_docs fd ON fd.id = x.file_doc_id
    LEFT JOIN files cf ON cf.id = fd.current_file_id
    LEFT JOIN file_texts ft ON ft.file_id = cf.id
    LEFT JOIN users up ON up.id = x.created_by
    ORDER BY ${o.order}`);
  return { rows: r.rows as unknown as (Raw & { total: number; score: number | null })[] };
}

const visiblePredOf = (dv: DocViewer): SQL => visiblePred(dv.v, "t");

/** One document the caller sees, with its rights, or not_found (no hint that it exists). */
async function loadDoc(ctx: Ctx, dv: DocViewer, id: string): Promise<{ raw: Raw; out: DocOutT }> {
  const { rows } = await selectDocs(ctx, dv, { candidates: sql`SELECT ${id}::uuid AS id, NULL::int AS score`, order: sql`x.id`, limit: 1 });
  const raw = rows[0];
  if (!raw) throw new AppError("not_found", "Không tìm thấy tài liệu này.");
  return { raw, out: docOut(raw) };
}

/** The file-doc id (versions) of a document of kind file. */
async function fileDocOf(ctx: Ctx, id: string): Promise<{ file_doc_id: string | null; list_id: string | null; task_id: string | null; created_by: string | null }> {
  const r = await ctx.db.execute(sql`SELECT file_doc_id, list_id, task_id, created_by FROM ws_list_docs WHERE /*scope:system*/ id = ${id}::uuid`);
  return r.rows[0] as { file_doc_id: string | null; list_id: string | null; task_id: string | null; created_by: string | null };
}

/** The list a document is in now (its own, or its task's). */
async function effectiveList(ctx: Ctx, id: string): Promise<{ id: string; tree_id: string | null; owner_id: string; kind: string; name: string }> {
  const r = await ctx.db.execute(sql`SELECT l.id, l.tree_id, l.owner_id, l.kind, l.name FROM ws_list_docs d LEFT JOIN ws_tasks t ON t.id = d.task_id JOIN ws_lists l ON l.id = COALESCE(d.list_id, t.list_id)
    WHERE /*scope:system*/ d.id = ${id}::uuid`);
  return r.rows[0] as { id: string; tree_id: string | null; owner_id: string; kind: string; name: string };
}

export async function emitDocsChanged(ctx: Ctx, l: { id: string; tree_id: string | null; owner_id: string; kind: string; name: string }): Promise<void> {
  await emitList(ctx, { id: l.id, treeId: l.tree_id, ownerId: l.owner_id, kind: l.kind, name: l.name }, "documents_changed");
}

// ---- reading -----------------------------------------------------------------------------------------------------------------------------------------

export const ListDocsInput = z.object({
  list_id: Id,
  kind: z.enum(["file", "drive"]).optional().describe("Loại: file tải lên hay link Google Drive."),
  source: z.enum(["task", "upload"]).optional().describe("Nguồn: đính kèm của việc, hay tải riêng vào list."),
  uploader_id: Id.optional().describe("Người tải."),
  task_id: Id.optional().describe("Việc có đính kèm tài liệu."),
  section_id: Id.optional().describe("Nhóm công việc của việc có đính kèm."),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Cập nhật từ ngày (YYYY-MM-DD, giờ Việt Nam)."),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Cập nhật đến ngày."),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  cursor: z.string().max(200).optional().describe("Con trỏ trang tiếp theo (nextCursor của lần gọi trước)."),
});

const encodeCursor = (updatedAt: string, id: string): string => Buffer.from(`${updatedAt}|${id}`).toString("base64url");
function decodeCursor(c: string): { updatedAt: string; id: string } {
  const [updatedAt, id] = Buffer.from(c, "base64url").toString().split("|");
  if (!updatedAt || !id || Number.isNaN(Date.parse(updatedAt)) || !/^[0-9a-f-]{36}$/i.test(id)) throw invalid("bad_cursor", "Con trỏ trang không hợp lệ.");
  return { updatedAt, id };
}

export async function listDocs(ctx: Ctx, i: z.output<typeof ListDocsInput>): Promise<{ items: DocOutT[]; total: number; nextCursor: string | null }> {
  const a = await loadList(ctx, i.list_id, "open");
  const dv: DocViewer = { v: a.v, p: a.p };
  const where: SQL[] = [];
  if (i.kind) where.push(sql`d.kind = ${i.kind}`);
  if (i.source) where.push(i.source === "task" ? sql`d.task_id IS NOT NULL` : sql`d.task_id IS NULL`);
  if (i.uploader_id) where.push(sql`d.created_by = ${i.uploader_id}::uuid`);
  if (i.task_id) where.push(sql`d.task_id = ${i.task_id}::uuid`);
  if (i.section_id) where.push(sql`t.section_id = ${i.section_id}::uuid`);
  if (i.from) where.push(sql`(d.updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date >= ${i.from}::date`);
  if (i.to) where.push(sql`(d.updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date <= ${i.to}::date`);
  // Two branches, never one OR: the documents uploaded to the list, and the ones of tasks that are in it now.
  const candidates = sql`SELECT d.id, NULL::int AS score FROM ws_list_docs d WHERE /*scope:system*/ d.list_id = ${i.list_id}::uuid AND d.deleted_at IS NULL
    UNION ALL SELECT d.id, NULL::int FROM ws_list_docs d JOIN ws_tasks t ON t.id = d.task_id WHERE /*scope:system*/ t.list_id = ${i.list_id}::uuid AND d.deleted_at IS NULL AND d.list_id IS NULL`;
  const { rows } = await selectDocs(ctx, dv, { candidates, where, order: sql`x.updated_at DESC, x.id DESC`, limit: i.limit + 1, after: i.cursor ? decodeCursor(i.cursor) : undefined });
  const page = rows.slice(0, i.limit);
  const last = page[page.length - 1];
  return { items: page.map((x) => docOut(x)), total: rows.length > 0 ? Number(rows[0]!.total) : 0, nextCursor: rows.length > i.limit && last ? encodeCursor(String(last.upd_raw), last.id) : null };
}

export const SearchDocsInput = z.object({
  q: z.string().trim().min(1, "Gõ ít nhất một chữ.").max(100),
  list_id: Id.optional().describe("Chỉ tìm trong một list; bỏ trống thì tìm trong mọi list bạn xem được."),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const NAME_HIT = 40;
const FUZZY_HIT = 30;
const TASK_HIT = 21;
const NOTE_HIT = 20;
const TEXT_HIT = 10;
const BRANCH_CAP = 300;

export function searchTokens(q: string): string[] {
  return [...new Set(q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean))].slice(0, 8);
}

/** The documents that match a text: names first, then the note, the name of the task, the words inside the file. Each branch is indexed and capped before the rights are checked. */
export async function searchDocs(ctx: Ctx, i: z.output<typeof SearchDocsInput>): Promise<{ items: DocOutT[] }> {
  // A slip of a key: the trigram similarity of a word is lowered from 0.6 to 0.5 for this search (the default misses a letter changed in a short word). The setting
  // lives only in this transaction, so it needs all the statements of the search on one connection.
  const db = ctx.db as unknown as { transaction: <T>(f: (tx: Ctx["db"]) => Promise<T>) => Promise<T> };
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('pg_trgm.word_similarity_threshold', '0.5', true)`);
    return searchDocsIn({ ...ctx, db: tx } as Ctx, i);
  });
}

async function searchDocsIn(ctx: Ctx, i: z.output<typeof SearchDocsInput>): Promise<{ items: DocOutT[] }> {
  const dv = await dviewer(ctx);
  const tokens = searchTokens(i.q);
  if (tokens.length === 0) throw invalid("empty_query", "Gõ ít nhất một chữ.");
  const fold = (tok: string): SQL => sql`soe_unaccent(lower(${tok}::text))`;
  const like = (col: SQL, tok: string): SQL => sql`${col} LIKE '%' || ${fold(tok)} || '%'`;
  const all = (parts: SQL[]): SQL => sql.join(parts.map((p) => sql`(${p})`), sql` AND `);
  const nameCol = sql`soe_unaccent(lower(d.name))`;
  const noteCol = sql`soe_unaccent(lower(coalesce(d.note, '')))`;
  const exact = all(tokens.map((t) => like(nameCol, t)));
  // A slip of the keys still finds the name: a word of 4 letters or more matches by trigram similarity.
  const fuzzy = all(tokens.map((t) => (t.length >= 4 ? sql`${like(nameCol, t)} OR ${fold(t)} <% ${nameCol}` : like(nameCol, t))));
  const tq = tokens.map((t) => t + ":*").join(" & ");
  const taskCond = all(tokens.map((t) => like(sql`soe_unaccent(lower(t2.name))`, t)));
  const candidates = sql`SELECT id, max(score) AS score FROM (
      (SELECT d.id, CASE WHEN ${exact} THEN ${NAME_HIT} ELSE ${FUZZY_HIT} END AS score FROM ws_list_docs d WHERE /*scope:system*/ d.deleted_at IS NULL AND (${fuzzy}) LIMIT ${BRANCH_CAP})
      UNION ALL (SELECT d.id, ${NOTE_HIT} FROM ws_list_docs d WHERE /*scope:system*/ d.deleted_at IS NULL AND d.note IS NOT NULL AND ${all(tokens.map((t) => like(noteCol, t)))} LIMIT ${BRANCH_CAP})
      UNION ALL (SELECT d.id, ${TASK_HIT} FROM ws_tasks t2 JOIN ws_list_docs d ON d.task_id = t2.id WHERE /*scope:system*/ t2.deleted_at IS NULL AND d.deleted_at IS NULL AND ${taskCond} LIMIT ${BRANCH_CAP})
      UNION ALL (SELECT d.id, ${TEXT_HIT} FROM file_texts ft JOIN file_docs fd ON fd.current_file_id = ft.file_id JOIN ws_list_docs d ON d.file_doc_id = fd.id AND d.deleted_at IS NULL
        WHERE /*scope:system*/ ft.tsv @@ to_tsquery('soe_simple', ${tq}) LIMIT ${BRANCH_CAP})
    ) u GROUP BY id`;
  const where = i.list_id ? [sql`l.id = ${i.list_id}::uuid`] : [];
  const { rows } = await selectDocs(ctx, dv, { candidates, where, order: sql`x.score DESC, x.updated_at DESC, x.id`, limit: i.limit });
  const items = rows.map((x) => docOut(x, Number(x.score)));
  // The excerpt of the words found INSIDE the file, for the few documents that matched only by their text (the cost is in the excerpt, so it is bounded).
  const need = items.filter((x) => x.match === "content").slice(0, MAX_SNIPPET_ROWS);
  if (need.length > 0) {
    const r = await ctx.db.execute(sql`SELECT d.id, ts_headline('soe_simple', left(ft.body, 300000), to_tsquery('soe_simple', ${tq}), 'StartSel=«, StopSel=», MaxFragments=1, MaxWords=24, MinWords=8') AS snippet
      FROM ws_list_docs d JOIN file_docs fd ON fd.id = d.file_doc_id JOIN file_texts ft ON ft.file_id = fd.current_file_id
      WHERE /*scope:system*/ d.id = ANY(${"{" + need.map((x) => x.id).join(",") + "}"}::uuid[])`);
    const by = new Map((r.rows as { id: string; snippet: string }[]).map((x) => [x.id, x.snippet.replace(/\s+/g, " ").trim()]));
    for (const x of need) x.snippet = by.get(x.id) ?? null;
  }
  return { items };
}

export const DocDetail = DocOut.extend({
  versions: z.array(z.object({
    file_id: Id, version: z.number().int(), filename: z.string(), content_type: z.string(), size_bytes: z.number(), note: z.string().nullable(),
    uploaded_by: Id.nullable(), uploaded_by_name: z.string().nullable(), created_at: z.string(), is_current: z.boolean(),
  })),
  /** Only for the uploader and the Quản lý list: who the document is hidden from, who is added, who edits. */
  perms: z.object({
    hidden: z.array(z.object({ user_id: Id, full_name: z.string().nullable() })),
    viewers: z.array(z.object({ user_id: Id, full_name: z.string().nullable() })),
    editors: z.array(z.object({ user_id: Id, full_name: z.string().nullable() })),
  }).nullable(),
});

export async function getDoc(ctx: Ctx, i: { id: string }): Promise<z.infer<typeof DocDetail>> {
  const dv = await dviewer(ctx);
  const { raw, out } = await loadDoc(ctx, dv, i.id);
  const meta = await fileDocOf(ctx, i.id);
  const versions: VersionOut[] = meta.file_doc_id ? await versionsOf(ctx.db, meta.file_doc_id) : [];
  let perms: z.infer<typeof DocDetail>["perms"] = null;
  if (out.can.set_perms) {
    const r = await ctx.db.execute(sql`SELECT p.user_id, p.kind, u.full_name FROM ws_doc_perms p JOIN users u ON u.id = p.user_id WHERE /*scope:system*/ p.doc_id = ${i.id}::uuid ORDER BY u.full_name`);
    const rows = r.rows as { user_id: string; kind: string; full_name: string | null }[];
    const of = (k: string) => rows.filter((x) => x.kind === k).map((x) => ({ user_id: x.user_id, full_name: x.full_name }));
    perms = { hidden: of("hide"), viewers: of("view"), editors: of("edit") };
  }
  void raw;
  return { ...out, versions, perms };
}

// ---- writing -----------------------------------------------------------------------------------------------------------------------------------------

const Name = z.string().trim().min(1, "Tên tài liệu không được để trống.").max(200);
const Note = z.string().trim().max(2000);

async function touch(ctx: Ctx, id: string, set: SQL): Promise<void> {
  await ctx.db.execute(sql`UPDATE ws_list_docs SET ${set}, updated_at = now(), updated_by = ${ctx.actor.userId}::uuid, version = version + 1 /*scope:system*/ WHERE id = ${id}::uuid`);
}

export const CreateDocInput = z.object({ list_id: Id, file_id: Id, name: Name.optional(), note: Note.optional() });

/** Uploads a file straight to the list (the file is already sent with file.upload.init + complete): version 1 of a new document. */
export async function createDoc(ctx: Ctx, i: z.output<typeof CreateDocInput>): Promise<z.infer<typeof DocDetail>> {
  const a = await loadList(ctx, i.list_id, "open");
  const matrix = await permissionMatrix(ctx.db, i.list_id);
  if (!a.canManage && !roleAllows(matrix, a.role, "upload_documents")) throw new AppError("forbidden", "Vai trò của bạn trong list chưa được tải tài liệu lên.", { reason: "upload_forbidden" });
  const f = (await ctx.db.execute(sql`SELECT filename FROM files WHERE /*scope:system*/ id = ${i.file_id}::uuid AND owner_id = ${a.v.userId}::uuid`)).rows[0] as { filename: string } | undefined;
  if (!f) throw invalid("attachment_invalid", "File không có, chưa tải xong, hoặc không phải của bạn.", { file_id: i.file_id });
  const fileDocId = newId();
  await createFileDoc(ctx.db, { id: fileDocId, fileId: i.file_id, ownerId: a.v.userId });
  const id = newId();
  await ctx.db.execute(sql`INSERT INTO ws_list_docs (id, list_id, kind, file_doc_id, name, note, created_by, updated_by) /*scope:system*/
    VALUES (${id}::uuid, ${i.list_id}::uuid, 'file', ${fileDocId}::uuid, ${i.name ?? f.filename}, ${i.note || null}, ${a.v.userId}::uuid, ${a.v.userId}::uuid)`);
  ctx.audit({ type: "ws_list_doc", id, details: { action: "create", kind: "file" } });
  await emitDocsChanged(ctx, { id: a.list.id, tree_id: a.list.treeId, owner_id: a.list.ownerId, kind: a.list.kind, name: a.list.name });
  return getDoc(ctx, { id });
}

export const CreateLinkInput = z.object({
  list_id: Id,
  url: z.string().trim().max(2000),
  name: Name.optional().describe("Bỏ trống thì lấy tên file từ Google Drive nếu người dùng đã nối Drive và xem được file, không thì dùng \"Link Google Drive\"."),
  note: Note.optional(),
  drive_file_id: z.string().trim().max(200).optional().describe("Mã file Drive (từ hộp chọn file của Google)."),
  drive_mime: z.string().trim().max(200).optional().describe("Loại file (MIME) từ hộp chọn file của Google."),
});
export const DRIVE_FALLBACK_NAME = "Link Google Drive";

/** Name, id and icon of a Drive link: what the person typed or picked first, then what Google says about the file, else the plain link. */
export async function driveInfo(ctx: Ctx, cfg: Config | null, userId: string, i: { url: string; name?: string; drive_file_id?: string; drive_mime?: string }): Promise<{ name: string; fileId: string | null; mime: string | null; icon: string | null }> {
  let name = i.name ?? null;
  let fileId = i.drive_file_id ?? driveIdOf(i.url);
  let mime = i.drive_mime ?? null;
  if ((!name || !mime) && cfg) {
    const r = await resolveDriveLink(ctx.db, cfg, userId, i.url);
    if (r.resolved) {
      name = name ?? r.name;
      mime = mime ?? r.mime;
      fileId = fileId ?? r.drive_file_id;
    }
  }
  return { name: name ?? DRIVE_FALLBACK_NAME, fileId, mime, icon: mime ? driveKindOf(mime) : null };
}

/** A link to Google Drive (design 3.10): kept as a link, no versions, no bytes, not in the quota. The name is typed by the person (reading it from Google comes with the Google link in 10R). */
export async function createLink(ctx: Ctx, i: z.output<typeof CreateLinkInput>, cfg: Config | null = null): Promise<z.infer<typeof DocDetail>> {
  const a = await loadList(ctx, i.list_id, "open");
  const matrix = await permissionMatrix(ctx.db, i.list_id);
  if (!a.canManage && !roleAllows(matrix, a.role, "upload_documents")) throw new AppError("forbidden", "Vai trò của bạn trong list chưa được thêm tài liệu.", { reason: "upload_forbidden" });
  let u: URL;
  try {
    u = new URL(i.url);
  } catch {
    throw invalid("bad_link", "Link không hợp lệ.");
  }
  if (!isDriveUrl(u)) throw invalid("not_drive_link", "Chỉ nhận link Google Drive hoặc Google Docs (drive.google.com, docs.google.com).");
  const id = newId();
  const info = await driveInfo(ctx, cfg, a.v.userId, { url: u.toString(), name: i.name, drive_file_id: i.drive_file_id, drive_mime: i.drive_mime });
  await ctx.db.execute(sql`INSERT INTO ws_list_docs (id, list_id, kind, drive_url, name, note, drive_file_id, drive_mime, drive_icon, created_by, updated_by) /*scope:system*/
    VALUES (${id}::uuid, ${i.list_id}::uuid, 'drive', ${u.toString()}, ${info.name}, ${i.note || null}, ${info.fileId}, ${info.mime}, ${info.icon}, ${a.v.userId}::uuid, ${a.v.userId}::uuid)`);
  ctx.audit({ type: "ws_list_doc", id, details: { action: "create", kind: "drive" } });
  await emitDocsChanged(ctx, { id: a.list.id, tree_id: a.list.treeId, owner_id: a.list.ownerId, kind: a.list.kind, name: a.list.name });
  return getDoc(ctx, { id });
}

export const UpdateDocInput = z.object({ id: Id, name: Name.optional(), note: z.string().trim().max(2000).nullable().optional(), version: z.coerce.number().int().min(1).optional() });

export async function updateDoc(ctx: Ctx, i: z.output<typeof UpdateDocInput>): Promise<z.infer<typeof DocDetail>> {
  const dv = await dviewer(ctx);
  const { out, raw } = await loadDoc(ctx, dv, i.id);
  if (!out.can.edit) throw new AppError("forbidden", "Bạn không có quyền sửa tài liệu này.", { reason: "doc_edit_forbidden" });
  if (i.version !== undefined && i.version !== Number(raw.version)) throw new AppError("conflict", "Tài liệu vừa được người khác sửa. Tải lại rồi thử tiếp.", { current_version: Number(raw.version) });
  const sets: SQL[] = [];
  if (i.name !== undefined) sets.push(sql`name = ${i.name}`);
  if (i.note !== undefined) sets.push(sql`note = ${i.note || null}`);
  if (sets.length > 0) {
    await touch(ctx, i.id, sql.join(sets, sql`, `));
    ctx.audit({ type: "ws_list_doc", id: i.id, details: { action: "update", fields: [...(i.name !== undefined ? ["name"] : []), ...(i.note !== undefined ? ["note"] : [])] } });
    await emitDocsChanged(ctx, await effectiveList(ctx, i.id));
  }
  return getDoc(ctx, { id: i.id });
}

export const AddVersionInput = z.object({ id: Id, file_id: Id, note: Note.optional().describe("Ghi chú thay đổi của phiên bản mới.") });

export async function addVersion(ctx: Ctx, i: z.output<typeof AddVersionInput>): Promise<z.infer<typeof DocDetail>> {
  const dv = await dviewer(ctx);
  const { out } = await loadDoc(ctx, dv, i.id);
  if (out.kind !== "file") throw invalid("drive_no_versions", "Link Google Drive không có phiên bản trong SoE Hub (Drive tự giữ phiên bản).");
  if (!out.can.new_version) throw new AppError("forbidden", "Bạn không được tải phiên bản mới cho tài liệu này.", { reason: "doc_version_forbidden" });
  const meta = await fileDocOf(ctx, i.id);
  const r = await addFileVersion(ctx.db, { docId: meta.file_doc_id!, fileId: i.file_id, ownerId: dv.v.userId, note: i.note });
  await touch(ctx, i.id, sql`name = name`);
  ctx.audit({ type: "ws_list_doc", id: i.id, details: { action: "version_add", version: r.version } });
  await emitDocsChanged(ctx, await effectiveList(ctx, i.id));
  return getDoc(ctx, { id: i.id });
}

/** The text of the version in force failed to come out: queue it again (whoever may edit the document). Only a failed text is queued; any other state is left alone. */
export async function retryText(ctx: Ctx, i: { id: string }): Promise<z.infer<typeof DocDetail>> {
  const dv = await dviewer(ctx);
  const { out } = await loadDoc(ctx, dv, i.id);
  if (out.kind !== "file") throw invalid("drive_no_text", "Link Google Drive không có văn bản trích.");
  if (!out.can.edit) throw new AppError("forbidden", "Bạn không có quyền sửa tài liệu này.", { reason: "doc_edit_forbidden" });
  if (out.text?.status !== "failed") throw invalid("text_not_failed", "Chỉ thử lại được khi việc trích văn bản đã lỗi.");
  const meta = await fileDocOf(ctx, i.id);
  const cur = await versionFile(ctx.db, meta.file_doc_id!);
  await retryTextExtract(ctx.db, cur.id);
  ctx.audit({ type: "ws_list_doc", id: i.id, details: { action: "text_retry", version: cur.version } });
  return getDoc(ctx, { id: i.id });
}

export const VersionNoInput = z.object({ id: Id, version_no: z.coerce.number().int().min(1) });

export async function restoreVersion(ctx: Ctx, i: z.output<typeof VersionNoInput>): Promise<z.infer<typeof DocDetail>> {
  const dv = await dviewer(ctx);
  const { out } = await loadDoc(ctx, dv, i.id);
  if (out.kind !== "file") throw invalid("drive_no_versions", "Link Google Drive không có phiên bản trong SoE Hub.");
  if (!out.can.edit) throw new AppError("forbidden", "Bạn không có quyền khôi phục phiên bản của tài liệu này.", { reason: "doc_edit_forbidden" });
  const meta = await fileDocOf(ctx, i.id);
  await restoreFileVersion(ctx.db, { docId: meta.file_doc_id!, version: i.version_no, actorId: dv.v.userId });
  await touch(ctx, i.id, sql`name = name`);
  ctx.audit({ type: "ws_list_doc", id: i.id, details: { action: "version_restore", version: i.version_no } });
  await emitDocsChanged(ctx, await effectiveList(ctx, i.id));
  return getDoc(ctx, { id: i.id });
}

/** An old version goes to the trash of Module 0 (the version in force cannot). */
export async function deleteVersion(ctx: Ctx, i: z.output<typeof VersionNoInput>): Promise<z.infer<typeof DocDetail>> {
  const dv = await dviewer(ctx);
  const { out } = await loadDoc(ctx, dv, i.id);
  if (out.kind !== "file") throw invalid("drive_no_versions", "Link Google Drive không có phiên bản trong SoE Hub.");
  if (!out.can.edit) throw new AppError("forbidden", "Bạn không có quyền xoá phiên bản của tài liệu này.", { reason: "doc_edit_forbidden" });
  const meta = await fileDocOf(ctx, i.id);
  await trashFileVersion(ctx.db, { docId: meta.file_doc_id!, version: i.version_no, actor: ctx.actor });
  ctx.audit({ type: "ws_list_doc", id: i.id, details: { action: "version_delete", version: i.version_no } });
  return getDoc(ctx, { id: i.id });
}

/** Removes the document (its versions go to the trash of Module 0). A task's attachment of it goes with it: the file is gone. */
export async function deleteDoc(ctx: Ctx, i: { id: string }): Promise<{ id: string }> {
  const dv = await dviewer(ctx);
  const { out } = await loadDoc(ctx, dv, i.id);
  if (!out.can.delete) throw new AppError("forbidden", "Chỉ người tải lên hoặc Quản lý list xoá được tài liệu.", { reason: "doc_delete_forbidden" });
  const meta = await fileDocOf(ctx, i.id);
  const list = await effectiveList(ctx, i.id);
  if (meta.file_doc_id) await trashFileDoc(ctx.db, meta.file_doc_id, ctx.actor);
  await ctx.db.execute(sql`UPDATE ws_list_docs SET deleted_at = now(), deleted_by = ${ctx.actor.userId}::uuid /*scope:system*/ WHERE id = ${i.id}::uuid`);
  ctx.audit({ type: "ws_list_doc", id: i.id, details: { action: "delete" } });
  await emitDocsChanged(ctx, list);
  return { id: i.id };
}

// ---- rights of one document --------------------------------------------------------------------------------------------------------------------------

export const SetPermsInput = z.object({
  id: Id,
  block_download: z.boolean().optional().describe("Chặn tải về: người xem chỉ xem trước."),
  hidden: z.array(Id).max(200).optional().describe("Người không thấy tài liệu dù xem được list (thay cả danh sách)."),
  viewers: z.array(Id).max(200).optional().describe("Người ngoài list (cùng cây) được xem riêng tài liệu này (thay cả danh sách)."),
  editors: z.array(Id).max(200).optional().describe("Người được sửa tên, ghi chú, phiên bản (thay cả danh sách)."),
});

export async function setPerms(ctx: Ctx, i: z.output<typeof SetPermsInput>): Promise<z.infer<typeof DocDetail>> {
  const dv = await dviewer(ctx);
  const { out } = await loadDoc(ctx, dv, i.id);
  if (!out.can.set_perms) throw new AppError("forbidden", "Chỉ người tải lên hoặc Quản lý list đặt được quyền tài liệu.", { reason: "doc_perms_forbidden" });
  const list = await effectiveList(ctx, i.id);
  if (list.kind === "personal") throw invalid("personal_list", "Tài liệu của list cá nhân chỉ mình bạn xem được.");
  const groups: [string, string[] | undefined][] = [["hide", i.hidden], ["view", i.viewers], ["edit", i.editors]];
  const seen = new Set<string>();
  for (const [, ids] of groups) for (const u of ids ?? []) {
    if (seen.has(u)) throw invalid("person_twice", "Một người chỉ nằm trong một danh sách quyền.", { user_id: u });
    seen.add(u);
  }
  const everyone = [...seen];
  if (everyone.length > 0) await assertPeople(ctx, everyone);
  // The uploader and the people who manage the list cannot be hidden from the document.
  if ((i.hidden ?? []).length > 0) {
    const keep = (await ctx.db.execute(sql`SELECT created_by AS u FROM ws_list_docs WHERE /*scope:system*/ id = ${i.id}::uuid
      UNION SELECT user_id FROM ws_list_members WHERE /*scope:system*/ list_id = ${list.id}::uuid AND role = 'manager'
      UNION SELECT ${list.tree_id}::uuid WHERE ${list.tree_id}::uuid IS NOT NULL`)).rows as { u: string }[];
    const guarded = new Set(keep.map((x) => x.u));
    for (const u of i.hidden!) if (guarded.has(u)) throw invalid("cannot_hide", "Không ẩn tài liệu khỏi người tải lên hoặc Quản lý list.", { user_id: u });
  }
  for (const [kind, ids] of groups) {
    if (ids === undefined) continue;
    await ctx.db.execute(sql`DELETE FROM ws_doc_perms WHERE /*scope:system*/ doc_id = ${i.id}::uuid AND kind = ${kind}`);
    for (const u of ids) {
      await ctx.db.execute(sql`INSERT INTO ws_doc_perms (doc_id, user_id, kind, added_by) /*scope:system*/ VALUES (${i.id}::uuid, ${u}::uuid, ${kind}, ${dv.v.userId}::uuid)
        ON CONFLICT (doc_id, user_id) DO UPDATE SET kind = EXCLUDED.kind, added_by = EXCLUDED.added_by`);
    }
  }
  if (i.block_download !== undefined) await ctx.db.execute(sql`UPDATE ws_list_docs SET block_download = ${i.block_download} /*scope:system*/ WHERE id = ${i.id}::uuid`);
  await touch(ctx, i.id, sql`name = name`);
  ctx.audit({ type: "ws_list_doc", id: i.id, details: { action: "perms_set", block_download: i.block_download, hidden: i.hidden?.length, viewers: i.viewers?.length, editors: i.editors?.length } });
  await emitDocsChanged(ctx, list);
  return getDoc(ctx, { id: i.id });
}

// ---- view and download -------------------------------------------------------------------------------------------------------------------------------

export const ViewDocInput = z.object({ id: Id, version_no: z.coerce.number().int().min(1).optional().describe("Phiên bản cần xem; bỏ trống là phiên bản hiện hành.") });

export const ViewOut = z.object({
  mode: z.enum(["inline", "text", "link", "none"]),
  filename: z.string().nullable(),
  content_type: z.string().nullable(),
  version: z.number().int().nullable(),
  url: z.string().nullable(),
  expires_at: z.string().nullable(),
  text: z.string().nullable(),
  text_status: z.enum(["pending", "done", "skipped", "failed"]).nullable(),
  text_truncated: z.boolean(),
  can_download: z.boolean(),
});

/**
 * What the caller may SEE of a document, with no right to download needed (design 2.5): an image or a PDF opens inline from a short link, an office or text file
 * shows as its extracted text, a Drive link gives the link. A person whose download is blocked gets exactly this and nothing more.
 */
export async function viewDoc(ctx: Ctx, cfg: Config, storage: StorageDriver, i: z.output<typeof ViewDocInput>): Promise<z.infer<typeof ViewOut>> {
  const dv = await dviewer(ctx);
  const { out } = await loadDoc(ctx, dv, i.id);
  const base = { filename: out.filename, content_type: out.content_type, version: out.version, url: null, expires_at: null, text: null, text_status: null, text_truncated: false, can_download: out.can.download };
  if (out.kind === "drive") return { ...base, mode: "link", url: out.drive_url };
  const meta = await fileDocOf(ctx, i.id);
  const f = await versionFile(ctx.db, meta.file_doc_id!, i.version_no);
  const info = { ...base, filename: f.filename, content_type: f.content_type, version: f.version };
  if (INLINE_TYPES.has(f.content_type)) {
    const d = await storage.createDownloadUrl({ key: f.storage_key, filename: f.filename, contentType: f.content_type, ttlSeconds: Math.min(PREVIEW_TTL_SECONDS, cfg.DOWNLOAD_URL_TTL_SECONDS), inline: true });
    return { ...info, mode: "inline", url: d.url, expires_at: d.expiresAt.toISOString() };
  }
  const t = (await ctx.db.execute(sql`SELECT status, truncated, left(body, ${MAX_VIEW_CHARS}) AS body, length(body) > ${MAX_VIEW_CHARS} AS cut FROM file_texts WHERE /*scope:system*/ file_id = ${f.id}::uuid`)).rows[0] as
    | { status: "pending" | "done" | "skipped" | "failed"; truncated: boolean; body: string; cut: boolean } | undefined;
  if (!t || t.status === "skipped") return { ...info, mode: "none", text_status: t?.status ?? null };
  return { ...info, mode: "text", text: t.status === "done" ? t.body : null, text_status: t.status, text_truncated: t.truncated || t.cut };
}

/** The link that saves the file. Refused when the download is blocked for the caller. The link is checked by the file gate of Module 0 too. */
export async function downloadDoc(ctx: Ctx, cfg: Config, storage: StorageDriver, i: z.output<typeof ViewDocInput>): Promise<{ url: string; expires_at: string; filename: string; version: number }> {
  const dv = await dviewer(ctx);
  const { out } = await loadDoc(ctx, dv, i.id);
  if (out.kind !== "file") throw invalid("drive_no_download", "Đây là link Google Drive: mở link để xem.");
  if (!out.can.download) throw new AppError("forbidden", "Người đăng đã chặn tải về tài liệu này. Bạn chỉ xem trước được.", { reason: "download_blocked" });
  const meta = await fileDocOf(ctx, i.id);
  const f = await versionFile(ctx.db, meta.file_doc_id!, i.version_no);
  const d = await storage.createDownloadUrl({ key: f.storage_key, filename: f.filename, contentType: f.content_type, ttlSeconds: cfg.DOWNLOAD_URL_TTL_SECONDS });
  ctx.audit({ type: "ws_list_doc", id: i.id, details: { action: "download", version: f.version } });
  return { url: d.url, expires_at: d.expiresAt.toISOString(), filename: f.filename, version: f.version };
}
