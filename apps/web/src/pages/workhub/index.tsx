import { idFromPath, idToPath } from "@soe/shared";
import { Briefcase, CalendarCheck, CalendarRange, Inbox, ListTodo, Plus, Send, SlidersHorizontal, Users } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Modal, PageTitle } from "@/components/ui/form";
import { NoAccessState } from "@/components/ui/states";
import { useMe } from "@/lib/session";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import { useInboxCount } from "./api";
import { DealTasksScreen } from "./deal-screen";
import { FieldsEditor } from "./list-fields";
import { ListPage } from "./list-page";
import { MobileLists, SideLists } from "./side-lists";
import { addDays, vnToday } from "./model";
import { QuickAddModal, type QuickDefaults } from "./quick-add";
import { TaskScreen, type ScreenSpec } from "./screens";
import { StaffScreen } from "./staff";
import { TaskPanel } from "./task-panel";

type View = "inbox" | "today" | "week" | "mine" | "assigned" | "deal" | "staff";
const VIEWS: View[] = ["inbox", "today", "week", "mine", "assigned", "deal", "staff"];
const URL_DEFAULTS = { v: "today", viec: "", list: "", tab: "", xem: "" };

const TITLE: Record<View, string> = { inbox: "Inbox", today: "Hôm nay", week: "7 ngày tới", mine: "Việc của tôi", assigned: "Tôi giao", deal: "Việc theo deal", staff: "Nhân viên của tôi" };
const ICON: Record<View, React.ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>> = { inbox: Inbox, today: CalendarCheck, week: CalendarRange, mine: ListTodo, assigned: Send, deal: Briefcase, staff: Users };

/** The screens fed by one task query; `me` is the signed-in person. */
function specFor(view: Exclude<View, "staff" | "deal">, me: string, today: string): ScreenSpec {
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
  const view: View | "list" = listId ? "list" : (VIEWS as string[]).includes(u.v) ? (u.v as View) : "today";
  const taskId = u.viec ? idFromPath(u.viec) : null;
  const uid = me?.user.id ?? "";
  const roles = me?.user.roles ?? [];
  const canStaff = roles.includes("leader") || roles.includes("manager");
  const isManager = roles.includes("manager");
  const today = vnToday();

  // Key N adds a task from anywhere on the page (not while typing).
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "n" || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.closest("[role=dialog]"))) return;
      e.preventDefault();
      setAdding(true);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const spec = useMemo(() => (me && view !== "staff" && view !== "deal" && view !== "list" ? specFor(view, uid, today) : null), [me, view, uid, today]);
  const quickDefaults: QuickDefaults = listId ? { assigneeId: uid, listId } : (spec?.defaults ?? { assigneeId: uid });
  const go = (v: View) => setU({ v, list: "", viec: "", tab: "", xem: "" });
  const roleOk = !!me && (me.permissions.includes("workspace:task:read"));
  if (me && !roleOk) return <NoAccessState hint="Workhub dành cho Manager, Leader và nhân viên. Tài khoản của bạn không dùng mục này." />;
  const active = view === "list" ? "" : TITLE[view];
  const items = (VIEWS.filter((v) => v !== "staff" || canStaff)).map((v) => ({ v, Icon: ICON[v] }));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row lg:gap-4" data-testid="workhub">
      <PageTitle>Workhub</PageTitle>
      <nav aria-label="Workhub" className="no-scrollbar flex shrink-0 gap-1 overflow-x-auto lg:w-56 lg:flex-col lg:overflow-visible">
        {items.map(({ v, Icon }) => <SideItem key={v} testid={`nav-${v}`} active={view === v} icon={Icon} label={TITLE[v]} count={v === "inbox" ? (inbox.data ?? 0) : undefined} onClick={() => go(v)} />)}
        {isManager && <SideItem testid="nav-tree-fields" active={false} icon={SlidersHorizontal} label="Trường mặc định" onClick={() => setTreeFields(true)} />}
        <SideLists listId={listId} canShared={canStaff} onPick={(id) => setU({ list: idToPath(id), viec: "", tab: "", xem: "" })} />
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <MobileLists listId={listId} onPick={(id) => setU(id ? { list: idToPath(id), viec: "", tab: "", xem: "" } : { list: "", v: "today" })} />
        {view !== "list" && <h2 className="text-lg font-semibold tracking-tight" data-testid="screen-title">{active}</h2>}
        {me && view === "staff" && <StaffScreen me={uid} onOpen={(id) => setU({ viec: idToPath(id) })} />}
        {me && view === "deal" && <DealTasksScreen me={uid} onOpen={(id) => setU({ viec: idToPath(id) })} />}
        {me && spec && <TaskScreen key={spec.id} spec={spec} me={uid} onOpen={(id) => setU({ viec: idToPath(id) })} />}
        {me && listId && <ListPage key={listId} listId={listId} me={uid} tab={u.tab} view={u.xem} onTab={(t) => setU({ tab: t })} onView={(x) => setU({ xem: x })} onOpen={(id) => setU({ viec: idToPath(id) })} onGone={() => setU({ list: "", v: "today", tab: "", xem: "" })} />}
      </div>
      <button type="button" aria-label="Thêm việc" data-testid="fab-add" onClick={() => setAdding(true)} className="fixed bottom-4 right-4 z-40 grid size-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg sm:hidden"><Plus size={24} aria-hidden /></button>
      {treeFields && <Modal title="Trường mặc định của cây" open onClose={() => setTreeFields(false)} wide><FieldsEditor listId={null} canEdit={isManager} /></Modal>}
      <QuickAddModal open={adding} onClose={() => setAdding(false)} defaults={quickDefaults} />
      {taskId && me && <TaskPanel key={taskId} id={taskId} me={uid} onClose={() => setU({ viec: "" })} onOpenTask={(id) => setU({ viec: idToPath(id) })} />}
    </div>
  );
}
