import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { standardColumns } from "./columns";
import { users } from "./users";

/**
 * A post of the shared engine (design module8 2): a Knowledge article or an AI Hub skill. The `live_*` columns copy the published version
 * for search and lists; the `tsv` search vector is built when a version is published (`apps/api/src/modules/publish/engine.ts`).
 * `status`: draft | pending | returned (never published) | published (has a live version). Archive is `archived_at`.
 */
export const posts = pgTable(
  "posts",
  {
    ...standardColumns(),
    kind: text("kind").notNull(),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id),
    status: text("status").notNull().default("draft"),
    archivedAt: timestamp("archived_at", { withTimezone: true, mode: "date" }),
    publishedVersion: integer("published_version"),
    lastVersion: integer("last_version").notNull().default(1),
    viewCount: integer("view_count").notNull().default(0),
    downloadCount: integer("download_count").notNull().default(0),
    /** "Team chọn" (R17): set by Admin or an AI Hub reviewer on a published skill; lists and cards show a badge. Not part of any version. */
    teamPick: boolean("team_pick").notNull().default(false),
    firstPublishedAt: timestamp("first_published_at", { withTimezone: true, mode: "date" }),
    liveAt: timestamp("live_at", { withTimezone: true, mode: "date" }),
    liveTitle: text("live_title"),
    liveSummary: text("live_summary"),
    liveTags: text("live_tags")
      .array()
      .notNull()
      .default(sql`'{}'`),
    liveText: text("live_text"),
    liveFacets: jsonb("live_facets")
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (t) => [index("posts_author_idx").on(t.authorId, t.kind, t.updatedAt.desc()), index("posts_kind_status_idx").on(t.kind, t.status, t.archivedAt)],
);

/** One saved copy of a post. At most one "working" copy (draft | pending | returned) per post next to the published one. */
export const postVersions = pgTable(
  "post_versions",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    /** draft | pending | returned | published | superseded (an older published copy) | withdrawn (unpublished). */
    status: text("status").notNull(),
    content: jsonb("content").notNull(),
    /** Copied from the content so lists and the review queue do not load it. */
    title: text("title").notNull().default(""),
    summary: text("summary").notNull().default(""),
    textContent: text("text_content").notNull().default(""),
    checkResult: jsonb("check_result")
      .notNull()
      .default(sql`'{"errors":[],"warnings":[]}'::jsonb`),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    submittedAt: timestamp("submitted_at", { withTimezone: true, mode: "date" }),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true, mode: "date" }),
    decidedVia: text("decided_via"),
    returnReason: text("return_reason"),
    publishedAt: timestamp("published_at", { withTimezone: true, mode: "date" }),
    selfPublished: boolean("self_published").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.postId, t.version] })],
);

/** "Bài này có giúp ích không" (V1-S2): one vote per person per post, can be changed. `reason` only with helpful = false (one line, 300 characters). Names are never read back to authors or reviewers. */
export const postFeedback = pgTable(
  "post_feedback",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    helpful: boolean("helpful").notNull(),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.postId, t.userId] })],
);

/**
 * Who downloaded a skill (redesign 16/12): one row per person, kept apart from `posts.download_count`, which counts every download.
 * The skill page shows "người đang dùng" (distinct people) and the few who downloaded last.
 */
export const skillDownloads = pgTable(
  "skill_downloads",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    firstAt: timestamp("first_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    lastAt: timestamp("last_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.postId, t.userId] }), index("skill_downloads_post_last_idx").on(t.postId, t.lastAt)],
);

/** "Lưu bài" (R17): one row per person per post they saved. Private to the person. */
export const postSaves = pgTable(
  "post_saves",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    savedAt: timestamp("saved_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.postId, t.userId] }), index("post_saves_user_idx").on(t.userId, t.savedAt.desc())],
);

/** "Đã đọc" (R17): set when the reader presses "Đã đọc" (never when only opening). Progress of a reading path is counted from it. */
export const postReads = pgTable(
  "post_reads",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    readAt: timestamp("read_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.postId, t.userId] })],
);

/**
 * Reading path of Knowledge (R17): ordered stages, each an ordered list of article ids (kept in `stages`: [{name, article_ids}]).
 * Audience: `all`, `role` (the person has one of `audience_roles`) or `team` (the person sits in one of the trees `audience_trees`, ids of Managers).
 * `position` orders paths (the first one that matches a person and still has unread articles is shown to them).
 */
export const readingPaths = pgTable(
  "reading_paths",
  {
    ...standardColumns(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    audienceKind: text("audience_kind").notNull().default("all"),
    audienceRoles: text("audience_roles")
      .array()
      .notNull()
      .default(sql`'{}'`),
    audienceTrees: uuid("audience_trees")
      .array()
      .notNull()
      .default(sql`'{}'`),
    stages: jsonb("stages")
      .notNull()
      .default(sql`'[]'::jsonb`),
    enabled: boolean("enabled").notNull().default(true),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("reading_paths_position_idx").on(t.position)],
);

/**
 * Skill set of AI Hub (R17), "bộ skill theo vai trò": a named, ordered list of skills with a tone and up to 3 card icons.
 * `skill_ids` keeps the order; the viewer only gets the skills they can read. `position` orders sets on the home page.
 */
export const skillSets = pgTable(
  "skill_sets",
  {
    ...standardColumns(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /** One of the tones the web maps to its colour tokens: accent | ok | warn | info. */
    tone: text("tone").notNull().default("accent"),
    icons: text("icons")
      .array()
      .notNull()
      .default(sql`'{}'`),
    skillIds: uuid("skill_ids")
      .array()
      .notNull()
      .default(sql`'{}'`),
    enabled: boolean("enabled").notNull().default(true),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("skill_sets_position_idx").on(t.position)],
);
