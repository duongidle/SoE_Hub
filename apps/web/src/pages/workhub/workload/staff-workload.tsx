import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Button, Select } from "@/components/ui/form";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar } from "@/components/ui/person";
import { cn } from "@/lib/utils";
import { put, useAct } from "../api";
import { useStaffWorkload, useWorkloadConfig } from "./use-workload";
import { WorkloadView } from "./workload-screen";
import { hoursText, privateText, type Range, type StaffWorkload, type StaffWorkloadRow } from "./workload-model";

const shiftKey = (s: Range): string => `${s.start}-${s.end}`;
const shiftText = (s: Range): string => `${s.start} - ${s.end}`;

/** The shift of a person: one of the shifts of the settings, or the default. Leaders set it for their staff, Managers for everyone in the tree (the server checks). */
function ShiftSelect({ row, shifts, fallback, onSet }: { row: StaffWorkloadRow; shifts: Range[]; fallback: Range; onSet: (userId: string, shift: Range | null) => void }) {
  const value = row.shift.is_default ? "" : shiftKey(row.shift);
  const known = row.shift.is_default || shifts.some((s) => shiftKey(s) === value);
  return (
    <Select value={value} onChange={(e) => onSet(row.id, e.target.value ? (shifts.find((s) => shiftKey(s) === e.target.value) ?? null) : null)} aria-label={`Ca làm của ${row.full_name}`} className="!w-auto" data-testid="staff-shift">
      <option value="">Mặc định ({shiftText(fallback)})</option>
      {!known && <option value={value}>{shiftText(row.shift)} (ca đã bỏ)</option>}
      {shifts.map((s) => <option key={shiftKey(s)} value={shiftKey(s)}>{shiftText(s)}</option>)}
    </Select>
  );
}

function PersonRow({ row, shifts, fallback, open, onToggle, onSet, onOpen }: { row: StaffWorkloadRow; shifts: Range[]; fallback: Range; open: boolean; onToggle: () => void; onSet: (userId: string, shift: Range | null) => void; onOpen: (id: string) => void }) {
  const pct = row.capacity_min > 0 ? Math.min(100, Math.round((row.planned_min / row.capacity_min) * 100)) : 0;
  const over = row.overloaded_days > 0;
  return (
    <section className="border-b border-border-soft last:border-b-0" data-testid="staff-workload-person" aria-label={row.full_name}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5">
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-11 min-w-0 flex-1 basis-48 items-center gap-2 text-left sm:min-h-10">
          <ChevronDown size={14} aria-hidden className={cn("shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} />
          <Avatar name={row.full_name} />
          <span className="min-w-0 truncate text-sm font-medium">{row.full_name}</span>
        </button>
        <div className="flex min-w-[9rem] flex-1 basis-40 flex-col gap-1" title="Giờ đã xếp so với sức chứa trong 14 ngày">
          <span className="h-1.5 w-full overflow-hidden rounded-full bg-border/60"><span className={cn("block h-full rounded-full", over ? "bg-bad" : pct >= 90 ? "bg-warn" : "bg-primary")} style={{ width: `${pct}%` }} /></span>
          <span className="text-xs tabular-nums text-muted-foreground" data-testid="staff-workload-fill">{hoursText(row.planned_min)} / {hoursText(row.capacity_min)}{row.private_min > 0 && ` · ${privateText(row.private_min)}`}</span>
        </div>
        <ul className="flex min-w-0 flex-wrap items-center gap-x-3 text-xs tabular-nums text-muted-foreground" data-testid="staff-workload-counts">
          <li className={cn(over && "font-medium text-bad")} title="Số ngày quá tải trong 14 ngày">{row.overloaded_days} ngày quá tải</li>
          <li title="Việc tính theo giờ mặc định">{row.no_estimate} chưa ước giờ</li>
          <li title="Việc mở chưa có thời hạn">{row.unscheduled} chưa có hạn</li>
          <li className={cn(row.overdue > 0 && "font-medium text-bad")}>{row.overdue} quá hạn</li>
        </ul>
        <ShiftSelect row={row} shifts={shifts} fallback={fallback} onSet={onSet} />
      </div>
      {open && <div className="px-3 pb-3"><WorkloadView personId={row.id} onOpen={onOpen} /></div>}
    </section>
  );
}

/** Tab Workload of "Nhân viên của tôi" (design 4.2, 8.1): a line per person, 20 a page; a person opens into the same 14 days I see for myself, read only. */
export function StaffWorkloadTab({ onOpen }: { onOpen: (id: string) => void }) {
  const [page, setPage] = useState(1);
  const q = useStaffWorkload(page);
  const cfg = useWorkloadConfig();
  const act = useAct();
  const [openId, setOpenId] = useState<string | null>(null);
  const setShift = (userId: string, shift: Range | null) => void act(() => put("/workspace/workload/shift", { user_id: userId, shift }));
  const data: StaffWorkload | undefined = q.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="screen-staff-workload">
      <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto rounded-card border border-border bg-card shadow-card">
        {q.isLoading ? <div className="p-3"><Skeleton className="h-10 w-full" /></div>
          : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          : (data?.people ?? []).length === 0 ? <EmptyState title="Chưa có nhân viên nào" />
          : data!.people.map((r) => <PersonRow key={r.id} row={r} shifts={cfg.data?.shifts ?? []} fallback={cfg.data?.default_shift ?? r.shift} open={openId === r.id} onToggle={() => setOpenId(openId === r.id ? null : r.id)} onSet={setShift} onOpen={onOpen} />)}
      </div>
      {data && pages > 1 && (
        <div className="flex items-center justify-center gap-3 text-sm" data-testid="staff-workload-pages">
          <Button variant="secondary" disabled={page <= 1} onClick={() => { setPage(page - 1); setOpenId(null); }}>Trang trước</Button>
          <span className="tabular-nums text-muted-foreground">Trang {data.page}/{pages} · {data.total} người</span>
          <Button variant="secondary" disabled={page >= pages} onClick={() => { setPage(page + 1); setOpenId(null); }}>Trang sau</Button>
        </div>
      )}
    </div>
  );
}
