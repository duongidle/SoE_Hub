import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { cn } from "@/lib/utils";
import { PriorityRing } from "./chips";
import { useGantt } from "../api";
import { useTaskActions } from "../actions-context";
import { isOpenStatus, vnStamp, vnToday } from "../model";
import type { DepKind, DepWarningCode, GanttTask, Task } from "../types";
import { daysMoved, fixSpan, shiftSpan, spanOf, type BarMode, type BarSpan } from "./drag-rules";
import { arrowPath, boxOf, buildLines, dayPos, dayX, DEP_KIND_LABEL, DEP_KINDS, DEP_WARNING_TEXT, headerOf, linkPath, linksOf, PX_PER_DAY, rangeOf, ROW_H, spanBox, ZOOM_LABEL, type Box, type Zoom } from "./gantt-model";
import type { TaskMoves } from "./moves";

const ZOOMS: Zoom[] = ["day", "week", "month"];
const HEAD_H = 24;

interface Drag { id: string; mode: BarMode; x0: number; dx: number; from: BarSpan; moved: boolean }
interface LinkDrag { from: string; x: number; y: number }

const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/**
 * Gantt (design 9.2): a bar per task (Lịch làm, else from its creation to its deadline), a summary bar per group with a diamond on the group deadline, the line of today,
 * three zooms. A drag on a bar or an edge writes through `moves.dropBar` (same rules as the calendar: beyond the deadline the giver moves it and the receiver asks);
 * a drag from the dot at the end of a bar to another bar makes the dependency "finish first, then start" (a warning on the line when the dates disagree, never a refusal).
 * A line is anchored by its kind (fs, ss, ff); clicking it opens a menu to change the kind or remove it. The warning comes from the server only.
 */
export function Gantt({ listId, status, rows, visible, moves, onOpen, canMove }: { listId: string; status: string; rows: Task[]; visible: ReadonlySet<string> | null; moves: TaskMoves; onOpen: (id: string) => void; canMove: boolean }) {
  const act = useTaskActions();
  const q = useGantt(listId, status);
  const [zoom, setZoom] = useState<Zoom>("week");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [drag, setDrag] = useState<Drag | null>(null);
  const [link, setLink] = useState<LinkDrag | null>(null);
  const [menu, setMenu] = useState<{ before: string; after: string; kind: DepKind; code: DepWarningCode | null; x: number; y: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const lanes = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r] as const)), [rows]);
  const px = PX_PER_DAY[zoom];
  const today = vnToday();
  const data = q.data;
  const range = useMemo(() => (data ? rangeOf(data, today, zoom === "month" ? 365 : 60) : null), [data, today, zoom]);
  const lines = useMemo(() => (data ? buildLines(data, collapsed, visible) : []), [data, collapsed, visible]);
  const head = useMemo(() => (range ? headerOf(range, zoom) : null), [range, zoom]);

  // Show today (a little from the left edge) when the chart opens and when the zoom changes.
  const origin = range?.origin;
  useEffect(() => {
    const el = scroller.current;
    if (!el || !origin) return;
    el.scrollLeft = Math.max(0, dayX(today, origin, px) - 80);
  }, [origin, px, today, !!data]); // eslint-disable-line react-hooks/exhaustive-deps

  const boxes = useMemo(() => {
    const m = new Map<string, Box>();
    if (!range) return m;
    lines.forEach((l) => {
      if (l.type !== "task") return;
      const t = l.task;
      const d = drag && drag.id === t.id ? drag : null;
      m.set(t.id, d ? spanBox(fixSpan(shiftSpan(d.from, d.mode, daysMoved(d.dx, px))), range.origin, px) : boxOf(t.bar_start, t.bar_end, range.origin, px));
    });
    return m;
  }, [lines, range, px, drag]);
  const rowOf = useMemo(() => new Map(lines.flatMap((l, i) => (l.type === "task" ? [[l.task.id, i] as const] : []))), [lines]);
  const links = useMemo(() => (data ? linksOf(data.deps, boxes, rowOf) : []), [data, boxes, rowOf]);

  if (q.isError && q.data === undefined) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!data || !range || !head) return <Skeleton className="h-56 w-full" />;
  if (data.tasks.length === 0) return <EmptyState title="List này chưa có việc để vẽ" />;
  const W = range.days * px;
  const H = lines.length * ROW_H;
  const todayX = dayPos(new Date().toISOString(), range.origin) * px;
  const stepBg = zoom === "month" ? undefined : { backgroundImage: "linear-gradient(to right, var(--lane) 1px, transparent 1px)", backgroundSize: `${zoom === "day" ? px : px * 7}px 100%` };

  const editable = (t: GanttTask) => canMove && byId.has(t.id) && isOpenStatus(t.status);

  const startDrag = (e: React.PointerEvent, t: GanttTask, mode: BarMode) => {
    if (e.button !== 0 || !editable(t)) return; // the right button is for the menu, not for a drag or a click that opens the panel
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setMenu(null);
    setDrag({ id: t.id, mode, x0: e.clientX, dx: 0, from: spanOf(t), moved: false });
  };
  const moveDrag = (e: React.PointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.x0;
    setDrag({ ...drag, dx, moved: drag.moved || Math.abs(dx) > 4 });
  };
  const endDrag = (t: GanttTask) => {
    const d = drag;
    setDrag(null);
    if (!d) return;
    if (!d.moved) { if (d.mode === "move") onOpen(t.id); return; }
    const task = byId.get(t.id);
    if (task) void moves.dropBar(task, d.from, fixSpan(shiftSpan(d.from, d.mode, daysMoved(d.dx, px))));
  };

  const pointIn = (e: React.PointerEvent) => {
    const r = lanes.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const startLink = (e: React.PointerEvent, t: GanttTask) => {
    if (e.button !== 0 || !editable(t)) return; // the right button is for the menu, not for a drag or a click that opens the panel
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setMenu(null);
    setLink({ from: t.id, ...pointIn(e) });
  };
  const endLink = (e: React.PointerEvent) => {
    const l = link;
    setLink(null);
    if (!l) return;
    const to = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-gantt-task]")?.getAttribute("data-gantt-task");
    // A pair already linked needs no call (the server would keep its kind anyway).
    if (to && to !== l.from && !data?.deps.some((d) => d.before_id === l.from && d.after_id === to)) void moves.addDep(l.from, to);
  };

  const toggle = (key: string) => setCollapsed((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const from = link ? boxes.get(link.from) : undefined;
  const fromRow = link ? rowOf.get(link.from) : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="gantt">
      <div className="flex flex-wrap items-center justify-end gap-2.5 px-5 pb-2.5 pt-1">
        <button type="button" data-testid="gantt-today-btn" onClick={() => { if (scroller.current) scroller.current.scrollLeft = Math.max(0, todayX - 80); }} className="h-7 rounded-lg bg-muted px-2.5 text-xs hover:bg-selected">Hôm nay</button>
        <Segmented label="Mức thu phóng" role="radio" value={zoom} onChange={setZoom} items={ZOOMS.map((z) => ({ value: z, label: ZOOM_LABEL[z], testid: `gantt-zoom-${z}` }))} />
      </div>
      <div ref={scroller} className="contain-scroll-y min-h-0 flex-1 overflow-auto border-t border-border-soft bg-card" data-testid="gantt-scroll" onPointerDown={(e) => { if (!(e.target as HTMLElement).closest("[data-gantt-menu]")) setMenu(null); }}>
        <div className="relative flex" style={{ width: `max-content` }}>
          <div className="sticky left-0 z-30 w-36 shrink-0 border-r border-border-soft bg-card sm:w-[260px]" data-testid="gantt-names">
            <div className="sticky top-0 z-30 flex items-center border-b border-border-soft bg-card px-4 text-[11px] font-medium text-muted-foreground" style={{ height: HEAD_H * 2 }}>Việc</div>
            {lines.map((l) =>
              l.type === "group" ? (
                <div key={l.key} className="flex items-center gap-1 border-b border-workspace bg-workspace px-3 text-[13px] font-semibold" style={{ height: ROW_H }}>
                  <button type="button" onClick={() => toggle(l.key)} aria-expanded={!l.collapsed} aria-label={`${l.collapsed ? "Mở" : "Gập"} nhóm ${l.group.name}`} data-testid="gantt-group-toggle" className="grid size-6 shrink-0 place-items-center rounded text-faint hover:bg-muted">
                    {l.collapsed ? <ChevronRight size={11} aria-hidden /> : <ChevronDown size={11} aria-hidden />}
                  </button>
                  <span className="truncate">{l.group.name || "Không có nhóm"}</span>
                  <span className="ml-auto text-xs font-normal tabular-nums text-faint">{l.count}</span>
                </div>
              ) : (
                <div key={l.key} className="flex items-center gap-2 border-b border-workspace pr-4" style={{ height: ROW_H, paddingLeft: l.depth ? 44 : 30 }}>
                  <PriorityRing priority={l.task.priority} done={!isOpenStatus(l.task.status)} waiting={l.task.status === "review"} className="size-3" />
                  <button type="button" onClick={() => onOpen(l.task.id)} className={cn("min-w-0 truncate text-left text-xs", !isOpenStatus(l.task.status) && "text-muted-foreground")} title={l.task.name}>{l.task.name}</button>
                </div>
              ),
            )}
          </div>
          <div className="relative shrink-0" style={{ width: W }}>
            <div className="sticky top-0 z-20 border-b border-border-soft bg-card" style={{ height: HEAD_H * 2 }}>
              <div className="relative" style={{ height: HEAD_H }}>
                {head.months.map((m) => <span key={m.x} className="absolute top-0 truncate border-l border-lane px-2 text-[11px] font-medium leading-6 text-muted-foreground" style={{ left: m.x, width: m.w }}>{m.w >= 90 ? m.label : m.w >= 30 ? m.short : ""}</span>)}
              </div>
              <div className="relative" style={{ height: HEAD_H }}>
                {head.marks.map((m) => <span key={m.x} className={cn("absolute top-0 border-l px-2 text-xs font-semibold leading-6 tabular-nums text-foreground", m.major ? "border-lane" : "border-lane")} style={{ left: m.x }}>{m.label}</span>)}
                <span aria-hidden className="absolute top-1 size-2.5 rounded-full bg-bad-dot" style={{ left: todayX - 1, transform: "translateX(-50%)" }} />
              </div>
            </div>
            <div ref={lanes} className="relative" style={{ height: H, ...stepBg }} data-testid="gantt-lanes" onPointerMove={(e) => { if (link) setLink({ ...link, ...pointIn(e) }); }}>
              {lines.map((l, i) => {
                const top = i * ROW_H;
                if (l.type === "group") {
                  const g = l.group;
                  const b = g.bar_start ? boxOf(g.bar_start, g.bar_end, range.origin, px) : null;
                  const dueX = g.due_date ? dayX(g.due_date, range.origin, px) + px : null;
                  return (
                    <div key={l.key} className="absolute inset-x-0 border-b border-workspace bg-workspace/60" style={{ top, height: ROW_H }} data-testid="gantt-group" data-group={l.key}>
                      {b && <span className="absolute top-2 flex h-6 items-center rounded-[7px] border border-border bg-lane px-2 text-[11px] font-semibold tabular-nums" style={{ left: b.x, width: b.w }} data-testid="gantt-group-bar">{b.w > 40 ? g.task_count : ""}</span>}
                      {dueX !== null && <span className={cn("absolute top-[14px] size-3 rotate-45 rounded-sm", g.due_date! < today ? "bg-bad-dot" : "bg-foreground")} style={{ left: dueX - 6 }} title={`Hạn của nhóm: ${dm(g.due_date!)}`} data-testid="gantt-group-due" />}
                    </div>
                  );
                }
                const t = l.task;
                const b = boxes.get(t.id)!;
                const open = isOpenStatus(t.status);
                const late = open && !!t.due_date && t.due_date < today;
                const ed = editable(t);
                return (
                  <div key={l.key} className="absolute inset-x-0 border-b border-workspace" style={{ top, height: ROW_H }} data-gantt-task={t.id} data-testid="gantt-row">
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label={`Thanh việc ${t.name}`}
                      title={`${t.name} · ${vnStamp(t.bar_start)}${t.bar_end ? ` → ${vnStamp(t.bar_end)}` : ""}${t.planned ? "" : " (chưa có Lịch làm)"}`}
                      data-testid="gantt-bar"
                      {...act?.menuPropsOf(t.id)}
                      data-task-id={t.id}
                      data-planned={t.planned}
                      onPointerDown={(e) => startDrag(e, t, "move")}
                      onPointerMove={moveDrag}
                      onPointerUp={() => endDrag(t)}
                      onPointerCancel={() => setDrag(null)}
                      onKeyDown={(e) => { if (e.key === "Enter") onOpen(t.id); }}
                      className={cn("group absolute top-2 flex h-6 touch-none select-none items-center rounded-[7px] border text-[11px] font-medium", ed ? "cursor-grab active:cursor-grabbing" : "cursor-pointer", !open ? "border-ok-border bg-ok-bg text-ok" : late ? "border-bad-border bg-bad-bg text-bad" : t.status === "review" ? "border-warn-border bg-warn-bg text-warn" : t.planned ? "border-primary-border bg-primary-soft text-primary-hover" : "border-dashed border-primary-border bg-primary-soft/50 text-primary-hover")}
                      style={{ left: b.x, width: b.w }}
                    >
                      {ed && <span data-testid="gantt-edge-start" onPointerDown={(e) => startDrag(e, t, "start")} onPointerMove={moveDrag} onPointerUp={() => endDrag(t)} className="absolute inset-y-0 left-0 w-2 cursor-ew-resize rounded-l-[7px] hover:bg-black/10" />}
                      {b.w > 56 && <span className="truncate px-2">{(byId.get(t.id)?.assignee_name ?? "").split(" ").pop()}</span>}
                      {ed && <span data-testid="gantt-edge-end" onPointerDown={(e) => startDrag(e, t, "end")} onPointerMove={moveDrag} onPointerUp={() => endDrag(t)} className="absolute inset-y-0 right-0 w-2 cursor-ew-resize rounded-r-[7px] hover:bg-black/10" />}
                      {ed && <span data-testid="gantt-link-handle" title="Kéo tới một thanh khác để nối: việc này xong rồi việc kia mới bắt đầu" onPointerDown={(e) => startLink(e, t)} onPointerMove={(e) => { if (link) setLink({ ...link, ...pointIn(e) }); }} onPointerUp={endLink} className="absolute -right-4 top-1/2 size-3 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-primary bg-card opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 [@media(pointer:coarse)]:opacity-100" />}
                    </div>
                  </div>
                );
              })}
              <svg className="pointer-events-none absolute left-0 top-0" width={W} height={H} aria-hidden>
                <line x1={todayX} x2={todayX} y1={0} y2={H} stroke="var(--bad-dot)" strokeWidth={2} data-testid="gantt-today" />
                {links.map((k) => {
                  const line = linkPath(k.x1, k.y1, k.x2, k.y2, k.kind);
                  const tone = k.warning ? "var(--warn)" : "var(--muted-foreground)";
                  const warn = k.code ? DEP_WARNING_TEXT[k.code] : null;
                  return (
                    <g key={`${k.before}|${k.after}`} data-testid="gantt-link" data-warning={k.warning} data-kind={k.kind}>
                      <path d={line} fill="none" stroke={tone} strokeWidth={1.5} strokeDasharray={k.warning ? "4 3" : undefined} />
                      <path d={arrowPath(k.x2, k.y2, k.kind)} fill={tone} />
                      <path d={line} fill="none" stroke="transparent" strokeWidth={10} className="pointer-events-auto cursor-pointer" data-testid="gantt-link-hit" aria-label={`Phụ thuộc ${DEP_KIND_LABEL[k.kind]}${warn ? `. ${warn}` : ""}`} onClick={(e) => { const r = lanes.current!.getBoundingClientRect(); setMenu({ before: k.before, after: k.after, kind: k.kind, code: k.code, x: e.clientX - r.left, y: e.clientY - r.top }); }}>
                        <title>{`${DEP_KIND_LABEL[k.kind]}. ${warn ? `${warn} ` : ""}Bấm để đổi kiểu hoặc bỏ phụ thuộc.`}</title>
                      </path>
                    </g>
                  );
                })}
                {link && from && fromRow !== undefined && <path d={`M${from.x + from.w} ${fromRow * ROW_H + ROW_H / 2} L${link.x} ${link.y}`} stroke="var(--primary)" strokeWidth={1.5} strokeDasharray="3 3" fill="none" />}
              </svg>
              {menu && (
                <div data-gantt-menu className="absolute z-30 flex flex-col gap-1 rounded-pop bg-card p-2 text-xs shadow-pop" style={{ left: menu.x, top: menu.y }} data-testid="gantt-link-menu">
                  {menu.code && <p className="max-w-52 px-2 pb-1 text-warn" data-testid="gantt-link-warning">{DEP_WARNING_TEXT[menu.code]}</p>}
                  {DEP_KINDS.map((kd) => (
                    <button key={kd} type="button" aria-pressed={kd === menu.kind} className="flex min-h-9 items-center gap-2 rounded px-2 text-left hover:bg-muted" data-testid={`gantt-link-kind-${kd}`}
                      onClick={() => { const m = menu; setMenu(null); if (kd !== m.kind) void moves.setDepKind(m.before, m.after, kd); }}>
                      <span className="grid size-4 shrink-0 place-items-center">{kd === menu.kind && <Check size={16} aria-hidden className="text-primary" />}</span>{DEP_KIND_LABEL[kd]}
                    </button>
                  ))}
                  <span aria-hidden className="my-0.5 h-px bg-border-soft" />
                  <button type="button" className="min-h-9 rounded px-2 text-left hover:bg-muted" data-testid="gantt-link-remove" onClick={() => { const m = menu; setMenu(null); void moves.removeDep(m.before, m.after); }}>Bỏ phụ thuộc</button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      {data.truncated && <p className="text-xs text-warn">Chỉ vẽ 2.000 việc đầu; lọc hoặc đóng bớt việc cũ để xem phần còn lại.</p>}
    </div>
  );
}
