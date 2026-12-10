import { lazy, Suspense, useMemo, useState } from "react";
import { ChevronDown, LayoutTemplate } from "lucide-react";
import { Button } from "@/components/ui/form";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useRowTasks } from "./api";
import { isOpenStatus, vnToday } from "./model";
import { QuickAdd } from "./quick-add";
import { ApplyTemplateDialog } from "./templates";
import { TaskRow } from "./task-row";
import { useTick } from "./use-tick";

// The task panel is big and only wanted when a task is opened from a row: load it then.
const TaskPanel = lazy(() => import("./task-panel").then((m) => ({ default: m.TaskPanel })));

/**
 * The "Việc" part of the detail pane of a Datahub row (design 5.1): the tasks stuck to the row (open ones first, finished ones folded), an add line
 * that sticks the new task to this row, and the detail pane of a task opened on top of the row. Anyone who sees the row sees its public tasks.
 */
export function RowTasks({ tableId, rowId, me }: { tableId: string; rowId: string; me: string }) {
  const q = useRowTasks(tableId, rowId);
  const { tick, dialog } = useTick();
  const [openId, setOpenId] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [applying, setApplying] = useState(false);
  const today = vnToday();
  const { open, done } = useMemo(() => ({ open: q.rows.filter((t) => isOpenStatus(t.status)), done: q.rows.filter((t) => !isOpenStatus(t.status)) }), [q.rows]);
  const row = (t: (typeof q.rows)[number]) => <TaskRow key={t.id} task={t} today={today} me={me} onOpen={setOpenId} onTick={(x) => void tick(x)} />;
  return (
    <div className="flex flex-col gap-3" data-testid="row-tasks">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1 basis-60"><QuickAdd defaults={{ assigneeId: me, row: { table_id: tableId, row_id: rowId } }} placeholder="Giao việc: Gửi báo giá mai 15h @linh" /></div>
        <Button variant="secondary" data-testid="apply-template-btn" onClick={() => setApplying(true)}><LayoutTemplate size={14} className="mr-1" aria-hidden />Áp mẫu</Button>
      </div>
      {q.isLoading ? (
        <div className="flex flex-col gap-2"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được việc của dòng" />
      ) : q.rows.length === 0 ? (
        <EmptyState title="Dòng này chưa có việc" />
      ) : (
        <div className="overflow-hidden rounded-card border border-border bg-card" data-testid="row-task-list">
          {open.length > 0 && <ul>{open.map(row)}</ul>}
          {done.length > 0 && (
            <>
              <button type="button" onClick={() => setShowDone((s) => !s)} aria-expanded={showDone} className="flex min-h-11 w-full items-center gap-2 border-t border-border-soft px-3 text-left first:border-t-0 sm:min-h-9">
                <ChevronDown size={14} aria-hidden className={cn("text-muted-foreground transition-transform", !showDone && "-rotate-90")} />
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Đã xong</span>
                <span className="text-xs tabular-nums text-faint">{done.length}</span>
              </button>
              {showDone && <ul>{done.map(row)}</ul>}
            </>
          )}
        </div>
      )}
      {q.hasNextPage && <div className="flex justify-center"><Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Tải thêm</Button></div>}
      {dialog}
      {applying && <ApplyTemplateDialog tableId={tableId} rowId={rowId} onClose={() => setApplying(false)} />}
      {openId && (
        <Suspense fallback={null}>
          <TaskPanel key={openId} id={openId} me={me} rowId={rowId} onClose={() => setOpenId(null)} onOpenTask={setOpenId} />
        </Suspense>
      )}
    </div>
  );
}
