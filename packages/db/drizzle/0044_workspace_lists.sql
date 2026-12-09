CREATE TABLE "ws_list_folder_links" (
	"user_id" uuid NOT NULL,
	"list_id" uuid NOT NULL,
	"folder_id" uuid NOT NULL,
	CONSTRAINT "ws_list_folder_links_user_id_list_id_pk" PRIMARY KEY("user_id","list_id")
);
--> statement-breakpoint
CREATE TABLE "ws_list_pins" (
	"user_id" uuid NOT NULL,
	"list_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ws_list_pins_user_id_list_id_pk" PRIMARY KEY("user_id","list_id")
);
--> statement-breakpoint
ALTER TABLE "ws_lists" ADD COLUMN "name_key" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ws_lists" ADD COLUMN "icon" text;--> statement-breakpoint
ALTER TABLE "ws_lists" ADD COLUMN "color" text;--> statement-breakpoint
ALTER TABLE "ws_lists" ADD COLUMN "goal" text;--> statement-breakpoint
ALTER TABLE "ws_lists" ADD COLUMN "note" jsonb;--> statement-breakpoint
ALTER TABLE "ws_lists" ADD COLUMN "start_date" date;--> statement-breakpoint
ALTER TABLE "ws_lists" ADD COLUMN "due_date" date;--> statement-breakpoint
ALTER TABLE "ws_lists" ADD COLUMN "priority" text;--> statement-breakpoint
ALTER TABLE "ws_lists" ADD COLUMN "default_view" text;--> statement-breakpoint
ALTER TABLE "ws_sections" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "ws_sections" ADD COLUMN "due_date" date;--> statement-breakpoint
ALTER TABLE "ws_list_folder_links" ADD CONSTRAINT "ws_list_folder_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_list_folder_links" ADD CONSTRAINT "ws_list_folder_links_list_id_ws_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."ws_lists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_list_folder_links" ADD CONSTRAINT "ws_list_folder_links_folder_id_ws_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."ws_folders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_list_pins" ADD CONSTRAINT "ws_list_pins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_list_pins" ADD CONSTRAINT "ws_list_pins_list_id_ws_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."ws_lists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ws_list_folder_links_folder_idx" ON "ws_list_folder_links" USING btree ("folder_id");--> statement-breakpoint
UPDATE "ws_lists" SET "name_key" = "id"::text WHERE "name_key" = '';--> statement-breakpoint
CREATE UNIQUE INDEX "ws_lists_team_name_uq" ON "ws_lists" USING btree ("tree_id","name_key") WHERE "ws_lists"."deleted_at" IS NULL AND "ws_lists"."kind" = 'team';--> statement-breakpoint
CREATE UNIQUE INDEX "ws_lists_personal_name_uq" ON "ws_lists" USING btree ("owner_id","name_key") WHERE "ws_lists"."deleted_at" IS NULL AND "ws_lists"."kind" = 'personal';