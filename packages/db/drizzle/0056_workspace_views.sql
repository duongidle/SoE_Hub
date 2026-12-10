CREATE TABLE "ws_matrix_overrides" (
	"user_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"urgent" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ws_matrix_overrides_user_id_task_id_pk" PRIMARY KEY("user_id","task_id")
);
--> statement-breakpoint
CREATE TABLE "ws_task_deps" (
	"before_id" uuid NOT NULL,
	"after_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ws_task_deps_before_id_after_id_pk" PRIMARY KEY("before_id","after_id")
);
--> statement-breakpoint
ALTER TABLE "ws_matrix_overrides" ADD CONSTRAINT "ws_matrix_overrides_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_matrix_overrides" ADD CONSTRAINT "ws_matrix_overrides_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_task_deps" ADD CONSTRAINT "ws_task_deps_before_id_ws_tasks_id_fk" FOREIGN KEY ("before_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_task_deps" ADD CONSTRAINT "ws_task_deps_after_id_ws_tasks_id_fk" FOREIGN KEY ("after_id") REFERENCES "public"."ws_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_task_deps" ADD CONSTRAINT "ws_task_deps_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ws_matrix_overrides_task_idx" ON "ws_matrix_overrides" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "ws_task_deps_after_idx" ON "ws_task_deps" USING btree ("after_id");