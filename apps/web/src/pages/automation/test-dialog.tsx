import { useQuery } from "@tanstack/react-query";
import { Play } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError } from "@/lib/api";
import type { Flow } from "@soe/shared";
import { Button, ErrorText, Field, Input, Modal, Textarea } from "@/components/ui/form";
import { fetchRows } from "@/lib/datahub/api";
import { cn } from "@/lib/utils";
import { useTableColumns } from "./api";

/** What the trial run needs from the person, by the trigger: a row of the table, a pasted JSON, or nothing. */
export type SampleKind = { kind: "row"; tableId: string } | { kind: "payload"; sample: unknown } | { kind: "none" };
export function sampleKindOf(flow: Flow, dealsTableId?: string | null): SampleKind {
  const t = flow.nodes.find((n) => n.type.startsWith("trigger."));
  if (!t) return { kind: "none" };
  if (t.type === "trigger.webhook") return { kind: "payload", sample: t.config.sample };
  // A deal trigger has no table of its own: its sample is a deal of the tree's Deals table.
  if (t.type.startsWith("trigger.deal.")) return dealsTableId ? { kind: "row", tableId: dealsTableId } : { kind: "none" };
  if (typeof t.config.table_id === "string" && t.config.table_id) return { kind: "row", tableId: t.config.table_id };
  return { kind: "none" };
}

/** Pick a row of a table: a search box and the first rows; the label is the first text cell. */
export function RowPicker({ tableId, value, onChange, onBlocked }: { tableId: string; value: string; onChange: (id: string) => void; /** Told when the server refuses the rows of this table to the person (no right to read it). */ onBlocked?: (blocked: boolean) => void }) {
  const [q, setQ] = useState("");
  const cols = useTableColumns(tableId);
  const rows = useQuery({ queryKey: ["automation", "sample-rows", tableId, q], queryFn: () => fetchRows(tableId, { search: q || undefined, limit: 30 }).then((p) => p.data), placeholderData: (p) => p, retry: false });
  const blocked = rows.error instanceof ApiError && (rows.error.status === 403 || rows.error.status === 404);
  useEffect(() => { onBlocked?.(blocked); }, [blocked]); // eslint-disable-line react-hooks/exhaustive-deps
  const label = (r: { row_no?: number; data: Record<string, unknown> }): string => {
    const first = (cols.data ?? []).find((c) => ["text", "long_text", "email", "phone"].includes(c.type) && typeof r.data[c.key] === "string" && r.data[c.key]);
    return `#${r.row_no ?? "?"}${first ? ` · ${String(r.data[first.key]).slice(0, 60)}` : ""}`;
  };
  if (blocked) return <p className="rounded-[10px] bg-muted px-3 py-3 text-sm text-muted-foreground" data-testid="sample-blocked">Cậu không xem được dữ liệu của bảng này nên chưa chạy thử được. Chủ cây hoặc người có quyền xem bảng chạy thử được.</p>;
  return (
    <div className="flex flex-col gap-2">
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm dòng" aria-label="Tìm dòng mẫu" />
      <div role="listbox" aria-label="Dòng mẫu" className="max-h-56 overflow-y-auto rounded-[10px] border border-border-soft">
        {(rows.data ?? []).map((r) => (
          <button key={r.id} type="button" role="option" aria-selected={value === r.id} onClick={() => onChange(r.id)} data-testid="sample-row" className={cn("flex w-full items-center px-3 py-2 text-left text-sm hover:bg-primary-soft", value === r.id && "bg-primary-soft font-medium text-primary")}>
            <span className="truncate">{label(r)}</span>
          </button>
        ))}
        {rows.data?.length === 0 && <p className="px-3 py-4 text-xs text-muted-foreground">Bảng chưa có dòng nào.</p>}
      </div>
    </div>
  );
}

/** The trial run box: the sample, then "Chạy thử". Reads and writes run for real inside one transaction that is rolled back; HTTP is not called. */
export function TestDialog({ flow, dealsTableId, onClose, onRun, busy, error }: { flow: Flow; dealsTableId?: string | null; onClose: () => void; onRun: (sample: { row_id?: string; payload?: unknown }) => void; busy: boolean; error: unknown }) {
  const kind = sampleKindOf(flow, dealsTableId);
  const [rowId, setRowId] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [json, setJson] = useState(kind.kind === "payload" && kind.sample ? JSON.stringify(kind.sample, null, 2) : "");
  const bad = kind.kind === "payload" && json.trim() !== "" && (() => { try { JSON.parse(json); return false; } catch { return true; } })();
  const ready = !blocked && (kind.kind === "none" || (kind.kind === "row" ? !!rowId : !bad));
  return (
    <Modal title="Chạy thử" open onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (ready) onRun(kind.kind === "row" ? { row_id: rowId } : kind.kind === "payload" ? { payload: json.trim() ? JSON.parse(json) : {} } : {}); }}>
        {kind.kind === "row" && (<div className="flex flex-col gap-1">{!blocked && <span className="text-xs font-medium text-foreground">Dòng mẫu<span className="text-bad" aria-hidden> *</span></span>}<RowPicker tableId={kind.tableId} value={rowId} onChange={setRowId} onBlocked={setBlocked} /></div>)}
        {kind.kind === "payload" && (
          <Field label="Dữ liệu mẫu (JSON)" error={bad ? "Không phải JSON hợp lệ." : null}>
            <Textarea value={json} rows={8} onChange={(e) => setJson(e.target.value)} className="font-mono !text-[12px]" aria-label="Nội dung webhook" placeholder='{"ma": "A001"}' />
          </Field>
        )}
        
        <ErrorText error={error} />
        <div><Button type="submit" loading={busy} disabled={!ready} data-testid="test-run"><Play size={14} aria-hidden /> Chạy thử</Button></div>
      </form>
    </Modal>
  );
}
