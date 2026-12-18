import { z } from "zod";
import { FilterSchema, jsonParam, listParamsShape } from "@soe/shared";
import { sql } from "drizzle-orm";
import { registerTrashTable } from "@soe/db";
import { registerOwnedTable } from "../../auth/query-guard";
import { registerPrivateAuditTarget } from "../../core/audit-privacy";
import { defineCommand, defineQuery } from "../../core/registry";
import type { ListOutput } from "../../core/types";
import { CreateFolderInput, createFolder, deleteFolder, FolderOut, listFolders, pinList, reorderFolders, setPersonalFolder, UpdateFolderInput, updateFolder } from "./folders";
import { CreateSectionInput, createSection, deleteSection, reorderSections, SectionOut, UpdateSectionInput, updateSection } from "./folders";
import { CreateListInput, createList, deleteList, getList, leaveList, LIST_PERMS, LIST_STATUSES, listLists, listNames, listOut, ListOut, MemberOut, removeMember, restoreList, setListKind, setListNote, SetNoteInput, setMember, setPermission, UpdateListInput, updateList } from "./lists";
import { getOrder, OrderOut, OrderSetInput, setOrder } from "./order";
import { getTask, listTasks, taskHistory } from "./queries";
import { dealTasks, DealTasksInput, rowTasks, RowTasksInput } from "./rows";
import { staffOverview, StaffOverviewInput, StaffOverviewOut, staffTasks, StaffTasksInput } from "./staff";
import "./transfer";
import "./notify";
import { addWatcher, changeStatus, CreateInput, createTask, DateStr, KINDS, Priority, REGIONS, removeWatcher, setContent, STATUSES, TaskOut, taskOut, UpdateInput, updateTask } from "./tasks";
import { LIST_ROLES, viewerOf } from "./visibility";
export { workspaceFlowOperations } from "./flow-ops";
export { workspaceCommentOperations } from "./comments";
export { workspaceVersionOperations, purgeContentVersions } from "./versions";
export { workspaceFieldOperations } from "./field-ops";
export { workspaceTemplateOperations } from "./template-ops";
export { workspaceViewOperations } from "./view-ops";
export { workspaceDocOperations } from "./doc-ops";
export { workspaceGoogleOperations, registerGoogleLinkRoutes } from "./google/ops";
export { syncAllCalendars } from "./google/calendar";
export { workspaceFilterOperations } from "./filter-ops";
export { inboxPrefsOperations } from "./inbox-prefs";
export { workspacePersonalOperations } from "./personal-ops";
export { workspaceWorkloadOperations } from "./workload";
export { workspaceHealthOperations } from "./list-health";
export { workspaceDepartedOperations } from "./departed";
export { workspaceMetricSourceOperations } from "./metric-source";
export { runWorkloadWarnings } from "./workload-warn";
export { dueRuleOperations as workspaceDueOperations, runTimedReminders, runWorkspaceDueRules } from "./due";

for (const t of ["ws_approval_steps", "ws_due_requests", "ws_recurrences", "ws_tags", "ws_task_tags", "ws_task_attachments", "ws_lists", "ws_list_members", "ws_list_permissions", "ws_list_pins", "ws_list_folder_links", "ws_folders", "ws_sections", "ws_tasks", "ws_task_contents", "ws_task_watchers", "ws_task_history", "ws_task_order", "ws_field_defs", "ws_field_values", "ws_settings", "comments", "comment_versions", "comment_attachments", "ws_content_versions", "ws_templates", "ws_task_deps", "ws_matrix_overrides", "ws_saved_views", "ws_inbox_prefs", "ws_focus_sessions", "ws_stickies", "ws_user_shifts", "ws_list_docs", "ws_doc_perms", "ws_google_links", "ws_calendar_events", "ws_task_gcal", "ws_task_gcal_skip"]) registerOwnedTable(t);
// Private tasks hold a person's own names and notes: the Admin's audit log keeps field names, not values. The same for the name of a personal list or folder.
registerPrivateAuditTarget("ws_task");
registerPrivateAuditTarget("ws_list");
registerPrivateAuditTarget("ws_folder");
registerPrivateAuditTarget("ws_template");
registerPrivateAuditTarget("ws_tag");
registerPrivateAuditTarget("ws_saved_view");
registerPrivateAuditTarget("ws_field");
registerPrivateAuditTarget("ws_list_doc");

/** Trash of lists (design 2.3: 7 days) and sections. The rows that hang on them are removed with them (the foreign keys do not cascade). */
export function registerWorkspaceTrash(): void {
  registerTrashTable({
    name: "ws_sections",
    beforePurge: async (ex, cutoff) => {
      await ex.execute(sql`UPDATE ws_tasks SET section_id = NULL WHERE /*scope:system*/ section_id IN (SELECT id FROM ws_sections WHERE deleted_at IS NOT NULL AND deleted_at < ${cutoff})`);
    },
  });
  registerTrashTable({
    name: "ws_list_docs",
    beforePurge: async (ex, cutoff) => {
      await ex.execute(sql`DELETE FROM ws_doc_perms WHERE /*scope:system*/ doc_id IN (SELECT id FROM ws_list_docs WHERE deleted_at IS NOT NULL AND deleted_at < ${cutoff})`);
    },
  });
  registerTrashTable({
    name: "file_docs",
    beforePurge: async (ex, cutoff) => {
      await ex.execute(sql`UPDATE files SET doc_id = NULL, doc_version = NULL /*scope:system*/ WHERE doc_id IN (SELECT id FROM file_docs WHERE deleted_at IS NOT NULL AND deleted_at < ${cutoff})`);
    },
  });
  registerTrashTable({
    name: "ws_lists",
    beforePurge: async (ex, cutoff) => {
      const doomed = sql`(SELECT id FROM ws_lists WHERE deleted_at IS NOT NULL AND deleted_at < ${cutoff})`;
      await ex.execute(sql`UPDATE ws_tasks SET list_id = NULL, section_id = NULL WHERE /*scope:system*/ list_id IN ${doomed}`);
      for (const t of ["ws_list_members", "ws_list_permissions", "ws_list_pins", "ws_list_folder_links", "ws_task_order", "ws_sections"]) {
        await ex.execute(sql`DELETE FROM ${sql.raw(t)} WHERE /*scope:system*/ list_id IN ${doomed}`);
      }
    },
  });
}

export { createTask, CreateInput } from "./tasks";
export { taskVisibleSql, recomputePrivacy, viewerOf } from "./visibility";

const Id = z.uuid();
const Version = z.coerce.number().int().min(1);
const READ = "workspace:task:read" as const;
const WRITE = "workspace:task:write" as const;

const ListInput = z.object({
  ...listParamsShape,
  assignee_id: Id.optional(),
  assigner_id: Id.optional(),
  list_id: Id.optional(),
  parent_id: Id.optional(),
  kind: z.enum(KINDS).optional(),
  status: z.enum([...STATUSES, "open", "closed", "all"]).default("open"),
  in_inbox: z.coerce.boolean().optional(),
  approver_id: Id.optional(),
  tag_id: Id.optional(),
  adv: jsonParam(FilterSchema).describe("Bộ lọc nâng cao dạng cây (xem workspace.filter.parse): điều kiện {field, op, value}, {and:[...]}, {or:[...]}, một cấp nhóm."),
  adv_expr: z.string().max(2000).optional().describe("Bộ lọc nâng cao viết bằng biểu thức (xem workspace.filter.parse)."),
  saved_filter_id: Id.optional().describe("Mã view đã lưu của tôi: dùng bộ lọc của nó."),
  due_from: DateStr.optional(),
  due_to: DateStr.optional(),
});

/** Module 10 (Stage 10A1): tasks, sub-tasks, meetings, status, privacy, the visibility function, the Inbox. Design `module10-workspace.md`. */
export const workspaceOperations = [
  defineCommand({
    name: "workspace.task.create",
    summary: "Tạo một việc (hoặc Họp, hoặc việc con). Thiếu thông tin thì việc vào Inbox.",
    description:
      "Người giao là người gọi. `assignee_id` để trống: việc ở Inbox của người tạo. Việc Họp: `kind: meeting`, bắt buộc `plan_start`, `plan_end` tuỳ chọn; hạn của Họp tính từ giờ kết thúc. Việc con: `parent_id` (một cấp, tối đa 50), nơi chứa theo việc cha. Dùng Idempotency-Key để gọi lại không tạo trùng.",
    permission: WRITE,
    aiAllowed: true,
    // `source_module` / `source_ref` are for modules calling `createTask` themselves (design 5.6); they switch off the "assigned" notification, so no API or AI channel may set them.
    input: CreateInput.extend({
      source_module: z.never({ error: "Trường source_module chỉ module nội bộ đặt được." }).optional(),
      source_ref: z.never({ error: "Trường source_ref chỉ module nội bộ đặt được." }).optional(),
    }),
    output: TaskOut,
    http: { method: "POST", path: "/workspace/tasks", status: 201 },
    // A task made by an automation carries `source_module = automation` (design module13 6.3), set here and never by the caller.
    handler: async (ctx, i) => taskOut(await createTask(ctx, ctx.actor.via === "automation" ? { ...i, source_module: "automation", source_ref: ctx.actor.automationId } : i)),
  }),

  defineCommand({
    name: "workspace.task.update",
    summary: "Sửa các trường của một việc. Người giao sửa mọi trường; người nhận chỉ sửa ưu tiên, lịch làm, giờ dự kiến và các trường người giao còn để trống.",
    description: "Cần `version` hiện tại. Trạng thái đổi bằng các lệnh `workspace.task.status.*`. Hạn việc con không sau hạn việc cha (lỗi `due_after_parent`).",
    permission: WRITE,
    aiAllowed: true,
    input: UpdateInput,
    output: TaskOut,
    http: { method: "PATCH", path: "/workspace/tasks/:id" },
    handler: async (ctx, i) => taskOut(await updateTask(ctx, i)),
  }),

  defineCommand({
    name: "workspace.task.status.set",
    summary: "Chuyển việc đang mở giữa Cần làm và Đang làm (người nhận hoặc người giao).",
    permission: WRITE,
    aiAllowed: true,
    input: z.object({ id: Id, status: z.enum(["todo", "doing"]), version: Version.optional() }),
    output: TaskOut,
    http: { method: "PUT", path: "/workspace/tasks/:id/status" },
    handler: async (ctx, i) => taskOut(await changeStatus(ctx, { ...i, action: "set" })),
  }),

  defineCommand({
    name: "workspace.task.complete",
    summary: "Tick xong một việc (người nhận). Còn việc con mở thì trả lỗi conflict `open_children`: gọi lại với `children` là `complete` hoặc `keep`. Việc onboarding có form gắn kèm: trả lỗi conflict `form_required` (kèm `form_id`, `form_code`); mở form và nộp phiếu thì việc tự Xong.",
    permission: WRITE,
    aiAllowed: true,
    input: z.object({ id: Id, version: Version.optional(), children: z.enum(["complete", "keep"]).optional(), fields: z.record(z.string(), z.unknown()).optional().describe("Giá trị các trường vùng Kết quả điền ngay lúc báo xong (mã hoặc tên trường).") }),
    output: TaskOut,
    http: { method: "POST", path: "/workspace/tasks/:id/complete" },
    handler: async (ctx, i) => taskOut(await changeStatus(ctx, { ...i, action: "complete" })),
  }),

  defineCommand({
    name: "workspace.task.cancel",
    summary: "Huỷ một việc, lý do bắt buộc (người giao hoặc người quản lý). Việc đang lặp: phải chọn `recurrence` là `continue` (sinh việc kế tiếp) hoặc `stop` (dừng chuỗi), nếu không trả conflict `recurrence_choice`.",
    permission: WRITE,
    aiAllowed: true,
    input: z.object({ id: Id, reason: z.string().trim().min(1, "Cần ghi lý do huỷ.").max(500), version: Version.optional(), recurrence: z.enum(["continue", "stop"]).optional() }),
    output: TaskOut,
    http: { method: "POST", path: "/workspace/tasks/:id/cancel" },
    handler: async (ctx, i) => taskOut(await changeStatus(ctx, { ...i, action: "cancel" })),
  }),

  defineCommand({
    name: "workspace.task.wont_do",
    summary: "Chuyển một việc tự giao sang Không làm (không cần lý do).",
    permission: WRITE,
    aiAllowed: true,
    input: z.object({ id: Id, version: Version.optional() }),
    output: TaskOut,
    http: { method: "POST", path: "/workspace/tasks/:id/wont-do" },
    handler: async (ctx, i) => taskOut(await changeStatus(ctx, { ...i, action: "wont_do" })),
  }),

  defineCommand({
    name: "workspace.task.reopen",
    summary: "Mở lại việc Xong, Huỷ hoặc Không làm: người giao (Không làm: người nhận). Việc về Đang làm.",
    permission: WRITE,
    aiAllowed: true,
    input: z.object({ id: Id, version: Version.optional() }),
    output: TaskOut,
    http: { method: "POST", path: "/workspace/tasks/:id/reopen" },
    handler: async (ctx, i) => taskOut(await changeStatus(ctx, { ...i, action: "reopen" })),
  }),

  defineCommand({
    name: "workspace.task.watcher.add",
    summary: "Thêm người theo dõi (mình hoặc người khác trong cây). Có người theo dõi thì việc riêng tư thành việc công.",
    permission: WRITE,
    aiAllowed: true,
    input: z.object({ id: Id, user_id: Id }),
    output: z.object({ watchers: z.array(Id), is_private: z.boolean() }),
    http: { method: "POST", path: "/workspace/tasks/:id/watchers" },
    handler: async (ctx, i) => addWatcher(ctx, i),
  }),

  defineCommand({
    name: "workspace.task.watcher.remove",
    summary: "Bỏ người theo dõi (mình tự bỏ, hoặc người giao bỏ người khác).",
    permission: WRITE,
    aiAllowed: true,
    input: z.object({ id: Id, user_id: Id }),
    output: z.object({ watchers: z.array(Id), is_private: z.boolean() }),
    http: { method: "DELETE", path: "/workspace/tasks/:id/watchers/:user_id" },
    handler: async (ctx, i) => removeWatcher(ctx, i),
  }),

  defineCommand({
    name: "workspace.task.content.set",
    summary: "Lưu vùng Mô tả (người giao) hoặc Kết quả (người nhận, người theo dõi, người giao). Nhật ký chỉ ghi tên vùng và số phiên bản.",
    permission: WRITE,
    aiAllowed: true,
    input: z.object({ id: Id, region: z.enum(REGIONS), text: z.string().max(200_000), json: z.unknown().optional(), version: z.coerce.number().int().min(0).optional() }),
    output: z.object({ region: z.string(), version: z.number().int() }),
    http: { method: "PUT", path: "/workspace/tasks/:id/content/:region" },
    handler: async (ctx, i) => setContent(ctx, i),
  }),

  defineQuery({
    name: "workspace.task.get",
    summary: "Chi tiết một việc: trường, người theo dõi, việc con, Mô tả, Kết quả, và những gì người gọi được làm.",
    permission: READ,
    aiAllowed: true,
    input: z.object({ id: Id, row_id: Id.optional().describe("Mở từ một dòng Datahub: người xem được dòng đọc được việc công gắn đúng dòng đó (chỉ đọc).") }),
    http: { method: "GET", path: "/workspace/tasks/:id" },
    handler: async (ctx, i) => getTask(ctx, i.id, i.row_id),
  }),

  defineQuery({
    name: "workspace.task.list",
    summary: "Danh sách việc người gọi thấy được (mặc định việc đang mở, hạn sớm nhất trước). Lọc theo người nhận, người giao, list, việc cha, loại, trạng thái, khoảng hạn, Inbox.",
    description: "`status`: một trạng thái, `open` (mặc định), `closed` hoặc `all`. `in_inbox`: chỉ việc đang ở Inbox của người gọi.",
    permission: READ,
    aiAllowed: true,
    list: true,
    input: ListInput,
    output: z.record(z.string(), z.unknown()),
    http: { method: "GET", path: "/workspace/tasks" },
    handler: async (ctx, i): Promise<ListOutput> => listTasks(ctx, i, await viewerOf(ctx)),
  }),

  defineQuery({
    name: "workspace.task.inbox",
    summary: "Inbox của tôi: việc mở tôi nhận (hoặc tôi tạo chưa có người nhận) mà còn thiếu nơi chứa, ưu tiên, thời hạn hoặc người nhận. Mới nhất trước.",
    permission: READ,
    aiAllowed: true,
    list: true,
    input: z.object({ ...listParamsShape }),
    output: z.record(z.string(), z.unknown()),
    http: { method: "GET", path: "/workspace/inbox" },
    handler: async (ctx, i): Promise<ListOutput> => listTasks(ctx, { ...i, in_inbox: true, status: "open" }, await viewerOf(ctx)),
  }),

  defineQuery({
    name: "workspace.staff.overview",
    summary: "Nhân viên của tôi (Leader: đội mình; Manager: cả cây): mỗi người số việc đang mở, quá hạn, chờ duyệt và đã đóng trong `days` ngày (mặc định 30). Chỉ đếm việc công người gọi thấy được.",
    permission: READ,
    aiAllowed: true,
    input: StaffOverviewInput,
    output: StaffOverviewOut,
    http: { method: "GET", path: "/workspace/staff" },
    handler: async (ctx, i) => staffOverview(ctx, i),
  }),

  defineQuery({
    name: "workspace.staff.tasks",
    summary: "Một trang việc của một nhân viên của tôi theo loại: `open`, `late` (quá hạn), `review` (chờ duyệt), `closed` (đã đóng trong `days` ngày). Cùng điều kiện với số ở `workspace.staff.overview`.",
    permission: READ,
    aiAllowed: true,
    list: true,
    input: StaffTasksInput,
    output: z.record(z.string(), z.unknown()),
    http: { method: "GET", path: "/workspace/staff/:person_id/tasks" },
    handler: async (ctx, i): Promise<ListOutput> => staffTasks(ctx, i),
  }),

  defineQuery({
    name: "workspace.row.tasks",
    summary: "Việc gắn một dòng Datahub (mục Việc ở ngăn chi tiết dòng): ai xem được dòng thấy mọi việc công gắn dòng đó, kể cả việc mình không có vai trò. Việc riêng tư vẫn chỉ chủ thấy.",
    description: "Tham số status mặc định là all (việc mở và đã đóng). Dòng không xem được: not_found. Nhánh này chỉ có khi mở từ dòng; tìm kiếm và danh sách chung không dùng nó.",
    permission: READ,
    aiAllowed: true,
    list: true,
    input: RowTasksInput,
    output: z.record(z.string(), z.unknown()),
    http: { method: "GET", path: "/workspace/rows/:table_id/:row_id/tasks" },
    handler: async (ctx, i): Promise<ListOutput> => rowTasks(ctx, i),
  }),

  defineQuery({
    name: "workspace.deal.tasks",
    summary: "Việc theo deal: việc gắn một hay nhiều deal (tối đa 500) của bảng Deals, chọn theo mã dòng (row_ids) hoặc theo bộ lọc của một view (row_filter, row_time_filter, row_search). Chỉ tính deal người gọi xem được.",
    description: "Lọc thêm theo người nhận, người giao, list, loại, trạng thái (mặc định all), khoảng hạn.",
    permission: READ,
    aiAllowed: true,
    list: true,
    input: DealTasksInput,
    output: z.record(z.string(), z.unknown()),
    listExtra: z.object({ deal_counts: z.object({ open: z.number().int(), overdue: z.number().int(), no_next_task: z.number().int(), closing_soon: z.number().int() }).describe("Số deal đang mở trong phạm vi, số deal có việc quá hạn, số deal chưa có việc tiếp theo và số deal dự kiến chốt trong 7 ngày tới."), deal_order: z.array(z.string()).describe("Các deal của trang này theo thứ tự view (phân trang theo deal: limit = số deal, cursor = số deal đã trả). Deal chưa có việc vẫn có mặt."), deals: z.record(z.string(), z.object({ name: z.string().nullable(), stage: z.string().nullable(), stage_color: z.string().nullable(), stage_index: z.number().int().nullable(), revenue: z.number().nullable(), leading: z.array(z.string()).nullable() })).describe("Đầu thẻ deal của các deal trong trang: tên, giai đoạn (kèm màu và vị trí của lựa chọn), doanh thu, người Leading. Null khi người gọi không xem được cột đó.") }),
    http: { method: "GET", path: "/workspace/deal-tasks" },
    handler: async (ctx, i): Promise<ListOutput> => dealTasks(ctx, i),
  }),

  defineQuery({
    name: "workspace.task.history",
    summary: "Lịch sử thay đổi trường của một việc, từ cũ đến mới (không chứa nội dung Mô tả, Kết quả).",
    permission: READ,
    aiAllowed: true,
    input: z.object({ id: Id, row_id: Id.optional().describe("Mở từ một dòng Datahub (như workspace.task.get).") }),
    http: { method: "GET", path: "/workspace/tasks/:id/history" },
    handler: async (ctx, i) => taskHistory(ctx, i.id, i.row_id),
  }),
];


const LREAD = "workspace:list:read" as const;
const LWRITE = "workspace:list:write" as const;
const Role = z.enum(LIST_ROLES);
const ListVersion = z.coerce.number().int().min(1);

/** Module 10 (Stage 10A2): lists, team and matrix, folders, sections, pins. Design `module10-workspace.md` 2.2-2.4, 4.1. */
export const workspaceListOperations = [
  defineCommand({
    name: "workspace.list.create",
    summary: "Tạo list (của team hoặc cá nhân). Người tạo thành Quản lý list.",
    description: "Tên 1-120 ký tự, không trùng trong cây (không phân biệt hoa thường và dấu). List cá nhân chỉ một người và không ai khác thấy, kể cả tên.",
    permission: LWRITE,
    aiAllowed: true,
    input: CreateListInput,
    output: ListOut,
    http: { method: "POST", path: "/workspace/lists", status: 201 },
    handler: async (ctx, i) => listOut(await createList(ctx, i)),
  }),
  defineCommand({
    name: "workspace.list.update",
    summary: "Sửa list: tên, icon, màu, mục tiêu, ghi chú, ngày, trạng thái, ưu tiên, dạng xem mặc định, thư mục chung, người duyệt mặc định và chuỗi duyệt.",
    description: "Cần `version`. `next_approver_ids`: người duyệt sau người duyệt mặc định, theo thứ tự (tối đa 4); cần có `default_approver_id`, không trùng nhau, không trùng người duyệt mặc định; bỏ người duyệt mặc định thì chuỗi bị xoá. Đổi chuỗi chỉ áp cho lần Báo xong sau. Chuyển sang Xong hoặc Lưu trữ khi còn việc mở: lỗi conflict `open_tasks` (kèm số việc); gọi lại với `open_tasks` là `cancel` hoặc `keep`.",
    permission: LWRITE,
    aiAllowed: true,
    input: UpdateListInput,
    output: ListOut,
    http: { method: "PATCH", path: "/workspace/lists/:id" },
    handler: async (ctx, i) => listOut(await updateList(ctx, i)),
  }),
  defineCommand({
    name: "workspace.list.note.set",
    summary: "Lưu ghi chú (và mục tiêu) của list. Theo ma trận phân quyền: Quản lý list luôn được, Thành viên mặc định được, Người theo dõi khi được bật. Mỗi lần lưu tạo phiên bản nội dung.",
    description: "Cần `version` của list (lệch: conflict). Ghi chú là JSON của editor (`note`); mục tiêu là chữ (`goal`). Nhật ký chỉ ghi số phiên bản, không ghi nội dung. Không có quyền: forbidden, reason `edit_notes_off`.",
    permission: LWRITE,
    aiAllowed: true,
    input: SetNoteInput,
    output: ListOut,
    http: { method: "PUT", path: "/workspace/lists/:id/note" },
    handler: async (ctx, i) => listOut(await setListNote(ctx, i)),
  }),
  defineCommand({
    name: "workspace.list.kind.set",
    summary: "Đổi loại list (người tạo). Cá nhân sang team hỏi xác nhận; team sang cá nhân chỉ khi đủ điều kiện.",
    description: "Cá nhân sang team: lỗi conflict `personal_to_team_confirm` (kèm số việc sẽ thành việc công); gọi lại với `confirm: true`. Team sang cá nhân: chỉ khi đội ngũ chỉ còn người tạo, mọi việc là việc người tạo tự giao và không gắn dòng Quản lý Deal.",
    permission: LWRITE,
    aiAllowed: true,
    input: z.object({ id: Id, kind: z.enum(["team", "personal"]), confirm: z.boolean().optional(), version: ListVersion.optional() }),
    output: ListOut,
    http: { method: "PUT", path: "/workspace/lists/:id/kind" },
    handler: async (ctx, i) => listOut(await setListKind(ctx, i)),
  }),
  defineCommand({
    name: "workspace.list.delete",
    summary: "Xoá mềm list chưa có việc nào (người tạo hoặc Manager của cây). Khôi phục được trong 7 ngày.",
    permission: LWRITE,
    aiAllowed: true,
    input: z.object({ id: Id, version: ListVersion.optional() }),
    output: z.object({ id: Id }),
    http: { method: "DELETE", path: "/workspace/lists/:id" },
    handler: async (ctx, i) => deleteList(ctx, i),
  }),
  defineCommand({
    name: "workspace.list.restore",
    summary: "Khôi phục list đã xoá mềm (trong thời gian thùng rác).",
    permission: LWRITE,
    aiAllowed: true,
    input: z.object({ id: Id }),
    output: ListOut,
    http: { method: "POST", path: "/workspace/lists/:id/restore" },
    handler: async (ctx, i) => listOut(await restoreList(ctx, i)),
  }),
  defineCommand({
    name: "workspace.list.member.set",
    summary: "Thêm người vào đội ngũ list hoặc đổi vai trò (Quản lý list, Thành viên, Theo dõi). Luôn còn ít nhất một Quản lý list.",
    permission: LWRITE,
    aiAllowed: true,
    input: z.object({ id: Id, user_id: Id, role: Role }),
    output: z.object({ members: z.array(MemberOut) }),
    http: { method: "PUT", path: "/workspace/lists/:id/members/:user_id" },
    handler: async (ctx, i) => setMember(ctx, { list_id: i.id, user_id: i.user_id, role: i.role }),
  }),
  defineCommand({
    name: "workspace.list.member.remove",
    summary: "Bỏ người khỏi đội ngũ list. Việc mở họ nhận trong list về Inbox của họ.",
    permission: LWRITE,
    aiAllowed: true,
    input: z.object({ id: Id, user_id: Id }),
    output: z.object({ members: z.array(MemberOut), moved_to_inbox: z.number().int() }),
    http: { method: "DELETE", path: "/workspace/lists/:id/members/:user_id" },
    handler: async (ctx, i) => removeMember(ctx, { list_id: i.id, user_id: i.user_id }),
  }),
  defineCommand({
    name: "workspace.list.permission.set",
    summary: "Bật hoặc tắt một ô của ma trận phân quyền list (vai trò x quyền). Công tắc chính: `see_others` (Thấy việc của người khác trong list).",
    description: "Cột Quản lý list luôn bật, không tắt được. Tắt `see_others` cho một vai trò: người đó chỉ thấy việc mình là người giao, người nhận, người theo dõi hoặc người duyệt hiện tại.",
    permission: LWRITE,
    aiAllowed: true,
    input: z.object({ id: Id, role: Role, permission: z.enum(LIST_PERMS), allowed: z.boolean() }),
    output: z.object({ matrix: z.record(z.string(), z.record(z.string(), z.boolean())) }),
    http: { method: "PUT", path: "/workspace/lists/:id/permissions" },
    handler: async (ctx, i) => setPermission(ctx, { list_id: i.id, role: i.role, permission: i.permission, allowed: i.allowed }),
  }),
  defineCommand({
    name: "workspace.list.leave",
    summary: "Tự rời đội ngũ của một list (trừ khi là Quản lý list cuối cùng). Việc mở mình nhận trong list về Inbox của mình.",
    permission: LWRITE,
    aiAllowed: true,
    input: z.object({ id: Id }),
    output: z.object({ members: z.array(MemberOut), moved_to_inbox: z.number().int() }),
    http: { method: "POST", path: "/workspace/lists/:id/leave" },
    handler: async (ctx, i) => leaveList(ctx, { list_id: i.id }),
  }),
  defineQuery({
    name: "workspace.list.order.get",
    summary: "Thứ tự xếp riêng của tôi trong một list: mỗi nhóm công việc đã kéo xếp có một danh sách mã việc. Không ai khác đọc được.",
    permission: LREAD,
    aiAllowed: false,
    input: z.object({ id: Id }),
    output: OrderOut,
    http: { method: "GET", path: "/workspace/lists/:id/order" },
    handler: async (ctx, i) => getOrder(ctx, { list_id: i.id }),
  }),
  defineCommand({
    name: "workspace.list.order.set",
    summary: "Lưu thứ tự xếp riêng của tôi cho một nhóm của list (section_id trống: việc chưa có nhóm). Mã việc mình không thấy trong list bị bỏ; danh sách rỗng xoá thứ tự.",
    permission: LWRITE,
    aiAllowed: false,
    input: z.object({ id: Id, section_id: OrderSetInput.shape.section_id, task_ids: OrderSetInput.shape.task_ids }),
    output: OrderOut,
    http: { method: "PUT", path: "/workspace/lists/:id/order" },
    handler: async (ctx, i) => setOrder(ctx, { list_id: i.id, section_id: i.section_id, task_ids: i.task_ids }),
  }),
  defineCommand({
    name: "workspace.list.pin",
    summary: "Ghim hoặc bỏ ghim một list lên đầu thanh bên của riêng tôi.",
    permission: LWRITE,
    aiAllowed: true,
    input: z.object({ id: Id, pinned: z.boolean() }),
    output: z.object({ list_id: Id, pinned: z.boolean() }),
    http: { method: "PUT", path: "/workspace/lists/:id/pin" },
    handler: async (ctx, i) => pinList(ctx, { list_id: i.id, pinned: i.pinned }),
  }),
  defineCommand({
    name: "workspace.list.personal_folder.set",
    summary: "Đặt một list tôi xem được vào thư mục riêng của tôi (hoặc bỏ ra khỏi thư mục riêng).",
    permission: LWRITE,
    aiAllowed: true,
    input: z.object({ id: Id, folder_id: Id.nullable() }),
    output: z.object({ list_id: Id, folder_id: Id.nullable() }),
    http: { method: "PUT", path: "/workspace/lists/:id/personal-folder" },
    handler: async (ctx, i) => setPersonalFolder(ctx, { list_id: i.id, folder_id: i.folder_id }),
  }),
  defineQuery({
    name: "workspace.list.list",
    summary: "Các list tôi mở được: list team tôi có tên (Manager: mọi list team trong cây) và list cá nhân của tôi. Ghim lên đầu.",
    permission: LREAD,
    aiAllowed: true,
    list: true,
    input: z.object({ kind: z.enum(["team", "personal"]).optional(), status: z.enum([...LIST_STATUSES, "all", "not_archived"]).default("not_archived") }),
    output: z.record(z.string(), z.unknown()),
    http: { method: "GET", path: "/workspace/lists" },
    handler: async (ctx, i): Promise<ListOutput> => listLists(ctx, i),
  }),
  defineQuery({
    name: "workspace.list.get",
    summary: "Chi tiết một list: trường, đội ngũ, ma trận phân quyền, nhóm công việc, ghim, thư mục riêng, và những gì tôi làm được.",
    permission: LREAD,
    aiAllowed: true,
    input: z.object({ id: Id }),
    http: { method: "GET", path: "/workspace/lists/:id" },
    handler: async (ctx, i) => getList(ctx, i.id),
  }),
  defineQuery({
    name: "workspace.list.names",
    summary: "Tên của các list (mã cách nhau dấu phẩy) mà tôi thấy được, kể cả list tôi không mở được nhưng có việc của nhân viên tôi trong đó. List cá nhân chỉ hiện tên với chủ.",
    permission: LREAD,
    aiAllowed: true,
    input: z.object({ ids: z.string().transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean)).pipe(z.array(Id).max(100)) }),
    http: { method: "GET", path: "/workspace/list-names" },
    handler: async (ctx, i) => listNames(ctx, i.ids),
  }),
  defineCommand({
    name: "workspace.folder.create",
    summary: "Tạo thư mục gom list. Thư mục chung của cây: Manager, Leader. Thư mục riêng: chỉ chủ thấy.",
    permission: LWRITE,
    aiAllowed: true,
    input: CreateFolderInput,
    output: FolderOut,
    http: { method: "POST", path: "/workspace/folders", status: 201 },
    handler: async (ctx, i) => createFolder(ctx, i),
  }),
  defineCommand({
    name: "workspace.folder.update",
    summary: "Đổi tên, icon, màu hoặc thư mục cha của thư mục. Thư mục không cấp quyền xem list.",
    permission: LWRITE,
    aiAllowed: true,
    input: UpdateFolderInput,
    output: FolderOut,
    http: { method: "PATCH", path: "/workspace/folders/:id" },
    handler: async (ctx, i) => updateFolder(ctx, i),
  }),
  defineCommand({
    name: "workspace.folder.delete",
    summary: "Xoá thư mục: các list bên trong ra ngoài gốc (không xoá list), thư mục con lên một cấp.",
    permission: LWRITE,
    aiAllowed: true,
    input: z.object({ id: Id }),
    output: z.object({ id: Id, lists_released: z.number().int() }),
    http: { method: "DELETE", path: "/workspace/folders/:id" },
    handler: async (ctx, i) => deleteFolder(ctx, i),
  }),
  defineCommand({
    name: "workspace.folder.reorder",
    summary: "Sắp xếp các thư mục cùng cấp (cùng thư mục cha) theo thứ tự `ids`.",
    permission: LWRITE,
    aiAllowed: true,
    input: z.object({ scope: z.enum(["shared", "personal"]), parent_id: Id.nullish(), ids: z.array(Id).max(500) }),
    output: z.object({ ids: z.array(Id) }),
    http: { method: "PUT", path: "/workspace/folders/order" },
    handler: async (ctx, i) => reorderFolders(ctx, i),
  }),
  defineQuery({
    name: "workspace.folder.list",
    summary: "Thư mục chung của cây và thư mục riêng của tôi, kèm mã các list tôi xem được trong từng thư mục. Thư mục chung không còn list nào tôi xem được thì ẩn (trừ Manager, Leader).",
    permission: LREAD,
    aiAllowed: true,
    input: z.object({}),
    http: { method: "GET", path: "/workspace/folders" },
    handler: async (ctx) => listFolders(ctx),
  }),
  defineCommand({
    name: "workspace.section.create",
    summary: "Thêm nhóm công việc vào list (Quản lý list, Manager; thêm vai trò nếu ma trận bật).",
    permission: LWRITE,
    aiAllowed: true,
    input: z.object({ id: Id, name: CreateSectionInput.shape.name, description: CreateSectionInput.shape.description, due_date: CreateSectionInput.shape.due_date, approval: CreateSectionInput.shape.approval, default_approver_id: CreateSectionInput.shape.default_approver_id }),
    output: SectionOut,
    http: { method: "POST", path: "/workspace/lists/:id/sections", status: 201 },
    handler: async (ctx, i) => createSection(ctx, { list_id: i.id, name: i.name, description: i.description, due_date: i.due_date, approval: i.approval, default_approver_id: i.default_approver_id }),
  }),
  defineCommand({
    name: "workspace.section.update",
    summary: "Sửa nhóm công việc: tên, mô tả, thời hạn.",
    permission: LWRITE,
    aiAllowed: true,
    input: UpdateSectionInput,
    output: SectionOut,
    http: { method: "PATCH", path: "/workspace/sections/:id" },
    handler: async (ctx, i) => updateSection(ctx, i),
  }),
  defineCommand({
    name: "workspace.section.delete",
    summary: "Xoá nhóm công việc: các việc trong đó về \"Không có nhóm\", không bị xoá.",
    permission: LWRITE,
    aiAllowed: true,
    input: z.object({ id: Id }),
    output: z.object({ id: Id, tasks_released: z.number().int() }),
    http: { method: "DELETE", path: "/workspace/sections/:id" },
    handler: async (ctx, i) => deleteSection(ctx, i),
  }),
  defineCommand({
    name: "workspace.section.reorder",
    summary: "Sắp xếp các nhóm công việc của list theo thứ tự `ids` (phải đủ mọi nhóm của list).",
    permission: LWRITE,
    aiAllowed: true,
    input: z.object({ id: Id, ids: z.array(Id).max(200) }),
    output: z.object({ ids: z.array(Id) }),
    http: { method: "PUT", path: "/workspace/lists/:id/sections/order" },
    handler: async (ctx, i) => reorderSections(ctx, { list_id: i.id, ids: i.ids }),
  }),
];

export { Priority };
export { workspaceEvents } from "./events";