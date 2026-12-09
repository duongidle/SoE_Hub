CREATE TABLE "ws_folders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"name" text NOT NULL,
	"scope" text DEFAULT 'shared' NOT NULL,
	"owner_id" uuid,
	"tree_id" uuid,
	"parent_id" uuid,
	"icon" text,
	"color" text,
	"position" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ws_list_members" (
	"list_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ws_list_members_list_id_user_id_pk" PRIMARY KEY("list_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "ws_list_permissions" (
	"list_id" uuid NOT NULL,
	"role" text NOT NULL,
	"permission" text NOT NULL,
	"allowed" boolean NOT NULL,
	CONSTRAINT "ws_list_permissions_list_id_role_permission_pk" PRIMARY KEY("list_id","role","permission")
);
--> statement-breakpoint
CREATE TABLE "ws_lists" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"name" text NOT NULL,
	"kind" text DEFAULT 'team' NOT NULL,
	"tree_id" uuid,
	"owner_id" uuid NOT NULL,
	"folder_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"approval" text DEFAULT 'required' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ws_sections" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"list_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ws_task_contents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"task_id" uuid NOT NULL,
	"region" text NOT NULL,
	"content" jsonb,
	"text" text DEFAULT '' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "ws_task_history" (
	"id" uuid PRIMARY KEY NOT NULL,
	"task_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" uuid,
	"via" text NOT NULL,
	"connection_name" text,
	"field" text NOT NULL,
	"old_value" jsonb,
	"new_value" jsonb
);
--> statement-breakpoint
CREATE TABLE "ws_task_watchers" (
	"task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ws_task_watchers_task_id_user_id_pk" PRIMARY KEY("task_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "ws_tasks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"name" text NOT NULL,
	"kind" text DEFAULT 'task' NOT NULL,
	"list_id" uuid,
	"section_id" uuid,
	"parent_id" uuid,
	"row_table_id" uuid,
	"row_id" uuid,
	"is_private" boolean DEFAULT false NOT NULL,
	"human_only" boolean DEFAULT false NOT NULL,
	"source_module" text,
	"source_ref" text,
	"assigner_id" uuid NOT NULL,
	"assignee_id" uuid,
	"priority" text,
	"due_date" date,
	"due_at" timestamp with time zone,
	"plan_start" timestamp with time zone,
	"plan_end" timestamp with time zone,
	"status" text DEFAULT 'todo' NOT NULL,
	"estimate_min" integer,
	"approval" text,
	"current_approver_id" uuid,
	"recurrence_id" uuid,
	"due_change_count" integer DEFAULT 0 NOT NULL,
	"completed_at" timestamp with time zone,
	"cancel_reason" text,
	"meeting" jsonb
);
--> statement-breakpoint
ALTER TABLE "ws_folders" ADD CONSTRAINT "ws_folders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_folders" ADD CONSTRAINT "ws_folders_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_folders" ADD CONSTRAINT "ws_folders_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_folders" ADD CONSTRAINT "ws_folders_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_folders" ADD CONSTRAINT "ws_folders_tree_id_users_id_fk" FOREIGN KEY ("tree_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_list_members" ADD CONSTRAINT "ws_list_members_list_id_ws_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."ws_lists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_list_members" ADD CONSTRAINT "ws_list_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_list_permissions" ADD CONSTRAINT "ws_list_permissions_list_id_ws_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."ws_lists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_lists" ADD CONSTRAINT "ws_lists_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_lists" ADD CONSTRAINT "ws_lists_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_lists" ADD CONSTRAINT "ws_lists_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_lists" ADD CONSTRAINT "ws_lists_tree_id_users_id_fk" FOREIGN KEY ("tree_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_lists" ADD CONSTRAINT "ws_lists_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_sections" ADD CONSTRAINT "ws_sections_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_sections" ADD CONSTRAINT "ws_sections_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_sections" ADD CONSTRAINT "ws_sections_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_sections" ADD CONSTRAINT "ws_sections_list_id_ws_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."ws_lists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_task_contents" ADD CONSTRAINT "ws_task_contents_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_task_contents" ADD CONSTRAINT "ws_task_contents_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_task_history" ADD CONSTRAINT "ws_task_history_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_task_history" ADD CONSTRAINT "ws_task_history_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_task_watchers" ADD CONSTRAINT "ws_task_watchers_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_task_watchers" ADD CONSTRAINT "ws_task_watchers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_tasks" ADD CONSTRAINT "ws_tasks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_tasks" ADD CONSTRAINT "ws_tasks_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_tasks" ADD CONSTRAINT "ws_tasks_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_tasks" ADD CONSTRAINT "ws_tasks_list_id_ws_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."ws_lists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_tasks" ADD CONSTRAINT "ws_tasks_section_id_ws_sections_id_fk" FOREIGN KEY ("section_id") REFERENCES "public"."ws_sections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_tasks" ADD CONSTRAINT "ws_tasks_parent_id_ws_tasks_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_tasks" ADD CONSTRAINT "ws_tasks_assigner_id_users_id_fk" FOREIGN KEY ("assigner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_tasks" ADD CONSTRAINT "ws_tasks_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_tasks" ADD CONSTRAINT "ws_tasks_current_approver_id_users_id_fk" FOREIGN KEY ("current_approver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ws_folders_tree_idx" ON "ws_folders" USING btree ("tree_id","scope") WHERE "ws_folders"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ws_list_members_user_idx" ON "ws_list_members" USING btree ("user_id","role");--> statement-breakpoint
CREATE INDEX "ws_lists_tree_idx" ON "ws_lists" USING btree ("tree_id","status") WHERE "ws_lists"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ws_lists_owner_idx" ON "ws_lists" USING btree ("owner_id") WHERE "ws_lists"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ws_sections_list_idx" ON "ws_sections" USING btree ("list_id","position") WHERE "ws_sections"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ws_task_contents_task_idx" ON "ws_task_contents" USING btree ("task_id","region");--> statement-breakpoint
CREATE INDEX "ws_task_history_task_idx" ON "ws_task_history" USING btree ("task_id","created_at","id");--> statement-breakpoint
CREATE INDEX "ws_task_watchers_user_idx" ON "ws_task_watchers" USING btree ("user_id","task_id");--> statement-breakpoint
CREATE INDEX "ws_tasks_assignee_open_idx" ON "ws_tasks" USING btree ("assignee_id","due_date") WHERE "ws_tasks"."deleted_at" IS NULL AND "ws_tasks"."status" IN ('todo', 'doing', 'review');--> statement-breakpoint
CREATE INDEX "ws_tasks_assigner_open_idx" ON "ws_tasks" USING btree ("assigner_id","due_date") WHERE "ws_tasks"."deleted_at" IS NULL AND "ws_tasks"."status" IN ('todo', 'doing', 'review');--> statement-breakpoint
CREATE INDEX "ws_tasks_approver_open_idx" ON "ws_tasks" USING btree ("current_approver_id") WHERE "ws_tasks"."deleted_at" IS NULL AND "ws_tasks"."status" IN ('todo', 'doing', 'review') AND "ws_tasks"."current_approver_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "ws_tasks_inbox_assignee_idx" ON "ws_tasks" USING btree ("assignee_id","created_at") WHERE "ws_tasks"."deleted_at" IS NULL AND "ws_tasks"."status" IN ('todo', 'doing', 'review') AND ("ws_tasks"."list_id" IS NULL OR "ws_tasks"."priority" IS NULL OR "ws_tasks"."due_date" IS NULL);--> statement-breakpoint
CREATE INDEX "ws_tasks_inbox_creator_idx" ON "ws_tasks" USING btree ("created_by","created_at") WHERE "ws_tasks"."deleted_at" IS NULL AND "ws_tasks"."status" IN ('todo', 'doing', 'review') AND "ws_tasks"."assignee_id" IS NULL;--> statement-breakpoint
CREATE INDEX "ws_tasks_list_idx" ON "ws_tasks" USING btree ("list_id","status") WHERE "ws_tasks"."deleted_at" IS NULL AND "ws_tasks"."list_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "ws_tasks_row_idx" ON "ws_tasks" USING btree ("row_table_id","row_id") WHERE "ws_tasks"."deleted_at" IS NULL AND "ws_tasks"."row_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "ws_tasks_parent_idx" ON "ws_tasks" USING btree ("parent_id") WHERE "ws_tasks"."deleted_at" IS NULL AND "ws_tasks"."parent_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "ws_tasks_name_trgm_idx" ON "ws_tasks" USING gin ("name" gin_trgm_ops) WHERE "deleted_at" IS NULL;
