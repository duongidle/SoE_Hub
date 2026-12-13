import type { Flow, FlowNode } from "@soe/shared";
import type { AutoSummary, Catalog } from "./api";
import { describeNode, useLookups, type Seg } from "./describe";

const triggerNode = (a: AutoSummary): FlowNode | null => (a.trigger ? ({ id: a.trigger.id, type: a.trigger.type, label: "", config: a.trigger.config } as FlowNode) : null);

/** The trigger of each automation of a list, in a sentence ("Khi có dòng mới ở Danh sách khách"), from the trigger the server sends with each row (no draft is loaded). */
export function useTriggerSentences(rows: AutoSummary[], catalog: Catalog | undefined): { segs: Map<string, Seg[]>; type: Map<string, string> } {
  const flows: Flow[] = [];
  for (const a of rows) { const n = triggerNode(a); if (n) flows.push({ nodes: [n], edges: [] } as unknown as Flow); }
  const lk = useLookups(flows, catalog, { system: true });
  const segs = new Map<string, Seg[]>();
  const type = new Map<string, string>();
  for (const a of rows) {
    const n = triggerNode(a);
    if (n) { segs.set(a.id, describeNode(n, { nodes: [n], edges: [] } as unknown as Flow, lk, { short: true })); type.set(a.id, n.type); }
  }
  return { segs, type };
}
