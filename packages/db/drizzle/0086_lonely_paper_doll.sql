CREATE TABLE "form_source_credentials" (
	"id" uuid PRIMARY KEY NOT NULL,
	"form_id" uuid NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"host" text NOT NULL,
	"send_in" text NOT NULL,
	"param_name" text NOT NULL,
	"prefix" text DEFAULT '' NOT NULL,
	"secret_enc" text NOT NULL,
	"masked" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "form_source_credentials" ADD CONSTRAINT "form_source_credentials_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_source_credentials" ADD CONSTRAINT "form_source_credentials_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "form_source_credentials_form_idx" ON "form_source_credentials" USING btree ("form_id");