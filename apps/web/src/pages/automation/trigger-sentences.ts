import type { Flow, FlowNode } from "@soe/shared";
import type { AutoSummary, Catalog } from "./api";
import { describeNode, useLookups, type Seg } from "./describe";

type Brief = { id: string; type: string; label?: string; config: Record<string, unknown> };
const asNode = (n: Brief): FlowNode => ({ id: n.id, type: n.type, label: n.label && n.label !== n.id ? n.label : "", config: n.config }) as FlowNode;

/** One automation of the list as a chain: the trigger's sentence, then the sentence of each of the first steps. Same `describeNode` as the builder's "Luồng này làm gì" card. */
export interface Chain {
  trigger: { type: string; segs: Seg[] } | null;
  steps: { id: string; type: string; group: string; segs: Seg[] }[];
}

/** The chain of each automation of a list, from the trigger and first steps the server sends with each row (no draft is loaded). */
export function useChains(rows: AutoSummary[], catalog: Catalog | undefined): Map<string, Chain> {
  const flowOf = (a: AutoSummary): Flow | null => {
    if (!a.trigger) return null;
    const nodes = [a.trigger, ...a.steps].map(asNode);
    return { nodes, edges: nodes.slice(1).map((n, i) => ({ source: nodes[i]!.id, target: n.id, handle: null })) } as unknown as Flow;
  };
  const flows = rows.map(flowOf).filter((f): f is Flow => !!f);
  const lk = useLookups(flows, catalog);
  const out = new Map<string, Chain>();
  for (const a of rows) {
    const flow = flowOf(a);
    if (!flow || !a.trigger) { out.set(a.id, { trigger: null, steps: [] }); continue; }
    const [t, ...rest] = flow.nodes;
    out.set(a.id, {
      trigger: { type: t!.type, segs: describeNode(t!, flow, lk, { short: true, brief: true }) },
      // A step the person named shows its name ("Tạo việc gọi khách"); a condition always shows what it checks ("Giá trị từ 500 triệu"); else the short sentence.
      steps: rest.map((n) => ({ id: n.id, type: n.type, group: catalog?.nodes.find((c) => c.type === n.type)?.group ?? n.type.split(".")[0]!, segs: n.label && !n.type.startsWith("logic.") ? [{ k: "t", s: n.label } as Seg] : describeNode(n, flow, lk, { short: true, brief: true }) })),
    });
  }
  return out;
}
