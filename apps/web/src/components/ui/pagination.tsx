import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatNumber } from "@soe/shared";
import { cn } from "@/lib/utils";
import { Select } from "./select";

export const PAGE_SIZES = [50, 100, 200] as const;

/** The page numbers to draw: the first, the last and the ones around the open page, with "…" for the gaps. */
function pageList(page: number, pages: number): (number | "gap")[] {
  const keep = new Set([1, pages, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pages));
  const out: (number | "gap")[] = [];
  let last = 0;
  for (const p of [...keep].sort((a, b) => a - b)) {
    if (p - last > 1) out.push("gap");
    out.push(p);
    last = p;
  }
  return out;
}

/**
 * The foot of a long table: "1–50 / 1.234", the page size (50, 100, 200), previous / next and the page numbers (a phone shows "trang 2/25" instead of the numbers).
 * `page` starts at 1. The server does the paging (`limit` and `offset` of the list command, `total` from `include_total`).
 */
export function Pagination({ page, pageSize, total, onPage, onPageSize, className }: { page: number; pageSize: number; total: number; onPage: (p: number) => void; onPageSize: (n: number) => void; className?: string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const btn = "inline-flex h-8 min-w-8 items-center justify-center rounded-lg px-2 text-[13px] tabular-nums text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40";
  return (
    <nav aria-label="Phân trang" data-testid="pagination" className={cn("flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-card bg-card px-3 py-2 text-xs text-muted-foreground shadow-surface", className)}>
      <span data-testid="page-range" className="tabular-nums">{formatNumber(from)}–{formatNumber(to)} / {formatNumber(total)}</span>
      <span className="flex items-center gap-1">
        <label className="mr-2 flex items-center gap-1.5">
          <span className="max-sm:sr-only">Dòng mỗi trang</span>
          <Select aria-label="Số dòng mỗi trang" data-testid="page-size" value={String(pageSize)} onChange={(e) => onPageSize(Number(e.target.value))} className="!w-[72px] !min-h-8 !px-2.5 !text-[13px] text-foreground">
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
          </Select>
        </label>
        <button type="button" aria-label="Trang trước" data-testid="page-prev" disabled={page <= 1} onClick={() => onPage(page - 1)} className={btn}><ChevronLeft size={16} aria-hidden /></button>
        <span className="hidden items-center gap-0.5 sm:flex">
          {pageList(page, pages).map((p, i) => p === "gap"
            ? <span key={`g${i}`} aria-hidden className="px-1">…</span>
            : <button key={p} type="button" aria-label={`Trang ${p}`} aria-current={p === page ? "page" : undefined} onClick={() => onPage(p)} className={cn(btn, p === page && "bg-primary-soft font-semibold text-primary hover:bg-primary-soft hover:text-primary")}>{p}</button>)}
        </span>
        <span className="px-1 tabular-nums sm:hidden">Trang {page}/{pages}</span>
        <button type="button" aria-label="Trang sau" data-testid="page-next" disabled={page >= pages} onClick={() => onPage(page + 1)} className={btn}><ChevronRight size={16} aria-hidden /></button>
      </span>
    </nav>
  );
}
