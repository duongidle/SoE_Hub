CREATE TABLE "automation_hour_counters" (
	"automation_id" uuid NOT NULL,
	"hour_start" timestamp with time zone NOT NULL,
	"runs" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "automation_hour_counters_automation_id_hour_start_pk" PRIMARY KEY("automation_id","hour_start")
);
--> statement-breakpoint
ALTER TABLE "automation_hour_counters" ADD CONSTRAINT "automation_hour_counters_automation_id_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."automations"("id") ON DELETE no action ON UPDATE no action;