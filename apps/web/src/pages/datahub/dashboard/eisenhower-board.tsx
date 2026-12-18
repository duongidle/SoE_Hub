import { Link } from "@tanstack/react-router";
import { formatDate, idToPath } from "@soe/shared";
import { useLayoutEffect, useRef, useState } from "react";
import { Tip } from "@/components/ui/tooltip";
import { formatValue } from "@/lib/dashboard/format";
import type { EisenhowerView, FormatName } from "@/lib/dashboard/types";
import { cn } from "@/lib/utils";
import { MATRIX_CELLS, MATRIX_LABEL, type MatrixCellId } from "@/pages/workhub/list-views/drag-rules";
import { CELL_LOOK } from "@/pages/workhub/list-views/matrix-model";

/** What the person reads under the four cells when the rows are not shown to them (the numbers are always there). */
const LIST_NOTE: Record<NonNullable<EisenhowerView["list_reason"]>, string> = {
  guest: "Bạn chỉ xem được số.",
  no_access: "Bạn chỉ xem được số, vì chưa có quyền xem bảng này.",
  no_column: "Bạn chỉ xem được số, vì một cột của ma trận bị ẩn với bạn.",
};

function Row({ view, item }: { view: EisenhowerView; item: NonNullable<EisenhowerView["cells"][number]["items"]>[number] }) {
  const name = item.name?.trim() || "(không tên)";
  const cls = "flex min-w-0 items-baseline gap-2 rounded px-1 py-0.5 text-sm hover:bg-card focus-visible:outline-1";
  const body = (
    <>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {item.date && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatDate(item.date)}</span>}
    </>
  );
  if (view.workhub) return <Tip label={name} side="top"><Link to="/workhub" search={{ viec: idToPath(item.id) } as never} className={cls} data-testid="eisenhower-row">{body}</Link></Tip>;
  if (!view.source) return <div className={cls} data-testid="eisenhower-row">{body}</div>;
  return (
    <Tip label={name} side="top">
      <Link to={view.source.deal ? "/quan-ly-deal/$tableId" : "/datahub/bang/$tableId"} params={{ tableId: view.source.table_id }} search={{ row: idToPath(item.id) } as never} className={cls} data-testid="eisenhower-row">{body}</Link>
    </Tip>
  );
}

/**
 * The four cells of the Eisenhower matrix. Every number and every row comes from the server (`view`); this only lays them out: the four cells fill the frame,
 * each one scrolls on its own, and a small frame keeps the name and the number of each cell. Names, colours and advice are the ones of the Workhub matrix.
 */
/** What a small frame writes instead of the full name: the advice of the cell, short enough to stay whole in a frame of the smallest size. */
const SHORT: Record<MatrixCellId, string> = { q1: "Làm ngay", q2: "Xếp lịch", q3: "Làm nhanh", q4: "Để sau" };

export function EisenhowerBoard({ view, format, canOpen, onOpenCell }: { view: EisenhowerView; format: FormatName | null; canOpen: boolean; onOpenCell?: (key: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [small, setSmall] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setSmall(el.clientHeight < 200 || el.clientWidth < 260);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const total = (v: number | null) => formatValue(v, format === "compact" ? "compact" : format);
  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5" data-testid="eisenhower">
      <div ref={box} className="grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-1.5">
        {MATRIX_CELLS.map((id) => {
          const cell = view.cells.find((c) => c.key === id)!;
          const look = CELL_LOOK[id];
          return (
            <section key={id} aria-label={MATRIX_LABEL[id]} data-testid={`eisenhower-${id}`} className={cn("flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl", small ? "px-1 py-1" : "p-2.5", id === "q4" ? "bg-muted" : look.box)}>
              <header className={cn("flex min-w-0 items-baseline", small ? "gap-0.5" : "gap-1.5")}>
                <Tip label={`${MATRIX_LABEL[id]}: ${look.hint}`} side="top"><span className={cn("min-w-0 truncate font-semibold", small ? "text-[11px] tracking-tight" : "text-sm", look.tag)}>{small ? SHORT[id] : MATRIX_LABEL[id]}</span></Tip>
                <span className="ml-auto shrink-0">
                  {canOpen && onOpenCell && cell.count > 0 ? (
                    <button type="button" onClick={() => onOpenCell(id)} className={cn("rounded font-semibold tabular-nums hover:bg-card focus-visible:outline-1", small ? "px-0.5 text-[11px]" : "px-1 text-sm")} aria-label={`${MATRIX_LABEL[id]}: ${cell.count} dòng, xem các dòng`} data-testid={`eisenhower-count-${id}`}>{formatValue(cell.count, "number")}</button>
                  ) : (
                    <span className={cn("font-semibold tabular-nums", small ? "px-0.5 text-[11px]" : "px-1 text-sm")} data-testid={`eisenhower-count-${id}`}>{formatValue(cell.count, "number")}</span>
                  )}
                </span>
              </header>
              {!small && (
                <>
                  <p className="truncate text-xs text-muted-foreground">{look.hint}{cell.total !== null && view.has_total ? ` · ${total(cell.total)}` : ""}</p>
                  <div className="contain-scroll-y mt-1 min-h-0 flex-1 overflow-y-auto" data-testid={`eisenhower-list-${id}`}>
                    {cell.items === null ? null : cell.items.length === 0 ? <p className="px-1 text-xs text-muted-foreground">Không có dòng.</p> : cell.items.map((it) => <Row key={it.id} view={view} item={it} />)}
                  </div>
                </>
              )}
              {small && cell.total !== null && view.has_total && <p className="truncate text-xs text-muted-foreground">{total(cell.total)}</p>}
            </section>
          );
        })}
      </div>
      {(view.missing > 0 || view.list_reason) && (
        <p className="shrink-0 truncate text-xs text-muted-foreground" data-testid="eisenhower-note">
          {[view.missing > 0 ? `${formatValue(view.missing, "number")} dòng thiếu dữ liệu` : "", view.list_reason ? LIST_NOTE[view.list_reason] : ""].filter(Boolean).join(". ")}
        </p>
      )}
    </div>
  );
}
