CREATE TABLE "game_answers" (
	"room_id" uuid NOT NULL,
	"question_index" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"answer" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"elapsed_ms" integer DEFAULT 0 NOT NULL,
	"correct" boolean,
	"points" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "game_answers_room_id_question_index_user_id_pk" PRIMARY KEY("room_id","question_index","user_id")
);
--> statement-breakpoint
CREATE TABLE "game_players" (
	"room_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"nickname" text NOT NULL,
	"score" integer DEFAULT 0 NOT NULL,
	"streak" integer DEFAULT 0 NOT NULL,
	"correct_count" integer DEFAULT 0 NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"kicked" boolean DEFAULT false NOT NULL,
	CONSTRAINT "game_players_room_id_user_id_pk" PRIMARY KEY("room_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "game_rooms" (
	"id" uuid PRIMARY KEY NOT NULL,
	"form_id" uuid NOT NULL,
	"form_version" integer NOT NULL,
	"host_id" uuid NOT NULL,
	"pin" text NOT NULL,
	"status" text DEFAULT 'lobby' NOT NULL,
	"current_index" integer DEFAULT -1 NOT NULL,
	"answers_open_at" timestamp with time zone,
	"deadline" timestamp with time zone,
	"questions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"lock_join" boolean DEFAULT false NOT NULL,
	"trial" boolean DEFAULT false NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL,
	"skipped" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "forms" ADD COLUMN "kind" text DEFAULT 'form' NOT NULL;--> statement-breakpoint
ALTER TABLE "game_answers" ADD CONSTRAINT "game_answers_room_id_game_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."game_rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_answers" ADD CONSTRAINT "game_answers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_players" ADD CONSTRAINT "game_players_room_id_game_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."game_rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_players" ADD CONSTRAINT "game_players_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_rooms" ADD CONSTRAINT "game_rooms_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."forms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_rooms" ADD CONSTRAINT "game_rooms_host_id_users_id_fk" FOREIGN KEY ("host_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "game_players_nickname_uq" ON "game_players" USING btree ("room_id",lower("nickname"));--> statement-breakpoint
CREATE INDEX "game_players_rank_idx" ON "game_players" USING btree ("room_id","score" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "game_rooms_pin_live_uq" ON "game_rooms" USING btree ("pin") WHERE status NOT IN ('ended', 'cancelled');--> statement-breakpoint
CREATE INDEX "game_rooms_form_idx" ON "game_rooms" USING btree ("form_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "game_rooms_host_idx" ON "game_rooms" USING btree ("host_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "game_rooms_ended_idx" ON "game_rooms" USING btree ("ended_at");