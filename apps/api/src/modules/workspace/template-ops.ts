import { z } from "zod";
import { defineCommand, defineQuery } from "../../core/registry";
import { FindDuplicateInput, findDuplicateTask } from "./dedupe";
import { ListOut } from "./lists";
import {
  ApplyTemplateInput, applyTemplateToRow, CreateListFromTemplateInput, createListFromTemplate, deleteTemplate, DuplicateListInput, duplicateList, getTemplate, listTemplates, SaveTemplateInput, saveTemplate,
  TemplateOut, TemplatePayload, UpdateTemplateInput, updateTemplate,
} from "./templates";

const Id = z.uuid();
const LREAD = "workspace:list:read" as const;
const LWRITE = "workspace:list:write" as const;
const WRITE = "workspace:task:write" as const;

/** Module 10 (Stage 10J): list templates, applying a template to a row or deal, duplicating a list. Design `module10-workspace.md` 2.7, 5.1. */
export const workspaceTemplateOperations = [
  defineQuery({
    name: "workspace.task.find_duplicate",
    summary: "Có việc mở nào do chính bạn tạo trong 24 giờ qua trùng tên (không phân biệt hoa thường, dấu), người nhận và ngày hạn không? Trả id việc cũ hoặc null.",
    description: "Dùng cho kênh AI (§tasks_save§) để không tạo trùng khi AI gọi lại cùng một nội dung. Chỉ xem việc bạn có quyền thấy.",
    permission: "workspace:task:read",
    aiAllowed: true,
    input: FindDuplicateInput,
    output: z.object({ duplicate_of: Id.nullable() }),
    http: { method: "GET", path: "/workspace/task-duplicates" },
    handler: async (ctx, i) => findDuplicateTask(ctx, i),
  }),
  defineCommand({
    name: "workspace.template.save",
    summary: "Lưu một list thành mẫu: nhóm, trường tuỳ chỉnh, cài đặt duyệt, ma trận, người duyệt mặc định theo vai trò và các việc mẫu (hạn tương đối, người nhận theo vai trò).",
    description:
      "Cần quyền Quản lý list của list nguồn. `scope` `mine` (chỉ mình) hoặc `tree` (mẫu chung của cây, chỉ Manager và Leader). Hạn lưu thành số ngày so với ngày sớm nhất của list (ngày 0). Việc của chính người lưu thành 'Người áp mẫu'; người khác để trống. Bỏ việc Huỷ, Không làm, Họp, bình luận và giá trị trường. Tối đa 200 việc.",
    permission: LWRITE,
    aiAllowed: true,
    input: SaveTemplateInput,
    output: TemplateOut,
    http: { method: "POST", path: "/workspace/templates", status: 201 },
    handler: async (ctx, i) => saveTemplate(ctx, i),
  }),
  defineQuery({
    name: "workspace.template.list",
    summary: "Mẫu của tôi và mẫu chung của cây.",
    permission: LREAD,
    aiAllowed: true,
    input: z.object({}),
    output: z.object({ items: z.array(TemplateOut) }),
    http: { method: "GET", path: "/workspace/templates" },
    handler: async (ctx) => listTemplates(ctx),
  }),
  defineQuery({
    name: "workspace.template.get",
    summary: "Một mẫu kèm toàn bộ nội dung (nhóm, trường, ma trận, việc mẫu).",
    permission: LREAD,
    aiAllowed: true,
    input: z.object({ id: Id }),
    output: TemplateOut.extend({ payload: TemplatePayload }),
    http: { method: "GET", path: "/workspace/templates/:id" },
    handler: async (ctx, i) => getTemplate(ctx, i.id),
  }),
  defineCommand({
    name: "workspace.template.update",
    summary: "Sửa tên mẫu hoặc danh sách việc mẫu (hạn tương đối `due_offset`, người nhận `assignee` applier | leading, việc con).",
    description: "Người tạo mẫu; với mẫu chung thì Manager của cây. Hạn việc con không sau hạn việc cha.",
    permission: LWRITE,
    aiAllowed: true,
    input: UpdateTemplateInput,
    output: TemplateOut,
    http: { method: "PUT", path: "/workspace/templates/:id" },
    handler: async (ctx, i) => updateTemplate(ctx, i),
  }),
  defineCommand({
    name: "workspace.template.delete",
    summary: "Xoá một mẫu (list và việc đã tạo từ mẫu không bị ảnh hưởng).",
    permission: LWRITE,
    aiAllowed: true,
    input: z.object({ id: Id }),
    output: z.object({ id: Id }),
    http: { method: "DELETE", path: "/workspace/templates/:id" },
    handler: async (ctx, i) => deleteTemplate(ctx, i.id),
  }),
  defineCommand({
    name: "workspace.template.create_list",
    summary: "Tạo list mới từ một mẫu: chọn ngày 0 và đội ngũ.",
    description: "Người gọi thành Quản lý list. Hạn = ngày 0 + số ngày của mẫu (mặc định hôm nay). Người duyệt mặc định theo vai trò (người áp mẫu, Leader của họ, Manager của cây). Người trong `members` ngoài phạm vi của bạn được trả ở `skipped_members`. Dùng Idempotency-Key để gọi lại không tạo trùng.",
    permission: LWRITE,
    aiAllowed: true,
    input: CreateListFromTemplateInput,
    output: z.object({ list: ListOut, tasks_created: z.number().int(), skipped_members: z.array(Id) }),
    http: { method: "POST", path: "/workspace/templates/:id/lists", status: 201 },
    handler: async (ctx, i) => createListFromTemplate(ctx, i),
  }),
  defineCommand({
    name: "workspace.template.apply_row",
    summary: "Áp một mẫu vào một dòng Datahub hoặc một deal: tạo các việc mẫu gắn dòng đó (không tạo list).",
    description:
      "Người nhận 'Leading của deal' lấy theo cột người tham gia của deal; dòng không phải deal, deal chưa có Leading hoặc Leading ngoài phạm vi của bạn thì để trống (việc vào Inbox của bạn, `leading_id` trả null). Hạn = ngày 0 + số ngày của mẫu. Tối đa 200 việc. Dùng Idempotency-Key để gọi lại không tạo trùng.",
    permission: WRITE,
    aiAllowed: true,
    input: ApplyTemplateInput,
    output: z.object({
      tasks: z.array(z.object({ id: Id, name: z.string(), assignee_id: Id.nullable(), due_date: z.string().nullable(), parent_id: Id.nullable() })),
      leading_id: Id.nullable(),
      leading_found: z.boolean(),
    }),
    http: { method: "POST", path: "/workspace/templates/:id/apply", status: 201 },
    handler: async (ctx, i) => applyTemplateToRow(ctx, i),
  }),
  defineCommand({
    name: "workspace.list.duplicate",
    summary: "Nhân bản một list: cài đặt, nhóm, trường, ma trận, đội ngũ; tuỳ chọn kèm việc đang mở (việc đã xong không kèm).",
    description: "Cần quyền Quản lý list của list nguồn. Việc mở chép thành Cần làm, giữ người nhận (nếu còn trong phạm vi của bạn) và hạn; người gọi là người giao. Người trong đội ngũ ngoài phạm vi của bạn được trả ở `skipped_members`.",
    permission: LWRITE,
    aiAllowed: true,
    input: DuplicateListInput,
    output: z.object({ list: ListOut, tasks_created: z.number().int(), skipped_members: z.array(Id) }),
    http: { method: "POST", path: "/workspace/lists/:id/duplicate", status: 201 },
    handler: async (ctx, i) => duplicateList(ctx, i),
  }),
];
