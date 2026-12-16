// Step Share of the form editor (design module7 3, 8; module12 12H-23). Step Settings: settings-sections.tsx (V1.2-F).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDate } from "@soe/shared";
import qrcode from "qrcode-generator";
import { Copy, Globe, Lock, MoreHorizontal, QrCode, RefreshCw, Users } from "lucide-react";
import { useState } from "react";
import { Button, ConfirmDialog, ErrorText, errorMessage, Input, Modal } from "@/components/ui/form";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { Avatar } from "@/components/ui/person";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { cn } from "@/lib/utils";
import { notify } from "@/components/ui/toast";
import { api, fmtTime } from "@/lib/api";
import { AudiencePicker } from "./audience-picker";
import type { FormDetail } from "./model";

/** A white card with a 14px/600 title; its rows are told apart by a 1px line. */
const Card = ({ title, action, children, className, testid }: { title: string; action?: React.ReactNode; children?: React.ReactNode; className?: string; testid?: string }) => (
  <section className={cn("rounded-card bg-card shadow-surface", className)} data-testid={testid}>
    <div className="flex min-h-9 items-center justify-between gap-3 px-5 pt-4 pb-1"><h2 className="text-sm font-semibold">{title}</h2>{action}</div>
    <div className="divide-y divide-border-soft px-5 pb-2">{children}</div>
  </section>
);

const ACCESS: { v: FormDetail["access"]; title: string; sub: string; icon: typeof Globe }[] = [
  { v: "public", title: "Công khai", sub: "Ai có link đều điền được", icon: Globe },
  { v: "all_accounts", title: "Mọi tài khoản", sub: "Không gồm Guest", icon: Users },
  { v: "selected", title: "Chọn người", sub: "Người, team hoặc nhóm bạn chỉ định", icon: Lock },
];

/** What the link does for the chosen audience (one line under the link). */
const LINK_WHO: Record<FormDetail["access"], string> = {
  public: "Ai có link đều mở và điền được.",
  all_accounts: "Người mở link phải đăng nhập bằng tài khoản SoE Hub (không gồm Guest).",
  selected: "Người mở link phải đăng nhập và nằm trong danh sách được chọn.",
};

/** The link as a QR code, drawn here (no image service): one path of dark modules in a white square. */
function QrDialog({ link, onClose }: { link: string; onClose: () => void }) {
  const qr = qrcode(0, "M");
  qr.addData(link);
  qr.make();
  const n = qr.getModuleCount();
  const margin = 2;
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
  return (
    <Modal title="Mã QR của form" open onClose={onClose} maxWidth="max-w-xs">
      <div className="flex flex-col items-center gap-3">
        <svg viewBox={`0 0 ${n + margin * 2} ${n + margin * 2}`} role="img" aria-label="Mã QR của link form" data-testid="form-qr" className="w-full max-w-[240px] rounded-lg border border-border bg-white" shapeRendering="crispEdges">
          <path d={d} fill="#000" />
        </svg>
        <p className="max-w-full break-all text-center text-xs text-muted-foreground">{link}</p>
      </div>
    </Modal>
  );
}

interface Audience2 {
  listed: boolean; total: number | null; filled: number; pending: number | null; truncated: boolean; reminded_at: string | null; can_remind_at: string | null;
  people: { user_id: string; name: string; leader_name: string | null; filled: boolean; responses: number; last_at: string | null }[];
}

/** "Ai đã điền": progress, who has not filled yet, who filled lately, and the reminder (once per 24 hours, the server says when it can go again). */
function FilledCard({ form }: { form: FormDetail }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["form-audience", form.id, form.access, form.version], queryFn: () => api<Audience2>("GET", `/forms/${form.id}/responses/audience`) });
  const nudge = useMutation({
    mutationFn: () => api<{ pending: number; sent: number; skipped: number }>("POST", `/forms/${form.id}/nudge`),
    onSuccess: (r) => { notify.ok(r.sent > 0 ? `Đã nhắc ${r.sent} người` : "Không còn ai chưa điền"); void qc.invalidateQueries({ queryKey: ["form-audience", form.id] }); },
    onError: (e) => { notify.error(errorMessage(e)); void qc.invalidateQueries({ queryKey: ["form-audience", form.id] }); },
  });
  const a = q.data;
  const close = form.options.close_at ? `, hạn đóng ${formatDate(form.options.close_at).slice(0, 5)}` : "";
  const waiting = a?.can_remind_at ? `Đã nhắc lúc ${fmtTime(a.reminded_at ?? a.can_remind_at)}. Nhắc lại được từ ${fmtTime(a.can_remind_at)}.` : undefined;
  const notOpen = form.state !== "open" ? "Form chưa nhận phản hồi nên chưa nhắc được." : undefined;
  const reason = notOpen ?? waiting;
  const pendingList = a?.people.filter((p) => !p.filled) ?? [];
  const recent = (a?.people.filter((p) => p.filled) ?? []).sort((x, y) => (y.last_at ?? "").localeCompare(x.last_at ?? "")).slice(0, 5);
  return (
    <section className="flex flex-col gap-3 rounded-card bg-card p-4 shadow-surface" data-testid="filled-card" aria-label="Ai đã điền">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold">Ai đã điền</h2>
        {a?.listed && (a.pending ?? 0) > 0 && (
          <Button variant="secondary" onClick={() => nudge.mutate()} loading={nudge.isPending} disabled={!!reason} disabledReason={reason} data-testid="nudge">Nhắc {a.pending} người chưa điền</Button>
        )}
      </div>
      {q.isLoading ? <Skeleton className="h-16 w-full" /> : q.error || !a ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : !a.listed ? (
        <p className="text-[13px]"><b className="num text-[22px]">{a.filled}</b> <span className="text-muted-foreground">người đăng nhập đã điền</span></p>
      ) : (
        <>
          <div className="flex items-baseline gap-2">
            <b className="num text-[22px]" data-testid="filled-ratio">{a.filled}/{a.total}</b>
            <span className="text-[13px] text-muted-foreground">người đã điền{close}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={a.total ?? 0} aria-valuenow={a.filled}><div className="h-full rounded-full bg-ok-dot" style={{ width: `${a.total ? Math.round((a.filled / a.total) * 100) : 0}%` }} /></div>
          {pendingList.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <h3 className="mt-1 text-xs font-semibold text-muted-foreground">Chưa điền</h3>
              <ul className="contain-scroll-y flex max-h-60 flex-col gap-1.5 overflow-y-auto">
                {pendingList.map((p) => <li key={p.user_id} className="flex items-center gap-2.5 text-[13px]"><Avatar name={p.name} /><span className="min-w-0 flex-1 truncate">{p.name}</span>{p.leader_name && <span className="shrink-0 text-xs text-faint">{p.leader_name}</span>}</li>)}
              </ul>
            </div>
          )}
          {recent.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <h3 className="mt-1 text-xs font-semibold text-muted-foreground">Đã điền gần đây</h3>
              <ul className="flex flex-col gap-1.5">
                {recent.map((p) => <li key={p.user_id} className="flex items-center gap-2.5 text-[13px]"><Avatar name={p.name} /><span className="min-w-0 flex-1 truncate">{p.name}</span>{p.last_at && <span className="num shrink-0 text-xs text-muted-foreground">{formatDate(p.last_at).slice(0, 5)}</span>}</li>)}
              </ul>
            </div>
          )}
          {a.truncated && <p className="text-xs text-muted-foreground">Danh sách chỉ hiện 1000 người đầu.</p>}
        </>
      )}
    </section>
  );
}

export function ShareTab({ form, reload }: { form: FormDetail; reload: () => void }) {
  const [rotate, setRotate] = useState(false);
  const [qr, setQr] = useState(false);
  const link = `${window.location.origin}/f/${form.code}`;
  const upd = useMutation({ mutationFn: (b: Record<string, unknown>) => api("PATCH", `/forms/${form.id}`, b), onSuccess: reload });
  const rot = useMutation({ mutationFn: () => api("POST", `/forms/${form.id}/rotate-link`), onSuccess: () => { setRotate(false); notify.ok("Đã đổi link, link cũ không dùng được nữa"); reload(); } });
  const setLink = useMutation({ mutationFn: (enabled: boolean) => api("POST", `/forms/${form.id}/link`, { enabled }), onSuccess: (_r, enabled) => { notify.ok(enabled ? "Đã bật lại link" : "Đã tắt link"); reload(); }, onError: (e) => notify.error(errorMessage(e)) });
  const aud = form.audience;
  const setAud = (p: Partial<FormDetail["audience"]>) => upd.mutate({ audience: { ...aud, ...p } });
  const off = !form.link_enabled;
  return (
    <div className="mx-auto grid max-w-[1120px] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="flex min-w-0 flex-col gap-4">
        <Card title="Ai điền được">
          <div className="flex flex-col gap-3 py-3">
            <div role="radiogroup" aria-label="Ai điền được" className="grid gap-2 sm:grid-cols-3" data-testid="access">
              {ACCESS.map(({ v, title, sub, icon: I }) => (
                <button key={v} type="button" role="radio" aria-checked={form.access === v} onClick={() => form.access !== v && upd.mutate({ access: v })} data-testid={`access-${v}`}
                  className={cn("flex flex-col items-start gap-1 rounded-[11px] border p-3 text-left transition-colors", form.access === v ? "border-primary bg-primary-soft" : "border-border hover:border-primary-border")}>
                  <span className={cn("flex items-center gap-2 text-[13px] font-medium", form.access === v && "text-primary")}><I size={15} aria-hidden />{title}</span>
                  <span className="text-xs text-muted-foreground">{sub}</span>
                </button>
              ))}
            </div>
            {form.access === "selected" && <AudiencePicker value={aud} onChange={setAud} />}
            <ErrorText error={upd.error} />
          </div>
        </Card>
        <Card title="Link" action={
          <Menu trigger={<Button variant="ghost" aria-label="Thêm tuỳ chọn cho link" className="!px-2"><MoreHorizontal size={16} aria-hidden /></Button>}>
            <MenuItem data-testid="rotate-link" onSelect={() => setRotate(true)}><RefreshCw size={14} aria-hidden /> Tạo link mới</MenuItem>
            {(form.access === "public" || off) && <MenuItem data-testid="toggle-link" onSelect={() => setLink.mutate(off)}>{off ? "Bật link" : "Tắt link"}</MenuItem>}
            <MenuItem data-testid="show-qr" onSelect={() => setQr(true)}><QrCode size={14} aria-hidden /> Mã QR</MenuItem>
          </Menu>
        }>
          <div className="flex flex-col gap-2 py-3">
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input readOnly value={link} aria-label="Link form" data-testid="form-link" onFocus={(e) => e.currentTarget.select()} className={cn(off && "text-muted-foreground line-through")} />
              <Button className="shrink-0" onClick={() => { void navigator.clipboard?.writeText(link).then(() => notify.ok("Đã sao chép link")); }} data-testid="copy-link"><Copy size={14} aria-hidden /> Sao chép</Button>
            </div>
            <p className={cn("text-xs", off ? "text-warn" : "text-muted-foreground")} data-testid="link-who">{off ? "Link đang tắt: người mở link thấy thông báo form không nhận phản hồi qua link." : LINK_WHO[form.access]}</p>
            <ErrorText error={rot.error} />
          </div>
        </Card>
      </div>
      <FilledCard form={form} />
      {rotate && <ConfirmDialog title="Đổi link" message="Link cũ sẽ không dùng được ngay. Người đang giữ link cũ phải nhận link mới." confirmLabel="Đổi link" busy={rot.isPending} onConfirm={() => rot.mutate()} onClose={() => setRotate(false)} />}
      {qr && <QrDialog link={link} onClose={() => setQr(false)} />}
    </div>
  );
}

// Step Settings lives in its own file (V1.2-F); kept importable from here for the editor.
export { SettingsTab } from "./settings-sections";
