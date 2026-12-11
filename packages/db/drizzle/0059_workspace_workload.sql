CREATE TABLE "ws_user_shifts" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"shift_start" text NOT NULL,
	"shift_end" text NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ws_lists" ADD COLUMN "default_est_min" integer;--> statement-breakpoint
ALTER TABLE "ws_user_shifts" ADD CONSTRAINT "ws_user_shifts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ws_user_shifts" ADD CONSTRAINT "ws_user_shifts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;