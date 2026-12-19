import { useCommands } from "@/components/command-palette";
import { usePhone } from "./docked";
import { Check, ChevronDown, ChevronLeft, Copy, ExternalLink, Eye, EyeOff, Flag, Link2, Lock, MoreHorizontal, Plus, X } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, Input } from "@/components/ui/form";
import { Drawer } from "@/components/ui/drawer";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { Popover } from "@/components/ui/popover";
import { Avatar, PersonChip } from "@/components/ui/person";
import { cn } from "@/lib/utils";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import { useCoalesced } from "@/lib/use-coalesced";
import { liveThrottle } from "@/lib/live-sync";
import { refreshWs } from "@/lib/ws-scopes";
import { useQueryClient } from "@tanstack/react-query";
import { RegionFields, slipVisible } from "./field-blocks";
import { missingFromError } from "./field-model";
import { idToPath } from "@soe/shared";
import { del, patch, post, put, taskPath, useAct, useListNames, useMyLists, usePeopleByIds, useTask, useTaskHistory } from "./api";
import { DuePicker, PersonSelect, PersonValue, PriorityPicker } from "./fields";
import { dueText, estimateText, isOpenStatus, isOverdue, PRIORITY_LABEL, STATUS_LABEL, vnDateOf, vnStamp, vnToday, vnTime } from "./model";
import { HistoryList, ReasonDialog, RecurrenceEditor, RichField, TagEditor, TaskDialog } from "./panel-parts";
import { Comments } from "./comments";
import { ApprovalChain, ForwardDialog, type ForwardKind } from "./approval-actions";
import { RowField } from "./row-bits";
import { InlineText } from "./inline-text";
import { TickButton } from "./task-row";
import type { TaskDetail } from "./types";
import { useTick } from "./use-tick";
import { TaskFocus } from "./focus/task-focus";
import { GcalBlock, useCanGcal } from "./gcal";
import { lastKind, useFocusActions } from "./focus/use-focus";
import { FocusTotal } from "./focus/task-focus";

const ESTIMATES = [15, 30, 45, 60, 90, 120, 180, 240, 360, 480];

const PLAIN = "!min-h-8 !-ml-2 !px-2 !text-[13px] !font-normal";

/** A value that reads as plain text; a click opens the list of choices (the faint background on hover tells it can be changed). */
function PlainPick({ label, text, options, onPick }: { label: string; text: string; options: { value: string; label: string }[]; onPick: (v: string) => void }) {
  return (
    <Menu align="start" trigger={<button type="button" aria-label={label} className="-ml-2 inline-flex min-h-8 max-w-full items-center rounded-lg px-2 text-left text-[13px] hover:bg-muted"><span className="truncate">{text}</span></button>}>
      {options.map((o) => <MenuItem key={o.value} onSelect={() => onPick(o.value)}>{o.label}</MenuItem>)}
    </Menu>
  );
}

function Row({ label, children, testid }: { label: string; children: React.ReactNode; testid?: string }) {
  return (
    <div className="grid grid-cols-[100px_minmax(0,1fr)] items-start gap-x-3 py-0.5 text-[13px]" data-testid={testid}>
      <div className="flex min-h-8 items-center text-muted-foreground">{label}</div>
      <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-2 [overflow-wrap:anywhere]">{children}</div>
    </div>
  );
}

const asLocal = (iso: string | null): string => (iso ? `${vnDateOf(iso)}T${vnTime(iso)}` : "");
const fromLocal = (v: string): string | null => (v ? `${v}:00+07:00` : null);

/** Planned time (Lịch làm): a start and an end, both optional. */
function PlanPicker({ t, disabled, onApply }: { t: TaskDetail; disabled: boolean; onApply: (start: string | null, end: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const text = t.plan_start ? `${vnStamp(t.plan_start)}${t.plan_end ? ` – ${vnTime(t.plan_end)}` : ""}` : "Chưa đặt";
  return (
    <Popover2 label="Lịch làm" open={open} onOpenChange={(o) => { if (o) { setA(asLocal(t.plan_start)); setB(asLocal(t.plan_end)); } setOpen(o); }} disabled={disabled} text={text}>
      <label className="flex flex-col gap-1 text-xs font-medium">Bắt đầu<Input type="datetime-local" value={a} onChange={(e) => setA(e.target.value)} aria-label="Bắt đầu" /></label>
      <label className="flex flex-col gap-1 text-xs font-medium">Kết thúc<Input type="datetime-local" value={b} onChange={(e) => setB(e.target.value)} aria-label="Kết thúc" /></label>
      <div className="flex justify-between gap-2"><Button variant="ghost" onClick={() => { setOpen(false); onApply(null, null); }}>Bỏ lịch</Button><Button disabled={!a && !!b} onClick={() => { setOpen(false); onApply(fromLocal(a), fromLocal(b)); }}>Đặt</Button></div>
    </Popover2>
  );
}

function Popover2({ label, open, onOpenChange, disabled, text, children }: { label: string; open: boolean; onOpenChange: (o: boolean) => void; disabled: boolean; text: string; children: React.ReactNode }) {
  if (disabled) return <span>{text}</span>;
  return (
    <Popover label={label} open={open} onOpenChange={onOpenChange} width="w-[19rem]" modal trigger={<Button variant="ghost" className="!min-h-8 !-ml-2 !px-2 !text-[13px] !font-normal">{text}</Button>}>
      <div className="flex flex-col gap-3">{children}</div>
    </Popover>
  );
}

/**
 * "<avatar> Name duyệt" on one line (design 3.5): one flex row, so the name and the word sit on the same baseline at the same size; a long name is cut with "…" and the word stays.
 * (A bare inline-flex person chip inside a text line takes its baseline from the avatar, which is what made the word float above the name.)
 */
function ApproverLine({ id, name, lead }: { id: string; name: string; lead: string | null }) {
  return (
    <span className="flex min-w-0 max-w-full items-center gap-1 text-[13px]" data-testid="approval-who" data-approver={id}>
      {lead && <span className="shrink-0 text-muted-foreground">{lead}</span>}
      <Avatar name={name} />
      <span className="min-w-0 truncate" data-testid="approval-who-name">{name}</span>
      <span className="shrink-0 text-muted-foreground">duyệt</span>
    </span>
  );
}

/** The configured approvers in order, as "Tiếp theo: B → C" (design 3.9). The server gives the list; the web only shows it. */
function NextApprovers({ people, label, inRow }: { people: { id: string; name: string | null }[]; label: string; /** In a "Cần duyệt" row: every line is one row high, so the first line sits level with the label on the left. */ inRow?: boolean }) {
  return (
    <p className={cn("flex w-full flex-wrap items-center gap-x-1.5 text-muted-foreground", inRow ? "gap-y-0 text-[13px] [&>*]:flex [&>*]:min-h-8 [&>*]:items-center" : "gap-y-1 text-xs")} data-testid="approval-next">
      <span>{label}:</span>
      {people.map((p, i) => (
        <span key={p.id} className="inline-flex items-center gap-1.5">
          {i > 0 && <span aria-hidden className="text-faint">→</span>}
          <span className="font-medium text-foreground"><PersonValue id={p.id} name={p.name ?? "Một người"} plain /></span>
        </span>
      ))}
    </p>
  );
}

/** The frame of the detail: a fixed column (from 1280px) or the drawer. `foot` is the box to write a comment, pinned at the bottom. */
function PanelFrame({ docked, phone, title, onClose, head, tabs, foot, pinned, children }: { docked?: boolean; /** A phone: a page of its own (back arrow on top, the buttons pinned to the bottom) instead of a drawer. */ phone?: boolean; title: string; onClose: () => void; /** The row of the tick, the deadline and the priority: the top of the fixed column (inside the scroll of a drawer). */ head?: React.ReactNode; tabs?: React.ReactNode; foot?: React.ReactNode; /** Pinned to the bottom on a phone (Báo xong). */ pinned?: React.ReactNode; children: React.ReactNode }) {
  if (!docked && phone) {
    return (
      <div role="dialog" aria-label={title} data-testid="task-page" className="fixed inset-0 z-[45] flex flex-col bg-card pt-[env(safe-area-inset-top)]">
        <div className="flex items-center gap-1 border-b border-border-soft px-1.5 py-2">
          <Button variant="ghost" onClick={onClose} aria-label="Quay lại" data-testid="task-back" className="shrink-0 !px-2"><ChevronLeft size={20} aria-hidden /></Button>
          <div className="min-w-0 flex-1">{head}</div>
        </div>
        {tabs}
        <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
        {foot && <div className="border-t border-border-soft px-4 py-2">{foot}</div>}
        {pinned}
      </div>
    );
  }
  if (!docked) return <Drawer title={title} open onClose={onClose} wide subHeader={tabs} footer={foot || pinned ? <>{foot}{pinned}</> : undefined}>{children}</Drawer>;
  return (
    <aside aria-label="Chi tiết việc" data-testid="task-dock" className="flex min-h-0 w-full flex-col border-t border-border-soft bg-card lg:w-[400px] lg:shrink-0 lg:border-l lg:border-t-0">
      {head && <div className="border-b border-border-soft px-5 py-3.5">{head}</div>}
      {tabs}
      <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      {foot && <div className="border-t border-border-soft px-5 py-3">{foot}</div>}
      {pinned}
    </aside>
  );
}

/** The detail of one task (design 3.1–3.7, 3.10–3.12), a drawer on the right; the full screen on a phone. */
/** The meeting link as an address a browser may open: http(s) only (a bare "meet.google.com/…" gets https). Anything else: null, no open icon. */
function meetUrl(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  const url = /^https?:\/\//i.test(s) ? s : /^meet\.google\.com\//i.test(s) ? `https://${s}` : null;
  if (!url) return null;
  try { return /^https?:$/.test(new URL(url).protocol) ? url : null; } catch { return null; }
}

export function TaskPanel({ id, me, rowId, docked, onClose, onOpenTask }: { id: string; me: string; /** Opened from this Datahub row. */ rowId?: string; /** A fixed column of the Workhub page instead of a drawer. */ docked?: boolean; onClose: () => void; onOpenTask: (id: string) => void }) {
  const phone = usePhone();
  const q = useTask(id, rowId);
  const t = q.data;
  const act = useAct("task");
  const qc = useQueryClient();
  const lists = useMyLists();
  const listNames = useListNames([t?.list_id]);
  const history = useTaskHistory(id, !!t, rowId);
  const [tab, setTab] = useState<"detail" | "history">("detail");
  const { tick, dialog, flag } = useTick();
  // Writes of custom fields still in flight: a step pressed right after typing waits for them (the field saves when it loses focus).
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const track = (p: Promise<unknown>) => { writes.current = Promise.all([writes.current, p]); };
  const [slipFlag, setSlipFlag] = useState<ReadonlySet<string>>(new Set());
  const [dlg, setDlg] = useState<"cancel" | "return" | "reject" | "due" | ForwardKind | null>(null);
  const [newChild, setNewChild] = useState("");
  const [composer, setComposer] = useState<HTMLElement | null>(null);
  const people = usePeopleByIds([t?.current_approver_id, t?.approval_info.first_approver_id, t?.due_request?.requested_by, ...(t?.approval_info.steps.map((s) => s.approver_id) ?? [])]);

  const gcalOk = useCanGcal(t);
  const focusActions = useFocusActions();
  // F starts Focus on the task that is open (the task the person works on wins over a selection behind the drawer).
  useCommands(t && isOpenStatus(t.status) ? [{ id: "workhub.focus", label: "Bắt đầu Focus việc này", run: () => void focusActions.start({ kind: lastKind(), task_id: t.id }) }] : []);

  // Trạng thái và Ưu tiên: đổi ngay trên màn, bấm liên tục gộp lại (mỗi lúc một lệnh ghi, gửi giá trị cuối với version vừa trả).
  const writeStatus = useCallback((v: "todo" | "doing", version: number) => put<{ version: number }>(taskPath(id, "/status"), { status: v, version }), [id]);
  const writePriority = useCallback((v: "high" | "medium" | "low" | null, version: number) => patch<{ version: number }>(taskPath(id), { priority: v, version }), [id]);
  const parentId = t?.parent_id;
  const refreshTask = () => {
    liveThrottle(qc).mark("ws:work");
    return refreshWs(qc, { tasks: [id, ...(parentId ? [parentId] : [])] });
  };
  const [statusShown, setStatus] = useCoalesced<"todo" | "doing">(id, "status", (t?.status as "todo" | "doing") ?? "todo", t?.version ?? 0, writeStatus, refreshTask);
  const [priorityShown, setPriority] = useCoalesced<"high" | "medium" | "low" | null>(id, "priority", (t?.priority as "high" | "medium" | "low" | null) ?? null, t?.version ?? 0, writePriority, refreshTask);

  // Lỗi tải nền (quá nhanh, mạng chập chờn) mà còn dữ liệu cũ thì giữ nguyên ngăn; chỉ việc không còn hoặc mất quyền (404/403) mới thay bằng khung lỗi.
  const gone = q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 403);
  if (q.isError && (!t || gone)) {
    return (
      <PanelFrame docked={docked} phone={phone} title="Việc" onClose={onClose}>
        <ErrorState error={q.error} onRetry={() => void q.refetch()} title={q.error instanceof ApiError && q.error.status === 404 ? "Việc không còn hoặc bạn không có quyền xem" : "Không tải được việc"} />
      </PanelFrame>
    );
  }
  if (!t) return <PanelFrame docked={docked} phone={phone} title="Việc" onClose={onClose}><div className="flex flex-col gap-3"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-40 w-full" /></div></PanelFrame>;

  const open = isOpenStatus(t.status);
  const can = t.can;
  const today = vnToday();
  const ownEdit = can.edit_all;
  const asgEdit = can.edit_assignee_fields;
  const watching = t.watchers.some((w) => w.user_id === me);
  const upd = (body: Record<string, unknown>) => act(() => patch(taskPath(t.id), { ...body, version: t.version }));
  const dueEditable = ownEdit || (asgEdit && !t.due_date);
  const listEditable = !t.parent_id && (ownEdit || (asgEdit && !t.list_id));
  // The row a task is stuck to follows the same rule as its list: the receiver may fill it in only while it is empty (a sub-task follows its parent).
  const rowEditable = !t.parent_id && (ownEdit || (asgEdit && !t.row_id));
  const selfGiven = t.assigner_id === me && t.assignee_id === me;
  const info = t.approval_info;
  const canPickApproval = can.set_approval && t.kind !== "meeting";
  /** The picker already says "Cần duyệt" or "Không cần duyệt" (an own value); otherwise the line states the result itself. */
  const approvalStated = canPickApproval && info.own !== null;
  const approverId = t.status === "review" ? t.current_approver_id : info.first_approver_id;
  const approverChain = open && t.status !== "review" && info.next_approvers.length > 0;
  const listName = t.list_id ? listNames.get(t.list_id)?.name : undefined;
  const approverName = t.current_approver_id ? people.get(t.current_approver_id)?.full_name : undefined;
  const meetingEdit = (k: "guest" | "place" | "link", v: string) => { if ((t.meeting?.[k] ?? "") !== v) void upd({ meeting: { ...(t.meeting ?? {}), [k]: v || undefined } }); };
  const copyLink = () => { void navigator.clipboard?.writeText(`${window.location.origin}/workhub?viec=${idToPath(t.id)}`).then(() => notify.ok("Đã chép link.")); };

  const menu = (
    <Menu trigger={<Button variant="ghost" className="!px-2" aria-label="Thao tác khác"><MoreHorizontal size={18} aria-hidden /></Button>}>
      <MenuItem onSelect={copyLink}><Link2 size={14} aria-hidden />Chép link</MenuItem>
      {t.recurrence_id && open && <MenuItem onSelect={() => void act(() => post(taskPath(t.id, "/recurrence/skip"), { version: t.version }))}>Bỏ qua lần này</MenuItem>}
      {can.reopen && <MenuItem onSelect={() => void act(() => post(taskPath(t.id, "/reopen"), { version: t.version }))}>Mở lại việc</MenuItem>}
      {open && selfGiven && <MenuItem onSelect={() => void act(() => post(taskPath(t.id, "/wont-do"), { version: t.version }))}>Không làm</MenuItem>}
      {can.cancel && (<><MenuSeparator /><MenuItem danger onSelect={() => setDlg("cancel")}>Huỷ việc</MenuItem></>)}
    </Menu>
  );

  const cancel = async (reason: string, recurrence?: "continue" | "stop") => {
    const r = await act(() => post(taskPath(t.id, "/cancel"), { reason, version: t.version, recurrence }));
    if (r) setDlg(null);
  };
  const decide = async (decision: "approve" | "return" | "forward" | "approve_forward", note?: string, forwardTo?: string) => {
    await writes.current;
    const r = await act(() => post(taskPath(t.id, "/approval"), { decision, note: note || undefined, forward_to: forwardTo, version: t.version }), (e) => {
      const m = missingFromError(e);
      if (!m) return false;
      setSlipFlag(new Set(m.fields.map((x) => x.id)));
      setDlg(null);
      notify.error(`Phiếu duyệt còn ${m.fields.length} trường bắt buộc: ${m.fields.map((x) => x.name).join(", ")}.`);
      document.querySelector("[data-testid=approval-block]")?.scrollIntoView({ block: "center" });
      return true;
    });
    if (r) { setDlg(null); setSlipFlag(new Set()); }
  };
  const resultFlag = flag && flag.taskId === t.id ? flag.ids : undefined;

  const tabs = (
    <div role="tablist" aria-label="Chi tiết việc" className="flex gap-4 border-b border-border-soft px-5">
      {(["detail", "history"] as const).map((k) => (
        <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 py-2.5 text-[13px] ${tab === k ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground"}`}>{k === "detail" ? "Chi tiết" : "Lịch sử"}</button>
      ))}
    </div>
  );
  const late = open && isOverdue(t);
  const head = (
    <div className="flex items-center gap-2" data-testid="task-head">
      <TickButton task={t} mine={t.assignee_id === me} onTick={() => void writes.current.then(() => tick(t))} />
      {t.due_date && <span className={`inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-lg px-2.5 text-xs font-medium tabular-nums ${late ? "bg-bad-bg text-bad" : "bg-primary-soft text-primary"}`}>{dueText(t.due_date, t.due_at, today)}</span>}
      <span className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-muted px-2.5 text-xs text-foreground"><Flag size={12} aria-hidden className="shrink-0 text-muted-foreground" /><span className="truncate">{priorityShown ? PRIORITY_LABEL[priorityShown] : "Ưu tiên"}</span></span>
      <span className="flex-1" />
      <TaskFocus compact taskId={t.id} open={open} focus={t.focus} onSticky={docked ? undefined : onClose} />
      {menu}
      {docked && <Button variant="ghost" onClick={onClose} aria-label="Đóng" className="shrink-0 !px-2"><X size={18} aria-hidden /></Button>}
    </div>
  );

  return (
    <PanelFrame docked={docked} phone={phone} title={t.name} onClose={onClose} head={docked || phone ? head : undefined} tabs={tabs} foot={tab === "detail" ? <div ref={setComposer} data-testid="comment-slot" /> : undefined} pinned={open && (t.assignee_id === me || phone) ? (
      <div className="flex gap-2 border-t border-border-soft px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:hidden">
        <Button variant="secondary" className="!h-12 flex-1 text-[15px]" data-testid="task-focus-pinned" onClick={() => void focusActions.start({ kind: lastKind(), task_id: t.id })}>Focus</Button>
        {t.assignee_id === me && t.status !== "review" && <Button className="!h-12 flex-[2] text-[15px]" onClick={() => void writes.current.then(() => tick(t))} data-testid="task-done-pinned"><Check size={18} aria-hidden />{t.kind === "meeting" ? "Báo đã họp" : "Báo xong"}</Button>}
      </div>
    ) : undefined}>
      {tab === "history" ? (
        history.isLoading ? <Skeleton className="h-24 w-full" /> : <HistoryList items={history.data?.items ?? []} />
      ) : (
        <div className="flex flex-col gap-4" data-testid="task-panel">
          {!docked && !phone && head}
          <div className="flex items-start gap-2">
            <Input defaultValue={t.name} key={`${t.id}-${t.version}`} aria-label="Tên việc" readOnly={!ownEdit} maxLength={200} className="!h-auto !min-h-0 min-w-0 flex-1 !border-transparent !bg-transparent !px-0 !py-0 text-[17px] font-semibold leading-snug" onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== t.name) void upd({ name: v }); else e.target.value = t.name; }} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
            {t.kind === "meeting" && <Badge tone="ai" className="mt-0.5 shrink-0 border-transparent px-2 text-[11px]">Họp</Badge>}
          </div>
          {(t.is_private || t.cancel_reason || t.parent_id) && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {t.is_private && <Badge><Lock size={11} className="mr-1" aria-hidden />Riêng tư</Badge>}
              {t.cancel_reason && <span className="text-muted-foreground">Lý do huỷ: {t.cancel_reason}</span>}
              {t.parent_id && <Button variant="ghost" className="!min-h-8 text-xs" onClick={() => onOpenTask(t.parent_id!)}>Việc con của một việc khác: mở việc cha</Button>}
            </div>
          )}
          {gcalOk && <GcalBlock key={t.id} taskId={t.id} />}

          {t.status === "review" && (
            <section className="flex flex-col gap-2.5 rounded-xl border border-warn-border bg-warn-bg p-3 text-[13px]" aria-label="Duyệt" data-testid="approval-block">
              <p className="flex items-center gap-2"><span className="rounded-full bg-warn-bg px-2 py-px text-[11px] font-semibold text-warn ring-1 ring-warn-border">{info.can_decide ? "Chờ bạn duyệt" : "Chờ duyệt"}</span><span className="text-xs text-muted-foreground">Đang chờ duyệt{approverName ? <>: <strong className="font-medium text-foreground">{approverName}</strong></> : ""}{info.steps.length > 0 ? ` · Lượt ${info.steps[info.steps.length - 1]!.round}` : ""}</span></p>
              {info.next_approvers.length > 0 && <NextApprovers people={info.next_approvers} label="Tiếp theo" />}
              {info.steps.length > 0 && <ApprovalChain steps={info.steps} names={(id) => (id ? people.get(id)?.full_name : undefined)} />}
              {slipVisible(t.fields) && (
                <div className="flex flex-col gap-2 rounded-[10px] bg-card p-3" data-testid="review-slip">
                  <h3 className="text-sm font-semibold">Phiếu duyệt</h3>
                  <RegionFields taskId={t.id} fields={t.fields} region="review" flag={slipFlag} track={track} rowId={rowId} />
                </div>
              )}
              {(info.can_decide || (ownEdit && t.assignee_id !== me)) && (
                <div className="flex flex-wrap items-center gap-2">
                  {info.can_decide && (
                    <>
                      <Button className="min-w-24 flex-1" onClick={() => void decide("approve")}>Duyệt</Button>
                      <Button variant="secondary" onClick={() => setDlg("return")}>Trả lại</Button>
                      <Menu align="start" trigger={<Button variant="secondary">Chuyển tiếp <ChevronDown size={13} aria-hidden /></Button>}>
                        <MenuItem onSelect={() => setDlg("forward")}>Chuyển tiếp</MenuItem>
                        <MenuItem onSelect={() => setDlg("approve_forward")}>Duyệt và chuyển tiếp</MenuItem>
                      </Menu>
                    </>
                  )}
                  {ownEdit && t.assignee_id !== me && <Button variant={info.can_decide ? "ghost" : "secondary"} data-testid="reassign-approver" onClick={() => setDlg("reassign")}>Đổi người duyệt</Button>}
                </div>
              )}
            </section>
          )}
          {t.status !== "review" && slipVisible(t.fields) && (
            <section aria-label="Phiếu duyệt" className="flex flex-col gap-2" data-testid="review-slip">
              <h3 className="text-sm font-semibold">Phiếu duyệt</h3>
              <RegionFields taskId={t.id} fields={t.fields} region="review" rowId={rowId} />
            </section>
          )}
          {t.status !== "review" && info.steps.length > 0 && <ApprovalChain steps={info.steps} names={(id) => (id ? people.get(id)?.full_name : undefined)} />}

          {t.due_request && (
            <section className="rounded-xl border border-info-border bg-info-bg p-3 text-sm" aria-label="Xin dời hạn" data-testid="due-request">
              <p className="flex items-center gap-2"><span className="rounded-full bg-card px-2 py-px text-[11px] font-semibold text-info">Xin dời hạn</span><span className="text-xs text-muted-foreground">{people.get(t.due_request.requested_by)?.full_name ?? "Người nhận"} xin dời</span></p>
              <p className="mt-2">Từ <strong>{t.due_request.old_due_date}</strong> sang <strong>{t.due_request.new_due_date}</strong></p>
              <p className="mt-1 text-[13px] text-muted-foreground">Lý do: {t.due_request.reason}</p>
              <div className="mt-2 flex gap-2">
                {t.due_request.requested_by === me ? (
                  <Button variant="secondary" onClick={() => void act(() => del(taskPath(t.id, "/due-requests/open")))}>Rút lại</Button>
                ) : can.cancel ? (
                  <>
                    <Button onClick={() => void act(() => put(taskPath(t.id, "/due-requests/open"), { decision: "accept", version: t.version }))}>Đồng ý</Button>
                    <Button variant="secondary" onClick={() => setDlg("reject")}>Không đồng ý</Button>
                  </>
                ) : null}
              </div>
            </section>
          )}

          <div className="flex flex-col" data-testid="fields">
            <Row label="Trạng thái">
              {open && t.status !== "review" && (can.edit_assignee_fields || ownEdit) ? (
                <Segmented tone="accent" label="Trạng thái" role="radio" value={statusShown} onChange={setStatus} items={[{ value: "todo", label: STATUS_LABEL.todo!, tone: "muted" }, { value: "doing", label: STATUS_LABEL.doing!, tone: "info" }]} />
              ) : (
                <Badge tone={t.status === "done" ? "ok" : t.status === "review" ? "warn" : t.status === "cancelled" || t.status === "wont_do" ? "muted" : "info"} data-testid="status-badge">{STATUS_LABEL[t.status] ?? t.status}</Badge>
              )}
            </Row>
            <Row label="Ưu tiên"><PriorityPicker value={priorityShown} disabled={!(ownEdit || asgEdit)} onChange={setPriority} /></Row>
            <Row label="Người nhận">
              {ownEdit ? (
                <PersonSelect label="Chọn người nhận" meId={me} allowClear trigger={<Button variant="ghost" className="!min-h-8 !-ml-2 !px-2 !text-[13px] !font-normal"><PersonValue plain id={t.assignee_id} name={t.assignee_name} /></Button>} onPick={(p) => void upd({ assignee_id: p ? p.id : null })} />
              ) : <PersonValue id={t.assignee_id} name={t.assignee_name} />}
            </Row>
            <Row label="Người giao">
              {ownEdit ? (
                <PersonSelect label="Chọn người giao" meId={me} trigger={<Button variant="ghost" className="!min-h-8 !-ml-2 !px-2 !text-[13px] !font-normal"><PersonValue plain id={t.assigner_id} name={t.assigner_name} /></Button>} onPick={(p) => p && void upd({ assigner_id: p.id })} />
              ) : <PersonValue id={t.assigner_id} name={t.assigner_name} />}
            </Row>
            <Row label="Hạn" testid="field-due">
              {dueEditable && t.kind !== "meeting" ? (
                <DuePicker label="Hạn" date={t.due_date} time={t.due_at ? vnTime(t.due_at) : null} onApply={(d, tm) => void upd({ due_date: d, due_time: d ? tm : null })} trigger={<Button variant="ghost" className={`${PLAIN} ${open && isOverdue(t) ? "!text-bad" : ""}`}>{t.due_date ? dueText(t.due_date, t.due_at, today) : "Đặt hạn"}</Button>} />
              ) : <span className={open && isOverdue(t) ? "text-bad" : undefined}>{t.due_date ? dueText(t.due_date, t.due_at, today) : "Chưa có"}</span>}
              {t.due_change_count > 0 && <span className="text-xs text-muted-foreground">Đã dời {t.due_change_count} lần</span>}
              {can.request_due && <Button variant="secondary" className="!min-h-8 text-xs" onClick={() => setDlg("due")}>Xin dời hạn</Button>}
            </Row>
            <Row label="Lịch làm"><PlanPicker t={t} disabled={!(ownEdit || asgEdit)} onApply={(a, b) => void upd({ plan_start: a, plan_end: b })} /></Row>
            <Row label="List">
              {listEditable ? (
                <PlainPick label="List" text={listName ?? (t.list_id ? "List hiện tại" : "Chưa chọn (vào Inbox)")} options={[{ value: "", label: "Chưa chọn (vào Inbox)" }, ...(lists.data ?? []).map((l) => ({ value: l.id, label: l.name }))]} onPick={(v) => void upd({ list_id: v || null, section_id: null })} />
              ) : <span>{listName ?? (t.list_id ? "Một list" : t.parent_id ? "Theo việc cha" : "Chưa chọn")}</span>}
            </Row>
            {(t.row_id || rowEditable) && (
              <Row label="Dòng gắn" testid="field-row">
                <RowField tableId={t.row_table_id} rowId={t.row_id} editable={rowEditable} onChange={(r) => void upd({ row_table_id: r ? r.table_id : null, row_id: r ? r.row_id : null })} />
              </Row>
            )}
            {t.kind !== "meeting" && <Row label="Lặp"><RecurrenceEditor task={t} editable={ownEdit && open} /></Row>}
            <Row label="Cần duyệt" testid="field-approval">
              {canPickApproval ? (
                <PlainPick label="Cần duyệt" text={info.own === "required" ? "Cần duyệt" : info.own === "none" ? "Không cần duyệt" : "Theo cấp trên"} options={[{ value: "", label: "Theo cấp trên" }, { value: "required", label: "Cần duyệt" }, { value: "none", label: "Không cần duyệt" }]} onPick={(v) => void act(() => put(taskPath(t.id, "/approval"), { approval: v || null, version: t.version }))} />
              ) : null}
              {info.effective === "none" ? (
                !approvalStated && <span className="text-xs text-muted-foreground">Không cần duyệt</span>
              ) : approverChain ? (
                <NextApprovers people={[{ id: info.first_approver_id, name: people.get(info.first_approver_id)?.full_name ?? null }, ...info.next_approvers]} label={approvalStated ? "Người duyệt" : "Cần duyệt · Người duyệt"} inRow />
              ) : approverId ? (
                <ApproverLine id={approverId} name={people.get(approverId)?.full_name ?? "Một người"} lead={approvalStated ? null : "Cần duyệt ·"} />
              ) : null}
            </Row>
            <Row label="Tag"><TagEditor taskId={t.id} tags={t.tags} editable={open} /></Row>
            <Row label="Người theo dõi" testid="field-watchers">
              {t.watchers.map((w) => (
                <span key={w.user_id} className="inline-flex items-center gap-0.5">
                  <PersonChip person={{ id: w.user_id, full_name: w.full_name ?? "Một người" }} />
                  {open && (ownEdit || w.user_id === me) && <button type="button" aria-label={`Bỏ theo dõi ${w.full_name ?? ""}`} className="grid size-6 place-items-center rounded-full hover:bg-muted" onClick={() => void act(() => del(taskPath(t.id, `/watchers/${w.user_id}`)))}><X size={12} aria-hidden /></button>}
                </span>
              ))}
              {open && can.watch && (
                <Button variant="ghost" className="!min-h-8 text-xs" onClick={() => void act(() => (watching ? del(taskPath(t.id, `/watchers/${me}`)) : post(taskPath(t.id, "/watchers"), { user_id: me })))}>{watching ? <><EyeOff size={13} className="mr-1" aria-hidden />Bỏ theo dõi</> : <><Eye size={13} className="mr-1" aria-hidden />Theo dõi</>}</Button>
              )}
              {open && ownEdit && <PersonSelect label="Thêm người theo dõi" excludeIds={t.watchers.map((w) => w.user_id)} trigger={<Button variant="ghost" className="!min-h-8 text-xs"><Plus size={13} className="mr-1" aria-hidden />Thêm</Button>} onPick={(p) => p && void act(() => post(taskPath(t.id, "/watchers"), { user_id: p.id }))} />}
              {t.watchers.length === 0 && !open && <span className="text-muted-foreground">Chưa có</span>}
            </Row>
            {t.kind !== "meeting" && (
              <Row label="Giờ dự kiến">
                {ownEdit || asgEdit ? (
                  <PlainPick label="Giờ dự kiến" text={t.estimate_min ? estimateText(t.estimate_min) : "Chưa có"} options={[{ value: "", label: "Chưa có" }, ...ESTIMATES.map((m) => ({ value: String(m), label: estimateText(m) }))]} onPick={(v) => void upd({ estimate_min: v ? Number(v) : null })} />
                ) : <span>{t.estimate_min ? estimateText(t.estimate_min) : "Chưa có"}</span>}
                <FocusTotal focus={t.focus} />
              </Row>
            )}
            {t.kind === "meeting" && (
              <>
                <h3 className="pb-0.5 pt-3 text-sm font-semibold">Thông tin họp</h3>
                <Row label="Khách"><InlineText label="Khách" value={t.meeting?.guest ?? ""} key={`g${t.version}`} placeholder="Thêm khách" disabled={!ownEdit} maxLength={200} onCommit={(v) => meetingEdit("guest", v)} /></Row>
                <Row label="Địa điểm"><InlineText label="Địa điểm" value={t.meeting?.place ?? ""} key={`p${t.version}`} placeholder="Thêm địa điểm" disabled={!ownEdit} maxLength={300} onCommit={(v) => meetingEdit("place", v)} /></Row>
                <Row label="Link họp">
                  <span className="flex min-w-0 items-center gap-1">
                    <span className="min-w-0 flex-1"><InlineText label="Link họp" value={t.meeting?.link ?? ""} key={`l${t.version}`} placeholder="Thêm link họp" disabled={!ownEdit} maxLength={500} onCommit={(v) => meetingEdit("link", v)} /></span>
                    {meetUrl(t.meeting?.link) && (
                      <>
                        <a href={meetUrl(t.meeting?.link)!} target="_blank" rel="noopener noreferrer" aria-label="Mở link họp" title="Mở link họp" data-testid="meeting-link-open" className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><ExternalLink size={14} aria-hidden /></a>
                        <button type="button" aria-label="Chép link họp" title="Chép link họp" data-testid="meeting-link-copy" className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                          onClick={() => { void navigator.clipboard?.writeText(meetUrl(t.meeting?.link)!).then(() => notify.ok("Đã chép link"), () => notify.error("Không chép được link")); }}><Copy size={14} aria-hidden /></button>
                      </>
                    )}
                  </span>
                </Row>
              </>
            )}
          </div>

          <section aria-label="Mô tả" className="flex flex-col gap-1.5">
            <RichField taskId={t.id} region="description" label="Mô tả" title="Mô tả" content={t.contents.find((c) => c.region === "description")} editable={ownEdit} attachments={t.attachments} drive={t.drive} />
            <RegionFields taskId={t.id} fields={t.fields} region="description" track={track} rowId={rowId} />
          </section>
          <section aria-label="Kết quả" className="flex flex-col gap-1.5">
            <RichField taskId={t.id} region="result" label="Kết quả" title={t.kind === "meeting" ? "Biên bản" : "Kết quả"} meeting={t.kind === "meeting"} content={t.contents.find((c) => c.region === "result")} editable={open && (ownEdit || asgEdit || watching)} attachments={t.attachments} drive={t.drive} />
            <RegionFields taskId={t.id} fields={t.fields} region="result" flag={resultFlag} track={track} rowId={rowId} />
          </section>

          {!t.parent_id && !(t.kind === "meeting" && t.children.length === 0) && (
            <section aria-label="Việc con" className="flex flex-col gap-1.5" data-testid="children">
              <h3 className="text-sm font-semibold">Việc con {t.children.length > 0 && <span className="font-normal tabular-nums text-muted-foreground">{t.children.filter((c) => c.status === "done").length}/{t.children.length}</span>}</h3>
              {t.children.length > 0 && <ul className="rounded-[10px] border border-border-soft">
                {t.children.map((c) => (
                  <li key={c.id} className="flex items-center gap-1 border-b border-border-soft last:border-b-0" data-testid="child-row">
                    <TickButton task={{ status: c.status, priority: null, name: c.name, kind: "task" }} mine={c.assignee_id === me} onTick={() => void tick({ id: c.id, name: c.name, status: c.status, version: c.version })} />
                    <button type="button" className={`min-h-11 min-w-0 flex-1 truncate py-1 text-left text-sm sm:min-h-9 ${isOpenStatus(c.status) ? "" : "text-muted-foreground line-through"}`} onClick={() => onOpenTask(c.id)}>{c.name}</button>
                    {c.assignee_name && <span className="hidden shrink-0 pr-2 text-xs text-muted-foreground sm:block">{c.assignee_name}</span>}
                    {c.due_date && <span className="shrink-0 pr-2 text-xs tabular-nums text-muted-foreground">{dueText(c.due_date, null, today)}</span>}
                  </li>
                ))}
              </ul>}
              {open && t.kind === "task" && (
                <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const name = newChild.trim(); if (!name) return; void act(() => post(`/workspace/tasks`, { name, parent_id: t.id, assignee_id: t.assignee_id ?? undefined })).then((r) => r && setNewChild("")); }}>
                  <Input value={newChild} onChange={(e) => setNewChild(e.target.value)} placeholder="+ Thêm việc con" aria-label="Thêm việc con" maxLength={200} className="!border-transparent !bg-transparent !px-2 !text-[13px] hover:!bg-muted focus:!border-border focus:!bg-card" />
                  {newChild.trim() && <Button type="submit" variant="secondary">Thêm</Button>}
                </form>
              )}
            </section>
          )}
          <section aria-label="Bình luận" className="flex flex-col gap-1.5" data-testid="task-comments">
            <h3 className="text-sm font-semibold">Bình luận</h3>
            <Comments target={{ type: "task", id: t.id, rowId, isPrivate: t.is_private }} composer={composer} />
          </section>
        </div>
      )}
      {dialog}
      {dlg === "cancel" && <CancelDialog recurring={!!t.recurrence_id} onClose={() => setDlg(null)} onConfirm={cancel} />}
      {(dlg === "forward" || dlg === "approve_forward") && (
        <ForwardDialog kind={dlg} excludeIds={[me, ...(t.assignee_id ? [t.assignee_id] : [])]} onClose={() => setDlg(null)} onConfirm={(p, n) => decide(dlg, n, p.id)} />
      )}
      {dlg === "reassign" && (
        <ForwardDialog kind="reassign" excludeIds={[...(t.assignee_id ? [t.assignee_id] : []), ...(t.current_approver_id ? [t.current_approver_id] : [])]} onClose={() => setDlg(null)} onConfirm={async (p, n) => { const r = await act(() => post(taskPath(t.id, "/approval/reassign"), { approver_id: p.id, note: n || undefined, version: t.version })); if (r) setDlg(null); }} />
      )}
      {dlg === "return" && <ReasonDialog title="Trả lại việc" subtitle="Việc về Đang làm, người nhận được báo" label="Lý do trả lại" required confirmLabel="Trả lại" onClose={() => setDlg(null)} onConfirm={(n) => decide("return", n)} />}
      {dlg === "reject" && <ReasonDialog title="Không đồng ý dời hạn" subtitle="Hạn giữ nguyên, người xin được báo" label="Bình luận" required confirmLabel="Không đồng ý" onClose={() => setDlg(null)} onConfirm={async (n) => { const r = await act(() => put(taskPath(t.id, "/due-requests/open"), { decision: "reject", note: n, version: t.version })); if (r) setDlg(null); }} />}
      {dlg === "due" && <DueRequestDialog current={t.due_date!} onClose={() => setDlg(null)} onSend={async (b) => { const r = await act(() => post(taskPath(t.id, "/due-requests"), b)); if (r) setDlg(null); }} />}
    </PanelFrame>
  );
}

function CancelDialog({ recurring, onClose, onConfirm }: { recurring: boolean; onClose: () => void; onConfirm: (reason: string, recurrence?: "continue" | "stop") => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [rec, setRec] = useState<"continue" | "stop">("continue");
  const [busy, setBusy] = useState(false);
  return (
    <TaskDialog title="Huỷ việc" subtitle="Việc công không xoá được, chỉ huỷ" onClose={onClose} actions={<>
      <Button variant="ghost" onClick={onClose}>Không huỷ</Button>
      <Button variant="danger" loading={busy} disabled={!reason.trim()} onClick={async () => { setBusy(true); try { await onConfirm(reason.trim(), recurring ? rec : undefined); } finally { setBusy(false); } }}>Huỷ việc</Button>
    </>}>
      <label className="flex flex-col gap-1 text-sm"><span className="text-xs font-medium">Lý do huỷ *</span>
        <textarea className="w-full rounded-[9px] border border-border bg-card px-3 py-1.5 text-[16px] sm:text-sm" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoFocus aria-label="Lý do huỷ" />
      </label>
      {recurring && (
        <div role="radiogroup" aria-label="Việc lặp" className="flex flex-col gap-1 text-sm">
          <label className="flex min-h-9 items-center gap-2"><input type="radio" name="rec" checked={rec === "continue"} onChange={() => setRec("continue")} />Vẫn sinh việc lần sau</label>
          <label className="flex min-h-9 items-center gap-2"><input type="radio" name="rec" checked={rec === "stop"} onChange={() => setRec("stop")} />Dừng cả chuỗi lặp</label>
        </div>
      )}
    </TaskDialog>
  );
}

/** "Xin dời hạn" (design 3.6): a new date later than the current deadline and a reason. `initial` fills the date (a drag beyond the deadline). */
export function DueRequestDialog({ current, initial, onClose, onSend }: { current: string; initial?: string; onClose: () => void; onSend: (b: { due_date: string; due_time?: string; reason: string }) => Promise<void> }) {
  const [date, setDate] = useState(initial ?? "");
  const [time, setTime] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <TaskDialog title="Xin dời hạn" subtitle="Gửi người giao duyệt" onClose={onClose} actions={<>
      <Button variant="ghost" onClick={onClose}>Đóng</Button>
      <Button loading={busy} disabled={!date || !reason.trim()} onClick={async () => { setBusy(true); try { await onSend({ due_date: date, due_time: time || undefined, reason: reason.trim() }); } finally { setBusy(false); } }}>Gửi yêu cầu</Button>
    </>}>
      <p className="text-sm text-muted-foreground">Hạn hiện tại: {current}</p>
      <label className="flex flex-col gap-1 text-xs font-medium">Ngày mới *<Input type="date" min={current} value={date} onChange={(e) => setDate(e.target.value)} aria-label="Ngày mới" /></label>
      <label className="flex flex-col gap-1 text-xs font-medium">Giờ (không bắt buộc)<Input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Giờ mới" /></label>
      <label className="flex flex-col gap-1 text-xs font-medium">Lý do *
        <textarea className="w-full rounded-[9px] border border-border bg-card px-3 py-1.5 text-[16px] sm:text-sm" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} aria-label="Lý do xin dời hạn" />
      </label>
    </TaskDialog>
  );
}
