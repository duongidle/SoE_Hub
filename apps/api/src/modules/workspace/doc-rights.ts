import { sql, type SQL } from "drizzle-orm";
import type { Principal } from "../../auth/access";
import { registerFileGate, type GateCtx, type GateVerdict } from "../system/file-gate";
import { openableListSql } from "./lists";
import { visiblePred, type Viewer } from "./visibility";

/**
 * Who may do what with a document of a list (design module10 2.5). ONE place writes the rules, as SQL over these aliases:
 *   d  ws_list_docs    t  ws_tasks (the task the document comes from, may be null)    l  ws_lists (the list it is in: its own, or its task's)
 *   m  the caller's own row in ws_list_members (may be null)    pp  the caller's own row in ws_doc_perms (may be null)
 * Rules, in order (the first that applies wins):
 *   1. The uploader (d.created_by) sees, edits, downloads, deletes and sets the rights. Nothing takes that away.
 *   2. A person the document is hidden from ("hide") sees nothing of it, wherever it shows (list, search, task, the file's own download link).
 *   3. The Quản lý list (and the Manager of the tree; the owner of a personal list) sees, edits, downloads, sets the rights.
 *   4. A person added to it ("view" or "edit") sees it even if they cannot open the list; "edit" also edits.
 *   5. Everyone else: opens the list AND the matrix lets their role see documents AND, for a document of a task, sees that task.
 * Download: whoever sees it, unless "block_download" is on: then only the uploader and the Quản lý list.
 */
export interface DocViewer {
  v: Viewer;
  p: Principal;
}

export interface DocRightSql {
  /** The caller sees the document (a condition). */
  view: SQL;
  /** The columns the rights are read from, to select next to the document. */
  flags: SQL;
}

export function docRightSql(dv: DocViewer): DocRightSql {
  const me = dv.v.userId;
  const treeMgr = dv.v.isManager && dv.p.managerId ? sql` OR (l.kind = 'team' AND l.tree_id = ${dv.p.managerId}::uuid)` : sql``;
  const uploader = sql`(d.created_by = ${me}::uuid)`;
  const manage = sql`COALESCE(m.role = 'manager' OR (l.kind = 'personal' AND l.owner_id = ${me}::uuid)${treeMgr}, false)`;
  const hidden = sql`COALESCE(pp.kind = 'hide', false)`;
  const allowed = (perm: string, dflt: SQL): SQL =>
    sql`COALESCE((SELECT x.allowed FROM ws_list_permissions x WHERE x.list_id = l.id AND x.role = m.role AND x.permission = ${perm}), ${dflt})`;
  const listView = sql`(${openableListSql(dv.v, dv.p)} AND (m.role IS NULL OR m.role = 'manager' OR ${allowed("view_documents", sql`true`)}))`;
  const base = sql`(${listView} AND (d.task_id IS NULL OR ${visiblePred(dv.v, "t")}))`;
  const view = sql`(/*scope*/ ${uploader} OR (NOT ${hidden} AND (${manage} OR COALESCE(pp.kind IN ('view', 'edit'), false) OR ${base})))`;
  const flags = sql`${uploader} AS is_uploader, ${manage} AS is_manage, COALESCE(pp.kind = 'edit', false) AS is_editor,
    EXISTS (SELECT 1 FROM ws_doc_perms e WHERE e.doc_id = d.id AND e.kind = 'edit') AS has_editors,
    COALESCE(m.role = 'manager' OR (m.role IS NOT NULL AND ${allowed("upload_documents", sql`(m.role = 'member')`)}), false) AS list_upload,
    (d.task_id IS NOT NULL AND ${visiblePred(dv.v, "t")}) AS task_visible`;
  return { view, flags };
}

export interface DocCan {
  edit: boolean;
  download: boolean;
  new_version: boolean;
  delete: boolean;
  set_perms: boolean;
}

export interface DocFlags {
  is_uploader: boolean;
  is_manage: boolean;
  is_editor: boolean;
  has_editors: boolean;
  list_upload: boolean;
}

/** What the caller may do, from the flags of docRightSql and the document itself (the caller already sees it). */
export function docCan(f: DocFlags, d: { kind: string; block_download: boolean }): DocCan {
  const edit = f.is_uploader || f.is_manage || f.is_editor;
  const file = d.kind === "file";
  return {
    edit,
    download: file && (!d.block_download || f.is_uploader || f.is_manage),
    // A member adds a version by default (design 2.5); once the document names its own editors, only they (and the uploader and the Quản lý list) do.
    new_version: file && (edit || (!f.has_editors && f.list_upload)),
    delete: f.is_uploader || f.is_manage,
    set_perms: f.is_uploader || f.is_manage,
  };
}

/**
 * The gate of Module 0 (system/file-gate.ts) for the files that are versions of a document: a person the document is hidden from gets nothing,
 * and a blocked download is refused for everyone but the uploader and the Quản lý list. It does not decide who SEES the document (the place that links the
 * file, a task for example, already did); it only applies what was set on the document itself.
 */
export async function docGate(ctx: GateCtx, fileId: string): Promise<GateVerdict> {
  const f = (await ctx.db.execute(sql`SELECT doc_id FROM files WHERE /*scope:system*/ id = ${fileId}::uuid`)).rows[0] as { doc_id: string | null } | undefined;
  if (!f?.doc_id) return "ok";
  const me = ctx.actor.userId;
  const p = await ctx.access.requirePrincipal();
  const treeMgr = p.managerId && p.roles.includes("manager") ? sql` OR (l.kind = 'team' AND l.tree_id = ${p.managerId}::uuid)` : sql``;
  const r = await ctx.db.execute(sql`SELECT d.created_by = ${me}::uuid AS is_uploader, d.block_download, COALESCE(pp.kind = 'hide', false) AS hidden,
      COALESCE(m.role = 'manager' OR (l.kind = 'personal' AND l.owner_id = ${me}::uuid)${treeMgr}, false) AS is_manage
    FROM ws_list_docs d LEFT JOIN ws_tasks t ON t.id = d.task_id
    LEFT JOIN ws_lists l ON l.id = COALESCE(d.list_id, t.list_id) AND l.deleted_at IS NULL
    LEFT JOIN ws_list_members m ON m.list_id = l.id AND m.user_id = ${me}::uuid
    LEFT JOIN ws_doc_perms pp ON pp.doc_id = d.id AND pp.user_id = ${me}::uuid
    WHERE /*scope:system*/ d.file_doc_id = ${f.doc_id}::uuid AND d.deleted_at IS NULL`);
  const x = r.rows[0] as { is_uploader: boolean; block_download: boolean; hidden: boolean; is_manage: boolean } | undefined;
  if (!x || x.is_uploader) return "ok";
  if (x.hidden) return "hidden";
  if (x.block_download && !x.is_manage) return "download_blocked";
  return "ok";
}

registerFileGate(docGate);
