import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Briefcase, CalendarClock, Clock, Flag, Hash, Repeat, Timer, User, X, Plus, List as ListIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Input, Modal, Select } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { post, quickParse, useAct, useMyLists, WS } from "./api";
import { dueText, estimateText, nameWithout, PRIORITY_LABEL, recurrenceText, tagName, vnTime } from "./model";
import { DealChip, dealText } from "./row-bits";
import type { DealCandidate, QuickParse, Task } from "./types";

export interface QuickDefaults {
  /** Who receives the task when no @ is typed. */
  assigneeId?: string | null;
  /** A deadline for a task typed without a date (the Hôm nay screen). */
  dueDate?: string | null;
  listId?: string | null;
  /** The Datahub row the task is stuck to (added from the detail pane of a row). A deal chosen with "$" takes its place. */
  row?: { table_id: string; row_id: string } | null;
}

function Chip({ icon: Icon, children, onDrop, tone, label }: { icon: React.ComponentType<{ size?: number; "aria-hidden"?: boolean }>; children: React.ReactNode; onDrop?: () => void; tone?: "warn"; label: string }) {
  return (
    <span data-testid="quick-chip" className={cn("inline-flex min-h-7 items-center gap-1 rounded-full border px-2 text-xs", tone === "warn" ? "border-warn-border bg-warn-bg text-warn" : "border-primary-border bg-primary-soft text-primary")}>
      <Icon size={12} aria-hidden />
      {children}
      {onDrop && <button type="button" onClick={onDrop} aria-label={`Bỏ nhận diện: ${label}`} className="-mr-1 grid size-6 place-items-center rounded-full hover:bg-card"><X size={12} aria-hidden /></button>}
    </span>
  );
}

/**
 * One line to add a task (design 9.3). The server reads the line (`workspace.quick.parse`: dates, times, priority, tags, receiver, list) and
 * this shows what it understood as chips; a chip can be dropped (its text then stays in the name). Enter creates the task.
 * No list chosen = the task goes to the Inbox.
 */
export function QuickAdd({ defaults = {}, autoFocus, onCreated, placeholder = "Thêm việc: Gửi báo giá mai 15h !cao #demo @linh" }: { defaults?: QuickDefaults; autoFocus?: boolean; onCreated?: (t: Task) => void; placeholder?: string }) {
  const qc = useQueryClient();
  const act = useAct();
  const lists = useMyLists();
  const [text, setText] = useState("");
  const [debounced, setDebounced] = useState("");
  const [dropped, setDropped] = useState<Set<string>>(new Set());
  const [assigneePick, setAssigneePick] = useState<{ id: string; full_name: string } | null>(null);
  const [listPick, setListPick] = useState<string | null>(null);
  const [dealPick, setDealPick] = useState<DealCandidate | null>(null);
  const [meeting, setMeeting] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(text), 250);
    return () => clearTimeout(t);
  }, [text]);
  const parse = useQuery({ queryKey: [WS, "quick-parse", debounced], enabled: debounced.trim().length > 0, queryFn: () => quickParse(debounced), staleTime: 60_000, placeholderData: (p) => p });
  // The preview belongs to the text it was made from; while a newer text is waiting the old chips stay (no flicker) but Enter re-parses.
  const p: QuickParse | undefined = text.trim() ? parse.data : undefined;
  const drop = (...kinds: string[]) => setDropped((s) => new Set([...s, ...kinds]));
  const reset = () => { setText(""); setDebounced(""); setDropped(new Set()); setAssigneePick(null); setListPick(null); setDealPick(null); setMeeting(false); };

  const submit = async () => {
    const raw = text.trim();
    if (!raw || busy) return;
    setBusy(true);
    try {
      const cur = debounced === text ? p : await quickParse(text);
      if (!cur) return;
      const name = dropped.size ? nameWithout(cur.text, cur.tokens, dropped) : cur.name;
      if (!name) { notify.error("Việc cần có tên."); return; }
      const noDue = dropped.has("date");
      const dealAsked = cur.deal_query !== null && !dropped.has("deal");
      if (dealAsked && !dealPick) { notify.error("Chọn deal sau $, hoặc bỏ nhận diện $."); return; }
      const body: Record<string, unknown> = { name };
      const assignee = dropped.has("assignee") ? null : (assigneePick ?? cur.assignee);
      body.assignee_id = assignee ? assignee.id : cur.assignee_query !== null && !dropped.has("assignee") ? null : (defaults.assigneeId ?? null);
      const list = listPick ?? (cur.list_query !== null && !dropped.has("list") ? null : (defaults.listId ?? null));
      if (list) body.list_id = list;
      const row = dealAsked && dealPick ? { table_id: dealPick.table_id, row_id: dealPick.row_id } : (defaults.row ?? null);
      if (row) { body.row_table_id = row.table_id; body.row_id = row.row_id; }
      if (cur.priority && !dropped.has("priority")) body.priority = cur.priority;
      if (cur.estimate_min && !dropped.has("estimate")) body.estimate_min = cur.estimate_min;
      let planStart = cur.plan_start && !dropped.has("range") ? cur.plan_start : null;
      const planEnd = cur.plan_end && !dropped.has("range") ? cur.plan_end : null;
      let dueDate = noDue ? null : cur.due_date;
      const dueTime = noDue ? null : cur.due_time;
      if (!cur.due_date && !noDue && defaults.dueDate && !meeting) dueDate = defaults.dueDate;
      if (meeting) {
        if (!planStart && dueDate && dueTime) planStart = `${dueDate}T${dueTime}:00+07:00`;
        if (!planStart) { notify.error("Họp cần giờ bắt đầu, ví dụ 15h-17h."); return; }
        body.kind = "meeting";
        body.plan_start = planStart;
        if (planEnd) body.plan_end = planEnd;
      } else {
        if (dueDate) body.due_date = dueDate;
        if (dueDate && dueTime) body.due_time = dueTime;
        if (planStart) body.plan_start = planStart;
        if (planEnd) body.plan_end = planEnd;
        if (cur.recurrence && !dropped.has("recurrence") && dueDate) body.recurrence = cur.recurrence;
      }
      const tagIds: string[] = [];
      for (const t of cur.resolved_tags) {
        if (dropped.has("tag") || dropped.has(`tag:${t.name.toLowerCase()}`)) continue;
        if (t.tag_id) tagIds.push(t.tag_id);
        else tagIds.push((await post<{ id: string }>("/workspace/tags/ensure", { path: t.name, scope: "personal" })).id);
      }
      if (tagIds.length) body.tag_ids = tagIds;
      const made = await act(() => post<Task>("/workspace/tasks", body));
      if (made) {
        notify.ok("Đã thêm việc.");
        reset();
        onCreated?.(made);
        void qc.invalidateQueries({ queryKey: [WS] });
        input.current?.focus();
      }
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Không thêm được việc.");
    } finally {
      setBusy(false);
    }
  };

  const showDue = p && p.due_date && !dropped.has("date");
  const showRange = p && p.plan_start && !dropped.has("range");
  const listOpts = p && p.list_query !== null && !dropped.has("list") ? (p.list_candidates.length ? p.list_candidates : (lists.data ?? []).map((l) => ({ id: l.id, name: l.name, kind: l.kind }))) : null;
  const chips = p && (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="quick-preview" aria-label="Phần đã nhận diện">
      {showDue && <Chip icon={CalendarClock} label="hạn" onDrop={() => drop("date", "time")}>{dueText(p.due_date, null, p.today)}{p.due_time ? ` ${p.due_time}` : ""}</Chip>}
      {showRange && <Chip icon={Clock} label="lịch làm" onDrop={() => drop("range")}>{vnTime(p.plan_start!)}{p.plan_end ? `–${vnTime(p.plan_end)}` : ""}</Chip>}
      {p.estimate_min && !dropped.has("estimate") && <Chip icon={Timer} label="giờ ước lượng" onDrop={() => drop("estimate")}>{estimateText(p.estimate_min)}</Chip>}
      {p.priority && !dropped.has("priority") && <Chip icon={Flag} label="ưu tiên" onDrop={() => drop("priority")}>{PRIORITY_LABEL[p.priority]}</Chip>}
      {p.recurrence && !dropped.has("recurrence") && <Chip icon={Repeat} label="lặp" onDrop={() => drop("recurrence")}>{recurrenceText(p.recurrence.rule)}</Chip>}
      {!dropped.has("tag") && p.resolved_tags.filter((t) => !dropped.has(`tag:${t.name.toLowerCase()}`)).map((t) => <Chip key={t.name} icon={Hash} label={t.name} onDrop={() => drop(`tag:${tagName(t.name)}`)}>{t.name}{t.tag_id ? "" : " (tag riêng mới)"}</Chip>)}
      {p.assignee_query !== null && !dropped.has("assignee") && (
        assigneePick || p.assignee ? <Chip icon={User} label="người nhận" onDrop={() => drop("assignee")}>{(assigneePick ?? p.assignee)!.full_name}</Chip>
        : p.assignee_candidates.length > 0 ? (
          <span className="inline-flex items-center gap-1"><User size={12} aria-hidden className="text-primary" />
            <Select aria-label="Chọn người nhận" value="" onChange={(e) => { const c = p.assignee_candidates.find((x) => x.id === e.target.value); if (c) setAssigneePick(c); }}>
              <option value="">Chọn @{p.assignee_query}</option>
              {p.assignee_candidates.map((c) => <option key={c.id} value={c.id}>{c.full_name}</option>)}
            </Select>
          </span>
        ) : <Chip icon={User} tone="warn" label="người nhận" onDrop={() => drop("assignee")}>Không thấy @{p.assignee_query}</Chip>
      )}
      {listOpts && (
        <span className="inline-flex items-center gap-1"><ListIcon size={12} aria-hidden className="text-primary" />
          <Select aria-label="Chọn list" value={listPick ?? ""} onChange={(e) => setListPick(e.target.value || null)}>
            <option value="">{p.list_query ? `List ~${p.list_query}` : "Chọn list (trống: vào Inbox)"}</option>
            {listOpts.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select>
          <button type="button" aria-label="Bỏ nhận diện: list" onClick={() => { drop("list"); setListPick(null); }} className="grid size-6 place-items-center rounded-full hover:bg-muted"><X size={12} aria-hidden /></button>
        </span>
      )}
      {p.deal_query !== null && !dropped.has("deal") && (
        dealPick ? <DealChip name={dealText(dealPick)} onDrop={() => setDealPick(null)} />
        : p.deal_candidates.length > 0 ? (
          <span className="inline-flex items-center gap-1"><Briefcase size={12} aria-hidden className="text-primary" />
            <Select aria-label="Chọn deal" data-testid="quick-deal-select" value="" onChange={(e) => { const c = p.deal_candidates.find((x) => x.row_id === e.target.value); if (c) setDealPick(c); }}>
              <option value="">Chọn deal ${p.deal_query}</option>
              {p.deal_candidates.map((d) => <option key={d.row_id} value={d.row_id}>{dealText(d)}</option>)}
            </Select>
            <button type="button" aria-label="Bỏ nhận diện: deal" onClick={() => drop("deal")} className="grid size-6 place-items-center rounded-full hover:bg-muted"><X size={12} aria-hidden /></button>
          </span>
        ) : <Chip icon={Briefcase} tone="warn" label="deal" onDrop={() => drop("deal")}>{p.deal_query ? `Không thấy deal "${p.deal_query}"` : "Gõ tên deal sau $"}</Chip>
      )}
    </div>
  );

  return (
    <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void submit(); }} data-testid="quick-add">
      <div className="flex items-center gap-2">
        <Input ref={input} value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label="Thêm việc" autoFocus={autoFocus} maxLength={1000} />
        <Button type="button" variant={meeting ? "primary" : "secondary"} aria-pressed={meeting} title="Đặt thành buổi họp (cần giờ bắt đầu)" onClick={() => setMeeting((m) => !m)} className="shrink-0">Họp</Button>
        <Button type="submit" loading={busy} disabled={!text.trim()} className="shrink-0" aria-label="Thêm"><Plus size={16} aria-hidden /><span className="hidden sm:inline">Thêm</span></Button>
      </div>
      {chips}
    </form>
  );
}

/** The same line in a box: the "+" of the phone and the key N. */
export function QuickAddModal({ open, onClose, defaults }: { open: boolean; onClose: () => void; defaults?: QuickDefaults }) {
  if (!open) return null;
  return (
    <Modal title="Thêm việc" open onClose={onClose}>
      <QuickAdd autoFocus defaults={defaults} onCreated={onClose} />
    </Modal>
  );
}
