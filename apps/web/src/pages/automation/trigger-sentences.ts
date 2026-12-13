import { useQueries } from "@tanstack/react-query";
import { triggerOf } from "./model";
import { auKeys, getAutomation, type Catalog } from "./api";
import { describeNode, useLookups, type Seg } from "./describe";

/** The trigger of each automation of a list, in a sentence ("Khi có dòng mới ở Danh sách khách"), read from the drafts; nothing until a draft arrives. */
export function useTriggerSentences(ids: string[], catalog: Catalog | undefined): { segs: Map<string, Seg[]>; type: Map<string, string> } {
  const qs = useQueries({ queries: ids.map((id) => ({ queryKey: auKeys.one(id), staleTime: 60_000, refetchOnWindowFocus: false, queryFn: () => getAutomation(id) })) });
  // Only the trigger of each draft is described here, so only its table is looked up.
  const flows = qs.flatMap((q) => { const d = q.data?.draft; const t = d && Array.isArray(d.nodes) ? triggerOf(d) : null; return d && t ? [{ ...d, nodes: [t], edges: [] }] : []; });
  const lk = useLookups(flows, catalog, { system: true });
  const segs = new Map<string, Seg[]>();
  const type = new Map<string, string>();
  qs.forEach((q, i) => {
    const flow = q.data?.draft;
    const t = flow && Array.isArray(flow.nodes) ? triggerOf(flow) : null;
    if (flow && t) { segs.set(ids[i]!, describeNode(t, flow, lk, { short: true })); type.set(ids[i]!, t.type); }
  });
  return { segs, type };
}
