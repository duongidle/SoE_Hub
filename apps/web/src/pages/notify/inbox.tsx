import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Bell, Check, CheckCheck, ChevronDown, Pin, Plus, Search, Settings, SlidersHorizontal, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, ErrorText, iconButtonClass, Input, Modal, PageTitle, Select } from "@/components/ui/form";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { Popover } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { EmptyState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api, apiList, fmtTime, qs, type Page } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { useLeafChip } from "@/lib/page-chrome";
import { can, useMe, type Me } from "@/lib/session";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import type { PageAction } from "@/lib/page-actions";
import { AnnouncementsDialog } from "./announcements";
import { CATEGORY_ICON, rowAction, snoozeUntil, SNOOZE_LABEL, type SnoozeKind } from "./model";
import { ReminderForm, UpcomingReminders } from "./reminders";

export interface NotificationRow {
  id: string;
  type: string;
  category: string;
  priority: string;
  title: string;
  body: string;
  link: string | null;
  data: { code?: string };
  read_at: string | null;
  created_at: string;
  object_type?: string | null;
  object_id?: string | null;
  /** NULL: only to know. `open`: needs the person's action. `done`: handled. */
  action_state?: "open" | "done" | null;
  done_at?: string | null;
  snooze_until?: string | null;
}

export const CATEGORY_LABEL: Record<string, string> = { account: "Tài khoản", datahub: "Datahub", ai: "Kết nối AI", deal: "Quản lý Deal", reminder: "Nhắc hẹn", digest: "Bản tin", announcement: "Thông báo chung", feedback: "Góp ý", workhub: "Workhub", form: "Form", onboarding: "Onboarding", library: "Knowledge và AI Hub", automation: "Automation" };

const vnDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(iso));
const isPinned = (n: NotificationRow) => n.type === "announcement" && n.priority === "important" && !n.read_at;

/** Pinned important announcements first, then today, then earlier. */
function groups(rows: NotificationRow[]): { label: string; rows: NotificationRow[] }[] {
  const today = vnDay(new Date().toISOString());
  const out = [
    { label: "Ghim", rows: rows.filter(isPinned) },
    { label: "Hôm nay", rows: rows.filter((n) => !isPinned(n) && vnDay(n.created_at) === today) },
    { label: "Trước đó", rows: rows.filter((n) => !isPinned(n) && vnDay(n.created_at) !== today) },
  ];
  return out.filter((g) => g.rows.length > 0);
}

function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { ids?: string[]; all?: boolean }) => api("POST", "/notifications/read", body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["notifications"] });
      void qc.invalidateQueries({ queryKey: ["unread"] });
    },
  });
}

/** Dot colour by group (tokens only): reminders primary, general announcements green, digest and due reminders amber, the rest soft primary. */
function dotClass(n: NotificationRow): string {
  if (n.category === "reminder") return "bg-primary";
  if (n.category === "announcement") return "bg-ok-dot";
  if (n.category === "digest" || /due|overdue/.test(n.type)) return "bg-warn-dot";
  return "bg-primary/60";
}

/** Numbers in a body in bold (presentation only; the text is unchanged). A number inside a quoted name ("…" or “…”) stays plain. */
function BoldNumbers({ text }: { text: string }) {
  const parts = text.split(/("[^"]*"|“[^”]*”)/);
  return (
    <>
      {parts.map((seg, k) => (k % 2 === 1 ? seg : seg.split(/(\d[\d.,]*)/).map((part, i) => (i % 2 === 1 ? <strong key={`${k}-${i}`} className="font-semibold tabular-nums text-foreground">{part}</strong> : part))))}
    </>
  );
}

/** One notification: a flat row that opens its link and marks it read. The page the link opens shows "Không còn quyền xem" or "Đã bị xoá" by itself. */
function Item({ n, onOpened }: { n: NotificationRow; onOpened?: () => void }) {
  const nav = useNavigate();
  const mark = useMarkRead();
  const open = () => {
    if (!n.read_at) mark.mutate({ ids: [n.id] });
    onOpened?.();
    if (n.link) void nav({ href: n.link });
  };
  const unread = !n.read_at;
  const title = n.category === "reminder" && !n.title.startsWith("Nhắc hẹn") ? `Nhắc hẹn · ${n.title}` : n.title;
  return (
    <button type="button" data-testid="notification-item" onClick={open} className={cn("flex w-full items-start gap-3 px-5 py-3.5 text-left transition-colors", unread ? "bg-primary/[0.04] hover:bg-primary/[0.08]" : "bg-card hover:bg-muted")}>
      <span className="flex w-2 shrink-0 justify-center pt-1.5">{unread && <span aria-label="Chưa đọc" className={cn("size-2 rounded-full", dotClass(n))} />}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className={cn("text-[13px] leading-snug [overflow-wrap:anywhere]", unread ? "font-semibold text-foreground" : "font-medium text-muted-foreground")}>
            {isPinned(n) && <Pin size={12} aria-label="Ghim" className="mr-1 inline" />}
            {title}
          </span>
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground" title={fmtTime(n.created_at)}>{relTime(n.created_at)}</span>
        </span>
        {n.body && <span className={cn("mt-1 block text-[12.5px] leading-relaxed [overflow-wrap:anywhere]", unread ? "text-foreground/80" : "text-muted-foreground")}><BoldNumbers text={n.body} /></span>}
        {n.data?.code && <span className="mt-1 block font-mono text-lg tracking-widest">{n.data.code}</span>}
      </span>
    </button>
  );
}

/** Thời gian ngắn: "5 phút trước", "2 giờ trước", "Hôm qua 08:00", "24/11 08:00" (giờ Việt Nam, không giây). */
export function relTime(iso: string): string {
  const d = new Date(iso);
  const diff = Date.now() - d.getTime();
  const hm = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  if (diff < 60_000) return "Vừa xong";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} phút trước`;
  const day = vnDay(iso);
  const today = vnDay(new Date().toISOString());
  if (day === today) return `${Math.floor(diff / 3_600_000)} giờ trước`;
  if (day === vnDay(new Date(Date.now() - 86_400_000).toISOString())) return `Hôm qua ${hm}`;
  const [, m, dd] = day.split("-");
  return `${dd}/${m} ${hm}`;
}

/** The "Chưa đọc" filter: a toggle chip as tall as the segmented control next to it. */
function UnreadToggle({ on, onClick, count }: { on: boolean; onClick: () => void; count?: number }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cn("inline-flex h-[34px] shrink-0 items-center rounded-[10px] border px-3 text-xs transition-colors", on ? "border-primary/30 bg-primary-soft font-semibold text-primary" : "border-border font-medium text-muted-foreground hover:text-foreground")}>
      Chưa đọc{count ? <span className="ml-1.5 tabular-nums">{count}</span> : null}
    </button>
  );
}

type BellTab = "all" | "reminder" | "announcement";
const BELL_TABS: { value: BellTab; label: string }[] = [{ value: "all", label: "Tất cả" }, { value: "reminder", label: "Nhắc hẹn" }, { value: "announcement", label: "Thông báo chung" }];

/** Segmented buttons: the active one is a raised white chip. */
function Segments({ value, onChange }: { value: BellTab; onChange: (v: BellTab) => void }) {
  return (
    <div role="tablist" aria-label="Nhóm thông báo" className="flex items-center gap-1 rounded-[10px] border border-border bg-muted p-1">
      {BELL_TABS.map((t) => (
        <button key={t.value} type="button" role="tab" aria-selected={value === t.value} onClick={() => onChange(t.value)} className={cn("rounded-[7px] px-2.5 py-1 text-xs transition-colors", value === t.value ? "bg-card font-semibold text-foreground shadow-sm" : "font-medium text-muted-foreground hover:text-foreground")}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** The list of the bell: pinned announcements first, then the rest. */
function BellList({ rows, onOpened }: { rows: NotificationRow[]; onOpened?: () => void }) {
  const sorted = [...rows.filter(isPinned), ...rows.filter((n) => !isPinned(n))];
  return <div className="divide-y divide-border/60">{sorted.map((n) => <Item key={n.id} n={n} onOpened={onOpened} />)}</div>;
}

/** The bell: unread count (live through SSE), the latest notifications in a popover (all / reminders / general announcements, unread switch, "+" for a new reminder), and a toast for a new important one while the app is open. */
export function BellButton({ me }: { me: Me }) {
  const enabled = can(me, "notification:read");
  const [open, setOpen] = useState(false);
  const [announcing, setAnnouncing] = useState(false);
  const [tab, setTab] = useState<BellTab>("all");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [creating, setCreating] = useState(false);
  const canRemind = can(me, "notification:manage");
  const canAnnounce = can(me, "notification:announce");
  const mark = useMarkRead();
  const count = useQuery({ queryKey: ["unread"], queryFn: () => api<{ unread: number; action?: number }>("GET", "/notifications/unread-count"), enabled, retry: false });
  const category = tab === "all" ? "" : tab;
  const fetchList = (cat: string, unread: boolean) => apiList<NotificationRow>(`/notifications${qs({ limit: 20, category: cat, unread_only: unread })}`);
  // The watcher (all, 20 newest) always runs for the toast; the shown list is the same query until a filter is chosen.
  const watch = useQuery({ queryKey: ["notifications", "bell", "", false], queryFn: () => fetchList("", false), enabled, retry: false });
  const shown = useQuery({ queryKey: ["notifications", "bell", category, unreadOnly], queryFn: () => fetchList(category, unreadOnly), enabled: enabled && open, retry: false });
  const n = count.data?.unread ?? 0;
  const needs = count.data?.action ?? 0;

  // A new important notification pops a toast. The first load only records what is already there.
  const seen = useRef<Set<string> | null>(null);
  const nav = useNavigate();
  useEffect(() => {
    if (!watch.data) return;
    const rows = watch.data.data;
    if (seen.current === null) {
      seen.current = new Set(rows.map((r) => r.id));
      return;
    }
    for (const r of rows) {
      if (seen.current.has(r.id)) continue;
      seen.current.add(r.id);
      if (r.priority === "important" && !r.read_at) notify.ok(r.body ? `${r.title}: ${r.body}` : r.title, r.link ? { label: "Mở", onClick: () => void nav({ href: r.link! }) } : undefined);
    }
  }, [watch.data, nav]);

  const rows = shown.data?.data ?? [];
  const trigger = (
    <button type="button" aria-label={`Thông báo, ${n} chưa đọc`} className={iconButtonClass}>
      <Bell size={16} />
      {n > 0 && (
        <span data-testid="bell-count" className="absolute right-0 top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-bad-dot px-1 text-[9px] font-semibold leading-none text-white">
          {n > 99 ? "99+" : n}
        </span>
      )}
    </button>
  );
  return (
    <>
      <Popover trigger={trigger} label="Thông báo" align="end" width="w-[27.5rem]" className="!flex !flex-col !overflow-hidden !rounded-[20px] !p-0 shadow-2xl" open={open} onOpenChange={setOpen}>
        <div className="shrink-0 border-b border-border/60 bg-card px-5 pb-3 pt-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-[15.5px] font-bold tracking-tight text-foreground">Thông báo</h2>
              {n > 0 && <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-bold tabular-nums text-primary">{n > 99 ? "99+" : n}</span>}
            </div>
            <div className="flex items-center gap-1">
              <button type="button" aria-label="Đánh dấu đã đọc tất cả" title="Đánh dấu đã đọc tất cả" disabled={n === 0 || mark.isPending} onClick={() => mark.mutate({ all: true })} className="flex size-7 items-center justify-center rounded-lg border border-border text-foreground transition-colors hover:border-primary hover:text-primary disabled:opacity-50 disabled:hover:border-border disabled:hover:text-foreground">
                <CheckCheck size={16} aria-hidden />
              </button>
              {canRemind && (
                <button type="button" aria-label="Tạo nhắc hẹn mới" title="Tạo nhắc hẹn mới" onClick={() => { setOpen(false); setCreating(true); }} className="flex size-7 items-center justify-center rounded-lg border border-border text-foreground transition-colors hover:border-primary hover:text-primary">
                  <Plus size={14} aria-hidden />
                </button>
              )}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <Segments value={tab} onChange={setTab} />
            <UnreadToggle on={unreadOnly} onClick={() => setUnreadOnly((v) => !v)} />
          </div>
        </div>
        <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto">
          {shown.isLoading ? <p className="px-5 py-6 text-muted-foreground">Đang tải...</p> : rows.length === 0 ? <p className="px-6 py-14 text-center text-[13px] font-semibold text-foreground">Không có thông báo nào</p> : <BellList rows={rows} onOpened={() => setOpen(false)} />}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border/60 px-5 py-2.5">
          {canAnnounce ? <button type="button" onClick={() => { setOpen(false); setAnnouncing(true); }} className="text-xs font-medium text-muted-foreground hover:text-primary">Gửi thông báo chung</button> : <span />}
          <div className="flex items-center gap-3">
            {needs > 0 && <Link to="/thong-bao" search={{ tab: "action" } as never} onClick={() => setOpen(false)} className="text-xs font-medium text-primary hover:underline" data-testid="bell-needs-action">{needs} cần xử lý</Link>}
            <Link to="/thong-bao" search={{ tab: "all" } as never} onClick={() => setOpen(false)} className="text-xs font-medium text-primary hover:underline">Xem tất cả</Link>
          </div>
        </div>
      </Popover>
      {announcing && <AnnouncementsDialog mode="compose" onClose={() => setAnnouncing(false)} />}
      <Modal title="Tạo nhắc hẹn mới" open={creating} onClose={() => setCreating(false)} maxWidth="max-w-[380px]">
        <ReminderForm contentLabel="Nội dung nhắc hẹn" submitLabel="Lưu nhắc hẹn" onCancel={() => setCreating(false)} onDone={() => { setCreating(false); setTab("reminder"); setOpen(true); }} />
      </Modal>
    </>
  );
}

/** Cần xử lý: Xong, Nhắc lại sau, Hoàn tác (one place for the page rows). */
function useActionOps() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["notifications"] });
    void qc.invalidateQueries({ queryKey: ["unread"] });
  };
  const reopen = useMutation({ mutationFn: (ids: string[]) => api("POST", "/notifications/action/reopen", { ids }), onSuccess: refresh, onError: () => notify.error("Không hoàn tác được. Thử lại.") });
  const done = useMutation({
    mutationFn: (ids: string[]) => api("POST", "/notifications/action/done", { ids }).then(() => ids),
    onSuccess: (ids) => {
      refresh();
      notify.ok("Đã xong", { label: "Hoàn tác", onClick: () => reopen.mutate(ids) });
    },
    onError: () => notify.error("Không đánh dấu xong được. Thử lại."),
  });
  const snooze = useMutation({
    mutationFn: (v: { ids: string[]; until: Date }) => api("POST", "/notifications/action/snooze", { ids: v.ids, until: v.until.toISOString() }).then(() => v.ids),
    onSuccess: (ids) => {
      refresh();
      notify.ok("Sẽ nhắc lại sau", { label: "Hoàn tác", onClick: () => reopen.mutate(ids) });
    },
    onError: () => notify.error("Không hoãn được. Thử lại."),
  });
  return { done, snooze, reopen };
}

const ROW_BTN = "inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[13px] font-medium text-foreground transition-colors hover:bg-muted";

/** One row of the page: icon, text (opens the link and marks it read), the one button that handles it, and on hover Xong and Nhắc lại sau. */
function PageRow({ n, canPay, ops }: { n: NotificationRow; canPay: boolean; ops: ReturnType<typeof useActionOps> }) {
  const nav = useNavigate();
  const mark = useMarkRead();
  const unread = !n.read_at;
  const Icon = CATEGORY_ICON[n.category] ?? Bell;
  const act = rowAction(n, canPay);
  const open = () => {
    if (unread) mark.mutate({ ids: [n.id] });
    if (n.link) void nav({ href: n.link });
  };
  // A reminder arrives as title "Nhắc hẹn" + its text: the text is the headline.
  const plainReminder = n.category === "reminder" && n.title === "Nhắc hẹn" && !!n.body;
  const head = plainReminder ? n.body : n.title;
  const waiting = n.action_state === "open";
  const finished = n.action_state === "done";
  const now = new Date();
  return (
    <div data-testid="notification-item" data-state={n.action_state ?? "info"} className={cn("group relative flex gap-3 border-b border-border-soft px-4 py-3 last:border-b-0 transition-colors", unread ? "bg-primary/[0.05]" : "hover:bg-muted/40")}>
      <span aria-hidden className={cn("grid size-8 shrink-0 place-items-center rounded-[10px]", unread ? "bg-primary-soft text-primary" : "bg-muted text-muted-foreground")}><Icon size={17} /></span>
      <div className="min-w-0 flex-1">
        <button type="button" onClick={open} className="block w-full text-left">
          <span className={cn("block text-[13px] leading-5 [overflow-wrap:anywhere]", unread ? "font-semibold text-foreground" : "font-medium text-foreground/85")}>
            {isPinned(n) && <Pin size={12} aria-label="Ghim" className="mr-1 inline" />}
            {head}
          </span>
          {n.body && !plainReminder && <span className="mt-0.5 block text-[13px] leading-5 text-muted-foreground [overflow-wrap:anywhere]"><BoldNumbers text={n.body} /></span>}
          {n.data?.code && <span className="mt-1 block font-mono text-lg tracking-widest">{n.data.code}</span>}
          <span className="mt-0.5 block text-xs text-muted-foreground" title={fmtTime(n.created_at)}>
            {CATEGORY_LABEL[n.category] ?? n.category}, {formatWhen(n.created_at)}
            {finished && n.done_at ? ` · Xong ${formatWhen(n.done_at)}` : ""}
          </span>
        </button>
        {act && <div className="mt-2"><Button variant="secondary" onClick={() => { if (unread) mark.mutate({ ids: [n.id] }); void nav({ href: act.href }); }} data-testid="notification-action">{act.label}</Button></div>}
      </div>
      {unread && <span aria-label="Chưa đọc" className="mt-2 size-2 shrink-0 rounded-full bg-primary" />}
      <div className="absolute right-3 top-2 flex items-center gap-0.5 rounded-[10px] border border-border-soft bg-card p-0.5 opacity-0 shadow-sm transition-opacity focus-within:opacity-100 group-hover:opacity-100 max-sm:opacity-100">
        {waiting && (
          <>
            <button type="button" className={ROW_BTN} onClick={() => ops.done.mutate([n.id])} data-testid="notification-done"><Check size={14} aria-hidden /> Xong</button>
            <Menu trigger={<button type="button" className={ROW_BTN} data-testid="notification-snooze">Nhắc lại sau <ChevronDown size={13} aria-hidden /></button>}>
              {(["1h", "afternoon", "tomorrow"] as SnoozeKind[]).map((k) => {
                const until = snoozeUntil(k, now);
                return until ? <MenuItem key={k} onSelect={() => ops.snooze.mutate({ ids: [n.id], until })}>{SNOOZE_LABEL[k]}</MenuItem> : null;
              })}
            </Menu>
          </>
        )}
        {finished && <button type="button" className={ROW_BTN} onClick={() => ops.reopen.mutate([n.id])} data-testid="notification-reopen"><Undo2 size={14} aria-hidden /> Hoàn tác</button>}
        {!waiting && !finished && unread && (
          <button type="button" aria-label="Đánh dấu đã đọc" title="Đánh dấu đã đọc" onClick={() => mark.mutate({ ids: [n.id] })} className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-primary"><Check size={14} aria-hidden /></button>
        )}
      </div>
    </div>
  );
}

type PageTab = "action" | "all" | "done";
const URL_DEFAULTS = { tab: "action", category: "" };

/** The page: tabs (Cần xử lý first, then Tất cả, Đã xong), a group and search filter, the rows grouped by day; at the right the coming reminders. */
export function NotificationsPage() {
  const me = useMe().data;
  const [u, setU] = useUrlState(URL_DEFAULTS);
  const tab: PageTab = u.tab === "all" || u.tab === "done" ? u.tab : "action";
  const [unreadOnly, setUnreadOnly] = useState(false);
  const category = u.category;
  const setCategory = (v: string) => setU({ category: v });
  const [term, setTerm] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setSearch(term.trim()), 300);
    return () => clearTimeout(id);
  }, [term]);
  const mark = useMarkRead();
  const ops = useActionOps();
  const count = useQuery({ queryKey: ["unread"], queryFn: () => api<{ unread: number; action?: number }>("GET", "/notifications/unread-count"), retry: false });
  const unread = count.data?.unread ?? 0;
  const waiting = count.data?.action ?? 0;
  useLeafChip(unread > 0 ? `${unread} chưa đọc` : null);
  const q = useInfiniteQuery({
    queryKey: ["notifications", "page", tab, unreadOnly, category, search],
    initialPageParam: "" as string,
    queryFn: ({ pageParam }): Promise<Page<NotificationRow>> => apiList<NotificationRow>(`/notifications${qs({ limit: 30, tab, unread_only: unreadOnly, category, q: search, cursor: pageParam })}`),
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.data) ?? [];
  const canPay = can(me, "deal:payment:write");
  const filtered = unreadOnly || !!category || !!search;
  const items: PageAction[] = [{ key: "settings", label: "Cài đặt thông báo", icon: Settings, to: "/tai-khoan/thong-bao", priority: "secondary" }];
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <PageTitle items={items}>Thông báo</PageTitle>
      <section aria-label="Danh sách thông báo" className="min-w-0 overflow-hidden rounded-card bg-card shadow-surface">
        <div className="flex flex-wrap items-center gap-2 border-b border-border-soft px-4 py-3">
          <Segmented<PageTab> role="tab" label="Nhóm thông báo" value={tab} onChange={(v) => setU({ tab: v })} items={[
            { value: "action", label: "Cần xử lý", count: waiting > 0 ? waiting : undefined, testid: "tab-action" },
            { value: "all", label: "Tất cả", count: unread > 0 ? unread : undefined, testid: "tab-all" },
            { value: "done", label: "Đã xong", testid: "tab-done" },
          ]} />
          <div className="flex-1" />
          <Popover trigger={<button type="button" aria-label="Lọc thông báo" data-testid="notification-filter" className={cn(iconButtonClass, (!!search || unreadOnly) && "text-primary")}><SlidersHorizontal size={16} /></button>} label="Lọc thông báo" align="end" width="w-72">
            <div className="grid gap-3 p-3">
              <div className="relative">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden />
                <Input className="pl-8" aria-label="Tìm thông báo" placeholder="Tìm thông báo" maxLength={100} value={term} onChange={(e) => setTerm(e.target.value)} />
              </div>
              {tab === "all" && <UnreadToggle on={unreadOnly} count={unread} onClick={() => setUnreadOnly((v) => !v)} />}
            </div>
          </Popover>
          <Select aria-label="Nhóm" className="!w-40" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Mọi module</option>
            {Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
          <Button variant="ghost" disabled={unread === 0 || mark.isPending} onClick={() => mark.mutate({ all: true })}><Check size={14} aria-hidden /> Đánh dấu đã đọc hết</Button>
        </div>
        <ErrorText error={q.error ?? mark.error} />
        {rows.length === 0 && !q.isLoading ? (
          filtered ? <EmptyState title="Không có thông báo nào khớp" cta={{ label: "Xoá bộ lọc", onClick: () => { setUnreadOnly(false); setCategory(""); setTerm(""); } }} />
          : tab === "action" ? <EmptyState title="Không có gì cần xử lý" cta={{ label: "Xem tất cả thông báo", onClick: () => setU({ tab: "all" }) }} />
          : tab === "done" ? <EmptyState title="Chưa có thông báo nào xong" />
          : <EmptyState title="Không có thông báo" />
        ) : (
          groups(rows).map((g) => (
            <div key={g.label} role="group" aria-label={g.label}>
              <div className="px-4 pb-1 pt-3 text-xs font-semibold text-muted-foreground">{g.label}</div>
              {g.rows.map((n) => <PageRow key={n.id} n={n} canPay={canPay} ops={ops} />)}
            </div>
          ))
        )}
        {q.hasNextPage && <div className="p-3 text-center"><Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Tải thêm</Button></div>}
      </section>
      <UpcomingReminders />
    </div>
  );
}
