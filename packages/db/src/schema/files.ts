import { bigint, boolean, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { standardColumns } from "./columns";
import { users } from "./users";

/**
 * A document with versions (design module0 15, module10 2.5): the versions are rows of `files` that share `doc_id`, numbered by `doc_version`.
 * `current_file_id` is the version in force (a restore moves it back to an older one). Old versions stay and count in the quota of their owner.
 */
export const fileDocs = pgTable("file_docs", {
  ...standardColumns(),
  currentFileId: uuid("current_file_id"),
  /** The highest version number given so far (numbers are never reused). */
  lastVersion: integer("last_version").notNull().default(1),
});

/** Metadata of files kept in object storage (design section 15). Bytes never live in Postgres. */
export const files = pgTable(
  "files",
  {
    ...standardColumns(),
    ownerId: uuid("owner_id").references(() => users.id),
    storageKey: text("storage_key").notNull(),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    /** `pending` (upload URL issued) | `ready` (bytes verified in storage) */
    status: text("status").notNull().default("pending"),
    /** The document this file is a version of (null: a plain file). */
    docId: uuid("doc_id").references(() => fileDocs.id),
    docVersion: integer("doc_version"),
    /** What changed in this version (shown in the version history). */
    changeNote: text("change_note"),
  },
  (t) => [uniqueIndex("files_storage_key_uq").on(t.storageKey), index("files_owner_idx").on(t.ownerId), index("files_doc_idx").on(t.docId, t.docVersion)],
);

/**
 * Text pulled out of a file by the worker (design module0 15, module10 2.5), for search and for viewing office files without downloading them.
 * `status`: `pending` | `done` | `skipped` (a type with no text, like an image) | `failed` (`error` says why). `body` is capped at 1 MB of text; `truncated` says
 * the file was longer. The search vector `tsv` (config `soe_simple`, no accents) is set by SQL with the body; it is not a Drizzle column.
 */
export const fileTexts = pgTable(
  "file_texts",
  {
    fileId: uuid("file_id")
      .primaryKey()
      .references(() => files.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("pending"),
    body: text("body").notNull().default(""),
    truncated: boolean("truncated").notNull().default(false),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    requestedAt: timestamp("requested_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    extractedAt: timestamp("extracted_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [index("file_texts_pending_idx").on(t.requestedAt).where(sql`${t.status} = 'pending'`)],
);
