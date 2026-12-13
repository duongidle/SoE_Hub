import { Link } from "@tanstack/react-router";
import { idToPath } from "@soe/shared";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Input } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { displayText } from "@/lib/datahub/cells";
import { fetchRowsByIds, getTable } from "@/lib/datahub/api";
import { cn } from "@/lib/utils";
import { quickParse, WS } from "./api";
import type { DealCandidate } from "./types";

export interface RowInfo { label: string; no: number | null; tableName: string; deals: boolean }

/**
 * What a task stuck to a Datahub row says about it: the name of the company for a deal (column with the role `ten_cong_ty`), else the first column,
 * else the row number. The server decides who sees the row; a row the person cannot see is an error here, not a guess.
 */
export function useRowInfo(tableId: string | null | undefined, rowId: string | null | undefined) {
  return useQuery({
    queryKey: [WS, "row-info", tableId, rowId],
    enabled: !!tableId && !!rowId,
    staleTime: 60_000,
    retry: false,
    queryFn: async (): Promise<RowInfo> => {
      const [table, rows] = await Promise.all([getTable(tableId!), fetchRowsByIds(tableId!, [rowId!])]);
      const row = rows[0];
      if (!row) throw new Error("Dòng này đã bị xoá hoặc bạn không còn quyền xem.");
      const col = table.columns.find((c) => c.role === "ten_cong_ty") ?? table.columns[0];
      const text = col ? displayText(col, row, { people: new Map(), linked: new Map() }).trim() : "";
      return { label: text && text !== "—" ? text : `Dòng #${row.row_no ?? ""}`, no: row.row_no ?? null, tableName: table.name, deals: table.role_set === "deals" };
    },
  });
}

/** The name of each deal of a list of deal ids (one read of the table and of the rows), for headings. */
export function useRowLabels(tableId: string | null | undefined, rowIds: string[]) {
  const ids = [...new Set(rowIds)].sort().slice(0, 500);
  const q = useQuery({
    queryKey: [WS, "row-labels", tableId, ids.join(",")],
    enabled: !!tableId && ids.length > 0,
    staleTime: 60_000,
    queryFn: async () => {
      const [table, rows] = await Promise.all([getTable(tableId!), fetchRowsByIds(tableId!, ids)]);
      const col = table.columns.find((c) => c.role === "ten_cong_ty") ?? table.columns[0];
      return new Map(rows.map((r) => {
        const text = col ? displayText(col, r, { people: new Map(), linked: new Map() }).trim() : "";
        return [r.id, text && text !== "—" ? text : `Dòng #${r.row_no ?? ""}`] as const;
      }));
    },
  });
  return q.data ?? new Map<string, string>();
}

/** A link that opens the row in its own table (the Deals screen for a deal). */
export function RowLink({ tableId, rowId, className, onClick }: { tableId: string; rowId: string; className?: string; onClick?: () => void }) {
  const q = useRowInfo(tableId, rowId);
  if (q.isLoading) return <Skeleton className="h-5 w-32" />;
  if (q.isError || !q.data) return <span className="text-sm text-muted-foreground" data-testid="row-link-missing">Dòng không còn hoặc bạn không xem được</span>;
  const i = q.data;
  return (
    <Link
      to={i.deals ? "/quan-ly-deal/$tableId" : "/datahub/bang/$tableId"}
      params={{ tableId }}
      search={{ row: idToPath(rowId) } as never}
      onClick={onClick}
      data-testid="row-link"
      className={cn("inline-flex min-w-0 max-w-full items-center gap-1 rounded-control px-1 text-sm font-medium text-primary hover:bg-primary-soft", className)}
    >
      <span className="truncate">{i.label}</span>
      {!i.deals && <span className="shrink-0 text-xs font-normal text-muted-foreground">({i.tableName})</span>}
      <ArrowUpRight size={13} className="shrink-0" aria-hidden />
    </Link>
  );
}

/** Deals matching the typed words (the same lookup as "$" in the add line: `workspace.quick.parse`), at most 8. */
export function useDealSearch(text: string) {
  const [term, setTerm] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setTerm(text.trim()), 250);
    return () => clearTimeout(t);
  }, [text]);
  const q = useQuery({ queryKey: [WS, "deal-search", term], enabled: term.length > 0, staleTime: 30_000, queryFn: async () => (await quickParse(`$${term}`)).deal_candidates });
  return { term, candidates: q.data ?? [], loading: term.length > 0 && q.isFetching && !q.data, error: q.isError };
}

export const dealText = (d: DealCandidate): string => (d.code ? `${d.name} (${d.code})` : d.name);

/** A search box and the deals found; `onPick` gets the deal chosen. */
export function DealSearch({ onPick, autoFocus, picked }: { onPick: (d: DealCandidate) => void; autoFocus?: boolean; picked?: string[] }) {
  const [q, setQ] = useState("");
  const s = useDealSearch(q);
  const hide = new Set(picked ?? []);
  const list = s.candidates.filter((d) => !hide.has(d.row_id));
  return (
    <div className="flex flex-col gap-2" data-testid="ws-deal-search">
      <div className="relative">
        <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" aria-hidden />
        <Input autoFocus={autoFocus} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Gõ tên công ty hoặc mã deal" aria-label="Tìm deal" className="pl-8" maxLength={100} />
      </div>
      {s.loading && <Skeleton className="h-10 w-full" />}
      {s.error && <p className="px-1 text-sm text-bad">Không tìm được deal.</p>}
      {s.term && !s.loading && !s.error && list.length === 0 && <p className="px-1 text-sm text-muted-foreground">Không thấy deal nào như vậy.</p>}
      <ul className="flex flex-col">
        {list.map((d) => (
          <li key={d.row_id}><button type="button" data-testid="ws-deal-option" onClick={() => onPick(d)} className="flex min-h-11 w-full items-center rounded-lg px-2 text-left text-sm hover:bg-primary-soft sm:min-h-9"><span className="truncate">{dealText(d)}</span></button></li>
        ))}
      </ul>
    </div>
  );
}

/** A deal chosen, with the button that drops it. */
export function DealChip({ name, onDrop }: { name: string; onDrop?: () => void }) {
  return (
    <span data-testid="deal-chip" className="inline-flex min-h-7 items-center gap-1 rounded-full border border-primary-border bg-primary-soft px-2 text-xs text-primary">
      <span className="max-w-[14rem] truncate">{name}</span>
      {onDrop && <button type="button" onClick={onDrop} aria-label={`Bỏ deal ${name}`} className="-mr-1 grid size-6 place-items-center rounded-full hover:bg-card"><X size={12} aria-hidden /></button>}
    </span>
  );
}


/**
 * The "Dòng gắn" field of a task: the row it is stuck to (a link that opens it), and for a person who may change it, "Đổi" (another deal) and "Gỡ".
 * Other Datahub rows are stuck from the detail pane of the row itself; here only deals can be chosen.
 */
export function RowField({ tableId, rowId, editable, onChange }: { tableId: string | null; rowId: string | null; editable: boolean; onChange: (row: { table_id: string; row_id: string } | null) => void }) {
  const [open, setOpen] = useState(false);
  const chooser = (label: string, small?: boolean) => (
    <Popover label="Chọn deal" open={open} onOpenChange={setOpen} width="w-[20rem]" modal trigger={<Button variant="ghost" className={small ? "!min-h-8 shrink-0 whitespace-nowrap !px-1.5 !text-xs !font-normal text-muted-foreground" : "!min-h-8 !-ml-2 !px-2 !text-[13px] !font-normal"} data-testid="row-attach">{label}</Button>}>
      <DealSearch autoFocus picked={rowId ? [rowId] : []} onPick={(d) => { setOpen(false); onChange({ table_id: d.table_id, row_id: d.row_id }); }} />
    </Popover>
  );
  if (!tableId || !rowId) return editable ? chooser("Gắn deal") : <span className="text-muted-foreground">Chưa gắn</span>;
  return (
    <div className="flex min-w-0 flex-1 items-center gap-0.5">
      <RowLink tableId={tableId} rowId={rowId} className="!px-0 !text-[13px] shrink" />
      {editable && chooser("Đổi", true)}
      {editable && <Button variant="ghost" className="!min-h-8 shrink-0 whitespace-nowrap !px-1.5 !text-xs !font-normal text-muted-foreground" onClick={() => onChange(null)} data-testid="row-detach">Gỡ</Button>}
    </div>
  );
}
