import { displayText, type CellCtx } from "../../../lib/datahub/cells";
import type { Column, Row } from "../../../lib/datahub/types";
import { fieldColumn } from "../field-model";
import { cfKey } from "../filter-model";
import { isOpenStatus, PRIORITY_LABEL, STATUS_LABEL, vnDateOf, vnStamp, vnTime } from "../model";
import type { FieldOut, SectionOut, Task } from "../types";

/** Pure model of the Bảng (design 9.2): which columns exist, how a task becomes a row of the Datahub grid, how rows are sorted and totalled. */

export const FIELD_PREFIX = "f:";
export const fieldKey = (id: string): string => `${FIELD_PREFIX}${id}`;

interface SystemCol { key: string; name: string; type: string; /** Nobody types into it here (the detail pane or another view changes it). */ locked?: string; config?: Column["config"]; display?: Column["display"] }

/** The columns every task has. `locked`: why a cell of it cannot be typed into. */
export function systemCols(sections: Pick<SectionOut, "id" | "name" | "position">[]): SystemCol[] {
  const opt = (m: Record<string, string>) => Object.entries(m).map(([id, name]) => ({ id, name }));
  return [
    { key: "name", name: "Tên việc", type: "text" },
    { key: "status", name: "Trạng thái", type: "text", locked: "Đổi trạng thái bằng nút Xong hoặc trong chi tiết việc." },
    { key: "assignee", name: "Người nhận", type: "text", locked: "Đổi người nhận trong chi tiết việc." },
    { key: "assigner", name: "Người giao", type: "text", locked: "Người giao không đổi được." },
    { key: "priority", name: "Ưu tiên", type: "single_select", config: { options: opt(PRIORITY_LABEL) } },
    { key: "due_date", name: "Thời hạn", type: "date" },
    { key: "plan", name: "Lịch làm", type: "text", locked: "Đặt Lịch làm ở dạng xem Lịch hoặc Gantt." },
    { key: "estimate_min", name: "Giờ dự kiến", type: "number", display: { unit: "phút" } },
    { key: "section", name: "Nhóm", type: "single_select", config: { options: [...sections].sort((a, b) => a.position - b.position).map((s) => ({ id: s.id, name: s.name })) } },
    { key: "due_changes", name: "Số lần dời hạn", type: "number", locked: "Hệ thống đếm." },
    { key: "created", name: "Ngày tạo", type: "date", locked: "Hệ thống ghi." },
  ];
}

/** The columns a person starts with. */
export const DEFAULT_COLUMNS = ["name", "status", "assignee", "priority", "due_date"];

function sysColumn(s: SystemCol, position: number): Column {
  return { id: `sys-${s.key}`, key: s.key, name: s.name, type: s.type, config: s.config ?? {}, position, required: s.key === "name", allow_edit: true, unique: false, default_value: null, description: null, display: s.display ?? {}, version: 1, calc: null } as unknown as Column;
}

const PERSON_FIELD_LOCK = "Chọn người trong chi tiết việc.";

/** Why a cell of a column cannot be typed into, by column key (the fixed columns of a task that other screens change, and the person fields). The grid shows it as the tooltip of the cell. */
export function columnLocks(fields: Pick<FieldOut, "id" | "type">[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of systemCols([])) if (s.locked) out[s.key] = s.locked;
  // A person field is picked from the members of a Datahub table, which a task has none of: it is read in the grid and changed in the detail pane.
  for (const f of fields) if (f.type === "user") out[fieldKey(f.id)] = PERSON_FIELD_LOCK;
  return out;
}

/** A custom field as a column of its own key (the Datahub code reads the key `v` of fieldColumn, so the key is replaced). */
export function fieldAsColumn(f: FieldOut, position: number): Column {
  const c = fieldColumn(f);
  return { ...c, key: fieldKey(f.id), position };
}

/** Every column that can be shown, in the order the chooser lists them: the system ones, then the custom fields of the list. */
export function allColumns(sections: Pick<SectionOut, "id" | "name" | "position">[], fields: FieldOut[]): Column[] {
  const sys = systemCols(sections).map((s, i) => sysColumn(s, i));
  return [...sys, ...fields.map((f, i) => fieldAsColumn(f, sys.length + i))];
}

/** The chosen columns in the chosen order; a key that no longer exists (a field deleted) is dropped, and there is always at least the name. */
export function chosenColumns(all: Column[], keys: readonly string[]): Column[] {
  const by = new Map(all.map((c) => [c.key, c] as const));
  const out = keys.map((k) => by.get(k)).filter((c): c is Column => !!c);
  return out.length > 0 ? out : [by.get("name")!].filter(Boolean);
}

export interface TableChoice { cols: string[]; frozen: number; sort: { key: string; dir: "asc" | "desc" } | null; widths: Record<string, number> }
export const DEFAULT_CHOICE: TableChoice = { cols: DEFAULT_COLUMNS, frozen: 1, sort: null, widths: {} };

/** What a person chose for one list, kept in this browser (the saved views of design 9.5 come with 10L). */
export const choiceKey = (userId: string, listId: string): string => `soe.workhub.table.${userId}.${listId}`;
export function readChoice(raw: string | null): TableChoice {
  if (!raw) return DEFAULT_CHOICE;
  try {
    const v = JSON.parse(raw) as Partial<TableChoice>;
    const cols = Array.isArray(v.cols) && v.cols.every((x) => typeof x === "string") ? v.cols : DEFAULT_CHOICE.cols;
    const sort = v.sort && typeof v.sort.key === "string" && (v.sort.dir === "asc" || v.sort.dir === "desc") ? v.sort : null;
    return { cols, frozen: typeof v.frozen === "number" && v.frozen >= 0 ? Math.min(v.frozen, cols.length) : DEFAULT_CHOICE.frozen, sort, widths: v.widths && typeof v.widths === "object" ? v.widths : {} };
  } catch {
    return DEFAULT_CHOICE;
  }
}

export interface RowContext {
  /** Cells that are never typed into (see `columnLocks`). */
  locks: Readonly<Record<string, string>>;
  sections: ReadonlyMap<string, string>;
  /** Custom field id -> (task id -> value), for the fields that are shown. */
  values: ReadonlyMap<string, ReadonlyMap<string, unknown>>;
}

/** A task as a row of the grid: one key per column. Dates are "YYYY-MM-DD", a select holds the option id, a closed task is locked cell by cell. */
export function taskRow(t: Task, ctx: RowContext, now: Date = new Date()): Row {
  const data: Record<string, unknown> = {
    name: t.name,
    status: STATUS_LABEL[t.status] ?? t.status,
    assignee: t.assignee_name ?? null,
    assigner: t.assigner_name ?? null,
    priority: t.priority,
    due_date: t.due_date,
    plan: planText(t, now),
    estimate_min: t.estimate_min,
    section: t.section_id,
    due_changes: t.due_change_count,
    created: vnDateOf(t.created_at),
  };
  for (const [fid, m] of ctx.values) data[fieldKey(fid)] = m.get(t.id) ?? null;
  // "*" locks every cell of the row (the grid shows the reason as the tooltip of a read-only cell).
  return { id: t.id, version: t.version, data, locked: isOpenStatus(t.status) ? ctx.locks : { ...ctx.locks, "*": CLOSED_REASON } } as Row;
}

/** "12/12 09:00-11:00" for a planned task, empty when there is no Lịch làm. */
export function planText(t: Pick<Task, "plan_start" | "plan_end">, now: Date = new Date()): string | null {
  if (!t.plan_start) return null;
  return `${vnStamp(t.plan_start, now)}${t.plan_end ? `-${vnTime(t.plan_end)}` : ""}`;
}

/** A closed task cannot be edited in a cell: say so in every cell. */
export const CLOSED_REASON = "Việc đã đóng. Mở lại việc rồi sửa.";

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Sorting key of a cell by the type of its column: numbers by value, dates by text, selects by the order of the options, the rest by Vietnamese text. Empty goes last. */
function sortValue(col: Column, v: unknown): number | string | null {
  if (v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) return null;
  if (["number", "currency", "percent", "rating", "auto_number"].includes(col.type)) return num(v);
  if (col.type === "checkbox") return v === true ? 1 : 0;
  if (col.type === "single_select" || col.type === "multi_select") {
    const first = Array.isArray(v) ? v[0] : v;
    const i = (col.config.options ?? []).findIndex((o) => o.id === first);
    return i < 0 ? null : i;
  }
  return String(Array.isArray(v) ? v.join(", ") : v);
}

/** The rows in the order of one column (stable; empty cells last in both directions). */
export function sortRows<T extends { data: Record<string, unknown> }>(rows: readonly T[], col: Column, dir: "asc" | "desc"): T[] {
  const sign = dir === "asc" ? 1 : -1;
  return rows
    .map((r, i) => ({ r, i, v: sortValue(col, r.data[col.key]) }))
    .sort((a, b) => {
      if (a.v === null && b.v === null) return a.i - b.i;
      if (a.v === null) return 1;
      if (b.v === null) return -1;
      const c = typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : String(a.v).localeCompare(String(b.v), "vi");
      return c === 0 ? a.i - b.i : c * sign;
    })
    .map((x) => x.r);
}

const SUMMABLE = new Set(["number", "currency"]);

/** The columns of the foot of the Bảng and the name the server knows each by (`workspace.task.totals`: the server adds them up, the screen only shows them). */
export function totalSpecs(cols: readonly Column[]): { key: string; name: string; field: string }[] {
  const out: { key: string; name: string; field: string }[] = [];
  for (const c of cols) {
    if (!SUMMABLE.has(c.type)) continue;
    const field = c.key === "estimate_min" ? "estimate_min" : c.key === "due_changes" ? "due_change_count" : c.key.startsWith(FIELD_PREFIX) ? cfKey(c.key.slice(FIELD_PREFIX.length)) : null;
    if (field) out.push({ key: c.key, name: c.name, field });
  }
  return out;
}

/** A total as the column shows a value (the same code as a cell: thousands, decimals, unit). */
export function totalText(col: Column, sum: number, ctx: CellCtx): string {
  return displayText(col, { id: "", data: { [col.key]: sum } } as Row, ctx);
}
