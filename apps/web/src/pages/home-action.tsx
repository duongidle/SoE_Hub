import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { api, apiList, qs } from "@/lib/api";
import { notify } from "@/components/ui/toast";
import { ListRow, SectionTitle } from "@/components/ui/v2";
import { formatWhen } from "@/lib/format-date";
import { can, useMe } from "@/lib/session";
import { addDays, todayVn } from "./onboarding/common";
import type { NotificationRow } from "./notify/inbox";

/** How many rows the home block shows; the rest is behind "Xem tất cả". */
const SHOWN = 5;
const linkCls = "inline-flex h-8 items-center rounded-[9px] px-3 text-[13px] text-foreground transition-colors hover:bg-primary-soft";

/** The moment a snoozed item comes back: in an hour, or 08:00 tomorrow (Vietnam time). */
const laterIso = (kind: "hour" | "tomorrow") => (kind === "hour" ? new Date(Date.now() + 3_600_000).toISOString() : `${addDays(todayVn(), 1)}T08:00:00+07:00`);

/**
 * "Cần bạn xử lý" at the top of the home page (V1-D): the notifications that wait for the person's action (`notification.list` with `tab=action`, the one source also behind the
 * "Cần xử lý" tab of Thông báo). One button on the row opens the place to act; "Xong" and "Nhắc lại sau" are in the menu. With nothing to do the block is not drawn.
 */
export function NeedsActionSide() {
  const me = useMe().data;
  const allowed = can(me, "notification:read");
  const qc = useQueryClient();
  const nav = useNavigate();
  const list = useQuery({ queryKey: ["notifications", "home-action"], queryFn: () => apiList<NotificationRow>(`/notifications${qs({ tab: "action", limit: SHOWN })}`), enabled: allowed, retry: false });
  const count = useQuery({ queryKey: ["unread"], queryFn: () => api<{ unread: number; action?: number }>("GET", "/notifications/unread-count"), enabled: allowed, retry: false });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["notifications"] });
    void qc.invalidateQueries({ queryKey: ["unread"] });
  };
  const done = useMutation({ mutationFn: (id: string) => api("POST", "/notifications/action/done", { ids: [id] }), onSuccess: refresh, onError: () => notify.error("Không đánh dấu xong được. Thử lại.") });
  const snooze = useMutation({ mutationFn: (v: { id: string; kind: "hour" | "tomorrow" }) => api("POST", "/notifications/action/snooze", { ids: [v.id], until: laterIso(v.kind) }), onSuccess: refresh, onError: () => notify.error("Không hoãn được. Thử lại.") });
  const rows = list.data?.data ?? [];
  if (!allowed || rows.length === 0) return null;
  const total = Math.max(count.data?.action ?? 0, rows.length);
  return (
    <section className="min-w-0 rounded-card bg-card px-4 pb-1 pt-4 shadow-surface" aria-label="Cần bạn xử lý" data-testid="home-needs-action">
      <SectionTitle count={total} right={<Link to="/thong-bao" search={{ tab: "action" } as never} className={linkCls} data-testid="home-action-all">Xem tất cả</Link>}>Cần bạn xử lý</SectionTitle>
      <div className="-mx-4 mt-2">
        {rows.map((n) => (
          <ListRow
            key={n.id}
            testid="home-action-row"
            title={n.title}
            meta={n.body || undefined}
            trailing={<span className="shrink-0 text-xs text-muted-foreground" title={n.created_at}>{formatWhen(n.created_at)}</span>}
            action={n.link ? { label: "Xử lý", onClick: () => void nav({ href: n.link! }) } : undefined}
            menu={[
              { key: "done", label: "Xong", onClick: () => done.mutate(n.id) },
              { key: "hour", label: "Nhắc lại sau 1 giờ", onClick: () => snooze.mutate({ id: n.id, kind: "hour" }) },
              { key: "tomorrow", label: "Nhắc lại ngày mai", onClick: () => snooze.mutate({ id: n.id, kind: "tomorrow" }) },
            ]}
          />
        ))}
      </div>
    </section>
  );
}
