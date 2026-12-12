import { useEffect, useMemo, useState } from "react";
import { Button, Modal, Select } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { patch, taskPath, useAct, useMyLists, useTaskPages } from "./api";
import { DuePicker, PersonSelect, PriorityPicker, quickDays } from "./fields";
import { usePhone } from "./docked";
import { dueText, missingParts, PRIORITY_LABEL, vnToday } from "./model";
import type { Task } from "./types";

const KEYS: Record<string, "high" | "medium" | "low"> = { Digit1: "high", Digit2: "medium", Digit3: "low" };

/**
 * Xử lý Inbox (design 2.1): one task at a time with what it lacks, a key or a click for each answer, then the next. A task with all it needs leaves the Inbox by itself
 * (the server decides), so the next one is always the top of the list; "Bỏ qua" puts it aside for this round. `Alt+1`, `Alt+2`, `Alt+3` set the priority, `Alt+→` skips.
 */
export function InboxProcess({ me, onClose, onOpen, first }: { me: string; onClose: () => void; onOpen: (id: string) => void; /** A phone taps one row: that task is the first of the queue (the sheet slides up from the bottom, Modal does it under 640px). */ first?: string }) {
  const act = useAct();
  const phone = usePhone();
  const q = useTaskPages("inbox-process", "/workspace/inbox", {});
  const lists = useMyLists();
  const [skipped, setSkipped] = useState<string[]>([]);
  const [handled, setHandled] = useState(0);
  const today = vnToday();
  const queue = useMemo(() => {
    const rows = q.rows.filter((t) => !skipped.includes(t.id));
    const at = first ? rows.findIndex((t) => t.id === first) : -1;
    return at > 0 ? [rows[at]!, ...rows.slice(0, at), ...rows.slice(at + 1)] : rows;
  }, [q.rows, skipped, first]);
  const cur: Task | undefined = queue[0];
  const missing = cur ? missingParts(cur) : [];

  const upd = async (body: Record<string, unknown>) => {
    if (!cur) return;
    const before = missingParts(cur).length;
    const r = await act(() => patch(taskPath(cur.id), { ...body, version: cur.version }));
    if (r !== undefined && before > 0) setHandled((n) => n + 1);
  };
  const skip = () => { if (cur) setSkipped((s) => [...s, cur.id]); };

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || !cur) return;
      const p = KEYS[e.code];
      if (p && cur.kind !== "meeting") { e.preventDefault(); void upd({ priority: p }); }
      else if (e.code === "ArrowRight") { e.preventDefault(); skip(); }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });

  return (
    <Modal title="Xử lý Inbox" open onClose={onClose}>
      <div className="flex flex-col gap-4" data-testid="inbox-process">
        {q.isLoading ? <Skeleton className="h-32 w-full" /> : !cur ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center" data-testid="inbox-process-empty">
            <p className="text-base font-medium">{skipped.length > 0 ? `Còn ${skipped.length} việc bạn đã bỏ qua.` : "Inbox đã sạch."}</p>
            {handled > 0 && <p className="text-sm text-muted-foreground">Đã xử lý {handled} việc.</p>}
            <div className="flex gap-2">{skipped.length > 0 && <Button variant="secondary" onClick={() => setSkipped([])}>Xem lại việc đã bỏ qua</Button>}<Button onClick={onClose}>Đóng</Button></div>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-1.5" data-testid="inbox-process-count">
              <p className="flex items-center justify-between text-xs tabular-nums text-muted-foreground"><span>Việc {handled + skipped.length + 1} / {handled + skipped.length + queue.length}</span><span>đã xử lý {handled}</span></p>
              <div role="progressbar" aria-label="Tiến độ xử lý Inbox" aria-valuemin={0} aria-valuemax={handled + skipped.length + queue.length} aria-valuenow={handled + skipped.length} className="h-1 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.round(((handled + skipped.length) / (handled + skipped.length + queue.length)) * 100)}%` }} /></div>
            </div>
            <div>
              <h3 className="text-base font-semibold [overflow-wrap:anywhere]" data-testid="inbox-process-name">{cur.name}</h3>
              <p className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {missing.length > 0 ? <span className="rounded-md bg-warn-bg px-1.5 py-0.5 text-warn">Thiếu {missing.join(", ")}</span> : <span>Đủ thông tin, việc sẽ rời Inbox.</span>}
                {cur.due_date && <span>Hạn {dueText(cur.due_date, cur.due_at, today)}</span>}
                {cur.priority && <span>Ưu tiên {PRIORITY_LABEL[cur.priority]!.toLowerCase()}</span>}
              </p>
            </div>
            <div className="flex flex-col gap-1 text-xs font-medium"><span>Ưu tiên <kbd className="ml-1 font-sans font-normal text-faint">Alt+1 · 2 · 3</kbd></span><PriorityPicker size={phone ? "md" : "sm"} value={cur.priority} disabled={cur.kind === "meeting"} onChange={(v) => void upd({ priority: v })} /></div>
            <label className="flex flex-col gap-1 text-xs font-medium">
              List
              <Select className="min-h-11 sm:min-h-9" value={cur.list_id ?? ""} onChange={(e) => void upd({ list_id: e.target.value || null, section_id: null })} aria-label="List của việc" data-testid="inbox-process-list">
                <option value="">Chưa chọn</option>
                {(lists.data ?? []).filter((l) => l.status === "active" || l.status === "paused").map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </Select>
            </label>
            <div className="flex flex-col gap-1 text-xs font-medium">
              Hạn
              <div className="flex flex-wrap gap-1.5">
                {quickDays(today).map((d) => <Button key={d.label} variant={cur.due_date === d.date ? "primary" : "secondary"} className="!min-h-11 !px-3 text-xs sm:!min-h-9 sm:!px-2.5" onClick={() => void upd({ due_date: d.date })}>{d.label}</Button>)}
                <DuePicker label="Chọn hạn" date={cur.due_date} time={null} onApply={(d, t) => void upd({ due_date: d, due_time: t })} trigger={<Button variant="secondary" className="!min-h-11 !px-3 text-xs sm:!min-h-9 sm:!px-2.5">Chọn ngày…</Button>} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
              Người nhận
              <Button variant={cur.assignee_id === me ? "primary" : "secondary"} className="!min-h-11 !px-3 text-xs sm:!min-h-9 sm:!px-2.5" onClick={() => void upd({ assignee_id: me })}>Tôi</Button>
              <PersonSelect label="Chọn người nhận" meId={me} onPick={(p) => p && void upd({ assignee_id: p.id })} trigger={<Button variant="secondary" className="!min-h-11 !px-3 text-xs sm:!min-h-9 sm:!px-2.5">{cur.assignee_name && cur.assignee_id !== me ? cur.assignee_name : "Người khác…"}</Button>} />
            </div>
            <div className="flex flex-wrap justify-between gap-2 border-t border-border-soft pt-3">
              <Button variant="ghost" onClick={() => { onClose(); onOpen(cur.id); }}>Mở chi tiết</Button>
              <span className="flex gap-2"><Button variant="secondary" onClick={skip} data-testid="inbox-process-skip">Bỏ qua (Alt+→)</Button><Button onClick={() => { if (missing.length > 0) skip(); }} data-testid="inbox-process-next">Lưu, sang việc sau</Button></span>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
