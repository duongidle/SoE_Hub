CREATE TABLE "form_response_watches" (
	"form_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"pending" integer DEFAULT 0 NOT NULL,
	"window_until" timestamp with time zone,
	"seen_events" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "form_response_watches_form_id_user_id_pk" PRIMARY KEY("form_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "form_response_watches" ADD CONSTRAINT "form_response_watches_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_response_watches" ADD CONSTRAINT "form_response_watches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "form_response_watches_due_idx" ON "form_response_watches" USING btree ("window_until");