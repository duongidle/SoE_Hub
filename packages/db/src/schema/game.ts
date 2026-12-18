import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { newId } from "./columns";
import { forms } from "./forms";
import { users } from "./users";

/**
 * Module 14 (design module14 5): one live game room. `questions` is the snapshot of the published game (answers included: a server secret),
 * so editing the form during a game changes nothing. `seq` is the version of the room state: every host command checks it.
 * Statuses: lobby, intro, question, reveal, leaderboard, ended, cancelled.
 */
export const gameRooms = pgTable(
  "game_rooms",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id),
    formVersion: integer("form_version").notNull(),
    hostId: uuid("host_id")
      .notNull()
      .references(() => users.id),
    pin: text("pin").notNull(),
    status: text("status").notNull().default("lobby"),
    /** -1 in the lobby. */
    currentIndex: integer("current_index").notNull().default(-1),
    /** When the answer buttons open (the intro ends) and when the question closes. */
    answersOpenAt: timestamp("answers_open_at", { withTimezone: true, mode: "date" }),
    deadline: timestamp("deadline", { withTimezone: true, mode: "date" }),
    questions: jsonb("questions")
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Theme and music of the game at the time the room opened: `{ theme, music: { lobby, question, podium } }`, a copy like `questions`. */
    settings: jsonb("settings")
      .notNull()
      .default(sql`'{}'::jsonb`),
    lockJoin: boolean("lock_join").notNull().default(false),
    /** A trial room (design module14 8a): only the owner and the co-organisers get in; it is deleted when it ends. */
    trial: boolean("trial").notNull().default(false),
    seq: integer("seq").notNull().default(0),
    /** Indexes of the questions the host skipped (no points). */
    skipped: integer("skipped").array().notNull().default(sql`'{}'::integer[]`),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true, mode: "date" }),
    /** When the result was last written to the Datahub tables (`game.room.export`); null = never. */
    exportedAt: timestamp("exported_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    uniqueIndex("game_rooms_pin_live_uq").on(t.pin).where(sql`status NOT IN ('ended', 'cancelled')`),
    index("game_rooms_form_idx").on(t.formId, t.createdAt.desc()),
    index("game_rooms_host_idx").on(t.hostId, t.createdAt.desc()),
    index("game_rooms_ended_idx").on(t.endedAt),
  ],
);

/**
 * A person in a room. `id` is the player code every game query uses. `user_id` is the account of a signed-in player; an anonymous player of a public
 * game has none (design module14 14.3) and a secret in a cookie instead: only its SHA-256 is kept (`token_hash`). `info` holds what the player filled
 * in at the door (design module14 14.1): never sent to a player screen, a signal, the audit log or the AI.
 */
export const gamePlayers = pgTable(
  "game_players",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    roomId: uuid("room_id")
      .notNull()
      .references(() => gameRooms.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id),
    tokenHash: text("token_hash"),
    nickname: text("nickname").notNull(),
    info: jsonb("info")
      .notNull()
      .default(sql`'{}'::jsonb`),
    score: integer("score").notNull().default(0),
    streak: integer("streak").notNull().default(0),
    correctCount: integer("correct_count").notNull().default(0),
    joinedAt: timestamp("joined_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    kicked: boolean("kicked").notNull().default(false),
  },
  (t) => [
    uniqueIndex("game_players_user_uq").on(t.roomId, t.userId).where(sql`user_id IS NOT NULL`),
    uniqueIndex("game_players_token_uq").on(t.roomId, t.tokenHash).where(sql`token_hash IS NOT NULL`),
    uniqueIndex("game_players_nickname_uq").on(t.roomId, sql`lower(${t.nickname})`),
    index("game_players_rank_idx").on(t.roomId, t.score.desc()),
  ],
);

/** One answer of one player to one question. The primary key stops a second answer (design module14 5). */
export const gameAnswers = pgTable(
  "game_answers",
  {
    roomId: uuid("room_id")
      .notNull()
      .references(() => gameRooms.id, { onDelete: "cascade" }),
    questionIndex: integer("question_index").notNull(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => gamePlayers.id, { onDelete: "cascade" }),
    answer: jsonb("answer").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    elapsedMs: integer("elapsed_ms").notNull().default(0),
    /** Null until the question is revealed (a poll has no right answer: stays null). */
    correct: boolean("correct"),
    points: integer("points").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.roomId, t.questionIndex, t.playerId] })],
);
