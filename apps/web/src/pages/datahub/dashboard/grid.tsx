import { GripVertical, MoveDiagonal2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { COLS, MAX_ROWS, compact, place, readingOrder, sameLayout, type Item } from "@/lib/dashboard/layout";
import { cn } from "@/lib/utils";

/** One grid row is 52px tall; a row holding only KPI cards is 36px, so a KPI card (3 rows) is about 106px. Only the picture: the saved layout stays in grid cells. */
const ROW_H = 52;
const KPI_ROW_H = 26;
const GAP = 14;

export interface GridCard {
  id: string;
  layout: { x: number; y: number; w: number; h: number };
  min: { w: number; h: number };
  title: string;
  /** Small line under the title: the table(s) the chart reads. */
  subtitle?: string;
  /** Tooltip of the title: which date column the common time range filters this chart by. */
  hint?: string;
  /** A KPI card: short, the title and the menu on top of the number (the menu shows on hover or focus). */
  compact?: boolean;
  /** Menu button of the card (view actions for everyone; Sửa, Nhân bản, Xoá for the owner). */
  menu: React.ReactNode;
  body: React.ReactNode;
}

interface Drag {
  id: string;
  mode: "move" | "resize";
  startX: number;
  startY: number;
  base: Item[];
}

/**
 * Drag-and-drop grid of 12 columns. A card moves by its handle (mouse, touch, or the arrow keys on the handle) and resizes by the
 * corner (or the arrow keys on it). While dragging, the rest of the cards are pushed down so nothing overlaps; the final layout is
 * handed to `onCommit`, which saves it. Below 640px the cards stack in one column and do not move.
 */
export function DashboardGrid({ cards, onCommit, readOnly, looseKpi }: { cards: GridCard[]; onCommit: (items: Item[]) => void; readOnly?: boolean; /** KPI cards stay separate cards instead of one shared band (Datahub and Deal dashboards). */ looseKpi?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [preview, setPreview] = useState<Item[] | null>(null);

  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const minOf = useMemo(() => new Map(cards.map((c) => [c.id, c.min])), [cards]);
  const items: Item[] = useMemo(() => compact(cards.map((c) => ({ id: c.id, ...c.layout }))), [cards]);
  const shown = preview ?? items;
  const wide = width >= 600;
  const colW = wide ? (width - GAP * (COLS - 1)) / COLS : width;
  const stepX = colW + GAP;
  const stepY = ROW_H + GAP;
  const compactOf = useMemo(() => new Map(cards.map((c) => [c.id, !!c.compact])), [cards]);

  const move = (id: string, mode: Drag["mode"], dx: number, dy: number, base: Item[]) => {
    const cur = base.find((i) => i.id === id)!;
    const change = mode === "move" ? { x: cur.x + dx, y: cur.y + dy } : { w: cur.w + dx, h: cur.h + dy };
    return place(base, id, change, minOf.get(id));
  };

  const start = (e: React.PointerEvent, id: string, mode: Drag["mode"]) => {
    if (readOnly || !wide || e.button > 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ id, mode, startX: e.clientX, startY: e.clientY, base: items });
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    setPreview(move(drag.id, drag.mode, Math.round((e.clientX - drag.startX) / stepX), Math.round((e.clientY - drag.startY) / stepY), drag.base));
  };
  const end = () => {
    if (drag && preview && !sameLayout(preview, drag.base)) onCommit(preview);
    setDrag(null);
    setPreview(null);
  };
  const key = (e: React.KeyboardEvent, id: string, mode: Drag["mode"]) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d || readOnly) return;
    e.preventDefault();
    const next = move(id, mode, d[0]!, d[1]!, items);
    if (!sameLayout(next, items)) onCommit(next);
  };

  const rows = shown.reduce((m, i) => Math.max(m, i.y + i.h), 0);
  // Top of every grid row: a row where only KPI cards sit is shorter.
  const tops: number[] = [0];
  for (let r = 0; r < rows; r++) {
    const on = shown.filter((i) => i.y <= r && r < i.y + i.h);
    tops.push(tops[r]! + (on.length > 0 && on.every((i) => compactOf.get(i.id)) ? KPI_ROW_H : ROW_H) + GAP);
  }
  // Neighbouring KPI cards (a row with no other card beside them) share ONE surface split by thin lines, like the stat strip of the other pages (V1-D).
  const bands = new Map<number, Item[]>();
  if (wide && !looseKpi) {
    for (const it of shown) {
      if (!compactOf.get(it.id)) continue;
      if (shown.some((o) => !compactOf.get(o.id) && o.y < it.y + it.h && o.y + o.h > it.y)) continue;
      bands.set(it.y, [...(bands.get(it.y) ?? []), it]);
    }
  }
  const bandRects = [...bands.entries()].map(([y, list]) => {
    const x0 = Math.min(...list.map((i) => i.x));
    const x1 = Math.max(...list.map((i) => i.x + i.w));
    const y1 = Math.min(Math.max(...list.map((i) => i.y + i.h)), rows);
    return { y, left: x0 * stepX, width: (x1 - x0) * colW + (x1 - x0 - 1) * GAP, top: tops[y]!, height: tops[y1]! - tops[y]! - GAP };
  });
  const inBand = (it: Item) => !!bands.get(it.y)?.some((b) => b.id === it.id);
  const ordered = wide ? cards : readingOrder(cards.map((c) => ({ ...c, ...c.layout }))).map((c) => cards.find((x) => x.id === c.id)!);

  return (
    <div ref={box} className="relative w-full" style={wide ? { height: tops[Math.min(rows, MAX_ROWS * 4)]! - GAP } : undefined} data-testid="dashboard-grid">
      {bandRects.map((b) => (
        <div key={`band-${b.y}`} aria-hidden data-testid="kpi-band" className="absolute rounded-card bg-card shadow-surface" style={{ left: b.left, top: b.top, width: b.width, height: b.height }} />
      ))}
      {ordered.map((c) => {
        const it = shown.find((i) => i.id === c.id)!;
        const dragging = drag?.id === c.id;
        const band = inBand(it);
        const bandFirst = band && !bands.get(it.y)!.some((o) => o.x < it.x);
        const style: React.CSSProperties = wide
          ? { position: "absolute", left: it.x * stepX, top: tops[it.y]!, width: it.w * colW + (it.w - 1) * GAP, height: tops[Math.min(it.y + it.h, rows)]! - tops[it.y]! - GAP, transition: dragging ? "none" : undefined }
          : c.compact ? { marginBottom: GAP } : { height: Math.max(it.h, 3) * ROW_H + (Math.max(it.h, 3) - 1) * GAP, marginBottom: GAP };
        const handle = wide && !readOnly && (
            <button
              type="button"
              aria-label={`Di chuyển biểu đồ ${c.title} (kéo, hoặc dùng phím mũi tên)`}
              className="-ml-1 inline-flex size-6 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground hover:bg-muted active:cursor-grabbing"
              onPointerDown={(e) => start(e, c.id, "move")}
              onPointerMove={onMove}
              onPointerUp={end}
              onPointerCancel={end}
              onKeyDown={(e) => key(e, c.id, "move")}
              data-testid="chart-move"
            >
              <GripVertical size={16} aria-hidden />
            </button>
        );
        return (
          <section key={c.id} style={style} data-chart-id={c.id} data-layout={`${it.x},${it.y},${it.w},${it.h}`} aria-label={c.title} className={cn("group relative flex min-h-0 flex-col", band ? "px-5 py-4" : cn("rounded-card bg-card shadow-surface", c.compact ? "px-5 py-4" : "p-5"), band && !bandFirst && "before:absolute before:-left-[7px] before:bottom-3 before:top-3 before:w-px before:bg-border-soft", dragging && "z-10 rounded-card ring-1 ring-primary")}>
            <header className={cn("flex shrink-0 items-start gap-1", c.compact ? "mb-1.5" : "mb-3.5")}>
              {!c.compact && handle}
              <div className={cn("min-w-0 flex-1", c.compact ? "pr-10" : "flex items-baseline gap-2")}>
                <h3 className={cn(c.compact ? "line-clamp-2 text-xs font-normal leading-snug text-muted-foreground [overflow-wrap:anywhere]" : "truncate text-[15px] font-semibold text-foreground")} title={c.hint ? `${c.title}\n${c.hint}` : c.title}>{c.title}</h3>
                {c.subtitle && !c.compact && <p className="truncate text-xs text-muted-foreground" title={c.subtitle}>{c.subtitle}</p>}
              </div>
              <div className={cn("flex shrink-0 items-center", c.compact && "absolute right-2 top-2 z-10 rounded-md bg-card opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100")}>{c.compact && handle}{c.menu}</div>
            </header>
            <div className="min-h-0 flex-1">{c.body}</div>
            {wide && !readOnly && (
              <button
                type="button"
                aria-label={`Đổi kích thước biểu đồ ${c.title} (kéo, hoặc dùng phím mũi tên)`}
                className="absolute bottom-0.5 right-0.5 inline-flex size-6 cursor-nwse-resize touch-none items-center justify-center rounded text-muted-foreground hover:bg-muted"
                onPointerDown={(e) => start(e, c.id, "resize")}
                onPointerMove={onMove}
                onPointerUp={end}
                onPointerCancel={end}
                onKeyDown={(e) => key(e, c.id, "resize")}
                data-testid="chart-resize"
              >
                <MoveDiagonal2 size={14} aria-hidden />
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}
