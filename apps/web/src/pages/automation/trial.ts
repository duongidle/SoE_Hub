import type { Flow } from "@soe/shared";
import type { Catalog, TestResult, TestStep } from "./api";
import { stepErrorText } from "./io-table";
import { kidsOf, nodeMap, parentOf, slotsOf, stepNumbers } from "./model";

/** How one step looks after a trial run: it ran (and its result line), it failed (and why), or it did not run (and why). */
export interface NodeTrial {
  state: "ok" | "failed" | "off";
  line: string;
}
export interface Trial {
  nodes: Map<string, NodeTrial>;
  /** Steps that ran: an edge into one of them is drawn as walked. */
  walked: Set<string>;
  /** The number of the step the run stopped at (null: no failure). */
  failedNumber: number | null;
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** The text of a value as the person reads it: numbers with dots, dates as dd/mm/yyyy, empty as null. */
export function sampleText(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (typeof v === "boolean") return v ? "Có" : "Không";
  if (typeof v === "number") return v.toLocaleString("vi-VN");
  if (typeof v === "string") {
    if (/^\d{4}-\d{2}-\d{2}(T|$)/.test(v) && !Number.isNaN(Date.parse(v))) return new Date(v).toLocaleDateString("vi-VN");
    return v.length > 60 ? v.slice(0, 60) + "…" : v;
  }
  if (Array.isArray(v)) return v.length === 0 ? null : `${v.length} mục`;
  return null;
}

/** The value at a path ("row.gia_tri", "changes.x.new") of a step's output. */
export function valueAt(output: unknown, path: string): unknown {
  let cur: unknown = output;
  for (const p of path.split(".")) {
    if (!isObj(cur)) return undefined;
    cur = cur[p];
  }
  return cur;
}

/** The name of the row a trigger read ("ACME Logistics"), from its output. */
export function subjectOf(step: TestStep | undefined): string | null {
  const o = step?.output;
  if (!isObj(o)) return null;
  for (const k of ["row_title", "deal_name", "title"]) if (typeof o[k] === "string" && o[k]) return o[k] as string;
  return null;
}

/** The last record of each step (a step in a loop ran many times; a failure wins). */
function lastByNode(steps: TestStep[]): Map<string, TestStep> {
  const m = new Map<string, TestStep>();
  for (const s of steps) if (m.get(s.node_id)?.status !== "failed") m.set(s.node_id, s);
  return m;
}

/**
 * What a trial run did to each step, from the server's records and the shape of the flow (no step is run or computed here): a step with a record is "ok" or
 * "failed"; one without is "off", with the reason read from the nearest step above that has a record (it failed, or the run took the other branch).
 */
export function trialOf(flow: Flow, catalog: Catalog | undefined, result: TestResult | null): Trial {
  const out: Trial = { nodes: new Map(), walked: new Set(), failedNumber: null };
  if (!result) return out;
  const by = lastByNode(result.steps);
  const numbers = stepNumbers(flow, catalog);
  const nodes = nodeMap(flow);
  const kids = kidsOf(flow);
  const reasonOff = (id: string): string => {
    const p = parentOf(flow, id);
    if (!p) return "Chưa chạy";
    const above = by.get(p.parent);
    if (!above) return reasonOff(p.parent);
    if (above.status === "failed") return `Không chạy vì bước ${numbers.get(p.parent) ?? ""} lỗi`.replace("  ", " ");
    const parent = nodes.get(p.parent);
    const slots = parent ? slotsOf(catalog, parent.type) : [];
    const taken = isObj(above.output) && typeof above.output.result === "boolean" ? String(above.output.result) : null;
    if (slots.length > 1 && taken !== null && p.slot !== taken && kids.get(p.parent)?.has(p.slot)) return "Không đi nhánh này";
    return "Chưa chạy";
  };
  for (const n of flow.nodes) {
    const s = by.get(n.id);
    if (!s) { out.nodes.set(n.id, { state: "off", line: reasonOff(n.id) }); continue; }
    out.walked.add(n.id);
    if (s.status === "failed") {
      out.failedNumber = numbers.get(n.id) ?? out.failedNumber;
      out.nodes.set(n.id, { state: "failed", line: `Lỗi: ${stepErrorText(s.error)}` });
      continue;
    }
    let line = "Xong";
    if (n.type.startsWith("trigger.")) {
      const name = subjectOf(s);
      line = name ? `${n.type.startsWith("trigger.deal") ? "Deal" : "Dòng"} ${name}` : "Đã đọc dữ liệu mẫu";
    } else if (isObj(s.output) && typeof s.output.result === "boolean" && slotsOf(catalog, n.type).length > 1) {
      line = s.output.result ? "Đúng, đi nhánh Nếu đúng" : "Không đúng, đi nhánh Nếu không";
    } else if (s.status === "skipped") line = "Bỏ qua";
    out.nodes.set(n.id, { state: "ok", line });
  }
  return out;
}

/** Cells of "Bước này đã định làm": the settings the step meant to use, one row per value; an empty value is flagged. */
export function plannedRows(input: unknown): { label: string; value: string | null }[] {
  if (!isObj(input)) return [];
  const rows: { label: string; value: string | null }[] = [];
  const walk = (o: Record<string, unknown>, prefix: string, depth: number): void => {
    for (const [k, v] of Object.entries(o)) {
      if (isObj(v) && depth < 1 && Object.keys(v).length > 0) walk(v, `${prefix}${k}.`, depth + 1);
      else rows.push({ label: `${prefix}${k}`, value: sampleText(v) });
    }
  };
  walk(input, "", 0);
  return rows;
}
