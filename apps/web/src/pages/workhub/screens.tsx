import type { FilterNode } from "@soe/shared";
import { Check, CheckCheck, ChevronDown, ListChecks, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, ErrorText, Select } from "@/components/ui/form";
import { EmptyState, ErrorState, FilteredEmptyState } from "@/components/ui/states";
import { FilterSearch } from "@/components/ui/filter-bar";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { cn } from "@/lib/utils";
import { useInboxPrefs, useListNames, useSavedViews, useTaskPages } from "./api";
import { useOpenTaskId, useRegisterOrder } from "./actions-context";
import { AdvancedChip, AdvancedFilter } from "./filters";
import { InboxProcess } from "./inbox-process";
import { useTaskMoves } from "./list-views/moves";
import { NameDialog, useViewActions } from "./saved-views";
import { SelectMenuItem, TaskActions } from "./task-actions";
import { Segmented } from "@/components/ui/segmented";
import { Board } from "./list-views/board";
import { MyMatrix } from "./list-views/matrix";
import type { ListDetail } from "./types";
import { PathIcon, PATHS } from "./mock-icons";
import { quickFilter } from "./filter-model";
import { groupByDue, PRIORITY_LABEL, vnToday, type Group } from "./model";
import { TaskRowsSkeleton } from "./row-skeleton";
import { useDocked, usePhone } from "./docked";
import { QuickAdd, type QuickDefaults } from "./quick-add";
import { TaskRow } from "./task-row";
import { InboxCells, InboxHeader } from "./inbox-cells";
import { InboxPrefsDialog } from "./inbox-prefs";
import type { Task } from "./types";
import { useTick } from "./use-tick";

export type Grouping = "due" | "assignee" | "flat";

export interface ScreenSpec {
  /** Query identity and test id. */
  id: string;
  title: string;
  path: string;
  params: Record<string, string | number | boolean | undefined>;
  grouping: Grouping;
  /** The Inbox hides the status filter and says what is missing on each row. */
  inbox?: boolean;
  /** Hide the add line (the screens of other people's work). */
  noAdd?: boolean;
  defaults?: QuickDefaults;
  showAssignee?: boolean;
  /** A group shown first: tasks waiting for my approval. */
  pendingApproval?: boolean;
  emptyTitle: string;
  /** One line under the empty title (what to do next). */
  emptyHint?: string;
  /** A saved filter of the person: the screen reads its filter (`saved_filter_id`) and the advanced filter edits the saved one. */
  saved?: string;
  /** Extra filters (`adv`) are not offered (a screen whose filter is its definition, like a tag). */
  noAdv?: boolean;
  /** The screen also has the Ma trận Eisenhower view (Việc của tôi only, design 9.2). */
  matrix?: boolean;
}

type Status = "open" | "closed" | "all";
type Mode = "list" | "board" | "matrix";

/**
 * The Kanban of a screen that gathers tasks of many lists use only the system fields (status, deadline): this is the "list" they are given,
 * with no groups of its own and always open for moves (what a person may move is decided by the commands, as in a list).
 */
const SYSTEM_SOURCE = { sections: [], status: "active" } as unknown as ListDetail;

function groupRows(rows: Task[], g: Grouping, now: Date): Group<Task>[] {
  if (g === "due") return groupByDue(rows, now);
  if (g === "flat") return rows.length ? [{ key: "all", label: "", rows }] : [];
  const review = rows.filter((r) => r.status === "review");
  const by = new Map<string, Task[]>();
  for (const r of rows.filter((x) => x.status !== "review")) {
    const k = r.assignee_name ?? "Chưa có người nhận";
    (by.get(k) ?? by.set(k, []).get(k)!).push(r);
  }
  const out: Group<Task>[] = [];
  if (review.length) out.push({ key: "review", label: "Chờ duyệt", rows: review, tone: "warn" });
  for (const [k, v] of by) out.push({ key: k, label: k, rows: v });
  return out;
}

/** The status, priority and name filters over a screen. */
function useFilters(inbox?: boolean) {
  const [status, setStatus] = useState<Status>("open");
  const [priority, setPriority] = useState("");
  const [q, setQ] = useState("");
  return { status: inbox ? "open" : status, setStatus, priority, setPriority, q, setQ };
}

/** "Thứ Bảy, 13/12": the day shown next to the title of Hôm nay. */
const todayLabel = (d: Date): string => d.toLocaleDateString("vi-VN", { weekday: "long", day: "2-digit", month: "2-digit", timeZone: "Asia/Ho_Chi_Minh" }).replace(/^./, (c) => c.toUpperCase());

/** "Đang lọc: Ưu tiên Cao · Đang mở": what narrows the screen, for the empty result. */
function filterSummary(f: { status: Status; priority: string; q: string }, adv: unknown, inbox?: boolean): string {
  const parts = [
    f.q ? `Tên có «${f.q}»` : "",
    f.priority ? `Ưu tiên ${PRIORITY_LABEL[f.priority] ?? f.priority}` : "",
    !inbox && f.status !== "open" ? (f.status === "closed" ? "Đã đóng" : "Tất cả trạng thái") : "",
    adv ? "Bộ lọc nâng cao" : "",
  ].filter(Boolean);
  return parts.length ? `Đang lọc: ${parts.join(" · ")}` : "Thử bỏ bớt điều kiện lọc.";
}

function GroupBlock({ g, shut, onToggle, children }: { g: Group<Task>; shut: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <section aria-label={g.label || undefined} data-testid={`group-${g.key}`} className="mt-2 first:mt-0">
      {g.label && (
        <button type="button" onClick={onToggle} aria-expanded={!shut} className={cn("flex min-h-11 items-center gap-1.5 px-3 text-left text-xs font-semibold sm:h-8 sm:min-h-8", g.tone === "bad" ? "text-bad" : g.tone === "warn" ? "text-warn" : "text-foreground")}>
          <ChevronDown size={12} aria-hidden className={cn("transition-transform", shut && "-rotate-90")} />
          {g.label}
          <span className="font-medium tabular-nums text-faint">{g.rows.length}</span>
        </button>
      )}
      {!shut && <ul>{children}</ul>}
    </section>
  );
}

/** A screen of tasks: add line, filters, groups, tick, "Tải thêm". The four screens of design 9.1 differ only in their `ScreenSpec`. */
export function TaskScreen({ spec, me, onOpen, autoProcess, onAutoDone, onClose, onBoard }: { spec: ScreenSpec; me: string; onOpen: (id: string) => void; /** Closes the detail pane. */ onClose?: () => void; /** Tells the page that the screen is in Kanban (no empty detail column then). */ onBoard?: (on: boolean) => void; /** The address asked for Xử lý Inbox (the palette's command): it is open until `onAutoDone` (which clears the address). */ autoProcess?: boolean; onAutoDone?: () => void }) {
  const f = useFilters(spec.inbox);
  const filter = useMemo(() => quickFilter(f.q, f.priority), [f.q, f.priority]);
  const [advLocal, setAdvLocal] = useState<FilterNode | undefined>(undefined);
  const saved = useSavedViews(undefined, !!spec.saved);
  const view = spec.saved ? (saved.data ?? []).find((v) => v.id === spec.saved) : undefined;
  const views = useViewActions();
  const [saveAs, setSaveAs] = useState<FilterNode | null>(null);
  const [opened, setOpened] = useState(false);
  // On a phone a tap on an Inbox row opens the sheet that classifies it (Xử lý Inbox, that task first), not the detail.
  const phone = usePhone();
  const docked = useDocked();
  const [sheetFirst, setSheetFirst] = useState<string | null>(null);
  const [grouping, setGrouping] = useState<Grouping>(spec.grouping);
  const [mode, setMode] = useState<Mode>("list");
  // The detail column opens a task by itself only in the list (Dương 18/12): `autoId` is that task while the person has not opened one on their own; going to Kanban closes it, a task they opened stays.
  const [autoId, setAutoId] = useState<string | null>(null);
  const pickAuto = (id: string) => { setAutoId(id); onOpen(id); };
  const userOpen = (id: string) => { setAutoId(null); onOpen(id); };
  const changeMode = (m: Mode) => { setMode(m); if (m !== "list" && autoId) { setAutoId(null); onClose?.(); } };
  const openRow = spec.inbox && phone ? (id: string) => { setSheetFirst(id); setOpened(true); } : userOpen;
  useEffect(() => { onBoard?.(mode !== "list"); return () => onBoard?.(false); }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const inboxPrefs = useInboxPrefs();
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  const toggleGroup = (k: string) => setShut((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const processing = opened || (!!autoProcess && !!spec.inbox);
  const adv = spec.saved ? ((view?.filter as FilterNode | null | undefined) ?? undefined) : advLocal;
  const setAdv = (n: FilterNode | undefined) => (spec.saved ? void views.update(spec.saved, { filter: n ?? null }) : setAdvLocal(n));
  const moves = useTaskMoves(me);
  const q = useTaskPages(spec.id, spec.path, { ...spec.params, status: spec.inbox ? undefined : f.status, filter: filter as never, ...(spec.saved ? { saved_filter_id: spec.saved } : { adv: adv as never }) }, !spec.saved || !!view || saved.isError);
  const waiting = useTaskPages(`${spec.id}-approve`, "/workspace/tasks", { approver_id: me, status: "open" }, !!spec.pendingApproval);
  // The matrix gives every card the right-click menu, which needs the whole task: in that mode the pages of the screen load on, one after another, until every task of the matrix is known.
  useEffect(() => {
    if (mode === "matrix" && q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage();
    if (mode === "matrix" && waiting.hasNextPage && !waiting.isFetchingNextPage) void waiting.fetchNextPage();
  }, [mode, q, waiting]);
  const { tick, dialog } = useTick();
  const now = new Date();
  const today = vnToday(now);
  const rows = q.rows;
  const waitingRows = waiting.rows.filter((r) => r.status === "review");
  const names = useListNames([...rows, ...waitingRows].map((r) => r.list_id));
  const groups = useMemo(() => groupRows(rows, grouping, now), [rows, grouping]); // eslint-disable-line react-hooks/exhaustive-deps
  const filtered = !!(f.q || f.priority || (!spec.inbox && f.status !== "open") || (!spec.saved && adv));
  const clear = () => { f.setQ(""); f.setPriority(""); f.setStatus("open"); if (!spec.saved) setAdvLocal(undefined); };
  const approveKey = "approve";
  const order = [...(shut.has(approveKey) ? [] : waitingRows), ...groups.filter((g) => !shut.has(g.key)).flatMap((g) => g.rows)].map((r) => r.id);
  const renderRow = (t: Task) => <TaskRow key={t.id} task={t} today={today} me={me} listName={t.list_id ? names.get(t.list_id)?.name : undefined} showAssignee={spec.showAssignee} missing={spec.inbox} onOpen={openRow} onTick={(x) => void tick(x)} trailing={spec.inbox ? <InboxCells task={t} me={me} /> : undefined} />;
  const total = rows.length + waitingRows.length;
  return (
    <TaskActions me={me} tasks={[...rows, ...waitingRows]} moves={moves} onOpen={onOpen}>
    <Order ids={order} autoPick={docked && !spec.inbox && !processing && mode === "list"} onPick={pickAuto} />
    <div className="flex min-h-0 flex-1 flex-col" data-testid={`screen-${spec.id}`}>
      <header className="flex flex-wrap items-center gap-2.5 px-4 pb-2.5 pt-4 sm:px-6">
        <h2 className="min-w-0 truncate text-lg font-semibold" data-testid="screen-title">{spec.inbox ? (inboxPrefs.data?.name ?? spec.title) : spec.title}</h2>
        {!q.isLoading && <span className="text-xs tabular-nums text-muted-foreground">{spec.id === "today" ? `${todayLabel(now)} · ` : ""}{total}{q.hasNextPage ? "+" : ""} việc{spec.inbox ? " chưa đủ thông tin" : ""}</span>}
        <span className="flex-1" />
        {!spec.inbox && <Segmented label="Dạng xem" role="tab" value={mode} onChange={changeMode} items={[{ value: "list", label: "Danh sách", testid: "mode-list" }, { value: "board", label: "Kanban", testid: "mode-board" }, ...(spec.matrix ? [{ value: "matrix" as const, label: "Ma trận Eisenhower", testid: "mode-matrix" }] : [])]} />}
        {spec.inbox && <Button onClick={() => setOpened(true)} data-testid="inbox-process-btn"><ListChecks size={15} aria-hidden /> Xử lý Inbox</Button>}
        {!spec.noAdv && (
          <AdvancedFilter iconOnly otherActive={!!(f.q || f.priority || (!spec.inbox && f.status !== "open"))} value={adv} onChange={setAdv} fields={[]} status={spec.inbox ? "open" : f.status} meId={me} onSave={spec.saved ? undefined : setSaveAs}
            head={<>
              <FilterSearch value={f.q} onChange={f.setQ} placeholder="Tìm theo tên việc" label="Tìm theo tên việc" />
              <Select value={f.priority} onChange={(e) => f.setPriority(e.target.value)} aria-label="Lọc theo ưu tiên">
                <option value="">Mọi ưu tiên</option>
                <option value="high">Ưu tiên cao</option>
                <option value="medium">Ưu tiên trung bình</option>
                <option value="low">Ưu tiên thấp</option>
              </Select>
              {!spec.inbox && (
                <Select value={f.status} onChange={(e) => f.setStatus(e.target.value as Status)} aria-label="Lọc theo trạng thái">
                  <option value="open">Đang mở</option>
                  <option value="closed">Đã đóng</option>
                  <option value="all">Tất cả</option>
                </Select>
              )}
            </>} />
        )}
        <Menu align="end" trigger={<Button variant="ghost" className="!size-8 !min-h-8 !p-0 text-muted-foreground" aria-label="Sắp xếp và nhóm" title="Sắp xếp và nhóm"><PathIcon d={PATHS.sort} size={16} stroke={2} /></Button>}>
          {([["due", "Nhóm theo hạn"], ["assignee", "Nhóm theo người nhận"], ["flat", "Không nhóm"]] as const).map(([k, label]) => (
            <MenuItem key={k} onSelect={() => setGrouping(k)}>{grouping === k ? <Check size={14} aria-hidden /> : <span className="size-3.5" aria-hidden />}{label}</MenuItem>
          ))}
          <MenuSeparator />
          <SelectMenuItem />
          {spec.inbox && <MenuItem data-testid="inbox-prefs-btn" onSelect={() => setPrefsOpen(true)}>Đổi tên và tiêu chí</MenuItem>}
        </Menu>
      </header>
      {!spec.noAdd && <div className="px-4 pb-2 sm:px-6"><QuickAdd defaults={spec.defaults} /></div>}
      {filtered && (
        <div className="flex flex-wrap items-center gap-2 px-4 pb-2 sm:px-6" data-testid="screen-filters">
          {(f.q || f.priority || (!spec.inbox && f.status !== "open")) && (
            <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted py-1 pl-3 pr-1 text-xs">
              <span className="truncate">{filterSummary(f, undefined, spec.inbox).replace("Đang lọc: ", "")}</span>
              <button type="button" aria-label="Bỏ lọc nhanh" className="grid size-5 shrink-0 place-items-center rounded-full hover:bg-border" onClick={() => { f.setQ(""); f.setPriority(""); f.setStatus("open"); }}><X size={12} aria-hidden /></button>
            </span>
          )}
          {!spec.noAdv && <AdvancedChip value={adv} onClear={() => setAdv(undefined)} />}
        </div>
      )}
      <div className={cn("contain-scroll-y min-h-0 flex-1 overflow-y-auto", mode !== "list" ? "flex flex-col px-4 pb-3 sm:px-6" : "px-3 pb-6")} data-testid="task-scroll">
        {mode === "matrix" ? (
          <MyMatrix params={{ status: f.status, filter: filter as never, ...(spec.saved ? { saved_filter_id: spec.saved } : { adv: adv as never }) }} me={me} moves={moves} onOpen={userOpen} filtered={filtered} onClear={clear} />
        ) : q.isLoading ? (
          <TaskRowsSkeleton />
        ) : q.isError && q.data === undefined ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được danh sách việc" />
        ) : (
          mode === "board" ? (
            <>
              <Board list={SYSTEM_SOURCE} rows={[...waitingRows, ...rows]} me={me} moves={moves} onOpen={userOpen} by="status" />
              {q.hasNextPage && <div className="flex shrink-0 justify-center pt-2"><Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()} data-testid="board-more">Tải thêm</Button></div>}
            </>
          ) : (
          <>
            {spec.inbox && rows.length > 0 && <InboxHeader />}
            {waitingRows.length > 0 && (
              <GroupBlock g={{ key: approveKey, label: "Chờ tôi duyệt", rows: waitingRows, tone: "warn" }} shut={shut.has(approveKey)} onToggle={() => toggleGroup(approveKey)}>{waitingRows.map(renderRow)}</GroupBlock>
            )}
            {groups.map((g) => <GroupBlock key={g.key} g={g} shut={shut.has(g.key)} onToggle={() => toggleGroup(g.key)}>{g.rows.map(renderRow)}</GroupBlock>)}
            {rows.length === 0 && waitingRows.length === 0 && (filtered ? <FilteredEmptyState onClear={clear} title="Không có việc khớp bộ lọc" hint={filterSummary(f, adv, spec.inbox)} /> : <EmptyState title={spec.emptyTitle} hint={spec.emptyHint} icon={spec.inbox ? CheckCheck : undefined} />)}
            {q.hasNextPage && (
              <div className="flex justify-center p-3"><Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Tải thêm</Button></div>
            )}
          </>
          )
        )}
      </div>
      <ErrorText error={q.isError ? null : q.error} />
      {dialog}
      {moves.dialog}
      {saveAs && <NameDialog title="Lưu thành bộ lọc" confirm="Lưu" onClose={() => setSaveAs(null)} onSave={(name) => views.create(name, "all", null, { view_type: null, filter: saveAs, group_by: null, sort: null, columns: null })} />}
      {prefsOpen && <InboxPrefsDialog me={me} onClose={() => setPrefsOpen(false)} />}
      {processing && <InboxProcess me={me} first={sheetFirst ?? undefined} onClose={() => { setOpened(false); setSheetFirst(null); onAutoDone?.(); }} onOpen={onOpen} />}
    </div>
    </TaskActions>
  );
}

/** Tells the selection the order the rows are shown in (it needs the context of TaskActions, so it is a child). */
function Order({ ids, autoPick, onPick }: { ids: string[]; autoPick: boolean; onPick: (id: string) => void }) {
  useRegisterOrder(ids);
  const open = useOpenTaskId();
  const done = useRef(false);
  // The detail column is never empty on a wide screen (the mockup): the first task of the screen is chosen once, when the rows arrive.
  useEffect(() => {
    if (!autoPick) { done.current = false; return; } // back to the list: it picks again
    if (done.current || ids.length === 0) return;
    done.current = true;
    if (!open) onPick(ids[0]!);
  }, [ids, autoPick, open, onPick]);
  return null;
}
