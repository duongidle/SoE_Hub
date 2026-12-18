import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { SettingsSection } from "@/components/ui/settings-rows";
import { Button, ConfirmDialog, ErrorText } from "@/components/ui/form";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toast";
import { ApiError, api } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { can, useMe } from "@/lib/session";
import { useGoogle, useGoogleCalendars, type GoogleStatus } from "@/lib/google";

const needsLink = (e: unknown) => e instanceof ApiError && e.details?.reason === "google_scope_missing";

/**
 * "Nối tài khoản Google" in the personal settings (design module10 8.2, 3.10): Calendar (meetings of mine are read only, they take hours from Workload) and Drive
 * (pick files to attach). Each person links his own account; the server holds the tokens. Hidden when the server has no Google configured.
 */
export function GoogleCard() {
  const me = useMe().data;
  const g = useGoogle(can(me, "workspace:task:read")); // the server answers 403 to a role without Workhub (Admin): do not ask
  if (!g.data?.configured) return null;
  return <GoogleBody s={g.data} />;
}

function GoogleBody({ s }: { s: GoogleStatus }) {
  const qc = useQueryClient();
  const linked = s.linked && s.status !== "revoked";
  const [want, setWant] = useState({ calendar: true, drive: false });
  const [off, setOff] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["google"] });
  const connect = useMutation({
    mutationFn: (b: { calendar: boolean; drive: boolean }) => api<{ url: string }>("POST", "/workspace/google/connect", b),
    onSuccess: (r) => { window.location.assign(r.url); },
  });
  const update = useMutation({
    mutationFn: (b: { calendar_on?: boolean; drive_on?: boolean; calendar_ids?: string[] }) => api("PATCH", "/workspace/google", b),
    onSuccess: () => void refresh(),
    // The permission was never given: go through Google once more with it added.
    onError: (e, b) => { if (needsLink(e)) connect.mutate({ calendar: b.calendar_on ?? s.calendar_on, drive: b.drive_on ?? s.drive_on }); },
  });
  const sync = useMutation({ mutationFn: () => api("POST", "/workspace/google/sync"), onSuccess: () => { void refresh(); notify.ok("Đã làm mới lịch"); } });
  const disconnect = useMutation({ mutationFn: () => api("POST", "/workspace/google/disconnect"), onSuccess: () => { setOff(false); void refresh(); notify.ok("Đã ngắt kết nối Google"); } });
  const failed = update.error && !needsLink(update.error) ? update.error : null;
  return (
    <SettingsSection title="Lịch Google" testid="google-card">
      <div className="flex flex-col gap-3 px-[18px] py-3.5 text-sm">
        {linked ? (
          <>
            <div className="text-[13px]" data-testid="google-email">Đã nối <span className="font-medium [overflow-wrap:anywhere]">{s.email}</span></div>
            {s.status === "needs_reconsent" && (
              <div className="flex flex-wrap items-center gap-2" data-testid="google-reconsent">
                <p className="text-xs text-warn" role="status">Lần nối trước chỉ cho đọc lịch, chưa ghi được việc vào lịch.</p>
                <Button variant="secondary" loading={connect.isPending} onClick={() => connect.mutate({ calendar: true, drive: s.drive_on })} data-testid="google-reconnect">Nối lại để ghi việc vào lịch</Button>
              </div>
            )}
            <Switch label="Lịch Google" hint="Họp của bạn hiện trên Lịch Workhub và trừ vào sức chứa Workload. Việc có giờ ghi được vào lịch khi bạn chọn." checked={s.calendar_on} disabled={update.isPending} onChange={(v) => update.mutate({ calendar_on: v })} testid="google-calendar" />
            {s.calendar_on && <CalendarPick s={s} onChange={(ids) => update.mutate({ calendar_ids: ids })} busy={update.isPending} />}
            <Switch label="Google Drive" hint="Chọn file từ Drive để đính kèm vào việc và Tài liệu." checked={s.drive_on} disabled={update.isPending} onChange={(v) => update.mutate({ drive_on: v })} testid="google-drive" />
            {s.last_error && <p className="text-xs text-warn" role="status" data-testid="google-error">Lần đồng bộ gần nhất lỗi: {s.last_error}</p>}
            {s.last_sync_at && <p className="text-xs text-muted-foreground">Đồng bộ lúc {formatWhen(s.last_sync_at)}</p>}
            <ErrorText error={failed ?? sync.error ?? disconnect.error ?? connect.error} />
            <div className="flex flex-wrap gap-2">
              {s.calendar_on && <Button variant="secondary" loading={sync.isPending} onClick={() => sync.mutate()} data-testid="google-sync"><RefreshCw size={14} aria-hidden />Làm mới</Button>}
              <Button variant="secondary" onClick={() => setOff(true)} data-testid="google-disconnect">Ngắt kết nối</Button>
            </div>
          </>
        ) : (
          <>
            {s.status === "revoked" && <p className="text-xs text-warn" role="status" data-testid="google-revoked">Google đã thu hồi quyền của lần nối trước. Nối lại để dùng tiếp.</p>}
            <Switch label="Lịch Google" hint="Họp của bạn hiện trên Lịch Workhub và trừ vào sức chứa Workload. Việc có giờ ghi được vào lịch khi bạn chọn." checked={want.calendar} onChange={(v) => setWant({ ...want, calendar: v })} testid="google-want-calendar" />
            <Switch label="Google Drive" hint="Chọn file từ Drive để đính kèm." checked={want.drive} onChange={(v) => setWant({ ...want, drive: v })} testid="google-want-drive" />
            <ErrorText error={connect.error} />
            <div><Button loading={connect.isPending} disabled={!want.calendar && !want.drive} onClick={() => connect.mutate(want)} data-testid="google-connect">{s.status === "revoked" ? "Nối lại Google" : "Nối tài khoản Google"}</Button></div>
          </>
        )}
      </div>
      {off && <ConfirmDialog title="Ngắt kết nối Google" message="Họp Google sẽ không còn trên Lịch và Workload, và việc không tự cập nhật lên Google nữa. Các sự kiện đã ghi vào Google Calendar vẫn còn trên Google. File đã đính kèm vẫn giữ link." confirmLabel="Ngắt kết nối" busy={disconnect.isPending} onConfirm={() => disconnect.mutate()} onClose={() => setOff(false)} />}
    </SettingsSection>
  );
}

/** Which calendars give meetings: none ticked means the main calendar only. */
function CalendarPick({ s, onChange, busy }: { s: GoogleStatus; onChange: (ids: string[]) => void; busy: boolean }) {
  const cals = useGoogleCalendars(true);
  if (cals.isLoading) return <p className="text-xs text-muted-foreground">Đang tải danh sách lịch…</p>;
  if (cals.isError || !cals.data?.length) return <p className="text-xs text-muted-foreground">Không đọc được danh sách lịch. Lịch chính vẫn được dùng.</p>;
  const chosen = s.calendar_ids;
  return (
    <fieldset className="flex flex-col gap-0.5" disabled={busy} data-testid="google-calendars">
      <legend className="mb-1 text-xs text-muted-foreground">Lịch dùng (không chọn thì dùng lịch chính)</legend>
      {cals.data.filter((c) => c.owned !== false).map((c) => (
        <label key={c.id} className="flex min-h-11 items-center gap-2 sm:min-h-8">
          <input type="checkbox" checked={chosen.includes(c.id)} onChange={(e) => onChange(e.target.checked ? [...chosen, c.id] : chosen.filter((x) => x !== c.id))} />
          <span className="min-w-0 truncate" title={c.summary}>{c.summary}{c.primary ? " (chính)" : ""}</span>
        </label>
      ))}
    </fieldset>
  );
}

