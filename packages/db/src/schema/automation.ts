import { sql } from "drizzle-orm";
import { index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { newId, standardColumns } from "./columns";
import { users } from "./users";

/**
 * Automation (design module13 8.1). One row per automation: a tree one (belongs to the tree of a Manager, edited by Admin or that Manager) or a
 * personal one (belongs to a person). The flow being edited is `draft`; `published_version_id` points at the version that runs.
 */
export const automations = pgTable(
  "automations",
  {
    ...standardColumns(),
    /** `tree` | `personal`. */
    kind: text("kind").notNull(),
    /** Personal: the owner. Tree: null. */
    ownerUserId: uuid("owner_user_id").references(() => users.id),
    /** Tree: the Manager at the root of the tree. Personal: null. */
    treeManagerId: uuid("tree_manager_id").references(() => users.id),
    name: text("name").notNull(),
    description: text("description"),
    /** `draft` | `active` | `paused`. */
    status: text("status").notNull().default("draft"),
    pausedReason: text("paused_reason"),
    settings: jsonb("settings")
      .notNull()
      .default(sql`'{}'::jsonb`),
    draft: jsonb("draft").notNull(),
    /** Changes with every save of the draft; the editor sends the one it read (optimistic lock on the draft). */
    draftEtag: text("draft_etag").notNull(),
    publishedVersionId: uuid("published_version_id"),
  },
  (t) => [
    index("automations_owner_idx").on(t.ownerUserId, t.createdAt.desc()),
    index("automations_tree_idx").on(t.treeManagerId, t.createdAt.desc()),
    index("automations_status_idx").on(t.status),
  ],
);

/** A published flow. Never changed after it is written; a run keeps the version it started with. */
export const automationVersions = pgTable(
  "automation_versions",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    automationId: uuid("automation_id")
      .notNull()
      .references(() => automations.id),
    version: integer("version").notNull(),
    flow: jsonb("flow").notNull(),
    publishedBy: uuid("published_by").references(() => users.id),
    publishedAt: timestamp("published_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("automation_versions_uq").on(t.automationId, t.version)],
);

export const automationRuns = pgTable(
  "automation_runs",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    automationId: uuid("automation_id")
      .notNull()
      .references(() => automations.id),
    versionId: uuid("version_id").references(() => automationVersions.id),
    /** Deduplication key: the same trigger event never makes a second run of the same automation. */
    triggerKey: text("trigger_key").notNull(),
    trigger: jsonb("trigger")
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** `queued` | `running` | `waiting` | `succeeded` | `failed` | `skipped` | `cancelled`. */
    status: text("status").notNull().default("queued"),
    reason: text("reason"),
    chainDepth: integer("chain_depth").notNull().default(0),
    nextNode: text("next_node"),
    /** What the run is about (a row id, a task id...): runs of one automation with the same record key run one after the other. Null = no record. */
    recordKey: text("record_key"),
    /** A queued run starts when this time has come (a Delay step, module13 8.2). */
    availableAt: timestamp("available_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    /** Written at every step of a running run: a run whose heartbeat is older than 10 minutes was left by a dead worker and is taken up again. */
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true, mode: "date" }),
    /** The owner marked a failed run as handled ("Cần xử lý"). */
    dismissedAt: timestamp("dismissed_at", { withTimezone: true, mode: "date" }),
    dismissedBy: uuid("dismissed_by").references(() => users.id),
    state: jsonb("state")
      .notNull()
      .default(sql`'{}'::jsonb`),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }),
    finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("automation_runs_trigger_uq").on(t.automationId, t.triggerKey),
    index("automation_runs_automation_idx").on(t.automationId, t.createdAt.desc()),
    index("automation_runs_status_idx").on(t.status, t.createdAt.desc()),
    index("automation_runs_queue_idx").on(t.status, t.availableAt),
    index("automation_runs_record_idx").on(t.automationId, t.recordKey),
  ],
);

/** Runs an automation really started (past its trigger condition) in one clock hour: the hourly cap counts this, atomically (module13 13F-A). */
export const automationHourCounters = pgTable(
  "automation_hour_counters",
  {
    automationId: uuid("automation_id")
      .notNull()
      .references(() => automations.id),
    hourStart: timestamp("hour_start", { withTimezone: true, mode: "date" }).notNull(),
    runs: integer("runs").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.automationId, t.hourStart] })],
);

export const automationRunSteps = pgTable(
  "automation_run_steps",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    runId: uuid("run_id")
      .notNull()
      .references(() => automationRuns.id),
    nodeId: text("node_id").notNull(),
    /** Loop iteration (0 outside a loop). */
    iteration: integer("iteration").notNull().default(0),
    status: text("status").notNull(),
    input: jsonb("input"),
    output: jsonb("output"),
    error: jsonb("error"),
    attempts: integer("attempts").notNull().default(1),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }),
    finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [index("automation_run_steps_run_idx").on(t.runId, t.startedAt)],
);

/** A saved credential for the HTTP node. The value is encrypted (`auth/crypto.ts`) and never returned. Scope as for automations. */
export const automationConnections = pgTable(
  "automation_connections",
  {
    ...standardColumns(),
    kind: text("kind").notNull(),
    ownerUserId: uuid("owner_user_id").references(() => users.id),
    treeManagerId: uuid("tree_manager_id").references(() => users.id),
    name: text("name").notNull(),
    /** `api_key_header` | `bearer` | `basic` */
    authKind: text("auth_kind").notNull(),
    secretEnc: text("secret_enc").notNull(),
    meta: jsonb("meta")
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (t) => [index("automation_connections_owner_idx").on(t.ownerUserId), index("automation_connections_tree_idx").on(t.treeManagerId)],
);

/**
 * A Google Sheet file an automation may use (design module13 16.2). Scope as for connections (`personal` of the owner, `tree` of a Manager). `pickedBy` is the person who picked the file
 * (from the session, never from the client): every read and write runs with THEIR Google account. No token is kept here.
 */
export const automationSheetSources = pgTable(
  "automation_sheet_sources",
  {
    ...standardColumns(),
    kind: text("kind").notNull(),
    ownerUserId: uuid("owner_user_id").references(() => users.id),
    treeManagerId: uuid("tree_manager_id").references(() => users.id),
    pickedBy: uuid("picked_by")
      .notNull()
      .references(() => users.id),
    fileId: text("file_id").notNull(),
    name: text("name").notNull(),
  },
  (t) => [index("automation_sheet_sources_owner_idx").on(t.ownerUserId), index("automation_sheet_sources_tree_idx").on(t.treeManagerId)],
);

/**
 * Where the trigger "Có dòng mới" of one automation stands in its sheet (design module13 16.4). One row per automation; `epoch` changes whenever the mark is taken again (published, switched on
 * again, file or tab changed, rows removed above it), so a run key `sheet:<epoch>:<row>` never repeats for a row that was not run.
 */
export const automationSheetCursors = pgTable(
  "automation_sheet_cursors",
  {
    automationId: uuid("automation_id")
      .primaryKey()
      .references(() => automations.id),
    versionId: uuid("version_id").notNull(),
    nodeId: text("node_id").notNull(),
    sourceId: uuid("source_id").notNull(),
    sheetId: integer("sheet_id").notNull(),
    epoch: uuid("epoch").notNull(),
    /** The last row (1-based) already handled; 1 = only the header row. */
    cursor: integer("cursor").notNull(),
    /** Fingerprint of the cells of the row at `cursor`: tells that rows above were removed. */
    fingerprint: text("fingerprint").notNull(),
    headerHash: text("header_hash").notNull(),
    /** Rows seen at the last look and not run yet: [{ row, fp }]. A row runs when it is the same at the next look. */
    pending: jsonb("pending")
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** `ok` | `error` (the trigger stops until the cause is fixed; looked at again every half hour). */
    status: text("status").notNull().default("ok"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    errorSince: timestamp("error_since", { withTimezone: true, mode: "date" }),
    nextPollAt: timestamp("next_poll_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("automation_sheet_cursors_poll_idx").on(t.nextPollAt)],
);

/** The incoming URL `/hooks/<path_code>` of a webhook trigger node. */
export const automationWebhooks = pgTable(
  "automation_webhooks",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    automationId: uuid("automation_id")
      .notNull()
      .references(() => automations.id),
    nodeId: text("node_id").notNull(),
    pathCode: text("path_code").notNull(),
    secretEnc: text("secret_enc").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("automation_webhooks_path_uq").on(t.pathCode), uniqueIndex("automation_webhooks_node_uq").on(t.automationId, t.nodeId)],
);

export type AutomationRow = typeof automations.$inferSelect;
export type AutomationVersionRow = typeof automationVersions.$inferSelect;
export type AutomationRunRow = typeof automationRuns.$inferSelect;
export type AutomationSheetSourceRow = typeof automationSheetSources.$inferSelect;
export type AutomationSheetCursorRow = typeof automationSheetCursors.$inferSelect;
