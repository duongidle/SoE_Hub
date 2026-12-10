import { z } from "zod";
import { defineCommand, defineQuery } from "../../core/registry";
import {
  CreateFieldInput, createField, FieldGroupsInput, fieldGroups, fieldOut, FieldValuesInput, fieldValues, FieldOut, FieldValueOut, fieldsOfTask, HideFieldInput, hideField, ListFieldsInput, listFields, ReorderFieldsInput, reorderFields,
  setTaskFields, UpdateFieldInput, updateField,
} from "./fields";
import { loadTask, rightsOf } from "./tasks";
import { viewerOf } from "./visibility";

const Id = z.uuid();
const LREAD = "workspace:list:read" as const;
const LWRITE = "workspace:list:write" as const;
const READ = "workspace:task:read" as const;
const WRITE = "workspace:task:write" as const;

/** Module 10 (Stage 10H): custom fields in three regions. Design `module10-workspace.md` 3.3. */
export const workspaceFieldOperations = [
  defineQuery({
    name: "workspace.field.list",
    summary: "Các trường tuỳ chỉnh của một list, hoặc bộ trường mặc định của cây (bỏ trống `list_id`). Chia ba vùng: Mô tả, Kết quả, Duyệt.",
    description: "Trường ẩn chỉ hiện khi `include_hidden`. Kiểu trường là kiểu cột của Module 2 (`type`, `config`). Việc không thuộc list nào dùng bộ mặc định của cây.",
    permission: LREAD,
    aiAllowed: true,
    input: ListFieldsInput,
    output: z.object({ list_id: Id.nullable(), items: z.array(FieldOut) }),
    http: { method: "GET", path: "/workspace/fields" },
    handler: async (ctx, i) => listFields(ctx, i),
  }),
  defineCommand({
    name: "workspace.field.create",
    summary: "Thêm một trường tuỳ chỉnh (Quản lý list cho list của mình; Manager cho bộ mặc định của cây).",
    description:
      "Vùng `description` (người giao điền), `result` (người nhận, người theo dõi; trường bắt buộc chặn Báo xong), `review` (người duyệt hiện tại; trường bắt buộc chặn Duyệt và Trả lại). Kiểu: nhóm Cơ bản, Lựa chọn, Liên hệ, File của Module 2; không dùng Liên kết dòng, Lookup, Rollup, Công thức. Tên không trùng trong bộ (không phân biệt hoa thường, dấu). Giá trị mặc định áp cho việc tạo sau đó (không cho người, file). Tối đa 50 trường mỗi bộ.",
    permission: LWRITE,
    aiAllowed: true,
    input: CreateFieldInput,
    output: FieldOut,
    http: { method: "POST", path: "/workspace/fields", status: 201 },
    handler: async (ctx, i) => fieldOut(await createField(ctx, i)),
  }),
  defineCommand({
    name: "workspace.field.update",
    summary: "Sửa trường: tên, gợi ý, bắt buộc, giá trị mặc định, cấu hình (lựa chọn). Vùng và kiểu không đổi.",
    description: "Không sửa giá trị đã có trên các việc, kể cả việc đã Xong. Gửi lại lựa chọn kèm `id` để giữ giá trị cũ của chúng.",
    permission: LWRITE,
    aiAllowed: true,
    input: UpdateFieldInput,
    output: FieldOut,
    http: { method: "PATCH", path: "/workspace/fields/:id" },
    handler: async (ctx, i) => fieldOut(await updateField(ctx, i)),
  }),
  defineCommand({
    name: "workspace.field.reorder",
    summary: "Sắp thứ tự các trường đang hiện của một bộ (gửi đủ mọi mã trường theo thứ tự mới).",
    permission: LWRITE,
    aiAllowed: true,
    input: ReorderFieldsInput,
    output: z.object({ ids: z.array(Id) }),
    http: { method: "PUT", path: "/workspace/fields/order" },
    handler: async (ctx, i) => reorderFields(ctx, i),
  }),
  defineCommand({
    name: "workspace.field.hide",
    summary: "Ẩn hoặc hiện lại một trường. \"Xoá\" trường chỉ là ẩn: giá trị cũ vẫn giữ, trường ẩn không còn chặn bước nào.",
    permission: LWRITE,
    aiAllowed: true,
    input: HideFieldInput,
    output: FieldOut,
    http: { method: "PUT", path: "/workspace/fields/:id/hidden" },
    handler: async (ctx, i) => fieldOut(await hideField(ctx, i)),
  }),
  defineCommand({
    name: "workspace.task.fields.set",
    summary: "Điền giá trị các trường tuỳ chỉnh của một việc theo vùng: Mô tả (người giao), Kết quả (người nhận, người theo dõi), Duyệt (người duyệt hiện tại).",
    description:
      "`values`: mã trường hoặc tên trường -> giá trị (null hoặc rỗng là xoá). Giá trị được kiểm bằng đúng kiểu cột của Module 2. Mọi giá trị hợp lệ mới lưu (một giá trị sai thì không lưu gì). Trường vùng Duyệt ghi vào lượt duyệt hiện tại. Trường bắt buộc chặn Báo xong (Kết quả) và Duyệt, Trả lại (Duyệt): các lệnh đó cũng nhận `fields` để điền ngay lúc bấm.",
    permission: WRITE,
    aiAllowed: true,
    input: z.object({ id: Id, values: z.record(z.string(), z.unknown()) }),
    output: z.object({ changed: z.array(z.string()), fields: z.array(FieldValueOut) }),
    http: { method: "PUT", path: "/workspace/tasks/:id/fields" },
    handler: async (ctx, i) => {
      const v = await viewerOf(ctx);
      const t = await loadTask(ctx, v, i.id);
      const r = await rightsOf(ctx, v, t);
      const changes = await setTaskFields(ctx, v, t, r, i.values);
      return { changed: changes.map((c) => c.field), fields: await fieldsOfTask(ctx, v, t, r) };
    },
  }),
  defineQuery({
    name: "workspace.task.field_groups",
    summary: "Đếm việc theo giá trị của một trường (cột Kanban theo trường chọn): chỉ việc người gọi thấy được, lọc theo list, trạng thái, người nhận.",
    description: "Việc chưa có giá trị ở nhóm `value: null`. Trường nhiều lựa chọn đếm việc ở từng lựa chọn của nó. Lấy việc của một nhóm bằng `workspace.task.list` với bộ lọc `cf_<mã trường không gạch ngang>`.",
    permission: READ,
    aiAllowed: true,
    input: FieldGroupsInput,
    output: z.object({ field_id: Id, groups: z.array(z.object({ value: z.unknown(), label: z.unknown(), count: z.number().int() })) }),
    http: { method: "GET", path: "/workspace/field-groups" },
    handler: async (ctx, i) => fieldGroups(ctx, i),
  }),
  defineQuery({
    name: "workspace.field.values",
    summary: "Giá trị của một trường trên từng việc người gọi thấy được (lọc theo list, trạng thái): dùng để nhóm, lọc, sắp một list theo trường.",
    description: "Việc chưa có giá trị không có trong kết quả. Giá trị ở dạng lưu (chọn một = id lựa chọn, nhiều = mảng id, người = uuid, file = mảng id file). Tối đa 5000 việc; quá thì `truncated: true`.",
    permission: READ,
    aiAllowed: true,
    input: FieldValuesInput,
    output: z.object({ field_id: Id, items: z.array(z.object({ task_id: Id, value: z.unknown() })), truncated: z.boolean() }),
    http: { method: "GET", path: "/workspace/field-values" },
    handler: async (ctx, i) => fieldValues(ctx, i),
  }),
];
