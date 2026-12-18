import { AppError, type Flow, type FlowNode } from "@soe/shared";
import type { Executor } from "@soe/db";
import type { Config } from "../../config";
import { nodeDef } from "./node-catalog";
import type { FlowIssue } from "./publish-check";
import { loadSource, loadSourceAny, openSheet, readHeader, reasonOf, SOURCE_FORBIDDEN, SOURCE_GONE, sourcesOfFlow, sourceUsable, type Memo } from "./sheet";

/** The checks of the Sheet nodes of a flow that need the database (and Google): who may use a source, and whether the tab and the columns are there (design module13 16.2, 16.3). */
type Scope = { kind: string; ownerUserId: string | null; treeManagerId: string | null };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * On saving a draft (and creating, importing): a node may only name a source of the automation's own scope. A source that was deleted but is in scope stays (publishing says it is gone);
 * a made-up id, another person's source or another tree's source is refused. Same rule when it is published and when it runs.
 */
export async function assertSourcesInScope(db: Executor, auto: Scope, flow: Flow): Promise<void> {
  for (const [nodeId, id] of sourcesOfFlow(flow)) {
    const src = UUID.test(id) ? await loadSourceAny(db, id) : null;
    if (!src || !sourceUsable(auto, src)) throw new AppError("validation_error", SOURCE_FORBIDDEN, { reason: "sheet_source_forbidden", node_id: nodeId });
  }
}

const isSheetNode = (n: FlowNode): boolean => n.type.startsWith("sheet.") || n.type === "trigger.sheet.row_added";
/** [path, column name] a node needs in row 1. */
function columnsOf(n: FlowNode, c: Record<string, unknown>): [string, string][] {
  const out: [string, string][] = [];
  if ((n.type === "sheet.row.find_one" || n.type === "sheet.row.update") && typeof c.column === "string") out.push(["column", c.column]);
  if ((n.type === "sheet.row.create" || n.type === "sheet.row.update") && c.values && typeof c.values === "object") for (const k of Object.keys(c.values)) out.push([`values.${k}`, k]);
  return out;
}

export async function sheetIssues(db: Executor, cfg: Config, auto: Scope, flow: Flow): Promise<FlowIssue[]> {
  const out: FlowIssue[] = [];
  const memo: Memo = new Map();
  const add = (node_id: string, path: string, code: string, message: string) => out.push({ node_id, path, code, message });
  for (const n of flow.nodes) {
    if (!isSheetNode(n)) continue;
    const def = nodeDef(n.type);
    const parsed = def?.config.safeParse(n.config);
    if (!parsed?.success) continue; // the shape is reported by the plain check
    const c = parsed.data as Record<string, unknown>;
    const src = await loadSource(db, c.source_id as string);
    if (!src) {
      add(n.id, "source_id", "sheet_source_gone", SOURCE_GONE);
      continue;
    }
    if (!sourceUsable(auto, src)) {
      add(n.id, "source_id", "sheet_source_forbidden", SOURCE_FORBIDDEN);
      continue;
    }
    try {
      const sheet = await openSheet(db, cfg, src, c.sheet_id as number, memo);
      const h = await readHeader(sheet, memo);
      if (h.duplicates.length) add(n.id, "sheet_id", "sheet_column_duplicate", `Trang tính có cột trùng tên: ${h.duplicates.join(", ")}. Đổi tên ở dòng 1.`);
      for (const [path, name] of columnsOf(n, c)) if (!h.index.has(name.trim())) add(n.id, path, "sheet_column_missing", `Không có cột "${name}" ở dòng 1 của trang tính.`);
    } catch (e) {
      const reason = reasonOf(e) ?? "sheet_unreachable";
      add(n.id, reason === "sheet_range" ? "sheet_id" : "source_id", reason, e instanceof Error ? e.message : "Không đọc được Google Sheet.");
    }
  }
  return out;
}
