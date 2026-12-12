import { idToPath } from "@soe/shared";
import { ChevronLeft, ChevronRight, Flag, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { lastKind, useFocusActions } from "./focus/use-focus";
import { useOpenSticky } from "./sticky/use-stickies";
import { PointPopover } from "@/components/ui/popover";
import { notify } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { BULK_STATUS, dueBlock } from "./bulk-model";
import { quickDays } from "./fields";
import type { TaskMoves } from "./list-views/moves";
import { isOpenStatus, PRIORITY_LABEL, vnToday } from "./model";
import type { Dialog } from "./actions-context";
import { useCanGcal } from "./gcal";
import type { Task } from "./types";

type Page = "root" | "status";

function Item({ children, onClick, disabled, why, danger, more, hint }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; why?: string | null; danger?: boolean; more?: boolean; /** The key that does the same. */ hint?: string }) {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick} title={why ?? undefined} className={cn("flex min-h-11 w-full flex-col justify-center rounded-lg px-3 py-1.5 text-left outline-none hover:bg-primary-soft focus-visible:bg-primary-soft disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-8", danger && "text-bad")}>
      <span className="flex items-center gap-2">{children}{more && <ChevronRight size={14} className="ml-auto text-muted-foreground" aria-hidden />}{hint && <kbd className="ml-auto font-sans text-xs text-faint">{hint}</kbd>}</span>
      {disabled && why && <span className="text-xs font-normal text-muted-foreground">{why}</span>}
    </button>
  );
}

/**
 * The menu of a task (design 9.4): right click, the menu key or a long press. It works on the whole selection when the task is part of it, else on that task.
 * A line the person may not use stays, greyed, with the reason in one line; the server checks every task again.
 */
export function TaskMenu({ task, at, selected, byId, me, canDep, onClose, onOpen, onSelect, run, ask, moves }: {
  task: Task; at: { x: number; y: number }; selected: ReadonlySet<string>; byId: ReadonlyMap<string, Task>; me: string; canDep: boolean;
  onClose: () => void; onOpen: (id: string) => void; onSelect: (id: string) => void;
  run: (ids: string[], body: Record<string, unknown>) => Promise<void>; ask: (d: Dialog) => void; moves?: TaskMoves;
}) {
  const [page, setPage] = useState<Page>("root");
  const focus = useFocusActions();
  const openSticky = useOpenSticky();
  const gcalOk = useCanGcal(task);
  const box = useRef<HTMLDivElement>(null);
  const many = selected.has(task.id) && selected.size > 1;
  const ids = selected.has(task.id) ? [...selected] : [task.id];
  const tasks = ids.map((i) => byId.get(i)).filter((t): t is Task => !!t);
  const dueWhy = dueBlock(tasks.length ? tasks : [task], me);
  const go = (fn: () => void) => { onClose(); fn(); };
  useEffect(() => { box.current?.querySelector<HTMLElement>("[role=menuitem]:not(:disabled)")?.focus(); }, [page]);
  const keys = (e: React.KeyboardEvent) => {
    const items = [...(box.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") { e.preventDefault(); items[(at + 1) % items.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
    else if (e.key === "Home") { e.preventDefault(); items[0]?.focus(); }
    else if (e.key === "End") { e.preventDefault(); items[items.length - 1]?.focus(); }
    else if (e.key === "ArrowLeft" && page !== "root") { e.preventDefault(); setPage("root"); }
  };
  const copy = async () => {
    const url = `${window.location.origin}${window.location.pathname}?viec=${idToPath(task.id)}`;
    try { await navigator.clipboard.writeText(url); notify.ok("Đã sao chép link."); } catch { notify.error("Trình duyệt không cho sao chép."); }
  };
  const back = <Item onClick={() => setPage("root")}><ChevronLeft size={14} aria-hidden /> Quay lại</Item>;
  const QUICK = ["Hôm nay", "Mai", "T2 tới"];
  const chip = "inline-flex h-7 items-center justify-center rounded-md border border-border px-2 text-xs outline-none hover:bg-primary-soft focus-visible:bg-primary-soft disabled:cursor-not-allowed disabled:opacity-50";
  const PRI_TONE = { high: "text-bad", medium: "text-warn", low: "text-info" } as const;

  return (
    <PointPopover at={at} label={many ? `Menu của ${ids.length} việc` : `Menu của việc ${task.name}`} onClose={onClose}>
      <div ref={box} role="menu" aria-label="Thao tác với việc" onKeyDown={keys} data-testid="task-menu" className="flex flex-col">
        {many && <p className="px-3 py-1 text-xs text-muted-foreground">Áp cho {ids.length} việc đã chọn</p>}
        {page === "root" && (
          <>
            <div className="flex flex-col gap-1.5 border-b border-border-soft px-2 pb-2 pt-1" data-testid="task-menu-quick">
              <div className="flex items-center gap-1" title={dueWhy ?? undefined}>
                <span className="w-14 shrink-0 text-xs text-muted-foreground">Hạn</span>
                {quickDays(vnToday()).map((q, i) => <button key={q.label} type="button" role="menuitem" disabled={!!dueWhy} aria-label={`Hạn: ${q.label}`} className={chip} onClick={() => go(() => void run(ids, { changes: { due_date: q.date } }))}>{QUICK[i]}</button>)}
                <button type="button" role="menuitem" disabled={!!dueWhy} aria-label="Chọn ngày hạn" className={chip} onClick={() => go(() => ask({ kind: "due", ids }))}>…</button>
                <button type="button" role="menuitem" disabled={!!dueWhy} aria-label="Bỏ hạn" title="Bỏ hạn" className={chip} onClick={() => go(() => void run(ids, { changes: { due_date: null, due_time: null } }))}><X size={12} aria-hidden /></button>
              </div>
              <div className="flex items-center gap-1">
                <span className="w-14 shrink-0 text-xs text-muted-foreground">Ưu tiên</span>
                {(["high", "medium", "low"] as const).map((p) => <button key={p} type="button" role="menuitem" aria-label={`Ưu tiên: ${PRIORITY_LABEL[p]}`} title={PRIORITY_LABEL[p]} className={cn(chip, "w-9", PRI_TONE[p], task.priority === p && "bg-primary-soft")} onClick={() => go(() => void run(ids, { changes: { priority: p } }))}><Flag size={13} aria-hidden /></button>)}
                <button type="button" role="menuitem" aria-label="Bỏ ưu tiên" title="Bỏ ưu tiên" className={chip} onClick={() => go(() => void run(ids, { changes: { priority: null } }))}><X size={12} aria-hidden /></button>
              </div>
            </div>
            {!many && <Item hint="↵" onClick={() => go(() => onOpen(task.id))}>Mở việc</Item>}
            {!selected.has(task.id) && <Item onClick={() => go(() => onSelect(task.id))}>Chọn việc này</Item>}
            {!many && isOpenStatus(task.status) && <Item hint="F" onClick={() => go(() => void focus.start({ kind: lastKind(), task_id: task.id }))}>Focus việc này</Item>}
            {!many && <Item onClick={() => go(() => void openSticky(task.id))}>Mở thành Sticky note</Item>}
            {!many && gcalOk && <Item onClick={() => go(() => ask({ kind: "gcal", ids: [task.id] }))}>Ghi vào Google Calendar…</Item>}
            <Item more onClick={() => setPage("status")}>Trạng thái</Item>
            <Item onClick={() => go(() => ask({ kind: "assignee", ids }))}>Người nhận…</Item>
            <Item onClick={() => go(() => ask({ kind: "list", ids }))}>Dời tới list…</Item>
            <Item onClick={() => go(() => ask({ kind: "section", ids }))}>Nhóm công việc…</Item>
            <Item onClick={() => go(() => ask({ kind: "tag", ids }))}>Tag…</Item>
            {!many && task.assigner_id !== me && task.due_date && moves && <Item onClick={() => go(() => moves.askDue(task, task.due_date!))}>Xin dời hạn…</Item>}
            {canDep && !many && <Item onClick={() => go(() => ask({ kind: "dep", ids: [task.id] }))}>Nối phụ thuộc với…</Item>}
            {!many && <Item onClick={() => go(() => void copy())}>Sao chép link</Item>}
            <div className="my-1 h-px bg-border" />
            <Item danger hint="Del" onClick={() => go(() => ask({ kind: "cancel", ids }))}>Huỷ…</Item>
          </>
        )}
        {page === "status" && <>{back}{BULK_STATUS.map((s) => <Item key={s.value} onClick={() => go(() => void run(ids, { status: s.value }))}>{s.label}</Item>)}</>}
      </div>
    </PointPopover>
  );
}
