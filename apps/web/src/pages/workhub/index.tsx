import { idFromPath, idToPath } from "@soe/shared";
import { Briefcase, CalendarCheck, CalendarRange, ChartColumn, Gauge, Inbox, LayoutList, ListChecks, ListTodo, Menu as MenuIcon, Plus, Send, StickyNote, Timer, Users, Video } from "lucide-react";
import { useCommands, VIEW_SHORTCUTS } from "@/components/command-palette";
import { useEffect, useMemo, useState } from "react";
import { Modal, PageTitle, Select } from "@/components/ui/form";
import { NoAccessState } from "@/components/ui/states";
import { useMe } from "@/lib/session";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import { OpenTaskCtx, shownTaskOrder } from "./actions-context";
import { useQuery } from "@tanstack/react-query";
import { apiList, qs } from "@/lib/api";
import { useInboxCount, useInboxPrefs, useList, useSavedViews, useTags, WS } from "./api";
import type { Task } from "./types";
import { useDocked, useWideNav } from "./docked";
import { PathIcon, PATHS } from "./mock-icons";
import { SideViews } from "./saved-views";
import { SideTags } from "./side-tags";
import { DealTasksScreen } from "./deal-screen";
import { FieldsEditor } from "./list-fields";
import { ListPage, viewOf } from "./list-page";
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

type View = "inbox" | "today" | "week" | "mine" | "assigned" | "meetings" | "lists" | "deal" | "staff" | "focus" | "sticky" | "summary" | "workload";
const VIEWS: View[] = ["inbox", "today", "week", "mine", "assigned", "meetings", "workload", "lists", "deal", "focus", "sticky", "summary", "staff"];
/** Screens that are not one task query. */
type Own = "staff" | "lists" | "deal" | "focus" | "sticky" | "summary" | "workload";
const OWN: View[] = ["staff", "lists", "deal", "focus", "sticky", "summary", "workload"];
const URL_DEFAULTS = { v: "today", viec: "", list: "", tab: "", xem: "", sv: "", tag: "", them: "", xl: "", td: "" };
/** Leaving a screen clears what the others keep in the address. */
const CLEAR = { viec: "", list: "", tab: "", xem: "", sv: "", tag: "", td: "" };

const TITLE: Record<View, string> = { inbox: "Inbox", today: "Hôm nay", week: "7 ngày tới", mine: "Việc của tôi", assigned: "Tôi giao", meetings: "Họp", lists: "Các list", deal: "Việc theo deal", staff: "Nhân viên của tôi", focus: "Focus", sticky: "Sticky note", summary: "Summary", workload: "Workload" };
const ICON: Record<View, React.ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>> = { inbox: Inbox, today: CalendarCheck, week: CalendarRange, mine: ListTodo, assigned: Send, meetings: Video, lists: LayoutList, deal: Briefcase, staff: Users, focus: Timer, sticky: StickyNote, summary: ChartColumn, workload: Gauge };

/** The number beside a smart list: the total the server sends for the same query as the screen (open tasks, one row asked). */
function useSmartCounts(me: string, today: string): Partial<Record<View, number>> {
  const defs: [View, Record<string, string>][] = [
    ["today", { assignee_id: me, due_to: today }],
    ["week", { assignee_id: me, due_from: today, due_to: addDays(today, 7) }],
    ["mine", { assignee_id: me }],
    ["assigned", { assigner_id: me }],
    ["meetings", { assignee_id: me, kind: "meeting" }],
  ];
  const q = useQuery({
    queryKey: [WS, "smart-counts", me, today],
    enabled: !!me,
    staleTime: 30_000,
    queryFn: async () => Object.fromEntries(await Promise.all(defs.map(async ([v, p]) => [v, (await apiList<Task>(`/workspace/tasks${qs({ ...p, status: "open", limit: 1, include_total: true })}`)).total ?? 0] as const))) as Partial<Record<View, number>>,
  });
  return q.data ?? {};
}

/** The screens fed by one task query; `me` is the signed-in person. */
function specFor(view: Exclude<View, Own>, me: string, today: string): ScreenSpec {
  switch (view) {
    case "inbox":
      return { id: "inbox", title: TITLE.inbox, path: "/workspace/inbox", params: {}, grouping: "flat", inbox: true, defaults: { assigneeId: me }, emptyTitle: "Inbox trống", emptyHint: "Mọi việc đã đủ list, hạn, ưu tiên và người nhận." };
    case "today":
      return { id: "today", title: TITLE.today, path: "/workspace/tasks", params: { assignee_id: me, due_to: today }, grouping: "due", defaults: { assigneeId: me, dueDate: today }, emptyTitle: "Hôm nay không có việc", emptyHint: "Thêm việc cho hôm nay, hoặc xem 7 ngày tới." };
    case "week":
      return { id: "week", title: TITLE.week, path: "/workspace/tasks", params: { assignee_id: me, due_from: today, due_to: addDays(today, 7) }, grouping: "due", defaults: { assigneeId: me }, emptyTitle: "7 ngày tới không có việc" };
    case "mine":
      return { id: "mine", title: TITLE.mine, path: "/workspace/tasks", params: { assignee_id: me }, grouping: "due", defaults: { assigneeId: me }, pendingApproval: true, matrix: true, emptyTitle: "Chưa có việc nào giao cho bạn" };
    case "meetings":
      return { id: "meetings", title: TITLE.meetings, path: "/workspace/tasks", params: { assignee_id: me, kind: "meeting" }, grouping: "due", defaults: { assigneeId: me }, emptyTitle: "Bạn chưa có cuộc họp nào" };
    case "assigned":
      return { id: "assigned", title: TITLE.assigned, path: "/workspace/tasks", params: { assigner_id: me }, grouping: "assignee", showAssignee: true, defaults: {}, emptyTitle: "Bạn chưa giao việc nào" };
  }
}

const TOOLS: View[] = ["focus", "sticky", "workload", "summary", "staff"];
/** The colour of the icon of a smart list (as in the mockup). */
const TONE: Partial<Record<View, string>> = { inbox: "text-primary", today: "text-ok", week: "text-ai", mine: "text-info", assigned: "text-warn", deal: "text-teal", meetings: "text-pink" };
const SMART: View[] = ["inbox", "today", "week", "mine", "assigned", "meetings", "deal"];

function SideItem({ active, onClick, icon: Icon, path, tone, label, count, testid, phoneHidden }: { active: boolean; onClick: () => void; icon: React.ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>; /** The icon as drawn in the mockup (wins over `icon`). */ path?: string; tone?: string; label: string; count?: number; testid?: string; /** Already in the bottom bar of a phone. */ phoneHidden?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-current={active ? "page" : undefined} data-testid={testid} className={cn("flex min-h-11 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-2 text-left text-[13px] transition-colors lg:w-full sm:h-[34px] sm:min-h-[34px]", phoneHidden && "max-sm:hidden", active ? "bg-primary-soft font-medium text-primary" : "text-foreground hover:bg-muted")}>
      <span className={cn("grid w-[18px] place-items-center", path ? tone : active ? "" : "text-muted-foreground")}>{path ? <PathIcon d={path} size={16} /> : <Icon size={16} aria-hidden />}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {!!count && <span className="text-xs tabular-nums text-faint" data-testid={`${testid}-count`}>{count}</span>}
    </button>
  );
}

const PHONE_TABS: View[] = ["today", "inbox", "week", "focus"];

/** The bottom bar of a phone: Hôm nay, Inbox (with its count), 7 ngày tới, Focus. Every tab is 48px tall; the rest of the screens stay in the strip above. */
function PhoneTabs({ view, count, inboxName, onGo }: { view: View | "list"; count: number; inboxName: string; onGo: (v: View) => void }) {
  return (
    <nav aria-label="Workhub trên điện thoại" data-testid="phone-tabs" className="grid shrink-0 grid-cols-4 border-t border-border-soft bg-card px-1 pb-[max(0.375rem,env(safe-area-inset-bottom))] pt-1.5 sm:hidden">
      {PHONE_TABS.map((v) => {
        const Icon = ICON[v];
        const label = v === "inbox" ? inboxName : v === "week" ? "7 ngày" : TITLE[v];
        return (
          <button key={v} type="button" onClick={() => onGo(v)} aria-current={view === v ? "page" : undefined} data-testid={`tab-${v}`} className={cn("flex min-h-12 flex-col items-center justify-center gap-0.5 text-[11px] font-medium", view === v ? "text-primary" : "text-muted-foreground")}>
            <span className="relative"><Icon size={22} aria-hidden />{v === "inbox" && count > 0 && <span className="absolute -right-3 -top-1.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 text-primary-foreground tabular-nums">{count > 99 ? "99+" : count}</span>}</span>
            {label}
          </button>
        );
      })}
    </nav>
  );
}

/** The row of icons over the smart lists: Workload, Focus, Sticky note, Summary, Nhân viên của tôi. */
function ToolIcons({ items, view, onGo }: { items: View[]; view: string; onGo: (v: View) => void }) {
  return (
    <div role="toolbar" aria-label="Công cụ" className="mb-2 flex gap-0.5 border-b border-border-soft px-1 pb-2.5">
      {items.map((v) => {
        return (
          <button key={v} type="button" onClick={() => onGo(v)} aria-label={TITLE[v]} title={TITLE[v]} aria-current={view === v ? "page" : undefined} data-testid={`nav-${v}`} className={cn("grid h-8 flex-1 place-items-center rounded-lg", view === v ? "bg-primary-soft text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
            <PathIcon d={PATHS[v as keyof typeof PATHS]} size={17} />
          </button>
        );
      })}
    </div>
  );
}

/** Workhub (module 10): three columns (Module 12 V1-B): the side bar, the screen, the detail of a task (a fixed column from 1280px, a drawer below). */
export function WorkhubPage() {
  const me = useMe().data;
  const [u, setU] = useUrlState(URL_DEFAULTS);
  const [adding, setAdding] = useState(false);
  const [phoneMenu, setPhoneMenu] = useState(false);
  const [treeFields, setTreeFields] = useState(false);
  const [boardMode, setBoardMode] = useState(false); // a task screen in Kanban: no empty detail column
  const inbox = useInboxCount();
  const inboxPrefs = useInboxPrefs();
  const docked = useDocked();
  const wideNav = useWideNav();
  const listId = u.list ? idFromPath(u.list) : null;
  const listQ = useList(listId);
  const listView = listQ.data ? viewOf(u.xem, listQ.data) : null;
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
  const counts = useSmartCounts(uid, today);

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

  // The detail column: the arrows step through the rows on the screen, Esc closes it (a drawer closes itself). Typing, menus and dialogs keep their keys.
  useEffect(() => {
    if (!taskId || !docked) return;
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (document.querySelector("[role=dialog],[role=menu],[role=listbox],[data-radix-popper-content-wrapper]")) return;
      if (e.key === "Escape") { e.preventDefault(); setU({ viec: "" }); return; }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const order = shownTaskOrder();
      const i = order.indexOf(taskId);
      const next = i < 0 ? order[0] : order[i + (e.key === "ArrowDown" ? 1 : -1)];
      if (!next) return;
      e.preventDefault();
      setU({ viec: idToPath(next) });
      requestAnimationFrame(() => document.querySelector(`[data-task-id="${next}"]`)?.scrollIntoView({ block: "nearest" }));
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [taskId, docked]); // eslint-disable-line react-hooks/exhaustive-deps

  const savedName = (savedViews.data ?? []).find((v) => v.id === svId)?.name;
  const tagPath = (tags.data ?? []).find((t) => t.id === tagId)?.path;
  const spec = useMemo((): ScreenSpec | null => {
    if (!me || listId) return null;
    if (svId) return { id: `sv-${svId}`, title: savedName ?? "Bộ lọc", path: "/workspace/tasks", params: {}, grouping: "due", defaults: { assigneeId: uid }, emptyTitle: "Không có việc nào khớp bộ lọc này", saved: svId };
    if (tagId) return { id: `tag-${tagId}`, title: tagPath ? `#${tagPath}` : "Tag", path: "/workspace/tasks", params: { tag_id: tagId }, grouping: "due", defaults: { assigneeId: uid }, emptyTitle: "Chưa có việc nào gắn tag này" };
    return !OWN.includes(view as View) && view !== "list" ? specFor(view as Exclude<View, Own>, uid, today) : null;
  }, [me, view, uid, today, listId, svId, tagId, savedName, tagPath]);
  const quickDefaults: QuickDefaults = listId ? { assigneeId: uid, listId } : (spec?.defaults ?? { assigneeId: uid });
  const go = (v: View) => { setPhoneMenu(false); setU({ v, ...CLEAR }); };
  const roleOk = !!me && (me.permissions.includes("workspace:task:read"));
  if (me && !roleOk) return <NoAccessState hint="Workhub dành cho Manager, Leader và nhân viên. Tài khoản của bạn không dùng mục này." />;
  const active = view === "list" ? "" : svId ? (savedName ?? "Bộ lọc") : tagId ? (tagPath ? `#${tagPath}` : "Tag") : TITLE[view];
  const tools = TOOLS.filter((v) => v !== "staff" || canStaff);
  const plain = !svId && !tagId;
  const padded = "flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-4 py-4 sm:px-6";

  return (
    <OpenTaskCtx.Provider value={taskId}>
    <div className="flex min-h-0 flex-1 flex-col bg-card lg:flex-row" data-testid="workhub">
      <PageTitle>Workhub</PageTitle>
      <nav aria-label="Workhub" className={cn("no-scrollbar shrink-0 gap-1 overflow-x-auto px-3 py-2 lg:w-[236px] lg:flex-col lg:gap-0.5 lg:overflow-y-auto lg:border-r lg:border-border-soft lg:px-2.5 lg:py-3.5", phoneMenu ? "flex" : "max-sm:hidden sm:flex")}>
        {wideNav && <ToolIcons items={tools} view={view} onGo={go} />}
        {SMART.map((v) => <SideItem key={v} phoneHidden={PHONE_TABS.includes(v)} testid={`nav-${v}`} active={view === v && plain} icon={ICON[v]} path={PATHS[v as keyof typeof PATHS]} tone={TONE[v]} label={v === "inbox" ? (inboxPrefs.data?.name ?? TITLE[v]) : TITLE[v]} count={v === "inbox" ? (inbox.data ?? 0) : counts[v]} onClick={() => go(v)} />)}
        {!wideNav && [...tools, "lists" as View].map((v) => <SideItem key={v} phoneHidden={PHONE_TABS.includes(v)} testid={`nav-${v}`} active={view === v && plain} icon={ICON[v]} label={TITLE[v]} onClick={() => go(v)} />)}
        <SideLists listId={listId} canShared={canStaff} onPick={(id) => { setPhoneMenu(false); setU({ ...CLEAR, list: idToPath(id) }); }} onOverview={() => go("lists")} overviewActive={view === "lists" && plain} onTreeFields={isManager ? () => setTreeFields(true) : undefined} />
        <div className="hidden lg:block"><SideTags activeId={tagId} onPick={(id) => setU({ ...CLEAR, tag: idToPath(id) })} /><SideViews activeId={svId} onPick={(id) => setU({ ...CLEAR, sv: idToPath(id) })} onGone={() => setU({ ...CLEAR, v: "today" })} /></div>
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:min-w-[420px]">
        <div className="px-3 pt-1 sm:hidden"><button type="button" aria-label="Danh mục Workhub" aria-expanded={phoneMenu} data-testid="phone-menu" onClick={() => setPhoneMenu((x) => !x)} className="grid size-11 place-items-center rounded-lg text-foreground hover:bg-muted"><MenuIcon size={20} aria-hidden /></button></div>
        <div className={cn("px-4 pt-2 sm:px-6 lg:hidden", !phoneMenu && "max-sm:hidden")}><MobileLists listId={listId} onPick={(id) => setU(id ? { ...CLEAR, list: idToPath(id) } : { ...CLEAR, v: "today" })} /></div>
        <div className={cn("px-4 pt-2 sm:px-6 lg:hidden", !phoneMenu && "max-sm:hidden")}><MobileExtras svId={svId} tagId={tagId} onSaved={(id) => setU({ ...CLEAR, sv: idToPath(id) })} onTag={(id) => setU({ ...CLEAR, tag: idToPath(id) })} /></div>
        {me && !spec && !listId && view === "staff" && <div className={padded}><h2 className="mb-3 text-lg font-semibold tracking-tight" data-testid="screen-title">{active}</h2><StaffScreen me={uid} onOpen={(id) => setU({ viec: idToPath(id) })} /></div>}
        {me && !spec && !listId && view === "lists" && <div className={padded}><h2 className="mb-3 text-lg font-semibold tracking-tight" data-testid="screen-title">{active}</h2><ListsOverviewScreen onOpen={(id) => setU({ ...CLEAR, list: idToPath(id) })} /></div>}
        {me && !spec && !listId && view === "deal" && <div className={padded}><h2 className="mb-3 text-lg font-semibold tracking-tight" data-testid="screen-title">{active}</h2><DealTasksScreen me={uid} onOpen={(id) => setU({ viec: idToPath(id) })} /></div>}
        {me && !spec && !listId && view === "focus" && <div className={padded}><h2 className="mb-3 text-lg font-semibold tracking-tight" data-testid="screen-title">{active}</h2><FocusScreen me={uid} /></div>}
        {me && !spec && !listId && view === "sticky" && <div className={padded}><h2 className="mb-3 text-lg font-semibold tracking-tight" data-testid="screen-title">{active}</h2><StickyScreen /></div>}
        {me && !spec && !listId && view === "summary" && <div className={padded}><h2 className="mb-3 text-lg font-semibold tracking-tight" data-testid="screen-title">{active}</h2><SummaryScreen /></div>}
        {me && !spec && !listId && view === "workload" && <div className={padded}><h2 className="mb-3 text-lg font-semibold tracking-tight" data-testid="screen-title">{active}</h2><WorkloadScreen onOpen={(id) => setU({ viec: idToPath(id) })} /></div>}
        {me && view === "mine" && !listId && !svId && !tagId && <div className="px-4 pt-3 sm:px-6"><MiniStrip onGo={() => go("workload")} /></div>}
        {me && spec && <TaskScreen key={spec.id} spec={spec} me={uid} autoProcess={u.xl === "1"} onAutoDone={() => setU({ xl: "" })} onOpen={(id) => setU({ viec: idToPath(id) })} onClose={() => setU({ viec: "" })} onBoard={setBoardMode} />}
        {me && listId && <div className={padded}><ListPage key={listId} listId={listId} me={uid} tab={u.tab} view={u.xem} doc={u.td} onDoc={(id) => setU({ td: id ? idToPath(id) : "" })} onTab={(t) => setU({ tab: t, td: "" })} onView={(x) => setU({ xem: x })} onOpen={(id) => setU({ viec: idToPath(id) })} onGone={() => setU({ ...CLEAR, v: "today" })} /></div>}
      </div>
      {!taskId && docked && !!me && view !== "inbox" && !(spec && boardMode) && (!!spec || (!!listId && u.tab !== "tq" && u.tab !== "tl" && listView === "list")) && <aside aria-label="Chi tiết việc" data-testid="task-dock-empty" className="hidden w-[400px] shrink-0 flex-col items-center justify-center gap-1 border-l border-border-soft bg-card px-8 text-center text-[13px] text-muted-foreground lg:flex"><PathIcon d={PATHS.today} size={22} className="text-faint" />Chọn một việc để xem chi tiết</aside>}
      {taskId && me && <TaskPanel key={taskId} id={taskId} me={uid} docked={docked} onClose={() => setU({ viec: "" })} onOpenTask={(id) => setU({ viec: idToPath(id) })} />}
      <button type="button" aria-label="Thêm việc" data-testid="fab-add" onClick={() => setAdding(true)} className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-4 z-40 grid size-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg sm:hidden"><Plus size={24} aria-hidden /></button>
      {me && <PhoneTabs view={listId || svId || tagId ? "list" : view} count={inbox.data ?? 0} inboxName={inboxPrefs.data?.name ?? TITLE.inbox} onGo={go} />}
      {treeFields && <Modal title="Trường tuỳ chỉnh mặc định của cây" open onClose={() => setTreeFields(false)} wide><FieldsEditor listId={null} canEdit={isManager} /></Modal>}
      <QuickAddModal open={addOpen} onClose={() => { setAdding(false); setU({ them: "" }); }} defaults={quickDefaults} />
    </div>
    </OpenTaskCtx.Provider>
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
