import { z } from "zod";
import { listParamsShape } from "@soe/shared";
import { registerOwnedTable } from "../../auth/query-guard";
import { registerPrivateAuditTarget } from "../../core/audit-privacy";
import { defineCommand, defineQuery } from "../../core/registry";
import type { ListOutput } from "../../core/types";
import { getTask, listTasks, taskHistory } from "./queries";
import { addWatcher, changeStatus, CreateInput, createTask, DateStr, KINDS, Priority, REGIONS, removeWatcher, setContent, STATUSES, TaskOut, taskOut, UpdateInput, updateTask } from "./tasks";
import { viewerOf } from "./visibility";

for (const t of ["ws_lists", "ws_list_members", "ws_list_permissions", "ws_folders", "ws_sections", "ws_tasks", "ws_task_contents", "ws_task_watchers", "ws_task_history"]) registerOwnedTable(t);
// Private tasks hold a person's own names and notes: the Admin's audit log keeps field names, not values.
registerPrivateAuditTarget("ws_task");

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
    input: CreateInput,
    output: TaskOut,
    http: { method: "POST", path: "/workspace/tasks", status: 201 },
    handler: async (ctx, i) => taskOut(await createTask(ctx, i)),
  }),

  defineCommand({
    name: "workspace.task.update",
    summary: "Sửa các trường của một việc. Người giao sửa mọi trường; người nhận chỉ sửa ưu tiên, lịch làm, giờ ước lượng và các trường người giao còn để trống.",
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
    summary: "Tick xong một việc (người nhận). Còn việc con mở thì trả lỗi conflict `open_children`: gọi lại với `children` là `complete` hoặc `keep`.",
    permission: WRITE,
    aiAllowed: true,
    input: z.object({ id: Id, version: Version.optional(), children: z.enum(["complete", "keep"]).optional() }),
    output: TaskOut,
    http: { method: "POST", path: "/workspace/tasks/:id/complete" },
    handler: async (ctx, i) => taskOut(await changeStatus(ctx, { ...i, action: "complete" })),
  }),

  defineCommand({
    name: "workspace.task.cancel",
    summary: "Huỷ một việc, lý do bắt buộc (người giao hoặc người quản lý).",
    permission: WRITE,
    aiAllowed: true,
    input: z.object({ id: Id, reason: z.string().trim().min(1, "Cần ghi lý do huỷ.").max(500), version: Version.optional() }),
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
    input: z.object({ id: Id }),
    http: { method: "GET", path: "/workspace/tasks/:id" },
    handler: async (ctx, i) => getTask(ctx, i.id),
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
    name: "workspace.task.history",
    summary: "Lịch sử thay đổi trường của một việc, từ cũ đến mới (không chứa nội dung Mô tả, Kết quả).",
    permission: READ,
    aiAllowed: true,
    input: z.object({ id: Id }),
    http: { method: "GET", path: "/workspace/tasks/:id/history" },
    handler: async (ctx, i) => taskHistory(ctx, i.id),
  }),
];

export { Priority };
