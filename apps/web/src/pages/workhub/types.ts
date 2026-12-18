/** Shapes the Workhub screens read from the API (commands `workspace.*`, see design/module10-quyet-dinh-khi-code.md). */

export interface Task {
  id: string;
  name: string;
  kind: "task" | "meeting";
  status: string;
  list_id: string | null;
  section_id: string | null;
  parent_id: string | null;
  row_table_id: string | null;
  row_id: string | null;
  is_private: boolean;
  human_only: boolean;
  assigner_id: string;
  assignee_id: string | null;
  assigner_name?: string | null;
  assignee_name?: string | null;
  priority: "high" | "medium" | "low" | null;
  due_date: string | null;
  due_at: string | null;
  plan_start: string | null;
  plan_end: string | null;
  estimate_min: number | null;
  /** Minutes of Focus of the viewer on this task (finished sessions only); 0 or missing = none. */
  focus_minutes?: number;
  due_change_count: number;
  completed_at: string | null;
  cancel_reason: string | null;
  approval: "required" | "none" | null;
  current_approver_id: string | null;
  recurrence_id: string | null;
  child_total?: number;
  child_done?: number;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface TagRef { id: string; scope: "shared" | "personal"; name: string; color: string | null; /** `a/b/c` of a tag that has parents. */ path?: string }
/** `doc_id` is the document of the list the file became (null while the task has no list), `version` its number; `download_blocked`: this person only previews it (design module10 2.5). */
export interface DriveItem { doc_id: string; name: string; url: string; region: "description" | "result"; drive_icon: string | null }
export interface AttachmentRef { file_id: string; region: "description" | "result"; filename: string; content_type: string; size_bytes: number; added_by: string | null; created_at: string; doc_id: string | null; version: number | null; download_blocked: boolean }
export interface DueRequest { id: string; task_id: string; requested_by: string; old_due_date: string | null; new_due_date: string; new_due_at: string | null; reason: string; status: string; created_at: string }
export interface ApprovalStep { round: number; kind: string; actor_id: string | null; actor_name: string | null; approver_id: string | null; note: string | null; at: string }
export interface ApprovalInfo {
  own: "required" | "none" | null;
  effective: "required" | "none";
  source: string;
  first_approver_id: string;
  first_approver_source: string;
  current_approver_id: string | null;
  /** The configured approvers still to come after the current one, in order (design 3.9): the snapshot while in review, what the list would give otherwise. */
  next_approvers: { id: string; name: string | null }[];
  can_decide: boolean;
  max_turns: number;
  steps: ApprovalStep[];
}
export type FieldRegion = "description" | "result" | "review";
/** A custom field of a list (or the default set of the tree), design 3.3. `default_value` and `value` are in stored form (select = option id). */
export interface FieldOut { id: string; list_id: string | null; region: FieldRegion; type: string; name: string; hint: string | null; required: boolean; default_value: unknown; config: Record<string, unknown>; position: number; hidden: boolean; version: number }
export interface FieldFile { id: string; filename: string; size_bytes: number }
/** A field of one task: its definition, the value, whether the caller fills it now. `files`: the files of a file field. */
export interface FieldValue extends FieldOut { value: unknown; label: unknown; round: number; can_edit: boolean; files?: FieldFile[] }
export interface TaskContent { region: "description" | "result"; content: unknown; text: string; version: number }
export interface MeetingInfo { guest?: string; place?: string; link?: string }

export interface TaskDetail extends Task {
  /** Hours of Focus on the task: everyone's (ended sessions) and mine. */
  focus?: { total_sec: number; my_sec: number };
  meeting: MeetingInfo | null;
  watchers: { user_id: string; full_name: string | null }[];
  children: { id: string; name: string; status: string; version: number; assignee_id: string | null; assignee_name: string | null; due_date: string | null }[];
  contents: TaskContent[];
  fields: FieldValue[];
  tags: TagRef[];
  attachments: AttachmentRef[];
  /** Google Drive links of the task (workspace.task.get). */
  drive: DriveItem[];
  due_request: DueRequest | null;
  approval_info: ApprovalInfo;
  can: { decide: boolean; request_due: boolean; set_approval: boolean; edit_all: boolean; edit_assignee_fields: boolean; complete: boolean; cancel: boolean; reopen: boolean; watch: boolean; fill_description_fields: boolean; fill_result_fields: boolean; fill_review_fields: boolean };
}

export interface HistoryItem { id: string; at: string; actor_id: string | null; actor_name: string | null; via: string; connection_name: string | null; field: string; old: unknown; new: unknown }

export type ListRole = "manager" | "member" | "follower";
export type ListStatus = "active" | "paused" | "done" | "archived";
export interface SectionOut { id: string; name: string; description: string | null; due_date: string | null; position: number; approval: "required" | "none" | null; default_approver_id: string | null; version: number }
export interface ListMember { user_id: string; full_name: string | null; role: ListRole }
export interface ListDetail {
  id: string;
  name: string;
  kind: "team" | "personal";
  status: ListStatus;
  owner_id: string;
  folder_id: string | null;
  icon: string | null;
  color: string | null;
  goal: string | null;
  note: unknown;
  start_date: string | null;
  due_date: string | null;
  priority: "high" | "medium" | "low" | null;
  default_view: string | null;
  approval: "required" | "none";
  default_approver_id: string | null;
  /** The approvers after the default approver, in order (design 3.9); at most 4. */
  next_approver_ids: string[];
  /** Minutes counted for a task of the list that has no estimate (Workload); null = the table of the system. */
  default_est_min: number | null;
  version: number;
  my_role: ListRole | null;
  members: ListMember[];
  matrix: Record<string, Record<ListRole, boolean>>;
  sections: SectionOut[];
  pinned: boolean;
  personal_folder_id: string | null;
  can: { manage: boolean; delete: boolean; change_kind: boolean; edit_sections: boolean; edit_notes: boolean };
  /** Needs-attention flags (design 2.6): null = the person does not manage this list. */
  flags?: ListFlag[] | null;
  idle_days?: number | null;
}

export type ListFlag = "no_next" | "cold" | "late_group";
export interface ListProgress { total: number; done: number; open: number; pct: number | null }
/** One row of the page "Các list" (`workspace.list.overview`). `flags` null = the person does not manage the list, so no flags are shown. */
export interface OverviewItem {
  id: string; name: string; kind: string; status: string; icon: string | null; color: string | null; priority: string | null; due_date: string | null;
  folder_id: string | null; pinned: boolean; my_role: ListRole | null; can_manage: boolean; managers: { user_id: string; full_name: string | null }[];
  progress: ListProgress; flags: ListFlag[] | null; idle_days: number | null; late_groups: number | null; last_activity_at: string | null;
}
export interface OverviewPage { items: OverviewItem[]; total: number; page: number; page_size: number; cold_days: number }
export interface DepartedPerson { user_id: string; full_name: string | null; reason: "locked" | "left_tree"; open_tasks: number }
export interface DepartedItem { id: string; name: string; status: string; priority: string | null; due_date: string | null; due_at: string | null; overdue: boolean; assignee_id: string; assignee_name: string | null; assignee_reason: "locked" | "left_tree"; assigner_id: string; assigner_name: string | null; list_id: string | null; list_name: string | null }
export interface DepartedPage { items: DepartedItem[]; total: number; page: number; page_size: number; people: DepartedPerson[] }
export interface SourceColumn { key: string; name: string; kind: string; type_label: string | null; options: { id: string; name: string }[] | null }

export interface ListBrief { id: string; name: string; kind: string; status: string; icon?: string | null; color?: string | null; pinned?: boolean; my_role?: string | null; /** Open tasks in the list that this person may see. */ open_count?: number }

export interface FolderBrief { id: string; name: string; scope: "shared" | "personal"; parent_id: string | null; icon: string | null; color: string | null; position: number; version: number; list_ids: string[]; can_change: boolean }

export interface QuickToken { kind: "date" | "time" | "range" | "estimate" | "recurrence" | "priority" | "tag" | "assignee" | "list" | "deal"; start: number; end: number; text: string }
export interface RecurrenceRule { freq: "day" | "week" | "month" | "year" | "weekday"; interval: number; weekdays?: number[]; month_mode?: "day" | "nth_weekday" | "last_day"; month_day?: number; nth?: number; weekday?: number }
export interface QuickParse {
  text: string;
  name: string;
  due_date: string | null;
  due_time: string | null;
  plan_start: string | null;
  plan_end: string | null;
  estimate_min: number | null;
  priority: "high" | "medium" | "low" | null;
  recurrence: { rule: RecurrenceRule; anchor: "due" } | null;
  tags: string[];
  assignee_query: string | null;
  list_query: string | null;
  deal_query: string | null;
  tokens: QuickToken[];
  assignee: { id: string; full_name: string } | null;
  assignee_candidates: { id: string; full_name: string }[];
  resolved_tags: { name: string; tag_id: string | null; scope: "personal" | "shared" | null }[];
  list_candidates: { id: string; name: string; kind: string }[];
  deal_candidates: DealCandidate[];
  today: string;
}

/** A deal the text after `$` may mean (workspace.quick.parse): the Deals table of the person's tree, at most 8. */
export interface DealCandidate { table_id: string; row_id: string; name: string; code: string | null }

// ---- Gantt and matrix (workspace.list.gantt, workspace.list.matrix; design 9.2) -------------------------------------------------------------------
export interface GanttTask { id: string; name: string; kind: "task" | "meeting"; status: string; priority: "high" | "medium" | "low" | null; section_id: string | null; parent_id: string | null; assignee_id: string | null; assignee_name?: string | null; due_date: string | null; due_at: string | null; plan_start: string | null; plan_end: string | null; bar_start: string; bar_end: string | null; planned: boolean; version: number }
export interface GanttGroup { section_id: string | null; name: string; position: number; due_date: string | null; task_count: number; bar_start: string | null; bar_end: string | null }
/** fs: finish-to-start (the default), ss: start-to-start, ff: finish-to-finish. */
export type DepKind = "fs" | "ss" | "ff";
export type DepWarningCode = "starts_before_predecessor_ends" | "starts_before_predecessor_starts" | "ends_before_predecessor_ends";
/** `predecessor_at` / `successor_at`: the two instants the server compared for the kind. */
export interface DepWarning { code: DepWarningCode; predecessor_at: string; successor_at: string }
export interface GanttDep { before_id: string; after_id: string; kind: DepKind; warning: DepWarning | null }
export interface GanttData { list_id: string; tasks: GanttTask[]; groups: GanttGroup[]; deps: GanttDep[]; truncated: boolean }
export type MatrixCellKey = "q1" | "q2" | "q3" | "q4";
export interface MatrixTask {
  id: string; name: string; status: string; priority: "high" | "medium" | "low" | null; due_date: string | null; assignee_id: string | null; assignee_name?: string | null; assigner_id: string; list_id: string | null;
  /** Only the matrix of Việc của tôi: the name of the list (null: no list, or one the person may not know). */
  list_name?: string | null; section_id: string | null; version: number; important: boolean; urgent: boolean; overridden: boolean;
  /** The person may change the priority: without it a drag across the Quan trọng axis is refused before anything is sent. */
  can_priority: boolean; cell: MatrixCellKey;
}
export interface MatrixData { today: string; urgent_days: number; tasks: MatrixTask[]; truncated?: boolean }

export type CommentObject = "task" | "list" | "row";
export interface CommentTarget { type: CommentObject; id: string; /** A private task: mentioning another person makes it public, the box asks first. */ isPrivate?: boolean; /** The Datahub table, required for a row. */ tableId?: string; /** A task opened from the row it is attached to (the way in of someone who only sees the row). */ rowId?: string }
export interface CommentItem {
  id: string;
  object_type: CommentObject;
  object_id: string;
  parent_id: string | null;
  author_id: string | null;
  author_name: string | null;
  /** Empty when the comment was deleted. */
  body: string;
  mentions: string[];
  created_at: string;
  edited_at: string | null;
  deleted: boolean;
  deleted_at: string | null;
  deleted_by: string | null;
  deleted_by_name: string | null;
  /** A comment on a piece of text (Mô tả, Kết quả, Ghi chú list): the words as they were, and what the mark says now. */
  anchor: { region: AnchorRegion; mark_id: string; quote: string } | null;
  anchor_state: "ok" | "changed" | "removed" | null;
  anchor_current: string | null;
  resolved: boolean;
  files: CommentFile[];
}
export type AnchorRegion = "description" | "result" | "note";
export interface CommentFile { file_id: string; filename: string; content_type: string; size_bytes: number }

export interface ListOrder { list_id: string; orders: { section_id: string | null; task_ids: string[]; updated_at: string }[] }

export interface RecurrenceOut { id: string; rule: RecurrenceRule; anchor: "due" | "completion"; end_kind: "never" | "until" | "count"; until_date: string | null; max_count: number | null; made_count: number; status: string }

// ---- list templates (design 2.7) ----------------------------------------------------------------------------------------------------------------
export type TemplateScope = "mine" | "tree";
export interface TemplateBrief { id: string; name: string; scope: TemplateScope; owner_id: string; owner_name: string | null; sections: number; fields: number; tasks: number; can_edit: boolean; version: number; created_at: string; updated_at: string }
/** Who gets a sample task: the person who applies the template, or the Leading person of the deal (null: nobody, the task goes to an Inbox). */
export type TplAssignee = "applier" | "leading";
export interface TplChild { name: string; description: unknown; priority: "high" | "medium" | "low" | null; approval: "required" | "none" | null; due_offset: number | null; assignee: TplAssignee | null; estimate_min: number | null }
export interface TplTask extends TplChild { section: number | null; children: TplChild[] }
export interface TemplateDetail extends TemplateBrief { payload: { v: 1; list: Record<string, unknown>; sections: { name: string }[]; fields: unknown[]; matrix: unknown[]; tasks: TplTask[] } }
export interface TemplateMade { list: { id: string; name: string }; tasks_created: number; skipped_members: string[] }

// ---- saved views, tags, bulk (10L) ----------------------------------------------------------------------------------------------------------------
export type ViewKind = "list" | "board" | "table" | "gantt" | "matrix";
/** A saved view of one person (workspace.view.*): `view_type` null is a saved filter that works in every view (a smart list in the side bar). */
export interface SavedView { id: string; name: string; scope: "list" | "all"; list_id: string | null; view_type: ViewKind | null; filter: unknown; group_by: string | null; sort: string | null; columns: string[] | null; position: number; version: number }
/** A tag with its path (`a/b/c`) and parent; the server lists a parent before its children. */
export interface TagNode { id: string; scope: "shared" | "personal"; name: string; color: string | null; parent_id: string | null; path: string; used: number }
export interface BulkResult { ok: number; failed: number; results: { id: string; ok: boolean; version: number | null; error: { code: string; message: string; reason: string | null } | null }[] }
