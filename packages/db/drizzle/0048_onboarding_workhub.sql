ALTER TABLE "onb_occurrences" ADD COLUMN "task_id" uuid REFERENCES "ws_tasks"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "onb_occ_task_uq" ON "onb_occurrences" ("task_id") WHERE "task_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "onb_occ_pending_idx" ON "onb_occurrences" ("on_date") WHERE "task_id" IS NULL;--> statement-breakpoint
ALTER TABLE "onb_plans" ADD COLUMN "list_id" uuid REFERENCES "ws_lists"("id") ON DELETE SET NULL;
