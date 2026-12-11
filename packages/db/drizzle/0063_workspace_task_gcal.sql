CREATE TABLE "ws_task_gcal" (
	"id" uuid PRIMARY KEY NOT NULL,
	"task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"calendar_id" text NOT NULL,
	"event_id" text NOT NULL,
	"etag" text,
	"remote_updated" timestamp with time zone,
	"visibility" text DEFAULT 'default' NOT NULL,
	"summary" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ws_task_gcal" ADD CONSTRAINT "ws_task_gcal_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_task_gcal" ADD CONSTRAINT "ws_task_gcal_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ws_task_gcal_task_user_uq" ON "ws_task_gcal" USING btree ("task_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ws_task_gcal_event_uq" ON "ws_task_gcal" USING btree ("user_id","calendar_id","event_id");