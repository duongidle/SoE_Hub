-- Module 14 mục 14 (14J-A): a player has a code of its own (`id`), the account is optional, and an anonymous player keeps only the hash of a cookie secret.
-- Players and answers that exist keep every row: each old player gets an id and each old answer is linked to it.
ALTER TABLE "game_players" ADD COLUMN "id" uuid;--> statement-breakpoint
UPDATE "game_players" SET "id" = gen_random_uuid();--> statement-breakpoint
ALTER TABLE "game_players" ALTER COLUMN "id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "game_answers" ADD COLUMN "player_id" uuid;--> statement-breakpoint
UPDATE "game_answers" a SET "player_id" = p."id" FROM "game_players" p WHERE p."room_id" = a."room_id" AND p."user_id" = a."user_id";--> statement-breakpoint
ALTER TABLE "game_answers" ALTER COLUMN "player_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "game_answers" DROP CONSTRAINT "game_answers_room_id_question_index_user_id_pk";--> statement-breakpoint
ALTER TABLE "game_answers" DROP CONSTRAINT "game_answers_user_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "game_players" DROP CONSTRAINT "game_players_room_id_user_id_pk";--> statement-breakpoint
ALTER TABLE "game_players" ADD CONSTRAINT "game_players_pkey" PRIMARY KEY ("id");--> statement-breakpoint
ALTER TABLE "game_players" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "game_players" ADD COLUMN "token_hash" text;--> statement-breakpoint
ALTER TABLE "game_players" ADD COLUMN "info" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "game_answers" ADD CONSTRAINT "game_answers_room_id_question_index_player_id_pk" PRIMARY KEY("room_id","question_index","player_id");--> statement-breakpoint
ALTER TABLE "game_answers" ADD CONSTRAINT "game_answers_player_id_game_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."game_players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "game_players_user_uq" ON "game_players" USING btree ("room_id","user_id") WHERE user_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "game_players_token_uq" ON "game_players" USING btree ("room_id","token_hash") WHERE token_hash IS NOT NULL;--> statement-breakpoint
ALTER TABLE "game_answers" DROP COLUMN "user_id";
