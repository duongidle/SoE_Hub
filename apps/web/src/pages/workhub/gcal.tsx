import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, ChevronDown } from "lucide-react";
import * as React from "react";
import { Button, ErrorText, Modal } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useGoogle, useGoogleCalendars } from "@/lib/google";
import { cn } from "@/lib/utils";
import { isOpenStatus } from "./model";
import type { Task } from "./types";

export type GcalVisibility = "private" | "default";
export interface Gcal {
  linked: boolean;
  visibility: GcalVisibility | null;
  calendar_id: string | null;
  last_error: string | null;
  last_sync_at: string | null;
  can_write: boolean;
  blocked: "not_linked" | "needs_reconsent" | "revoked" | "no_time" | "closed" | null;
}

const VIS_LABEL: Record<GcalVisibility, string> = { private: "Riêng tư", default: "Mặc định" };
const KEY = (id: string) => ["google", "gcal", id] as const;

/** The task has hours to write (design 8.2): a meeting or a planned slot, or a deadline with a time. */
export const hasGcalTime = (t: Pick<Task, "plan_start" | "due_at">): boolean => !!t.plan_start || !!t.due_at;

/** Can this task offer "Ghi vào Google Calendar" at all (the person linked Google, the task is open and has hours). */
export function useCanGcal(t: Pick<Task, "plan_start" | "due_at" | "status"> | undefined): boolean {
  const g = useGoogle();
  return !!t && !!g.data?.configured && g.data.linked && isOpenStatus(t.status) && hasGcalTime(t);
}

const useGcal = (id: string, enabled: boolean) => useQuery({ queryKey: KEY(id), enabled, staleTime: 10_000, queryFn: () => api<Gcal>("GET", `/workspace/tasks/${id}/gcal`) });

/** Writes a task into my own Google Calendar and keeps it in step (design module10 8.2, 10T): choose who sees it, choose the calendar, take it off again. */
/** `open`: always open, with no fold (the window of the task menu). Without it the block is one folded row in the panel of a task, opened by a click and folded again for the next task (the panel keys it by task). */
export function GcalBlock({ taskId, open: fixedOpen }: { taskId: string; open?: boolean }) {
  const [unfolded, setUnfolded] = React.useState(false);
  const qc = useQueryClient();
  const g = useGoogle();
  const q = useGcal(taskId, !!g.data?.linked);
  const cals = useGoogleCalendars(!!g.data?.linked && q.data?.can_write === true || q.data?.linked === true);
  const set = (d: Gcal) => qc.setQueryData(KEY(taskId), d);
  const reconnect = useMutation({
    mutationFn: () => api<{ url: string }>("POST", "/workspace/google/connect", { calendar: true, drive: g.data?.drive_on ?? false }),
    onSuccess: (r) => { window.location.assign(r.url); },
  });
  const write = useMutation({
    mutationFn: (b: { visibility: GcalVisibility; calendar_id?: string }) => api<Gcal>("POST", `/workspace/tasks/${taskId}/gcal`, b),
    onSuccess: (d) => { set(d); notify.ok("Đã ghi vào Google Calendar"); },
  });
  const vis = useMutation({ mutationFn: (v: GcalVisibility) => api<Gcal>("PATCH", `/workspace/tasks/${taskId}/gcal`, { visibility: v }), onSuccess: set });
  const remove = useMutation({ mutationFn: () => api<Gcal>("DELETE", `/workspace/tasks/${taskId}/gcal`), onSuccess: (d) => { set(d); notify.ok("Đã gỡ khỏi Google Calendar"); } });
  const s = q.data;
  if (!g.data?.configured || !g.data.linked || !s) return null;
  const busy = write.isPending || vis.isPending || remove.isPending;
  const error = write.error ?? vis.error ?? remove.error ?? reconnect.error;
  const calOptions = (cals.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.summary}{c.primary ? " (chính)" : ""}</option>);
  const calendarPick = (value: string, onChange: (v: string) => void) => calOptions.length > 1 && (
    <Select value={value} onChange={(e) => onChange(e.target.value)} disabled={busy} aria-label="Lịch Google" data-testid="gcal-calendar">
      <option value="">Lịch chính</option>
      {calOptions}
    </Select>
  );
  const visPick = (value: GcalVisibility, onChange: (v: GcalVisibility) => void) => (
    <Select value={value} onChange={(e) => onChange(e.target.value as GcalVisibility)} disabled={busy} aria-label="Hiển thị trên Google" data-testid="gcal-visibility">
      <option value="private">{VIS_LABEL.private} (người khác chỉ thấy "Bận")</option>
      <option value="default">{VIS_LABEL.default} (theo cài đặt Google)</option>
    </Select>
  );
  let body: React.ReactNode;
  if (s.blocked === "needs_reconsent" || s.blocked === "revoked") {
    body = (
      <div className="flex flex-wrap items-center gap-2">
        {s.blocked === "revoked" && <span className="text-xs text-warn">Google đã thu hồi quyền.</span>}
        <Button variant="secondary" className="!min-h-8 text-xs" loading={reconnect.isPending} onClick={() => reconnect.mutate()} data-testid="gcal-reconnect">Nối lại để ghi việc vào lịch</Button>
      </div>
    );
  } else if (s.linked) {
    body = (
      <div className="flex flex-col gap-2">
        <p className="text-sm" data-testid="gcal-state">Đã ghi vào Google · {s.visibility ? VIS_LABEL[s.visibility] : ""}</p>
        {s.last_error && <p className="text-xs text-warn" role="status" data-testid="gcal-error">{s.last_error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          {visPick(s.visibility ?? "private", (v) => vis.mutate(v))}
          {calendarPick(s.calendar_id ?? "", (c) => write.mutate({ visibility: s.visibility ?? "private", calendar_id: c || undefined }))}
          <Button variant="ghost" className="!min-h-8 text-xs" loading={remove.isPending} onClick={() => remove.mutate()} data-testid="gcal-remove">Gỡ khỏi Google Calendar</Button>
        </div>
      </div>
    );
  } else if (s.can_write) {
    body = <GcalNew busy={busy} write={(b) => write.mutate(b)} visPick={visPick} calendarPick={calendarPick} />;
  } else return null;
  const open = fixedOpen || unfolded;
  // The short state on the folded row: a warning (so it is never hidden) or what is written; nothing when it is not written yet.
  const warn = s.blocked === "revoked" ? "Quyền bị thu hồi" : s.blocked === "needs_reconsent" ? "Cần nối lại" : s.linked && s.last_error ? "Lỗi đồng bộ" : null;
  const state = warn ?? (s.linked ? `Đã ghi · ${s.visibility ? VIS_LABEL[s.visibility] : ""}` : "");
  return (
    <section className="flex flex-col gap-2 rounded-[10px] border border-border p-3" aria-label="Google Calendar" data-testid="gcal-block">
      {fixedOpen ? <h3 className="flex items-center gap-1.5 text-sm font-semibold"><CalendarPlus size={14} aria-hidden />Google Calendar</h3> : (
        <button type="button" aria-expanded={open} onClick={() => setUnfolded(!unfolded)} data-testid="gcal-fold" className="-m-1 flex min-h-8 w-[calc(100%+0.5rem)] items-center gap-1.5 rounded-md p-1 text-left text-sm font-semibold hover:bg-border/40">
          <CalendarPlus size={14} aria-hidden />Google Calendar
          <span className="min-w-0 flex-1 truncate text-right text-xs font-normal" data-testid="gcal-summary"><span className={cn(warn ? "text-warn" : "text-muted-foreground")}>{state}</span></span>
          <ChevronDown size={16} aria-hidden className={cn("shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
        </button>
      )}
      {open && body}
      {open && <ErrorText error={error} />}
    </section>
  );
}

function GcalNew({ busy, write, visPick, calendarPick }: { busy: boolean; write: (b: { visibility: GcalVisibility; calendar_id?: string }) => void; visPick: (v: GcalVisibility, on: (v: GcalVisibility) => void) => React.ReactNode; calendarPick: (v: string, on: (v: string) => void) => React.ReactNode }) {
  const [v, setV] = React.useState<GcalVisibility>("private");
  const [c, setC] = React.useState("");
  return (
    <div className="flex flex-wrap items-center gap-2">
      {visPick(v, setV)}
      {calendarPick(c, setC)}
      <Button variant="secondary" className="!min-h-8 text-xs" loading={busy} onClick={() => write({ visibility: v, calendar_id: c || undefined })} data-testid="gcal-write">Ghi vào Google Calendar</Button>
    </div>
  );
}

/** The same block in a window, for the task menu. */
export function GcalDialog({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  return <Modal title="Google Calendar" open onClose={onClose}><GcalBlock taskId={taskId} open /></Modal>;
}
