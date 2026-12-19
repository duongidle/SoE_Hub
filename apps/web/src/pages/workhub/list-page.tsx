import type { FilterNode } from "@soe/shared";
import { MoreHorizontal, Pin, PinOff, Settings, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, Select } from "@/components/ui/form";
import { FilterSearch } from "@/components/ui/filter-bar";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { Segmented } from "@/components/ui/segmented";
import { UnderlineTabs } from "@/components/ui/v2";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, FilteredEmptyState, NoAccessState } from "@/components/ui/states";
import { TaskRowsSkeleton } from "./row-skeleton";
import { Tip } from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api";
import { put, useAct, useFieldDefs, useFieldValues, useList, useListTasks, usePeopleByIds } from "./api";
import { AdvancedChip, AdvancedFilter } from "./filters";
import { ListViewsMenu, NameDialog, useViewActions, type ViewSnapshot } from "./saved-views";
import { SelectToggle, TaskActions } from "./task-actions";
import type { TableChoice } from "./list-views/table-model";
import { Board, type BoardBy } from "./list-views/board";
import { Gantt } from "./list-views/gantt";
import { Matrix } from "./list-views/matrix";
import { TaskTable } from "./list-views/table-view";
import { FieldGroupedList, type ListGroup } from "./list-views/field-list";
import { groupByField, sortByField } from "./field-model";
import { ListView } from "./list-views/list-view";
import { useTaskMoves } from "./list-views/moves";
import { progressOf, splitBySection } from "./list-views/progress";
import { ListOverview } from "./list-overview";
import { ListDocs } from "./docs/docs-tab";
import { FlagChips } from "./list-flags";
import { ListSettings } from "./list-settings";
import { DuplicateListDialog, SaveTemplateDialog } from "./templates";
import { useMe } from "@/lib/session";
import { useUrlState } from "@/lib/use-url-state";
import { idToPath } from "@soe/shared";
import { dueText, isOpenStatus, LIST_STATUS_LABEL, PRIORITY_LABEL, vnToday } from "./model";
import { QuickAdd } from "./quick-add";
import type { ListDetail, ListStatus, SavedView } from "./types";
import { cn } from "@/lib/utils";
import { PersonDot } from "./person-dot";
import { useDocked } from "./docked";
import { useOpenTaskId } from "./actions-context";

export type ListTab = "tq" | "viec" | "tl";
export type ListViewId = "list" | "table" | "board" | "gantt" | "matrix";
const VIEW_IDS: ListViewId[] = ["list", "table", "board", "gantt", "matrix"];
const VIEW_LABEL: Record<ListViewId, string> = { list: "Danh sách", table: "Bảng", board: "Kanban", gantt: "Gantt", matrix: "Ma trận Eisenhower" };
/** The Lịch view is gone (Dương 18/12): an old address, saved view or default that still says "calendar" opens the Gantt. */
const oldView = (v: string): string => (v === "calendar" ? "gantt" : v);
const STATUS_TONE: Record<ListStatus, "ok" | "info" | "warn" | "muted"> = { active: "info", paused: "warn", done: "ok", archived: "muted" };

/** The view a list opens in: the one in the address, else the list's own default (a view not built yet falls back to Danh sách). */
export function viewOf(param: string, list: Pick<ListDetail, "default_view">): ListViewId {
  if ((VIEW_IDS as string[]).includes(oldView(param))) return oldView(param) as ListViewId;
  const dv = oldView(list.default_view ?? "");
  return (VIEW_IDS as string[]).includes(dv) ? (dv as ListViewId) : "list";
}

const hasEmoji = (s: string | null): s is string => !!s && /\p{Extended_Pictographic}/u.test(s);
type StatusFilter = "open" | "closed" | "all";

/** The page of one task list (design 9.1): a head with its name and state, the tab Tổng quan and the tab Việc with the views Danh sách, Bảng, Kanban, Gantt and Ma trận. */
export function ListPage({ listId, me, tab, view, doc, onDoc, onTab, onView, onOpen, onGone }: { listId: string; me: string; tab: string; view: string; /** The document open in its preview (address form), and how to open or close one (a plain id, null closes). */ doc: string; onDoc: (id: string | null) => void; onTab: (t: ListTab) => void; onView: (v: ListViewId) => void; onOpen: (id: string) => void; onGone: () => void }) {
  const q = useList(listId);
  const [adv, setAdv] = useState<FilterNode | undefined>(undefined);
  // The whole list always loads (its progress, the overview); with an advanced filter the views read a second, filtered load.
  const base = useListTasks(listId);
  const narrowed = useListTasks(listId, adv, !!adv);
  const tasks = adv ? narrowed : base;
  const act = useAct();
  const [settings, setSettings] = useState(false);
  const [tplDlg, setTplDlg] = useState<"save" | "dup" | null>(null);
  const roles = useMe().data?.user.roles ?? [];
  const [, setU] = useUrlState({ list: "", viec: "", tab: "", xem: "" });
  // Columns of the Kanban: a list with groups opens by group, one without opens by status; the default is fixed when the list first shows (a group made while looking does not move the columns).
  const [autoBy, setAutoBy] = useState<{ id: string; by: BoardBy } | null>(null);
  if (q.data && autoBy?.id !== listId) setAutoBy({ id: listId, by: q.data.sections.length > 0 ? "section" : "status" });
  const [pickBy, setPickBy] = useState<{ id: string; by: BoardBy } | null>(null);
  const boardBy: BoardBy = pickBy?.id === listId ? pickBy.by : (autoBy?.id === listId ? autoBy.by : "status");
  const setBoardBy = (by: BoardBy) => setPickBy({ id: listId, by });
  const [text, setText] = useState("");
  const [priority, setPriority] = useState("");
  const [status, setStatus] = useState<StatusFilter>("open");
  // Custom fields (design 9.2): group the list by one, keep the tasks with one value of one, sort by one. The values come from one query per field, never per task.
  const defs = useFieldDefs(listId);
  const usable = useMemo(() => (defs.data ?? []).filter((f) => f.region !== "review" && f.type !== "attachment" && f.type !== "long_text"), [defs.data]);
  const [groupField, setGroupField] = useState("");
  const [sortSpec, setSortSpec] = useState("");
  const [boardField, setBoardField] = useState("");
  const [activeView, setActiveView] = useState<string | null>(null);
  const [applied, setApplied] = useState<{ cols: string[] | null; sort: string | null; n: number } | null>(null);
  const [saveFilter, setSaveFilter] = useState<FilterNode | null>(null);
  const [tableNow, setTableNow] = useState<TableChoice | null>(null);
  const views = useViewActions();
  const sortField = sortSpec.split(":")[0] ?? "";
  const boardChoices = useMemo(() => usable.filter((f) => f.type === "single_select"), [usable]);
  const boardDef = boardChoices.find((f) => f.id === boardField) ?? boardChoices[0];
  const gv = useFieldValues(groupField || null, listId);
  const sv = useFieldValues(sortField || null, listId);
  const bv = useFieldValues(boardBy === "field" ? (boardDef?.id ?? null) : null, listId);
  const people = usePeopleByIds([gv, sv].flatMap((x, i) => (usable.find((f) => f.id === [groupField, sortField][i])?.type === "user" ? [...x.values.values()].filter((v): v is string => typeof v === "string") : [])));
  const nameOf = (k: string) => people.get(k)?.full_name ?? "…";
  const moves = useTaskMoves(me);
  const list = q.data;

  const shown = useMemo(() => {
    const s = text.trim().toLowerCase();
    let rows = tasks.rows.filter((t) => (status === "all" || (status === "open") === isOpenStatus(t.status)) && (!priority || t.priority === priority) && (!s || t.name.toLowerCase().includes(s)));
    const sf = usable.find((f) => f.id === sortField);
    if (sf && sv.ready) rows = sortByField(sf, rows, sv.values, sortSpec.endsWith(":desc") ? "desc" : "asc", nameOf);
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks.rows, text, priority, status, usable, sortField, sortSpec, sv.ready, sv.values, people]);
  const gdef = usable.find((f) => f.id === groupField);
  const fieldGroups = useMemo((): ListGroup[] | null => {
    const top = shown.filter((t) => !t.parent_id);
    if (gdef && gv.ready) return groupByField(gdef, top, gv.values, nameOf).map((g) => ({ key: g.key, label: g.label, rows: g.rows }));
    if (!gdef && sortField && sv.ready && list) return splitBySection(list.sections, shown).map((g) => ({ key: g.key, label: g.section?.name ?? (list.sections.length ? "Không có nhóm" : ""), rows: g.rows }));
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, gdef, gv.ready, gv.values, sortField, sv.ready, list, people]);

  if (q.isError && q.data === undefined) {
    const gone = q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 403);
    if (gone) return <NoAccessState title="List không còn hoặc bạn không có quyền xem" hint="Chỉ đội ngũ của list thấy việc trong list. Nhờ Quản lý list thêm bạn." />;
    return <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được list" />;
  }
  if (!list) return <div className="flex flex-col gap-3" data-testid="list-page"><Skeleton className="h-10 w-1/2" /><Skeleton className="h-40 w-full" /></div>;

  const p = progressOf(base.rows);
  const open = list.status === "active" || list.status === "paused";
  const today = vnToday();
  const cur = viewOf(view, list);
  const filtered = !!(text || priority || status !== "open" || adv);
  // The ids the filters let through, for the views that read their own data (Gantt, Ma trận); null = no filter besides the status, which they ask the server for.
  const visibleIds = text || priority || adv ? new Set(shown.map((t) => t.id)) : null;
  const clear = () => { setText(""); setPriority(""); setStatus("open"); setAdv(undefined); setActiveView(null); };

  // What a saved view keeps: the kind of view, the filter, the group, the sort and (Bảng) the columns.
  const tableSort = tableNow?.sort ? `${tableNow.sort.key}:${tableNow.sort.dir}` : null;
  const snapshot: ViewSnapshot = { view_type: cur, filter: adv, group_by: groupField || null, sort: cur === "table" ? tableSort : sortSpec || null, columns: cur === "table" ? (tableNow?.cols ?? null) : null };
  const applyView = (v: SavedView) => {
    setAdv((v.filter as FilterNode | null) ?? undefined);
    if (v.view_type === null) return;
    onView(oldView(v.view_type) as ListViewId);
    setGroupField(v.group_by ?? "");
    if (v.view_type === "table") setApplied({ cols: v.columns, sort: v.sort, n: Date.now() });
    else setSortSpec(v.sort ?? "");
  };

  return (
    <TaskActions me={me} tasks={base.rows} moves={moves} onOpen={onOpen} canDep={cur === "gantt"}>
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="list-page" data-list-id={list.id}>
      <header className="flex items-center gap-x-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="flex min-w-0 items-center gap-2 text-lg font-semibold tracking-tight" data-testid="screen-title">
          {hasEmoji(list.icon) ? <span aria-hidden>{list.icon}</span> : list.color ? <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ background: list.color }} /> : null}
          <span className="truncate">{list.name}</span>
        </h2>
        <Badge tone={STATUS_TONE[list.status]} data-testid="list-status">{LIST_STATUS_LABEL[list.status]}</Badge>
        {list.kind === "personal" && <Badge>Cá nhân</Badge>}
        {list.priority && <span className="text-xs text-muted-foreground">Ưu tiên {PRIORITY_LABEL[list.priority]!.toLowerCase()}</span>}
        {list.due_date && <span className={cn("text-xs tabular-nums", open && list.due_date < today && p.done < p.total ? "font-medium text-bad" : "text-muted-foreground")}>Hạn {dueText(list.due_date, null, today)}</span>}
        <span className="flex items-center gap-2 text-xs tabular-nums text-muted-foreground" data-testid="list-progress" title="Việc xong trên tổng số việc (không tính huỷ, không làm)">
          <span className="h-1 w-16 overflow-hidden rounded-full bg-border-soft"><span className="block h-full bg-primary" style={{ width: `${p.pct}%` }} /></span>
          {p.done}/{p.total} · {p.pct}%
        </span>
        <FlagChips flags={list.flags} idleDays={list.idle_days} />
        </div>
        {list.members.length > 0 && <span className="flex shrink-0 items-center -space-x-1.5" data-testid="list-members" aria-label="Đội ngũ list">{list.members.slice(0, 4).map((m) => <PersonDot key={m.user_id} name={m.full_name ?? "?"} />)}</span>}
        <span className="flex shrink-0 items-center gap-1">
          {tab === "tl" && <Button className="mr-1" data-testid="docs-upload" onClick={() => document.querySelector<HTMLInputElement>("[data-testid=docs-file-input]")?.click()}><Upload size={15} aria-hidden />Tải tài liệu lên</Button>}
          <Tip label={list.pinned ? "Bỏ ghim" : "Ghim lên đầu thanh bên"}><span><Button variant="ghost" className="!px-2" aria-label={list.pinned ? "Bỏ ghim list" : "Ghim list"} onClick={() => void act(() => put(`/workspace/lists/${list.id}/pin`, { pinned: !list.pinned }))}>{list.pinned ? <PinOff size={16} aria-hidden /> : <Pin size={16} aria-hidden />}</Button></span></Tip>
          <Tip label="Cài đặt list"><span><Button variant="ghost" className="!px-2" aria-label="Cài đặt list" data-testid="list-settings-btn" onClick={() => setSettings(true)}><Settings size={16} aria-hidden /></Button></span></Tip>
          {list.can.manage && (
            <Menu trigger={<button type="button" aria-label="Thêm thao tác" data-testid="list-more" className="grid size-9 place-items-center rounded-lg text-muted-foreground hover:bg-muted"><MoreHorizontal size={16} aria-hidden /></button>}>
              <MenuItem onSelect={() => setTplDlg("save")}>Lưu thành mẫu…</MenuItem>
              <MenuItem onSelect={() => setTplDlg("dup")}>Nhân bản list…</MenuItem>
            </Menu>
          )}
        </span>
      </header>
      <div className="flex flex-wrap items-end gap-x-4 border-b border-border-soft">
      <UnderlineTabs className="border-b-0" label="Tab của list" value={tab === "tq" || tab === "tl" ? tab : "viec"} onChange={onTab} items={[{ value: "viec", label: "Việc", testid: "tab-viec" }, { value: "tq", label: "Tổng quan", testid: "tab-tq" }, { value: "tl", label: "Tài liệu", testid: "tab-tl" }]} />
      {tab !== "tq" && tab !== "tl" && (
        <div className="ml-auto flex flex-wrap items-center gap-1.5 pb-1" data-testid="list-toolbar">
          <Segmented label="Dạng xem" role="tab" value={cur} onChange={(v) => setU({ xem: v, ...(v !== "list" ? { viec: "" } : {}) })} items={VIEW_IDS.map((v) => ({ value: v, label: VIEW_LABEL[v], testid: `view-${v}` }))} />
          <AdvancedFilter iconOnly otherActive={!!(text || priority || status !== "open")} value={adv} onChange={(n) => { setAdv(n); setActiveView(null); }} fields={defs.data ?? []} listId={list.id} status={status} meId={me} onSave={setSaveFilter}
            head={<>
              <FilterSearch value={text} onChange={setText} placeholder="Tìm theo tên việc" label="Tìm theo tên việc" />
              <Select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Lọc theo ưu tiên">
                <option value="">Mọi ưu tiên</option><option value="high">Ưu tiên cao</option><option value="medium">Ưu tiên trung bình</option><option value="low">Ưu tiên thấp</option>
              </Select>
              <Select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} aria-label="Lọc theo trạng thái"><option value="open">Đang mở</option><option value="closed">Đã đóng</option><option value="all">Tất cả</option></Select>
              {usable.length > 0 && cur === "list" && (
                <Select value={groupField} onChange={(e) => setGroupField(e.target.value)} aria-label="Nhóm theo">
                  <option value="">Nhóm theo nhóm công việc</option>
                  {usable.map((f) => <option key={f.id} value={f.id}>Nhóm theo {f.name}</option>)}
                </Select>
              )}
              {usable.length > 0 && (cur === "list" || cur === "board") && (
                <Select value={sortSpec} onChange={(e) => setSortSpec(e.target.value)} aria-label="Sắp xếp theo trường">
                  <option value="">Sắp theo hạn</option>
                  {usable.flatMap((f) => [<option key={f.id + "a"} value={`${f.id}:asc`}>{f.name} (tăng dần)</option>, <option key={f.id + "d"} value={`${f.id}:desc`}>{f.name} (giảm dần)</option>])}
                </Select>
              )}
            </>} />
          <ListViewsMenu listId={list.id} snapshot={snapshot} activeId={activeView} onActive={setActiveView} onApply={applyView} />
          <SelectToggle />
        </div>
      )}
      </div>

      {tab === "tq" ? (
        <ListOverview list={list} tasks={base.rows} />
      ) : tab === "tl" ? (
        <ListDocs list={list} doc={doc} onDoc={onDoc} onOpenTask={onOpen} />
      ) : (
        <>
        <FirstPick ids={shown.filter((t) => !t.parent_id).map((t) => t.id)} on={cur === "list"} onPick={onOpen} />
        <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="list-work">
          {open ? <QuickAdd defaults={{ assigneeId: me, listId: list.id }} /> : <p className="rounded-card bg-muted px-4 py-2 text-sm text-muted-foreground shadow-surface" data-testid="list-closed">List {LIST_STATUS_LABEL[list.status].toLowerCase()}, không nhận việc mới.</p>}
          <AdvancedChip value={adv} onClear={() => { setAdv(undefined); setActiveView(null); }} />
          {tasks.isLoading ? (
            <TaskRowsSkeleton />
          ) : tasks.isError && tasks.data === undefined ? (
            <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />
          ) : (
            <>
              {tasks.truncated && <p className="text-xs text-warn">Chỉ hiện các việc đầu tiên của list; lọc hoặc đóng bớt việc cũ để xem phần còn lại.</p>}
              {cur === "table" ? (
                <TaskTable list={list} rows={shown} me={me} moves={moves} onOpen={onOpen} fields={usable} truncated={tasks.truncated} filtered={filtered} onClear={clear} applied={applied} onChoice={setTableNow} totalsQuery={{ listId: list.id, status, text, priority, adv }} />
              ) : cur === "gantt" ? (
                <Gantt listId={list.id} status={status} rows={tasks.rows} visible={visibleIds} moves={moves} onOpen={onOpen} canMove={open} />
              ) : cur === "matrix" ? (
                <Matrix listId={list.id} status={status} me={me} visible={visibleIds} moves={moves} onOpen={onOpen} canMove={open} />
              ) : cur === "board" ? (
                <Board list={list} rows={shown} me={me} moves={moves} onOpen={onOpen} by={boardBy} onBy={setBoardBy} fields={boardChoices} fieldId={boardDef?.id ?? ""} onField={setBoardField} values={bv.values} />
              ) : (
                <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto" data-testid="task-scroll">
                  {shown.filter((t) => !t.parent_id).length === 0 ? (filtered ? <FilteredEmptyState onClear={clear} /> : <EmptyState title="List này chưa có việc" />) : fieldGroups ? <FieldGroupedList groups={fieldGroups} me={me} moves={moves} onOpen={onOpen} /> : <ListView list={list} rows={shown} me={me} moves={moves} onOpen={onOpen} />}
                </div>
              )}
            </>
          )}
        </div>
        </>
      )}
      {saveFilter && <NameDialog title="Lưu thành bộ lọc" confirm="Lưu" onClose={() => setSaveFilter(null)} onSave={(name) => views.create(name, "all", null, { view_type: null, filter: saveFilter, group_by: null, sort: null, columns: null })} />}
      {moves.dialog}
      {tplDlg === "save" && <SaveTemplateDialog list={list} canTree={roles.includes("leader") || roles.includes("manager")} onClose={() => setTplDlg(null)} />}
      {tplDlg === "dup" && <DuplicateListDialog list={list} onClose={() => setTplDlg(null)} onCreated={(id) => { setTplDlg(null); setU({ list: idToPath(id), viec: "", tab: "", xem: "" }); }} />}
      {settings && <ListSettings list={list} me={me} onClose={() => setSettings(false)} onGone={() => { setSettings(false); onGone(); }} />}
    </div>
    </TaskActions>
  );
}

/** The view Danh sách on a wide screen never leaves the detail column empty: the first task is chosen once, when the rows arrive (the other views open a task on a click). */
function FirstPick({ ids, on, onPick }: { ids: string[]; on: boolean; onPick: (id: string) => void }) {
  const docked = useDocked();
  const open = useOpenTaskId();
  const done = useRef(false);
  useEffect(() => {
    if (!on || !docked || done.current || ids.length === 0) return;
    done.current = true;
    if (!open) onPick(ids[0]!);
  }, [on, docked, ids, open, onPick]);
  return null;
}
