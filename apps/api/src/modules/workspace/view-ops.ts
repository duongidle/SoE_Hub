import { z } from "zod";
import { FilterSchema, jsonParam, listParamsShape } from "@soe/shared";
import { defineCommand, defineQuery } from "../../core/registry";
import { BulkInput, BulkOut, bulkUpdate } from "./bulk";
import { addDep, DepInput, DepOut, DepRemoveInput, removeDep } from "./deps";
import { myMatrix } from "./queries";
import { viewerOf } from "./visibility";
import { clearMatrixCell, GanttOut, listGantt, listMatrix, MatrixOut, MatrixSetInput, MyMatrixOut, setMatrixCell, ViewInput } from "./views";

const Id = z.uuid();
const LREAD = "workspace:list:read" as const;
const WRITE = "workspace:task:write" as const;

/** Module 10 (Stage 10K-A): data of the Gantt (with dependencies), the Eisenhower matrix, and the change of many tasks at once. Design `module10-workspace.md` 9.2, 9.4, 12.1. */
export const workspaceViewOperations = [
  defineCommand({
    name: "workspace.task.dep.add",
    summary: "Nối phụ thuộc giữa hai việc, hoặc đổi kiểu của cặp đã nối: `fs` kết thúc-trước-bắt-đầu (mặc định cho cặp mới), `ss` bắt đầu-bắt đầu, `ff` kết thúc-kết thúc.",
    description:
      "Cần sửa được cả hai việc (Quản lý list sửa mọi việc của list). Hai việc cùng list hoặc cùng dòng gắn. Cấm vòng (`dep_cycle`), việc không phụ thuộc chính nó (`dep_self`), tối đa 50 phụ thuộc mỗi phía. Mỗi cặp một kiểu: nối lại cặp đã nối với `kind` khác thì đổi kiểu; cùng kiểu hoặc bỏ trống `kind` thì giữ nguyên (cặp mới bỏ trống `kind` là `fs`). Kết quả kèm `warning` khi ngày lệch kiểu (không chặn): `starts_before_predecessor_ends` (fs: việc sau bắt đầu trước khi việc trước kết thúc), `starts_before_predecessor_starts` (ss: việc sau bắt đầu trước việc trước), `ends_before_predecessor_ends` (ff: việc sau kết thúc trước việc trước). Bắt đầu = Lịch làm, hoặc ngày tạo; kết thúc = Lịch làm cuối, hoặc thời hạn; việc không có kết thúc thì không cảnh báo theo kết thúc. `predecessor_at`, `successor_at` là hai mốc được so.",
    permission: WRITE,
    aiAllowed: true,
    input: DepInput,
    output: DepOut,
    http: { method: "POST", path: "/workspace/task-deps", status: 201 },
    handler: async (ctx, i) => addDep(ctx, i),
  }),
  defineCommand({
    name: "workspace.task.dep.remove",
    summary: "Bỏ một phụ thuộc giữa hai việc (cần sửa được cả hai việc).",
    permission: WRITE,
    aiAllowed: true,
    input: DepRemoveInput,
    output: z.object({ before_id: Id, after_id: Id }),
    http: { method: "DELETE", path: "/workspace/task-deps/:before_id/:after_id" },
    handler: async (ctx, i) => removeDep(ctx, i),
  }),
  defineQuery({
    name: "workspace.list.gantt",
    summary: "Dữ liệu Gantt của một list: việc (thanh = Lịch làm, hoặc từ ngày tạo tới thời hạn), nhóm kèm thanh tổng hợp và thời hạn nhóm, phụ thuộc kèm kiểu (fs, ss, ff) và cảnh báo.",
    description: "Chỉ việc người gọi thấy được; phụ thuộc chỉ hiện khi cả hai đầu nằm trong kết quả. `status`: open (mặc định), closed hoặc all. Tối đa 2.000 việc (`truncated`).",
    permission: LREAD,
    aiAllowed: true,
    input: ViewInput,
    output: GanttOut,
    http: { method: "GET", path: "/workspace/lists/:id/gantt" },
    handler: async (ctx, i) => listGantt(ctx, i),
  }),
  defineQuery({
    name: "workspace.list.matrix",
    summary: "Ma trận Eisenhower của một list: ô của từng việc. Quan trọng = ưu tiên Cao; Gấp = hạn trong 2 ngày (kể cả quá hạn), trừ khi người gọi đã xếp riêng.",
    description: "Ô `q1` quan trọng và gấp, `q2` quan trọng, `q3` gấp, `q4` còn lại. `overridden`: ô Gấp do chính người gọi xếp (`workspace.task.matrix.set`). `status`: open (mặc định), closed hoặc all.",
    permission: LREAD,
    aiAllowed: true,
    input: ViewInput,
    output: MatrixOut,
    http: { method: "GET", path: "/workspace/lists/:id/matrix" },
    handler: async (ctx, i) => listMatrix(ctx, i),
  }),
  defineQuery({
    name: "workspace.task.my_matrix",
    summary: "Ma trận Eisenhower của Việc của tôi: việc tôi nhận từ mọi list, Inbox và việc không list, cùng việc chờ tôi duyệt, mỗi việc kèm tên list.",
    description: "Cùng tập việc và cùng bộ lọc với màn Việc của tôi (`workspace.task.list` với assignee_id là tôi): `status` (open mặc định, closed, all), `filter`, `adv`, `adv_expr`, `saved_filter_id`. Ô q1 đến q4 như `workspace.list.matrix`; `can_priority` cho biết tôi có đổi được ưu tiên của việc (kéo qua trục Quan trọng) hay không; `list_name` null khi việc không có list hoặc tôi không biết tên list đó.",
    permission: "workspace:task:read",
    aiAllowed: true,
    input: z.object({
      status: z.enum(["open", "closed", "all"]).default("open"),
      filter: listParamsShape.filter,
      adv: jsonParam(FilterSchema),
      adv_expr: z.string().max(2000).optional(),
      saved_filter_id: Id.optional(),
    }),
    output: MyMatrixOut,
    http: { method: "GET", path: "/workspace/my/matrix" },
    handler: async (ctx, i) => myMatrix(ctx, i, await viewerOf(ctx)),
  }),
  defineCommand({
    name: "workspace.task.matrix.set",
    summary: "Xếp riêng một việc vào ô Gấp hoặc không Gấp của ma trận (chỉ mình tôi thấy, không đổi thời hạn).",
    description: "Dành cho người không được đổi thời hạn (người nhận). Người giao kéo theo trục Gấp thì đổi thời hạn bằng `workspace.task.update`.",
    permission: WRITE,
    aiAllowed: false,
    input: MatrixSetInput,
    output: z.object({ id: Id, urgent: z.boolean() }),
    http: { method: "PUT", path: "/workspace/tasks/:id/matrix" },
    handler: async (ctx, i) => setMatrixCell(ctx, i),
  }),
  defineCommand({
    name: "workspace.task.matrix.clear",
    summary: "Bỏ ô xếp riêng của tôi: ô Gấp theo thời hạn trở lại.",
    permission: WRITE,
    aiAllowed: false,
    input: z.object({ id: Id }),
    output: z.object({ id: Id }),
    http: { method: "DELETE", path: "/workspace/tasks/:id/matrix" },
    handler: async (ctx, i) => clearMatrixCell(ctx, i),
  }),
  defineCommand({
    name: "workspace.task.bulk_update",
    summary: "Sửa cùng một thay đổi cho nhiều việc (tối đa 200): ưu tiên, hạn, Lịch làm, người nhận, nhóm, list, giờ dự kiến, giá trị trường tuỳ chỉnh, gắn/gỡ tag, đổi trạng thái (kể cả huỷ kèm lý do).",
    description:
      "Từng việc đi qua đúng luật của `workspace.task.update` và `workspace.task.fields.set` (quyền riêng, kiểm riêng, lịch sử riêng). Việc lỗi không chặn việc khác: kết quả báo ok hoặc lỗi cho từng việc. Cần ít nhất một thay đổi (`changes`, `field_values`, `add_tag_ids`, `remove_tag_ids`, `status`). Trạng thái đổi sau cùng và theo luật của từng việc (ai được đổi, việc con còn mở, chuỗi duyệt): `done` của việc cần duyệt thành Chờ duyệt; `cancelled` cần `reason`.",
    permission: WRITE,
    aiAllowed: true,
    input: BulkInput,
    output: BulkOut,
    http: { method: "POST", path: "/workspace/tasks/bulk-update" },
    handler: async (ctx, i) => bulkUpdate(ctx, i),
  }),
];
