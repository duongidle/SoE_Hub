import { Plus, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Button, ErrorText, Field, Input, Modal, Select, Textarea } from "@/components/ui/form";
import { Switch } from "@/components/ui/switch";
import { TimeSelect } from "@/components/ui/time-select";
import { cn } from "@/lib/utils";
import { addDays } from "../workhub/model";
import { failed, useEventWrites, type CalendarInfo, type Scope, type SendUpdates } from "./api";
import { DateField } from "./date-field";
import { endMs, EVENT_COLORS, REMINDER_MINUTES, reminderLabel, startMs, timeProblem, toPayload, type Draft, type EventDetail, type Visibility } from "./event-model";
import { GuestField } from "./guest-field";
import { RecurrenceField } from "./recurrence-field";
import { WriteDialog } from "./write-dialog";
import { notify } from "@/components/ui/toast";

type Set = (p: Partial<Draft>) => void;

/** Date and time of an event: moving the start moves the end with it (the length stays), like Google. */
export function WhenFields({ d, set }: { d: Draft; set: Set }) {
  const len = endMs(d) - startMs(d);
  const shifted = (p: Partial<Draft>): Partial<Draft> => {
    const n = { ...d, ...p };
    if (n.allDay) { const days = Math.max(0, Math.round(len / 86_400_000)); return { ...p, endDate: addDays(n.startDate, days) }; }
    const end = new Date(Date.parse(`${n.startDate}T${n.startTime}:00+07:00`) + Math.max(len, 15 * 60_000));
    const vn = new Date(end.getTime() + 7 * 3_600_000).toISOString();
    return { ...p, endDate: vn.slice(0, 10), endTime: vn.slice(11, 16) };
  };
  return (
    <div className="flex flex-col gap-2" data-testid="when-fields">
      <div className="flex flex-wrap items-center gap-2">
        <DateField value={d.startDate} onChange={(v) => set(shifted({ startDate: v }))} label="Ngày bắt đầu" className="w-36" />
        {!d.allDay && <TimeSelect value={d.startTime} onChange={(v) => set(shifted({ startTime: v }))} aria-label="Giờ bắt đầu" data-testid="start-time" />}
        <span className="text-sm text-muted-foreground">đến</span>
        {!d.allDay && <TimeSelect value={d.endTime} onChange={(v) => set({ endTime: v })} aria-label="Giờ kết thúc" data-testid="end-time" />}
        <DateField value={d.endDate} onChange={(v) => set({ endDate: v })} label="Ngày kết thúc" className="w-36" />
      </div>
      <Switch label="Cả ngày" checked={d.allDay} onChange={(v) => set({ allDay: v, ...(v ? { endDate: d.endDate < d.startDate ? d.startDate : d.endDate } : {}) })} testid="all-day" />
    </div>
  );
}

function ReminderEditor({ value, onChange }: { value: Draft["reminders"]; onChange: (r: Draft["reminders"]) => void }) {
  if (value.use_default) {
    return <div className="flex items-center gap-3 text-sm"><span className="text-muted-foreground">Mặc định của lịch</span><button type="button" className="text-xs text-primary hover:underline" onClick={() => onChange({ use_default: false, overrides: [{ method: "popup", minutes: 10 }] })}>Tuỳ chỉnh</button></div>;
  }
  return (
    <div className="flex flex-col gap-2" data-testid="reminders">
      {value.overrides.map((o, i) => (
        <div key={i} className="flex items-center gap-2">
          <Select value={o.method} aria-label="Cách nhắc" className="!w-auto" onChange={(e) => onChange({ ...value, overrides: value.overrides.map((x, j) => (j === i ? { ...x, method: e.target.value as "popup" | "email" } : x)) })}>
            <option value="popup">Thông báo</option><option value="email">Email</option>
          </Select>
          <Select value={String(o.minutes)} aria-label="Nhắc trước" className="!w-auto" onChange={(e) => onChange({ ...value, overrides: value.overrides.map((x, j) => (j === i ? { ...x, minutes: Number(e.target.value) } : x)) })}>
            {[...new Set([...REMINDER_MINUTES, o.minutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{reminderLabel(m)}</option>)}
          </Select>
          <button type="button" aria-label="Bỏ lời nhắc" className="grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-muted" onClick={() => onChange({ ...value, overrides: value.overrides.filter((_, j) => j !== i) })}><X size={14} aria-hidden /></button>
        </div>
      ))}
      <div className="flex gap-3">
        {value.overrides.length < 5 && <button type="button" className="inline-flex items-center gap-1 text-xs text-primary hover:underline" onClick={() => onChange({ ...value, overrides: [...value.overrides, { method: "popup", minutes: 30 }] })}><Plus size={12} aria-hidden />Thêm lời nhắc</button>}
        <button type="button" className="text-xs text-muted-foreground hover:underline" onClick={() => onChange({ use_default: true, overrides: [] })}>Dùng mặc định</button>
      </div>
    </div>
  );
}

const pad = (c: CalendarInfo[], id: string): CalendarInfo[] => (c.some((x) => x.id === id) ? c : [{ id, summary: id, primary: false, color: null, selected: true }, ...c]);

/** The calendars a new event can go to (the ones of the person; one of an event that exists cannot change). */
export const primaryOf = (c: CalendarInfo[]): string => (c.find((x) => x.primary) ?? c[0])?.id ?? "primary";

/**
 * The whole form of an event (design module10 8.3): create or edit. Saving asks which events of a series and whether guests get an email only when it matters.
 * `event` is the event being edited (null: a new one).
 */
export function EventForm({ initial, event, calendars, ownerEmail, onClose }: { initial: Draft; event: EventDetail | null; calendars: CalendarInfo[]; ownerEmail: string | null; onClose: () => void }) {
  const [d, setD] = useState<Draft>(initial);
  const [asking, setAsking] = useState(false);
  const { create, update } = useEventWrites();
  const set: Set = (p) => setD((x) => ({ ...x, ...p }));
  const recurring = !!event && (event.recurrence.length > 0 || !!event.recurring_event_id);
  const problem = timeProblem(d);
  const dirty = useMemo(() => JSON.stringify(d) !== JSON.stringify(initial), [d, initial]);
  const busy = create.isPending || update.isPending;
  const error = create.error ?? update.error;
  const cals = pad(calendars, d.calendarId);

  const send = (scope: Scope, updates: SendUpdates) => {
    const body = toPayload(d, !!event);
    const fin = () => { notify.ok(event ? "Đã lưu sự kiện" : "Đã tạo sự kiện"); onClose(); };
    if (event) update.mutate({ calendarId: event.calendar_id, eventId: event.id, scope, sendUpdates: updates, body }, { onSuccess: fin, onError: failed });
    else create.mutate({ ...body, calendar_id: d.calendarId, send_updates: updates }, { onSuccess: fin, onError: failed });
  };
  const save = () => {
    if (problem) return;
    if (recurring || d.attendees.length > 0) setAsking(true);
    else send("this", "none");
  };
  const color = EVENT_COLORS.find((c) => c.id === d.colorId);
  return (
    <>
      <Modal title={event ? "Sửa sự kiện" : "Sự kiện mới"} open onClose={onClose} wide dirty={dirty} fixedHeader
        footer={(
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>Huỷ</Button>
            <Button onClick={save} disabled={!!problem} loading={busy} data-testid="event-save">Lưu</Button>
          </div>
        )}>
        <div className="flex flex-col gap-4" data-testid="event-form">
          <Input value={d.summary} onChange={(e) => set({ summary: e.target.value })} placeholder="Thêm tiêu đề" aria-label="Tiêu đề" autoFocus maxLength={1000} className="!text-base font-medium" data-testid="event-title" />
          <Field label="Thời gian" group error={problem}>
            <WhenFields d={d} set={set} />
          </Field>
          <Field label="Lặp lại" group>
            <RecurrenceField date={d.startDate} allDay={d.allDay} rule={d.rule} exotic={d.exotic && !d.recurrenceTouched}
              onChange={(rule) => set({ rule, recurrenceTouched: true, exotic: false })} />
          </Field>
          <Field label="Khách" group>
            <GuestField guests={d.attendees} onChange={(attendees) => set({ attendees })} ownerEmail={ownerEmail} />
            {d.attendees.length > 0 && (
              <div className="mt-1 flex flex-col text-sm">
                <Switch label="Khách được sửa sự kiện" checked={d.guestsCanModify} onChange={(v) => set({ guestsCanModify: v })} />
                <Switch label="Khách được mời thêm người" checked={d.guestsCanInvite} onChange={(v) => set({ guestsCanInvite: v })} />
                <Switch label="Khách được xem danh sách khách" checked={d.guestsCanSee} onChange={(v) => set({ guestsCanSee: v })} />
              </div>
            )}
          </Field>
          <Field label="Địa điểm"><Input value={d.location} onChange={(e) => set({ location: e.target.value })} maxLength={1000} /></Field>
          {event?.meet_link
            ? <Field label="Google Meet" group><a href={event.meet_link} target="_blank" rel="noreferrer" className="text-sm text-primary hover:underline">Tham gia bằng Google Meet</a></Field>
            : <Switch label="Thêm họp Google Meet" checked={d.meet} onChange={(v) => set({ meet: v })} testid="event-meet" />}
          <Field label="Mô tả"><Textarea value={d.description} onChange={(e) => set({ description: e.target.value })} rows={4} maxLength={8000} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Lịch">
              <Select value={d.calendarId} disabled={!!event} onChange={(e) => set({ calendarId: e.target.value })} aria-label="Lịch" data-testid="event-calendar">
                {cals.map((c) => <option key={c.id} value={c.id}>{c.summary}{c.primary ? " (chính)" : ""}</option>)}
              </Select>
            </Field>
            <Field label="Hiển thị">
              <Select value={d.visibility} onChange={(e) => set({ visibility: e.target.value as Visibility })} aria-label="Hiển thị">
                <option value="default">Mặc định của lịch</option><option value="public">Công khai</option><option value="private">Riêng tư</option>
              </Select>
            </Field>
            <Field label="Trạng thái">
              <Select value={d.busy ? "busy" : "free"} onChange={(e) => set({ busy: e.target.value === "busy" })} aria-label="Trạng thái"><option value="busy">Bận</option><option value="free">Rảnh</option></Select>
            </Field>
            <Field label="Màu" group>
              <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Màu">
                <button type="button" role="radio" aria-checked={!d.colorId} aria-label="Màu của lịch" onClick={() => set({ colorId: null })} className={cn("grid h-6 min-w-6 place-items-center rounded-full border border-border px-1.5 text-[10px] text-muted-foreground", !d.colorId && "ring-2 ring-primary")}>Lịch</button>
                {EVENT_COLORS.map((c) => <button key={c.id} type="button" role="radio" aria-checked={d.colorId === c.id} aria-label={c.name} title={c.name} onClick={() => set({ colorId: c.id })} className={cn("size-6 rounded-full", d.colorId === c.id && "ring-2 ring-primary ring-offset-2 ring-offset-card")} style={{ backgroundColor: c.color }} />)}
              </div>
              {color && <span className="text-xs text-muted-foreground">{color.name}</span>}
            </Field>
          </div>
          <Field label="Nhắc trước" group><ReminderEditor value={d.reminders} onChange={(reminders) => set({ reminders })} /></Field>
          <ErrorText error={error} />
        </div>
      </Modal>
      {asking && (
        <WriteDialog title="Lưu sự kiện" action="Lưu" recurring={recurring} onlyFollowing={d.recurrenceTouched} guests={d.attendees.length > 0} askText="Gửi email mời cho khách?" busy={busy}
          onConfirm={(scope, updates) => { setAsking(false); send(scope, updates); }} onClose={() => setAsking(false)} />
      )}
    </>
  );
}

/** The small box of a new event: title and time; "Thêm tuỳ chọn" opens the whole form with what was typed. */
export function QuickCreate({ initial, calendars, onMore, onClose }: { initial: Draft; calendars: CalendarInfo[]; onMore: (d: Draft) => void; onClose: () => void }) {
  const [d, setD] = useState<Draft>(initial);
  const { create } = useEventWrites();
  const set: Set = (p) => setD((x) => ({ ...x, ...p }));
  const problem = timeProblem(d);
  const save = () => {
    if (problem) return;
    create.mutate({ ...toPayload(d, false), calendar_id: d.calendarId, send_updates: "none" }, { onSuccess: () => { notify.ok("Đã tạo sự kiện"); onClose(); }, onError: failed });
  };
  return (
    <Modal title="Sự kiện mới" open onClose={onClose} maxWidth="max-w-md">
      <div className="flex flex-col gap-3" data-testid="quick-create" onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT" && (e.target as HTMLInputElement).getAttribute("aria-label") === "Tiêu đề") { e.preventDefault(); save(); } }}>
        <Input value={d.summary} onChange={(e) => set({ summary: e.target.value })} placeholder="Thêm tiêu đề" aria-label="Tiêu đề" autoFocus maxLength={1000} data-testid="quick-title" />
        <WhenFields d={d} set={set} />
        {problem && <p role="alert" className="text-xs text-bad">{problem}</p>}
        {calendars.length > 1 && (
          <Select value={d.calendarId} onChange={(e) => set({ calendarId: e.target.value })} aria-label="Lịch">
            {calendars.map((c) => <option key={c.id} value={c.id}>{c.summary}{c.primary ? " (chính)" : ""}</option>)}
          </Select>
        )}
        <ErrorText error={create.error} />
        <div className="flex flex-wrap justify-between gap-2">
          <Button variant="ghost" onClick={() => onMore(d)} data-testid="quick-more">Thêm tuỳ chọn</Button>
          <Button onClick={save} disabled={!!problem} loading={create.isPending} data-testid="quick-save">Lưu</Button>
        </div>
      </div>
    </Modal>
  );
}
