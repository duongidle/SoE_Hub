import { ApiError } from "../../lib/api";
import { displayText, optionsOf, parseCellText, type Parsed } from "../../lib/datahub/cells";
import type { Column, Row } from "../../lib/datahub/types";
import type { FieldOut, FieldRegion, Task } from "./types";

/** Logic of the custom fields of Workhub (design 3.3) that has no screen in it: kept apart so it can be tested. */

export const REGION_LABEL: Record<FieldRegion, string> = { description: "Mô tả", result: "Kết quả", review: "Phiếu duyệt" };
export const REGIONS: FieldRegion[] = ["description", "result", "review"];

/** A field as the Datahub column code reads it (key `v`): the same display, parsing and options code runs on it. */
export function fieldColumn(f: Pick<FieldOut, "id" | "type" | "name" | "config" | "required" | "default_value" | "hint" | "position" | "version">): Column {
  return { id: f.id, key: "v", name: f.name, type: f.type, config: f.config, position: f.position, required: f.required, allow_edit: true, unique: false, default_value: f.default_value, description: f.hint, display: {}, version: f.version, calc: null } as unknown as Column;
}
const rowOf = (value: unknown): Row => ({ id: "v", data: { v: value } }) as unknown as Row;

export const isEmptyValue = (v: unknown): boolean => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

/** The text a value shows (select names, dates as dd/mm/yyyy). `people`: names of the people a user field holds. */
export function fieldDisplay(f: FieldOut, value: unknown, people: ReadonlyMap<string, string> = new Map()): string {
  if (isEmptyValue(value)) return "";
  if (f.type === "attachment") return Array.isArray(value) ? `${value.length} tệp` : "";
  return displayText(fieldColumn(f), rowOf(value), { people, linked: new Map() });
}

/** Typed text -> the value to send (Vietnamese dates and numbers read like in Datahub). */
export const parseFieldText = (f: FieldOut, text: string): Parsed => parseCellText(fieldColumn(f), text);
export const optionsOfField = (f: FieldOut) => optionsOf(fieldColumn(f));

/** What `required_fields_missing` carries: the region the step needs and the fields still empty. */
export interface MissingFields { region: FieldRegion; fields: { id: string; name: string }[] }
export function missingFromError(e: unknown): MissingFields | null {
  if (!(e instanceof ApiError) || e.code !== "validation_error" || e.details?.reason !== "required_fields_missing") return null;
  const fields = Array.isArray(e.details.fields) ? (e.details.fields as { id: string; name: string }[]) : [];
  return fields.length > 0 ? { region: (e.details.region as FieldRegion) ?? "result", fields } : null;
}

/** A group key is text; the display code wants the type of the stored value back. */
function typedKey(f: Pick<FieldOut, "type">, k: string): unknown {
  if (f.type === "checkbox") return k === "true";
  if (["number", "currency", "percent", "rating"].includes(f.type)) return Number(k);
  return k;
}

export interface FieldGroup { key: string; label: string; rows: Task[] }
export const NO_VALUE = "∅";

/** The values of a field as the list of group keys a task falls in (a multi-select puts a task in each of its values; none = `NO_VALUE`). */
export function keysOf(f: Pick<FieldOut, "type">, value: unknown): string[] {
  if (isEmptyValue(value)) return [NO_VALUE];
  if (Array.isArray(value)) return value.map(String);
  return [String(value)];
}

/**
 * Tasks grouped by the value of one field (design 9.2). Select fields give a group per option in the option order (empty groups kept, so a card can be dropped there),
 * other types one group per value seen, then "Chưa có giá trị" last. `labelOf` names a key (person names come from the caller).
 */
export function groupByField(f: FieldOut, rows: Task[], values: ReadonlyMap<string, unknown>, labelOf?: (key: string) => string): FieldGroup[] {
  const buckets = new Map<string, Task[]>();
  const options = optionsOfField(f);
  if (f.type === "single_select" || f.type === "multi_select") for (const o of options) buckets.set(o.id, []);
  buckets.set(NO_VALUE, []);
  for (const r of rows) {
    for (const k of keysOf(f, values.get(r.id))) {
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k)!.push(r);
    }
  }
  const label = (k: string): string => (k === NO_VALUE ? "Chưa có giá trị" : (options.find((o) => o.id === k)?.name ?? labelOf?.(k) ?? fieldDisplay(f, typedKey(f, k))) || k);
  const keys = [...buckets.keys()].filter((k) => k !== NO_VALUE);
  if (!(f.type === "single_select" || f.type === "multi_select")) keys.sort((a, b) => label(a).localeCompare(label(b), "vi", { numeric: true }));
  return [...keys, NO_VALUE].map((k) => ({ key: k, label: label(k), rows: buckets.get(k)! }));
}

/** What "field = ..." can be set to: the options of a select, Có/Không of a checkbox, else the values seen on the tasks (sorted by their text); then "Chưa có giá trị". */
export function valueChoices(f: FieldOut, values: ReadonlyMap<string, unknown>, labelOf?: (key: string) => string): { key: string; label: string }[] {
  const keys = new Set<string>();
  for (const v of values.values()) for (const k of keysOf(f, v)) if (k !== NO_VALUE) keys.add(k);
  const options = optionsOfField(f);
  const base: string[] = f.type === "single_select" || f.type === "multi_select" ? options.map((o) => o.id) : f.type === "checkbox" ? ["true", "false"] : [...keys];
  const label = (k: string): string => options.find((o) => o.id === k)?.name ?? labelOf?.(k) ?? (fieldDisplay(f, typedKey(f, k)) || k);
  const list = base.map((k) => ({ key: k, label: label(k) }));
  if (!(f.type === "single_select" || f.type === "multi_select" || f.type === "checkbox")) list.sort((a, b) => a.label.localeCompare(b.label, "vi", { numeric: true }));
  return [...list, { key: NO_VALUE, label: "Chưa có giá trị" }];
}

/** Kanban columns of a single-choice field: "Chưa có giá trị" first (like "Không có nhóm"), then one per option in the option order; ids `fld|<option id>`, `fld|none`. */
export function fieldBoardColumns(f: FieldOut, rows: Task[], values: ReadonlyMap<string, unknown>): { id: string; label: string; tasks: Task[] }[] {
  const groups = groupByField(f, rows, values);
  const none = groups.find((g) => g.key === NO_VALUE)!;
  return [{ id: "fld|none", label: none.label, tasks: none.rows }, ...groups.filter((g) => g.key !== NO_VALUE).map((g) => ({ id: `fld|${g.key}`, label: g.label, tasks: g.rows }))];
}

/** Rows kept by "field = value": `NO_VALUE` = empty. A multi-select keeps a task that holds the value among others. */
export function filterByField(f: FieldOut, rows: Task[], values: ReadonlyMap<string, unknown>, key: string): Task[] {
  return rows.filter((r) => keysOf(f, values.get(r.id)).includes(key));
}

/** Sorts rows by the shown text of a field (numbers and dates by their value, empty last). Stable: equal values keep their order. */
export function sortByField(f: FieldOut, rows: Task[], values: ReadonlyMap<string, unknown>, dir: "asc" | "desc", labelOf?: (key: string) => string): Task[] {
  const sortKey = (r: Task): string | number | null => {
    const v = values.get(r.id);
    if (isEmptyValue(v)) return null;
    if (typeof v === "number" || typeof v === "boolean") return Number(v);
    if (f.type === "single_select" || f.type === "multi_select") {
      const options = optionsOfField(f);
      const first = Array.isArray(v) ? v[0] : v;
      const i = options.findIndex((o) => o.id === first);
      return i < 0 ? options.length : i;
    }
    if (f.type === "user") return (labelOf?.(String(v)) ?? String(v)).toLowerCase();
    return String(v).toLowerCase();
  };
  const sign = dir === "asc" ? 1 : -1;
  return rows
    .map((r, i) => ({ r, i, k: sortKey(r) }))
    .sort((a, b) => {
      if (a.k === null || b.k === null) return a.k === b.k ? a.i - b.i : a.k === null ? 1 : -1;
      const c = typeof a.k === "number" && typeof b.k === "number" ? a.k - b.k : String(a.k).localeCompare(String(b.k), "vi", { numeric: true });
      return c !== 0 ? c * sign : a.i - b.i;
    })
    .map((x) => x.r);
}

/**
 * The ids of every visible field in the order the server wants (all three regions in one list) after `ids` were dragged into a new order inside `region`:
 * the slots of that region take the new order, the others stay where they are.
 */
export function reorderWithin(all: Pick<FieldOut, "id" | "region" | "position">[], region: FieldRegion, ids: string[]): string[] {
  const ordered = [...all].sort((a, b) => a.position - b.position);
  const queue = [...ids];
  return ordered.map((f) => (f.region === region ? (queue.shift() ?? f.id) : f.id));
}

/** Fields of one region that a task shows: hidden fields are kept only when they already hold a value. */
export const fieldsIn = <T extends FieldOut & { value?: unknown }>(all: T[], region: FieldRegion): T[] => all.filter((f) => f.region === region && (!f.hidden || !isEmptyValue(f.value)));

/** The fields of a region that must have a value and do not (what the screen marks). */
export const emptyRequired = <T extends FieldOut & { value?: unknown }>(all: T[], region: FieldRegion): T[] => all.filter((f) => f.region === region && f.required && !f.hidden && isEmptyValue(f.value));
