ALTER TABLE "automation_runs" ADD COLUMN "record_key" text;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD COLUMN "available_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD COLUMN "heartbeat_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD COLUMN "dismissed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD COLUMN "dismissed_by" uuid;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_dismissed_by_users_id_fk" FOREIGN KEY ("dismissed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "automation_runs_queue_idx" ON "automation_runs" USING btree ("status","available_at");--> statement-breakpoint
CREATE INDEX "automation_runs_record_idx" ON "automation_runs" USING btree ("automation_id","record_key");