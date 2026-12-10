import type { FilterNode } from "@soe/shared";
import type { FieldOut } from "./types";

/**
 * Pure model of the advanced filter of Workhub (design 9.5): the columns a person may filter by, the operators of each kind, and the draft the editor keeps
 * while someone types (a tree of "tất cả / một trong" with ONE level of groups inside the top group, like the server accepts). The structure the server reads
 * is `FilterNode` (`workspace.task.list` `adv`); a draft only becomes one when every condition is complete.
 */
export type AdvKind = "text" | "enum" | "person" | "date" | "number" | "bool" | "list" | "folder" | "section" | "tag";
export interface AdvColumn { key: string; label: string; kind: AdvKind; options?: { value: string; label: string }[]; multi?: boolean }

const PRIORITIES = [{ value: "high", label: "Cao" }, { value: "medium", label: "Trung bình" }, { value: "low", label: "Thấp" }];
const STATUSES = [
  { value: "open", label: "Đang mở" }, { value: "closed", label: "Đã đóng" }, { value: "todo", label: "Cần làm" }, { value: "doing", label: "Đang làm" }, { value: "review", label: "Chờ duyệt" },
  { value: "done", label: "Xong" }, { value: "wont_do", label: "Không làm" }, { value: "cancelled", label: "Huỷ" },
];

/** The columns every task has (the names the server knows, `ADV_FIELDS`). */
export const BASE_COLUMNS: AdvColumn[] = [
  { key: "name", label: "Tên việc", kind: "text" },
  { key: "priority", label: "Ưu tiên", kind: "enum", options: PRIORITIES },
  { key: "status", label: "Trạng thái", kind: "enum", options: STATUSES },
  { key: "due", label: "Hạn", kind: "date" },
  { key: "plan", label: "Lịch làm", kind: "date" },
  { key: "assignee", label: "Người nhận", kind: "person" },
  { key: "assigner", label: "Người giao", kind: "person" },
  { key: "approver", label: "Người duyệt hiện tại", kind: "person" },
  { key: "watcher", label: "Người theo dõi", kind: "person" },
  { key: "tag", label: "Tag", kind: "tag" },
  { key: "list", label: "List", kind: "list" },
  { key: "section", label: "Nhóm công việc", kind: "section" },
  { key: "folder", label: "Thư mục", kind: "folder" },
  { key: "list_status", label: "Trạng thái list", kind: "enum", options: [{ value: "active", label: "Đang chạy" }, { value: "paused", label: "Tạm dừng" }, { value: "done", label: "Xong" }, { value: "archived", label: "Lưu trữ" }] },
  { key: "estimate", label: "Giờ ước lượng (phút)", kind: "number" },
  { key: "kind", label: "Loại", kind: "enum", options: [{ value: "task", label: "Việc" }, { value: "meeting", label: "Họp" }] },
  { key: "source", label: "Nguồn", kind: "text" },
  { key: "recurring", label: "Việc lặp", kind: "bool" },
  { key: "has_plan", label: "Có Lịch làm", kind: "bool" },
  { key: "inbox", label: "Đang ở Inbox", kind: "bool" },
];

/** The key the server gives a custom field (`cf_` and its id without dashes). */
export const cfKey = (id: string): string => `cf_${id.replace(/-/g, "")}`;

const TEXT_TYPES = new Set(["text", "long_text", "email", "phone", "url"]);
const NUMBER_TYPES = new Set(["number", "currency", "percent", "rating", "auto_number"]);

/** The filter column of a custom field, or null when its type cannot be filtered (files). */
export function fieldAdvColumn(f: Pick<FieldOut, "id" | "name" | "type" | "config">): AdvColumn | null {
  const key = cfKey(f.id);
  const label = f.name;
  if (TEXT_TYPES.has(f.type)) return { key, label, kind: "text" };
  if (NUMBER_TYPES.has(f.type)) return { key, label, kind: "number" };
  if (f.type === "date" || f.type === "datetime") return { key, label, kind: "date" };
  if (f.type === "checkbox") return { key, label, kind: "bool" };
  if (f.type === "user") return { key, label, kind: "person" };
  if (f.type === "single_select" || f.type === "multi_select") {
    const options = ((f.config?.options as { id: string; name: string }[] | undefined) ?? []).map((o) => ({ value: o.id, label: o.name }));
    return { key, label, kind: "enum", options, multi: f.type === "multi_select" };
  }
  return null;
}

/** Every column of the filter: the task's own, then one per custom field that can be filtered. */
export const advColumns = (fields: readonly FieldOut[]): AdvColumn[] => [...BASE_COLUMNS, ...fields.map(fieldAdvColumn).filter((c): c is AdvColumn => !!c)];

export type AdvOp = "eq" | "neq" | "lt" | "lte" | "gt" | "gte" | "in" | "nin" | "contains" | "between" | "is_empty" | "is_not_empty";
export const OP_LABEL: Record<AdvOp, string> = {
  eq: "là", neq: "không phải", lt: "trước / nhỏ hơn", lte: "không sau / nhỏ hơn hoặc bằng", gt: "sau / lớn hơn", gte: "không trước / lớn hơn hoặc bằng", in: "là một trong", nin: "không là một trong",
  contains: "chứa", between: "trong khoảng", is_empty: "chưa có", is_not_empty: "đã có",
};
const OPS: Record<AdvKind, AdvOp[]> = {
  text: ["contains", "eq", "neq", "is_empty", "is_not_empty"],
  enum: ["eq", "neq", "in", "nin", "is_empty", "is_not_empty"],
  person: ["eq", "neq", "is_empty", "is_not_empty"],
  date: ["eq", "lt", "lte", "gt", "gte", "between", "is_empty", "is_not_empty"],
  number: ["eq", "neq", "lt", "lte", "gt", "gte", "between", "is_empty", "is_not_empty"],
  bool: ["eq"],
  list: ["eq", "neq", "in", "nin", "is_empty", "is_not_empty"],
  folder: ["eq", "neq", "in", "nin", "is_empty", "is_not_empty"],
  section: ["eq", "neq", "is_empty", "is_not_empty"],
  tag: ["in", "nin", "is_empty", "is_not_empty"],
};
export const opsOf = (col: AdvColumn): AdvOp[] => (col.kind === "enum" && col.multi ? ["in", "nin", "is_empty", "is_not_empty"] : OPS[col.kind]);
/** The words of an operator for a kind (a tag "có tag", a date "trước"). */
export function opLabel(col: AdvColumn, op: AdvOp): string {
  if (col.kind === "tag") return ({ in: "có tag (gồm tag con)", nin: "không có tag", is_empty: "chưa gắn tag", is_not_empty: "đã gắn tag" } as Partial<Record<AdvOp, string>>)[op] ?? OP_LABEL[op];
  if (col.kind === "date") return ({ eq: "đúng ngày", lt: "trước ngày", lte: "đến hết ngày", gt: "sau ngày", gte: "từ ngày", between: "từ … đến …" } as Partial<Record<AdvOp, string>>)[op] ?? OP_LABEL[op];
  if (col.kind === "number") return ({ lt: "nhỏ hơn", lte: "nhỏ hơn hoặc bằng", gt: "lớn hơn", gte: "lớn hơn hoặc bằng" } as Partial<Record<AdvOp, string>>)[op] ?? OP_LABEL[op];
  return OP_LABEL[op];
}
export const noValueOp = (op: AdvOp): boolean => op === "is_empty" || op === "is_not_empty";
export const listOp = (op: AdvOp): boolean => op === "in" || op === "nin";

// ---- the draft ------------------------------------------------------------------------------------------------------------------------------------
export interface DraftCond { kind: "cond"; id: string; field: string; op: AdvOp; /** One text per value: one box, two for "between", many for "one of". */ values: string[] }
export interface DraftGroup { kind: "group"; id: string; mode: "and" | "or"; items: (DraftCond | DraftGroup)[] }

let seq = 0;
export const draftId = (): string => `d${++seq}`;
export const emptyDraft = (): DraftGroup => ({ kind: "group", id: draftId(), mode: "and", items: [] });
export function newCond(col: AdvColumn): DraftCond {
  return { kind: "cond", id: draftId(), field: col.key, op: opsOf(col)[0]!, values: col.kind === "bool" ? ["true"] : [] };
}

/** How many boxes a condition needs: none ("chưa có"), two ("trong khoảng"), many ("một trong"), else one. */
export function wantedValues(op: AdvOp): number | "many" {
  if (noValueOp(op)) return 0;
  if (op === "between") return 2;
  return listOp(op) ? "many" : 1;
}

const isComplete = (c: DraftCond): boolean => {
  const w = wantedValues(c.op);
  const vs = c.values.map((v) => v.trim()).filter(Boolean);
  return w === 0 || (w === "many" ? vs.length > 0 : vs.length === w && c.values.length === w);
};

function numberOf(text: string): number | string {
  const n = Number(text.trim().replace(",", "."));
  return Number.isFinite(n) && text.trim() !== "" ? n : text.trim();
}

/** The value the server reads for one finished condition (custom numbers as numbers; "estimate" keeps text like 1.5h; a yes/no column as a boolean). */
function valueOf(col: AdvColumn | undefined, c: DraftCond): string | number | boolean | (string | number)[] | undefined {
  const w = wantedValues(c.op);
  if (w === 0) return undefined;
  const conv = (t: string): string | number | boolean => {
    if (col?.kind === "bool") return t === "true";
    if (col?.kind === "number" && col.key !== "estimate") return numberOf(t);
    if (col?.kind === "number") return /^\s*[\d.,]+\s*$/.test(t) ? numberOf(t) : t.trim();
    return t.trim();
  };
  const vs = c.values.map(conv);
  return w === 1 ? (vs[0] as string | number | boolean) : (vs as (string | number)[]);
}

function condNode(cols: readonly AdvColumn[], c: DraftCond): FilterNode {
  const col = cols.find((x) => x.key === c.field);
  const value = valueOf(col, c);
  return (value === undefined ? { field: c.field, op: c.op } : { field: c.field, op: c.op, value }) as FilterNode;
}

/** The filter of a draft: only finished conditions count; an empty group and a group of one fold away. No condition at all gives undefined. */
export function draftToFilter(d: DraftGroup, cols: readonly AdvColumn[]): FilterNode | undefined {
  const walk = (g: DraftGroup): FilterNode | undefined => {
    const parts: FilterNode[] = [];
    for (const it of g.items) {
      if (it.kind === "cond") { if (isComplete(it)) parts.push(condNode(cols, it)); }
      else { const sub = walk(it); if (sub) parts.push(sub); }
    }
    if (parts.length === 0) return undefined;
    if (parts.length === 1) return parts[0];
    return g.mode === "and" ? { and: parts } : { or: parts };
  };
  return walk(d);
}

const textOf = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "");
const valuesOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(textOf) : v === undefined || v === null ? [] : [textOf(v)]);

/** The draft of a stored filter (what the server gave back): the editor shows it and the person goes on from there. */
export function filterToDraft(node: FilterNode | undefined | null): DraftGroup {
  const cond = (n: Extract<FilterNode, { field: string }>): DraftCond => ({ kind: "cond", id: draftId(), field: n.field, op: n.op as AdvOp, values: valuesOf((n as { value?: unknown }).value) });
  const group = (n: FilterNode, mode: "and" | "or", children: FilterNode[]): DraftGroup => ({ kind: "group", id: draftId(), mode, items: children.map((c) => ("and" in c ? group(c, "and", c.and) : "or" in c ? group(c, "or", c.or) : cond(c as Extract<FilterNode, { field: string }>))) });
  if (!node) return emptyDraft();
  if ("and" in node) return group(node, "and", node.and);
  if ("or" in node) return group(node, "or", node.or);
  return { kind: "group", id: draftId(), mode: "and", items: [cond(node)] };
}

/** Number of conditions in a filter (the badge on the button). */
export function countConds(node: FilterNode | undefined | null): number {
  if (!node) return 0;
  if ("and" in node) return node.and.reduce((n, c) => n + countConds(c), 0);
  if ("or" in node) return node.or.reduce((n, c) => n + countConds(c), 0);
  return 1;
}

/** Where a typed expression went wrong: the text before, the wrong part and the text after (the editor underlines the middle). */
export function splitAtError(expr: string, pos: number | null | undefined, len: number | null | undefined): { before: string; bad: string; after: string } {
  if (pos === null || pos === undefined || pos < 0 || pos > expr.length) return { before: expr, bad: "", after: "" };
  const end = Math.min(expr.length, pos + Math.max(1, len ?? 1));
  return { before: expr.slice(0, pos), bad: expr.slice(pos, end), after: expr.slice(end) };
}

/** The same filter as a stable text (to compare two filters, and as the key of a query). */
export const filterKey = (n: FilterNode | undefined | null): string => (n ? JSON.stringify(n) : "");

/** Query parameters of a filter for `workspace.task.list`, `workspace.task.totals` and `workspace.filter.count`. */
export const advParams = (n: FilterNode | undefined | null): { adv?: FilterNode } => (n ? { adv: n } : {});

/** The quick filter of a screen (the name box and the priority box) as a filter the server reads. */
export function quickFilter(q: string, priority: string): FilterNode | undefined {
  const parts: FilterNode[] = [];
  if (q.trim()) parts.push({ field: "name", op: "contains", value: q.trim() });
  if (priority) parts.push({ field: "priority", op: "eq", value: priority });
  return parts.length === 0 ? undefined : parts.length === 1 ? parts[0] : { and: parts };
}
