import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { newId } from "./columns";
import { users } from "./users";

/**
 * Minimal in-app notifications (design module1 section 9; Module 6 extends it).
 * Created by the outbox subscriber, one row per recipient; `source_event_id` makes delivery idempotent.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    data: jsonb("data")
      .notNull()
      .default(sql`'{}'::jsonb`),
    readAt: timestamp("read_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    /** When a secret in the notification (a verification code) was removed. */
    scrubbedAt: timestamp("scrubbed_at", { withTimezone: true, mode: "date" }),
    sourceEventId: uuid("source_event_id"),
    /** Group for filtering: deal, datahub, ai, account, reminder... (design module6 2.1). */
    category: text("category").notNull().default("system"),
    /** `normal` | `important`. */
    priority: text("priority").notNull().default("normal"),
    link: text("link"),
    objectType: text("object_type"),
    objectId: text("object_id"),
    actorId: uuid("actor_id"),
    /** Channel of the actor: `web`, `api`, `mcp (<connection name>)`... */
    via: text("via"),
    /** NULL: only to know. `open` | `done`: the person has something to do (the "Cần xử lý" tab). Declared per type in the notification catalog. */
    actionState: text("action_state"),
    doneAt: timestamp("done_at", { withTimezone: true, mode: "date" }),
    /** While in the future an open action is hidden from the "Cần xử lý" tab (Nhắc lại sau). */
    snoozeUntil: timestamp("snooze_until", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    index("notifications_user_idx").on(t.userId, t.createdAt.desc()),
    index("notifications_action_idx").on(t.userId, t.actionState).where(sql`${t.actionState} IS NOT NULL`),
    index("notifications_open_object_idx").on(t.objectType, t.objectId).where(sql`${t.actionState} = 'open'`),
    index("notifications_unread_idx").on(t.userId).where(sql`${t.readAt} IS NULL`),
    uniqueIndex("notifications_source_uq").on(t.sourceEventId, t.userId),
  ],
);

/** Per-person notification settings (design module6 14): types switched off (never a mandatory one), the morning digest flag, its time and weekdays. */
export const notificationSettings = pgTable("notification_settings", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id),
  disabledTypes: text("disabled_types")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  morningDigest: boolean("morning_digest").notNull().default(true),
  /** Vietnam time the morning digest is sent, "HH:MM" on a 15-minute step (design module6 5.5; default 08:00). */
  morningDigestAt: text("morning_digest_at").notNull().default("08:00"),
  /** Weekdays the digest is sent: 0 = Sunday ... 6 = Saturday (default every day). */
  morningDigestDays: smallint("morning_digest_days")
    .array()
    .notNull()
    .default(sql`'{0,1,2,3,4,5,6}'::smallint[]`),
  /** Types that are not pushed to the person's devices (Web Push, Module 10 mục 7); the bell still gets them. */
  pushDisabledTypes: text("push_disabled_types")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (t) => [
  // The same rules as the API's (notification/digest-schedule.ts), so no write that skips the API stores a time or day the digest job cannot read.
  check("notification_settings_digest_at_chk", sql`${t.morningDigestAt} ~ '^([01][0-9]|2[0-3]):(00|15|30|45)$'`),
  check("notification_settings_digest_days_chk", sql`${t.morningDigestDays} <@ '{0,1,2,3,4,5,6}'::smallint[] AND cardinality(${t.morningDigestDays}) >= 1`),
]);

/** One browser or phone that turned Web Push on (design module6 8). A dead endpoint (404/410) is removed on the first failed send. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    /** Short readable name of the device, from the user agent ("Chrome trên macOS"). */
    device: text("device").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [uniqueIndex("push_subscriptions_endpoint_uq").on(t.endpoint), index("push_subscriptions_user_idx").on(t.userId)],
);

/** A person's own reminder (design module6 4). `due_at` is the next time it fires. */
export const reminders = pgTable(
  "reminders",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    content: text("content").notNull(),
    dueAt: timestamp("due_at", { withTimezone: true, mode: "date" }).notNull(),
    /** `none` | `daily` | `weekly` | `monthly` */
    repeat: text("repeat").notNull().default("none"),
    /** Weekly: ISO weekdays 1 (Monday) to 7 (Sunday). */
    weekdays: integer("weekdays")
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    /** Monthly: the day of month asked for (31 falls on the last day of shorter months). */
    anchorDay: integer("anchor_day").notNull().default(1),
    /** Last day (Vietnam date) the reminder may fire. */
    untilDate: date("until_date", { mode: "string" }),
    objectType: text("object_type"),
    objectId: text("object_id"),
    /** `pending` (waits for `due_at`) | `fired` (sent, not marked done) | `done` */
    status: text("status").notNull().default("pending"),
    lastFiredAt: timestamp("last_fired_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("reminders_due_idx").on(t.dueAt).where(sql`${t.status} = 'pending'`), index("reminders_user_idx").on(t.userId, t.status, t.dueAt)],
);

/** A general announcement sent by hand (design module6 7). The recipients are fixed at the time of sending; `recalled_at` set = withdrawn from every inbox. */
export const announcements = pgTable(
  "announcements",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    senderId: uuid("sender_id")
      .notNull()
      .references(() => users.id),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    important: boolean("important").notNull().default(false),
    /** What the sender chose: `{ all?, trees?: manager ids, teams?: leader ids, user_ids? }`. */
    scope: jsonb("scope")
      .notNull()
      .default(sql`'{}'::jsonb`),
    recipientCount: integer("recipient_count").notNull().default(0),
    recalledAt: timestamp("recalled_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("announcements_sender_idx").on(t.senderId, t.createdAt.desc())],
);

export const announcementRecipients = pgTable(
  "announcement_recipients",
  {
    announcementId: uuid("announcement_id")
      .notNull()
      .references(() => announcements.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
  },
  (t) => [primaryKey({ columns: [t.announcementId, t.userId] }), index("announcement_recipients_user_idx").on(t.userId)],
);
