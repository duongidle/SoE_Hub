import { useState } from "react";
import { formatDate, formatDateTime, idToPath, type Flow } from "@soe/shared";
import { cn } from "@/lib/utils";
import { namedValue, varLabel, type Lookups } from "./describe";
import { labelOf } from "./schema-form";

const pretty = (v: unknown): string => {
  try { return JSON.stringify(v, null, 2) ?? ""; } catch { return String(v); }
};
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

const GENERIC: Record<string, string> = { skipped: "Bỏ qua khi chạy thử", ok: "Thành công", status: "Trạng thái", count: "Số lượng", id: "Mã", row_id: "Dòng", message: "Nội dung", delivered: "Đã gửi" };

const cell = (x: unknown): string => {
  if (x == null || x === "") return "(trống)";
  if (typeof x === "boolean") return x ? "Có" : "Không";
  if (typeof x === "number") return x.toLocaleString("vi-VN");
  if (typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x)) return formatDate(x);
  if (typeof x === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(x) && !Number.isNaN(Date.parse(x))) return formatDateTime(x);
  if (typeof x === "string") return x.length > 140 ? x.slice(0, 140) + "…" : x;
  if (Array.isArray(x)) return x.length === 0 ? "(danh sách trống)" : `${x.length} mục`;
  return "…";
};

/** Rows of "field - value" from an object, two levels deep; the codes of columns become their names. */
export interface IoRow { label: string; value: string; href?: string }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function rowsOf(v: unknown, nodeId: string | null, flow: Flow | null, lk: Lookups | null, prefix = "", depth = 0): IoRow[] {
  if (!isObj(v)) return [];
  return Object.entries(v).flatMap(([k, val]) => {
    const path = prefix + k;
    if (isObj(val) && depth < 2 && Object.keys(val).length > 0) return rowsOf(val, nodeId, flow, lk, path + ".", depth + 1);
    const raw = nodeId && flow && lk ? varLabel(flow, lk, nodeId, path).field : k;
    const label = GENERIC[raw] ?? raw;
    if (k === "task_id" && typeof val === "string" && UUID.test(val)) return [{ label, value: "Mở việc", href: `/workhub?viec=${idToPath(val)}` }];
    return [{ label, value: cell(val) }];
  });
}

/** Settings the runner adds for itself: not something a person set, so not in the table (still in "Xem JSON"). */
const HIDDEN_INPUT = new Set(["labels"]);

/** The name of one field of a step's settings: a column code becomes the name of the column in the table the step writes to; any other key is labelled like the form. */
export const COLUMN_KEY = /^c_[A-Za-z0-9]+$/;
export const fieldLabel = (type: string, key: string, lk: Lookups, tableId: unknown, prefix = ""): string => (COLUMN_KEY.test(key) ? lk.column(tableId, key) : `${prefix}${labelOf(type, key)}`);

/** Rows of the input of a step: the names the person sees in the panel (table, column, list, person), never their codes. */
export function inputRows(type: string, v: unknown, lk: Lookups, tableId: unknown = isObj(v) ? v.table_id : undefined, prefix = "", depth = 0): { label: string; value: string }[] {
  if (!isObj(v)) return [];
  return Object.entries(v).flatMap(([k, val]) => {
    if (depth === 0 && HIDDEN_INPUT.has(k)) return [];
    if (isObj(val) && depth < 2 && Object.keys(val).length > 0) return inputRows(type, val, lk, tableId, k === "values" ? prefix : `${prefix}${labelOf(type, k)} › `, depth + 1);
    const label = fieldLabel(type, k, lk, tableId, prefix);
    const named = typeof val === "string" && val ? namedValue(type, k, val, lk) : null;
    return [{ label, value: named ?? cell(val) }];
  });
}

/** A step's input or output as a table of field and value; "Xem JSON" shows the raw text for the people who want it. */
export function IoTable({ value, nodeId, flow, lk, testid, kind }: { value: unknown; nodeId: string | null; flow: Flow | null; lk: Lookups | null; testid?: string; kind?: "input" }) {
  const [raw, setRaw] = useState(false);
  if (value == null) return <p className="text-xs text-muted-foreground" data-testid={testid}>Không có dữ liệu.</p>;
  const type = flow?.nodes.find((n) => n.id === nodeId)?.type;
  const rows: IoRow[] = kind === "input" && lk && type ? inputRows(type, value, lk) : rowsOf(isObj(value) ? value : { "Giá trị": value }, nodeId, flow, lk);
  return (
    <div className="flex flex-col gap-1.5" data-testid={testid}>
      {raw ? (
        <pre className="max-h-64 overflow-auto rounded-[10px] bg-muted p-2 text-[11px]">{pretty(value)}</pre>
      ) : rows.length === 0 ? <p className="text-xs text-muted-foreground">Không có dữ liệu.</p> : (
        <dl className="overflow-hidden rounded-[10px] border border-border-soft text-[13px]">
          {rows.map((r, i) => (
            <div key={i} className="flex gap-3 border-b border-border-soft px-3 py-1.5 last:border-b-0">
              <dt className="w-2/5 shrink-0 truncate text-muted-foreground" title={r.label}>{r.label}</dt>
              <dd className={cn("min-w-0 flex-1 [overflow-wrap:anywhere]", UUID.test(r.value) && "truncate font-mono text-xs text-muted-foreground")} title={UUID.test(r.value) ? r.value : undefined}>
                {r.href ? <a href={r.href} target="_blank" rel="noopener noreferrer" className="font-medium text-primary hover:underline" data-testid="io-open-task">{r.value}</a> : r.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <button type="button" onClick={() => setRaw(!raw)} className="self-start text-xs font-medium text-primary hover:underline">{raw ? "Xem dạng bảng" : "Xem JSON"}</button>
    </div>
  );
}

/** The message of a step error, in words. */
export const stepErrorText = (error: unknown): string => (isObj(error) && typeof error.message === "string" ? error.message : "Bước này gặp lỗi.");

/** The error of a step in words; the technical detail is folded away. */
export function StepError({ error, className }: { error: unknown; className?: string }) {
  const message = stepErrorText(error);
  return (
    <div className={cn("rounded-[10px] border border-bad-border bg-bad-bg px-3 py-2 text-sm text-bad", className)} role="note" data-testid="step-error">
      <p className="[overflow-wrap:anywhere]">{message}</p>
      <details className="mt-1">
        <summary className="cursor-pointer text-xs font-medium opacity-80">Chi tiết kỹ thuật</summary>
        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-[11px]">{pretty(error)}</pre>
      </details>
    </div>
  );
}
