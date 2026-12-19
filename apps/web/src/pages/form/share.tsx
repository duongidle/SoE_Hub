// Step "Chia sẻ" of the form editor (design module7 3.1, 3.2; V1.2-F mockup): who may fill (three cards), the link with its QR code,
// link on/off and a new link, and "Ai đã điền" (who has filled, who has not, a reminder). Every number comes from the server.
import { ExposureDialog, type ExposureDetails, exposureOf } from "./exposure-dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDate } from "@soe/shared";
import qrcode from "qrcode-generator";
import { Bell, Copy, Download, Globe, Info, Lock, QrCode, RefreshCw, Search, TriangleAlert, Users } from "lucide-react";
import { useId, useState } from "react";
import { fold } from "@/components/command-palette/match";
import { Button, ConfirmDialog, ErrorText, errorMessage, Input, Modal } from "@/components/ui/form";
import { Avatar } from "@/components/ui/person";
import { Segmented } from "@/components/ui/segmented";
import { SettingsRow, Toggle } from "@/components/ui/settings-rows";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState, NoAccessState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api, ApiError, fmtTime } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useMe } from "@/lib/session";
import { AudiencePicker } from "./audience-picker";
import { CoEditorsPanel } from "./co-editors";
import { useIsOwner } from "./role";
import { WATCH_LABEL, WatchToggle } from "./watch-toggle";
import type { FormDetail } from "./model";

/** A white card with a 15px/600 title. */
const Card = ({ title, action, children, className, testid, label }: { title: string; action?: React.ReactNode; children?: React.ReactNode; className?: string; testid?: string; label?: string }) => (
  <section className={cn("flex flex-col rounded-card bg-card px-5 pb-4 pt-4 shadow-surface", className)} data-testid={testid} aria-label={label}>
    <div className="flex min-h-9 items-center justify-between gap-3 pb-2"><h2 className="text-base font-semibold">{title}</h2>{action}</div>
    {children}
  </section>
);

const ACCESS: { v: FormDetail["access"]; title: string; sub: string; icon: typeof Globe }[] = [
  { v: "public", title: "Công khai", sub: "Ai có link đều điền được", icon: Globe },
  { v: "all_accounts", title: "Mọi tài khoản", sub: "Không gồm Guest", icon: Users },
  { v: "selected", title: "Chọn người", sub: "Người, team hoặc nhóm bạn chỉ định", icon: Lock },
];

/** What the chosen way of opening means for the person who opens the link (one note under the cards). */
const ACCESS_EFFECT: Record<FormDetail["access"], string> = {
  public: "Không cần đăng nhập. Form công khai không dùng được Bài kiểm tra và Mỗi người một phản hồi, vì người điền không đăng nhập.",
  all_accounts: "Người mở link phải đăng nhập bằng tài khoản SoE Hub (không gồm Guest).",
  selected: "Người mở link phải đăng nhập và nằm trong danh sách dưới đây.",
};

function makeQr(link: string) {
  const qr = qrcode(0, "M");
  qr.addData(link);
  qr.make();
  return qr;
}

/** A file name from the form name: no accents, only a–z, 0–9 and "-" (the browser and every OS accept it). */
function qrFileName(name: string): string {
  const slug = fold(name).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/g, "");
  return `qr-${slug || "form"}.png`;
}

/** The QR as a PNG drawn in the browser (no image service): 10px per module, 4 modules of white around. */
function downloadQrPng(link: string, name: string) {
  const qr = makeQr(link);
  const n = qr.getModuleCount();
  const margin = 4;
  const scale = 10;
  const size = (n + margin * 2) * scale;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) { notify.error("Trình duyệt không vẽ được ảnh mã QR."); return; }
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = "#000000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
  canvas.toBlob((blob) => {
    if (!blob) { notify.error("Không tạo được ảnh mã QR."); return; }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = qrFileName(name);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, "image/png");
}

/** The link as a QR code, drawn here from the link given (a new link gives a new code): one path of dark modules in a white square. */
function QrDialog({ link, name, onClose }: { link: string; name: string; onClose: () => void }) {
  const qr = makeQr(link);
  const n = qr.getModuleCount();
  const margin = 2;
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
  return (
    <Modal title="Mã QR của form" open onClose={onClose} maxWidth="max-w-xs">
      <div className="flex flex-col items-center gap-3">
        <svg viewBox={`0 0 ${n + margin * 2} ${n + margin * 2}`} role="img" aria-label="Mã QR của link form" data-testid="form-qr" data-link={link} className="w-full max-w-[240px] rounded-lg border border-border bg-white" shapeRendering="crispEdges">
          <path d={d} fill="#000" />
        </svg>
        <p className="max-w-full break-all text-center text-xs text-muted-foreground">{link}</p>
        <Button onClick={() => downloadQrPng(link, name)} data-testid="qr-download"><Download size={14} aria-hidden /> Tải ảnh PNG</Button>
      </div>
    </Modal>
  );
}

interface Audience2 {
  listed: boolean; total: number | null; filled: number; pending: number | null; truncated: boolean; reminded_at: string | null; can_remind_at: string | null;
  people: { user_id: string; name: string; leader_name: string | null; filled: boolean; responses: number; last_at: string | null }[];
}

/** "Ai đã điền": progress, the list of who has not filled / who has (search by name or leader), and the reminder (once per 24 hours, the server says when it can go again). */
function FilledCard({ form }: { form: FormDetail }) {
  const qc = useQueryClient();
  const [who, setWho] = useState<"pending" | "filled">("pending");
  const [q, setQ] = useState("");
  const aud = useQuery({ queryKey: ["form-audience", form.id, form.access, form.version], queryFn: () => api<Audience2>("GET", `/forms/${form.id}/responses/audience`) });
  const nudge = useMutation({
    mutationFn: () => api<{ pending: number; sent: number; skipped: number }>("POST", `/forms/${form.id}/nudge`),
    onSuccess: (r) => { notify.ok(r.sent > 0 ? `Đã nhắc ${r.sent} người` : "Không còn ai chưa điền"); void qc.invalidateQueries({ queryKey: ["form-audience", form.id] }); },
    onError: (e) => { notify.error(errorMessage(e)); void qc.invalidateQueries({ queryKey: ["form-audience", form.id] }); },
  });
  const a = aud.data;
  const close = form.options.close_at ? ` · hạn ${formatDate(form.options.close_at).slice(0, 5)}` : "";
  const waiting = a?.can_remind_at ? `Đã nhắc lúc ${fmtTime(a.reminded_at ?? a.can_remind_at)}. Nhắc lại được từ ${fmtTime(a.can_remind_at)}.` : undefined;
  const notOpen = form.state !== "open" ? "Form chưa nhận phản hồi nên chưa nhắc được." : undefined;
  const reason = notOpen ?? waiting;
  const pendingList = a?.people.filter((p) => !p.filled) ?? [];
  const filledList = (a?.people.filter((p) => p.filled) ?? []).sort((x, y) => (y.last_at ?? "").localeCompare(x.last_at ?? ""));
  const base = who === "pending" ? pendingList : filledList;
  const term = fold(q.trim());
  const shown = term ? base.filter((p) => fold(`${p.name} ${p.leader_name ?? ""}`).includes(term)) : base;
  const forbidden = aud.error instanceof ApiError && aud.error.status === 403;

  let body: React.ReactNode;
  if (aud.isLoading) body = <div className="flex flex-col gap-3" data-testid="filled-loading"><Skeleton className="h-7 w-24" /><Skeleton className="h-2 w-full" /><Skeleton className="h-8 w-48" /><Skeleton className="h-9 w-full" /><Skeleton className="h-24 w-full" /></div>;
  else if (forbidden) body = <NoAccessState hint="Chỉ chủ form xem được ai đã điền." />;
  else if (aud.error || !a) body = <ErrorState error={aud.error} onRetry={() => void aud.refetch()} />;
  else if (!a.listed) {
    body = form.access === "public" ? (
      <>
        <p className="text-sm"><b className="num text-xl" data-testid="filled-count">{form.response_count}</b> <span className="text-muted-foreground">phản hồi qua link</span></p>
        <p className="mt-2 text-xs text-muted-foreground">Form công khai không có danh sách người cần điền nên không nhắc được. Xem từng phản hồi ở bước Phản hồi.</p>
      </>
    ) : (
      <>
        <p className="text-sm"><b className="num text-xl" data-testid="filled-count">{a.filled}</b> <span className="text-muted-foreground">người đã điền</span></p>
        <p className="mt-2 text-xs text-muted-foreground">Form mở cho mọi tài khoản không có danh sách người cần điền nên không nhắc được. Chọn "Chọn người" để theo dõi và nhắc.</p>
      </>
    );
  } else if ((a.total ?? 0) === 0) {
    body = <p className="rounded-[9px] border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground" data-testid="filled-none">Chưa chọn ai điền form này. Thêm người ở thẻ Ai điền được.</p>;
  } else {
    const pending = a.pending ?? 0;
    body = (
      <>
        <div className="flex items-baseline gap-2">
          <b className="num text-xl" data-testid="filled-ratio">{a.filled}/{a.total}</b>
          <span className="text-sm text-muted-foreground">người đã điền{close}</span>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Tỉ lệ đã điền" aria-valuemin={0} aria-valuemax={a.total ?? 0} aria-valuenow={a.filled}><div className="h-full rounded-full bg-ok-dot" style={{ width: `${a.total ? Math.round((a.filled / a.total) * 100) : 0}%` }} /></div>
        <Segmented label="Xem người" className="mt-4 w-fit" testid="filled-who" value={who} onChange={(v) => { setWho(v); setQ(""); }}
          items={[{ value: "pending", label: "Chưa điền", count: pending, testid: "filled-who-pending" }, { value: "filled", label: "Đã điền", count: a.filled, testid: "filled-who-filled" }]} />
        <div className="relative mt-3">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden />
          <Input className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Tìm trong ${base.length} người`} aria-label="Tìm người" data-testid="filled-search" />
        </div>
        {shown.length === 0 ? (
          <div className="py-6 text-center text-xs text-muted-foreground" data-testid="filled-empty">
            {term ? <>Không có ai khớp “{q.trim()}”. <button type="button" className="text-primary hover:underline" onClick={() => setQ("")}>Xoá tìm</button></> : who === "pending" ? "Mọi người đã điền." : "Chưa ai điền."}
          </div>
        ) : (
          <ul className="contain-scroll-y mt-1 flex max-h-[420px] flex-col divide-y divide-border-soft overflow-y-auto" data-testid="filled-list" aria-label={who === "pending" ? "Người chưa điền" : "Người đã điền"}>
            {shown.map((p) => (
              <li key={p.user_id} className="flex min-h-10 items-center gap-2.5 py-1.5 text-sm" data-testid="filled-person">
                <Avatar name={p.name} />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                {who === "pending" ? (p.leader_name && <span className="shrink-0 truncate text-xs text-muted-foreground">{p.leader_name}</span>) : (p.last_at && <span className="num shrink-0 text-xs text-muted-foreground" title={fmtTime(p.last_at)}>{formatDate(p.last_at).slice(0, 5)}{p.responses > 1 ? ` · ${p.responses} lần` : ""}</span>)}
              </li>
            ))}
          </ul>
        )}
        {(a.truncated || (who === "filled" && shown.length > 0)) && <p className="mt-2 text-xs text-muted-foreground">{a.truncated ? "Danh sách chỉ hiện 1000 người đầu." : "Mới điền nhất ở trên."}</p>}
      </>
    );
  }

  return (
    <Card title="Ai đã điền" testid="filled-card" label="Ai đã điền" action={a?.listed && (a.pending ?? 0) > 0 ? (
      <Button variant="secondary" onClick={() => nudge.mutate()} loading={nudge.isPending} disabled={!!reason} title={reason ?? `Gửi thông báo nhắc ${a.pending} người chưa điền`} data-testid="nudge"><Bell size={14} aria-hidden />Nhắc {a.pending} người</Button>
    ) : undefined}>
      {reason && a?.listed && (a.pending ?? 0) > 0 && <p className="-mt-1 mb-2 text-xs text-muted-foreground" data-testid="nudge-reason">{reason}</p>}
      {body}
    </Card>
  );
}

/** A co-organiser sees only who shares the editing (and can leave); the audience, the link and the filled list are the owner's. */
export function ShareTab({ form, reload }: { form: FormDetail; reload: () => void }) {
  const owner = useIsOwner();
  const me = useMe().data;
  if (!owner) return me ? <div className="mx-auto flex w-full max-w-xl flex-col gap-4"><Card title="Người sửa" testid="editors-card"><CoEditorsPanel formId={form.id} me={me.user.id} /></Card><Card title="Thông báo" testid="watch-card"><div className="flex items-center justify-between gap-3 py-1"><span className="text-sm font-medium">{WATCH_LABEL}</span><WatchToggle formId={form.id} /></div></Card></div> : null;
  return <OwnerShareTab form={form} reload={reload} />;
}

function OwnerShareTab({ form, reload }: { form: FormDetail; reload: () => void }) {
  const me = useMe().data;
  const [rotate, setRotate] = useState(false);
  const [qr, setQr] = useState(false);
  const whyId = useId();
  const link = `${window.location.origin}/f/${form.code}`;
  // Opening a form that shows data from a source to everyone: the owner confirms what will be shown first (7S-3).
  const [exposure, setExposure] = useState<{ details: ExposureDetails; body: Record<string, unknown> } | null>(null);
  const upd = useMutation({
    mutationFn: (b: Record<string, unknown>) => api("PATCH", `/forms/${form.id}`, b),
    onSuccess: () => { setExposure(null); reload(); },
    onError: (e, body) => { const ex = exposureOf(e); if (ex) setExposure({ details: ex, body }); },
  });
  const rot = useMutation({ mutationFn: () => api("POST", `/forms/${form.id}/rotate-link`), onSuccess: () => { setRotate(false); notify.ok("Đã tạo link mới, link cũ không dùng được nữa"); reload(); }, onError: (e) => notify.error(errorMessage(e)) });
  const setLink = useMutation({ mutationFn: (enabled: boolean) => api("POST", `/forms/${form.id}/link`, { enabled }), onSuccess: (_r, enabled) => { notify.ok(enabled ? "Đã bật lại link" : "Đã tắt link"); reload(); }, onError: (e) => notify.error(errorMessage(e)) });
  const aud = form.audience;
  const setAud = (p: Partial<FormDetail["audience"]>) => upd.mutate({ audience: { ...aud, ...p } });
  const isPublic = form.access === "public";
  const off = !form.link_enabled;
  // The switch only acts on the public route (`form.form.set_link`): an internal form always needs a sign-in, so it is locked while on.
  const canToggle = isPublic || off;
  // The link is dead only for a public form; an internal form still opens through it for a signed-in person.
  const dead = off && isPublic;
  const linkHint = isPublic
    ? off ? "Người mở link thấy câu báo form không nhận phản hồi qua link. Mã QR cũng không dùng được." : "Tắt thì không ai mở được form qua link này."
    : off ? "Chỉ có tác dụng khi form Công khai. Người đăng nhập vẫn mở được form qua link này." : "Form nội bộ luôn cần đăng nhập nên link không tắt được.";
  const copy = () => { void navigator.clipboard?.writeText(link).then(() => notify.ok("Đã sao chép link")); };
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="flex min-w-0 flex-col gap-4">
        <Card title="Ai điền được">
          <div role="radiogroup" aria-label="Ai điền được" className="grid gap-2 sm:grid-cols-3" data-testid="access">
            {ACCESS.map(({ v, title, sub, icon: I }) => {
              const on = form.access === v;
              return (
                <button key={v} type="button" role="radio" aria-checked={on} disabled={upd.isPending} onClick={() => !on && upd.mutate({ access: v })} data-testid={`access-${v}`}
                  className={cn("flex cursor-pointer flex-col items-start gap-1 rounded-[11px] border p-3 text-left transition-colors disabled:cursor-wait", on ? "border-primary bg-primary-soft/60" : "border-border hover:border-primary-border")}>
                  <span className={cn("flex w-full items-center gap-2 text-sm font-medium", on && "text-primary")}>
                    <I size={15} aria-hidden />{title}
                    <span aria-hidden className={cn("ml-auto size-4 shrink-0 rounded-full border-[1.5px] border-border bg-card", on && "border-[5px] border-primary")} />
                  </span>
                  <span className="text-xs text-muted-foreground">{sub}</span>
                </button>
              );
            })}
          </div>
          <p className={cn("mt-2 flex items-start gap-2 rounded-xl px-3 py-2.5 text-xs leading-relaxed", isPublic ? "bg-warn-bg text-warn" : "bg-muted text-muted-foreground")} data-testid="access-effect">
            {isPublic ? <TriangleAlert size={14} className="mt-px shrink-0" aria-hidden /> : <Info size={14} className="mt-px shrink-0" aria-hidden />}
            <span>{ACCESS_EFFECT[form.access]}</span>
          </p>
          {form.access === "selected" && <div className="mt-3"><AudiencePicker value={aud} onChange={setAud} /></div>}
          <ErrorText error={exposureOf(upd.error) ? null : upd.error} />
          {exposure && <ExposureDialog details={exposure.details} action="Xác nhận và mở cho mọi người" busy={upd.isPending} onConfirm={(h) => upd.mutate({ ...exposure.body, confirm_exposure: h })} onClose={() => setExposure(null)} />}
        </Card>
        <Card title="Link" testid="link-card">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input readOnly value={link} aria-label="Link form" data-testid="form-link" onFocus={(e) => e.currentTarget.select()} className={cn(dead && "text-muted-foreground line-through")} />
            <div className="flex shrink-0 gap-2">
              <Button className="flex-1 sm:flex-none" onClick={copy} data-testid="copy-link"><Copy size={14} aria-hidden /> Sao chép</Button>
              <Button variant="secondary" className="flex-1 sm:flex-none" onClick={() => setQr(true)} disabled={dead} aria-describedby={dead ? whyId : undefined} title={dead ? "Link đang tắt nên mã QR không dùng được" : "Xem và tải mã QR của link"} data-testid="show-qr"><QrCode size={14} aria-hidden /> Mã QR</Button>
            </div>
          </div>
          <div className="mt-1 divide-y divide-border-soft">
            <SettingsRow className="px-0" label={off ? "Link đang tắt" : "Link đang bật"} hint={<span id={whyId} className={cn(dead && "text-warn")} data-testid="link-who">{linkHint}</span>}>
              <Toggle checked={!off} disabled={!canToggle || setLink.isPending} onChange={(v) => setLink.mutate(v)} label="Bật link" testid="toggle-link" />
            </SettingsRow>
            <SettingsRow className="px-0" label="Tạo link mới" hint="Dùng khi link cũ bị lộ ra ngoài. Link cũ và mã QR cũ ngừng dùng ngay.">
              <Button variant="secondary" onClick={() => setRotate(true)} data-testid="rotate-link"><RefreshCw size={14} aria-hidden /> Tạo link mới</Button>
            </SettingsRow>
          </div>
        </Card>
        {me && <Card title="Người sửa" testid="editors-card"><CoEditorsPanel formId={form.id} me={me.user.id} /></Card>}
      </div>
      <FilledCard form={form} />
      {rotate && <ConfirmDialog title="Tạo link mới" message="Link cũ và mã QR cũ ngừng dùng ngay. Người đang giữ link cũ phải nhận link mới." confirmLabel="Tạo link mới" busy={rot.isPending} onConfirm={() => rot.mutate()} onClose={() => setRotate(false)} />}
      {qr && !dead && <QrDialog link={link} name={form.name} onClose={() => setQr(false)} />}
    </div>
  );
}
