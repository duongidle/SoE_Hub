import { z } from "zod";
import { AppError, FilterSchema, jsonParam, type FilterNode } from "@soe/shared";
import { defineCommand, defineQuery } from "../../core/registry";
import { ExprError, parseExpr } from "./filter-expr";
import { ADV_FIELDS, advFromInput, exprAppError, formatAdv, prepareAdv } from "./filters";
import { totalTasks, TotalColumn, TotalsOut } from "./queries";
import { CreateViewInput, createView, deleteView, listViews, reorderViews, SavedViewOut, UpdateViewInput, updateView } from "./saved-views";
import { SearchInput, SearchOut, searchWorkhub } from "./search";
import { DateStr, STATUSES } from "./tasks";
import { viewerOf } from "./visibility";

const Id = z.uuid();
const READ = "workspace:task:read" as const;
const WRITE = "workspace:task:write" as const;

/** Module 10 (Stage 10L-A): the advanced filter and its expression mode, saved views, totals of the Table, the Workhub source of Ctrl+K. Design `module10-workspace.md` 9.2, 9.5, 9.7. */
const AdvParams = {
  adv: jsonParam(FilterSchema).describe("Bộ lọc nâng cao dạng cây: điều kiện {field, op, value} hoặc {and:[...]}/{or:[...]}; trong nhóm chỉ lồng thêm MỘT cấp nhóm."),
  adv_expr: z.string().max(2000).optional().describe("Bộ lọc nâng cao viết bằng biểu thức, ví dụ: ưu tiên = Cao AND (tag ~ khách/ngân-hàng OR hạn < 7d)."),
  saved_filter_id: Id.optional().describe("Mã một view đã lưu của tôi: dùng bộ lọc của nó."),
};

const ParseOut = z.object({
  ok: z.boolean(),
  filter: z.unknown().optional().describe("Bộ lọc dạng cây đã chuẩn hoá (tên đã đổi thành mã)."),
  conditions: z.number().int().optional(),
  error: z.object({ message: z.string(), pos: z.number().int().nullable(), len: z.number().int().nullable() }).optional().describe("pos, len: vị trí (số ký tự) của chỗ sai trong biểu thức."),
});

async function parseCall(ctx: Parameters<typeof prepareAdv>[0], expr: string): Promise<z.infer<typeof ParseOut>> {
  const v = await viewerOf(ctx);
  if (!v.member) throw new AppError("forbidden", "Bạn không dùng được Workhub.");
  try {
    const { tree, positions } = parseExpr(expr);
    const p = await prepareAdv(ctx, v, tree, { positions });
    return { ok: true, filter: p.tree, conditions: p.conditions };
  } catch (e) {
    if (e instanceof ExprError) return { ok: false, error: { message: e.message, pos: e.pos, len: e.len } };
    if (e instanceof AppError && e.code === "invalid_filter") {
      const d = (e.details ?? {}) as { pos?: number; len?: number };
      return { ok: false, error: { message: e.message, pos: d.pos ?? null, len: d.len ?? null } };
    }
    throw e;
  }
}

export const workspaceFilterOperations = [
  defineQuery({
    name: "workspace.filter.parse",
    summary: "Đọc biểu thức lọc thành bộ lọc dạng cây (cùng cấu trúc với trình soạn). Sai cú pháp: ok=false kèm vị trí (pos, len).",
    description:
      "Cú pháp: `<cột> <phép> <giá trị>` nối bằng AND / OR (VÀ / HOẶC) và ngoặc (một cấp nhóm). Phép: = != < <= > >= ~ (chứa; với tag/list/người: là hoặc thuộc), !~, in (a, b), between a AND b, trống, không trống; cột có/không (inbox, lặp, có lịch làm) viết một mình. " +
      "Cột: tên, loại, ưu tiên, trạng thái, hạn, lịch làm, người nhận, người giao, người duyệt, người theo dõi, giờ dự kiến (cũng nhận ước lượng), list, nhóm, deal, nguồn, trạng thái list, thư mục, tag, [Tên trường tuỳ chỉnh]. Ngày: 2026-12-31, 31/12, hôm nay, mai, qua, 7d, -3d, 2w. Người: tên hoặc tôi. Tag cha gồm cả tag con. Tên tìm không phân biệt dấu.",
    permission: READ,
    aiAllowed: true,
    input: z.object({ expr: z.string().max(2000) }),
    output: ParseOut,
    http: { method: "GET", path: "/workspace/filters/parse" },
    handler: async (ctx, i) => parseCall(ctx, i.expr),
  }),
  defineQuery({
    name: "workspace.filter.format",
    summary: "Viết bộ lọc dạng cây thành biểu thức (để chuyển sang chế độ gõ biểu thức).",
    description: "Tên người, list, nhóm, thư mục, tag, trường tuỳ chỉnh chỉ hiện với cái người gọi thấy được; còn lại giữ mã.",
    permission: READ,
    aiAllowed: true,
    input: z.object({ filter: jsonParam(FilterSchema) }),
    output: z.object({ expr: z.string() }),
    http: { method: "GET", path: "/workspace/filters/format" },
    handler: async (ctx, i) => {
      const v = await viewerOf(ctx);
      if (!v.member) throw new AppError("forbidden", "Bạn không dùng được Workhub.");
      if (!i.filter) throw new AppError("validation_error", "Cần filter.", { reason: "filter_required" });
      return { expr: await formatAdv(ctx, v, i.filter as FilterNode) };
    },
  }),
  defineQuery({
    name: "workspace.filter.count",
    summary: "Đếm số việc khớp một bộ lọc nâng cao (xem trước), chỉ tính việc người gọi thấy được.",
    description: "Dùng `adv` (cây), `adv_expr` (biểu thức) hoặc `saved_filter_id`. `list_id` thu hẹp trong một list; `status` mặc định `open`. Sai cú pháp: lỗi invalid_filter kèm pos, len.",
    permission: READ,
    aiAllowed: true,
    input: z.object({ ...AdvParams, list_id: Id.optional(), status: z.enum([...STATUSES, "open", "closed", "all"]).default("open") }),
    output: z.object({ count: z.number().int() }),
    http: { method: "GET", path: "/workspace/filters/count" },
    handler: async (ctx, i) => {
      const v = await viewerOf(ctx);
      return { count: (await totalTasks(ctx, { ...i, columns: [] }, v)).count };
    },
  }),
  defineQuery({
    name: "workspace.task.totals",
    summary: "Tổng (cộng, trung bình, nhỏ nhất, lớn nhất, đếm) của cột số trên đúng tập việc mà danh sách cùng bộ lọc trả về.",
    description: "Nhận cùng bộ lọc với `workspace.task.list` (filter, adv, adv_expr, saved_filter_id, list_id, status...). `columns`: [{field, agg}]; field là estimate_min, due_change_count, child_total, child_done hoặc cf_<mã> của trường tuỳ chỉnh kiểu số; agg: sum (mặc định), avg, min, max, count. Một nơi tính: bảng chỉ hiện kết quả này.",
    permission: READ,
    aiAllowed: true,
    input: z.object({
      filter: jsonParam(FilterSchema),
      ...AdvParams,
      assignee_id: Id.optional(),
      assigner_id: Id.optional(),
      list_id: Id.optional(),
      parent_id: Id.optional(),
      kind: z.enum(["task", "meeting"]).optional(),
      status: z.enum([...STATUSES, "open", "closed", "all"]).default("open"),
      in_inbox: z.coerce.boolean().optional(),
      approver_id: Id.optional(),
      tag_id: Id.optional(),
      due_from: DateStr.optional(),
      due_to: DateStr.optional(),
      columns: jsonParam(z.array(TotalColumn).min(1).max(20)),
    }),
    output: TotalsOut,
    http: { method: "GET", path: "/workspace/tasks/totals" },
    handler: async (ctx, i) => totalTasks(ctx, { ...i, columns: i.columns ?? [] }, await viewerOf(ctx)),
  }),

  defineQuery({
    name: "workspace.view.list",
    summary: "View đã lưu của tôi (riêng từng người): của cả Workhub và của list (nếu cho list_id, hoặc mọi list còn mở được), theo thứ tự đã sắp.",
    description: "`view_type` null là bộ lọc đã lưu (dùng ở mọi dạng xem, hiện ở thanh danh mục như list thông minh). Dùng `filter` của view qua `saved_filter_id` ở `workspace.task.list`.",
    permission: READ,
    aiAllowed: true,
    input: z.object({ list_id: Id.optional() }),
    output: z.object({ items: z.array(SavedViewOut) }),
    http: { method: "GET", path: "/workspace/views" },
    handler: async (ctx, i) => listViews(ctx, i),
  }),
  defineCommand({
    name: "workspace.view.create",
    summary: "Lưu một view hoặc một bộ lọc: tên, phạm vi (list hoặc cả Workhub), dạng xem, bộ lọc, nhóm, sắp xếp, cột (Bảng).",
    description: "`scope` list cần `list_id` (list người gọi mở được). `view_type` bỏ trống: bộ lọc đã lưu. Bộ lọc kiểm và lưu dạng đã chuẩn hoá (tên thành mã); ngày tương đối (7d) giữ nguyên. Tối đa 100 view, tên không trùng trong cùng phạm vi.",
    permission: WRITE,
    aiAllowed: false,
    input: CreateViewInput,
    output: SavedViewOut,
    http: { method: "POST", path: "/workspace/views", status: 201 },
    handler: async (ctx, i) => createView(ctx, i),
  }),
  defineCommand({
    name: "workspace.view.update",
    summary: "Sửa view đã lưu: tên, dạng xem, bộ lọc (filter hoặc filter_expr, null = bỏ), nhóm, sắp xếp, cột.",
    permission: WRITE,
    aiAllowed: false,
    input: UpdateViewInput,
    output: SavedViewOut,
    http: { method: "PATCH", path: "/workspace/views/:id" },
    handler: async (ctx, i) => updateView(ctx, i),
  }),
  defineCommand({
    name: "workspace.view.delete",
    summary: "Xoá một view đã lưu của tôi.",
    permission: WRITE,
    aiAllowed: false,
    input: z.object({ id: Id }),
    output: z.object({ id: Id }),
    http: { method: "DELETE", path: "/workspace/views/:id" },
    handler: async (ctx, i) => deleteView(ctx, i),
  }),
  defineCommand({
    name: "workspace.view.reorder",
    summary: "Sắp lại thứ tự các view đã lưu của tôi (danh sách mã theo thứ tự mới).",
    permission: WRITE,
    aiAllowed: false,
    input: z.object({ ids: z.array(Id).min(1).max(100) }),
    output: z.object({ ids: z.array(Id) }),
    http: { method: "PUT", path: "/workspace/views/order" },
    handler: async (ctx, i) => reorderViews(ctx, i),
  }),
  defineQuery({
    name: "workspace.search",
    summary: "Tìm cho Ctrl+K: list, thư mục, việc, tag và view đã lưu khớp một đoạn chữ (không phân biệt dấu), chỉ cái người gọi thấy được.",
    description: "`groups` chọn nhóm (lists, folders, tasks, tags, views), `limit` số kết quả mỗi nhóm (mặc định 6), `status` của việc (mặc định open).",
    permission: READ,
    aiAllowed: true,
    input: SearchInput,
    output: SearchOut,
    http: { method: "GET", path: "/workspace/search" },
    handler: async (ctx, i) => searchWorkhub(ctx, i),
  }),
];

export { ADV_FIELDS, advFromInput, exprAppError };
