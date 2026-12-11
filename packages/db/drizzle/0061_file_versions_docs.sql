CREATE TABLE "file_docs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"current_file_id" uuid,
	"last_version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "file_texts" (
	"file_id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"truncated" boolean DEFAULT false NOT NULL,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"extracted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ws_doc_perms" (
	"doc_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ws_doc_perms_doc_id_user_id_pk" PRIMARY KEY("doc_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "ws_list_docs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"list_id" uuid,
	"task_id" uuid,
	"region" text,
	"kind" text DEFAULT 'file' NOT NULL,
	"file_doc_id" uuid,
	"drive_url" text,
	"name" text NOT NULL,
	"note" text,
	"block_download" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "doc_id" uuid;--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "doc_version" integer;--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "change_note" text;--> statement-breakpoint
ALTER TABLE "file_docs" ADD CONSTRAINT "file_docs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_docs" ADD CONSTRAINT "file_docs_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_docs" ADD CONSTRAINT "file_docs_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_texts" ADD CONSTRAINT "file_texts_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_doc_perms" ADD CONSTRAINT "ws_doc_perms_doc_id_ws_list_docs_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."ws_list_docs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_doc_perms" ADD CONSTRAINT "ws_doc_perms_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_doc_perms" ADD CONSTRAINT "ws_doc_perms_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_list_docs" ADD CONSTRAINT "ws_list_docs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_list_docs" ADD CONSTRAINT "ws_list_docs_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_list_docs" ADD CONSTRAINT "ws_list_docs_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_list_docs" ADD CONSTRAINT "ws_list_docs_list_id_ws_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."ws_lists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_list_docs" ADD CONSTRAINT "ws_list_docs_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "file_texts_pending_idx" ON "file_texts" USING btree ("requested_at") WHERE "file_texts"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "ws_doc_perms_user_idx" ON "ws_doc_perms" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "ws_list_docs_list_idx" ON "ws_list_docs" USING btree ("list_id","updated_at") WHERE "ws_list_docs"."deleted_at" IS NULL AND "ws_list_docs"."list_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "ws_list_docs_task_idx" ON "ws_list_docs" USING btree ("task_id") WHERE "ws_list_docs"."deleted_at" IS NULL AND "ws_list_docs"."task_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ws_list_docs_file_doc_uq" ON "ws_list_docs" USING btree ("file_doc_id") WHERE "ws_list_docs"."deleted_at" IS NULL AND "ws_list_docs"."file_doc_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_doc_id_file_docs_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."file_docs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "files_doc_idx" ON "files" USING btree ("doc_id","doc_version");--> statement-breakpoint
-- Text search over the text pulled out of files: `soe_simple` (simple + unaccent, 0028) so a query without accents finds accented text.
ALTER TABLE "file_texts" ADD COLUMN "tsv" tsvector;--> statement-breakpoint
CREATE INDEX "file_texts_tsv_idx" ON "file_texts" USING gin ("tsv");--> statement-breakpoint
-- Name and note of a document: trigram on the folded text, the same form as `ws_tasks_name_search_idx` (0051).
CREATE INDEX "ws_list_docs_name_search_idx" ON "ws_list_docs" USING gin (soe_unaccent(lower("name")) gin_trgm_ops) WHERE "deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ws_list_docs_note_search_idx" ON "ws_list_docs" USING gin (soe_unaccent(lower(coalesce("note", ''))) gin_trgm_ops) WHERE "deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "ws_list_docs" ADD CONSTRAINT "ws_list_docs_kind_chk" CHECK ("kind" IN ('file', 'drive'));--> statement-breakpoint
ALTER TABLE "ws_list_docs" ADD CONSTRAINT "ws_list_docs_place_chk" CHECK ("list_id" IS NOT NULL OR "task_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "ws_doc_perms" ADD CONSTRAINT "ws_doc_perms_kind_chk" CHECK ("kind" IN ('hide', 'view', 'edit'));--> statement-breakpoint
ALTER TABLE "file_texts" ADD CONSTRAINT "file_texts_status_chk" CHECK ("status" IN ('pending', 'done', 'skipped', 'failed'));--> statement-breakpoint
-- Files already attached to tasks become documents (version 1) of the list their task is in; their text is queued for the worker.
CREATE TEMP TABLE "_doc_backfill" AS
  SELECT DISTINCT ON (a.file_id) a.file_id, a.task_id, a.region, f.owner_id, f.filename, f.created_at, gen_random_uuid() AS doc_id, gen_random_uuid() AS list_doc_id
  FROM ws_task_attachments a JOIN files f ON f.id = a.file_id
  WHERE f.deleted_at IS NULL AND f.status = 'ready'
  ORDER BY a.file_id, a.created_at;--> statement-breakpoint
INSERT INTO "file_docs" ("id", "created_at", "created_by", "updated_by", "current_file_id") SELECT doc_id, created_at, owner_id, owner_id, file_id FROM "_doc_backfill";--> statement-breakpoint
UPDATE "files" SET "doc_id" = b.doc_id, "doc_version" = 1 FROM "_doc_backfill" b WHERE "files"."id" = b.file_id;--> statement-breakpoint
INSERT INTO "ws_list_docs" ("id", "created_at", "created_by", "updated_by", "task_id", "region", "kind", "file_doc_id", "name") SELECT list_doc_id, created_at, owner_id, owner_id, task_id, region, 'file', doc_id, filename FROM "_doc_backfill";--> statement-breakpoint
INSERT INTO "file_texts" ("file_id") SELECT file_id FROM "_doc_backfill" ON CONFLICT DO NOTHING;--> statement-breakpoint
DROP TABLE "_doc_backfill";