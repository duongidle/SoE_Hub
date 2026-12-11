import type { Column } from "@/lib/datahub/types";
import type { SourceColumn } from "./types";

/** The reserved name of the source "Việc" of the metric engine (design module10 5.5). */
export const WORKHUB_SOURCE = "workhub:tasks";

/** The Datahub column type each kind of value of the engine reads as, so the chart builder treats a column of the source like a column of a table. */
const TYPE_OF_KIND: Record<string, string> = { text: "text", number: "number", date: "date", datetime: "datetime", boolean: "checkbox", enum: "single_select", set: "multi_select", uuid: "user" };

/** A column of the source as the chart builder's `Column` (only what the builder reads: key, name, type, options). */
export function sourceColumnToColumn(c: SourceColumn, position: number): Column {
  return {
    id: `workhub:${c.key}`, key: c.key, name: c.name, type: TYPE_OF_KIND[c.kind] ?? "text",
    config: c.options ? { options: c.options.map((o) => ({ id: o.id, name: o.name })) } : {},
    position, required: false, unique: false, default_value: null, description: null, display: {}, version: 1, calc: null,
  } as Column;
}
