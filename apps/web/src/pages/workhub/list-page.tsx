import { Pin, PinOff, Settings } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, Select } from "@/components/ui/form";
import { FilterCard, FilterDivider, FilterSearch } from "@/components/ui/filter-bar";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, FilteredEmptyState } from "@/components/ui/states";
import { Tip } from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api";
import { put, useAct, useList, useListTasks } from "./api";
import { Board, type BoardBy } from "./list-views/board";
import { Calendar } from "./list-views/calendar";
import { ListView } from "./list-views/list-view";
import { useTaskMoves } from "./list-views/moves";
import { progressOf } from "./list-views/progress";
import { ListOverview } from "./list-overview";
import { ListSettings } from "./list-settings";
import { dueText, isOpenStatus, LIST_STATUS_LABEL, PRIORITY_LABEL, vnToday } from "./model";
import { QuickAdd } from "./quick-add";
import type { ListDetail, ListStatus } from "./types";
import { cn } from "@/lib/utils";

export type ListTab = "tq" | "viec";
export type ListViewId = "list" | "board" | "calendar";
const VIEW_IDS: ListViewId[] = ["list", "board", "calendar"];
const VIEW_LABEL: Record<ListViewId, string> = { list: "Danh sách", board: "Kanban", calendar: "Lịch" };
const STATUS_TONE: Record<ListStatus, "ok" | "info" | "warn" | "muted"> = { active: "info", paused: "warn", done: "ok", archived: "muted" };

/** The view a list opens in: the one in the address, else the list's own default (a view not built yet falls back to Danh sách). */
export function viewOf(param: string, list: Pick<ListDetail, "default_view">): ListViewId {
  if ((VIEW_IDS as string[]).includes(param)) return param as ListViewId;
  return (VIEW_IDS as string[]).includes(list.default_view ?? "") ? (list.default_view as ListViewId) : "list";
}

const hasEmoji = (s: string | null): s is string => !!s && /\p{Extended_Pictographic}/u.test(s);
type StatusFilter = "open" | "closed" | "all";

/** The page of one task list (design 9.1): a head with its name and state, the tab Tổng quan and the tab Việc with Danh sách, Kanban and Lịch. */
export function ListPage({ listId, me, tab, view, onTab, onView, onOpen, onGone }: { listId: string; me: string; tab: string; view: string; onTab: (t: ListTab) => void; onView: (v: ListViewId) => void; onOpen: (id: string) => void; onGone: () => void }) {
  const q = useList(listId);
  const tasks = useListTasks(listId);
  const act = useAct();
  const [settings, setSettings] = useState(false);
  const [boardBy, setBoardBy] = useState<BoardBy>("section");
  const [text, setText] = useState("");
  const [priority, setPriority] = useState("");
  const [status, setStatus] = useState<StatusFilter>("open");
  const moves = useTaskMoves(me);
  const list = q.data;

  const shown = useMemo(() => {
    const s = text.trim().toLowerCase();
    return tasks.rows.filter((t) => (status === "all" || (status === "open") === isOpenStatus(t.status)) && (!priority || t.priority === priority) && (!s || t.name.toLowerCase().includes(s)));
  }, [tasks.rows, text, priority, status]);

  if (q.isError) {
    const gone = q.error instanceof ApiError && q.error.status === 404;
    return <ErrorState error={q.error} onRetry={() => void q.refetch()} title={gone ? "List không còn hoặc bạn không có quyền xem" : "Không tải được list"} />;
  }
  if (!list) return <div className="flex flex-col gap-3" data-testid="list-page"><Skeleton className="h-10 w-1/2" /><Skeleton className="h-40 w-full" /></div>;

  const p = progressOf(tasks.rows);
  const open = list.status === "active" || list.status === "paused";
  const today = vnToday();
  const cur = viewOf(view, list);
  const filtered = !!(text || priority || status !== "open");
  const clear = () => { setText(""); setPriority(""); setStatus("open"); };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="list-page" data-list-id={list.id}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="flex min-w-0 items-center gap-2 text-lg font-semibold tracking-tight" data-testid="screen-title">
          {hasEmoji(list.icon) ? <span aria-hidden>{list.icon}</span> : list.color ? <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ background: list.color }} /> : null}
          <span className="truncate">{list.name}</span>
        </h2>
        <Badge tone={STATUS_TONE[list.status]} data-testid="list-status">{LIST_STATUS_LABEL[list.status]}</Badge>
        {list.kind === "personal" && <Badge>Cá nhân</Badge>}
        {list.priority && <span className="text-xs text-muted-foreground">Ưu tiên {PRIORITY_LABEL[list.priority]!.toLowerCase()}</span>}
        {list.due_date && <span className={cn("text-xs tabular-nums", open && list.due_date < today && p.done < p.total ? "font-medium text-bad" : "text-muted-foreground")}>Hạn {dueText(list.due_date, null, today)}</span>}
        <span className="flex items-center gap-2 text-xs tabular-nums text-muted-foreground" data-testid="list-progress" title="Việc xong trên tổng số việc (không tính huỷ, không làm)">
          <span className="h-1.5 w-20 overflow-hidden rounded-full bg-border"><span className="block h-full bg-primary" style={{ width: `${p.pct}%` }} /></span>
          {p.done}/{p.total} · {p.pct}%
        </span>
        <span className="ml-auto flex items-center gap-1">
          <Tip label={list.pinned ? "Bỏ ghim" : "Ghim lên đầu thanh bên"}><span><Button variant="ghost" className="!px-2" aria-label={list.pinned ? "Bỏ ghim list" : "Ghim list"} onClick={() => void act(() => put(`/workspace/lists/${list.id}/pin`, { pinned: !list.pinned }))}>{list.pinned ? <PinOff size={16} aria-hidden /> : <Pin size={16} aria-hidden />}</Button></span></Tip>
          <Tip label="Cài đặt list"><span><Button variant="ghost" className="!px-2" aria-label="Cài đặt list" data-testid="list-settings-btn" onClick={() => setSettings(true)}><Settings size={16} aria-hidden /></Button></span></Tip>
        </span>
      </header>
      <Segmented label="Tab của list" role="tab" value={tab === "tq" ? "tq" : "viec"} onChange={onTab} items={[{ value: "tq", label: "Tổng quan", testid: "tab-tq" }, { value: "viec", label: "Việc", testid: "tab-viec" }]} className="self-start" />

      {tab === "tq" ? (
        <ListOverview list={list} tasks={tasks.rows} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="list-work">
          {open ? <QuickAdd defaults={{ assigneeId: me, listId: list.id }} /> : <p className="rounded-card border border-border bg-muted px-4 py-2 text-sm text-muted-foreground" data-testid="list-closed">List {LIST_STATUS_LABEL[list.status].toLowerCase()}, không nhận việc mới.</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Segmented label="Dạng xem" role="tab" value={cur} onChange={onView} items={VIEW_IDS.map((v) => ({ value: v, label: VIEW_LABEL[v], testid: `view-${v}` }))} />
          </div>
          {cur !== "calendar" && (
            <FilterCard>
              <FilterSearch value={text} onChange={setText} placeholder="Tìm theo tên việc" label="Tìm theo tên việc" />
              <FilterDivider />
              <div className="flex min-w-0 gap-2">
                <Select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Lọc theo ưu tiên">
                  <option value="">Mọi ưu tiên</option><option value="high">Ưu tiên cao</option><option value="medium">Ưu tiên trung bình</option><option value="low">Ưu tiên thấp</option>
                </Select>
                <Select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} aria-label="Lọc theo trạng thái"><option value="open">Đang mở</option><option value="closed">Đã đóng</option><option value="all">Tất cả</option></Select>
              </div>
            </FilterCard>
          )}
          {tasks.isLoading ? (
            <div className="flex flex-col gap-2"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
          ) : tasks.isError ? (
            <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />
          ) : (
            <>
              {tasks.truncated && <p className="text-xs text-warn">Chỉ hiện các việc đầu tiên của list; lọc hoặc đóng bớt việc cũ để xem phần còn lại.</p>}
              {cur === "calendar" ? (
                <Calendar list={list} rows={tasks.rows} moves={moves} onOpen={onOpen} />
              ) : cur === "board" ? (
                <Board list={list} rows={shown} me={me} moves={moves} onOpen={onOpen} by={boardBy} onBy={setBoardBy} />
              ) : (
                <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto rounded-card border border-border bg-card shadow-card" data-testid="task-scroll">
                  {shown.filter((t) => !t.parent_id).length === 0 ? (filtered ? <FilteredEmptyState onClear={clear} /> : <EmptyState title="List này chưa có việc" />) : <ListView list={list} rows={shown} me={me} moves={moves} onOpen={onOpen} />}
                </div>
              )}
            </>
          )}
        </div>
      )}
      {moves.dialog}
      {settings && <ListSettings list={list} me={me} onClose={() => setSettings(false)} onGone={() => { setSettings(false); onGone(); }} />}
    </div>
  );
}
