import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid, date, type AnyPgColumn } from "drizzle-orm/pg-core";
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
    /** `required` | `none` (design 3.5, used from 10B). */
    approval: text("approval").notNull().default("required"),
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
    recurrenceId: uuid("recurrence_id"),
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
      index("ws_tasks_list_idx").on(t.listId, t.status).where(sql`${t.deletedAt} IS NULL AND ${t.listId} IS NOT NULL`),
      index("ws_tasks_row_idx").on(t.rowTableId, t.rowId).where(sql`${t.deletedAt} IS NULL AND ${t.rowId} IS NOT NULL`),
      index("ws_tasks_parent_idx").on(t.parentId).where(sql`${t.deletedAt} IS NULL AND ${t.parentId} IS NOT NULL`),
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
