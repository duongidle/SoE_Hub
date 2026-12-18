-- Dương 18/12: the Lịch view of Workhub is gone (the Gantt shows progress; the time of day stays in the Lịch menu). Data only: no row is deleted.
UPDATE "ws_lists" SET "default_view" = 'gantt' WHERE "default_view" = 'calendar';
--> statement-breakpoint
UPDATE "ws_saved_views" SET "view_type" = 'gantt' WHERE "view_type" = 'calendar';
--> statement-breakpoint
UPDATE "ws_templates" SET "payload" = jsonb_set("payload", '{list,default_view}', '"gantt"') WHERE "payload" #>> '{list,default_view}' = 'calendar';
