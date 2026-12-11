CREATE TABLE "ws_calendar_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"calendar_id" text NOT NULL,
	"event_id" text NOT NULL,
	"title" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"all_day" boolean DEFAULT false NOT NULL,
	"busy" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ws_form_task_days" (
	"form_id" uuid NOT NULL,
	"day" date NOT NULL,
	"created" integer DEFAULT 0 NOT NULL,
	"overflow" integer DEFAULT 0 NOT NULL,
	"overflow_task_id" uuid,
	CONSTRAINT "ws_form_task_days_form_id_day_pk" PRIMARY KEY("form_id","day")
);
--> statement-breakpoint
CREATE TABLE "ws_form_tasks" (
	"response_id" uuid PRIMARY KEY NOT NULL,
	"form_id" uuid NOT NULL,
	"task_id" uuid,
	"day" date NOT NULL,
	"kind" text DEFAULT 'task' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ws_google_links" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"email" text,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"calendar_on" boolean DEFAULT false NOT NULL,
	"drive_on" boolean DEFAULT false NOT NULL,
	"refresh_token_enc" text NOT NULL,
	"calendar_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" text DEFAULT 'ok' NOT NULL,
	"last_error" text,
	"last_sync_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ws_list_docs" ADD COLUMN "drive_file_id" text;--> statement-breakpoint
ALTER TABLE "ws_list_docs" ADD COLUMN "drive_mime" text;--> statement-breakpoint
ALTER TABLE "ws_list_docs" ADD COLUMN "drive_icon" text;--> statement-breakpoint
ALTER TABLE "ws_calendar_events" ADD CONSTRAINT "ws_calendar_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_google_links" ADD CONSTRAINT "ws_google_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ws_calendar_events_uq" ON "ws_calendar_events" USING btree ("user_id","calendar_id","event_id");--> statement-breakpoint
CREATE INDEX "ws_calendar_events_user_idx" ON "ws_calendar_events" USING btree ("user_id","starts_at");