ALTER TABLE "notifications" ADD COLUMN "action_state" text;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "snooze_until" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "notifications_action_idx" ON "notifications" USING btree ("user_id","action_state") WHERE "notifications"."action_state" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "notifications_open_object_idx" ON "notifications" USING btree ("object_type","object_id") WHERE "notifications"."action_state" = 'open';