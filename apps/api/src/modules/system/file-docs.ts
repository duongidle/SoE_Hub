import { sql } from "drizzle-orm";
import { AppError } from "@soe/shared";
import { files, softDelete, type Db, type Executor } from "@soe/db";
import { registerOwnedTable } from "../../auth/query-guard";
import { systemScope } from "../../auth/access";
import type { StorageDriver } from "../../storage/types";
import { extractFileText, textKindOf } from "./text-extract";

/**
 * Versions of a file and the text taken out of it (design module0 15, module10 2.5): shared by every module that holds documents (the Documents of a list
 * now; Knowledge, Form, the attachment column of Datahub when they need it).
 * - A document is a row of file_docs; its versions are rows of files with the same doc_id and a doc_version (1, 2, ...). current_file_id is the version in
 *   force. A new version keeps the old ones. A restore moves current_file_id back to an older version. Old versions stay in the quota of their owner (they are
 *   plain files of the owner, not deleted) until someone sends one to the trash.
 * - The text of a file is queued with queueTextExtract; the worker loop (startTextExtractLoop) takes it out, one file at a time, outside any command.
 * The tables are written with the system scope marker: who may touch a document is decided by the module that owns it (a list), never here.
 */
registerOwnedTable("file_docs");
registerOwnedTable("file_texts");

export interface FileActorRef {
  userId: string;
  via?: string;
  connectionId?: string | null;
  automationId?: string | null;
  runId?: string | null;
  chainDepth?: number;
}

const invalid = (reason: string, message: string, details: Record<string, unknown> = {}): AppError => new AppError("validation_error", message, { reason, ...details });

export interface VersionOut {
  file_id: string;
  version: number;
  filename: string;
  content_type: string;
  size_bytes: number;
  note: string | null;
  uploaded_by: string | null;
  uploaded_by_name: string | null;
  created_at: string;
  is_current: boolean;
}

/** A ready, live file of this person that is not a version of any document yet. */
async function loadFreeFile(db: Executor, fileId: string, ownerId: string): Promise<{ id: string; filename: string; content_type: string; size_bytes: number }> {
  const r = await db.execute(sql`SELECT id, filename, content_type, size_bytes FROM files WHERE /*scope:system*/ id = ${fileId}::uuid AND owner_id = ${ownerId}::uuid
    AND status = 'ready' AND deleted_at IS NULL AND doc_id IS NULL`);
  const f = r.rows[0] as { id: string; filename: string; content_type: string; size_bytes: number | string } | undefined;
  if (!f) throw invalid("attachment_invalid", "File không có, chưa tải xong, đã thuộc một tài liệu, hoặc không phải của bạn.", { file_id: fileId });
  return { ...f, size_bytes: Number(f.size_bytes) };
}

/** Queues the text of a file for the worker (idempotent). A type with no text is marked skipped at once. */
export async function queueTextExtract(db: Executor, fileId: string): Promise<void> {
  const r = await db.execute(sql`SELECT filename, content_type FROM files WHERE /*scope:system*/ id = ${fileId}::uuid`);
  const f = r.rows[0] as { filename: string; content_type: string } | undefined;
  if (!f) return;
  const status = textKindOf(f.content_type, f.filename) ? "pending" : "skipped";
  await db.execute(sql`INSERT INTO file_texts (file_id, status) VALUES (${fileId}::uuid, ${status}) /*scope:system*/ ON CONFLICT (file_id) DO NOTHING`);
}

/** Puts a file whose text failed back in the queue (attempts start again). Returns false when its text is not in the state failed. */
export async function retryTextExtract(db: Executor, fileId: string): Promise<boolean> {
  const r = await db.execute(sql`UPDATE file_texts SET status = 'pending', attempts = 0, error = NULL, extracted_at = NULL /*scope:system*/ WHERE file_id = ${fileId}::uuid AND status = 'failed' RETURNING file_id`);
  return r.rows.length > 0;
}

/** Makes a document of a plain file (version 1, its text queued). id is the id of the new document. */
export async function createFileDoc(db: Executor, o: { id: string; fileId: string; ownerId: string }): Promise<void> {
  await loadFreeFile(db, o.fileId, o.ownerId);
  await db.execute(sql`INSERT INTO file_docs (id, created_by, updated_by, current_file_id) VALUES (${o.id}::uuid, ${o.ownerId}::uuid, ${o.ownerId}::uuid, ${o.fileId}::uuid) /*scope:system*/`);
  await db.execute(sql`UPDATE files SET doc_id = ${o.id}::uuid, doc_version = 1 /*scope:system*/ WHERE id = ${o.fileId}::uuid`);
  await queueTextExtract(db, o.fileId);
}

/** Puts a new version on a document: the file becomes the next version and the one in force. The owner of the file is the person who uploads it. */
export async function addFileVersion(db: Executor, o: { docId: string; fileId: string; ownerId: string; note?: string | null }): Promise<{ version: number }> {
  await loadFreeFile(db, o.fileId, o.ownerId);
  const r = await db.execute(sql`UPDATE file_docs SET last_version = last_version + 1, current_file_id = ${o.fileId}::uuid, updated_at = now(), updated_by = ${o.ownerId}::uuid, version = version + 1
    /*scope:system*/ WHERE id = ${o.docId}::uuid AND deleted_at IS NULL RETURNING last_version`);
  const row = r.rows[0] as { last_version: number } | undefined;
  if (!row) throw new AppError("not_found", "Không tìm thấy tài liệu.");
  await db.execute(sql`UPDATE files SET doc_id = ${o.docId}::uuid, doc_version = ${row.last_version}, change_note = ${o.note?.trim() || null} /*scope:system*/ WHERE id = ${o.fileId}::uuid`);
  await queueTextExtract(db, o.fileId);
  return { version: row.last_version };
}

/** All live versions of a document, newest first. */
export async function versionsOf(db: Executor, docId: string): Promise<VersionOut[]> {
  const r = await db.execute(sql`SELECT f.id AS file_id, f.doc_version AS version, f.filename, f.content_type, f.size_bytes, f.change_note AS note, f.owner_id AS uploaded_by, u.full_name AS uploaded_by_name,
      f.created_at, (f.id = d.current_file_id) AS is_current
    FROM files f JOIN file_docs d ON d.id = f.doc_id LEFT JOIN users u ON u.id = f.owner_id /*scope:system*/
    WHERE f.doc_id = ${docId}::uuid AND f.deleted_at IS NULL AND f.status = 'ready' ORDER BY f.doc_version DESC`);
  return (r.rows as Record<string, unknown>[]).map((x) => ({
    file_id: x.file_id as string, version: Number(x.version), filename: x.filename as string, content_type: x.content_type as string, size_bytes: Number(x.size_bytes),
    note: (x.note as string | null) ?? null, uploaded_by: (x.uploaded_by as string | null) ?? null, uploaded_by_name: (x.uploaded_by_name as string | null) ?? null,
    created_at: new Date(x.created_at as string).toISOString(), is_current: x.is_current === true,
  }));
}

export interface VersionFile { id: string; filename: string; content_type: string; storage_key: string; size_bytes: number; version: number; is_current: boolean }

/** The live file of one version of a document (the one in force when version is not given). */
export async function versionFile(db: Executor, docId: string, version?: number): Promise<VersionFile> {
  const pick = version === undefined ? sql`f.id = d.current_file_id` : sql`f.doc_version = ${version}`;
  const r = await db.execute(sql`SELECT f.id, f.filename, f.content_type, f.storage_key, f.size_bytes, f.doc_version AS version, (f.id = d.current_file_id) AS is_current
    FROM file_docs d JOIN files f ON f.doc_id = d.id /*scope:system*/
    WHERE d.id = ${docId}::uuid AND d.deleted_at IS NULL AND f.deleted_at IS NULL AND f.status = 'ready' AND ${pick}`);
  const f = r.rows[0] as (Omit<VersionFile, "size_bytes" | "version"> & { size_bytes: number | string; version: number | string }) | undefined;
  if (!f) throw new AppError("not_found", "Không tìm thấy phiên bản này.");
  return { ...f, size_bytes: Number(f.size_bytes), version: Number(f.version) };
}

/** Makes an older version the one in force again. */
export async function restoreFileVersion(db: Executor, o: { docId: string; version: number; actorId: string }): Promise<void> {
  const f = await versionFile(db, o.docId, o.version);
  if (f.is_current) throw invalid("already_current", "Đây đã là phiên bản hiện hành.");
  await db.execute(sql`UPDATE file_docs SET current_file_id = ${f.id}::uuid, updated_at = now(), updated_by = ${o.actorId}::uuid, version = version + 1 /*scope:system*/ WHERE id = ${o.docId}::uuid`);
  await queueTextExtract(db, f.id);
}

/** Sends an old version to the trash of Module 0 (restorable for the trash period). The version in force cannot go. */
export async function trashFileVersion(db: Executor, o: { docId: string; version: number; actor: FileActorRef }): Promise<void> {
  const f = await versionFile(db, o.docId, o.version);
  if (f.is_current) throw invalid("current_version", "Không xoá được phiên bản hiện hành. Khôi phục một bản khác trước, hoặc xoá cả tài liệu.");
  await trashFile(db, f.id, o.actor);
}

/** Sends a file to the trash of Module 0. */
export async function trashFile(db: Executor, fileId: string, actor: FileActorRef): Promise<void> {
  const r = await db.execute(sql`SELECT version FROM files WHERE /*scope:system*/ id = ${fileId}::uuid AND deleted_at IS NULL`);
  const cur = r.rows[0] as { version: number } | undefined;
  if (!cur) return;
  await softDelete(db, files, {
    id: fileId, expectedVersion: cur.version, historyTableId: "files", where: systemScope(),
    actor: { userId: actor.userId, via: actor.via as never, connectionId: actor.connectionId ?? null, automationId: actor.automationId ?? null, runId: actor.runId ?? null, chainDepth: actor.chainDepth ?? 0 },
  });
}

/** Every version of a document goes to the trash and the document with them. */
export async function trashFileDoc(db: Executor, docId: string, actor: FileActorRef): Promise<void> {
  const r = await db.execute(sql`SELECT id FROM files WHERE /*scope:system*/ doc_id = ${docId}::uuid AND deleted_at IS NULL`);
  for (const f of r.rows as { id: string }[]) await trashFile(db, f.id, actor);
  await db.execute(sql`UPDATE file_docs SET deleted_at = now(), deleted_by = ${actor.userId}::uuid /*scope:system*/ WHERE id = ${docId}::uuid AND deleted_at IS NULL`);
}

// ---- the worker: text out of files ---------------------------------------------------------------------------------------------------------------------

const MAX_ATTEMPTS = 3;
/** Postgres refuses a tsvector over 1 MB (error 54000): the body is cut in half until it fits, and the file is marked as only partly searchable. */
const TSVECTOR_TOO_LONG = "54000";

async function readAll(storage: StorageDriver, key: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of storage.read(key) as AsyncIterable<Buffer>) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks);
}

const codeOf = (e: unknown): string | undefined => (e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code;

async function saveText(db: Executor, fileId: string, text: string, truncated: boolean): Promise<void> {
  let body = text;
  let cut = truncated;
  for (;;) {
    try {
      await db.execute(sql`UPDATE file_texts SET status = 'done', body = ${body}, truncated = ${cut}, error = NULL, extracted_at = now(), tsv = to_tsvector('soe_simple', ${body}) /*scope:system*/ WHERE file_id = ${fileId}::uuid`);
      return;
    } catch (e) {
      if (codeOf(e) !== TSVECTOR_TOO_LONG || body.length < 1000) throw e;
      body = body.slice(0, Math.floor(body.length / 2));
      cut = true;
    }
  }
}

/** Takes out the text of one queued file. Returns false when the queue is empty. A failure is recorded on the row (status failed after three tries), never dropped. */
export async function processNextText(db: Db, storage: StorageDriver): Promise<boolean> {
  const r = await db.execute(sql`SELECT t.file_id, f.filename, f.content_type, f.storage_key, f.deleted_at FROM file_texts t JOIN files f ON f.id = t.file_id /*scope:system*/
    WHERE t.status = 'pending' ORDER BY t.requested_at LIMIT 1`);
  const x = r.rows[0] as { file_id: string; filename: string; content_type: string; storage_key: string; deleted_at: Date | null } | undefined;
  if (!x) return false;
  const kind = textKindOf(x.content_type, x.filename);
  if (!kind || x.deleted_at) {
    await db.execute(sql`UPDATE file_texts SET status = 'skipped', extracted_at = now() /*scope:system*/ WHERE file_id = ${x.file_id}::uuid`);
    return true;
  }
  try {
    const out = await extractFileText(await readAll(storage, x.storage_key), kind);
    await saveText(db, x.file_id, out.text, out.truncated);
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    await db.execute(sql`UPDATE file_texts SET attempts = attempts + 1, error = ${msg}, status = CASE WHEN attempts + 1 >= ${MAX_ATTEMPTS} THEN 'failed' ELSE 'pending' END,
      extracted_at = CASE WHEN attempts + 1 >= ${MAX_ATTEMPTS} THEN now() ELSE NULL END /*scope:system*/ WHERE file_id = ${x.file_id}::uuid`);
  }
  return true;
}

/** The loop of the worker (skips a beat while the last one runs, like the other loops). stop() waits for the file in hand. */
export function startTextExtractLoop(db: Db, storage: StorageDriver, log: { error: (o: unknown, m: string) => void }, intervalMs: number): { stop(): Promise<void> } {
  let stopped = false;
  let current: Promise<void> | null = null;
  const timer = setInterval(() => {
    if (stopped || current) return;
    current = (async () => {
      for (let n = 0; n < 20 && !stopped; n++) if (!(await processNextText(db, storage))) break;
    })()
      .catch((err) => log.error({ err }, "text extract loop error"))
      .finally(() => {
        current = null;
      });
  }, intervalMs);
  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      await current;
    },
  };
}

/** Runs the queue until it is empty (tests, and a backfill by hand). */
export async function drainTexts(db: Db, storage: StorageDriver): Promise<number> {
  let n = 0;
  while (await processNextText(db, storage)) n++;
  return n;
}
