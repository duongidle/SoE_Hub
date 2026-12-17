import { STATUS_LABEL } from "../workhub/model";

/**
 * What kind of value a field of a step holds, and so how it is entered (13K-E). One place decides it: the type of a column of a table, the type of
 * what an earlier step hands on, or a fixed set of words (the statuses of a task). The forms ask here, never decide by themselves.
 */
export interface Choice { value: string; label: string }
export type ValueKind =
  | { kind: "text" }
  | { kind: "number" }
  | { kind: "date" }
  | { kind: "datetime" }
  | { kind: "boolean" }
  | { kind: "person" }
  | { kind: "choice"; options: Choice[]; multi: boolean };

export const TEXT_KIND: ValueKind = { kind: "text" };

const NUMBER_TYPES = new Set(["number", "currency", "percent", "auto_number", "rating"]);
const DATETIME_TYPES = new Set(["datetime", "created_time", "modified_time", "field_modified", "next_task_due"]);
const PERSON_TYPES = new Set(["user", "created_by", "modified_by"]);

/** The kind of a column of a Datahub table. A select is written and read by the name of its option (the steps ask for labels). */
export function kindOfColumn(col: { type?: string; config?: { options?: { name: string }[] } } | undefined | null): ValueKind {
  const t = col?.type ?? "";
  if (t === "single_select" || t === "multi_select") return { kind: "choice", options: (col?.config?.options ?? []).map((o) => ({ value: o.name, label: o.name })), multi: t === "multi_select" };
  if (NUMBER_TYPES.has(t)) return { kind: "number" };
  if (t === "date") return { kind: "date" };
  if (DATETIME_TYPES.has(t)) return { kind: "datetime" };
  if (t === "checkbox") return { kind: "boolean" };
  if (PERSON_TYPES.has(t)) return { kind: "person" };
  return TEXT_KIND;
}

/** The kind of what a step hands on, by the type the catalog gives it (a column of a table has its own: `kindOfColumn`). */
export function kindOfOutputType(type: string | undefined): ValueKind {
  if (type === "number") return { kind: "number" };
  if (type === "date") return { kind: "date" };
  if (type === "datetime") return { kind: "datetime" };
  if (type === "boolean") return { kind: "boolean" };
  if (type === "person") return { kind: "person" };
  return TEXT_KIND;
}

const ORDER = ["eq", "neq", "gt", "gte", "lt", "lte", "contains", "not_contains", "starts_with", "ends_with", "empty", "not_empty", "in"];
const OPS: Record<string, string[]> = {
  text: ["eq", "neq", "contains", "not_contains", "starts_with", "ends_with", "empty", "not_empty"],
  number: ["eq", "neq", "gt", "gte", "lt", "lte", "empty", "not_empty"],
  boolean: ["eq", "neq"],
  person: ["contains", "not_contains", "empty", "not_empty"],
  single: ["eq", "neq", "in", "empty", "not_empty"],
  multi: ["contains", "not_contains", "empty", "not_empty"],
};
const opKey = (k: ValueKind): string => (k.kind === "date" || k.kind === "datetime" ? "number" : k.kind === "choice" ? (k.multi ? "multi" : "single") : k.kind);

/** The comparisons that make sense for a kind, in the order people expect. `keep`: the one already chosen (an older draft) stays in the list. */
export function opsOf(k: ValueKind, keep?: string): string[] {
  const ops = OPS[opKey(k)] ?? OPS.text!;
  return keep && !ops.includes(keep) && ORDER.includes(keep) ? [keep, ...ops] : ops;
}
/** The comparison to use after the kind changed: the same one when it still fits, else the first. */
export const keepOp = (k: ValueKind, op: string | undefined): string => (op && opsOf(k).includes(op) ? op : opsOf(k)[0]!);

/** How the right side of a rule is entered. */
export type Entry = "none" | "text" | "number" | "date" | "datetime" | "boolean" | "person" | "choice" | "choices";
export function entryOf(k: ValueKind, op: string): Entry {
  if (op === "empty" || op === "not_empty") return "none";
  if (k.kind === "choice") return op === "in" ? "choices" : "choice";
  return k.kind;
}

/** Same kind of value on both sides: a rule keeps its right side only then. */
export const sameKind = (a: ValueKind, b: ValueKind): boolean =>
  a.kind === b.kind && (a.kind !== "choice" || (b.kind === "choice" && a.multi === b.multi && a.options.map((o) => o.value).join("|") === b.options.map((o) => o.value).join("|")));

/** The options with the current value kept in sight when the list no longer has it (a draft made before the column was changed). */
export function withCurrent(options: Choice[], current: string): Choice[] {
  if (!current || current.includes("{") || options.some((o) => o.value === current)) return options;
  return [...options, { value: current, label: `${current} (không còn trong danh sách)` }];
}
/** "a, b" of a multiple choice <-> its list. */
export const splitChoices = (v: string): string[] => v.split(",").map((x) => x.trim()).filter(Boolean);
export const joinChoices = (xs: string[]): string => xs.join(", ");

const codes = (cs: string[], extra: Record<string, string> = {}): Choice[] => cs.map((c) => ({ value: c, label: STATUS_LABEL[c] ?? extra[c] ?? c }));
/** Fields of a step whose value is one of a fixed set of words (key: `type.key`); the words are the ones Workhub already uses for a task. */
export const FIXED_CHOICES: Record<string, Choice[]> = {
  "task.set_status.status": codes(["todo", "doing", "done", "wont_do", "cancelled", "reopen"], { reopen: "Mở lại" }),
  "trigger.task.status_changed.to_status": codes(["todo", "doing", "review", "done", "wont_do", "cancelled"]),
};
export const fixedChoicesOf = (type: string, key: string): Choice[] | undefined => FIXED_CHOICES[`${type}.${key}`];

/** What a field of a step wants from a variable, so the picker offers those first: a list, a date, or the id of a row / task / instalment. */
export type Want = "list" | "date" | { ids: string[] };
const ID_WANTS: Record<string, string[]> = {
  row_id: ["row_id", "deal_id"],
  task_id: ["task_id"],
  payment_id: ["payment_id", "strong_payment_id"],
  object_id: ["payment_id", "strong_payment_id"],
};
const DEAL_RECIPIENTS = new Set(["deal_leading", "deal_participants", "deal_leader"]);
/** The `want` of a field by its key (the row, the task, the instalment); undefined: any data. `parent`: the object the field sits in (a recipient of a deal wants a deal, not any row). */
export const wantOfKey = (key: string, parent?: Record<string, unknown>): Want | undefined => {
  if (key === "row_id" && typeof parent?.kind === "string" && DEAL_RECIPIENTS.has(parent.kind)) return { ids: ["deal_id"] };
  return ID_WANTS[key] ? { ids: ID_WANTS[key]! } : undefined;
};
/** The small word before the name of what is picked: "Của: Deal" for a row or deal; a task or an instalment is told by its own name ("Việc", "Đợt thanh toán"). */
export const refPrefix = (want: Want | undefined): string => {
  if (!want || typeof want === "string") return "Của";
  return want.ids.includes("task_id") || want.ids.includes("payment_id") ? "" : "Của";
};
/** The one variable to fill in by itself: only when exactly one fits (with several the person chooses). */
export const soleRef = <T,>(candidates: T[]): T | undefined => (candidates.length === 1 ? candidates[0] : undefined);
/** A link to the page of the Deals table, which a sample puts in a notice: shown as a name, not as a path. */
export const DEAL_LINK = /^\/quan-ly-deal\/[^/{}\s]+$/;

/** Does a field handed on by an earlier step fit what the box wants. The element of a loop (`item`) fits an id (a loop over rows or tasks). */
export function fieldFits(f: { path: string; type: string }, want: Want): boolean {
  const last = f.path.split(".").pop() ?? f.path;
  if (want === "list") return f.type === "list";
  if (want === "date") return f.type === "date" || f.type === "datetime";
  return want.ids.includes(last) || f.path === "item";
}
