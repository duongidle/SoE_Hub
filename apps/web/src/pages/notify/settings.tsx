import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Bell, type LucideIcon } from "lucide-react";
import { AlarmClock, BookOpen, Bot, BriefcaseBusiness, ClipboardList, Database, GraduationCap, Handshake, Megaphone, MessageSquare, UserRound, Workflow } from "lucide-react";
import { Fragment, useState } from "react";
import { Button, ErrorText, Input, Notice, PageTitle, Select } from "@/components/ui/form";
import { SettingsRow, SettingsSection, Toggle } from "@/components/ui/settings-rows";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import type { PageAction } from "@/lib/page-actions";
import { currentSubscription, disablePush, enablePush } from "@/lib/push";
import { can, useMe } from "@/lib/session";
import { CATEGORY_LABEL } from "./inbox";
import { QuietHours } from "./quiet-hours";

interface TypeRow { type: string; category: string; label: string; description: string; mandatory: boolean; enabled: boolean; push: boolean }
interface Settings { morning_digest: boolean; types: TypeRow[] }

/** Nhóm theo mảng: tên, icon, thứ tự hiện (loại không có trong danh sách rơi xuống cuối với tên mã nhóm). */
const GROUPS: Record<string, { label: string; icon: LucideIcon }> = {
  account: { label: "Tài khoản", icon: UserRound },
  datahub: { label: "Datahub", icon: Database },
  deal: { label: "Quản lý Deal", icon: Handshake },
  ai: { label: "Kết nối AI", icon: Bot },
  form: { label: "Dynamic Form", icon: ClipboardList },
  library: { label: "Knowledge và AI Hub", icon: BookOpen },
  onboarding: { label: "Onboarding", icon: GraduationCap },
  reminder: { label: "Nhắc hẹn", icon: AlarmClock },
  announcement: { label: "Thông báo chung", icon: Megaphone },
  feedback: { label: "Góp ý", icon: MessageSquare },
  workhub: { label: "Workhub", icon: BriefcaseBusiness },
  automation: { label: "Automation", icon: Workflow },
};

type Body = { disabled_types?: string[]; push_disabled_types?: string[]; morning_digest?: boolean };

function useSettings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["notification-settings"], queryFn: () => api<Settings>("GET", "/notifications/settings") });
  const save = useMutation({
    mutationFn: (body: Body) => api("PUT", "/notifications/settings", body),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["notification-settings"] }); notify.ok("Đã lưu"); },
  });
  return { q, save };
}

/** The table "Theo module": one line per module with two switches (in the app, pushed to the device) that set every type of the module; "Chi tiết" opens the types. */
function TypeSettings({ data, save }: { data: Settings; save: (b: Body) => void }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  // The lists the server wants are complete lists: the types that are off after the change.
  const offAfter = (change: (t: TypeRow) => boolean | null) => data.types.filter((t) => !t.mandatory && (change(t) ?? t.enabled) === false).map((t) => t.type);
  const pushOffAfter = (change: (t: TypeRow) => boolean | null) => data.types.filter((t) => (change(t) ?? t.push) === false).map((t) => t.type);
  const cats = [...new Set(data.types.map((t) => t.category))].sort((x, y) => {
    const order = Object.keys(GROUPS);
    return (order.indexOf(x) + 1 || 99) - (order.indexOf(y) + 1 || 99);
  });
  const toggleOpen = (c: string) => setOpen((s) => { const x = new Set(s); if (!x.delete(c)) x.add(c); return x; });
  return (
    <SettingsSection title="Theo module">
      <table className="w-full table-fixed text-[13px]">
        <thead>
          <tr className="bg-table-head text-left text-xs text-muted-foreground">
            <th scope="col" className="w-[60%] px-[18px] py-2.5 font-medium">Module</th>
            <th scope="col" className="w-[20%] px-3 py-2.5 font-medium">Trong app</th>
            <th scope="col" className="w-[20%] px-3 py-2.5 font-medium">Đẩy về máy</th>
          </tr>
        </thead>
        <tbody>
          {cats.map((c) => {
            const g = GROUPS[c];
            const Icon = g?.icon ?? Bell;
            const name = g?.label ?? CATEGORY_LABEL[c] ?? c;
            const rows = data.types.filter((t) => t.category === c);
            const optional = rows.filter((t) => !t.mandatory);
            const always = rows.filter((t) => t.mandatory);
            const expanded = open.has(c);
            return (
              <Fragment key={c}>
                <tr data-testid={`group-${c}`} className="border-t border-border-soft">
                  <th scope="row" className="px-[18px] py-3 text-left font-normal">
                    <button type="button" aria-expanded={expanded} aria-label={`Chi tiết ${name}`} onClick={() => toggleOpen(c)} className="flex w-full items-start gap-2 text-left">
                      <Icon size={16} aria-hidden className="mt-0.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0">
                        <span className="block font-medium text-foreground">{name}</span>
                        <span className="block truncate text-xs text-muted-foreground">{rows.slice(0, 3).map((t) => t.label).join(", ")}{rows.length > 3 ? `, +${rows.length - 3}` : ""}</span>
                      </span>
                      {expanded ? <ChevronDown size={14} aria-hidden className="ml-auto mt-1 shrink-0 text-faint" /> : <ChevronRight size={14} aria-hidden className="ml-auto mt-1 shrink-0 text-faint" />}
                    </button>
                  </th>
                  <td className="px-3 py-3">
                    <Toggle label={`${name}: trong app`} checked={optional.length === 0 || optional.every((t) => t.enabled)} disabled={optional.length === 0} onChange={(v) => save({ disabled_types: offAfter((t) => (t.category === c ? v : null)) })} testid={`group-app-${c}`} />
                  </td>
                  <td className="px-3 py-3">
                    <Toggle label={`${name}: đẩy về máy`} checked={rows.every((t) => t.push)} onChange={(v) => save({ push_disabled_types: pushOffAfter((t) => (t.category === c ? v : null)) })} testid={`group-push-${c}`} />
                  </td>
                </tr>
                {expanded && (
                  <>
                    {optional.map((t) => (
                      <tr key={t.type} className="border-t border-border-soft bg-muted/30">
                        <th scope="row" className="py-2.5 pl-[46px] pr-3 text-left font-normal">
                          <span className="block text-foreground" title={t.type}>{t.label}</span>
                          <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{t.description}</span>
                        </th>
                        <td className="px-3 py-2.5"><Toggle label={`${t.label}: trong app`} checked={t.enabled} onChange={(v) => save({ disabled_types: offAfter((x) => (x.type === t.type ? v : null)) })} testid={`type-${t.type}`} /></td>
                        <td className="px-3 py-2.5"><Toggle label={`${t.label}: đẩy về máy`} checked={t.push} disabled={!t.enabled} onChange={(v) => save({ push_disabled_types: pushOffAfter((x) => (x.type === t.type ? v : null)) })} testid={`push-${t.type}`} /></td>
                      </tr>
                    ))}
                    {always.length > 0 && (
                      <tr className="border-t border-border-soft bg-muted/30">
                        <td colSpan={3} className="py-2.5 pl-[46px] pr-3 text-xs text-muted-foreground [overflow-wrap:anywhere]" data-testid={`always-${c}`}>
                          <span className="font-medium text-foreground">Luôn nhận:</span> {always.map((t) => t.label).join(", ")}
                        </td>
                      </tr>
                    )}
                  </>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </SettingsSection>
  );
}

interface PushConfig { enabled: boolean; public_key: string | null }
interface PushDevice { id: string; device: string; created_at: string; last_success_at: string | null }

/** Web Push lines of the card "Cách nhận": switch on this device, the devices that receive, a test (Module 10 mục 7). */
function PushRows() {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["push-config"], queryFn: () => api<PushConfig>("GET", "/notifications/push/config") });
  const list = useQuery({ queryKey: ["push-devices"], queryFn: () => api<{ items: PushDevice[] }>("GET", "/notifications/push/subscriptions") });
  const here = useQuery({ queryKey: ["push-here"], queryFn: async () => (await currentSubscription())?.endpoint ?? null });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["push-devices"] }); void qc.invalidateQueries({ queryKey: ["push-here"] }); };
  const on = useMutation({ mutationFn: () => enablePush(cfg.data!.public_key!), onSuccess: () => { refresh(); notify.ok("Đã bật thông báo đẩy trên thiết bị này"); } });
  const off = useMutation({ mutationFn: () => disablePush(), onSuccess: () => { refresh(); notify.ok("Đã tắt thông báo đẩy trên thiết bị này"); } });
  const drop = useMutation({ mutationFn: (id: string) => api("POST", "/notifications/push/unsubscribe", { id }), onSuccess: refresh });
  const test = useMutation({ mutationFn: () => api<{ sent: number }>("POST", "/notifications/push/test", {}), onSuccess: (r) => notify.ok(r.sent > 0 ? "Đã gửi thử" : "Chưa có thiết bị nào nhận được") });
  if (!cfg.data) return null;
  const devices = list.data?.items ?? [];
  const enabledHere = here.data !== null && here.data !== undefined;
  const err = on.error ?? off.error ?? drop.error ?? test.error;
  return (
    <>
      <SettingsRow testid="push-card" label="Thông báo trên trình duyệt" hint={cfg.data.enabled ? "Hiện ngay cả khi tab SoE Hub đang đóng. Trên iPhone, thêm SoE Hub vào màn hình chính trước." : "Máy chủ chưa bật thông báo đẩy. Admin đặt khoá VAPID để dùng."}>
        {devices.length > 0 && <Button variant="ghost" loading={test.isPending} onClick={() => test.mutate()} data-testid="push-test">Gửi thử</Button>}
        <Toggle label="Thông báo trên trình duyệt" checked={enabledHere} disabled={!cfg.data.enabled || on.isPending || off.isPending} onChange={(v) => (v ? on.mutate() : off.mutate())} testid={enabledHere ? "push-off" : "push-on"} />
      </SettingsRow>
      {devices.length > 0 && (
        <SettingsRow label={`Thiết bị nhận (${devices.length})`} stack>
          <ul className="flex w-full flex-col divide-y divide-border-soft" data-testid="push-devices">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 py-1.5">
                <span className="min-w-0 [overflow-wrap:anywhere]">{d.device || "Thiết bị"}</span>
                <Button variant="ghost" onClick={() => drop.mutate(d.id)}>Gỡ</Button>
              </li>
            ))}
          </ul>
        </SettingsRow>
      )}
      {err != null && <div className="px-[18px] py-3"><ErrorText error={err} /></div>}
    </>
  );
}

interface Milestone { kind: "before" | "on" | "after"; days: number; to: string[] }
interface Rule { key: "deal_expected_close" | "payment_due"; enabled: boolean; milestones: Milestone[] }
const RULE_NAME = { deal_expected_close: "Deal quá ngày dự kiến chốt", payment_due: "Đợt thanh toán đến hạn" } as const;
const KIND = { before: "Trước", on: "Đúng ngày", after: "Quá" } as const;
const WHO = { leading: "Leading", participants: "Người tham gia", leader: "Leader", manager: "Manager" } as const;

function DueRules() {
  const qc = useQueryClient();
  const me = useMe().data;
  const q = useQuery({ queryKey: ["due-rules"], enabled: can(me, "deal:deal:read"), queryFn: () => api<{ rules: Rule[]; can_edit: boolean }>("GET", "/deals/due-rules") });
  const [draft, setRules] = useState<Rule[] | null>(null);
  const rules = draft ?? q.data?.rules ?? [];
  const save = useMutation({
    mutationFn: () => api("PUT", "/deals/due-rules", { rules }),
    onSuccess: () => { setRules(null); void qc.invalidateQueries({ queryKey: ["due-rules"] }); notify.ok("Đã lưu quy tắc nhắc hạn"); },
  });
  if (!q.data?.can_edit) return null;
  const setRule = (i: number, f: (r: Rule) => Rule) => setRules(rules.map((r, j) => (j === i ? f(r) : r)));
  const setMs = (i: number, k: number, f: (m: Milestone) => Milestone) => setRule(i, (r) => ({ ...r, milestones: r.milestones.map((m, j) => (j === k ? f(m) : m)) }));
  return (
    <SettingsSection title="Nhắc hạn của cây">
      <div className="flex flex-col gap-4 px-[18px] py-3.5 text-sm">
        <Notice>Chạy 08:30 mỗi ngày. Người nhận chỉ nghe về deal họ được thấy.</Notice>
        {rules.map((r, i) => (
          <div key={r.key} className="flex flex-col gap-2 rounded-lg border border-border-soft p-3" data-testid={`rule-${r.key}`}>
            <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={r.enabled} onChange={(e) => setRule(i, (x) => ({ ...x, enabled: e.target.checked }))} />{RULE_NAME[r.key]}</label>
            {r.milestones.map((m, k) => (
              <div key={k} className="flex flex-wrap items-center gap-2">
                <Select aria-label="Mốc" className="!w-32" value={m.kind} onChange={(e) => setMs(i, k, (x) => ({ ...x, kind: e.target.value as Milestone["kind"], days: e.target.value === "on" ? 0 : Math.max(1, x.days) }))}>
                  {Object.entries(KIND).map(([a, b]) => <option key={a} value={a}>{b}</option>)}
                </Select>
                <Input aria-label="Số ngày" type="number" min={0} max={365} className="!w-20" disabled={m.kind === "on"} value={m.days} onChange={(e) => setMs(i, k, (x) => ({ ...x, days: Math.max(0, Number(e.target.value) || 0) }))} />
                <span>ngày</span>
                {Object.entries(WHO).map(([w, label]) => (
                  <label key={w} className="flex items-center gap-1"><input type="checkbox" checked={m.to.includes(w)} onChange={(e) => setMs(i, k, (x) => ({ ...x, to: e.target.checked ? [...x.to, w] : x.to.filter((y) => y !== w) }))} />{label}</label>
                ))}
                <Button variant="ghost" onClick={() => setRule(i, (x) => ({ ...x, milestones: x.milestones.filter((_, j) => j !== k) }))}>Bỏ mốc</Button>
              </div>
            ))}
            {r.milestones.length < 5 && <div><Button variant="secondary" onClick={() => setRule(i, (x) => ({ ...x, milestones: [...x.milestones, { kind: "before", days: 1, to: ["leading"] }] }))}>Thêm mốc</Button></div>}
          </div>
        ))}
        <ErrorText error={save.error} />
        <div><Button loading={save.isPending} onClick={() => save.mutate()}>Lưu quy tắc</Button></div>
      </div>
    </SettingsSection>
  );
}

export function NotificationSettingsPage() {
  const me = useMe().data;
  const { q, save } = useSettings();
  const items: PageAction[] = [{ key: "open", label: "Xem thông báo", to: "/thong-bao", nav: true, priority: "secondary" }];
  return (
    <div className="flex max-w-[720px] flex-col gap-5">
      <PageTitle items={items}>Thông báo</PageTitle>
      <ErrorText error={q.error ?? save.error} />
      <SettingsSection title="Cách nhận">
        <PushRows />
        <QuietHours />
        {q.data && (
          <SettingsRow label="Bản tin buổi sáng" hint="Tóm tắt việc hôm nay, nhắc hẹn và deal cần xử lý lúc 08:00">
            <Toggle label="Bản tin buổi sáng" checked={q.data.morning_digest} onChange={(v) => save.mutate({ morning_digest: v })} testid="digest-toggle" />
          </SettingsRow>
        )}
      </SettingsSection>
      {q.data && <TypeSettings data={q.data} save={(b) => save.mutate(b)} />}
      {me && <DueRules />}
    </div>
  );
}
