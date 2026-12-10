CREATE TABLE "ws_saved_views" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"scope_kind" text DEFAULT 'all' NOT NULL,
	"list_id" uuid,
	"view_type" text,
	"filter" jsonb,
	"group_by" text,
	"sort" text,
	"columns" jsonb,
	"position" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
DROP INDEX "ws_tags_shared_uq";--> statement-breakpoint
DROP INDEX "ws_tags_personal_uq";--> statement-breakpoint
ALTER TABLE "ws_tags" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "ws_saved_views" ADD CONSTRAINT "ws_saved_views_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_saved_views" ADD CONSTRAINT "ws_saved_views_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_saved_views" ADD CONSTRAINT "ws_saved_views_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_saved_views" ADD CONSTRAINT "ws_saved_views_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_saved_views" ADD CONSTRAINT "ws_saved_views_list_id_ws_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."ws_lists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ws_saved_views_owner_idx" ON "ws_saved_views" USING btree ("owner_id","position") WHERE "ws_saved_views"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ws_saved_views_list_idx" ON "ws_saved_views" USING btree ("list_id") WHERE "ws_saved_views"."list_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "ws_tags" ADD CONSTRAINT "ws_tags_parent_id_ws_tags_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."ws_tags"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ws_tags_parent_idx" ON "ws_tags" USING btree ("parent_id") WHERE "ws_tags"."parent_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ws_tags_shared_uq" ON "ws_tags" USING btree ("tree_id",coalesce("parent_id", '00000000-0000-0000-0000-000000000000'::uuid),"name_norm") WHERE "ws_tags"."scope" = 'shared' AND "ws_tags"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ws_tags_personal_uq" ON "ws_tags" USING btree ("owner_id",coalesce("parent_id", '00000000-0000-0000-0000-000000000000'::uuid),"name_norm") WHERE "ws_tags"."scope" = 'personal' AND "ws_tags"."deleted_at" IS NULL;