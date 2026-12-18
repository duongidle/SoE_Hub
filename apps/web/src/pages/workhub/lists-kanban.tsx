import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { ChevronLeft, ChevronRight, MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { Button, Modal } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { notify } from "@/components/ui/toast";
import { ApiError, api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { patch, useAct, useListsOverview } from "./api";
import { FlagChips } from "./list-flags";
import { pageCount, STATUS_LABELS, STATUS_ORDER } from "./lists-overview-model";
import { dueText, PRIORITY_LABEL, vnToday } from "./model";
import type { ListDetail, OverviewItem } from "./types";

type Status = (typeof STATUS_ORDER)[number];
const PAGE = 20;

function Card({ l, today, onOpen, onMove }: { l: OverviewItem; today: string; onOpen: (id: string) => void; onMove: (l: OverviewItem, to: Status) => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: l.id, data: { item: l }, disabled: !l.can_manage });
  const late = !!l.due_date && l.due_date < today && l.status === "active" && l.progress.open > 0;
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} data-testid="lists-card" data-list-id={l.id} data-status={l.status}
      className={cn("flex touch-manipulation items-start gap-1 rounded-lg border border-border bg-card p-1 shadow-sm", isDragging && "opacity-40")}>
      <button type="button" onClick={() => onOpen(l.id)} className="flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center gap-1 px-1 py-1 text-left sm:min-h-9">
        <span className="max-w-full truncate text-sm font-medium">{l.name}</span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums text-muted-foreground">
          <span>{l.progress.total === 0 ? "Chưa có việc" : `${l.progress.done}/${l.progress.total} · ${l.progress.pct ?? 0}%`}</span>
          {l.priority && <span>{PRIORITY_LABEL[l.priority]}</span>}
          {l.due_date && <span className={cn(late && "font-medium text-bad")}>{`Hạn ${dueText(l.due_date, null, today)}`}</span>}
        </span>
        <FlagChips flags={l.flags} idleDays={l.idle_days} lateGroups={l.late_groups} />
      </button>
      {l.can_manage && (
        <Menu trigger={<button type="button" aria-label={`Đổi trạng thái list ${l.name}`} onPointerDown={(e) => e.stopPropagation()} className="grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted"><MoreHorizontal size={14} aria-hidden /></button>}>
          {STATUS_ORDER.filter((s) => s !== l.status).map((s) => <MenuItem key={s} onSelect={() => onMove(l, s)}>{`Chuyển sang «${STATUS_LABELS[s]}»`}</MenuItem>)}
        </Menu>
      )}
    </div>
  );
}

function Column({ status, filters, today, onOpen, onMove }: { status: Status; filters: Record<string, string | undefined>; today: string; onOpen: (id: string) => void; onMove: (l: OverviewItem, to: Status) => void }) {
  const [page, setPage] = useState(1);
  const res = useListsOverview({ ...filters, status, sort: "name", dir: "asc", page, page_size: PAGE });
  const { setNodeRef, isOver } = useDroppable({ id: status });
  const d = res.data;
  const pages = pageCount(d?.total ?? 0, PAGE);
  const cur = Math.min(page, pages);
  return (
    <section ref={setNodeRef} data-testid="lists-col" data-status={status} aria-label={STATUS_LABELS[status]}
      className={cn("flex min-h-0 w-72 shrink-0 flex-col gap-2 rounded-card bg-muted/40 p-2 sm:w-auto sm:min-w-0 sm:flex-1 shadow-surface", isOver && "border-primary bg-primary-soft/60")}>
      <h3 className="flex items-center justify-between px-1 text-sm font-semibold"><span>{STATUS_LABELS[status]}</span><span className="text-xs font-normal tabular-nums text-muted-foreground" data-testid="lists-col-count">{d?.total ?? 0}</span></h3>
      <div className="contain-scroll-y scroll-room flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
        {res.isLoading ? <Skeleton className="h-16 w-full" /> : (d?.items ?? []).length === 0 ? <p className="px-1 py-3 text-center text-xs text-muted-foreground">Không có list</p>
          : d!.items.map((l) => <Card key={l.id} l={l} today={today} onOpen={onOpen} onMove={onMove} />)}
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-between text-xs tabular-nums text-muted-foreground">
          <Button variant="ghost" className="!px-2" aria-label="Trang trước" disabled={cur <= 1} onClick={() => setPage(cur - 1)}><ChevronLeft size={14} aria-hidden /></Button>
          <span>{cur}/{pages}</span>
          <Button variant="ghost" className="!px-2" aria-label="Trang sau" disabled={cur >= pages} onClick={() => setPage(cur + 1)}><ChevronRight size={14} aria-hidden /></Button>
        </div>
      )}
    </section>
  );
}

/**
 * Trang Các list dạng Kanban (design 9.1): a column for each of the four statuses of a list; a list manager or the Manager drags a list to another column. It is the same write as
 * "Trạng thái" in the settings of the list (`PATCH /workspace/lists/:id`), so the rules of closing a list apply: with open tasks left the person is asked to cancel or keep them.
 */
export function ListsKanban({ filters, onOpen }: { filters: Record<string, string | undefined>; onOpen: (id: string) => void }) {
  const act = useAct();
  const today = vnToday();
  const [ask, setAsk] = useState<{ item: OverviewItem; to: Status; open: number } | null>(null);
  const [drag, setDrag] = useState<OverviewItem | null>(null);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }), useSensor(KeyboardSensor));
  const move = async (item: OverviewItem, to: Status, open_tasks?: "cancel" | "keep") => {
    if (item.status === to) return;
    const r = await act(async () => {
      const d = await api<ListDetail>("GET", `/workspace/lists/${item.id}`);
      return patch(`/workspace/lists/${item.id}`, { version: d.version, status: to, ...(open_tasks ? { open_tasks } : {}) });
    }, (e) => {
      if (e instanceof ApiError && e.code === "conflict" && e.details?.reason === "open_tasks") { setAsk({ item, to, open: Number(e.details.open_tasks ?? 0) }); return true; }
      return false;
    });
    if (r) { setAsk(null); notify.ok(`List «${item.name}» sang «${STATUS_LABELS[to]}».`); }
  };
  const end = (e: DragEndEvent) => {
    setDrag(null);
    const item = (e.active.data.current as { item?: OverviewItem } | undefined)?.item;
    const to = e.over ? (String(e.over.id) as Status) : null;
    if (item && to && (STATUS_ORDER as readonly string[]).includes(to)) void move(item, to);
  };
  return (
    <div className="contain-scroll-y min-h-0 flex-1 overflow-auto" data-testid="lists-kanban">
      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(e) => setDrag((e.active.data.current as { item?: OverviewItem } | undefined)?.item ?? null)} onDragEnd={end} onDragCancel={() => setDrag(null)}>
        <div className="flex h-full min-h-[24rem] gap-2">{STATUS_ORDER.map((s) => <Column key={s} status={s} filters={filters} today={today} onOpen={onOpen} onMove={(l, to) => void move(l, to)} />)}</div>
        <DragOverlay>{drag ? <div className="rounded-lg border border-primary bg-card p-2 text-sm font-medium shadow-lg">{drag.name}</div> : null}</DragOverlay>
      </DndContext>
      {ask && (
        <Modal title={`Còn ${ask.open} việc mở`} open onClose={() => setAsk(null)}>
          <p className="mb-3 text-sm">{`List «${ask.item.name}» còn ${ask.open} việc đang mở. Huỷ hết hay giữ nguyên khi đưa sang «${STATUS_LABELS[ask.to]}»?`}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setAsk(null)}>Không đổi</Button>
            <Button variant="secondary" onClick={() => void move(ask.item, ask.to, "keep")} data-testid="lists-keep">Giữ việc mở</Button>
            <Button onClick={() => void move(ask.item, ask.to, "cancel")} data-testid="lists-cancel">Huỷ việc mở</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
