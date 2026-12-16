ALTER TABLE "ws_lists" ADD COLUMN "next_approver_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "ws_task_deps" ADD COLUMN "kind" text DEFAULT 'fs' NOT NULL;--> statement-breakpoint
ALTER TABLE "ws_tasks" ADD COLUMN "pending_approver_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "ws_task_deps" ADD CONSTRAINT "ws_task_deps_kind_chk" CHECK ("ws_task_deps"."kind" IN ('fs', 'ss', 'ff'));