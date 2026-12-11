import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, ErrorText, Modal } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import type { GoogleEvent } from "@/lib/google";
import { cn } from "@/lib/utils";
import { WS } from "../api";
import { dealText, DealChip, DealSearch } from "../row-bits";
import { vnDateOf, vnTime } from "../model";
import type { DealCandidate, Task } from "../types";

const when = (e: GoogleEvent): string => (e.all_day ? "Cả ngày" : `${vnTime(e.start)} - ${vnTime(e.end)}`);

/** A meeting of Google Calendar on the Lịch: read only (no drag, no edit); a click opens "Gắn vào deal". [M] tells it from a task. */
export function GoogleChip({ event, onOpen, className, style, children }: { event: GoogleEvent; onOpen: (e: GoogleEvent) => void; className?: string; style?: React.CSSProperties; children?: React.ReactNode }) {
  return (
    <button type="button" style={style} onClick={() => onOpen(event)} data-testid="cal-google" data-event-id={event.id} aria-label={`Họp Google ${event.title}, ${when(event)}. Gắn vào deal`} title={event.title}
      className={cn("pointer-events-auto overflow-hidden rounded-md border border-dashed border-border bg-muted/70 text-left text-xs leading-tight text-muted-foreground hover:border-primary-border hover:bg-primary-soft", className)}>
      {children ?? <span className="block truncate"><span className="font-semibold">[M]</span> {event.title}</span>}
    </button>
  );
}

/** "Gắn vào deal": pick a deal the person sees; the server makes a Họp task with the time and name of the meeting and sticks it to the deal. Pressing again returns the same task. */
export function GoogleDealDialog({ event, onClose }: { event: GoogleEvent; onClose: () => void }) {
  const qc = useQueryClient();
  const [deal, setDeal] = useState<DealCandidate | null>(null);
  const make = useMutation({
    mutationFn: (d: DealCandidate) => api<Task>("POST", `/workspace/google/events/${event.id}/meeting`, { row_table_id: d.table_id, row_id: d.row_id }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: [WS] }); notify.ok("Đã tạo việc Họp gắn vào deal"); onClose(); },
  });
  return (
    <Modal title="Gắn họp vào deal" open onClose={onClose}>
      <div className="flex flex-col gap-3" data-testid="google-deal-dialog">
        <div className="min-w-0 rounded-lg bg-muted/60 px-3 py-2 text-sm">
          <div className="font-medium [overflow-wrap:anywhere]">{event.title}</div>
          <div className="text-xs tabular-nums text-muted-foreground">{vnDateOf(event.start).split("-").reverse().join("/")} · {when(event)}</div>
        </div>
        {deal ? <div><DealChip name={dealText(deal)} onDrop={() => setDeal(null)} /></div> : <DealSearch autoFocus onPick={setDeal} />}
        <ErrorText error={make.error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Đóng</Button>
          <Button disabled={!deal} loading={make.isPending} onClick={() => deal && make.mutate(deal)} data-testid="google-deal-save">Gắn vào deal</Button>
        </div>
      </div>
    </Modal>
  );
}
