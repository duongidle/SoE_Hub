import { Clock, ExternalLink, MapPin, Pencil, Repeat, Trash2, Users, Video } from "lucide-react";
import { useState } from "react";
import { Button, Modal } from "@/components/ui/form";
import { ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { notify } from "@/components/ui/toast";
import { failed, reasonOf, useCalendarEvent, useConnectGoogle, useEventWrites, type CalendarInfo, type SendUpdates } from "./api";
import { draftFromEvent, whenText, type Draft, type EventDetail } from "./event-model";
import { describeRecurrence } from "./recurrence-model";
import { vnDateOf } from "../workhub/model";
import { WriteDialog } from "./write-dialog";

const RESPONSE: Record<string, string> = { accepted: "Đã nhận", declined: "Từ chối", tentative: "Có thể", needsAction: "Chưa trả lời" };

/** Google sends a description with a few HTML tags; the card shows plain text. */
export function plainText(html: string): string {
  return html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li)>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n{3,}/g, "\n\n").trim();
}

function Row({ icon: Icon, children, label }: { icon: React.ComponentType<{ size?: number; "aria-hidden"?: boolean }>; children: React.ReactNode; label: string }) {
  return <div className="flex gap-3 text-sm" aria-label={label}><span className="mt-0.5 shrink-0 text-muted-foreground"><Icon size={16} aria-hidden /></span><div className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</div></div>;
}

/** The card of an event: read from Google when it opens. Sửa and Xoá only when Google lets the person change it. */
export function EventCard({ calendarId, eventId, calendars, onEdit, onClose }: { calendarId: string; eventId: string; calendars: CalendarInfo[]; onEdit: (e: EventDetail, d: Draft) => void; onClose: () => void }) {
  const q = useCalendarEvent(calendarId, eventId);
  const { remove } = useEventWrites();
  const [asking, setAsking] = useState(false);
  const connect = useConnectGoogle();
  const e = q.data;
  const cal = calendars.find((c) => c.id === calendarId);
  const rec = e ? describeRecurrence(e.recurrence, e.start.date ?? vnDateOf(e.start.date_time!)) : "";
  const recurring = !!e && (e.recurrence.length > 0 || !!e.recurring_event_id);
  const del = (scope: "this" | "following" | "all", updates: SendUpdates) => remove.mutate({ calendarId, eventId, scope, sendUpdates: updates }, { onSuccess: () => { notify.ok("Đã xoá sự kiện"); onClose(); }, onError: failed });
  return (
    <Modal title={e?.summary || "Sự kiện"} open onClose={onClose} maxWidth="max-w-md" fixedHeader
      headerActions={e?.can_edit && !e.soe_task_id ? (
        <>
          <Button variant="ghost" aria-label="Sửa" className="!px-2" onClick={() => onEdit(e, draftFromEvent(e))} data-testid="event-edit"><Pencil size={16} aria-hidden /></Button>
          <Button variant="ghost" aria-label="Xoá" className="!px-2" onClick={() => setAsking(true)} data-testid="event-delete"><Trash2 size={16} aria-hidden /></Button>
        </>
      ) : undefined}>
      {q.isLoading ? (
        <div className="flex flex-col gap-3"><Skeleton className="h-5 w-3/4" /><Skeleton className="h-5 w-1/2" /><Skeleton className="h-16 w-full" /></div>
      ) : q.isError || !e ? (
        reasonOf(q.error) === "google_needs_reconsent" || reasonOf(q.error) === "google_revoked"
          ? <div className="flex flex-col gap-3 text-sm"><p>Cần nối lại Google để mở sự kiện.</p><Button onClick={() => connect.mutate()} loading={connect.isPending}>Nối lại Google</Button></div>
          : <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không mở được sự kiện" />
      ) : (
        <div className="flex flex-col gap-3" data-testid="event-card">
          <Row icon={Clock} label="Thời gian">
            <div className="flex items-center gap-2">{cal?.color && <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: cal.color }} />}<span data-testid="event-when">{whenText(e)}</span></div>
            {rec && <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="event-recurrence"><Repeat size={12} aria-hidden />{rec}</div>}
          </Row>
          {e.location && <Row icon={MapPin} label="Địa điểm">{e.location}</Row>}
          {e.meet_link && <Row icon={Video} label="Google Meet"><a href={e.meet_link} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover" data-testid="event-meet-join">Tham gia</a></Row>}
          {e.description && <p className="whitespace-pre-wrap rounded-lg bg-muted/50 px-3 py-2 text-sm [overflow-wrap:anywhere]">{plainText(e.description)}</p>}
          {e.attendees.length > 0 && (
            <Row icon={Users} label="Khách">
              <ul className="flex flex-col gap-1">
                {e.attendees.map((a) => (
                  <li key={a.email} className="flex items-baseline justify-between gap-3"><span className="min-w-0 truncate">{a.name || a.email}{a.organizer ? " (người tổ chức)" : ""}</span><span className="shrink-0 text-xs text-muted-foreground">{RESPONSE[a.response_status]}</span></li>
                ))}
              </ul>
            </Row>
          )}
          {e.organizer && !e.attendees.some((a) => a.organizer) && <p className="text-xs text-muted-foreground">Người tổ chức: {e.organizer.name || e.organizer.email}</p>}
          {cal && <p className="text-xs text-muted-foreground">Lịch: {cal.summary}</p>}
          {e.soe_task_id && <p className="text-xs text-muted-foreground">Sự kiện này được ghi từ một việc trong Workhub. Sửa ở việc đó.</p>}
          {!e.can_edit && !e.soe_task_id && <p className="text-xs text-muted-foreground">Bạn không có quyền sửa sự kiện này.</p>}
          {e.html_link && <a href={e.html_link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 self-start text-xs text-primary hover:underline">Mở trong Google Calendar<ExternalLink size={12} aria-hidden /></a>}
        </div>
      )}
      {asking && e && <WriteDialog title="Xoá sự kiện" action="Xoá" danger recurring={recurring} guests={e.attendees.some((a) => !a.self && !a.resource)} askText="Gửi email huỷ cho khách?" busy={remove.isPending} onConfirm={del} onClose={() => setAsking(false)} />}
    </Modal>
  );
}
