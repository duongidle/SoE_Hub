CREATE TABLE "ws_task_gcal_skip" (
	"task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ws_task_gcal_skip_task_id_user_id_pk" PRIMARY KEY("task_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "ws_google_links" ADD COLUMN "tasks_auto" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ws_google_links" ADD COLUMN "tasks_auto_calendar" text;--> statement-breakpoint
ALTER TABLE "ws_google_links" ADD COLUMN "tasks_auto_visibility" text DEFAULT 'private' NOT NULL;--> statement-breakpoint
ALTER TABLE "ws_task_gcal" ADD COLUMN "auto" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ws_task_gcal_skip" ADD CONSTRAINT "ws_task_gcal_skip_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_task_gcal_skip" ADD CONSTRAINT "ws_task_gcal_skip_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;