-- 14I: the old "tet" theme (plain red) is renamed "red"; "tet" becomes a new, different look.
UPDATE "forms" SET "draft" = jsonb_set("draft", '{game,theme}', '"red"') WHERE "draft" #>> '{game,theme}' = 'tet';--> statement-breakpoint
UPDATE "form_versions" SET "config" = jsonb_set("config", '{game,theme}', '"red"') WHERE "config" #>> '{game,theme}' = 'tet';--> statement-breakpoint
UPDATE "game_rooms" SET "settings" = jsonb_set("settings", '{theme}', '"red"') WHERE "settings" ->> 'theme' = 'tet';
