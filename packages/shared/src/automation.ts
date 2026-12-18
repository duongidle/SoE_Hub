import { z } from "zod";

/**
 * Automation (design module13): the shape of a flow and the limits shared by the server and the web builder.
 * The flow is a tree: one trigger at the root, steps below it, a condition has two branches ("true" / "false"), a loop has two ("body" / "done").
 */
export const AUTOMATION_FORMAT = "soe-automation/1";
export const AUTOMATION_MAX_NODES = 60;
export const AUTOMATION_MAX_PERSONAL_DEFAULT = 20;
export const AUTOMATION_KINDS = ["tree", "personal"] as const;
export type AutomationKind = (typeof AUTOMATION_KINDS)[number];
export const AUTOMATION_STATUSES = ["draft", "active", "paused"] as const;
export type AutomationStatus = (typeof AUTOMATION_STATUSES)[number];
export const RUN_STATUSES = ["queued", "running", "waiting", "succeeded", "failed", "skipped", "cancelled"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const TRIGGER_TYPES = [
  "trigger.row.created",
  "trigger.row.updated",
  "trigger.row.changed",
  "trigger.row.deleted",
  "trigger.deal.status_changed",
  "trigger.deal.payment_confirmed",
  "trigger.deal.participants_changed",
  "trigger.form.submitted",
  "trigger.task.created",
  "trigger.task.status_changed",
  "trigger.task.decided",
  "trigger.date_offset",
  "trigger.schedule",
  "trigger.webhook",
  "trigger.manual",
  "trigger.sheet.row_added",
] as const;

export const STEP_TYPES = [
  "logic.condition",
  "logic.filter",
  "logic.loop",
  "logic.delay",
  "logic.set_variable",
  "logic.stop",
  "data.row.find_one",
  "data.row.find_many",
  "data.row.create",
  "data.row.update",
  "data.row.upsert",
  "data.row.delete",
  "deal.upsert",
  "payment.match",
  "payment.confirm",
  "task.create",
  "task.apply_template",
  "task.set_status",
  "comment.create",
  "notify.send",
  "operation.call",
  "http.request",
  "webhook.respond",
  "code.js",
  "sheet.row.find_one",
  "sheet.row.create",
  "sheet.row.update",
] as const;

/** The kinds a cell of a Google Sheet can be written as (design module13 16.3): none given = a number or a boolean stays, anything else is text. */
export const SHEET_CELL_KINDS = ["text", "number", "boolean", "date", "datetime"] as const;
export type SheetCellKind = (typeof SHEET_CELL_KINDS)[number];

export const NODE_TYPES = [...TRIGGER_TYPES, ...STEP_TYPES] as const;
export type NodeType = (typeof NODE_TYPES)[number];
export const isTriggerType = (t: string): boolean => t.startsWith("trigger.");

export const EDGE_HANDLES = ["true", "false", "body", "done"] as const;
export type EdgeHandle = (typeof EDGE_HANDLES)[number];

/** What to do when a step fails (module13 6.7). */
export const OnErrorSchema = z.object({ mode: z.enum(["stop", "skip", "retry"]).default("stop"), retries: z.number().int().min(1).max(3).default(3) });

export const FlowNodeSchema = z.object({
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/, "Mã bước gồm chữ, số, gạch, tối đa 32 ký tự."),
  type: z.enum(NODE_TYPES),
  label: z.string().trim().max(120).default(""),
  config: z.record(z.string(), z.unknown()).default({}),
  on_error: OnErrorSchema.optional(),
});
export const FlowEdgeSchema = z.object({
  source: z.string(),
  target: z.string(),
  handle: z.enum(EDGE_HANDLES).nullable().default(null),
});
/** The structure of a flow. Cheap to check, so the draft can be saved while a node is half configured; the config is checked at publish (`publish_check`). */
export const FlowSchema = z.object({
  nodes: z.array(FlowNodeSchema).max(AUTOMATION_MAX_NODES, `Một luồng tối đa ${AUTOMATION_MAX_NODES} bước.`),
  edges: z.array(FlowEdgeSchema).max(AUTOMATION_MAX_NODES * 2),
});
export type Flow = z.output<typeof FlowSchema>;
export type FlowNode = z.output<typeof FlowNodeSchema>;
export type FlowEdge = z.output<typeof FlowEdgeSchema>;
export const EMPTY_FLOW: Flow = { nodes: [], edges: [] };

/** Settings of one automation (module13 4, "Cài đặt"). */
export const AutomationSettingsSchema = z.object({
  /** Run again for the same record when it changes again. */
  rerun_same_record: z.boolean().default(true),
  /** Ignore changes this automation made itself. */
  ignore_own_changes: z.boolean().default(true),
  /** Run on rows written by a bulk import. */
  include_bulk_import: z.boolean().default(false),
  /** Runs per hour; over it the automation pauses itself (module13 8.3). */
  hourly_cap: z.number().int().min(1).max(100000).default(1000),
  /** `immediately`: one notice per hour at most. */
  notify_on_error: z.enum(["immediately", "off"]).default("immediately"),
});
export type AutomationSettings = z.output<typeof AutomationSettingsSchema>;

/** The text of a variable: `{<node id>.<path>}`; the path is dot separated, a list index is `[0]` or `.0`. */
const VARIABLE_SOURCE = "\\{([A-Za-z][A-Za-z0-9_-]{0,31})\\.([A-Za-z0-9_.\\[\\]-]+)\\}";
export interface VariableRef {
  raw: string;
  nodeId: string;
  path: string;
  start: number;
  end: number;
}
export function findVariables(text: string): VariableRef[] {
  const re = new RegExp(VARIABLE_SOURCE, "g");
  const out: VariableRef[] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) out.push({ raw: m[0], nodeId: m[1]!, path: m[2]!, start: m.index, end: m.index + m[0].length });
  return out;
}

/** Keys whose text is not scanned for variables (code, samples): a `{a.b}` there is just text. */
export const NO_VARIABLE_KEYS: ReadonlySet<string> = new Set(["code", "sample", "response_sample", "output_sample"]);

export interface ConfigReference {
  nodeId: string;
  /** Where in the config (`values.c_ab12`). */
  path: string;
  formulaError?: string;
}
/**
 * Every variable and formula reference written in a config: the one walker used by the publish check (server) and by the builder (which steps may move where).
 * `formula` reads a formula text and returns the node ids it refers to, or an error text; it is injected because the formula compiler is not part of this package.
 */
export function configReferences(value: unknown, formula: (source: string) => { ids: string[]; error?: string | null }, path: string[] = [], out: ConfigReference[] = []): ConfigReference[] {
  if (typeof value === "string") {
    for (const r of findVariables(value)) out.push({ nodeId: r.nodeId, path: path.join(".") });
  } else if (Array.isArray(value)) value.forEach((x, i) => configReferences(x, formula, [...path, String(i)], out));
  else if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (o.mode === "formula" && typeof o.formula === "string") {
      const f = formula(o.formula);
      if (f.error) out.push({ nodeId: "", path: [...path, "formula"].join("."), formulaError: f.error });
      for (const id of f.ids) out.push({ nodeId: id, path: [...path, "formula"].join(".") });
    }
    for (const [k, v] of Object.entries(o)) if (!NO_VARIABLE_KEYS.has(k) && !(k === "formula" && o.mode === "formula")) configReferences(v, formula, [...path, k], out);
  }
  return out;
}
