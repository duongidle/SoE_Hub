import { z } from "zod";
import type { Config } from "../../config";
import type { StorageDriver } from "../../storage/types";
import { defineCommand, defineQuery } from "../../core/registry";
import { approvalDetail, DecideInput, decideApproval, ReassignInput, reassignApprover, SetApprovalInput, setApproval } from "./approval";
import { addAttachment, AddAttachmentInput, attachmentUrl, removeAttachment } from "./attachments";
import { CreateDueRequestInput, createDueRequest, DecideDueInput, decideDueRequest, DueRequestOut, listDueRequests, withdrawDueRequest } from "./due-requests";
import { quickParse } from "./quick-add";
import { chainOf, RecurrenceOut, SetRecurrenceInput, setRecurrence } from "./recurrence";
import { CreateTagInput, createTag, deleteTag, listTags, TagOut, taskTagAdd, taskTagRemove, UpdateTagInput, updateTag } from "./tags";
import { changeStatus, TaskOut, taskOut } from "./tasks";

const Id = z.uuid();
const READ = "workspace:task:read" as const;
const WRITE = "workspace:task:write" as const;

/** Module 10 (Stage 10B1): approval, due-date requests, recurrence, quick add, tags, attachments. Design `module10-workspace.md` 3.5-3.7, 3.10, 9.3, 9.5. */
export function workspaceFlowOperations(cfg: Config, storage: StorageDriver) {
  return [
    defineCommand({
      name: "workspace.task.approval.set",
      summary: "Đặt cài đặt duyệt của một việc: Cần duyệt, Không cần duyệt, hoặc bỏ đặt (null = theo nhóm, rồi list).",
      description: "Chỉ người giao hoặc người có quyền sửa việc. Không đổi trạng thái việc đang Chờ duyệt. Việc tự giao và việc Họp luôn không cần duyệt.",
      permission: WRITE,
      aiAllowed: true,
      input: SetApprovalInput,
      output: TaskOut,
      http: { method: "PUT", path: "/workspace/tasks/:id/approval" },
      handler: async (ctx, i) => taskOut(await setApproval(ctx, i)),
    }),
    defineCommand({
      name: "workspace.task.approval.decide",
      summary: "Người duyệt hiện tại: Duyệt (việc sang Xong), Chuyển tiếp, Duyệt và chuyển tiếp (việc vẫn Chờ duyệt, người nhận quyền duyệt tự thành người theo dõi) hoặc Trả lại (về Đang làm, lý do bắt buộc).",
      description: "Chuỗi tối đa 10 lượt, không chuyển cho người nhận việc. Chỉ khi việc ở Chờ duyệt và bạn là người duyệt hiện tại; người nhận không tự duyệt. Việc có cờ chỉ người thật thì mọi kênh AI bị từ chối.",
      permission: WRITE,
      aiAllowed: true,
      input: DecideInput,
      output: TaskOut,
      http: { method: "POST", path: "/workspace/tasks/:id/approval" },
      handler: async (ctx, i) => taskOut(await decideApproval(ctx, i)),
    }),
    defineCommand({
      name: "workspace.task.approval.reassign",
      summary: "Người giao (hoặc người có quyền sửa việc) đổi người duyệt hiện tại của việc Chờ duyệt khi người đó vắng. Không tính là đã duyệt.",
      description: "Người nhận không đổi được. Người mới tự thành người theo dõi và nhận thông báo; việc vẫn Chờ duyệt; ghi vào chuỗi duyệt và lịch sử. Không chuyển cho người nhận việc.",
      permission: WRITE,
      aiAllowed: true,
      input: ReassignInput,
      output: TaskOut,
      http: { method: "POST", path: "/workspace/tasks/:id/approval/reassign" },
      handler: async (ctx, i) => taskOut(await reassignApprover(ctx, i)),
    }),
    defineQuery({
      name: "workspace.task.approval.get",
      summary: "Cài đặt duyệt của việc (giá trị riêng, kết quả cuối, nguồn), người duyệt lượt đầu và nguồn, chuỗi duyệt.",
      permission: READ,
      aiAllowed: true,
      input: z.object({ id: Id }),
      http: { method: "GET", path: "/workspace/tasks/:id/approval" },
      handler: async (ctx, i) => approvalDetail(ctx, i.id),
    }),

    defineCommand({
      name: "workspace.task.due_request.create",
      summary: "Người nhận xin dời hạn: hạn mới (sau hạn hiện tại) và lý do. Mỗi việc một yêu cầu mở.",
      permission: WRITE,
      aiAllowed: true,
      input: CreateDueRequestInput,
      output: DueRequestOut,
      http: { method: "POST", path: "/workspace/tasks/:id/due-requests", status: 201 },
      handler: async (ctx, i) => createDueRequest(ctx, i),
    }),
    defineCommand({
      name: "workspace.task.due_request.decide",
      summary: "Người giao đồng ý (đổi thời hạn) hoặc không đồng ý (kèm bình luận) yêu cầu dời hạn đang mở.",
      permission: WRITE,
      aiAllowed: true,
      input: DecideDueInput,
      output: z.object({ request: DueRequestOut, task: TaskOut }),
      http: { method: "PUT", path: "/workspace/tasks/:id/due-requests/open" },
      handler: async (ctx, i) => {
        const r = await decideDueRequest(ctx, i);
        return { request: r.request, task: taskOut(r.task) };
      },
    }),
    defineCommand({
      name: "workspace.task.due_request.withdraw",
      summary: "Người xin rút lại yêu cầu dời hạn đang mở.",
      permission: WRITE,
      aiAllowed: true,
      input: z.object({ id: Id }),
      output: DueRequestOut,
      http: { method: "DELETE", path: "/workspace/tasks/:id/due-requests/open" },
      handler: async (ctx, i) => withdrawDueRequest(ctx, i),
    }),
    defineQuery({
      name: "workspace.task.due_request.list",
      summary: "Các yêu cầu dời hạn của một việc, mới nhất trước.",
      permission: READ,
      aiAllowed: true,
      input: z.object({ id: Id }),
      http: { method: "GET", path: "/workspace/tasks/:id/due-requests" },
      handler: async (ctx, i) => listDueRequests(ctx, i.id),
    }),

    defineCommand({
      name: "workspace.task.recurrence.set",
      summary: "Đặt, đổi hoặc bỏ quy tắc lặp của việc. `scope`: `following` (mọi lần sau) hoặc `this` (chỉ lần sinh kế tiếp).",
      description: "Việc kế tiếp sinh ngay khi việc hiện tại Xong hoặc Không làm. Việc lặp cần thời hạn; việc con không lặp. `recurrence: null` bỏ quy tắc (`this`: lần này là lần cuối).",
      permission: WRITE,
      aiAllowed: true,
      input: SetRecurrenceInput,
      output: z.object({ task: TaskOut, recurrence: RecurrenceOut.nullable() }),
      http: { method: "PUT", path: "/workspace/tasks/:id/recurrence" },
      handler: async (ctx, i) => {
        const r = await setRecurrence(ctx, i);
        return { task: taskOut(r.task), recurrence: r.recurrence };
      },
    }),
    defineCommand({
      name: "workspace.task.recurrence.skip",
      summary: "Bỏ qua lần lặp này: việc chuyển sang Huỷ (lý do \"Bỏ qua một lần\") và việc kế tiếp được sinh.",
      permission: WRITE,
      aiAllowed: true,
      input: z.object({ id: Id, version: z.coerce.number().int().min(1).optional() }),
      output: TaskOut,
      http: { method: "POST", path: "/workspace/tasks/:id/recurrence/skip" },
      handler: async (ctx, i) => taskOut(await changeStatus(ctx, { ...i, action: "skip" })),
    }),
    defineQuery({
      name: "workspace.task.recurrence.get",
      summary: "Quy tắc lặp của việc và lịch sử các lần (những lần người gọi thấy được).",
      permission: READ,
      aiAllowed: true,
      input: z.object({ id: Id }),
      http: { method: "GET", path: "/workspace/tasks/:id/recurrence" },
      handler: async (ctx, i) => chainOf(ctx, i.id),
    }),

    defineQuery({
      name: "workspace.quick.parse",
      summary: "Nhận diện một dòng nhập nhanh: ngày giờ, khoảng giờ, ước lượng, lặp, ưu tiên, #tag, @người, ~list, $deal; trả các trường và phần tên còn lại.",
      description:
        "Một bộ nhận diện cho mọi kênh. Mỗi loại chỉ nhận cụm đầu tiên. `@người` trùng nhiều người trả danh sách ứng viên, không tự chọn; `~` trả danh sách list khớp. Giờ Việt Nam. `keep_date_text`: giữ cụm ngày giờ trong tên.",
      permission: READ,
      aiAllowed: true,
      input: z.object({ text: z.string().max(1000), keep_date_text: z.enum(["true", "false"]).transform((x) => x === "true").optional(), now: z.iso.datetime({ offset: true }).optional() }),
      http: { method: "GET", path: "/workspace/quick-parse" },
      handler: async (ctx, i) => quickParse(ctx, i),
    }),

    defineCommand({
      name: "workspace.tag.create",
      summary: "Tạo tag chung của cây (Manager, Leader, Quản lý list) hoặc tag riêng của mình.",
      permission: WRITE,
      aiAllowed: true,
      input: CreateTagInput,
      output: TagOut,
      http: { method: "POST", path: "/workspace/tags", status: 201 },
      handler: async (ctx, i) => createTag(ctx, i),
    }),
    defineCommand({
      name: "workspace.tag.update",
      summary: "Đổi tên hoặc màu tag (tag chung: Manager, Leader, Quản lý list; tag riêng: chủ).",
      permission: WRITE,
      aiAllowed: true,
      input: UpdateTagInput,
      output: TagOut,
      http: { method: "PATCH", path: "/workspace/tags/:id" },
      handler: async (ctx, i) => updateTag(ctx, i),
    }),
    defineCommand({
      name: "workspace.tag.delete",
      summary: "Xoá tag, gỡ khỏi mọi việc. Tag đang dùng: lỗi conflict `tag_in_use` kèm số việc; gọi lại với `confirm: true`.",
      permission: WRITE,
      aiAllowed: true,
      input: z.object({ id: Id, confirm: z.boolean().optional() }),
      output: z.object({ id: Id, removed_from: z.number().int() }),
      http: { method: "DELETE", path: "/workspace/tags/:id" },
      handler: async (ctx, i) => deleteTag(ctx, i),
    }),
    defineQuery({
      name: "workspace.tag.list",
      summary: "Tag chung của cây và tag riêng của tôi (tìm không phân biệt dấu), kèm số việc đang dùng.",
      permission: READ,
      aiAllowed: true,
      input: z.object({ q: z.string().max(60).optional() }),
      http: { method: "GET", path: "/workspace/tags" },
      handler: async (ctx, i) => listTags(ctx, i),
    }),
    defineCommand({
      name: "workspace.task.tag.add",
      summary: "Gắn tag lên việc. Tag chung: người giao, người nhận, Quản lý list; tag riêng: ai thấy việc cũng gắn được, chỉ mình thấy.",
      permission: WRITE,
      aiAllowed: true,
      input: z.object({ id: Id, tag_id: Id }),
      output: z.object({ tags: z.array(TagOut) }),
      http: { method: "POST", path: "/workspace/tasks/:id/tags" },
      handler: async (ctx, i) => taskTagAdd(ctx, i),
    }),
    defineCommand({
      name: "workspace.task.tag.remove",
      summary: "Gỡ tag khỏi việc.",
      permission: WRITE,
      aiAllowed: true,
      input: z.object({ id: Id, tag_id: Id }),
      output: z.object({ tags: z.array(TagOut) }),
      http: { method: "DELETE", path: "/workspace/tasks/:id/tags/:tag_id" },
      handler: async (ctx, i) => taskTagRemove(ctx, i),
    }),

    defineCommand({
      name: "workspace.task.attachment.add",
      summary: "Đính kèm một file đã tải lên (file.upload.init + complete) vào vùng Mô tả hoặc Kết quả của việc. Tối đa 10 tệp mỗi vùng.",
      description: "File phải là của người gọi và đã tải xong; giới hạn dung lượng và hạn mức theo Module 0. Ai thấy việc thì tải được qua `workspace.task.attachment.url`.",
      permission: WRITE,
      aiAllowed: true,
      input: AddAttachmentInput,
      output: z.object({ attachments: z.array(z.unknown()) }),
      http: { method: "POST", path: "/workspace/tasks/:id/attachments" },
      handler: async (ctx, i) => addAttachment(ctx, cfg, i),
    }),
    defineCommand({
      name: "workspace.task.attachment.remove",
      summary: "Gỡ tệp khỏi việc (người đính kèm hoặc người giao). File vẫn của người tải lên.",
      permission: WRITE,
      aiAllowed: true,
      input: z.object({ id: Id, file_id: Id }),
      output: z.object({ attachments: z.array(z.unknown()) }),
      http: { method: "DELETE", path: "/workspace/tasks/:id/attachments/:file_id" },
      handler: async (ctx, i) => removeAttachment(ctx, i),
    }),
    defineQuery({
      name: "workspace.task.attachment.url",
      summary: "Link tải có hạn một tệp đính kèm (ai thấy việc thì tải được).",
      permission: READ,
      aiAllowed: true,
      audit: "always",
      input: z.object({ id: Id, file_id: Id }),
      http: { method: "GET", path: "/workspace/tasks/:id/attachments/:file_id/download-url" },
      handler: async (ctx, i) => attachmentUrl(ctx, cfg, storage, i),
    }),
  ];
}
