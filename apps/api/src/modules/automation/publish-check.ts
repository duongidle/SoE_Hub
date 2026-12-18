import { z } from "zod";
import { AUTOMATION_MAX_NODES, configReferences, FlowSchema, isTriggerType, type Flow, type FlowNode } from "@soe/shared";
import type { Operation } from "../../core/types";
import { checkFormula, formulaNodeIds } from "./expressions";
import { issueReason, nodeDef, viIssue, type IssueReason } from "./node-catalog";
import { isOperationOfferedToAutomation } from "./policy";

/** One problem of a flow. `node_id` is null for a problem of the whole flow; `path` points into the node config (`values.c_ab12`). */
export interface FlowIssue {
  node_id: string | null;
  path: string;
  code: string;
  message: string;
  /** For a field left empty, not chosen or of the wrong kind: lets the page word it itself (see `issueReason`). */
  reason?: IssueReason;
}

export interface CheckEnv {
  operation(name: string): Operation | undefined;
}

/** What a person calls a branch (the same words as the canvas). */
const HANDLE_WORDS: Record<string, string> = { true: "Nếu đúng", false: "Nếu không", body: "Với mỗi phần tử", done: "Sau khi lặp xong" };
const issue = (node_id: string | null, code: string, message: string, path = "", reason?: IssueReason): FlowIssue => ({ node_id, path, code, message, ...(reason ? { reason } : {}) });

/** Structure only (what saving a draft needs): known types, ids, at most 60 nodes. Returns the parsed flow or the problems. */
export function parseFlowStructure(raw: unknown): { ok: true; flow: Flow } | { ok: false; issues: FlowIssue[] } {
  const p = FlowSchema.safeParse(raw);
  if (p.success) {
    const ids = new Set<string>();
    const issues: FlowIssue[] = [];
    for (const n of p.data.nodes) {
      if (ids.has(n.id)) issues.push(issue(n.id, "duplicate_id", `Mã bước ${n.id} bị trùng.`));
      ids.add(n.id);
    }
    return issues.length ? { ok: false, issues } : { ok: true, flow: p.data };
  }
  return { ok: false, issues: p.error.issues.map((i) => issue(null, "invalid_flow", viIssue(i), i.path.join("."))) };
}

/** Every variable and formula reference written in a config: [node id, where]. Code and samples are not scanned. The walker is shared with the builder. */
const referencesOf = (config: unknown) => configReferences(config, (source) => ({ ids: formulaNodeIds(source), error: checkFormula(source) }));

/**
 * Checks a flow before it can be published (design module13 8.6): exactly one trigger; a tree without loops or orphan nodes; every required cell filled;
 * every variable and formula reference points at a step above the node; no operation an automation may not call; at most 60 nodes.
 */
export function checkFlow(raw: unknown, env: CheckEnv, kind?: "tree" | "personal"): FlowIssue[] {
  const parsed = parseFlowStructure(raw);
  if (!parsed.ok) return parsed.issues;
  const { nodes, edges } = parsed.flow;
  const issues: FlowIssue[] = [];
  if (nodes.length === 0) return [issue(null, "empty", "Chưa có bước nào.")];
  if (nodes.length > AUTOMATION_MAX_NODES) issues.push(issue(null, "too_many_nodes", `Tối đa ${AUTOMATION_MAX_NODES} bước.`));

  const byId = new Map<string, FlowNode>(nodes.map((n) => [n.id, n]));
  const triggers = nodes.filter((n) => isTriggerType(n.type));
  if (triggers.length !== 1) issues.push(issue(null, "trigger_count", triggers.length === 0 ? "Chưa có Kích hoạt." : "Chỉ được có một Kích hoạt."));

  // edges
  const inbound = new Map<string, number>();
  const outHandles = new Map<string, Set<string>>();
  for (const e of edges) {
    const src = byId.get(e.source);
    const dst = byId.get(e.target);
    if (!src || !dst) {
      issues.push(issue(null, "edge_unknown_node", `Đường nối ${e.source} → ${e.target} trỏ tới bước không tồn tại.`));
      continue;
    }
    if (isTriggerType(dst.type)) issues.push(issue(dst.id, "trigger_has_input", "Kích hoạt không nhận bước đứng trước."));
    inbound.set(dst.id, (inbound.get(dst.id) ?? 0) + 1);
    const handles = nodeDef(src.type)?.handles ?? [];
    const key = e.handle ?? "";
    if (handles.length === 0 ? e.handle !== null : e.handle === null || !handles.includes(e.handle)) issues.push(issue(src.id, "edge_handle", handles.length === 0 ? "Bước này không có nhánh để nối." : e.handle === null ? "Đường nối ra khỏi bước này chưa thuộc nhánh nào." : `Bước này không có nhánh ${HANDLE_WORDS[e.handle] ?? e.handle}.`));
    const used = outHandles.get(src.id) ?? new Set<string>();
    if (used.has(key)) issues.push(issue(src.id, "edge_duplicate", handles.length ? `Nhánh ${HANDLE_WORDS[key] ?? key} chỉ nối được một bước.` : "Bước này chỉ nối được một bước kế tiếp."));
    used.add(key);
    outHandles.set(src.id, used);
  }
  for (const [id, n] of inbound) if (n > 1) issues.push(issue(id, "merge_not_allowed", "Mỗi bước chỉ nhận một bước đứng trước."));

  // reachability and ancestors (a reference may only point above the node)
  const children = new Map<string, string[]>();
  for (const e of edges) if (byId.has(e.source) && byId.has(e.target)) children.set(e.source, [...(children.get(e.source) ?? []), e.target]);
  const ancestors = new Map<string, Set<string>>();
  const root = triggers.length === 1 ? triggers[0]!.id : null;
  if (root) {
    const stack: [string, Set<string>][] = [[root, new Set()]];
    while (stack.length) {
      const [id, above] = stack.pop()!;
      if (ancestors.has(id)) {
        issues.push(issue(id, "cycle", "Có đường nối ngược về bước trước đó."));
        continue;
      }
      ancestors.set(id, above);
      const next = new Set(above).add(id);
      for (const c of children.get(id) ?? []) stack.push([c, next]);
    }
    for (const n of nodes) if (!ancestors.has(n.id)) issues.push(issue(n.id, "orphan", "Bước này chưa nối với Kích hoạt."));
  }

  // per node: config, retry, references, operation
  for (const n of nodes) {
    const d = nodeDef(n.type);
    if (!d) continue;
    const cfg = d.config.safeParse(n.config);
    if (!cfg.success) for (const i of cfg.error.issues) issues.push(issue(n.id, "config_invalid", viIssue(i), i.path.join("."), issueReason(i)));
    if (n.on_error?.mode === "retry" && !d.retryable) issues.push(issue(n.id, "retry_not_allowed", "Bước ghi dữ liệu không thử lại được. Chọn Dừng hoặc Bỏ qua."));
    if (n.on_error && !d.onError) issues.push(issue(n.id, "on_error_not_allowed", "Kích hoạt không có mục Khi bước này lỗi."));
    for (const r of referencesOf(n.config)) {
      if (r.formulaError) {
        issues.push(issue(n.id, "formula_invalid", r.formulaError, r.path));
        continue;
      }
      if (!byId.has(r.nodeId)) issues.push(issue(n.id, "variable_unknown_node", `Biến trỏ tới bước "${r.nodeId}" không tồn tại.`, r.path));
      else if (r.nodeId === n.id ? !isTriggerType(n.type) : !(ancestors.get(n.id)?.has(r.nodeId) ?? false)) issues.push(issue(n.id, "variable_not_above", `Biến trỏ tới bước "${r.nodeId}" chưa chạy trước bước này.`, r.path));
    }
    if (n.type === "operation.call" && typeof n.config.operation === "string") {
      const op = env.operation(n.config.operation);
      const ok = isOperationOfferedToAutomation(op);
      if (!ok.allowed) issues.push(issue(n.id, ok.reason === "no_menu" && !op ? "operation_unknown" : "operation_forbidden", ok.message, "operation"));
    }
    if (n.type === "notify.send" && n.config.mandatory === true && kind === "personal") issues.push(issue(n.id, "mandatory_tree_only", "Thông báo mà người nhận không tắt được chỉ dùng trong automation Quản lý Deal.", "mandatory"));
    if (n.type === "http.request" && n.config.sign_hmac === true && !n.config.connection_id) issues.push(issue(n.id, "hmac_needs_connection", "Ký HMAC cần chọn khoá API.", "connection_id"));
    if (n.type === "webhook.respond" && triggers[0]?.type !== "trigger.webhook") issues.push(issue(n.id, "respond_without_webhook", "Trả lời webhook chỉ dùng khi Kích hoạt là Webhook vào."));
  }
  return issues;
}

export const FlowIssueSchema = z.object({ node_id: z.string().nullable(), path: z.string(), code: z.string(), message: z.string(), reason: z.enum(["blank", "pick", "type"]).optional() });
