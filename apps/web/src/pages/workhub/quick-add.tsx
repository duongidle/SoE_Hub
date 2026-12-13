import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Briefcase, CalendarClock, Clock, Flag, Hash, Plus, Repeat, Timer, User, X, List as ListIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Input, Modal, Select, Textarea } from "@/components/ui/form";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { Popover } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { notify } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { post, put, quickParse, taskPath, useAct, useMyLists, useTags, WS } from "./api";
import { DuePicker, PersonSelect } from "./fields";
import { dueText, estimateText, nameWithout, PRIORITY_LABEL, recurrenceText, tagName, vnTime } from "./model";
import { DealChip, DealSearch, dealText } from "./row-bits";
import { DialogHead } from "./choice-chip";
import type { DealCandidate, QuickParse, QuickToken, RecurrenceRule, Task } from "./types";
import { apiList, qs } from "@/lib/api";

export interface QuickDefaults {
  /** Who receives the task when no @ is typed. */
  assigneeId?: string | null;
  /** A deadline for a task typed without a date (the Hôm nay screen). */
  dueDate?: string | null;
  listId?: string | null;
  /** The Datahub row the task is stuck to (added from the detail pane of a row). A deal chosen with "$" takes its place. */
  row?: { table_id: string; row_id: string } | null;
}

const TOKEN_TONE: Record<QuickToken["kind"], string> = { date: "bg-primary-soft", time: "bg-primary-soft", range: "bg-primary-soft", estimate: "bg-primary-soft", recurrence: "bg-primary-soft", priority: "bg-bad-bg", assignee: "bg-ok-bg", list: "bg-info-bg", deal: "bg-info-bg", tag: "bg-warn-bg" };

/** The text box: a mirror under it paints the words the server recognised (date, priority, @, ~, $, #) while the person types. */
function MarkedInput({ value, tokens, inputRef, bare, ...rest }: { value: string; tokens: QuickToken[]; inputRef: React.Ref<HTMLInputElement>; /** No box of its own: it sits in the bar of the screen (40px, grey, one line). */ bare?: boolean } & Omit<React.ComponentProps<"input">, "value" | "ref">) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const t of [...tokens].sort((a, b) => a.start - b.start)) {
    if (t.start < at || t.end > value.length) continue;
    parts.push(<span key={`t${at}`}>{value.slice(at, t.start)}</span>, <mark key={t.start} className={cn("rounded-[4px] text-transparent", TOKEN_TONE[t.kind])}>{value.slice(t.start, t.end)}</mark>);
    at = t.end;
  }
  parts.push(<span key="rest">{value.slice(at)}</span>);
  return (
    <div className={cn("relative min-w-0 flex-1", bare && "h-full")}>
      <div aria-hidden className={cn("pointer-events-none absolute inset-0 overflow-hidden whitespace-pre text-[13px] leading-[22px] text-transparent", bare ? "flex items-center" : "rounded-[11px] border border-transparent px-3 py-[7px]")} data-testid="quick-mirror"><span>{parts}</span></div>
      <Input ref={inputRef} value={value} {...rest} className={cn("relative !bg-transparent text-[13px] leading-[22px]", bare && "!h-full !min-h-0 !border-0 !p-0 !shadow-none !ring-0 focus:!ring-0")} />
    </div>
  );
}

/** One of the buttons under the name of the add box: filled when it has a value, dashed when empty. */
function Slot({ icon: Icon, label, value, ...rest }: { icon: React.ComponentType<{ size?: number; "aria-hidden"?: boolean }>; label: string; value?: string | null } & Omit<React.ComponentProps<"button">, "value">) {
  return (
    <button type="button" aria-label={value ? `${label}: ${value}` : label} {...rest} className={cn("inline-flex h-7 max-w-[11rem] items-center gap-1 rounded-full border px-2.5 text-xs", value ? "border-border bg-card text-foreground" : "border-dashed border-border text-muted-foreground hover:border-primary-border hover:text-foreground")}>
      <Icon size={12} aria-hidden /><span className="truncate">{value || label}</span>
    </button>
  );
}

const REPEATS: { label: string; rule: RecurrenceRule }[] = [
  { label: "Hằng ngày", rule: { freq: "day", interval: 1 } },
  { label: "Các ngày làm việc", rule: { freq: "weekday", interval: 1 } },
  { label: "Hằng tuần", rule: { freq: "week", interval: 1 } },
  { label: "Hằng tháng", rule: { freq: "month", interval: 1, month_mode: "day" } },
];
const ESTIMATE_CHOICES = [15, 30, 45, 60, 90, 120, 180, 240, 480];

/** What the person chose by hand in the add box; it wins over what was typed. `undefined` = nothing chosen. */
interface Manual {
  due?: { date: string; time: string | null };
  priority?: "high" | "medium" | "low" | null;
  estimate?: number | null;
  recurrence?: RecurrenceRule | null;
  tagIds?: string[];
  planStart?: string;
  planEnd?: string;
  approval?: "required" | "none";
  watchers?: { id: string; full_name: string }[];
  parent?: { id: string; name: string } | null;
  description?: string;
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
export function QuickAdd({ defaults = {}, autoFocus, onCreated, extended, onCancel, placeholder = "Thêm việc: Gửi báo giá mai 15h !cao #demo @linh" }: { defaults?: QuickDefaults; autoFocus?: boolean; onCreated?: (t: Task) => void; placeholder?: string; /** The box of the dialog: buttons for every part, the lower part (Lịch làm, Cần duyệt, Người theo dõi, Việc cha, Mô tả) and a Việc / Họp switch. */ extended?: boolean; onCancel?: () => void }) {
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
  const [manual, setManual] = useState<Manual>({});
  const [busy, setBusy] = useState(false);
  const tagsQ = useTags("", !!extended);
  const patchManual = (m: Manual) => setManual((c) => ({ ...c, ...m }));
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(text), 250);
    return () => clearTimeout(t);
  }, [text]);
  const parse = useQuery({ queryKey: [WS, "quick-parse", debounced], enabled: debounced.trim().length > 0, queryFn: () => quickParse(debounced), staleTime: 60_000, placeholderData: (p) => p });
  // The preview belongs to the text it was made from; while a newer text is waiting the old chips stay (no flicker) but Enter re-parses.
  const p: QuickParse | undefined = text.trim() ? parse.data : undefined;
  const drop = (...kinds: string[]) => setDropped((s) => new Set([...s, ...kinds]));
  const reset = () => { setText(""); setDebounced(""); setDropped(new Set()); setAssigneePick(null); setListPick(null); setDealPick(null); setMeeting(false); setManual({}); };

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
      const row = dealPick ? { table_id: dealPick.table_id, row_id: dealPick.row_id } : (defaults.row ?? null);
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
      if (manual.due && !meeting) { body.due_date = manual.due.date; if (manual.due.time) body.due_time = manual.due.time; else delete body.due_time; dueDate = manual.due.date; }
      if (manual.priority !== undefined) { if (manual.priority) body.priority = manual.priority; else delete body.priority; }
      if (manual.estimate !== undefined) { if (manual.estimate) body.estimate_min = manual.estimate; else delete body.estimate_min; }
      if (manual.planStart && !meeting) { body.plan_start = manual.planStart; if (manual.planEnd) body.plan_end = manual.planEnd; }
      if (manual.recurrence !== undefined && !meeting) { if (manual.recurrence && body.due_date) body.recurrence = { rule: manual.recurrence, anchor: "due" }; else delete body.recurrence; }
      if (manual.approval) body.approval = manual.approval;
      if (manual.watchers?.length) body.watcher_ids = manual.watchers.map((w) => w.id);
      if (manual.parent) { body.parent_id = manual.parent.id; delete body.list_id; }
      const tagIds: string[] = [...(manual.tagIds ?? [])];
      for (const t of cur.resolved_tags) {
        if (dropped.has("tag") || dropped.has(`tag:${t.name.toLowerCase()}`)) continue;
        if (t.tag_id) tagIds.push(t.tag_id);
        else tagIds.push((await post<{ id: string }>("/workspace/tags/ensure", { path: t.name, scope: "personal" })).id);
      }
      if (tagIds.length) body.tag_ids = tagIds;
      const made = await act(() => post<Task>("/workspace/tasks", body));
      if (made) {
        const desc = manual.description?.trim();
        if (desc) {
          const json = { type: "doc", content: desc.split(/\n+/).map((l) => ({ type: "paragraph", content: [{ type: "text", text: l }] })) };
          try { await put(taskPath(made.id, "/content/description"), { text: desc, json, version: 0 }); } catch { notify.error("Việc đã tạo nhưng chưa lưu được mô tả."); }
        }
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

  const today = p?.today ?? "";
  const marks = p && text === debounced && p.text === text.normalize("NFC") ? p.tokens : [];
  const field = (
    <MarkedInput bare={!extended} inputRef={input} value={text} tokens={marks} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label="Thêm việc" autoFocus={autoFocus} maxLength={1000} />
  );

  if (!extended) {
    return (
      <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void submit(); }} data-testid="quick-add">
        <div className="flex h-10 items-center gap-2.5 rounded-[10px] border border-transparent bg-muted px-3 focus-within:border-primary focus-within:shadow-[0_0_0_3px_var(--primary-soft)]">
          <Plus size={18} aria-hidden className="shrink-0 text-primary" />
          {field}
          {!text && <span className="hidden shrink-0 whitespace-nowrap text-[11px] text-muted-foreground sm:inline">~ list · @ người · $ deal</span>}
          <button type="button" aria-pressed={meeting} title="Đặt thành buổi họp (cần giờ bắt đầu)" onClick={() => setMeeting((m) => !m)} className={cn("h-6 shrink-0 rounded-md px-2 text-[11px] font-medium", meeting ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-card")}>Họp</button>
          {text.trim() && <Button type="submit" loading={busy} className="!h-7 !min-h-7 shrink-0 !px-3 text-xs" aria-label="Thêm">Thêm</Button>}
        </div>
        {chips}
      </form>
    );
  }

  const dueEff = manual.due ?? (p && p.due_date && !dropped.has("date") ? { date: p.due_date, time: p.due_time } : null);
  const priEff = manual.priority !== undefined ? manual.priority : (p?.priority && !dropped.has("priority") ? p.priority : null);
  const estEff = manual.estimate !== undefined ? manual.estimate : (p?.estimate_min && !dropped.has("estimate") ? p.estimate_min : null);
  const recEff = manual.recurrence !== undefined ? manual.recurrence : (p?.recurrence && !dropped.has("recurrence") ? p.recurrence.rule : null);
  const assEff = assigneePick ?? (p && !dropped.has("assignee") ? p.assignee : null);
  const listEff = listPick ?? (p?.list_candidates.length === 1 && p.list_query !== null && !dropped.has("list") ? p.list_candidates[0]!.id : null) ?? defaults.listId ?? null;
  const listName = (lists.data ?? []).find((l) => l.id === listEff)?.name;
  const typedTags = p && !dropped.has("tag") ? p.resolved_tags.filter((t) => !dropped.has(`tag:${t.name.toLowerCase()}`)).map((t) => t.name) : [];
  const manualTags = (tagsQ.data ?? []).filter((t) => (manual.tagIds ?? []).includes(t.id));
  const tagText = [...typedTags, ...manualTags.map((t) => "#" + t.path)].join(" ");
  const dropKinds = (...k: string[]) => drop(...k);
  const hasList = !!listEff || !!manual.parent || !!defaults.listId;
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit(); }} data-testid="quick-add">
      {field}
      <div className="flex flex-wrap items-center gap-1.5" data-testid="quick-slots">
        <DuePicker label="Hạn" date={dueEff?.date ?? null} time={dueEff?.time ?? null}
          onApply={(d, t) => { if (d) { patchManual({ due: { date: d, time: t } }); setDropped((s) => { const n = new Set(s); n.delete("date"); n.delete("time"); return n; }); } else { setManual((c) => ({ ...c, due: undefined })); dropKinds("date", "time"); } }}
          trigger={<Slot icon={CalendarClock} label="Hạn" value={dueEff ? `${dueText(dueEff.date, null, today || dueEff.date)}${dueEff.time ? " " + dueEff.time : ""}` : null} />} />
        <Menu align="start" trigger={<Slot icon={Flag} label="Ưu tiên" value={priEff ? PRIORITY_LABEL[priEff] : null} />}>
          {(["high", "medium", "low"] as const).map((v) => <MenuItem key={v} onSelect={() => patchManual({ priority: v })}>{PRIORITY_LABEL[v]}</MenuItem>)}
          <MenuItem onSelect={() => patchManual({ priority: null })}>Bỏ ưu tiên</MenuItem>
        </Menu>
        <PersonSelect label="Chọn người nhận" allowClear onPick={(x) => { if (x) { setAssigneePick(x as { id: string; full_name: string }); setDropped((s) => { const n = new Set(s); n.delete("assignee"); return n; }); } else { setAssigneePick(null); drop("assignee"); } }}
          trigger={<Slot icon={User} label="Người nhận" value={assEff?.full_name ?? null} />} />
        <Popover label="Chọn deal" width="w-[20rem]" modal trigger={<Slot icon={Briefcase} label="Deal" value={dealPick ? dealText(dealPick) : null} />}>
          <div className="flex flex-col gap-2">
            <DealSearch autoFocus onPick={(d) => setDealPick(d)} />
            {dealPick && <Button variant="ghost" onClick={() => setDealPick(null)}>Bỏ deal</Button>}
          </div>
        </Popover>
        <Menu align="start" trigger={<Slot icon={ListIcon} label="List" value={listName ?? null} />}>
          {(lists.data ?? []).filter((l) => l.status === "active" || l.status === "paused").map((l) => <MenuItem key={l.id} onSelect={() => { setListPick(l.id); setDropped((s) => { const n = new Set(s); n.delete("list"); return n; }); }}>{l.name}</MenuItem>)}
          {listPick && <MenuItem onSelect={() => setListPick(null)}>Bỏ list</MenuItem>}
        </Menu>
        <Popover label="Chọn tag" width="w-[16rem]" modal trigger={<Slot icon={Hash} label="Tag" value={tagText || null} />}>
          <ul className="contain-scroll-y flex max-h-60 flex-col overflow-y-auto">
            {(tagsQ.data ?? []).length === 0 && <li className="px-2 py-1 text-sm text-muted-foreground">Chưa có tag nào.</li>}
            {(tagsQ.data ?? []).map((t) => (
              <li key={t.id}><label className="flex min-h-9 items-center gap-2 rounded-lg px-2 text-sm hover:bg-muted"><input type="checkbox" className="size-4" checked={(manual.tagIds ?? []).includes(t.id)} onChange={(e) => patchManual({ tagIds: e.target.checked ? [...(manual.tagIds ?? []), t.id] : (manual.tagIds ?? []).filter((x) => x !== t.id) })} />#{t.path}</label></li>
            ))}
          </ul>
        </Popover>
        <Menu align="start" trigger={<Slot icon={Repeat} label="Lặp" value={recEff ? recurrenceText(recEff) : null} />}>
          {REPEATS.map((r) => <MenuItem key={r.label} onSelect={() => patchManual({ recurrence: r.rule })}>{r.label}</MenuItem>)}
          <MenuItem onSelect={() => patchManual({ recurrence: null })}>Không lặp</MenuItem>
        </Menu>
        <Menu align="start" trigger={<Slot icon={Timer} label="Giờ ước" value={estEff ? estimateText(estEff) : null} />}>
          {ESTIMATE_CHOICES.map((m) => <MenuItem key={m} onSelect={() => patchManual({ estimate: m })}>{estimateText(m)}</MenuItem>)}
          <MenuItem onSelect={() => patchManual({ estimate: null })}>Chưa ước</MenuItem>
        </Menu>
      </div>
      {chips}
      <div className="grid grid-cols-1 gap-3 border-t border-border-soft pt-3 text-[13px] sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-xs font-medium">Lịch làm</span>
          <span className="flex flex-wrap items-center gap-2">
            <Input type="datetime-local" aria-label="Bắt đầu" className="!w-auto" value={manual.planStart ?? ""} onChange={(e) => patchManual({ planStart: e.target.value ? `${e.target.value}:00+07:00` : undefined })} />
            <Input type="datetime-local" aria-label="Kết thúc" className="!w-auto" disabled={!manual.planStart} value={manual.planEnd ?? ""} onChange={(e) => patchManual({ planEnd: e.target.value ? `${e.target.value}:00+07:00` : undefined })} />
          </span>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-xs font-medium">Cần duyệt</span>
          <Select aria-label="Cần duyệt" value={manual.approval ?? ""} onChange={(e) => setManual((c) => ({ ...c, approval: (e.target.value || undefined) as Manual["approval"] }))}>
            <option value="">Theo cấp trên</option><option value="required">Cần duyệt</option><option value="none">Không cần duyệt</option>
          </Select>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-xs font-medium">Người theo dõi</span>
          <span className="flex flex-wrap items-center gap-1.5">
            {(manual.watchers ?? []).map((w) => <span key={w.id} className="inline-flex h-7 items-center gap-1 rounded-full border border-border px-2.5 text-xs">{w.full_name}<button type="button" aria-label={`Bỏ ${w.full_name}`} className="grid size-5 place-items-center rounded-full hover:bg-muted" onClick={() => patchManual({ watchers: (manual.watchers ?? []).filter((x) => x.id !== w.id) })}><X size={11} aria-hidden /></button></span>)}
            <PersonSelect label="Thêm người theo dõi" excludeIds={(manual.watchers ?? []).map((w) => w.id)} onPick={(x) => x && patchManual({ watchers: [...(manual.watchers ?? []), { id: x.id, full_name: x.full_name }] })} trigger={<Slot icon={Plus} label="Thêm người" />} />
          </span>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-xs font-medium">Việc cha</span>
          <ParentPick value={manual.parent ?? null} onPick={(x) => patchManual({ parent: x })} />
        </div>
        <label className="flex flex-col gap-1 sm:col-span-2"><span className="text-xs font-medium">Mô tả</span>
          <Textarea rows={3} maxLength={4000} aria-label="Mô tả" placeholder="Xong thì có gì? Việc từ đâu, ai yêu cầu? Cần file nào?" value={manual.description ?? ""} onChange={(e) => patchManual({ description: e.target.value })} />
        </label>
      </div>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer select-none">Gõ nhanh</summary>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt>mai, t6, 25/12</dt><dd>hạn</dd><dt>15h, 15h-17h</dt><dd>giờ, lịch làm</dd><dt>!cao !tb !thấp</dt><dd>ưu tiên</dd><dt>@tên</dt><dd>người nhận</dd>
          <dt>~</dt><dd>chọn list</dd><dt>$</dt><dd>chọn deal</dd><dt>#tag</dt><dd>tag</dd><dt>30p, 1h30</dt><dd>giờ ước</dd><dt>mỗi t2</dt><dd>lặp</dd>
        </dl>
      </details>
      <div className="flex flex-wrap items-center gap-3 border-t border-border-soft bg-sidebar px-5 py-3 -mx-5 -mb-5">
        <Segmented tone="accent" label="Loại" role="radio" value={meeting ? "meeting" : "task"} onChange={(v) => setMeeting(v === "meeting")} items={[{ value: "task", label: "Việc" }, { value: "meeting", label: "Họp" }]} />
        {!hasList && <span className="text-xs text-muted-foreground">Thiếu list: việc vẫn vào Inbox</span>}
        <span className="flex-1" />
        {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>Huỷ</Button>}
        <Button type="submit" loading={busy} disabled={!text.trim()} aria-label="Thêm">Tạo việc ↵</Button>
      </div>
    </form>
  );
}

/** Chooses the parent of a new sub-task: type part of its name. */
function ParentPick({ value, onPick }: { value: { id: string; name: string } | null; onPick: (t: { id: string; name: string } | null) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 200); return () => clearTimeout(t); }, [q]);
  const found = useQuery({ queryKey: [WS, "parent-pick", term], enabled: open && term.length > 0, queryFn: async () => (await apiList<Task>(`/workspace/tasks${qs({ filter: { field: "name", op: "contains", value: term }, status: "open", limit: 8 })}`)).data.filter((t) => !t.parent_id) });
  return (
    <Popover label="Chọn việc cha" open={open} onOpenChange={setOpen} width="w-[20rem]" modal trigger={<Slot icon={Plus} label="Không có" value={value?.name ?? null} />}>
      <div className="flex flex-col gap-2">
        <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Gõ tên việc cha" aria-label="Tìm việc cha" />
        <ul className="flex flex-col">
          {(found.data ?? []).map((t) => <li key={t.id}><button type="button" onClick={() => { onPick({ id: t.id, name: t.name }); setOpen(false); }} className="flex min-h-9 w-full items-center rounded-lg px-2 text-left text-sm hover:bg-primary-soft"><span className="truncate">{t.name}</span></button></li>)}
        </ul>
        {value && <Button variant="ghost" onClick={() => { onPick(null); setOpen(false); }}>Bỏ việc cha</Button>}
      </div>
    </Popover>
  );
}

/** The same line in a box: the "+" of the phone and the key N. */
export function QuickAddModal({ open, onClose, defaults }: { open: boolean; onClose: () => void; defaults?: QuickDefaults }) {
  if (!open) return null;
  return (
    <Modal title="Thêm việc" open onClose={onClose} wide headerNode={<DialogHead title="Thêm việc" subtitle="Phím N ở mọi màn · Enter để tạo" />}>
      <QuickAdd extended autoFocus defaults={defaults} onCreated={onClose} onCancel={onClose} />
    </Modal>
  );
}
