import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellPlus, Plus } from "lucide-react";
import { useState } from "react";
import { Button, ConfirmDialog, DateTimeInput, ErrorText, Field, Input, Modal, Select } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { RowMenu } from "@/components/ui/v2";
import { api, fmtTime, parseVnDateTime } from "@/lib/api";

export interface Reminder {
  id: string;
  content: string;
  due_at: string;
  repeat: "none" | "daily" | "weekly" | "monthly";
  until: string | null;
  object: { type: "deal" | "row"; id: string } | null;
  status: "pending" | "fired" | "done";
}
const REPEAT_LABEL = { none: "Không lặp", daily: "Hằng ngày", weekly: "Hằng tuần", monthly: "Hằng tháng" } as const;

/** `dd/mm/yyyy hh:mm` (Vietnam time) to the `YYYY-MM-DDTHH:mm` the API takes. */
function toApiDue(text: string): string | null {
  const d = parseVnDateTime(text);
  if (!d) return null;
  const m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})/.exec(fmtTime(d.toISOString()));
  return m ? `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}` : null;
}

/** Quick form: what, when, repeat. With `object` the reminder is tied to a deal or a row. */
export function ReminderForm({ object, onDone, submitLabel = "Đặt nhắc", onCancel, contentLabel = "Nội dung" }: { object?: Reminder["object"]; onDone: () => void; submitLabel?: string; onCancel?: () => void; contentLabel?: string }) {
  const qc = useQueryClient();
  const [content, setContent] = useState("");
  const [when, setWhen] = useState("");
  const [repeat, setRepeat] = useState<Reminder["repeat"]>("none");
  const due = toApiDue(when);
  const m = useMutation({
    mutationFn: () => api("POST", "/reminders", { content, due_at: due, repeat, object: object ?? null }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["reminders"] });
      notify.ok("Đã đặt nhắc hẹn");
      setContent("");
      setWhen("");
      onDone();
    },
  });
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (content.trim() && due) m.mutate(); }}>
      <Field label={contentLabel} required><Input value={content} maxLength={500} onChange={(e) => setContent(e.target.value)} placeholder="Gọi lại khách" /></Field>
      <Field label="Nhắc lúc" required hint="Giờ Việt Nam"><DateTimeInput value={when} onChange={setWhen} /></Field>
      <Field label="Lặp lại">
        <Select value={repeat} onChange={(e) => setRepeat(e.target.value as Reminder["repeat"])}>
          {Object.entries(REPEAT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
      </Field>
      <ErrorText error={m.error} />
      <div className={onCancel ? "flex justify-end gap-2" : undefined}>
        {onCancel && <Button type="button" variant="secondary" onClick={onCancel}>Huỷ</Button>}
        <Button type="submit" loading={m.isPending} disabled={!content.trim() || !due}>{submitLabel}</Button>
      </div>
    </form>
  );
}

/** "Nhắc tôi" on a deal or a datahub row. */
export function RemindMeButton({ object }: { object: NonNullable<Reminder["object"]> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)} data-testid="remind-me"><BellPlus size={16} aria-hidden /> Nhắc tôi</Button>
      <Modal title="Nhắc tôi" open={open} onClose={() => setOpen(false)}>
        <ReminderForm object={object} onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}

const VN_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
const vnHm = (iso: string) => new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));

/** One reminder in the right column: the day as a block, a bar that says if it is late (red), today (accent) or later, the text and the time. */
function ReminderItem({ r, onDone, onSnooze, onDelete }: { r: Reminder; onDone: () => void; onSnooze: (op: "1h" | "tomorrow_0830") => void; onDelete: () => void }) {
  const day = VN_DAY.format(new Date(r.due_at));
  const today = VN_DAY.format(new Date());
  const [, mm, dd] = day.split("-");
  const late = r.status !== "done" && new Date(r.due_at) < new Date();
  const bar = r.status === "done" ? "border-border" : late ? "border-bad" : day === today ? "border-primary" : "border-border";
  return (
    <li data-testid="reminder-item" className="group flex items-start gap-3 py-1.5">
      <div className="w-11 shrink-0 text-center">
        <div className="num text-lg font-semibold leading-6 tabular-nums">{dd}</div>
        <div className="text-[11px] text-muted-foreground">Th{Number(mm)}</div>
      </div>
      <div className={`min-w-0 flex-1 border-l-2 pl-2.5 ${bar}`}>
        <div className={`text-[13px] font-medium [overflow-wrap:anywhere] ${r.status === "done" ? "text-muted-foreground line-through" : ""}`}>{r.content}</div>
        <div className="text-xs text-muted-foreground">
          {vnHm(r.due_at)}{r.repeat !== "none" ? ` · ${REPEAT_LABEL[r.repeat]}` : ""}{r.status === "fired" ? " · Đã nhắc" : ""}{r.object ? ` · gắn ${r.object.type === "deal" ? "deal" : "dòng"}` : ""}
        </div>
      </div>
      <div className="flex shrink-0 items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 max-sm:opacity-100">
        {r.status !== "done" && <Button variant="ghost" className="!min-h-8" onClick={onDone}>Xong</Button>}
        <RowMenu label="Thêm thao tác với nhắc hẹn" items={[
          ...(r.status !== "done" ? [{ key: "1h", label: "Nhắc lại sau 1 giờ", onClick: () => onSnooze("1h") }, { key: "tm", label: "Sáng mai 08:30", onClick: () => onSnooze("tomorrow_0830") }] : []),
          { key: "del", label: "Xoá", danger: true, onClick: onDelete },
        ]} />
      </div>
    </li>
  );
}

/**
 * "Sắp tới" (right column of Thông báo): the reminders that are coming, add, done, snooze, delete, and a "Xem đã xong (n)" line. The page Nhắc hẹn is gone;
 * its address goes to Thông báo.
 */
export function UpcomingReminders() {
  const qc = useQueryClient();
  const [showDone, setShowDone] = useState(false);
  const [creating, setCreating] = useState(false);
  const [del, setDel] = useState<Reminder | null>(null);
  const q = useQuery({ queryKey: ["reminders", "upcoming"], queryFn: () => api<Reminder[]>("GET", "/reminders?status=upcoming") });
  const doneQ = useQuery({ queryKey: ["reminders", "done"], queryFn: () => api<Reminder[]>("GET", "/reminders?status=done") });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["reminders"] });
  const act = useMutation({ mutationFn: (v: { id: string; op: "done" | "1h" | "tomorrow_0830" }) => (v.op === "done" ? api("POST", `/reminders/${v.id}/done`) : api("POST", `/reminders/${v.id}/snooze`, { until: v.op })), onSuccess: refresh });
  const rm = useMutation({ mutationFn: (id: string) => api("DELETE", `/reminders/${id}`), onSuccess: () => { setDel(null); refresh(); } });
  const nDone = doneQ.data?.length ?? 0;
  const row = (r: Reminder) => <ReminderItem key={r.id} r={r} onDone={() => act.mutate({ id: r.id, op: "done" })} onSnooze={(op) => act.mutate({ id: r.id, op })} onDelete={() => setDel(r)} />;
  return (
    <section aria-label="Sắp tới" data-testid="reminders-panel" className="flex flex-col gap-2 rounded-card border border-border bg-card p-4 shadow-card">
      <div className="flex items-center gap-2.5">
        <h2 className="whitespace-nowrap text-sm font-semibold">Sắp tới</h2>
        <span className="whitespace-nowrap text-xs text-muted-foreground">Nhắc hẹn</span>
        <div className="flex-1" />
        <Button variant="secondary" aria-label="Nhắc mới" onClick={() => setCreating(true)} data-testid="new-reminder"><Plus size={14} aria-hidden /> Thêm</Button>
      </div>
      <ErrorText error={q.error ?? doneQ.error ?? act.error ?? rm.error} />
      {q.data?.length === 0 && <p className="py-6 text-center text-[13px] text-muted-foreground">Chưa có nhắc hẹn nào sắp tới</p>}
      <ul className="flex flex-col">{q.data?.map(row)}</ul>
      {nDone > 0 && (
        <div>
          <button type="button" aria-expanded={showDone} onClick={() => setShowDone((v) => !v)} className="inline-flex min-h-8 items-center text-xs font-medium text-primary hover:underline" data-testid="reminders-done-toggle">{showDone ? "Ẩn đã xong" : `Xem đã xong (${nDone})`}</button>
          {showDone && <ul className="mt-1 flex flex-col" data-testid="reminders-done">{doneQ.data?.map(row)}</ul>}
        </div>
      )}
      <Modal title="Nhắc mới" open={creating} onClose={() => setCreating(false)}><ReminderForm onDone={() => setCreating(false)} /></Modal>
      {del && <ConfirmDialog title="Xoá nhắc hẹn?" message={`"${del.content}"${del.repeat !== "none" ? " (cả chuỗi lặp)" : ""}`} confirmLabel="Xoá" busy={rm.isPending} onClose={() => setDel(null)} onConfirm={() => rm.mutate(del.id)} />}
    </section>
  );
}
