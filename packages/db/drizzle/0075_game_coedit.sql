CREATE TABLE "form_editors" (
	"form_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "form_editors_form_id_user_id_pk" PRIMARY KEY("form_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "dh_jobs" DROP CONSTRAINT "dh_jobs_kind_chk";--> statement-breakpoint
ALTER TABLE "dh_shares" ADD COLUMN "source_form_id" uuid;--> statement-breakpoint
ALTER TABLE "game_rooms" ADD COLUMN "exported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "form_editors" ADD CONSTRAINT "form_editors_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_editors" ADD CONSTRAINT "form_editors_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_editors" ADD CONSTRAINT "form_editors_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "form_editors_user_idx" ON "form_editors" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "dh_jobs" ADD CONSTRAINT "dh_jobs_kind_chk" CHECK ("dh_jobs"."kind" IN ('import', 'export', 'game_export'));