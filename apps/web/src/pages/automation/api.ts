import { useQuery } from "@tanstack/react-query";
import type { AutomationKind, AutomationSettings, AutomationStatus, EdgeHandle, FixHint, Flow, NodeType, RunStatus } from "@soe/shared";
import { api, apiList, qs } from "@/lib/api";
import { getTable, listDatahubs } from "@/lib/datahub/api";
import { listForms } from "../form/model";
import type { ValueKind } from "./field-kinds";
import { useMyLists, useTemplates } from "../workhub/api";

/** Every automation query key starts with this, so one invalidate refreshes the screen. */
export const AU = "automation";

export interface AutoSummary {
  id: string;
  kind: AutomationKind;
  name: string;
  description: string | null;
  status: AutomationStatus;
  paused_reason: string | null;
  owner_user_id: string | null;
  tree_manager_id: string | null;
  owner_name: string | null;
  node_count: number;
  published_version: number | null;
  version: number;
  created_at: string;
  updated_at: string;
  /** The latest run that people see (null: never ran) and the failed runs of the last 24 hours, from the list itself. */
  last_run_at: string | null;
  failed_24h: number;
  runs_24h: number;
  /** The last 20 runs that people see, oldest first (the strip of dots on the list). */
  recent_runs: RunStatus[];
  /** Failed runs in a row at the newest end (from the server). */
  fail_streak: number;
  /** The trigger of the running version (the draft before it is published); the list prints its sentence from this. */
  trigger: { id: string; type: string; label?: string; config: Record<string, unknown> } | null;
  /** The first steps after the trigger, in the order the flow runs them (at most two); `node_count` says how many more there are. */
  steps: { id: string; type: string; label?: string; config: Record<string, unknown> }[];
  /** A sample automation the tree got by itself. */
  from_sample: boolean;
  /** A never-published draft: how many cells `publish_check` still finds empty (null: published). */
  fill_gaps: number | null;
  /** When a running schedule automation fires next (null: not scheduled). */
  next_run_at: string | null;
}
export interface AutoDetail extends AutoSummary {
  /** The Deals table of the tree (a deal trigger's sample row comes from it); null: none. */
  deals_table_id: string | null;
  settings: AutomationSettings;
  draft: Flow;
  draft_etag: string;
}
export interface OutputField {
  path: string;
  label: string;
  type: string;
  children?: OutputField[];
  /** Made by the web from the type of a column (the server only knows `type`): how a value of this field is entered. */
  kind?: ValueKind;
  dynamic?: { kind: "table_columns"; table_id: string | null } | { kind: "sheet_columns"; source_id: string | null; sheet_id: number | null } | { kind: "operation_output"; operation: string | null } | { kind: "json_sample"; sample: unknown };
}
export interface JsonSchema {
  type?: string;
  format?: string;
  enum?: string[];
  const?: string;
  default?: unknown;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  oneOf?: JsonSchema[];
  anyOf?: JsonSchema[];
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  description?: string;
  propertyNames?: unknown;
}
export interface CatalogNode {
  type: NodeType;
  group: string;
  /** The app of a trigger (and of a step that belongs to one, like Google Sheet); the server says it. */
  app: string | null;
  app_label: string | null;
  label: string;
  description: string;
  handles: EdgeHandle[];
  on_error: boolean;
  retryable: boolean;
  config_schema: JsonSchema | null;
  output_fields: OutputField[];
}
export interface Catalog {
  groups: { key: string; label: string }[];
  /** The apps of the trigger picker, in the order to show them. */
  apps: { key: string; label: string }[];
  limits: { max_nodes: number };
  nodes: CatalogNode[];
  /** `label` and `group_label` are Vietnamese, made by the server (the menu the operation belongs to). */
  operations: { name: string; summary: string; kind: string; label: string; group: string; group_label: string; /** The app of the step picker: a group of the step kinds when it is the same thing (Workhub), else the menu (Knowledge). */ app: string; app_label: string }[];
  operation_detail?: { name: string; summary: string; input_schema: JsonSchema | null; output_schema: JsonSchema | null } | null;
  output_fields?: OutputField[] | null;
}
export interface FlowIssue {
  node_id: string | null;
  path: string;
  code: string;
  message: string;
  /** Set by the server for a field left empty, not chosen or of the wrong kind. */
  reason?: "blank" | "pick" | "type";
}
export interface RunBrief {
  id: string;
  automation_id: string;
  status: RunStatus;
  created_at: string;
  finished_at: string | null;
}
export interface TestStep {
  node_id: string;
  type: string;
  label: string;
  iteration: number;
  status: string;
  input: unknown;
  output: unknown;
  error: unknown;
  attempts: number;
  started_at: string;
  finished_at: string;
  /** How to fix a failed step, a fixed sentence picked by its error code (null: not failed, or no known fix). */
  hint: FixHint | null;
}
export interface TestResult {
  status: "succeeded" | "failed" | "skipped";
  reason: string | null;
  rolled_back: true;
  steps: TestStep[];
}
export interface PublishResult {
  id: string;
  version: number;
  version_id: string;
  status: AutomationStatus;
  webhooks: { node_id: string; path: string; secret: string }[];
}
export interface VersionBrief {
  id: string;
  version: number;
  published_by: string | null;
  published_by_name: string | null;
  published_at: string;
  is_current: boolean;
}
export interface TemplateInfo {
  key: string;
  name: string;
  description: string;
  to_fill: string[];
  node_count: number;
  trigger_type: string | null;
}
export interface ConnectionBrief {
  id: string;
  kind: AutomationKind;
  name: string;
  auth_kind: "api_key_header" | "bearer" | "basic";
  header_name: string | null;
  owner_user_id: string | null;
  tree_manager_id: string | null;
  owner_name: string | null;
  /** The value of the key is never sent back: this is always true. */
  has_secret: true;
  /** Automations that use it. */
  used_by: number;
  created_at: string;
  version: number;
}
export interface RunOut {
  id: string;
  automation_id: string;
  automation_name: string;
  kind: AutomationKind;
  status: RunStatus;
  reason: string | null;
  trigger: unknown;
  chain_depth: number;
  version: number | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  dismissed: boolean;
  /** What started it as a sentence and the name in it to set in bold (both from the server). */
  event_text: string;
  event_subject: string | null;
  steps_done: number;
  steps_total: number;
}
export interface RunStepOut {
  node_id: string;
  iteration: number;
  status: string;
  input: unknown;
  output: unknown;
  error: unknown;
  attempts: number;
  started_at: string | null;
  finished_at: string | null;
  hint: FixHint | null;
}
export interface RunDetail extends RunOut {
  steps: RunStepOut[];
  /** The flow of the version that ran (null when the version is gone). */
  flow: Flow | null;
}
export interface PausedBrief {
  id: string;
  name: string;
  kind: AutomationKind;
  paused_reason: string | null;
  updated_at: string;
}
/** Failed runs of one automation, one step and one error, as one item. */
export interface AttentionGroup {
  key: string;
  count: number;
  first_at: string;
  run_ids: string[];
  latest: RunOut;
  step_name: string | null;
  error_code: string | null;
  hint: FixHint | null;
}
export interface Attention {
  groups: AttentionGroup[];
  paused: PausedBrief[];
}
export interface WebhookInfo {
  node_id: string;
  label: string;
  path: string;
  url: string;
}

export const auKeys = {
  list: (scope: string) => [AU, "list", scope] as const,
  one: (id: string) => [AU, "one", id] as const,
  catalog: [AU, "catalog"] as const,
  operation: (name: string) => [AU, "operation", name] as const,
  versions: (id: string) => [AU, "versions", id] as const,
  version: (id: string) => [AU, "version", id] as const,
  templates: [AU, "templates"] as const,
  runs: [AU, "runs"] as const,
  runList: (p: Record<string, string | number | boolean | undefined>) => [AU, "runs", "list", p] as const,
  run: (id: string) => [AU, "runs", "one", id] as const,
  attention: [AU, "attention"] as const,
  health: [AU, "health"] as const,
  connections: [AU, "connections"] as const,
  webhooks: (id: string) => [AU, "webhooks", id] as const,
  check: (id: string) => [AU, "check", id] as const,
};

export const listAutomations = (scope: "all" | "mine" | "tree" = "all") => apiList<AutoSummary>(`/automations${qs({ scope })}`).then((p) => p.data);
export const getAutomation = (id: string) => api<AutoDetail>("GET", `/automations/${id}`);
export const useCatalog = () => useQuery({ queryKey: auKeys.catalog, queryFn: () => api<Catalog>("GET", "/automation-node-catalog"), staleTime: 5 * 60_000 });
export const useOperationDetail = (name: string | null) =>
  useQuery({ queryKey: auKeys.operation(name ?? ""), enabled: !!name, staleTime: 5 * 60_000, queryFn: () => api<Catalog>("GET", `/automation-node-catalog${qs({ operation: name })}`).then((c) => c.operation_detail ?? null) });

/** A Google Sheet file chosen for automations: the picker's own Google account reads and writes it. */
export interface SheetSource {
  id: string;
  kind: "tree" | "personal";
  name: string;
  file_id: string;
  url: string;
  owner_user_id: string | null;
  tree_manager_id: string | null;
  picked_by: string;
  picked_by_name: string | null;
  picked_by_me: boolean;
  version: number;
  created_at: string;
}
export interface SheetTab { sheet_id: number; title: string; rows: number; columns: number }
export interface SheetColumns { sheet_id: number; title: string; columns: { name: string; letter: string; position: number }[]; duplicates: string[] }
export const auSheet = { sources: [AU, "sheet-sources"] as const, tabs: (id: string) => [AU, "sheet-tabs", id] as const, columns: (id: string, sheet: number) => [AU, "sheet-columns", id, sheet] as const };
export const useSheetSources = (enabled = true) => useQuery({ queryKey: auSheet.sources, enabled, staleTime: 30_000, queryFn: () => apiList<SheetSource>("/automation-sheet-sources").then((p) => p.data) });
export const useSheetTabs = (id: string | null) => useQuery({ queryKey: auSheet.tabs(id ?? ""), enabled: !!id, staleTime: 60_000, retry: false, queryFn: () => api<{ name: string; tabs: SheetTab[] }>("GET", `/automation-sheet-sources/${id}/tabs`) });
export const useSheetColumns = (id: string | null, sheet: number | null) => useQuery({ queryKey: auSheet.columns(id ?? "", sheet ?? -1), enabled: !!id && sheet !== null, staleTime: 60_000, retry: false, queryFn: () => api<SheetColumns>("GET", `/automation-sheet-sources/${id}/columns${qs({ sheet_id: sheet })}`) });
export const useTemplateList = (enabled = true) => useQuery({ queryKey: auKeys.templates, enabled, staleTime: 5 * 60_000, queryFn: () => api<{ items: TemplateInfo[] }>("GET", "/automation-templates").then((r) => r.items) });
export const useConnections = () => useQuery({ queryKey: auKeys.connections, queryFn: () => apiList<ConnectionBrief>("/automation-connections").then((p) => p.data), staleTime: 30_000 });
/** "Cần xử lý": failed runs not yet dismissed and automations that were paused. The count on the menu is both lists together. */
export const useAttention = (enabled = true) =>
  useQuery({ queryKey: auKeys.attention, enabled, staleTime: 60_000, queryFn: () => api<Attention>("GET", `/automation-attention${qs({ limit: 200 })}`) });
/** "312 lượt trong 24 giờ · 97% chạy tốt": counted by the server over the automations the viewer sees. */
export const useHealth = () => useQuery({ queryKey: auKeys.health, staleTime: 60_000, queryFn: () => api<{ runs_24h: number; failed_24h: number; ok_percent: number | null }>("GET", "/automation-health") });
export const attentionCount = (a: Attention | undefined): number => (a ? a.groups.length + a.paused.length : 0);

/** One datahub list with its tables (names for the pickers and the node summaries). */
export const useDatahubTables = () =>
  useQuery({
    queryKey: [AU, "tables"],
    staleTime: 60_000,
    queryFn: async () => (await listDatahubs("all")).flatMap((d) => d.tables.map((t) => ({ id: t.id, name: t.name, datahub: d.name }))),
  });
/** Names of tables and columns for sentences, from the server (it reads the Deals table of a tree for everyone who sees an automation that uses it). */
export const useTableNames = (ids: string[]) =>
  useQuery({
    queryKey: [AU, "table-names", ids.join()],
    enabled: ids.length > 0,
    staleTime: 60_000,
    queryFn: () => api<{ tables: { id: string; name: string; deal_tree: string | null; columns: { key: string; name: string; type: string; options: string[] }[] }[] }>("GET", `/automation-table-names?table_ids=${ids.join(",")}`).then((r) => r.tables),
  });
/**
 * The columns of a table as the forms need them (key, name, type, the options of a select). A table the person cannot open (the Deals table of a tree seen by an Admin)
 * is read from the names of the tables the visible automations use, so a rule on its status column still offers its options.
 */
export async function loadColumns(tableId: string): Promise<{ key: string; name: string; type: string; config: { options: { name: string }[] } }[]> {
  try {
    return (await getTable(tableId)).columns as never;
  } catch {
    const r = await api<{ tables: { id: string; columns: { key: string; name: string; type: string; options: string[] }[] }[] }>("GET", `/automation-table-names?table_ids=${tableId}`);
    return (r.tables[0]?.columns ?? []).map((c) => ({ key: c.key, name: c.name, type: c.type, config: { options: c.options.map((name) => ({ name })) } }));
  }
}
export const useTableColumns = (tableId: string | null | undefined) => useQuery({ queryKey: [AU, "columns", tableId], enabled: !!tableId, staleTime: 60_000, queryFn: () => loadColumns(tableId!) });
export const useFormList = () => useQuery({ queryKey: [AU, "forms"], staleTime: 60_000, queryFn: () => listForms(false) });
export { useMyLists, useTemplates };

export const saveDraft = (id: string, etag: string, flow: Flow) => api<{ id: string; etag: string; node_count: number; saved_at: string }>("PUT", `/automations/${id}/draft`, { etag, flow });
export const checkPublish = (id: string) => api<{ ok: boolean; issues: FlowIssue[] }>("GET", `/automations/${id}/publish-check`);
export const publish = (id: string, etag: string) => api<PublishResult>("POST", `/automations/${id}/publish`, { etag });
export const setStatus = (id: string, status: "active" | "paused") => api<{ id: string; status: AutomationStatus }>("POST", `/automations/${id}/status`, { status });
export const testDraft = (id: string, body: { sample: { row_id?: string; payload?: unknown }; node_id?: string }) => api<TestResult>("POST", `/automations/${id}/test`, body);
