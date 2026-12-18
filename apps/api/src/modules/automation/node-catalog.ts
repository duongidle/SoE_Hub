import { z } from "zod";
import { isTriggerType, NODE_TYPES, SHEET_CELL_KINDS, type EdgeHandle, type NodeType } from "@soe/shared";

/**
 * The catalog of automation nodes (design module13 5-6): for each type its group, Vietnamese name, the schema of its configuration, the branches
 * it has and the shape of its output. 13A-1 declares and validates; running a node is the work of the runner (13A-2/13B).
 * The web builder reads this through `automation.node_catalog.list` (configuration as JSON Schema), so a new node type needs no web table.
 */
export const NODE_GROUPS = ["trigger", "logic", "data", "deal", "workhub", "notify", "operation", "external", "code"] as const;
export type NodeGroup = (typeof NODE_GROUPS)[number];
/** The group names people read (design module13-giao-dien 1): the web shows these as they are. */
export const NODE_GROUP_LABELS: Record<NodeGroup, string> = {
  trigger: "Kích hoạt",
  logic: "Điều kiện và lặp",
  data: "Dữ liệu",
  deal: "Quản lý Deal",
  workhub: "Workhub",
  notify: "Thông báo",
  operation: "Thao tác khác",
  external: "Bên ngoài",
  code: "Mã JavaScript",
};

/** The app a trigger belongs to in the trigger picker (design module13 16.1): the server says it, the web only reads. A new app (Game...) is a new entry here and new nodes. */
export const TRIGGER_APPS = [
  { key: "datahub", label: "Datahub" },
  { key: "google_sheet", label: "Google Sheet" },
  { key: "deal", label: "Quản lý Deal" },
  { key: "workhub", label: "Workhub" },
  { key: "form", label: "Form" },
  { key: "other", label: "Khác" },
] as const;
export type AppKey = (typeof TRIGGER_APPS)[number]["key"];
export const appLabel = (key: AppKey | null): string | null => TRIGGER_APPS.find((a) => a.key === key)?.label ?? null;

export type OutputType = "text" | "number" | "boolean" | "date" | "datetime" | "json" | "list" | "person";
/** One field of what a step returns, for the variable picker. `dynamic`: the fields depend on a choice made in the config (the columns of a table, the output of an operation) and are fetched from the server. */
export interface OutputField {
  path: string;
  label: string;
  type: OutputType;
  children?: OutputField[];
  dynamic?: { kind: "table_columns"; table_id: string | null } | { kind: "sheet_columns"; source_id: string | null; sheet_id: number | null } | { kind: "operation_output"; operation: string | null } | { kind: "json_sample"; sample: unknown };
}

export interface NodeTypeDef {
  type: NodeType;
  group: NodeGroup;
  /** Every trigger has an app (the trigger picker goes app → event); a step has none unless it belongs to one (the Google Sheet steps). */
  app: AppKey | null;
  label: string;
  description: string;
  config: z.ZodType;
  /** Branches that leave the node. Empty = one plain next step. */
  handles: EdgeHandle[];
  /** "Khi lỗi" applies (every step; a trigger has none). */
  onError: boolean;
  /** "Thử lại" is allowed: reading steps, HTTP and JS. A writing step only retries with an idempotency key (module13 6.7). */
  retryable: boolean;
  outputSchema(config: Record<string, unknown>): OutputField[];
}

// ---- shared pieces of configuration ------------------------------------------------------------------------------------------------

export const MSG_BLANK = "Chưa điền";
export const MSG_PICK = "Chưa chọn";
const Id = z.uuid(MSG_PICK);
const Text = z.string().trim().min(1, MSG_BLANK);
const Var = z.string().trim().min(1, MSG_BLANK);
/** A cell: a fixed value (text may hold variables) or a formula. */
export const ValueSpecSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("fixed"), value: z.unknown() }),
  z.object({ mode: z.literal("formula"), formula: Text }),
]);
export const ConditionOpSchema = z.enum(["eq", "neq", "gt", "gte", "lt", "lte", "contains", "not_contains", "starts_with", "ends_with", "empty", "not_empty", "in"]);
export const ConditionSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("rules"),
    match: z.enum(["all", "any"]).default("all"),
    rules: z.array(z.object({ left: Var, op: ConditionOpSchema, right: z.string().optional() })).min(1, "Chưa có điều kiện nào."),
  }),
  z.object({ mode: z.literal("formula"), formula: Text }),
]);
const Values = z.record(z.string().min(1), ValueSpecSchema).refine((v) => Object.keys(v).length > 0, "Chưa chọn cột nào để ghi.");
const Recipient = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user"), user_id: Id }),
  z.object({ kind: z.literal("column"), table_id: Id, column: Text, row_id: Var }),
  z.object({ kind: z.literal("deal_leading"), row_id: Var }),
  z.object({ kind: z.literal("deal_participants"), row_id: Var }),
  z.object({ kind: z.literal("deal_leader"), row_id: Var }),
  z.object({ kind: z.literal("leader") }),
  z.object({ kind: z.literal("manager") }),
]);
/** The optional condition of a trigger or a reading step. A condition with no rule in it is the same as none (the page may leave one behind), not a problem. */
const RowCondition = z.preprocess((v) => (v && typeof v === "object" && (v as { mode?: unknown }).mode === "rules" && Array.isArray((v as { rules?: unknown }).rules) && (v as { rules: unknown[] }).rules.length === 0 ? undefined : v), ConditionSchema.optional());
const ColumnCodes = z.array(Text).optional();
/** A Google Sheet file (a saved source, never a file id typed in) and one of its tabs by id: renaming a tab does not break the step. */
const SheetRef = { source_id: Id, sheet_id: z.number({ error: MSG_PICK }).int().min(0, MSG_PICK) };
/** A cell to write: like a Datahub value, plus the kind to write it as (design 16.3). */
const SheetValueSpec = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("fixed"), value: z.unknown(), as: z.enum(SHEET_CELL_KINDS).optional() }),
  z.object({ mode: z.literal("formula"), formula: Text, as: z.enum(SHEET_CELL_KINDS).optional() }),
]);
const SheetValues = z.record(z.string().min(1), SheetValueSpec).refine((v) => Object.keys(v).length > 0, "Chưa chọn cột nào để ghi.");
const sheetFields = (c: Record<string, unknown>): OutputField[] => [
  f("row_number", "Số dòng trong trang tính", "number"),
  f("row", "Các cột của dòng", "json", { dynamic: { kind: "sheet_columns", source_id: typeof c.source_id === "string" ? c.source_id : null, sheet_id: typeof c.sheet_id === "number" ? c.sheet_id : null } }),
];
const MEANINGS = ["open", "won", "lost", "disqualified", "converted", "cancelled"] as const;
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Giờ không hợp lệ.");
const JsonSample = z.unknown().optional();

// ---- output helpers ------------------------------------------------------------------------------------------------------------------

const f = (path: string, label: string, type: OutputType, extra: Partial<OutputField> = {}): OutputField => ({ path, label, type, ...extra });
const tableId = (c: Record<string, unknown>): string | null => (typeof c.table_id === "string" ? c.table_id : null);
const rowFields = (c: Record<string, unknown>): OutputField[] => [
  f("row_id", "Dòng", "text"),
  f("row_title", "Tên dòng", "text"),
  f("row", "Các cột của dòng", "json", { dynamic: { kind: "table_columns", table_id: tableId(c) } }),
];
const changeFields = (c: Record<string, unknown>): OutputField[] => [
  ...rowFields(c),
  f("changes", "Thay đổi (cũ → mới)", "json", { dynamic: { kind: "table_columns", table_id: tableId(c) } }),
];

// ---- the definitions ---------------------------------------------------------------------------------------------------------------

type Def = Omit<NodeTypeDef, "type" | "group" | "onError" | "retryable" | "handles" | "app"> & Partial<Pick<NodeTypeDef, "handles" | "retryable" | "app">>;
const defs = new Map<NodeType, NodeTypeDef>();
function def(type: NodeType, group: NodeGroup, d: Def): void {
  defs.set(type, { type, group, app: null, handles: [], retryable: false, onError: group !== "trigger", ...d });
}

/** `becomes`: the trigger sees the row before and after, so "do not run again for a row that already matched" makes sense (updated, changed). Old drafts that still hold the flag on created/deleted are accepted: the schema is not strict, the flag is dropped. */
const rowTrigger = (label: string, description: string, cfg: z.ZodRawShape = {}, becomes = false) => ({
  label,
  description,
  config: z.object({ table_id: Id, condition: RowCondition, ...(becomes ? { only_when_becomes_match: z.boolean().default(false) } : {}), ...cfg }),
  outputSchema: changeFields,
});
def("trigger.row.created", "trigger", { app: "datahub", ...rowTrigger("Có dòng mới", "Chạy khi một dòng được thêm vào bảng."), outputSchema: rowFields });
def("trigger.row.updated", "trigger", { app: "datahub", ...rowTrigger("Dòng thay đổi", "Chạy khi một dòng thay đổi.", { columns: ColumnCodes }, true) });
def("trigger.row.changed", "trigger", { app: "datahub", ...rowTrigger("Dòng mới hoặc thay đổi", "Chạy khi một dòng được thêm hoặc đổi.", { columns: ColumnCodes }, true) });
def("trigger.row.deleted", "trigger", { app: "datahub", ...rowTrigger("Dòng bị xoá", "Chạy khi một dòng bị xoá."), outputSchema: rowFields });

const dealFields = (): OutputField[] => [
  f("deal_id", "Deal", "text"),
  f("deal_name", "Tên công ty của deal", "text"),
  f("deal", "Các cột của deal", "json", { dynamic: { kind: "table_columns", table_id: null } }),
  f("status", "Nhóm trạng thái", "text"),
  f("status_name", "Tên trạng thái", "text"),
];
def("trigger.deal.status_changed", "trigger", {
  app: "deal",
  label: "Deal đổi trạng thái",
  description: "Chạy khi deal chuyển sang trạng thái đã chọn.",
  config: z.object({ to: z.array(z.enum(MEANINGS)).default([]), from: z.array(z.enum(MEANINGS)).default([]) }),
  outputSchema: () => [...dealFields(), f("previous_status", "Nhóm trạng thái trước", "text")],
});
def("trigger.deal.payment_confirmed", "trigger", {
  app: "deal",
  label: "Tiền về một đợt",
  description: "Chạy khi một đợt thanh toán được xác nhận.",
  config: z.object({}),
  outputSchema: () => [...dealFields(), f("payment_id", "Đợt thanh toán", "text"), f("amount", "Số tiền", "number")],
});
def("trigger.deal.participants_changed", "trigger", {
  app: "deal",
  label: "Người tham gia deal đổi",
  description: "Chạy khi người tham gia hoặc tỉ lệ của một deal đổi.",
  config: z.object({}),
  outputSchema: () => [...dealFields(), f("participants", "Người tham gia", "list")],
});
def("trigger.form.submitted", "trigger", {
  app: "form",
  label: "Form được nộp",
  description: "Chạy khi có người nộp một form.",
  config: z.object({ form_id: Id }),
  outputSchema: () => [f("response_id", "Lượt nộp", "text"), f("answers", "Câu trả lời", "json"), f("score", "Điểm", "number"), f("submitter_id", "Người nộp", "person")],
});
const taskFields = (): OutputField[] => [
  f("task_id", "Việc", "text"),
  f("title", "Tiêu đề", "text"),
  f("status", "Trạng thái", "text"),
  f("assignee_id", "Người làm", "person"),
  f("assigner_id", "Người giao", "person"),
  f("list_id", "List", "text"),
  f("due_at", "Hạn", "datetime"),
  f("row_table_id", "Bảng của dòng gắn", "text"),
  f("row_id", "Dòng gắn", "text"),
];
def("trigger.task.created", "trigger", {
  app: "workhub",
  label: "Việc được tạo",
  description: "Chạy khi có một việc mới.",
  config: z.object({ list_id: Id.optional() }),
  outputSchema: taskFields,
});
def("trigger.task.status_changed", "trigger", {
  app: "workhub",
  label: "Việc đổi trạng thái",
  description: "Chạy khi một việc đổi trạng thái.",
  config: z.object({ list_id: Id.optional(), to_status: z.string().trim().min(1).optional() }),
  outputSchema: () => [...taskFields(), f("previous_status", "Trạng thái trước", "text")],
});
def("trigger.task.decided", "trigger", {
  app: "workhub",
  label: "Việc được duyệt hoặc trả lại",
  description: "Chạy khi người duyệt quyết định một việc cần duyệt.",
  config: z.object({ list_id: Id.optional(), decision: z.enum(["approved", "returned", "any"]).default("any") }),
  outputSchema: () => [...taskFields(), f("decision", "Quyết định", "text"), f("decided_by", "Người quyết định", "person")],
});
def("trigger.date_offset", "trigger", {
  app: "datahub",
  label: "Trước hoặc sau ngày đã chọn",
  description: "Chạy trước hoặc sau ngày ghi ở một cột của dòng.",
  config: z.object({
    table_id: Id,
    column: Text,
    direction: z.enum(["before", "after"]).default("before"),
    amount: z.number().int().min(0).max(3650),
    unit: z.enum(["minute", "hour", "day"]).default("day"),
    at_time: Time.optional(),
    /** More moments of the same column (a reminder of 3 days before and 1 day after): up to 4, each with its own `offset_index` (1..4) in the output; the first is 0. */
    more: z.array(z.object({ direction: z.enum(["before", "after"]), amount: z.number().int().min(0).max(3650), unit: z.enum(["minute", "hour", "day"]).default("day") })).max(4).default([]),
    condition: RowCondition,
  }),
  outputSchema: (c) => [...rowFields(c), f("due_at", "Thời điểm", "datetime"), f("date_vn", "Ngày của cột", "text"), f("offset_index", "Lần nhắc thứ (từ 0)", "number"), f("deal_id", "Deal", "text"), f("deal_name", "Tên công ty của deal", "text")],
});
def("trigger.schedule", "trigger", {
  app: "other",
  label: "Lịch định kỳ",
  description: "Chạy định kỳ theo giờ, ngày, tuần hoặc tháng.",
  config: z
    .object({
      frequency: z.enum(["hourly", "daily", "weekly", "monthly"]),
      minute: z.number().int().min(0).max(59).default(0),
      time: Time.optional(),
      weekday: z.number().int().min(0).max(6).optional(),
      day_of_month: z.number().int().min(1).max(31).optional(),
    })
    .superRefine((c, ctx) => {
      if (c.frequency !== "hourly" && !c.time) ctx.addIssue({ code: "custom", path: ["time"], message: "Chưa chọn giờ chạy." });
      if (c.frequency === "weekly" && c.weekday === undefined) ctx.addIssue({ code: "custom", path: ["weekday"], message: "Chưa chọn thứ." });
      if (c.frequency === "monthly" && c.day_of_month === undefined) ctx.addIssue({ code: "custom", path: ["day_of_month"], message: "Chưa chọn ngày." });
    }),
  outputSchema: () => [f("scheduled_at", "Giờ theo lịch", "datetime")],
});
def("trigger.webhook", "trigger", {
  app: "other",
  label: "Webhook vào",
  description: "Chạy khi hệ thống ngoài gọi vào địa chỉ webhook của automation.",
  config: z.object({ sample: JsonSample, sync: z.boolean().default(false), idempotency_field: z.string().trim().min(1).optional() }),
  outputSchema: (c) => [f("body", "Nội dung gửi tới", "json", { dynamic: { kind: "json_sample", sample: c.sample ?? null } }), f("headers", "Header", "json")],
});
def("trigger.manual", "trigger", {
  app: "other",
  label: "Chạy tay",
  description: "Chạy khi bấm nút, trên một hoặc nhiều dòng.",
  config: z.object({ table_id: Id.optional() }),
  outputSchema: rowFields,
});

def("trigger.sheet.row_added", "trigger", {
  app: "google_sheet",
  label: "Có dòng mới trong Sheet",
  description: "Chạy khi có dòng được thêm vào cuối trang tính.",
  config: z.object({ ...SheetRef }),
  outputSchema: sheetFields,
});

// logic
def("logic.condition", "logic", {
  label: "Điều kiện",
  description: "Rẽ nhánh theo một điều kiện.",
  config: z.object({ condition: ConditionSchema }),
  handles: ["true", "false"],
  outputSchema: () => [f("result", "Kết quả", "boolean")],
});
def("logic.filter", "logic", {
  label: "Chỉ tiếp tục nếu",
  description: "Chỉ tiếp tục khi điều kiện đúng.",
  config: z.object({ condition: ConditionSchema }),
  outputSchema: () => [f("result", "Kết quả", "boolean")],
});
def("logic.loop", "logic", {
  label: "Lặp",
  description: "Lặp các bước cho từng phần tử của danh sách.",
  config: z
    .object({ source: z.enum(["list", "count"]), list: Var.optional(), count: z.number().int().min(1).max(500).optional() })
    .superRefine((c, ctx) => {
      if (c.source === "list" && !c.list) ctx.addIssue({ code: "custom", path: ["list"], message: "Chưa chọn danh sách." });
      if (c.source === "count" && c.count === undefined) ctx.addIssue({ code: "custom", path: ["count"], message: "Chưa nhập số lần lặp." });
    }),
  handles: ["body", "done"],
  outputSchema: () => [f("item", "Phần tử hiện tại", "json"), f("index", "Thứ tự", "number"), f("total", "Tổng số", "number")],
});
def("logic.delay", "logic", {
  label: "Trì hoãn",
  description: "Chờ một khoảng thời gian hoặc tới một thời điểm.",
  config: z
    .object({ mode: z.enum(["duration", "until"]), amount: z.number().int().min(1).max(100000).optional(), unit: z.enum(["minute", "hour", "day", "week", "month"]).optional(), until: Var.optional() })
    .superRefine((c, ctx) => {
      if (c.mode === "duration" && (c.amount === undefined || !c.unit)) ctx.addIssue({ code: "custom", path: ["amount"], message: "Chưa nhập thời gian chờ." });
      if (c.mode === "until" && !c.until) ctx.addIssue({ code: "custom", path: ["until"], message: "Chưa chọn thời điểm." });
    }),
  outputSchema: () => [f("resumed_at", "Giờ chạy tiếp", "datetime")],
});
def("logic.set_variable", "logic", {
  label: "Đặt biến",
  description: "Lưu một giá trị để các bước sau dùng.",
  config: z.object({ variables: z.array(z.object({ name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,40}$/, "Tên biến chỉ gồm chữ, số và dấu gạch dưới."), value: ValueSpecSchema })).min(1, "Chưa có biến nào.") }),
  outputSchema: (c) => (Array.isArray(c.variables) ? (c.variables as { name?: unknown }[]).filter((v) => typeof v.name === "string").map((v) => f(v.name as string, v.name as string, "json")) : []),
});
def("logic.stop", "logic", {
  label: "Dừng",
  description: "Dừng lượt chạy ở đây.",
  config: z.object({ status: z.enum(["succeeded", "failed"]).default("succeeded"), message: z.string().optional() }),
  outputSchema: () => [],
});

// data
const dataFind = (many: boolean): Def => ({
  label: many ? "Tìm nhiều dòng" : "Tìm một dòng",
  description: many ? "Tìm các dòng khớp điều kiện." : "Tìm dòng đầu tiên khớp điều kiện.",
  config: z.object({ table_id: Id, filter: RowCondition, limit: z.number().int().min(1).max(500).default(many ? 100 : 1) }),
  retryable: true,
  outputSchema: (c) =>
    many
      ? [f("rows", "Các dòng", "list", { dynamic: { kind: "table_columns", table_id: tableId(c) } }), f("count", "Số dòng", "number")]
      : [f("found", "Đã tìm thấy", "boolean"), ...rowFields(c)],
});
def("data.row.find_one", "data", dataFind(false));
def("data.row.find_many", "data", dataFind(true));
def("data.row.create", "data", { label: "Thêm dòng", description: "Luôn tạo một dòng mới.", config: z.object({ table_id: Id, values: Values }), outputSchema: rowFields });
def("data.row.update", "data", { label: "Sửa dòng", description: "Sửa một dòng đã biết, như dòng vừa kích hoạt hoặc vừa tìm được.", config: z.object({ table_id: Id, row_id: Var, values: Values }), outputSchema: rowFields });
def("data.row.upsert", "data", {
  label: "Thêm hoặc sửa dòng",
  description: "Tìm theo cột khoá: có thì sửa, chưa có thì thêm, không tạo dòng trùng.",
  config: z.object({ table_id: Id, key_column: Text, values: Values }),
  outputSchema: (c) => [...rowFields(c), f("created", "Dòng mới", "boolean")],
});
def("data.row.delete", "data", { label: "Xoá dòng", description: "Xoá một dòng.", config: z.object({ table_id: Id, row_id: Var }), outputSchema: () => [f("row_id", "Dòng", "text")] });

// deal
def("deal.upsert", "deal", {
  label: "Thêm hoặc sửa deal",
  description: "Có deal rồi thì sửa, chưa có thì thêm.",
  config: z.object({
    source: Text,
    external_id: Var,
    values: Values,
    /** Replaces the people of the deal when not empty (by email); the cap of the % com still holds. Percent as people write it, 0-100. */
    participants: z.array(z.object({ email: Var, role: z.string().trim().min(1).max(40).optional(), revenue_percent: z.number().min(0).max(100).optional(), com_percent: z.number().min(0).max(100).optional() })).default([]),
  }),
  outputSchema: () => [f("deal_id", "Deal", "text"), f("created", "Deal mới", "boolean")],
});
def("payment.match", "deal", {
  label: "Tìm đợt khớp tiền về",
  description: "Tìm đợt thanh toán khớp một khoản tiền về.",
  config: z.object({ amount: Var, reference: Var.optional(), payer_name: Var.optional(), account_no: Var.optional(), tax_code: Var.optional(), received_on: Var.optional() }),
  retryable: true,
  outputSchema: () => [f("candidates", "Các đợt khớp", "list"), f("count", "Số đợt khớp", "number"), f("strong_payment_id", "Đợt khớp duy nhất", "text")],
});
def("payment.confirm", "deal", {
  label: "Xác nhận tiền về",
  description: "Xác nhận một đợt thanh toán đã nhận tiền.",
  config: z.object({
    payment_id: Var,
    /** What arrived, VAT included (the figure of the transfer). */
    amount: Var,
    /** The part without VAT; empty = the same as `amount` (no VAT). */
    amount_ex_vat: Var.optional(),
    received_on: Var.optional(),
    payer_name: Var.optional(),
    account_no: Var.optional(),
    reference: Var.optional(),
  }),
  outputSchema: () => [f("payment_id", "Đợt thanh toán", "text"), f("confirmed", "Đã xác nhận", "boolean"), f("receipt_id", "Dòng tiền về", "text"), f("won", "Deal chuyển Won", "boolean")],
});

// workhub
def("task.create", "workhub", {
  label: "Tạo việc",
  description: "Tạo một việc trong một list.",
  config: z.object({
    list_id: Id,
    title: Text,
    description: z.string().optional(),
    assignee_id: z.string().trim().min(1).optional(),
    due_at: ValueSpecSchema.optional(),
    row_table_id: Id.optional(),
    row_id: Var.optional(),
  }),
  outputSchema: () => [f("task_id", "Việc", "text")],
});
def("task.apply_template", "workhub", {
  label: "Tạo việc từ mẫu list",
  description: "Tạo các việc của một mẫu list cho một dòng.",
  config: z.object({ template_id: Id, row_table_id: Id, row_id: Var, assignee_id: z.string().trim().min(1).optional() }),
  outputSchema: () => [f("task_ids", "Các việc đã tạo", "list"), f("count", "Số việc", "number")],
});
def("task.set_status", "workhub", { label: "Đổi trạng thái việc", description: "Đổi trạng thái của một việc.", config: z.object({ task_id: Var, status: Text, reason: z.string().optional() }), outputSchema: () => [f("task_id", "Việc", "text"), f("status", "Trạng thái", "text")] });
def("comment.create", "workhub", { label: "Bình luận", description: "Thêm một bình luận vào việc.", config: z.object({ task_id: Var, body: Text }), outputSchema: () => [f("comment_id", "Bình luận", "text")] });

// notify, operation
def("notify.send", "notify", {
  label: "Gửi thông báo",
  description: "Gửi thông báo trong ứng dụng cho một hoặc nhiều người.",
  config: z.object({
    recipients: z.array(Recipient).min(1, "Chưa chọn người nhận."),
    title: Text,
    body: Text,
    link: z.string().trim().optional(),
    // "Cần xử lý": the notice is a thing to do about an object (an instalment); it is settled when the work is handled (Module 6 action, `notification/catalog.ts`).
    action: z.object({ object_type: z.enum(["deal_payment"]), object_id: Var }).optional(),
    // Grouping: when a person would get more than `over` notices of one tick (runs of the same moment of a date trigger), they get one notice with `{count}` instead.
    // The notice cannot be switched off by the person (like `deal.due`): only in an automation of a tree (publish_check and the runner refuse it in a personal one).
    mandatory: z.boolean().optional(),
    group: z.object({ over: z.number().int().min(1).max(1000), title: Text, body: Text }).optional(),
  }),
  outputSchema: () => [f("sent", "Số người nhận", "number")],
});
def("operation.call", "operation", {
  label: "Gọi thao tác",
  description: "Gọi một thao tác của hệ thống.",
  config: z.object({ operation: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,3}$/, "Chưa chọn thao tác."), input: z.record(z.string(), z.unknown()).default({}) }),
  outputSchema: (c) => [f("result", "Kết quả", "json", { dynamic: { kind: "operation_output", operation: typeof c.operation === "string" ? c.operation : null } })],
});

// external, code
const Header = z.object({ name: Text, value: z.string() });
def("http.request", "external", {
  label: "HTTP",
  description: "Gửi yêu cầu tới một địa chỉ ngoài.",
  config: z.object({
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
    url: z.string().trim().regex(/^https?:\/\//i, "Địa chỉ phải bắt đầu bằng http:// hoặc https://"),
    headers: z.array(Header).default([]),
    query: z.array(Header).default([]),
    body_mode: z.enum(["none", "json", "form"]).default("none"),
    body: z.unknown().optional(),
    connection_id: Id.optional(),
    sign_hmac: z.boolean().default(false),
    response_sample: JsonSample,
  }),
  retryable: true,
  outputSchema: (c) => [f("status", "Mã trạng thái", "number"), f("headers", "Header", "json"), f("body", "Nội dung trả về", "json", { dynamic: { kind: "json_sample", sample: c.response_sample ?? null } })],
});
def("webhook.respond", "external", {
  label: "Trả lời webhook",
  description: "Trả lời cho hệ thống đã gọi webhook.",
  config: z.object({ status: z.number().int().min(100).max(599).default(200), body: z.unknown().optional() }),
  outputSchema: () => [],
});
def("code.js", "code", {
  label: "JavaScript",
  description: "Chạy mã JavaScript để tính kết quả.",
  config: z.object({
    code: z.string().min(1, "Chưa có mã."),
    inputs: z.array(z.object({ name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,40}$/, "Tên input chỉ gồm chữ, số và dấu gạch dưới."), value: z.string() })).default([]),
    timeout_ms: z.number().int().min(100).max(5000).default(1000),
    output_sample: JsonSample,
  }),
  retryable: true,
  outputSchema: (c) => [f("result", "Kết quả", "json", { dynamic: { kind: "json_sample", sample: c.output_sample ?? null } })],
});

// Google Sheet steps (design module13 16.3): look a row up, add one, change one. No delete. A write that may or may not have reached Google is never tried again (the runner's NO_RETRY holds the codes).
def("sheet.row.find_one", "external", {
  app: "google_sheet",
  label: "Tìm dòng trong Sheet",
  description: "Tìm dòng đầu tiên có một cột bằng một giá trị. Không thấy không phải lỗi.",
  config: z.object({ ...SheetRef, column: Text, value: Text }),
  retryable: true,
  outputSchema: (c) => [f("found", "Đã tìm thấy", "boolean"), f("count", "Số dòng khớp", "number"), ...sheetFields(c)],
});
def("sheet.row.create", "external", {
  app: "google_sheet",
  label: "Thêm dòng vào Sheet",
  description: "Thêm một dòng vào cuối trang tính, điền theo cột.",
  config: z.object({ ...SheetRef, values: SheetValues }),
  retryable: true,
  outputSchema: sheetFields,
});
def("sheet.row.update", "external", {
  app: "google_sheet",
  label: "Sửa dòng trong Sheet",
  description: "Tìm dòng theo một cột rồi sửa các cột đã chọn. Không thấy hoặc thấy nhiều hơn một dòng thì báo lỗi.",
  config: z.object({ ...SheetRef, column: Text, value: Text, values: SheetValues }),
  retryable: true,
  outputSchema: sheetFields,
});

for (const t of NODE_TYPES) if (!defs.has(t)) throw new Error(`Danh mục node thiếu ${t}.`);
for (const d of defs.values()) if (isTriggerType(d.type) && !d.app) throw new Error(`Trigger ${d.type} chưa khai ứng dụng.`);

/** Why a field is wrong in the plainest terms: nothing typed ("blank"), nothing chosen ("pick") or a value of the wrong kind ("type"). Sent with the issue as `reason`, so the page words it by the code, never by comparing text. */
export type IssueReason = "blank" | "pick" | "type";
const ZOD_OWN = /^(Invalid|Too (small|big)|Unrecognized|Input not)/;
export function issueReason(i: { code: string; message: string }): IssueReason | undefined {
  if (!ZOD_OWN.test(i.message)) return i.message === MSG_PICK ? "pick" : i.message === MSG_BLANK ? "blank" : undefined;
  if (i.code === "invalid_type") return /received undefined/.test(i.message) ? "blank" : "type";
  if (i.code === "too_small") return "blank";
  if (i.code === "invalid_value" || i.code === "invalid_union") return "pick";
  return undefined;
}
/** A validation message in Vietnamese: a short noun phrase. Our own schemas carry Vietnamese messages already; the ones zod makes itself ("Invalid input: expected string, received undefined") are turned into plain words. */
export function viIssue(i: { code: string; message: string }): string {
  if (!ZOD_OWN.test(i.message)) return i.message;
  const r = issueReason(i);
  if (r === "blank") return MSG_BLANK;
  if (r === "pick") return MSG_PICK;
  if (r === "type") return "Sai kiểu giá trị";
  if (i.code === "too_big") return "Vượt giới hạn";
  if (i.code === "invalid_format") return "Sai định dạng";
  return "Giá trị không hợp lệ";
}
/** What a person calls a step in a sentence: the name they gave it, else the name of its type ("Gửi thông báo"), never its id. */
export const stepName = (node: { label?: string | null; type: string; id: string }): string => node.label?.trim() || nodeDef(node.type)?.label || node.id;
export const nodeDef = (type: string): NodeTypeDef | undefined => defs.get(type as NodeType);
export const allNodeDefs = (): NodeTypeDef[] => NODE_TYPES.map((t) => defs.get(t)!);
export { isTriggerType };

export { NO_VARIABLE_KEYS } from "@soe/shared";
