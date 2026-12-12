import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus, Send, User, Users, UsersRound } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { PeopleField } from "@/components/ui/people-field";
import { PersonChip } from "@/components/ui/person";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { Button, ConfirmDialog, ErrorText, Input, Modal, Textarea } from "@/components/ui/form";
import { EmptyState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api, apiList, qs } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { disambiguate } from "@/lib/people";
import { can, useMe } from "@/lib/session";

interface Member { id: string; full_name: string; email: string | null; roles: string[]; status: string }
interface Sent { id: string; title: string; body: string; important: boolean; recipient_count: number; read_count: number; recalled_at: string | null; created_at: string }
interface Received { id: string; title: string; body: string; important: boolean; sender: string; read: boolean; created_at: string }
const ids = (m: Member[], f: (m: Member) => boolean) => m.filter(f).map((x) => x.id);

export type AnnTab = "sent" | "received";
export type AnnMode = "list" | "compose";

const FORM_ID = "ann-form";

function Counter({ label, n, max, required }: { label: string; n: number; max: number; required?: boolean }) {
  return (
    <div className="mb-1 flex items-baseline justify-between text-xs">
      <span className="font-medium text-foreground">{label}{required && <span className="text-bad" aria-hidden> *</span>}</span>
      <span className={cn("tabular-nums", n >= max ? "text-bad" : "text-muted-foreground")}>{n} / {max}</span>
    </div>
  );
}

function AudienceCard({ on, onClick, icon: Icon, title, sub, testid }: { on: boolean; onClick: () => void; icon: typeof Users; title: string; sub?: string; testid?: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} data-testid={testid} className={cn("flex min-h-14 min-w-0 items-start gap-2 rounded-lg border px-3 py-2 text-left transition-colors", on ? "border-primary bg-primary-soft" : "border-border bg-card hover:bg-primary-soft/50")}>
      <Icon size={16} aria-hidden className={cn("mt-0.5 shrink-0", on ? "text-primary" : "text-muted-foreground")} />
      <span className="min-w-0">
        <span className={cn("block text-[13px] font-semibold", on && "text-primary")}>{title}</span>
        {sub && <span className="block truncate text-xs text-muted-foreground">{sub}</span>}
      </span>
    </button>
  );
}

function Chip({ on, onClick, children, testid }: { on: boolean; onClick: () => void; children: React.ReactNode; testid: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} data-testid={testid} className={cn("inline-flex min-h-7 items-center rounded-full border px-3 text-xs font-medium", on ? "border-primary-border bg-primary-soft text-primary" : "border-border bg-card text-muted-foreground hover:text-foreground")}>
      {on ? "✓ " : "+ "}{children}
    </button>
  );
}

/** The compose view. The submit button lives in the dialog footer and points at this form by id. */
function ComposeForm({ onSent, onBusy }: { onSent: () => void; onBusy?: (busy: boolean) => void }) {
  const me = useMe().data!;
  const qc = useQueryClient();
  const admin = me.user.roles.includes("admin");
  const members = useQuery({ queryKey: ["org", "announce-members"], queryFn: async () => (await apiList<Member>(`/org/members${qs({ limit: 200 })}`)).data });
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [important, setImportant] = useState(false);
  const [all, setAll] = useState(false);
  const [groupOn, setGroupOn] = useState(false);
  const [peopleOn, setPeopleOn] = useState(false);
  const [trees, setTrees] = useState<string[]>([]);
  const [teams, setTeams] = useState<string[]>([]);
  const [people, setPeople] = useState<string[]>([]);
  const active = (members.data ?? []).filter((m) => m.status === "active" && !m.roles.includes("guest"));
  // Your own tree or team is a target too (you are not a recipient yourself).
  const mgrs = ids(active, (m) => m.roles.includes("manager"));
  const leaders = ids(active, (m) => m.roles.includes("leader"));
  const toggle = (s: string[], set: (v: string[]) => void, id: string) => set(s.includes(id) ? s.filter((x) => x !== id) : [...s, id]);
  const shownNames = disambiguate(active);
  const name = (id: string) => shownNames.get(id) ?? id;
  const send = useMutation({
    mutationFn: () => api("POST", "/announcements", { title, body, important, scope: { ...(all ? { all: true } : {}), ...(trees.length ? { trees } : {}), ...(teams.length ? { teams } : {}), ...(people.length ? { user_ids: people } : {}) } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["announcements"] }); notify.ok("Đã gửi thông báo chung"); onSent(); },
  });
  useEffect(() => { onBusy?.(send.isPending); }, [onBusy, send.isPending]);
  const noTarget = !all && !trees.length && !teams.length && !people.length;
  const groupNames = [...mgrs, ...leaders].slice(0, 2).map(name).join(", ");
  const pickAll = () => { const v = !all; setAll(v); if (v) { setGroupOn(false); setPeopleOn(false); setTrees([]); setTeams([]); setPeople([]); } };
  const pickGroup = () => { if (all) setAll(false); if (groupOn) { setTrees([]); setTeams([]); } setGroupOn(!groupOn); };
  const pickPeople = () => { if (all) setAll(false); if (peopleOn) setPeople([]); setPeopleOn(!peopleOn); };
  const hasGroups = mgrs.length + leaders.length > 0;
  return (
    <form id={FORM_ID} className="flex flex-col gap-4 text-sm" onSubmit={(e) => { e.preventDefault(); if (title.trim() && !noTarget) send.mutate(); }}>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-xs font-medium text-foreground">Đối tượng nhận<span className="text-bad" aria-hidden> *</span></legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {admin && <AudienceCard on={all} onClick={pickAll} icon={UsersRound} title="Toàn bộ" sub={members.data && members.data.length < 200 ? `${active.length} thành viên` : undefined} testid="ann-all" />}
          {hasGroups && <AudienceCard on={groupOn} onClick={pickGroup} icon={Users} title="Theo cây / team" sub={groupNames ? `${groupNames}${mgrs.length + leaders.length > 2 ? "…" : ""}` : undefined} testid="ann-group" />}
          <AudienceCard on={peopleOn} onClick={pickPeople} icon={User} title="Chọn cá nhân" sub="Chỉ định cụ thể" testid="ann-pick-people" />
        </div>
        {groupOn && (
          <div className="flex flex-wrap gap-1.5 rounded-lg border border-border-soft bg-muted/50 p-2.5">
            {mgrs.map((id) => <Chip key={id} on={trees.includes(id)} onClick={() => toggle(trees, setTrees, id)} testid={`ann-tree-${id}`}>Cả cây của {name(id)}</Chip>)}
            {leaders.map((id) => <Chip key={id} on={teams.includes(id)} onClick={() => toggle(teams, setTeams, id)} testid={`ann-team-${id}`}>Team của {name(id)}</Chip>)}
          </div>
        )}
        {peopleOn && <PeopleField label="Người nhận" value={people} onChange={setPeople} excludeIds={[me.user.id]} testid="ann-people" />}
      </fieldset>
      <div>
        <Counter label="Tiêu đề" n={title.length} max={120} required />
        <Input value={title} maxLength={120} placeholder="VD: Lịch review pipeline chiều thứ Năm lúc 15:00" onChange={(e) => setTitle(e.target.value)} data-testid="ann-title" aria-label="Tiêu đề" />
      </div>
      <div>
        <Counter label="Nội dung" n={body.length} max={5000} />
        <Textarea rows={4} value={body} maxLength={5000} placeholder="Nhập nội dung thông báo…" onChange={(e) => setBody(e.target.value)} data-testid="ann-body" aria-label="Nội dung" />
      </div>
      <div className="rounded-lg border border-border-soft bg-muted/50 px-3">
        <Switch checked={important} onChange={setImportant} label="Quan trọng" hint="Ghim đầu hộp thông báo tới khi người nhận đọc, có toast" testid="ann-important" />
      </div>
      <ErrorText error={send.error} />
    </form>
  );
}

function SentItem({ a }: { a: Sent }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState(false);
  const st = useQuery({ queryKey: ["announcements", "status", a.id], enabled: open, queryFn: () => api<{ read: number; total: number; unread: { user_id: string; name: string }[] }>("GET", `/announcements/${a.id}/read-status`) });
  const recall = useMutation({ mutationFn: () => api("POST", `/announcements/${a.id}/recall`), onSuccess: () => { setAsk(false); void qc.invalidateQueries({ queryKey: ["announcements"] }); notify.ok("Đã thu hồi"); } });
  return (
    <li data-testid="ann-sent" className="px-5 py-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 font-semibold [overflow-wrap:anywhere]">{a.title}{a.important && <Badge tone="warn">Quan trọng</Badge>}{a.recalled_at && <Badge>Đã thu hồi</Badge>}</div>
          <div className="text-xs text-muted-foreground">{formatWhen(a.created_at)}</div>
        </div>
        <div className="flex items-center gap-1.5">
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="rounded-full"><Badge tone="ok" className="cursor-pointer">Đã đọc {a.read_count}/{a.recipient_count}</Badge></button>
          {!a.recalled_at && <Button variant="secondary" onClick={() => setAsk(true)}>Thu hồi</Button>}
        </div>
      </div>
      {a.body && <p className="mt-2 whitespace-pre-line [overflow-wrap:anywhere]">{a.body}</p>}
      {open && <div className="mt-2 text-xs">{st.data ? (st.data.unread.length ? <span className="inline-flex flex-wrap items-center gap-1">Chưa đọc: {st.data.unread.map((u) => <PersonChip key={u.user_id} person={{ id: u.user_id, full_name: u.name }} />)}</span> : "Mọi người đã đọc.") : "Đang tải..."}</div>}
      {ask && <ConfirmDialog title="Thu hồi thông báo?" message="Thông báo biến mất khỏi hộp thông báo của mọi người nhận." confirmLabel="Thu hồi" busy={recall.isPending} onClose={() => setAsk(false)} onConfirm={() => recall.mutate()} />}
    </li>
  );
}

function ReceivedItem({ a }: { a: Received }) {
  return (
    <li data-testid="ann-received" className="px-5 py-4 text-sm">
      <div className="flex flex-wrap items-center gap-1.5 font-semibold [overflow-wrap:anywhere]">
        {!a.read && <span aria-label="Chưa đọc" className="size-2 shrink-0 rounded-full bg-primary" />}{a.title}{a.important && <Badge tone="warn">Quan trọng</Badge>}
      </div>
      <div className="text-xs text-muted-foreground">{a.sender} · {formatWhen(a.created_at)}</div>
      {a.body && <p className="mt-2 whitespace-pre-line [overflow-wrap:anywhere]">{a.body}</p>}
    </li>
  );
}

/** The two lists: what reached me, and (for who may announce) what I sent. */
function AnnouncementsList({ tab, onTab }: { tab: AnnTab; onTab: (t: AnnTab) => void }) {
  const canSend = can(useMe().data, "notification:announce");
  const sent = useQuery({ queryKey: ["announcements", "sent"], enabled: canSend, queryFn: () => api<Sent[]>("GET", "/announcements/sent") });
  const got = useQuery({ queryKey: ["announcements", "received"], queryFn: () => api<Received[]>("GET", "/announcements/received") });
  const rows = tab === "sent" ? sent.data : got.data;
  return (
    <div>
      {canSend && (
        <div className="border-b border-border-soft bg-muted/40 px-5 py-3">
          <Segmented<AnnTab> label="Thông báo chung" role="tab" value={tab} onChange={onTab} items={[{ value: "received", label: "Đã nhận", count: got.data?.length }, { value: "sent", label: "Đã gửi", count: sent.data?.length }]} />
        </div>
      )}
      <div className="px-5 pt-3"><ErrorText error={sent.error ?? got.error} /></div>
      {tab === "sent" ? (
        <>{sent.data?.length === 0 && <EmptyState title="Chưa gửi thông báo chung nào" />}<ul className="divide-y divide-border-soft">{sent.data?.map((a) => <SentItem key={a.id} a={a} />)}</ul></>
      ) : (
        <>{got.data?.length === 0 && <EmptyState title="Chưa nhận thông báo chung nào" />}<ul className="divide-y divide-border-soft">{got.data?.map((a) => <ReceivedItem key={a.id} a={a} />)}</ul></>
      )}
      {rows === undefined && !sent.error && !got.error && <p className="px-5 py-6 text-sm text-muted-foreground">Đang tải...</p>}
    </div>
  );
}

/** The announcements box, opened in place (bell footer, the Home card) or by the old /thong-bao-chung route. mode is the view it opens in. */
export function AnnouncementsDialog({ mode, onClose }: { mode: AnnMode; onClose: () => void }) {
  const canSend = can(useMe().data, "notification:announce");
  const [view, setView] = useState<AnnMode>(mode === "compose" && canSend ? "compose" : "list");
  const [tab, setTab] = useState<AnnTab>(canSend ? "sent" : "received");
  const [busy, setBusy] = useState(false);
  const composing = view === "compose" && canSend;
  return (
    <Modal
      title="Thông báo chung"
      open
      onClose={onClose}
      maxWidth="max-w-[640px]"
      headerNode={
        <span className="flex items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-primary-border bg-primary-soft text-primary"><Send size={20} aria-hidden /></span>
          <span className="min-w-0">
            <span className="block text-base font-semibold leading-tight">Thông báo chung</span>
            <span className="mt-0.5 block text-[13px] font-normal text-muted-foreground">Quản lý thông báo nội bộ và theo dõi trạng thái người nhận</span>
          </span>
        </span>
      }
      headerActions={canSend && !composing ? <Button onClick={() => setView("compose")} data-testid="ann-new"><Plus size={14} aria-hidden />Soạn mới</Button> : undefined}
      footer={composing ? (
        <div className="flex items-center justify-between gap-2">
          <Button variant="secondary" onClick={onClose}>Huỷ bỏ</Button>
          <Button type="submit" form={FORM_ID} loading={busy} data-testid="ann-send"><Send size={14} aria-hidden />Gửi thông báo</Button>
        </div>
      ) : undefined}
    >
      {/* The body padding of Modal is cancelled here so the list rows and the tab strip run edge to edge. */}
      <div className="-m-5">
        {composing ? (
          <>
            <div className="border-b border-border-soft bg-muted/40 px-5 py-2.5">
              <button type="button" onClick={() => setView("list")} className="inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline"><ArrowLeft size={14} aria-hidden />Quay lại danh sách</button>
            </div>
            <div className="p-5"><ComposeForm onBusy={setBusy} onSent={() => { setTab("sent"); setView("list"); }} /></div>
          </>
        ) : <AnnouncementsList tab={tab} onTab={setTab} />}
      </div>
    </Modal>
  );
}
