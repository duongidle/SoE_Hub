import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Bell, Check, CheckCheck, Clock, Pin, Plus, Search, Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, buttonClass, ErrorText, Input, Modal, PageTitle, Select } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { EmptyState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api, apiList, fmtTime, qs, type Page } from "@/lib/api";
import { useLeafChip } from "@/lib/page-chrome";
import { can, type Me } from "@/lib/session";
import { cn } from "@/lib/utils";
import { AnnouncementsDialog } from "./announcements";
import { ReminderForm } from "./reminders";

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
}

export const CATEGORY_LABEL: Record<string, string> = { account: "Tài khoản", datahub: "Datahub", ai: "Kết nối AI", deal: "Quản lý Deal", reminder: "Nhắc hẹn", digest: "Bản tin", announcement: "Thông báo chung", feedback: "Góp ý", workhub: "Workhub", form: "Form", automation: "Automation" };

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
function Item({ n, onOpened, page }: { n: NotificationRow; onOpened?: () => void; page?: boolean }) {
  const nav = useNavigate();
  const mark = useMarkRead();
  const open = () => {
    if (!n.read_at) mark.mutate({ ids: [n.id] });
    onOpened?.();
    if (n.link) void nav({ href: n.link });
  };
  const unread = !n.read_at;
  const title = !page && n.category === "reminder" && !n.title.startsWith("Nhắc hẹn") ? `Nhắc hẹn · ${n.title}` : n.title;
  if (page) {
    // A reminder arrives as title "Nhắc hẹn" + its text: the text is the headline (the group chip already says "Nhắc hẹn").
    const plainReminder = n.category === "reminder" && n.title === "Nhắc hẹn" && !!n.body;
    const head = plainReminder ? n.body : title;
    return (
      <div className={cn("group relative transition-colors", unread ? "bg-primary/[0.04] hover:bg-primary/[0.08]" : "bg-card hover:bg-muted")}>
        <button type="button" data-testid="notification-item" onClick={open} className={cn("flex w-full items-start gap-4 px-6 py-4 text-left", unread && "max-sm:pr-14")}>
          <span className="flex w-2 shrink-0 justify-center pt-2">{unread && <span aria-label="Chưa đọc" className={cn("size-2 rounded-full", dotClass(n))} />}</span>
          <span className="min-w-0 flex-1">
            <span className="flex items-start justify-between gap-3">
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span className={cn("text-[14px] leading-snug [overflow-wrap:anywhere]", unread ? "font-bold text-foreground" : "font-medium text-foreground/80")}>
                  {isPinned(n) && <Pin size={12} aria-label="Ghim" className="mr-1 inline" />}
                  {head}
                </span>
                {CATEGORY_LABEL[n.category] && <span className="shrink-0 rounded-full bg-primary-soft px-2 py-px text-[10.5px] font-semibold text-primary">{CATEGORY_LABEL[n.category]}</span>}
              </span>
              <span className={cn("shrink-0 text-xs tabular-nums text-muted-foreground", unread && "sm:group-focus-within:invisible sm:group-hover:invisible")} title={fmtTime(n.created_at)}>{relTime(n.created_at)}</span>
            </span>
            {n.body && !plainReminder && <span className={cn("mt-1 block text-[13px] leading-relaxed [overflow-wrap:anywhere]", unread ? "text-foreground/80" : "text-muted-foreground")}><BoldNumbers text={n.body} /></span>}
            {n.data?.code && <span className="mt-1 block font-mono text-lg tracking-widest">{n.data.code}</span>}
          </span>
        </button>
        {unread && (
          <button type="button" aria-label="Đánh dấu đã đọc" title="Đánh dấu đã đọc" onClick={() => mark.mutate({ ids: [n.id] })} className="absolute right-4 top-3.5 flex size-7 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground opacity-0 transition-opacity hover:border-primary hover:text-primary focus-visible:opacity-100 group-hover:opacity-100 max-sm:opacity-100">
            <Check size={14} aria-hidden />
          </button>
        )}
      </div>
    );
  }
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

function Groups({ rows, onOpened, flat, page }: { rows: NotificationRow[]; onOpened?: () => void; flat?: boolean; page?: boolean }) {
  if (flat) {
    const sorted = [...rows.filter(isPinned), ...rows.filter((n) => !isPinned(n))];
    return <div className="divide-y divide-border/60">{sorted.map((n) => <Item key={n.id} n={n} onOpened={onOpened} />)}</div>;
  }
  return (
    <div className="flex flex-col gap-5">
      {groups(rows).map((g, gi) => (
        <section key={g.label} aria-label={g.label}>
          <div className="mb-2 flex items-center justify-between gap-3">
            <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{g.label}</h3>
            {page && gi === 0 && <span className="text-xs text-muted-foreground">Hiển thị {rows.length} thông báo</span>}
          </div>
          <div className="divide-y divide-border/60 overflow-hidden rounded-card border border-border bg-card">{g.rows.map((n) => <Item key={n.id} n={n} onOpened={onOpened} page={page} />)}</div>
        </section>
      ))}
    </div>
  );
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
  const count = useQuery({ queryKey: ["unread"], queryFn: () => api<{ unread: number }>("GET", "/notifications/unread-count"), enabled, retry: false });
  const category = tab === "all" ? "" : tab;
  const fetchList = (cat: string, unread: boolean) => apiList<NotificationRow>(`/notifications${qs({ limit: 20, category: cat, unread_only: unread })}`);
  // The watcher (all, 20 newest) always runs for the toast; the shown list is the same query until a filter is chosen.
  const watch = useQuery({ queryKey: ["notifications", "bell", "", false], queryFn: () => fetchList("", false), enabled, retry: false });
  const shown = useQuery({ queryKey: ["notifications", "bell", category, unreadOnly], queryFn: () => fetchList(category, unreadOnly), enabled: enabled && open, retry: false });
  const n = count.data?.unread ?? 0;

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
    <button type="button" aria-label={`Thông báo, ${n} chưa đọc`} className="relative inline-flex min-h-9 min-w-9 items-center justify-center rounded-md hover:bg-muted">
      <Bell size={18} />
      {n > 0 && (
        <span data-testid="bell-count" className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-bad px-1 text-center text-xs font-medium leading-4 text-card">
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
          {shown.isLoading ? <p className="px-5 py-6 text-muted-foreground">Đang tải...</p> : rows.length === 0 ? <p className="px-6 py-14 text-center text-[13px] font-semibold text-foreground">Không có thông báo nào</p> : <Groups flat rows={rows} onOpened={() => setOpen(false)} />}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border/60 px-5 py-2.5">
          {canAnnounce ? <button type="button" onClick={() => { setOpen(false); setAnnouncing(true); }} className="text-xs font-medium text-muted-foreground hover:text-primary">Gửi thông báo chung</button> : <span />}
          <Link to="/thong-bao" onClick={() => setOpen(false)} className="text-xs font-medium text-primary hover:underline">Xem tất cả</Link>
        </div>
      </Popover>
      {announcing && <AnnouncementsDialog mode="compose" onClose={() => setAnnouncing(false)} />}
      <Modal title="Tạo nhắc hẹn mới" open={creating} onClose={() => setCreating(false)} maxWidth="max-w-[380px]">
        <ReminderForm contentLabel="Nội dung nhắc hẹn" submitLabel="Lưu nhắc hẹn" onCancel={() => setCreating(false)} onDone={() => { setCreating(false); setTab("reminder"); setOpen(true); }} />
      </Modal>
    </>
  );
}

/** The full list: filter by group, unread only, search (server side, 300 ms after typing), keyset paging. */
export function NotificationsPage() {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [category, setCategory] = useState("");
  const [term, setTerm] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setSearch(term.trim()), 300);
    return () => clearTimeout(id);
  }, [term]);
  const mark = useMarkRead();
  const count = useQuery({ queryKey: ["unread"], queryFn: () => api<{ unread: number }>("GET", "/notifications/unread-count"), retry: false });
  const unread = count.data?.unread ?? 0;
  useLeafChip(unread > 0 ? `${unread} chưa đọc` : null);
  const q = useInfiniteQuery({
    queryKey: ["notifications", "page", unreadOnly, category, search],
    initialPageParam: "" as string,
    queryFn: ({ pageParam }): Promise<Page<NotificationRow>> => apiList<NotificationRow>(`/notifications${qs({ limit: 30, unread_only: unreadOnly, category, q: search, cursor: pageParam })}`),
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.data) ?? [];
  return (
    <div>
      <PageTitle
        actions={
          <>
            <Link to="/nhac-hen" className={buttonClass({ variant: "secondary" })}><Clock size={14} aria-hidden /> Nhắc hẹn</Link>
            <Link to="/tai-khoan/thong-bao" className={buttonClass({ variant: "secondary" })}><Settings size={14} aria-hidden /> Cài đặt</Link>
            <button type="button" disabled={unread === 0 || mark.isPending} onClick={() => mark.mutate({ all: true })} className={buttonClass({ variant: "secondary", className: "border-primary-border bg-primary-soft text-primary hover:bg-primary-soft disabled:opacity-50" })}>
              <Check size={14} aria-hidden /> Đánh dấu tất cả đã đọc
            </button>
          </>
        }
      >
        Thông báo
      </PageTitle>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select aria-label="Nhóm" className="!w-48" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Mọi nhóm</option>
          {Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <UnreadToggle on={unreadOnly} count={unread} onClick={() => setUnreadOnly((v) => !v)} />
        <div className="relative w-full sm:ml-auto sm:w-72">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden />
          <Input className="pl-8" aria-label="Tìm thông báo" placeholder="Tìm tiêu đề, tên deal, nội dung…" maxLength={100} value={term} onChange={(e) => setTerm(e.target.value)} />
        </div>
      </div>
      <ErrorText error={q.error ?? mark.error} />
      {rows.length === 0 && !q.isLoading ? <EmptyState title="Không có thông báo" /> : <Groups page rows={rows} />}
      {q.hasNextPage && <div className="mt-3 text-center"><Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Tải thêm</Button></div>}
    </div>
  );
}
