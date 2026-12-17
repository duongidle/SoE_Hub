import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useEffect } from "react";
import { Select } from "@/components/ui/form";
import { auKeys, getAutomation } from "./api";
import { stepName } from "./describe";
import { fittingRefs, refOf, useScope, useScopeItems } from "./variables";

type Obj = Record<string, unknown>;
const ID_WANT = { ids: ["row_id", "deal_id"] };
const OTHER = "__other";

/** The deals table of the tree this automation belongs to (the builder has already loaded the automation). */
function useDealsTableId(): string | null {
  const { id } = useParams({ strict: false }) as { id?: string };
  const q = useQuery({ queryKey: auKeys.one(id ?? ""), queryFn: () => getAutomation(id!), enabled: false });
  return q.data?.deals_table_id ?? null;
}

/**
 * "Gắn vào": the row (or deal) a step points at, chosen from the rows the trigger and the steps above hand on. One box instead of a table and a row:
 * the table comes from where the row comes from, and both `table_id` and `row_id` are saved as before. A saved pair that matches no row above reads "Dòng khác".
 */
export function RowAttach({ tableKey, value, onChange, label, required, error }: { tableKey: string; value: Obj; onChange: (next: Obj) => void; label: string; required?: boolean; error?: string }) {
  const scope = useScope();
  const items = useScopeItems(scope);
  const dealsTable = useDealsTableId();
  const ro = !!scope?.readOnly;
  const cands = scope
    ? fittingRefs(items, ID_WANT)
        .map((c) => {
          const node = scope.flow.nodes.find((n) => n.id === c.nodeId);
          if (!node) return null;
          let owner = node;
          // The element of a loop over rows is a row of the table the list came from.
          if (c.path === "item" && typeof node.config.list === "string") {
            const src = refOf(node.config.list);
            owner = scope.flow.nodes.find((n) => n.id === src?.nodeId) ?? node;
          }
          const deal = c.path.endsWith("deal_id") || owner.type.startsWith("trigger.deal.") || owner.type === "deal.upsert";
          const table = typeof owner.config.table_id === "string" && owner.config.table_id ? owner.config.table_id : deal ? dealsTable : null;
          if (!table) return null;
          const title = stepName(node, scope.catalog, scope.lk);
          const tname = scope.lk.table(table);
          const text = c.trigger ? (deal ? "Deal đang xét" : `Dòng đang xét (${tname})`) : `${title} (${deal ? "Deal" : tname})`;
          return { value: `{${c.nodeId}.${c.path}}`, table, text };
        })
        .filter((c): c is { value: string; table: string; text: string } => !!c)
        .filter((c, i, all) => all.findIndex((x) => x.value === c.value) === i)
    : [];
  const rowId = typeof value.row_id === "string" ? value.row_id : "";
  const known = cands.find((c) => c.value === rowId);
  const pick = (c: { value: string; table: string }) => onChange({ ...value, [tableKey]: c.table, row_id: c.value });
  const sole = required && rowId === "" && cands.length === 1 ? cands[0] : undefined;
  useEffect(() => {
    if (!ro && sole) pick(sole);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ro, sole?.value]);
  const current = known ? known.value : rowId === "" ? "" : OTHER;
  return (
    <div className="flex flex-col gap-1" data-testid="row-attach">
      <Select
        value={current}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        disabled={ro}
        onChange={(e) => {
          const v = e.target.value;
          if (v === OTHER) return;
          if (v === "") { const next = { ...value }; delete next[tableKey]; delete next.row_id; onChange(next); return; }
          const c = cands.find((x) => x.value === v);
          if (c) pick(c);
        }}
      >
        {!required && <option value="">Không gắn</option>}
        {required && current === "" && <option value="">Chọn</option>}
        {cands.map((c) => <option key={c.value} value={c.value}>{c.text}</option>)}
        {current === OTHER && <option value={OTHER}>Dòng khác</option>}
      </Select>
      {error && <span role="alert" className="text-xs text-bad">{error}</span>}
    </div>
  );
}
