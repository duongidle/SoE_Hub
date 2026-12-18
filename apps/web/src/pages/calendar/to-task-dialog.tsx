import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, ErrorText, Field, Input, Modal, Select } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useInboxPrefs, useMyLists, WS } from "../workhub/api";
import { dealText, DealChip, DealSearch } from "../workhub/row-bits";
import type { DealCandidate, Task } from "../workhub/types";
import { CAL } from "./api";

/** "Tạo việc" on the card of an event: a new task of mine with the name and the hours of the event as Lịch làm; the list, the priority and a deal are optional. */
export function ToTaskDialog({ calendarId, eventId, title, onClose, onDone }: { calendarId: string; eventId: string; title: string; onClose: () => void; onDone: (t: Task) => void }) {
  const qc = useQueryClient();
  const lists = useMyLists();
  const inbox = useInboxPrefs();
  const [name, setName] = useState(title);
  const [listId, setListId] = useState("");
  const [priority, setPriority] = useState("");
  const [deal, setDeal] = useState<DealCandidate | null>(null);
  const make = useMutation({
    mutationFn: () => api<Task>("POST", `/calendar/events/${encodeURIComponent(eventId)}/task`, {
      calendar_id: calendarId, name: name.trim() || undefined, ...(listId ? { list_id: listId } : {}), ...(priority ? { priority } : {}), ...(deal ? { row_table_id: deal.table_id, row_id: deal.row_id } : {}),
    }),
    onSuccess: (t) => { void qc.invalidateQueries({ queryKey: [WS] }); void qc.invalidateQueries({ queryKey: [CAL] }); notify.ok("Đã tạo việc"); onDone(t); },
  });
  return (
    <Modal title="Tạo việc" open onClose={onClose} maxWidth="max-w-md">
      <div className="flex flex-col gap-3" data-testid="to-task-dialog" onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT" && (e.target as HTMLInputElement).type === "text" && name.trim()) { e.preventDefault(); make.mutate(); } }}>
        <Field label="Tên việc"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoFocus aria-label="Tên việc" data-testid="to-task-name" /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="List">
            <Select value={listId} onChange={(e) => setListId(e.target.value)} aria-label="List" data-testid="to-task-list">
              <option value="">{inbox.data?.name ?? "Inbox"}</option>
              {(lists.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
          <Field label="Ưu tiên">
            <Select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Ưu tiên">
              <option value="">Không</option><option value="high">Cao</option><option value="medium">Trung bình</option><option value="low">Thấp</option>
            </Select>
          </Field>
        </div>
        <Field label="Deal" group>{deal ? <div><DealChip name={dealText(deal)} onDrop={() => setDeal(null)} /></div> : <DealSearch onPick={setDeal} />}</Field>
        <ErrorText error={make.error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Huỷ</Button>
          <Button disabled={!name.trim()} loading={make.isPending} onClick={() => make.mutate()} data-testid="to-task-save">Tạo việc</Button>
        </div>
      </div>
    </Modal>
  );
}
