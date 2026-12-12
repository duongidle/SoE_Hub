import { idFromPath, idToPath } from "@soe/shared";
import { Briefcase, CalendarCheck, CalendarRange, ChartColumn, Gauge, Inbox, LayoutList, ListChecks, ListTodo, Plus, Send, SlidersHorizontal, StickyNote, Timer, Users } from "lucide-react";
import { useCommands, VIEW_SHORTCUTS } from "@/components/command-palette";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Modal, PageTitle, Select } from "@/components/ui/form";
import { NoAccessState } from "@/components/ui/states";
import { useMe } from "@/lib/session";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import { useInboxCount, useSavedViews, useTags } from "./api";
import { SideViews } from "./saved-views";
import { SideTags } from "./side-tags";
import { DealTasksScreen } from "./deal-screen";
import { FieldsEditor } from "./list-fields";
import { ListPage } from "./list-page";
import { ListsOverviewScreen } from "./lists-overview";
import { MobileLists, SideLists } from "./side-lists";
import { addDays, vnToday } from "./model";
import { QuickAddModal, type QuickDefaults } from "./quick-add";
import { TaskScreen, type ScreenSpec } from "./screens";
import { StaffScreen } from "./staff";
import { FocusScreen } from "./focus/focus-page";
import { StickyScreen } from "./sticky/sticky-page";
import { SummaryScreen } from "./summary";
import { MiniStrip, WorkloadScreen } from "./workload/workload-screen";
import { TaskPanel } from "./task-panel";

type View = "inbox" | "today" | "week" | "mine" | "assigned" | "lists" | "deal" | "staff" | "focus" | "sticky" | "summary" | "workload";
const VIEWS: View[] = ["inbox", "today", "week", "mine", "assigned", "workload", "lists", "deal", "focus", "sticky", "summary", "staff"];
/** Screens that are not one task query. */
type Own = "staff" | "lists" | "deal" | "focus" | "sticky" | "summary" | "workload";
const OWN: View[] = ["staff", "lists", "deal", "focus", "sticky", "summary", "workload"];
const URL_DEFAULTS = { v: "today", viec: "", list: "", tab: "", xem: "", sv: "", tag: "", them: "", xl: "", td: "" };
/** Leaving a screen clears what the others keep in the address. */
const CLEAR = { viec: "", list: "", tab: "", xem: "", sv: "", tag: "", td: "" };

const TITLE: Record<View, string> = { inbox: "Inbox", today: "Hôm nay", week: "7 ngày tới", mine: "Việc của tôi", assigned: "Tôi giao", lists: "Các list", deal: "Việc theo deal", staff: "Nhân viên của tôi", focus: "Focus", sticky: "Sticky note", summary: "Summary", workload: "Workload" };
const ICON: Record<View, React.ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>> = { inbox: Inbox, today: CalendarCheck, week: CalendarRange, mine: ListTodo, assigned: Send, lists: LayoutList, deal: Briefcase, staff: Users, focus: Timer, sticky: StickyNote, summary: ChartColumn, workload: Gauge };

/** The screens fed by one task query; `me` is the signed-in person. */
function specFor(view: Exclude<View, Own>, me: string, today: string): ScreenSpec {
  switch (view) {
    case "inbox":
      return { id: "inbox", title: TITLE.inbox, path: "/workspace/inbox", params: {}, grouping: "flat", inbox: true, defaults: { assigneeId: me }, emptyTitle: "Inbox trống" };
    case "today":
      return { id: "today", title: TITLE.today, path: "/workspace/tasks", params: { assignee_id: me, due_to: today }, grouping: "due", defaults: { assigneeId: me, dueDate: today }, emptyTitle: "Hôm nay không có việc" };
    case "week":
      return { id: "week", title: TITLE.week, path: "/workspace/tasks", params: { assignee_id: me, due_from: today, due_to: addDays(today, 7) }, grouping: "due", defaults: { assigneeId: me }, emptyTitle: "7 ngày tới không có việc" };
    case "mine":
      return { id: "mine", title: TITLE.mine, path: "/workspace/tasks", params: { assignee_id: me }, grouping: "due", defaults: { assigneeId: me }, pendingApproval: true, emptyTitle: "Chưa có việc nào giao cho bạn" };
    case "assigned":
      return { id: "assigned", title: TITLE.assigned, path: "/workspace/tasks", params: { assigner_id: me }, grouping: "assignee", showAssignee: true, defaults: {}, emptyTitle: "Bạn chưa giao việc nào" };
  }
}

function SideItem({ active, onClick, icon: Icon, label, count, testid }: { active: boolean; onClick: () => void; icon: React.ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>; label: string; count?: number; testid?: string }) {
  return (
    <button type="button" onClick={onClick} aria-current={active ? "page" : undefined} data-testid={testid} className={cn("flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 text-left text-sm transition-colors lg:w-full sm:min-h-9", active ? "bg-primary-soft font-semibold text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
      <Icon size={16} aria-hidden />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {!!count && <Badge tone={active ? "primary" : "muted"} className="tabular-nums" data-testid={`${testid}-count`}>{count}</Badge>}
    </button>
  );
}

/** Workhub (module 10): side bar of the screens, the screen in the middle, the detail of a task on the right. */
export function WorkhubPage() {
  const me = useMe().data;
  const [u, setU] = useUrlState(URL_DEFAULTS);
  const [adding, setAdding] = useState(false);
  const [treeFields, setTreeFields] = useState(false);
  const inbox = useInboxCount();
  const listId = u.list ? idFromPath(u.list) : null;
  const svId = !listId && u.sv ? idFromPath(u.sv) : null;
  const tagId = !listId && !svId && u.tag ? idFromPath(u.tag) : null;
  const savedViews = useSavedViews(undefined, !!svId);
  const tags = useTags("", !!tagId);
  const view: View | "list" = listId ? "list" : (VIEWS as string[]).includes(u.v) ? (u.v as View) : "today";
  const taskId = u.viec ? idFromPath(u.viec) : null;
  const uid = me?.user.id ?? "";
  const roles = me?.user.roles ?? [];
  const canStaff = roles.includes("leader") || roles.includes("manager");
  const isManager = roles.includes("manager");
  const today = vnToday();

  // "?them=1" (the palette's "Thêm việc" from another page) opens the add box; "?xl=1" opens Xử lý Inbox (TaskScreen); closing either clears the address.
  const addOpen = adding || u.them === "1";
  // The commands of the palette and their shortcut keys (N, T, 1 to 6 in a list); the keys and their remapping live in components/command-palette.
  useCommands([
    { id: "workhub.add", label: "Thêm việc", icon: Plus, run: () => setAdding(true) },
    { id: "workhub.today", label: "Về Hôm nay", icon: CalendarCheck, run: () => setU({ v: "today", ...CLEAR }) },
    { id: "workhub.workload", label: "Mở Workload", icon: Gauge, run: () => setU({ v: "workload", ...CLEAR }) },
    { id: "workhub.inbox.process", label: "Xử lý Inbox", icon: ListChecks, run: () => setU({ ...CLEAR, v: "inbox", xl: "1" }) },
    ...(listId ? VIEW_SHORTCUTS.map((v) => ({ id: v.id, label: `Đổi dạng xem: ${v.label}`, run: () => setU({ tab: "", xem: v.id.slice("workhub.view.".length) }) })) : []),
  ]);

  const savedName = (savedViews.data ?? []).find((v) => v.id === svId)?.name;
  const tagPath = (tags.data ?? []).find((t) => t.id === tagId)?.path;
  const spec = useMemo((): ScreenSpec | null => {
    if (!me || listId) return null;
    if (svId) return { id: `sv-${svId}`, title: savedName ?? "Bộ lọc", path: "/workspace/tasks", params: {}, grouping: "due", defaults: { assigneeId: uid }, emptyTitle: "Không có việc nào khớp bộ lọc này", saved: svId };
    if (tagId) return { id: `tag-${tagId}`, title: tagPath ? `#${tagPath}` : "Tag", path: "/workspace/tasks", params: { tag_id: tagId }, grouping: "due", defaults: { assigneeId: uid }, emptyTitle: "Chưa có việc nào gắn tag này" };
    return !OWN.includes(view as View) && view !== "list" ? specFor(view as Exclude<View, Own>, uid, today) : null;
  }, [me, view, uid, today, listId, svId, tagId, savedName, tagPath]);
  const quickDefaults: QuickDefaults = listId ? { assigneeId: uid, listId } : (spec?.defaults ?? { assigneeId: uid });
  const go = (v: View) => setU({ v, ...CLEAR });
  const roleOk = !!me && (me.permissions.includes("workspace:task:read"));
  if (me && !roleOk) return <NoAccessState hint="Workhub dành cho Manager, Leader và nhân viên. Tài khoản của bạn không dùng mục này." />;
  const active = view === "list" ? "" : svId ? (savedName ?? "Bộ lọc") : tagId ? (tagPath ? `#${tagPath}` : "Tag") : TITLE[view];
  const items = (VIEWS.filter((v) => v !== "staff" || canStaff)).map((v) => ({ v, Icon: ICON[v] }));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row lg:gap-4" data-testid="workhub">
      <PageTitle>Workhub</PageTitle>
      <nav aria-label="Workhub" className="no-scrollbar flex shrink-0 gap-1 overflow-x-auto lg:w-56 lg:flex-col lg:overflow-visible">
        {items.map(({ v, Icon }) => <SideItem key={v} testid={`nav-${v}`} active={view === v && !svId && !tagId} icon={Icon} label={TITLE[v]} count={v === "inbox" ? (inbox.data ?? 0) : undefined} onClick={() => go(v)} />)}
        {isManager && <SideItem testid="nav-tree-fields" active={false} icon={SlidersHorizontal} label="Trường tuỳ chỉnh mặc định" onClick={() => setTreeFields(true)} />}
        <div className="hidden lg:block"><SideViews activeId={svId} onPick={(id) => setU({ ...CLEAR, sv: idToPath(id) })} onGone={() => setU({ ...CLEAR, v: "today" })} /><SideTags activeId={tagId} onPick={(id) => setU({ ...CLEAR, tag: idToPath(id) })} /></div>
        <SideLists listId={listId} canShared={canStaff} onPick={(id) => setU({ ...CLEAR, list: idToPath(id) })} />
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <MobileLists listId={listId} onPick={(id) => setU(id ? { ...CLEAR, list: idToPath(id) } : { ...CLEAR, v: "today" })} />
        <MobileExtras svId={svId} tagId={tagId} onSaved={(id) => setU({ ...CLEAR, sv: idToPath(id) })} onTag={(id) => setU({ ...CLEAR, tag: idToPath(id) })} />
        {!listId && <h2 className="text-lg font-semibold tracking-tight" data-testid="screen-title">{active}</h2>}
        {me && !spec && !listId && view === "staff" && <StaffScreen me={uid} onOpen={(id) => setU({ viec: idToPath(id) })} />}
        {me && !spec && !listId && view === "lists" && <ListsOverviewScreen onOpen={(id) => setU({ ...CLEAR, list: idToPath(id) })} />}
        {me && !spec && !listId && view === "deal" && <DealTasksScreen me={uid} onOpen={(id) => setU({ viec: idToPath(id) })} />}
        {me && !spec && !listId && view === "focus" && <FocusScreen me={uid} />}
        {me && !spec && !listId && view === "sticky" && <StickyScreen />}
        {me && !spec && !listId && view === "summary" && <SummaryScreen />}
        {me && !spec && !listId && view === "workload" && <WorkloadScreen onOpen={(id) => setU({ viec: idToPath(id) })} />}
        {me && view === "mine" && !listId && !svId && !tagId && <MiniStrip onGo={() => go("workload")} />}
        {me && spec && <TaskScreen key={spec.id} spec={spec} me={uid} autoProcess={u.xl === "1"} onAutoDone={() => setU({ xl: "" })} onOpen={(id) => setU({ viec: idToPath(id) })} />}
        {me && listId && <ListPage key={listId} listId={listId} me={uid} tab={u.tab} view={u.xem} doc={u.td} onDoc={(id) => setU({ td: id ? idToPath(id) : "" })} onTab={(t) => setU({ tab: t, td: "" })} onView={(x) => setU({ xem: x })} onOpen={(id) => setU({ viec: idToPath(id) })} onGone={() => setU({ ...CLEAR, v: "today" })} />}
      </div>
      <button type="button" aria-label="Thêm việc" data-testid="fab-add" onClick={() => setAdding(true)} className="fixed bottom-4 right-4 z-40 grid size-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg sm:hidden"><Plus size={24} aria-hidden /></button>
      {treeFields && <Modal title="Trường tuỳ chỉnh mặc định của cây" open onClose={() => setTreeFields(false)} wide><FieldsEditor listId={null} canEdit={isManager} /></Modal>}
      <QuickAddModal open={addOpen} onClose={() => { setAdding(false); setU({ them: "" }); }} defaults={quickDefaults} />
      {taskId && me && <TaskPanel key={taskId} id={taskId} me={uid} onClose={() => setU({ viec: "" })} onOpenTask={(id) => setU({ viec: idToPath(id) })} />}
    </div>
  );
}

/** A phone has no side bar: the saved filters and the tags are one choice box each, like the lists. */
function MobileExtras({ svId, tagId, onSaved, onTag }: { svId: string | null; tagId: string | null; onSaved: (id: string) => void; onTag: (id: string) => void }) {
  const views = useSavedViews();
  const tags = useTags();
  const filters = (views.data ?? []).filter((v) => v.scope === "all" && v.view_type === null);
  if (filters.length === 0 && (tags.data ?? []).length === 0) return null;
  return (
    <div className="flex gap-2 lg:hidden" data-testid="mobile-extras">
      {filters.length > 0 && <Select value={svId ?? ""} onChange={(e) => e.target.value && onSaved(e.target.value)} aria-label="Bộ lọc đã lưu"><option value="">Bộ lọc đã lưu…</option>{filters.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select>}
      {(tags.data ?? []).length > 0 && <Select value={tagId ?? ""} onChange={(e) => e.target.value && onTag(e.target.value)} aria-label="Tag"><option value="">Tag…</option>{(tags.data ?? []).map((t) => <option key={t.id} value={t.id}>#{t.path}</option>)}</Select>}
    </div>
  );
}
