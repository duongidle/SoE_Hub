import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, ErrorText, Modal, buttonClass } from "@/components/ui/form";
import { Pagination } from "@/components/ui/pagination";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { getChartCsv, getChartRows } from "@/lib/dashboard/api";
import type { ViewFilters } from "@/lib/dashboard/types";
import { formatCurrency, formatDate, formatDateTime, formatNumber, formatPercent } from "@soe/shared";

/** One cell as the Datahub grid writes it (same shared formatters), by column type: 9.999.999.999.999, 12,5%, 2026-01-10 as a date. */
const cell = (v: unknown, type: string): string => {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "number") {
    if (type === "currency") return formatCurrency(v);
    if (type === "percent") return formatPercent(v);
    if (type === "number" || type === "auto_number" || type === "rating" || type === "row_id") return formatNumber(v);
  }
  if (typeof v === "string") {
    if (type === "date") return formatDate(v);
    if (type === "datetime" || type === "created_time" || type === "modified_time") return formatDateTime(v);
  }
  return typeof v === "object" ? JSON.stringify(v) : String(v);
};

/** Triggers a download of text made in the browser (the CSV came from the server as text). */
export function downloadText(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * The rows that make up a number, as the VIEWER may read them. The number is the owner's; the rows are only the part the viewer sees,
 * and the note says how many ("Bạn thấy 12/40 dòng tạo nên con số này.").
 */
export function RowsDialog({ chartId, title, series, group, filters, onClose }: { chartId: string; title: string; series: number; group: (string | number | boolean | null)[]; filters?: ViewFilters; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(50);
  const scroller = useRef<HTMLDivElement>(null);
  const first = useQuery({
    queryKey: ["mt-rows", chartId, series, JSON.stringify(group), JSON.stringify(filters ?? {}), page, size],
    queryFn: () => getChartRows(chartId, series, group, filters, (page - 1) * size, size),
    retry: false,
    placeholderData: keepPreviousData,
  });
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [page, size]);
  const csv = useMutation({
    mutationFn: () => getChartCsv(chartId, series, group, filters),
    onSuccess: (r) => {
      downloadText(r.filename, r.csv, "text/csv;charset=utf-8");
      notify.ok(`Đã xuất ${formatNumber(r.rows)} dòng. ${r.note}${r.truncated ? " File dừng ở 5.000 dòng đầu." : ""}`);
    },
  });
  const d = first.data;
  const items = d?.items ?? [];
  return (
    <Modal
      title={`Các dòng của “${title}”`}
      open
      onClose={onClose}
      wide
      fixedHeader
      headerActions={
        d?.source && (
          <Link
            {...(d.source.deal ? { to: "/quan-ly-deal/$tableId" } : { to: "/datahub/bang/$tableId" })}
            params={{ tableId: d.source.table_id }}
            aria-label={`Mở bảng ${d.source.name}`}
            title={`Mở bảng ${d.source.name}`}
            className={buttonClass({ variant: "ghost", className: "shrink-0 !px-2 !text-muted-foreground" })}
            data-testid="rows-open-table"
          >
            <ArrowUpRight size={16} aria-hidden />
          </Link>
        )
      }
      footer={
        d && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {d.total_visible > 0 ? <Pagination className="!bg-transparent !px-0 !shadow-none" page={Math.min(page, Math.max(1, Math.ceil(d.total_visible / size)))} pageSize={size} total={d.total_visible} onPage={setPage} onPageSize={(n) => { setSize(n); setPage(1); }} /> : <span />}
            <Button variant="secondary" loading={csv.isPending} onClick={() => csv.mutate()} data-testid="rows-csv"><Download size={16} aria-hidden /> Xuất CSV</Button>
          </div>
        )
      }
    >
      {first.isLoading ? (
        <Skeleton className="h-40 w-full" aria-busy="true" aria-label="Đang tải các dòng" />
      ) : first.error || !d ? (
        <ErrorState error={first.error} onRetry={() => void first.refetch()} title="Không xem được các dòng" />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm" role="status" data-testid="rows-note">{d.note}</p>
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">Không có dòng nào để hiện.</p>
          ) : (
            <div ref={scroller} className="contain-scroll max-h-[50dvh] overflow-auto rounded-md border border-border" data-testid="rows-table">
              <table className="w-max min-w-full border-collapse text-sm">
                <thead className="sticky top-0 bg-card">
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th scope="col" className="px-2 py-1.5 font-medium">#</th>
                    {d.columns.map((c) => <th key={c.key} scope="col" className="whitespace-nowrap px-2 py-1.5 font-medium">{c.name}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {items.map((r) => (
                    <tr key={r.id} className="border-b border-border/60 last:border-0">
                      <td className="whitespace-nowrap px-2 py-1.5 tabular-nums text-muted-foreground">{r.row_no}</td>
                      {d.columns.map((c) => <td key={c.key} className="max-w-64 truncate px-2 py-1.5" title={cell(r.data[c.key], c.type)}>{cell(r.data[c.key], c.type)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ErrorText error={csv.error} />
        </div>
      )}
    </Modal>
  );
}
