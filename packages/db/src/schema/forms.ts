import { sql } from "drizzle-orm";
import { boolean, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { newId, standardColumns } from "./columns";
import { users } from "./users";

/** Fixed id of the account that owns the rows written through a public form (design module7 3.1). */
export const PUBLIC_FORM_USER_ID = "00000000-0000-7000-8000-000000000f01";

/**
 * A form (design module7). `draft` is the configuration being edited (`soe-form/1`), the published copies live in `form_versions`;
 * `status` is what the owner chose, what people meet is derived from it (the dates, the response limit and the state of the table).
 */
export const forms = pgTable(
  "forms",
  {
    ...standardColumns(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id),
    name: text("name").notNull(),
    /** No foreign key: a table purged from the trash is not blocked by its form; the form pauses (design module7 1.3). */
    tableId: uuid("table_id"),
    status: text("status").notNull().default("draft"),
    code: text("code").notNull(),
    access: text("access").notNull().default("all_accounts"),
    /** `selected`: `{ user_ids, team_ids (Leader ids), roles, guest_ids, guest_presets }`. */
    audience: jsonb("audience")
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** `{ one_per_user, open_at, close_at, max_responses, closed_message, daily_limit }`. */
    options: jsonb("options")
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** Reserved (design module7 14): stored, not used yet. */
    notifyNewResponse: boolean("notify_new_response").notNull().default(false),
    draft: jsonb("draft")
      .notNull()
      .default(sql`'{}'::jsonb`),
    publishedVersion: integer("published_version").notNull().default(0),
    /** V1-S2: the public link takes responses (false = the owner switched the link off; the code stays). Only the public endpoints look at it. */
    linkEnabled: boolean("link_enabled").notNull().default(true),
    /** V1-S2: when the owner last reminded the people who had not filled (one reminder per form per 24 hours). */
    lastNudgeAt: timestamp("last_nudge_at", { withTimezone: true, mode: "date" }),
    /** Module 14: `form` (a normal form) or `game` (a live quiz played in a room). A game never takes responses through the form endpoints. */
    kind: text("kind").notNull().default("form"),
    /** 7S-2: hashes of the data exposure (tables, conditions, columns a public form shows to strangers) the owner confirmed on the web. A hash that is not here must be confirmed again before the form is published or made public. The latest 10 are kept. */
    exposureAcks: text("exposure_acks")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
  },
  (t) => [uniqueIndex("forms_code_uq").on(t.code), index("forms_owner_idx").on(t.ownerId, t.createdAt.desc()), index("forms_table_idx").on(t.tableId)],
);

export const formVersions = pgTable(
  "form_versions",
  {
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    config: jsonb("config").notNull(),
    publishedBy: uuid("published_by")
      .notNull()
      .references(() => users.id),
    publishedAt: timestamp("published_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.formId, t.version] })],
);

export const formDrafts = pgTable(
  "form_drafts",
  {
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    answers: jsonb("answers")
      .notNull()
      .default(sql`'{}'::jsonb`),
    formVersion: integer("form_version").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.formId, t.userId] })],
);

/** One row per submission: the link between a form and the row it wrote (`user_id` null = a public form). `attempt_id` is the fill's own code (no double submit). */
export const formResponses = pgTable(
  "form_responses",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    formVersion: integer("form_version").notNull(),
    tableId: uuid("table_id"),
    rowId: uuid("row_id"),
    userId: uuid("user_id").references(() => users.id),
    attemptId: text("attempt_id").notNull(),
    ip: text("ip"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("form_responses_attempt_uq").on(t.formId, t.attemptId), index("form_responses_form_idx").on(t.formId, t.createdAt.desc()), index("form_responses_user_idx").on(t.formId, t.userId)],
);

/** A file a person uploaded through a form: the link ties it to one fill (`attempt_id`) and one question (design module7 5.4). */
export const formUploads = pgTable(
  "form_uploads",
  {
    fileId: uuid("file_id").primaryKey(),
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    attemptId: text("attempt_id").notNull(),
    questionId: text("question_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("form_uploads_attempt_idx").on(t.formId, t.attemptId, t.questionId)],
);

/** The score of one quiz response (design module7 6.4). `details` is one entry per question (points, max, auto or by hand, comment, rubric scores); `result` is `pass`, `fail`, `pending` or `none` (no pass mark). */
export const formScores = pgTable(
  "form_scores",
  {
    responseId: uuid("response_id")
      .primaryKey()
      .references(() => formResponses.id, { onDelete: "cascade" }),
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    formVersion: integer("form_version").notNull(),
    rowId: uuid("row_id"),
    userId: uuid("user_id").references(() => users.id),
    attemptNo: integer("attempt_no").notNull().default(1),
    /** Raw points (sum of the questions) and the maximum; the scale-100 numbers are worked out when shown. */
    score: doublePrecision("score").notNull().default(0),
    maxScore: doublePrecision("max_score").notNull().default(0),
    result: text("result").notNull().default("none"),
    floorFailed: boolean("floor_failed").notNull().default(false),
    details: jsonb("details")
      .notNull()
      .default(sql`'[]'::jsonb`),
    comment: text("comment"),
    gradedBy: uuid("graded_by").references(() => users.id),
    gradedAt: timestamp("graded_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("form_scores_form_idx").on(t.formId, t.result), index("form_scores_user_idx").on(t.formId, t.userId)],
);

/**
 * Co-organisers of a form or a game (design module14 8a, Module 7 changed by Module 14): people the owner shared the editing with. They edit the
 * draft, publish, and (games) try, open and run a room. Only the owner adds or removes them, deletes the form, or changes who may fill it.
 */
export const formEditors = pgTable(
  "form_editors",
  {
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    addedBy: uuid("added_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.formId, t.userId] }), index("form_editors_user_idx").on(t.userId)],
);

/**
 * The key of an "API bên ngoài" source of a form (design module7 2.5, 7S-4). The key is encrypted (`auth/crypto.ts`) and is never returned: `masked` holds only its last four characters.
 * `host` is the domain the key was saved for; a source whose URL moves to another domain does not send it. No row history is kept for this table (it would copy the key).
 */
export const formSourceCredentials = pgTable(
  "form_source_credentials",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    name: text("name").notNull().default(""),
    host: text("host").notNull(),
    /** `header` | `query` */
    sendIn: text("send_in").notNull(),
    /** The name of the header or of the URL parameter that carries the key. */
    paramName: text("param_name").notNull(),
    /** Written before the key (for example `Bearer `). */
    prefix: text("prefix").notNull().default(""),
    secretEnc: text("secret_enc").notNull(),
    masked: text("masked").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("form_source_credentials_form_idx").on(t.formId)],
);

/**
 * "Nhận thông báo khi có phản hồi mới" (design module7, v1.2): one row per (form, person) who switched it on. `windowUntil` ends the quiet window
 * of the last notice (60 minutes); `pending` counts the responses that came inside it and are waiting for the next notice. `seenEvents` are the
 * outbox events already counted, so a retried event counts nothing twice.
 */
export const formResponseWatches = pgTable(
  "form_response_watches",
  {
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    pending: integer("pending").notNull().default(0),
    windowUntil: timestamp("window_until", { withTimezone: true, mode: "date" }),
    seenEvents: text("seen_events").array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.formId, t.userId] }), index("form_response_watches_due_idx").on(t.windowUntil)],
);
