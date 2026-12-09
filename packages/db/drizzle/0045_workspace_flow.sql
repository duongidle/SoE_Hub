CREATE TABLE "ws_approval_steps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"task_id" uuid NOT NULL,
	"round" integer NOT NULL,
	"kind" text NOT NULL,
	"actor_id" uuid,
	"approver_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ws_due_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"task_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"old_due_date" date,
	"old_due_at" timestamp with time zone,
	"new_due_date" date NOT NULL,
	"new_due_at" timestamp with time zone,
	"reason" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ws_recurrences" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"rule" jsonb NOT NULL,
	"anchor" text DEFAULT 'due' NOT NULL,
	"end_kind" text DEFAULT 'never' NOT NULL,
	"until_date" date,
	"max_count" integer,
	"made_count" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"ended_reason" text,
	"owner_id" uuid
);
--> statement-breakpoint
CREATE TABLE "ws_tags" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"scope" text NOT NULL,
	"tree_id" uuid,
	"owner_id" uuid,
	"name" text NOT NULL,
	"name_norm" text NOT NULL,
	"color" text
);
--> statement-breakpoint
CREATE TABLE "ws_task_attachments" (
	"task_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"region" text NOT NULL,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ws_task_attachments_task_id_file_id_pk" PRIMARY KEY("task_id","file_id")
);
--> statement-breakpoint
CREATE TABLE "ws_task_tags" (
	"task_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ws_task_tags_task_id_tag_id_pk" PRIMARY KEY("task_id","tag_id")
);
--> statement-breakpoint
ALTER TABLE "ws_lists" ADD COLUMN "default_approver_id" uuid;--> statement-breakpoint
ALTER TABLE "ws_sections" ADD COLUMN "approval" text;--> statement-breakpoint
ALTER TABLE "ws_sections" ADD COLUMN "default_approver_id" uuid;--> statement-breakpoint
ALTER TABLE "ws_tasks" ADD COLUMN "recurrence_seq" integer;--> statement-breakpoint
ALTER TABLE "ws_tasks" ADD COLUMN "recurrence_once" jsonb;--> statement-breakpoint
ALTER TABLE "ws_approval_steps" ADD CONSTRAINT "ws_approval_steps_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_approval_steps" ADD CONSTRAINT "ws_approval_steps_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_approval_steps" ADD CONSTRAINT "ws_approval_steps_approver_id_users_id_fk" FOREIGN KEY ("approver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_due_requests" ADD CONSTRAINT "ws_due_requests_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_due_requests" ADD CONSTRAINT "ws_due_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_due_requests" ADD CONSTRAINT "ws_due_requests_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_recurrences" ADD CONSTRAINT "ws_recurrences_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_recurrences" ADD CONSTRAINT "ws_recurrences_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_recurrences" ADD CONSTRAINT "ws_recurrences_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_recurrences" ADD CONSTRAINT "ws_recurrences_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_tags" ADD CONSTRAINT "ws_tags_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_tags" ADD CONSTRAINT "ws_tags_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_tags" ADD CONSTRAINT "ws_tags_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_tags" ADD CONSTRAINT "ws_tags_tree_id_users_id_fk" FOREIGN KEY ("tree_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_tags" ADD CONSTRAINT "ws_tags_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_task_attachments" ADD CONSTRAINT "ws_task_attachments_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_task_attachments" ADD CONSTRAINT "ws_task_attachments_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_task_tags" ADD CONSTRAINT "ws_task_tags_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_task_tags" ADD CONSTRAINT "ws_task_tags_tag_id_ws_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."ws_tags"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_task_tags" ADD CONSTRAINT "ws_task_tags_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ws_approval_steps_task_idx" ON "ws_approval_steps" USING btree ("task_id","created_at","id");--> statement-breakpoint
CREATE INDEX "ws_due_requests_task_idx" ON "ws_due_requests" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ws_due_requests_open_uq" ON "ws_due_requests" USING btree ("task_id") WHERE "ws_due_requests"."status" = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "ws_tags_shared_uq" ON "ws_tags" USING btree ("tree_id","name_norm") WHERE "ws_tags"."scope" = 'shared';--> statement-breakpoint
CREATE UNIQUE INDEX "ws_tags_personal_uq" ON "ws_tags" USING btree ("owner_id","name_norm") WHERE "ws_tags"."scope" = 'personal';--> statement-breakpoint
CREATE INDEX "ws_task_tags_tag_idx" ON "ws_task_tags" USING btree ("tag_id","task_id");--> statement-breakpoint
ALTER TABLE "ws_lists" ADD CONSTRAINT "ws_lists_default_approver_id_users_id_fk" FOREIGN KEY ("default_approver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_sections" ADD CONSTRAINT "ws_sections_default_approver_id_users_id_fk" FOREIGN KEY ("default_approver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ws_tasks_recurrence_uq" ON "ws_tasks" USING btree ("recurrence_id","recurrence_seq") WHERE "ws_tasks"."recurrence_id" IS NOT NULL;