import { idToPath } from "@soe/shared";
import { useNavigate } from "@tanstack/react-router";
import { Clock, Copy, ExternalLink, ListChecks, ListPlus, MapPin, Pencil, Repeat, Trash2, Users, Video, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/form";
import { ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { notify } from "@/components/ui/toast";
import { failed, reasonOf, useCalendarEvent, useConnectGoogle, useEventWrites, useRespond, type CalendarInfo, type SendUpdates } from "./api";
import { draftFromEvent, whenText, type Draft, type EventDetail } from "./event-model";
import { describeRecurrence } from "./recurrence-model";
import { vnDateOf } from "../workhub/model";
import { WriteDialog } from "./write-dialog";
import { AnchoredPanel } from "./anchored";
import { modernColor } from "./color-model";
import { ToTaskDialog } from "./to-task-dialog";

type Response = "accepted" | "declined" | "tentative";
const ANSWERS: { value: Response; label: string }[] = [{ value: "accepted", label: "Có" }, { value: "declined", label: "Không" }, { value: "tentative", label: "Có thể" }];
const RESPONSE: Record<string, string> = { accepted: "Đã nhận", declined: "Từ chối", tentative: "Có thể", needsAction: "Chưa trả lời" };

/** Google sends a description with a few HTML tags; the card shows plain text. */
export function plainText(html: string): string {
  return html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li)>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n{3,}/g, "\n\n").trim();
}

function Row({ icon: Icon, children, label }: { icon: React.ComponentType<{ size?: number; "aria-hidden"?: boolean }>; children: React.ReactNode; label: string }) {
  return <div className="flex gap-3 text-sm" aria-label={label}><span className="grid h-5 shrink-0 place-items-center text-muted-foreground"><Icon size={16} aria-hidden /></span><div className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</div></div>;
}

/** The card of an event: read from Google when it opens. Sửa and Xoá only when Google lets the person change it. */
export function EventCard({ calendarId, eventId, calendars, anchorEl, onEdit, onClose }: { calendarId: string; eventId: string; calendars: CalendarInfo[]; anchorEl?: HTMLElement | null; onEdit: (e: EventDetail, d: Draft) => void; onClose: () => void }) {
  const q = useCalendarEvent(calendarId, eventId);
  const { remove } = useEventWrites();
  const [asking, setAsking] = useState(false);
  const [toTask, setToTask] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const go = useNavigate();
  const connect = useConnectGoogle();
  const respond = useRespond();
  const [askScope, setAskScope] = useState<Response | null>(null);
  const e = q.data;
  const mine = e?.attendees.find((a) => a.self && !a.resource);
  const canRespond = !!e && !!mine && !mine.organizer && !e.organizer?.self;
  const answer = (response: Response, scope: "this" | "all") => { setAskScope(null); respond.mutate({ calendarId, eventId, response, scope }, { onSuccess: () => notify.ok("Đã trả lời lời mời"), onError: failed }); };
  const cal = calendars.find((c) => c.id === calendarId);
  const rec = e ? describeRecurrence(e.recurrence, e.start.date ?? vnDateOf(e.start.date_time!)) : "";
  const recurring = !!e && (e.recurrence.length > 0 || !!e.recurring_event_id);
  const del = (scope: "this" | "following" | "all", updates: SendUpdates) => remove.mutate({ calendarId, eventId, scope, sendUpdates: updates }, { onSuccess: () => { notify.ok("Đã xoá sự kiện"); onClose(); }, onError: failed });
  const taskId = e ? (e.soe_task_id ?? e.task_id ?? null) : null;
  const anchor = () => (anchorEl?.isConnected ? anchorEl : document.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(eventId)}"]`));
  const icon = "!px-2 !min-h-8";
  return (
    <>
    <AnchoredPanel anchor={anchor} label={e?.summary || "Sự kiện"} onClose={onClose} locked={asking || toTask} dim={asking || toTask} testid="event-panel" className="flex flex-col !overflow-hidden !p-0">
      <div className="flex shrink-0 items-center justify-end gap-0.5 px-4 pb-1 pt-3" data-testid="event-actions">
        {e?.html_link && <a href={e.html_link} target="_blank" rel="noreferrer" aria-label="Mở trong Google Calendar" title="Mở trong Google Calendar" className="grid size-8 place-items-center rounded-lg text-foreground hover:bg-muted" data-testid="event-open-google"><ExternalLink size={16} aria-hidden /></a>}
        {e && e.can_edit && !e.soe_task_id && <Button variant="ghost" aria-label="Sửa" title="Sửa" className={icon} onClick={() => onEdit(e, draftFromEvent(e))} data-testid="event-edit"><Pencil size={16} aria-hidden /></Button>}
        {e && e.can_edit && !e.soe_task_id && <Button variant="ghost" aria-label="Xoá" title="Xoá" className={icon} onClick={() => setAsking(true)} data-testid="event-delete"><Trash2 size={16} aria-hidden /></Button>}
        {e && (taskId
          ? <Button variant="ghost" aria-label="Mở việc" title="Mở việc" className={icon} onClick={() => void go({ href: `/workhub?viec=${idToPath(taskId)}` })} data-testid="event-open-task"><ListChecks size={16} aria-hidden /></Button>
          : <Button variant="ghost" aria-label="Tạo việc" title="Tạo việc" className={icon} onClick={() => setToTask(true)} data-testid="event-to-task"><ListPlus size={16} aria-hidden /></Button>)}
        <Button variant="ghost" aria-label="Đóng" title="Đóng" className={icon} onClick={onClose} data-testid="event-close"><X size={16} aria-hidden /></Button>
      </div>
      <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto px-4 pb-4">
      {q.isLoading ? (
        <div className="flex flex-col gap-3"><Skeleton className="h-5 w-3/4" /><Skeleton className="h-5 w-1/2" /><Skeleton className="h-16 w-full" /></div>
      ) : q.isError || !e ? (
        reasonOf(q.error) === "google_needs_reconsent" || reasonOf(q.error) === "google_revoked"
          ? <div className="flex flex-col gap-3 text-sm"><p>Cần nối lại Google để mở sự kiện.</p><Button onClick={() => connect.mutate()} loading={connect.isPending}>Nối lại Google</Button></div>
          : <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không mở được sự kiện" />
      ) : (
        <>
          <div className="mb-2 flex items-start gap-2.5">
            <span aria-hidden className="mt-1.5 size-3 shrink-0 rounded-[4px]" style={{ backgroundColor: modernColor(cal?.color) }} />
            <h2 className="min-w-0 text-lg font-medium leading-snug [overflow-wrap:anywhere]" data-testid="event-title-text">{e.summary || "(Không có tiêu đề)"}</h2>
          </div>
        <div className="flex flex-col gap-2.5" data-testid="event-card">
          <Row icon={Clock} label="Thời gian">
            <span data-testid="event-when">{whenText(e)}</span>
            {rec && <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="event-recurrence"><Repeat size={12} aria-hidden />{rec}</div>}
          </Row>
          {e.location && <Row icon={MapPin} label="Địa điểm">{e.location}</Row>}
          {e.meet_link && (
            <div className="flex flex-col gap-0.5 text-sm" aria-label="Google Meet">
              <div className="flex items-center gap-3">
                <span className="grid h-8 shrink-0 place-items-center text-muted-foreground"><Video size={16} aria-hidden /></span>
                <a href={e.meet_link} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-xs font-medium text-primary hover:bg-muted" data-testid="event-meet-join">Tham gia Google Meet</a>
                <button type="button" aria-label="Chép link" title="Chép link" className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted" data-testid="event-meet-copy"
                  onClick={() => { void navigator.clipboard.writeText(e.meet_link!).then(() => notify.ok("Đã chép link"), () => notify.error("Không chép được link")); }}><Copy size={14} aria-hidden /></button>
              </div>
              <span className="min-w-0 truncate pl-7 text-xs text-foreground/70" data-testid="event-meet-link">{e.meet_link.replace(/^https?:\/\//, "")}</span>
            </div>
          )}
          {e.description && <p className="whitespace-pre-wrap rounded-lg bg-muted/50 px-3 py-2 text-sm [overflow-wrap:anywhere]">{plainText(e.description)}</p>}
          {e.attendees.length > 0 && (
            <Row icon={Users} label="Khách">
              <ul className="flex flex-col gap-1">
                {(showAll ? e.attendees : e.attendees.slice(0, 5)).map((a) => (
                  <li key={a.email} className="flex items-start justify-between gap-3" data-testid="event-guest">
                    <span className="min-w-0 flex-1"><span className="block truncate">{a.name || a.email}</span>{a.organizer && <span className="block text-xs text-muted-foreground">Người tổ chức</span>}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{RESPONSE[a.response_status]}</span>
                  </li>
                ))}
                {!showAll && e.attendees.length > 5 && <li><button type="button" className="text-xs text-primary hover:underline" onClick={() => setShowAll(true)} data-testid="event-guests-more">+{e.attendees.length - 5} khách khác</button></li>}
              </ul>
            </Row>
          )}
          {e.organizer && !e.attendees.some((a) => a.organizer) && <p className="text-xs text-muted-foreground">Người tổ chức: {e.organizer.name || e.organizer.email}</p>}
          {e.soe_task_id && <p className="text-xs text-muted-foreground">Sự kiện này được ghi từ một việc trong Workhub. Sửa ở việc đó.</p>}
        </div>

        </>
      )}
      </div>
      {e && canRespond && (
        <div className="shrink-0 border-t border-border bg-card px-4 py-2.5">
          {canRespond && (
            <div className="flex flex-col gap-2" data-testid="event-respond">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="mr-1">Tham dự</span>
                {ANSWERS.map((a) => (
                  <Button key={a.value} variant={mine!.response_status === a.value ? "primary" : "secondary"} className="!min-h-8 text-xs" aria-pressed={mine!.response_status === a.value} loading={respond.isPending && respond.variables?.response === a.value}
                    onClick={() => (recurring ? setAskScope(a.value) : answer(a.value, "this"))} data-testid={`respond-${a.value}`}>{a.label}</Button>
                ))}
              </div>
              {askScope && (
                <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="respond-scope">
                  <span>Áp dụng cho</span>
                  <Button variant="secondary" className="!min-h-8 text-xs" onClick={() => answer(askScope, "this")} data-testid="respond-this">Sự kiện này</Button>
                  <Button variant="secondary" className="!min-h-8 text-xs" onClick={() => answer(askScope, "all")} data-testid="respond-all">Cả chuỗi</Button>
                </div>
              )}
            </div>
          )}

        </div>
      )}
    </AnchoredPanel>
      {asking && e && <WriteDialog title="Xoá sự kiện" action="Xoá" danger recurring={recurring} guests={e.attendees.some((a) => !a.self && !a.resource)} askText="Gửi email huỷ cho khách?" busy={remove.isPending} onConfirm={del} onClose={() => setAsking(false)} />}
      {toTask && e && <ToTaskDialog calendarId={calendarId} eventId={eventId} title={e.summary ?? ""} onClose={() => setToTask(false)} onDone={() => { setToTask(false); }} />}
    </>
  );
}
