CREATE TABLE "automation_sheet_cursors" (
	"automation_id" uuid PRIMARY KEY NOT NULL,
	"version_id" uuid NOT NULL,
	"node_id" text NOT NULL,
	"source_id" uuid NOT NULL,
	"sheet_id" integer NOT NULL,
	"epoch" uuid NOT NULL,
	"cursor" integer NOT NULL,
	"fingerprint" text NOT NULL,
	"header_hash" text NOT NULL,
	"pending" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'ok' NOT NULL,
	"error_code" text,
	"error_message" text,
	"error_since" timestamp with time zone,
	"next_poll_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automation_sheet_sources" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"kind" text NOT NULL,
	"owner_user_id" uuid,
	"tree_manager_id" uuid,
	"picked_by" uuid NOT NULL,
	"file_id" text NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "automation_sheet_cursors" ADD CONSTRAINT "automation_sheet_cursors_automation_id_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."automations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_sheet_sources" ADD CONSTRAINT "automation_sheet_sources_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_sheet_sources" ADD CONSTRAINT "automation_sheet_sources_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_sheet_sources" ADD CONSTRAINT "automation_sheet_sources_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_sheet_sources" ADD CONSTRAINT "automation_sheet_sources_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_sheet_sources" ADD CONSTRAINT "automation_sheet_sources_tree_manager_id_users_id_fk" FOREIGN KEY ("tree_manager_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_sheet_sources" ADD CONSTRAINT "automation_sheet_sources_picked_by_users_id_fk" FOREIGN KEY ("picked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "automation_sheet_cursors_poll_idx" ON "automation_sheet_cursors" USING btree ("next_poll_at");--> statement-breakpoint
CREATE INDEX "automation_sheet_sources_owner_idx" ON "automation_sheet_sources" USING btree ("owner_user_id");--> statement-breakpoint
CREATE INDEX "automation_sheet_sources_tree_idx" ON "automation_sheet_sources" USING btree ("tree_manager_id");