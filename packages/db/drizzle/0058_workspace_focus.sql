CREATE TABLE "ws_focus_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"user_id" uuid NOT NULL,
	"task_id" uuid,
	"kind" text NOT NULL,
	"state" text DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"paused_sec" integer DEFAULT 0 NOT NULL,
	"active_sec" integer,
	"work_min" integer,
	"break_min" integer,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "ws_stickies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"owner_id" uuid NOT NULL,
	"task_id" uuid,
	"content" text DEFAULT '' NOT NULL,
	"color" text DEFAULT 'yellow' NOT NULL,
	"font_size" integer DEFAULT 14 NOT NULL,
	"collapsed" boolean DEFAULT false NOT NULL,
	"x" integer DEFAULT 40 NOT NULL,
	"y" integer DEFAULT 80 NOT NULL,
	"w" integer DEFAULT 260 NOT NULL,
	"h" integer DEFAULT 220 NOT NULL,
	"position" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ws_focus_sessions" ADD CONSTRAINT "ws_focus_sessions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_focus_sessions" ADD CONSTRAINT "ws_focus_sessions_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_focus_sessions" ADD CONSTRAINT "ws_focus_sessions_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_focus_sessions" ADD CONSTRAINT "ws_focus_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_focus_sessions" ADD CONSTRAINT "ws_focus_sessions_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_stickies" ADD CONSTRAINT "ws_stickies_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_stickies" ADD CONSTRAINT "ws_stickies_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_stickies" ADD CONSTRAINT "ws_stickies_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_stickies" ADD CONSTRAINT "ws_stickies_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_stickies" ADD CONSTRAINT "ws_stickies_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ws_focus_one_running_uq" ON "ws_focus_sessions" USING btree ("user_id") WHERE "ws_focus_sessions"."state" IN ('running', 'paused') AND "ws_focus_sessions"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ws_focus_user_started_idx" ON "ws_focus_sessions" USING btree ("user_id","started_at") WHERE "ws_focus_sessions"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ws_focus_task_idx" ON "ws_focus_sessions" USING btree ("task_id") WHERE "ws_focus_sessions"."task_id" IS NOT NULL AND "ws_focus_sessions"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ws_stickies_owner_idx" ON "ws_stickies" USING btree ("owner_id","position") WHERE "ws_stickies"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ws_stickies_task_uq" ON "ws_stickies" USING btree ("owner_id","task_id") WHERE "ws_stickies"."task_id" IS NOT NULL AND "ws_stickies"."deleted_at" IS NULL;