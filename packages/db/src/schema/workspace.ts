import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid, date, type AnyPgColumn } from "drizzle-orm/pg-core";
import { newId, standardColumns } from "./columns";
import { users } from "./users";

/**
 * Workhub (Module 10, Stage 10A1): tasks and the tables the permission rules read. Design `module10-workspace.md` 12.1.
 * Statuses: `todo` | `doing` | `review` (Chờ duyệt, from 10B) | `done` | `wont_do` | `cancelled`. The open ones are the first three.
 */

/** A team list or a personal list (design 2.3). 10A1 only holds what the permission rules need; the list commands come in 10A2. */
export const wsLists = pgTable(
  "ws_lists",
  {
    ...standardColumns(),
    name: text("name").notNull(),
    /** The name folded for comparison: lower case, no accents, single spaces (see `nameKey` in the workspace module). Unique inside a tree for team lists. */
    nameKey: text("name_key").notNull().default(""),
    /** `team` | `personal`. */
    kind: text("kind").notNull().default("team"),
    icon: text("icon"),
    color: text("color"),
    /** Goal ("Xong list này thì có gì"): plain text. */
    goal: text("goal"),
    /** The list's notes page (editor JSON, design 2.3). */
    note: jsonb("note"),
    startDate: date("start_date", { mode: "string" }),
    dueDate: date("due_date", { mode: "string" }),
    /** `high` | `medium` | `low` | null. */
    priority: text("priority"),
    /** One of the six views of design 9.2: `list` | `board` | `calendar` | `table` | `gantt` | `matrix`. */
    defaultView: text("default_view"),
    /** The Manager whose tree the list belongs to (names are unique inside a tree). */
    treeId: uuid("tree_id").references((): AnyPgColumn => users.id),
    /** Creator; for a personal list the only person who sees it. */
    ownerId: uuid("owner_id")
      .notNull()
      .references((): AnyPgColumn => users.id),
    folderId: uuid("folder_id"),
    /** `active` | `paused` | `done` | `archived`. */
    status: text("status").notNull().default("active"),
    /** `required` | `none` (design 3.5): the value of the list, the last level of the approval chain. */
    approval: text("approval").notNull().default("required"),
    /** Who approves first when the section sets nobody (design 3.9); empty = the giver. */
    defaultApproverId: uuid("default_approver_id").references((): AnyPgColumn => users.id),
    /**
     * The approvers AFTER the default approver, in order (design 3.9 "Chuỗi duyệt cấu hình sẵn theo list"): at most 4, never the default approver, no
     * duplicate; empty when `default_approver_id` is empty. A task copies the usable ones into `ws_tasks.pending_approver_ids` when it is reported done.
     */
    nextApproverIds: uuid("next_approver_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** Default hours of a task of this list that has no estimate (design 8.1 "Theo list"), in minutes; set by the list manager. Null = none. */
    defaultEstMin: integer("default_est_min"),
  },
  (t) => [
    index("ws_lists_tree_idx").on(t.treeId, t.status).where(sql`${t.deletedAt} IS NULL`),
    index("ws_lists_owner_idx").on(t.ownerId).where(sql`${t.deletedAt} IS NULL`),
    // A team list name is unique inside the tree; a personal list name only among the owner's own personal lists (a personal name must never be probed by others).
    uniqueIndex("ws_lists_team_name_uq").on(t.treeId, t.nameKey).where(sql`${t.deletedAt} IS NULL AND ${t.kind} = 'team'`),
    uniqueIndex("ws_lists_personal_name_uq").on(t.ownerId, t.nameKey).where(sql`${t.deletedAt} IS NULL AND ${t.kind} = 'personal'`),
  ],
);

export const wsListMembers = pgTable(
  "ws_list_members",
  {
    listId: uuid("list_id")
      .notNull()
      .references(() => wsLists.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    /** `manager` (Quản lý list) | `member` (Thành viên) | `follower` (Theo dõi). */
    role: text("role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.listId, t.userId] }), index("ws_list_members_user_idx").on(t.userId, t.role)],
);

/** The permission matrix of a list (design 4.1). A missing row means the default; for `see_others` the default is on. */
export const wsListPermissions = pgTable(
  "ws_list_permissions",
  {
    listId: uuid("list_id")
      .notNull()
      .references(() => wsLists.id),
    /** `manager` | `member` | `follower`. */
    role: text("role").notNull(),
    /** `see_others` | `edit_sections` | `edit_notes` | `view_documents` | `upload_documents`. */
    permission: text("permission").notNull(),
    allowed: boolean("allowed").notNull(),
  },
  (t) => [primaryKey({ columns: [t.listId, t.role, t.permission] })],
);

export const wsFolders = pgTable(
  "ws_folders",
  {
    ...standardColumns(),
    name: text("name").notNull(),
    /** `shared` (Manager, Leader of the tree) | `personal` (only the owner). */
    scope: text("scope").notNull().default("shared"),
    ownerId: uuid("owner_id").references((): AnyPgColumn => users.id),
    treeId: uuid("tree_id").references((): AnyPgColumn => users.id),
    parentId: uuid("parent_id"),
    icon: text("icon"),
    color: text("color"),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("ws_folders_tree_idx").on(t.treeId, t.scope).where(sql`${t.deletedAt} IS NULL`)],
);

export const wsSections = pgTable(
  "ws_sections",
  {
    ...standardColumns(),
    listId: uuid("list_id")
      .notNull()
      .references(() => wsLists.id),
    name: text("name").notNull(),
    description: text("description"),
    /** Optional deadline of the section (design 2.4). */
    dueDate: date("due_date", { mode: "string" }),
    position: integer("position").notNull().default(0),
    /** `required` | `none` | null (inherit the list), design 3.5. */
    approval: text("approval"),
    defaultApproverId: uuid("default_approver_id").references((): AnyPgColumn => users.id),
  },
  (t) => [index("ws_sections_list_idx").on(t.listId, t.position).where(sql`${t.deletedAt} IS NULL`)],
);

/** A person's own pin of a list: it goes to the top of their sidebar (design 2.3). Nobody else sees it. */
export const wsListPins = pgTable(
  "ws_list_pins",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    listId: uuid("list_id")
      .notNull()
      .references(() => wsLists.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.listId] })],
);

/** Where a person put a list in one of their own (personal) folders. A list sits in at most one personal folder per person (design 2.2). */
export const wsListFolderLinks = pgTable(
  "ws_list_folder_links",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    listId: uuid("list_id")
      .notNull()
      .references(() => wsLists.id),
    folderId: uuid("folder_id")
      .notNull()
      .references(() => wsFolders.id),
  },
  (t) => [primaryKey({ columns: [t.userId, t.listId] }), index("ws_list_folder_links_folder_idx").on(t.folderId)],
);

export const wsTasks = pgTable(
  "ws_tasks",
  {
    ...standardColumns(),
    name: text("name").notNull(),
    /** `task` | `meeting` (design 3.12). */
    kind: text("kind").notNull().default("task"),
    listId: uuid("list_id").references(() => wsLists.id),
    sectionId: uuid("section_id").references(() => wsSections.id),
    /** One level of sub-tasks (design 3.11). */
    parentId: uuid("parent_id").references((): AnyPgColumn => wsTasks.id),
    /** The attached Datahub row (a deal, a payment...). No foreign key: a purged row only clears the link (design 3.1). Set by the row commands of 10D. */
    rowTableId: uuid("row_table_id"),
    rowId: uuid("row_id"),
    /** Computed by the system in the same transaction as every change of people, list, row or followers (design 4.0). Nobody sets it by hand. */
    isPrivate: boolean("is_private").notNull().default(false),
    /** Only a real person may change the status (onboarding tasks keep the AI ban, design 5.2). */
    humanOnly: boolean("human_only").notNull().default(false),
    sourceModule: text("source_module"),
    sourceRef: text("source_ref"),
    assignerId: uuid("assigner_id")
      .notNull()
      .references(() => users.id),
    assigneeId: uuid("assignee_id").references(() => users.id),
    /** `high` | `medium` | `low` | null. One value on the task (design 3.1). */
    priority: text("priority"),
    /** Deadline: the day, and the time when the giver set one. A meeting's deadline is derived from its time. */
    dueDate: date("due_date", { mode: "string" }),
    dueAt: timestamp("due_at", { withTimezone: true, mode: "date" }),
    planStart: timestamp("plan_start", { withTimezone: true, mode: "date" }),
    planEnd: timestamp("plan_end", { withTimezone: true, mode: "date" }),
    status: text("status").notNull().default("todo"),
    estimateMin: integer("estimate_min"),
    /** `required` | `none` | null (inherit). Unused in 10A1: every task needs no approval. */
    approval: text("approval"),
    currentApproverId: uuid("current_approver_id").references(() => users.id),
    /**
     * The approvers still to come after the current one (design 3.9): a snapshot of the list's `next_approver_ids` taken at "Báo xong", without the receiver,
     * people who left Workhub and the first approver. "Duyệt" hands the task to the first usable one; it is empty whenever the task is not `review`.
     */
    pendingApproverIds: uuid("pending_approver_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    recurrenceId: uuid("recurrence_id"),
    /** The N-th task of its recurrence chain (1 = the first). `(recurrence_id, recurrence_seq)` is unique: generating the same N twice makes nothing new. */
    recurrenceSeq: integer("recurrence_seq"),
    /** `{ rule }`: a rule used ONLY to make the next task, then dropped ("only this time", design 3.7). */
    recurrenceOnce: jsonb("recurrence_once"),
    dueChangeCount: integer("due_change_count").notNull().default(0),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
    cancelReason: text("cancel_reason"),
    /** A meeting's guest, place and link: `{ guest, place, link }`. */
    meeting: jsonb("meeting"),
  },
  (t) => {
    const open = sql`${t.deletedAt} IS NULL AND ${t.status} IN ('todo', 'doing', 'review')`;
    return [
      index("ws_tasks_assignee_open_idx").on(t.assigneeId, t.dueDate).where(open),
      index("ws_tasks_assigner_open_idx").on(t.assignerId, t.dueDate).where(open),
      index("ws_tasks_approver_open_idx").on(t.currentApproverId).where(sql`${open} AND ${t.currentApproverId} IS NOT NULL`),
      index("ws_tasks_inbox_assignee_idx")
        .on(t.assigneeId, t.createdAt)
        .where(sql`${open} AND (${t.listId} IS NULL OR ${t.priority} IS NULL OR ${t.dueDate} IS NULL)`),
      index("ws_tasks_inbox_creator_idx").on(t.createdBy, t.createdAt).where(sql`${open} AND ${t.assigneeId} IS NULL`),
      // 10G2: the visibility function pushes its filter into each branch (giver, receiver, approver); the name search is an expression index in the migration (0051).
      index("ws_tasks_assigner_idx").on(t.assignerId).where(sql`${t.deletedAt} IS NULL`),
      index("ws_tasks_assignee_idx").on(t.assigneeId).where(sql`${t.deletedAt} IS NULL`),
      index("ws_tasks_approver_idx").on(t.currentApproverId).where(sql`${t.deletedAt} IS NULL AND ${t.currentApproverId} IS NOT NULL`),
      // The open tasks in the order of every list (due date, then id): a first page with a narrow filter reads the index in order and stops (10P-B).
      index("ws_tasks_open_due_idx").on(t.dueDate, t.id).where(sql`${t.deletedAt} IS NULL AND ${t.status} IN ('todo', 'doing', 'review')`),
      index("ws_tasks_open_assignee_cover_idx").on(t.assigneeId, t.status, t.dueDate, t.completedAt, t.updatedAt).where(sql`${t.deletedAt} IS NULL AND NOT ${t.isPrivate} AND ${t.status} IN ('todo', 'doing', 'review')`),
      index("ws_tasks_closed_recent_idx").on(sql`(coalesce(${t.completedAt}, ${t.updatedAt}))`).where(sql`${t.deletedAt} IS NULL AND ${t.status} IN ('done', 'wont_do', 'cancelled')`),
      index("ws_tasks_list_idx").on(t.listId, t.status).where(sql`${t.deletedAt} IS NULL AND ${t.listId} IS NOT NULL`),
      index("ws_tasks_row_idx").on(t.rowTableId, t.rowId).where(sql`${t.deletedAt} IS NULL AND ${t.rowId} IS NOT NULL`),
      // Reminders by the clock (10B2): only the tasks that have a deadline time / a planned start, so both indexes stay small.
      index("ws_tasks_due_at_open_idx").on(t.dueAt).where(sql`${t.deletedAt} IS NULL AND ${t.status} IN ('todo', 'doing') AND ${t.dueAt} IS NOT NULL`),
      index("ws_tasks_plan_start_open_idx").on(t.planStart).where(sql`${t.deletedAt} IS NULL AND ${t.status} IN ('todo', 'doing') AND ${t.planStart} IS NOT NULL`),
      index("ws_tasks_parent_idx").on(t.parentId).where(sql`${t.deletedAt} IS NULL AND ${t.parentId} IS NOT NULL`),
      uniqueIndex("ws_tasks_recurrence_uq").on(t.recurrenceId, t.recurrenceSeq).where(sql`${t.recurrenceId} IS NOT NULL`),
    ];
  },
);

/** Description and Result, kept out of `ws_tasks` so that the task table stays small (design 12.1). */
export const wsTaskContents = pgTable(
  "ws_task_contents",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    taskId: uuid("task_id")
      .notNull()
      .references(() => wsTasks.id),
    /** `description` | `result`. */
    region: text("region").notNull(),
    content: jsonb("content"),
    /** Plain text of the content, for search. */
    text: text("text").notNull().default(""),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedBy: uuid("updated_by").references(() => users.id),
  },
  (t) => [index("ws_task_contents_task_idx").on(t.taskId, t.region)],
);

export const wsTaskWatchers = pgTable(
  "ws_task_watchers",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => wsTasks.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] }), index("ws_task_watchers_user_idx").on(t.userId, t.taskId)],
);

/** Field history of a task (design 3.8): append only, kept for ever. Content is never copied here, only the region and its version. */
export const wsTaskHistory = pgTable(
  "ws_task_history",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    taskId: uuid("task_id")
      .notNull()
      .references(() => wsTasks.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    actorId: uuid("actor_id").references(() => users.id),
    /** Channel: `web` | `api` | `mcp` | `worker` ... */
    via: text("via").notNull(),
    connectionName: text("connection_name"),
    field: text("field").notNull(),
    oldValue: jsonb("old_value"),
    newValue: jsonb("new_value"),
  },
  (t) => [index("ws_task_history_task_idx").on(t.taskId, t.createdAt, t.id)],
);

/**
 * Versions of the content of a task region (`description`, `result`) or of a list note (`note`): design 3.8, Stage 10I. A save by the same person within 10
 * minutes of the first save of the group folds into the same row (`saved_at` moves on); a restore always makes a new row. `object_id` has no foreign key (a task or a list).
 * Older versions go after 365 days, the newest of each object and region stays.
 */
export const wsContentVersions = pgTable(
  "ws_content_versions",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    /** `task` | `list`. */
    objectType: text("object_type").notNull(),
    objectId: uuid("object_id").notNull(),
    /** `description` | `result` | `note`. */
    region: text("region").notNull(),
    content: jsonb("content"),
    text: text("text").notNull().default(""),
    /** The `version` of the live content this save produced. */
    version: integer("version").notNull(),
    savedBy: uuid("saved_by").references(() => users.id),
    /** Start of the group of saves folded into this row. */
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    /** Last save folded into this row. */
    savedAt: timestamp("saved_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    /** Set when the row was made by restoring an older version. */
    restoredFrom: uuid("restored_from"),
  },
  (t) => [index("ws_content_versions_object_idx").on(t.objectType, t.objectId, t.region, t.savedAt, t.id)],
);

/** The approval chain of a task, one row per event (design 3.5). `round` counts the chains: a return closes the chain and the next report starts a new one. */
export const wsApprovalSteps = pgTable(
  "ws_approval_steps",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    taskId: uuid("task_id")
      .notNull()
      .references(() => wsTasks.id),
    round: integer("round").notNull(),
    /** `submit` (the receiver reported done) | `approve` | `return`. */
    kind: text("kind").notNull(),
    actorId: uuid("actor_id").references(() => users.id),
    /** Who holds the approval after this step (for `submit`: the first approver). */
    approverId: uuid("approver_id").references(() => users.id),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("ws_approval_steps_task_idx").on(t.taskId, t.createdAt, t.id)],
);

/** A request of the receiver to move the deadline (design 3.6). One open request per task. */
export const wsDueRequests = pgTable(
  "ws_due_requests",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    taskId: uuid("task_id")
      .notNull()
      .references(() => wsTasks.id),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id),
    oldDueDate: date("old_due_date", { mode: "string" }),
    oldDueAt: timestamp("old_due_at", { withTimezone: true, mode: "date" }),
    newDueDate: date("new_due_date", { mode: "string" }).notNull(),
    newDueAt: timestamp("new_due_at", { withTimezone: true, mode: "date" }),
    reason: text("reason").notNull(),
    /** `open` | `accepted` | `rejected` | `withdrawn`. */
    status: text("status").notNull().default("open"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true, mode: "date" }),
    decisionNote: text("decision_note"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("ws_due_requests_task_idx").on(t.taskId, t.createdAt),
    uniqueIndex("ws_due_requests_open_uq").on(t.taskId).where(sql`${t.status} = 'open'`),
  ],
);

/** The recurrence rule shared by the tasks of one chain (design 3.7). Each occurrence is a task of its own. */
export const wsRecurrences = pgTable("ws_recurrences", {
  ...standardColumns(),
  /** The rule (frequency, interval, weekdays, month mode); validated by `RecurrenceRule` in the workspace module. */
  rule: jsonb("rule").notNull(),
  /** `due` (fixed schedule) | `completion` (count from the day it was done). */
  anchor: text("anchor").notNull().default("due"),
  /** `never` | `until` | `count`. */
  endKind: text("end_kind").notNull().default("never"),
  untilDate: date("until_date", { mode: "string" }),
  maxCount: integer("max_count"),
  /** Tasks made so far in the chain, the first one included. */
  madeCount: integer("made_count").notNull().default(1),
  /** `active` | `ended`. */
  status: text("status").notNull().default("active"),
  endedReason: text("ended_reason"),
  ownerId: uuid("owner_id").references(() => users.id),
});

/** Tags (design 9.5): `shared` of a tree, or `personal` of one person. One level for now. */
export const wsTags = pgTable(
  "ws_tags",
  {
    ...standardColumns(),
    /** `shared` | `personal`. */
    scope: text("scope").notNull(),
    treeId: uuid("tree_id").references(() => users.id),
    ownerId: uuid("owner_id").references(() => users.id),
    name: text("name").notNull(),
    /** Folded name (no case, no accents), for finding and for the unique rule. */
    nameNorm: text("name_norm").notNull(),
    color: text("color"),
    /** The parent tag (10L): `#khách/ngân-hàng/kỳ-1` is three tags, each the child of the one before. Same scope, tree and owner as its child. */
    parentId: uuid("parent_id").references((): AnyPgColumn => wsTags.id),
  },
  (t) => {
    const top = sql`coalesce(${t.parentId}, '00000000-0000-0000-0000-000000000000'::uuid)`;
    return [
      // A name is unique among the children of one parent (the same name may sit under two different parents).
      uniqueIndex("ws_tags_shared_uq").on(t.treeId, top, t.nameNorm).where(sql`${t.scope} = 'shared' AND ${t.deletedAt} IS NULL`),
      uniqueIndex("ws_tags_personal_uq").on(t.ownerId, top, t.nameNorm).where(sql`${t.scope} = 'personal' AND ${t.deletedAt} IS NULL`),
      index("ws_tags_parent_idx").on(t.parentId).where(sql`${t.parentId} IS NOT NULL`),
    ];
  },
);

export const wsTaskTags = pgTable(
  "ws_task_tags",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => wsTasks.id),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => wsTags.id),
    addedBy: uuid("added_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.tagId] }), index("ws_task_tags_tag_idx").on(t.tagId, t.taskId)],
);

/**
 * A saved view of one person (design module10 9.2, 9.5, 10L): name, where it applies (`list` = one list, `all` = the whole Workhub), the kind of view
 * (null = a saved FILTER, which works in every view and shows in the sidebar like a smart list), the filter (the structure of `filters.ts`), group, sort
 * and the columns of the Table. Private to the owner.
 */
export const wsSavedViews = pgTable(
  "ws_saved_views",
  {
    ...standardColumns(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id),
    name: text("name").notNull(),
    /** `list` | `all`. */
    scopeKind: text("scope_kind").notNull().default("all"),
    listId: uuid("list_id").references(() => wsLists.id),
    /** `list` | `board` | `calendar` | `table` | `gantt` | `matrix`, or null (a saved filter). */
    viewType: text("view_type"),
    filter: jsonb("filter"),
    groupBy: text("group_by"),
    sort: text("sort"),
    columns: jsonb("columns"),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("ws_saved_views_owner_idx").on(t.ownerId, t.position).where(sql`${t.deletedAt} IS NULL`), index("ws_saved_views_list_idx").on(t.listId).where(sql`${t.listId} IS NOT NULL`)],
);

/** A file attached to a task (design 3.10): the file stays the uploader's (Module 0); whoever sees the task may download it. */
export const wsTaskAttachments = pgTable(
  "ws_task_attachments",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => wsTasks.id),
    fileId: uuid("file_id").notNull(),
    /** `description` | `result`. */
    region: text("region").notNull(),
    addedBy: uuid("added_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.fileId] })],
);

/**
 * A person's own order of the tasks inside one group of a list (design 9.4, "thứ tự riêng"; Opus 10/12). One row per person, list and group
 * (`section_key` is the section id, or empty for "no group"); `task_ids` is the whole order of that group, at most 1000 ids. Ids that no longer belong
 * to the group are simply ignored by the reader, so a task that moves leaves nothing to clean.
 */
export const wsTaskOrder = pgTable(
  "ws_task_order",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    listId: uuid("list_id")
      .notNull()
      .references(() => wsLists.id),
    sectionKey: text("section_key").notNull().default(""),
    taskIds: uuid("task_ids").array().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.listId, t.sectionKey] })],
);

/**
 * Dependency between two tasks (design 9.2, Gantt), one kind per pair: `fs` (finish-to-start, the default: `after_id` starts when `before_id` has ended), `ss`
 * (start-to-start: `after_id` starts when `before_id` has started) or `ff` (finish-to-finish: `after_id` ends when `before_id` has ended). Both tasks belong to the same list
 * or to the same attached row (checked by the command). A warning (not a block) is computed on read when the dates break the kind.
 * No cycle (checked by the command). A task deleted softly keeps its rows; the readers skip them.
 */
export const wsTaskDeps = pgTable(
  "ws_task_deps",
  {
    beforeId: uuid("before_id")
      .notNull()
      .references(() => wsTasks.id),
    afterId: uuid("after_id")
      .notNull()
      .references(() => wsTasks.id),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    /** `fs` | `ss` | `ff`. */
    kind: text("kind").notNull().default("fs"),
  },
  (t) => [primaryKey({ columns: [t.beforeId, t.afterId] }), index("ws_task_deps_after_idx").on(t.afterId), check("ws_task_deps_kind_chk", sql`${t.kind} IN ('fs', 'ss', 'ff')`)],
);

/**
 * A person's own cell of the Eisenhower matrix for one task (design 9.2, 9.4): when the viewer may not change the deadline, dragging along the
 * "urgent" axis only sets this. `urgent` replaces the computed value (deadline within 2 days) for this viewer; nobody else reads it.
 */
export const wsMatrixOverrides = pgTable(
  "ws_matrix_overrides",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    taskId: uuid("task_id")
      .notNull()
      .references(() => wsTasks.id),
    urgent: boolean("urgent").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.taskId] }), index("ws_matrix_overrides_task_idx").on(t.taskId)],
);

/**
 * Comments, one engine for tasks, lists and Datahub rows (design 6). `object_id` has no foreign key (a row of a Datahub table lives in another table):
 * who may read or write a comment is decided from the object, at the time of the call. `created_by` is the author. A deleted comment keeps its row
 * (`deleted_at`, shown as "Đã xoá"); its text is dropped and the older texts stay in `comment_versions`.
 */
export const comments = pgTable(
  "comments",
  {
    ...standardColumns(),
    /** `task` | `list` | `row`. */
    objectType: text("object_type").notNull(),
    objectId: uuid("object_id").notNull(),
    /** The Datahub table of a `row` comment. */
    tableId: uuid("table_id"),
    body: text("body").notNull(),
    /** People named with @ in the text (they all see the object). */
    mentions: uuid("mentions").array().notNull().default(sql`'{}'::uuid[]`),
    /** The comment this one answers (two levels only: a root and its answers). */
    parentId: uuid("parent_id").references((): AnyPgColumn => comments.id),
    /** Region, block and range of a comment on a piece of text (round 2). Empty for a comment on the whole object. */
    anchor: jsonb("anchor"),
    resolved: boolean("resolved").notNull().default(false),
    editedAt: timestamp("edited_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    index("comments_object_idx").on(t.objectType, t.objectId, t.createdAt, t.id),
    index("comments_parent_idx").on(t.parentId).where(sql`${t.parentId} IS NOT NULL`),
  ],
);

/** Files on a comment (design 6, at most 5 each): the file stays the uploader's (Module 0); whoever sees the object of the comment downloads it. */
export const commentAttachments = pgTable(
  "comment_attachments",
  {
    commentId: uuid("comment_id")
      .notNull()
      .references(() => comments.id),
    fileId: uuid("file_id").notNull(),
    addedBy: uuid("added_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.commentId, t.fileId] }), uniqueIndex("comment_attachments_file_uq").on(t.fileId)],
);

/** The texts a comment had before it was edited or deleted (design 6: "bản cũ vào lịch sử"). Append only. */
export const commentVersions = pgTable(
  "comment_versions",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    commentId: uuid("comment_id")
      .notNull()
      .references(() => comments.id),
    body: text("body").notNull(),
    savedAt: timestamp("saved_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    savedBy: uuid("saved_by").references(() => users.id),
  },
  (t) => [index("comment_versions_comment_idx").on(t.commentId, t.savedAt)],
);

/**
 * Custom field definitions (design 3.3, Stage 10H): a list's own set, or the default set of a tree (`list_id` empty, the Manager's). The `type` is a column type of
 * Module 2 (the same code checks the values). A field is never deleted, only hidden: the values stay. `region`: `description` | `result` | `review`.
 */
export const wsFieldDefs = pgTable(
  "ws_field_defs",
  {
    ...standardColumns(),
    /** The Manager whose tree owns the field (a list's field follows the list's tree). */
    treeId: uuid("tree_id")
      .notNull()
      .references((): AnyPgColumn => users.id),
    listId: uuid("list_id").references(() => wsLists.id),
    region: text("region").notNull(),
    type: text("type").notNull(),
    name: text("name").notNull(),
    /** The name folded for comparison (see `nameKey`): unique among the visible fields of one set, across the three regions. */
    nameKey: text("name_key").notNull(),
    hint: text("hint"),
    required: boolean("required").notNull().default(false),
    /** The value a new task starts with (parsed by the column type). Not for people and files. */
    defaultValue: jsonb("default_value"),
    /** The column type's config (select options, file limit...), normalised by Module 2. */
    config: jsonb("config").notNull().default({}),
    position: integer("position").notNull().default(0),
    hidden: boolean("hidden").notNull().default(false),
  },
  (t) => [
    index("ws_field_defs_list_idx").on(t.listId, t.region, t.position).where(sql`${t.listId} IS NOT NULL`),
    index("ws_field_defs_tree_idx").on(t.treeId, t.region, t.position).where(sql`${t.listId} IS NULL`),
    uniqueIndex("ws_field_defs_list_name_uq").on(t.listId, t.nameKey).where(sql`${t.listId} IS NOT NULL AND NOT ${t.hidden}`),
    uniqueIndex("ws_field_defs_tree_name_uq").on(t.treeId, t.nameKey).where(sql`${t.listId} IS NULL AND NOT ${t.hidden}`),
  ],
);

/**
 * The value of one field on one task. `round` is 0 for the Description and Result regions; for the Review region (the "phiếu duyệt") it is the number of the
 * approval chain the value belongs to (`ws_approval_steps.round`). `value` is the stored form of the column type; a cleared value has no row.
 */
export const wsFieldValues = pgTable(
  "ws_field_values",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => wsTasks.id),
    fieldId: uuid("field_id")
      .notNull()
      .references(() => wsFieldDefs.id),
    round: integer("round").notNull().default(0),
    value: jsonb("value"),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedBy: uuid("updated_by").references(() => users.id),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.fieldId, t.round] }), index("ws_field_values_field_idx").on(t.fieldId, t.taskId)],
);

/**
 * The work shift of a person (design module10 8.1): "HH:MM" start and end in Vietnam time. No row = the default shift of the system settings.
 * Set by the Leader (their staff) or the Manager (their tree). The list of allowed shifts is a system setting (`workload.shifts`).
 */
export const wsUserShifts = pgTable("ws_user_shifts", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id),
  shiftStart: text("shift_start").notNull(),
  shiftEnd: text("shift_end").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

/** Settings of a tree, one row per key (design 12.1): `due_rules` (reminders of deadlines). Written by the Manager of the tree. */
export const wsSettings = pgTable(
  "ws_settings",
  {
    ...standardColumns(),
    treeId: uuid("tree_id")
      .notNull()
      .references((): AnyPgColumn => users.id),
    key: text("key").notNull(),
    value: jsonb("value").notNull(),
  },
  (t) => [uniqueIndex("ws_settings_tree_key_uq").on(t.treeId, t.key)],
);

/**
 * A list template (design module10 2.7): the settings, groups, fields, matrix and sample tasks of a list kept as data, with people by ROLE, never by name,
 * and deadlines relative to a "day 0". `mine` = only the owner; `tree` = shared in the tree (Manager, Leader make it). `payload` is validated by the
 * workspace module (`templates.ts`), version `v` inside it.
 */
export const wsTemplates = pgTable(
  "ws_templates",
  {
    ...standardColumns(),
    treeId: uuid("tree_id")
      .notNull()
      .references((): AnyPgColumn => users.id),
    ownerId: uuid("owner_id")
      .notNull()
      .references((): AnyPgColumn => users.id),
    /** `mine` | `tree`. */
    scope: text("scope").notNull(),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    payload: jsonb("payload").notNull(),
  },
  (t) => [
    uniqueIndex("ws_templates_tree_name_uq").on(t.treeId, t.nameKey).where(sql`${t.deletedAt} IS NULL AND ${t.scope} = 'tree'`),
    uniqueIndex("ws_templates_mine_name_uq").on(t.ownerId, t.nameKey).where(sql`${t.deletedAt} IS NULL AND ${t.scope} = 'mine'`),
    index("ws_templates_tree_idx").on(t.treeId, t.scope).where(sql`${t.deletedAt} IS NULL`),
  ],
);

/**
 * A Focus session of one person (design module10 9.6, Stage 10M): a Pomodoro, a forward stopwatch, or a manual (make-up) session. PRIVATE to `user_id`: no command reads
 * another person's sessions; the task shows only the TOTAL of ended sessions (`active_sec`). `state`: `running` | `paused` | `ended`; one running or paused session per person
 * (the partial unique index). Active time = (end - start) - paused time, written once in `active_sec` when the session ends. A cancelled session is soft-deleted.
 */
export const wsFocusSessions = pgTable(
  "ws_focus_sessions",
  {
    ...standardColumns(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    taskId: uuid("task_id").references(() => wsTasks.id),
    /** `pomodoro` | `stopwatch` | `manual`. */
    kind: text("kind").notNull(),
    state: text("state").notNull().default("running"),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true, mode: "date" }),
    pausedAt: timestamp("paused_at", { withTimezone: true, mode: "date" }),
    pausedSec: integer("paused_sec").notNull().default(0),
    /** Seconds of focus, set when the session ends. */
    activeSec: integer("active_sec"),
    /** Pomodoro: minutes of work and of break, as they were when the session started. */
    workMin: integer("work_min"),
    breakMin: integer("break_min"),
    note: text("note"),
  },
  (t) => [
    uniqueIndex("ws_focus_one_running_uq").on(t.userId).where(sql`${t.state} IN ('running', 'paused') AND ${t.deletedAt} IS NULL`),
    index("ws_focus_user_started_idx").on(t.userId, t.startedAt).where(sql`${t.deletedAt} IS NULL`),
    index("ws_focus_task_idx").on(t.taskId).where(sql`${t.taskId} IS NOT NULL AND ${t.deletedAt} IS NULL`),
  ],
);

/**
 * A sticky note of one person (design module10 9.6): tied to a task (shows its name, checklist and a short Description by the viewer's rights) or free (own text). Private to the owner.
 * `x`, `y`, `w`, `h`: place and size of the floating note; `position`: order among the person's notes. One note per person per task.
 */
export const wsStickies = pgTable(
  "ws_stickies",
  {
    ...standardColumns(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id),
    taskId: uuid("task_id").references(() => wsTasks.id),
    content: text("content").notNull().default(""),
    color: text("color").notNull().default("yellow"),
    fontSize: integer("font_size").notNull().default(14),
    collapsed: boolean("collapsed").notNull().default(false),
    x: integer("x").notNull().default(40),
    y: integer("y").notNull().default(80),
    w: integer("w").notNull().default(260),
    h: integer("h").notNull().default(220),
    position: integer("position").notNull().default(0),
  },
  (t) => [
    index("ws_stickies_owner_idx").on(t.ownerId, t.position).where(sql`${t.deletedAt} IS NULL`),
    uniqueIndex("ws_stickies_task_uq").on(t.ownerId, t.taskId).where(sql`${t.taskId} IS NOT NULL AND ${t.deletedAt} IS NULL`),
  ],
);

/**
 * A document of a list (design module10 2.5). Either uploaded straight to the list (`list_id`) or collected from a task attachment (`task_id`: the list is
 * the task's list NOW, so a task that moves takes its documents along and a task with no list has none in any list). `kind` `file` has the versions of
 * `file_docs` (`file_doc_id`); `drive` is a link to Google Drive (no versions, no bytes, not counted in the quota). The uploader is `created_by`.
 */
export const wsListDocs = pgTable(
  "ws_list_docs",
  {
    ...standardColumns(),
    listId: uuid("list_id").references(() => wsLists.id),
    taskId: uuid("task_id").references(() => wsTasks.id),
    /** `description` | `result` for a document of a task attachment. */
    region: text("region"),
    /** `file` | `drive`. */
    kind: text("kind").notNull().default("file"),
    fileDocId: uuid("file_doc_id"),
    driveUrl: text("drive_url"),
    name: text("name").notNull(),
    note: text("note"),
    /** Nobody but the uploader and the list manager downloads (the others only see a preview). */
    blockDownload: boolean("block_download").notNull().default(false),
    /** Google Drive link: file id, MIME type and icon (from the Picker or the Drive metadata). */
    driveFileId: text("drive_file_id"),
    driveMime: text("drive_mime"),
    driveIcon: text("drive_icon"),
  },
  (t) => [
    index("ws_list_docs_list_idx").on(t.listId, t.updatedAt).where(sql`${t.deletedAt} IS NULL AND ${t.listId} IS NOT NULL`),
    index("ws_list_docs_task_idx").on(t.taskId).where(sql`${t.deletedAt} IS NULL AND ${t.taskId} IS NOT NULL`),
    uniqueIndex("ws_list_docs_file_doc_uq").on(t.fileDocId).where(sql`${t.deletedAt} IS NULL AND ${t.fileDocId} IS NOT NULL`),
  ],
);

/** The rights set on one document (design module10 2.5): `hide` takes a person out, `view` adds a person (same tree), `edit` lets a person change it. */
export const wsDocPerms = pgTable(
  "ws_doc_perms",
  {
    docId: uuid("doc_id")
      .notNull()
      .references(() => wsListDocs.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    kind: text("kind").notNull(),
    addedBy: uuid("added_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.docId, t.userId] }), index("ws_doc_perms_user_idx").on(t.userId)],
);

/** A person's Google link (design module10 3.10, 8.2): one row per user; the refresh token is encrypted (AES-GCM, Module 0). Separate from Google login. */
export const wsGoogleLinks = pgTable("ws_google_links", {
  userId: uuid("user_id").primaryKey().references(() => users.id),
  email: text("email"),
  scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
  calendarOn: boolean("calendar_on").notNull().default(false),
  driveOn: boolean("drive_on").notNull().default(false),
  /** "Đồng bộ Workhub vào Google Calendar" (10V): the open tasks I am assigned with a Lịch làm are written to my calendar by themselves. Off by default. */
  tasksAuto: boolean("tasks_auto").notNull().default(false),
  /** The calendar the automatic events go to; null = the primary calendar. */
  tasksAutoCalendar: text("tasks_auto_calendar"),
  /** `private` | `default`: how the automatic events show to others. */
  tasksAutoVisibility: text("tasks_auto_visibility").notNull().default("private"),
  refreshTokenEnc: text("refresh_token_enc").notNull(),
  calendarIds: text("calendar_ids").array().notNull().default(sql`'{}'::text[]`),
  /** `ok` | `revoked` (Google refused the token: connect again). */
  status: text("status").notNull().default("ok"),
  lastError: text("last_error"),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

/** Cache of Google Calendar events: hours, title and busy flag only (no description, no attendees). */
export const wsCalendarEvents = pgTable(
  "ws_calendar_events",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    userId: uuid("user_id").notNull().references(() => users.id),
    calendarId: text("calendar_id").notNull(),
    eventId: text("event_id").notNull(),
    title: text("title").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true, mode: "date" }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true, mode: "date" }).notNull(),
    allDay: boolean("all_day").notNull().default(false),
    busy: boolean("busy").notNull().default(true),
    /** My own answer to the invitation (accepted, declined, tentative, needsAction); null when I am not a guest. Only mine, never the guest list. */
    selfResponse: text("self_response"),
    /** The colour of this event picked in Google (colorId "1".."11"); null = the colour of its calendar. */
    colorId: text("color_id"),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ws_calendar_events_uq").on(t.userId, t.calendarId, t.eventId), index("ws_calendar_events_user_idx").on(t.userId, t.startsAt)],
);

/**
 * A task written into a person's Google Calendar (design module10 8.2, 10T): one row per (task, person). Holds only what the sync needs: the event id, the last
 * seen `etag`/`updated` of Google, the hours and title Google holds NOW (so the two sides compare without reading the task), the display choice and the last error.
 */
export const wsTaskGcal = pgTable(
  "ws_task_gcal",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    taskId: uuid("task_id").notNull().references(() => wsTasks.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    calendarId: text("calendar_id").notNull(),
    eventId: text("event_id").notNull(),
    etag: text("etag"),
    /** The `updated` time of the Google event as last seen (after our own write too). A bigger value on the next read means somebody edited it in Google. */
    remoteUpdated: timestamp("remote_updated", { withTimezone: true, mode: "date" }),
    /** `private` (others only see "Bận") or `default` (the display setting of the Google account). */
    visibility: text("visibility").notNull().default("default"),
    summary: text("summary").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true, mode: "date" }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true, mode: "date" }).notNull(),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true, mode: "date" }),
    lastError: text("last_error"),
    /** True: written by the automatic sync (10V), not by a click on "Ghi vào Google Calendar". Only these are removed by "Gỡ các việc đã tự ghi". */
    auto: boolean("auto").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ws_task_gcal_task_user_uq").on(t.taskId, t.userId), uniqueIndex("ws_task_gcal_event_uq").on(t.userId, t.calendarId, t.eventId)],
);

/** A task the person took off their Google Calendar by hand, or whose event they deleted in Google: the automatic sync (10V) never writes it again. A manual "Ghi vào Google Calendar" removes the mark. */
export const wsTaskGcalSkip = pgTable(
  "ws_task_gcal_skip",
  {
    taskId: uuid("task_id").notNull().references(() => wsTasks.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] })],
);

/** A form response that made a task (design 5.3): idempotent per response. `kind` = `task` or `overflow` (counted in the "N phiếu mới" task). */
export const wsFormTasks = pgTable("ws_form_tasks", {
  responseId: uuid("response_id").primaryKey(),
  formId: uuid("form_id").notNull(),
  taskId: uuid("task_id"),
  day: date("day", { mode: "string" }).notNull(),
  kind: text("kind").notNull().default("task"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

/** Per form and day: tasks made and phiếu rolled into the overflow task (cap per day). */
export const wsFormTaskDays = pgTable(
  "ws_form_task_days",
  {
    formId: uuid("form_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    created: integer("created").notNull().default(0),
    overflow: integer("overflow").notNull().default(0),
    overflowTaskId: uuid("overflow_task_id"),
  },
  (t) => [primaryKey({ columns: [t.formId, t.day] })],
);

/** The Inbox of one person (design module10 2.1): the display name and the extra criteria (an advanced filter in its stored form) that only WIDEN the fixed minimum. */
export const wsInboxPrefs = pgTable("ws_inbox_prefs", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id),
  /** null = the default name "Inbox". */
  name: text("name"),
  filter: jsonb("filter"),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  version: integer("version").notNull().default(1),
});
