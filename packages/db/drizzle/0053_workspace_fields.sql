CREATE TABLE "ws_field_defs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"tree_id" uuid NOT NULL,
	"list_id" uuid,
	"region" text NOT NULL,
	"type" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"hint" text,
	"required" boolean DEFAULT false NOT NULL,
	"default_value" jsonb,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ws_field_values" (
	"task_id" uuid NOT NULL,
	"field_id" uuid NOT NULL,
	"round" integer DEFAULT 0 NOT NULL,
	"value" jsonb,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "ws_field_values_task_id_field_id_round_pk" PRIMARY KEY("task_id","field_id","round")
);
--> statement-breakpoint
CREATE TABLE "ws_settings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"tree_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ws_field_defs" ADD CONSTRAINT "ws_field_defs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_field_defs" ADD CONSTRAINT "ws_field_defs_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_field_defs" ADD CONSTRAINT "ws_field_defs_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_field_defs" ADD CONSTRAINT "ws_field_defs_tree_id_users_id_fk" FOREIGN KEY ("tree_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_field_defs" ADD CONSTRAINT "ws_field_defs_list_id_ws_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."ws_lists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_field_values" ADD CONSTRAINT "ws_field_values_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_field_values" ADD CONSTRAINT "ws_field_values_field_id_ws_field_defs_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."ws_field_defs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_field_values" ADD CONSTRAINT "ws_field_values_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_settings" ADD CONSTRAINT "ws_settings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_settings" ADD CONSTRAINT "ws_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_settings" ADD CONSTRAINT "ws_settings_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_settings" ADD CONSTRAINT "ws_settings_tree_id_users_id_fk" FOREIGN KEY ("tree_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ws_field_defs_list_idx" ON "ws_field_defs" USING btree ("list_id","region","position") WHERE "ws_field_defs"."list_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "ws_field_defs_tree_idx" ON "ws_field_defs" USING btree ("tree_id","region","position") WHERE "ws_field_defs"."list_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ws_field_defs_list_name_uq" ON "ws_field_defs" USING btree ("list_id","name_key") WHERE "ws_field_defs"."list_id" IS NOT NULL AND NOT "ws_field_defs"."hidden";--> statement-breakpoint
CREATE UNIQUE INDEX "ws_field_defs_tree_name_uq" ON "ws_field_defs" USING btree ("tree_id","name_key") WHERE "ws_field_defs"."list_id" IS NULL AND NOT "ws_field_defs"."hidden";--> statement-breakpoint
CREATE INDEX "ws_field_values_field_idx" ON "ws_field_values" USING btree ("field_id","task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ws_settings_tree_key_uq" ON "ws_settings" USING btree ("tree_id","key");
--> statement-breakpoint
-- Quy tắc nhắc hạn của từng cây chuyển từ system_settings sang ws_settings (mốc "lần chạy cuối" vẫn ở system_settings, dùng chung engine với Deal).
INSERT INTO "ws_settings" ("id", "tree_id", "key", "value", "created_at", "updated_at", "version")
SELECT gen_random_uuid(), substring(s."key" from 'workspace\.due_rules:(.*)$')::uuid, 'due_rules', s."value", s."created_at", s."updated_at", 1
FROM "system_settings" s
WHERE s."key" ~ '^workspace\.due_rules:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  AND EXISTS (SELECT 1 FROM "users" u WHERE u."id" = substring(s."key" from 'workspace\.due_rules:(.*)$')::uuid);
--> statement-breakpoint
DELETE FROM "system_settings" s
WHERE s."key" ~ '^workspace\.due_rules:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  AND EXISTS (SELECT 1 FROM "ws_settings" w WHERE w."key" = 'due_rules' AND w."tree_id" = substring(s."key" from 'workspace\.due_rules:(.*)$')::uuid);
