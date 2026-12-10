CREATE TABLE "ws_templates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"tree_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"payload" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ws_templates" ADD CONSTRAINT "ws_templates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_templates" ADD CONSTRAINT "ws_templates_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_templates" ADD CONSTRAINT "ws_templates_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_templates" ADD CONSTRAINT "ws_templates_tree_id_users_id_fk" FOREIGN KEY ("tree_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_templates" ADD CONSTRAINT "ws_templates_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ws_templates_tree_name_uq" ON "ws_templates" USING btree ("tree_id","name_key") WHERE "ws_templates"."deleted_at" IS NULL AND "ws_templates"."scope" = 'tree';--> statement-breakpoint
CREATE UNIQUE INDEX "ws_templates_mine_name_uq" ON "ws_templates" USING btree ("owner_id","name_key") WHERE "ws_templates"."deleted_at" IS NULL AND "ws_templates"."scope" = 'mine';--> statement-breakpoint
CREATE INDEX "ws_templates_tree_idx" ON "ws_templates" USING btree ("tree_id","scope") WHERE "ws_templates"."deleted_at" IS NULL;