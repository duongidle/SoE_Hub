import { Clock, Users, Video, X } from "lucide-react";
import { useState } from "react";
import { Button, ErrorText, Input, Select } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useGoogle } from "@/lib/google";
import { useMe } from "@/lib/session";
import { cn } from "@/lib/utils";
import { post, useInboxPrefs, useMyLists } from "../workhub/api";
import { isoWeekday } from "../workhub/model";
import type { Task } from "../workhub/types";
import { failed, useEventWrites, useQuickPref, type SendUpdates } from "./api";
import { AnchoredPanel } from "./anchored";
import { endMs, startMs, timeProblem, toPayload, type Draft } from "./event-model";
import { WhenFields } from "./event-form";
import { GuestField } from "./guest-field";
import { WriteDialog } from "./write-dialog";
import { weekdayFull } from "./recurrence-model";

type Tab = "event" | "task";

/** "Thứ Sáu, 18/12 · 09:00 - 10:00": the line of the time in the box (a click edits it). */
export function whenLine(d: Draft): string {
  const w = weekdayFull(isoWeekday(d.startDate));
  const day = `${w[0]!.toUpperCase()}${w.slice(1)}, ${d.startDate.slice(8, 10)}/${d.startDate.slice(5, 7)}`;
  if (d.allDay) return d.endDate > d.startDate ? `${day} - ${d.endDate.slice(8, 10)}/${d.endDate.slice(5, 7)} · Cả ngày` : `${day} · Cả ngày`;
  return d.endDate === d.startDate ? `${day} · ${d.startTime} - ${d.endTime}` : `${day} ${d.startTime} - ${d.endDate.slice(8, 10)}/${d.endDate.slice(5, 7)} ${d.endTime}`;
}

const PRIORITIES: { value: string; label: string }[] = [{ value: "", label: "Ưu tiên" }, { value: "high", label: "Cao" }, { value: "medium", label: "Trung bình" }, { value: "low", label: "Thấp" }];

/**
 * The small box beside the block of a new item (design module10 8.3, like Google Calendar): two tabs, Sự kiện (goes to Google) and Việc (goes to Workhub with
 * the hours as Lịch làm). The tab and the tick "Ghi vào Google Calendar" are remembered per person, so someone who makes tasks only drags, types and presses Enter.
 * `draft` lives in the page so the temporary block follows the time typed here.
 */
export function QuickCreate({ draft, onDraft, anchor, onMore, onTaskCreated, onClose }: { draft: Draft; onDraft: (d: Draft) => void; anchor: () => HTMLElement | null; onMore: (d: Draft) => void; onTaskCreated: (t: Task) => void; onClose: () => void }) {
  const me = useMe().data?.user.id;
  const google = useGoogle();
  const lists = useMyLists();
  const inbox = useInboxPrefs();
  const quick = useQuickPref();
  const { create } = useEventWrites();
  const [tab, setTab] = useState<Tab>(quick.pref?.tab ?? "event");
  const [editing, setEditing] = useState(false);
  const [listId, setListId] = useState("");
  const [priority, setPriority] = useState("");
  const canGcal = !!google.data?.configured && google.data.linked && google.data.calendar_write === true && google.data.status === "ok" && !draft.allDay;
  const [gcalPick, setGcalPick] = useState<boolean | null>(null);
  const gcal = canGcal && (gcalPick ?? quick.pref?.gcal ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (p: Partial<Draft>) => onDraft({ ...draft, ...p });
  const problem = timeProblem(draft);
  const choose = (t: Tab) => { setTab(t); quick.save({ tab: t, gcal: gcalPick ?? quick.pref?.gcal ?? true }); };

  const [asking, setAsking] = useState(false);
  const saveEvent = (updates: SendUpdates) => create.mutate({ ...toPayload(draft, false), calendar_id: draft.calendarId, send_updates: updates }, { onSuccess: () => { quick.save({ tab: "event", gcal: quick.pref?.gcal ?? true }); notify.ok("Đã tạo sự kiện"); onClose(); }, onError: failed });
  const saveTask = async () => {
    const name = draft.summary.trim();
    if (!name || !me) { return; }
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { name, assignee_id: me, ...(listId ? { list_id: listId } : {}), ...(priority ? { priority } : {}) };
      if (draft.allDay) body.due_date = draft.startDate;
      else { body.plan_start = new Date(startMs(draft)).toISOString(); body.plan_end = new Date(endMs(draft)).toISOString(); }
      const t = await post<Task>("/workspace/tasks", body);
      quick.save({ tab: "task", gcal: canGcal ? gcal : (quick.pref?.gcal ?? true) });
      if (gcal) {
        try { await api("POST", `/workspace/tasks/${t.id}/gcal`, { visibility: "private" }); }
        catch (e) { failed(e); }
      }
      notify.ok("Đã tạo việc");
      onTaskCreated(t);
      onClose();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const save = () => { if (tab === "event") { if (!problem) { if (draft.attendees.length > 0) setAsking(true); else saveEvent("none"); } } else if (!problem) void saveTask(); };
  return (
    <>
    <AnchoredPanel anchor={anchor} label="Tạo nhanh" onClose={onClose} testid="quick-create" locked={busy || asking} dim={asking}>
      <div className="flex flex-col gap-3" onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).getAttribute("aria-label") === "Tiêu đề") { e.preventDefault(); save(); } }}>
        <div className="flex items-center justify-between gap-2">
          <Segmented label="Loại" role="radio" value={tab} onChange={choose} items={[{ value: "event", label: "Sự kiện", testid: "quick-tab-event" }, { value: "task", label: "Việc", testid: "quick-tab-task" }]} />
          <button type="button" aria-label="Đóng" onClick={onClose} className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-muted"><X size={16} aria-hidden /></button>
        </div>
        <Input value={draft.summary} onChange={(e) => set({ summary: e.target.value })} placeholder="Thêm tiêu đề" aria-label="Tiêu đề" data-autofocus autoFocus maxLength={tab === "task" ? 200 : 1000} className="!text-base" data-testid="quick-title" />
        <div className="flex items-start gap-2.5 text-sm">
          <Clock size={16} aria-hidden className="mt-1.5 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <button type="button" onClick={() => setEditing((v) => !v)} aria-expanded={editing} className="self-start rounded-md px-1.5 py-1 text-left tabular-nums hover:bg-muted" data-testid="quick-when">{whenLine(draft)}</button>
            {editing && <WhenFields d={draft} set={set} />}
            {problem && <p role="alert" className="text-xs text-bad">{problem}</p>}
          </div>
        </div>
        {tab === "event" ? (
          <div className="flex flex-col gap-2.5">
            <div className="flex items-start gap-2.5">
              <Users size={16} aria-hidden className="mt-2.5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1"><GuestField guests={draft.attendees} onChange={(attendees) => set({ attendees })} ownerEmail={google.data?.email} /></div>
            </div>
            <div className="flex items-center gap-2.5">
              <Video size={16} aria-hidden className="shrink-0 text-muted-foreground" />
              <Button variant={draft.meet ? "primary" : "secondary"} className="!min-h-8 text-xs" aria-pressed={draft.meet} onClick={() => set({ meet: !draft.meet })} data-testid="quick-meet">{draft.meet ? "Có Google Meet" : "Thêm Google Meet"}</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            <div className="flex gap-2">
              <Select value={listId} onChange={(e) => setListId(e.target.value)} aria-label="List" className="min-w-0 flex-1" data-testid="quick-list">
                <option value="">{inbox.data?.name ?? "Inbox"}</option>
                {(lists.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </Select>
              <Select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Ưu tiên" className="!w-32 shrink-0" data-testid="quick-priority">
                {PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </Select>
            </div>
            {canGcal && (
              <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" checked={gcal} onChange={(e) => setGcalPick(e.target.checked)} className="size-4" data-testid="quick-gcal" />
                Ghi vào Google Calendar
              </label>
            )}
          </div>
        )}
        <ErrorText error={error ?? create.error} />
        <div className={cn("flex items-center gap-2", tab === "event" ? "justify-between" : "justify-end")}>
          {tab === "event" && <Button variant="ghost" onClick={() => onMore(draft)} data-testid="quick-more">Thêm tuỳ chọn</Button>}
          <Button onClick={save} disabled={!!problem || (tab === "task" && !draft.summary.trim())} loading={busy || create.isPending} data-testid="quick-save">Lưu</Button>
        </div>
      </div>
    </AnchoredPanel>
    {asking && <WriteDialog title="Tạo sự kiện" action="Lưu" recurring={false} guests askText="Gửi email mời cho khách?" busy={create.isPending} onConfirm={(_s, updates) => { setAsking(false); saveEvent(updates); }} onClose={() => setAsking(false)} />}
    </>
  );
}
