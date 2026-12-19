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
import { dayLabel, heatTone, hoursText, privateText, type HeatTone, type Range, type StaffWorkload, type StaffWorkloadRow } from "./workload-model";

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

/** Heat map columns: the person, one cell a day, then the two counts that need a look. The row scrolls sideways under 640px. */
const GRID = (n: number): React.CSSProperties => ({ gridTemplateColumns: `minmax(9.5rem,12rem) repeat(${n}, minmax(2.25rem,1fr)) 3.5rem 3.5rem` });
const HEAT: Record<HeatTone, string> = {
  off: "border-border-soft bg-muted/40 text-muted-foreground",
  ok: "border-ok-border bg-ok-bg text-ok",
  busy: "border-warn-border bg-warn-bg text-warn",
  over: "border-bad-border bg-bad-bg text-bad",
};
const HEAT_NAME: Record<HeatTone, string> = { off: "Không có việc cần xếp", ok: "Dưới 80% sức chứa", busy: "Từ 80% đến 100% sức chứa", over: "Vượt giờ làm" };

function PersonRow({ row, shifts, fallback, open, openDate, onPick, onToggle, onSet, onOpen }: { row: StaffWorkloadRow; shifts: Range[]; fallback: Range; open: boolean; openDate: string | null; onPick: (date: string) => void; onToggle: () => void; onSet: (userId: string, shift: Range | null) => void; onOpen: (id: string) => void }) {
  const over = row.overloaded_days > 0;
  return (
    <section className="border-b border-border-soft last:border-b-0" data-testid="staff-workload-person" aria-label={row.full_name}>
      <div className="grid items-center gap-1 px-3 py-1.5" style={GRID(row.days.length)}>
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-11 min-w-0 items-center gap-2 text-left sm:min-h-10">
          <ChevronDown size={14} aria-hidden className={cn("shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} />
          <Avatar name={row.full_name} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{row.full_name}</span>
            <span className="block truncate text-xs tabular-nums text-muted-foreground" data-testid="staff-workload-fill" title="Giờ việc và họp so với sức chứa trong 14 ngày">{hoursText(row.planned_min)} / {hoursText(row.capacity_min)}{row.private_min > 0 && ` · ${privateText(row.private_min)}`}</span>
          </span>
        </button>
        {row.days.map((d) => {
          const tone = heatTone(d);
          const text = `${dayLabel(d.date).weekday} ${dayLabel(d.date).dm}: ${hoursText(d.planned_minutes)} / ${hoursText(d.capacity_minutes)} (${HEAT_NAME[tone]})`;
          return (
            <button key={d.date} type="button" onClick={() => onPick(d.date)} title={text} aria-label={`${row.full_name}, ${text}`} data-testid="staff-heat-cell" data-tone={tone}
              className={cn("flex h-10 min-w-0 items-center justify-center rounded-lg border text-xs font-medium tabular-nums", HEAT[tone], open && openDate === d.date && "ring-1 ring-primary")}>
              {tone === "off" ? "–" : hoursText(d.planned_minutes)}
            </button>
          );
        })}
        <span className={cn("text-right text-sm tabular-nums", over ? "font-semibold text-bad" : "text-muted-foreground")} title="Số ngày vượt giờ làm trong 14 ngày" data-testid="staff-workload-counts">{row.overloaded_days}<span className="sr-only"> ngày vượt</span></span>
        <span className={cn("text-right text-sm tabular-nums", row.overdue > 0 ? "font-semibold text-bad" : "text-muted-foreground")} title="Việc mở quá hạn">{row.overdue}<span className="sr-only"> quá hạn</span></span>
      </div>
      {open && (
        <div className="flex flex-col gap-3 px-3 pb-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
            <span title="Việc tính theo giờ mặc định">{row.no_estimate} chưa có giờ dự kiến</span>
            <span title="Việc mở chưa có thời hạn">{row.unscheduled} chưa có hạn</span>
            <span className="flex-1" />
            <ShiftSelect row={row} shifts={shifts} fallback={fallback} onSet={onSet} />
          </div>
          <WorkloadView key={openDate ?? ""} personId={row.id} onOpen={onOpen} initialDate={openDate ?? undefined} />
        </div>
      )}
    </section>
  );
}

function HeatHeader({ days }: { days: string[] }) {
  return (
    <div className="grid items-end gap-1 px-3 pb-1 pt-2 text-[11px] text-muted-foreground" style={GRID(days.length)}>
      <span>Người</span>
      {days.map((d) => <span key={d} className="text-center leading-tight"><span className="block">{dayLabel(d).weekday}</span><span className="block tabular-nums">{dayLabel(d).dm}</span></span>)}
      <span className="text-right" title="Số ngày vượt giờ làm">Vượt</span>
      <span className="text-right">Quá hạn</span>
    </div>
  );
}

function HeatLegend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 px-3 pb-2 text-[11px] text-muted-foreground" aria-label="Chú giải màu">
      {(["ok", "busy", "over"] as const).map((t) => <li key={t} className="flex items-center gap-1.5"><span className={cn("size-3 rounded border", HEAT[t])} aria-hidden />{t === "ok" ? "Dưới 80%" : t === "busy" ? "80% đến 100%" : "Quá tải"}</li>)}
    </ul>
  );
}

/** Tab Workload of "Nhân viên của tôi" (design 4.2, 8.1): a heat map of people by day, 20 people a page; a cell opens the person's Workload at that day, read only. */
export function StaffWorkloadTab({ onOpen }: { onOpen: (id: string) => void }) {
  const [page, setPage] = useState(1);
  const q = useStaffWorkload(page);
  const cfg = useWorkloadConfig();
  const act = useAct();
  const [openId, setOpenId] = useState<string | null>(null);
  const [openDate, setOpenDate] = useState<string | null>(null);
  const setShift = (userId: string, shift: Range | null) => void act(() => put("/workspace/workload/shift", { user_id: userId, shift }));
  const data: StaffWorkload | undefined = q.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  // Sat and Sun are hidden (mockup) unless somebody has planned work or capacity that day, so no data is lost.
  const shown = new Set((data?.people ?? []).flatMap((p) => p.days).filter((d) => ![0, 6].includes(new Date(`${d.date}T00:00:00Z`).getUTCDay()) || d.planned_minutes > 0 || d.capacity_minutes > 0).map((d) => d.date));
  const people = (data?.people ?? []).map((p) => ({ ...p, days: p.days.filter((d) => shown.has(d.date)) }));
  const dates = people[0]?.days.map((d) => d.date) ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="screen-staff-workload">
      <div className="contain-scroll-y relative min-h-0 flex-1 overflow-auto rounded-card bg-card shadow-surface"> {/* relative: the sr-only spans of the rows are absolute and would otherwise stretch the page, not this box */}
        <div className="min-w-[44rem]">
          {q.isLoading ? <div className="flex flex-col gap-2 p-3"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
            : q.isError && q.data === undefined ? <ErrorState error={q.error} onRetry={() => void q.refetch()} />
            : (data?.people ?? []).length === 0 ? <EmptyState title="Chưa có nhân viên nào" />
            : <>
              <HeatHeader days={dates} />
              {people.map((r) => <PersonRow key={r.id} row={r} shifts={cfg.data?.shifts ?? []} fallback={cfg.data?.default_shift ?? r.shift} open={openId === r.id} openDate={openDate}
                onPick={(date) => { setOpenId(r.id); setOpenDate(date); }} onToggle={() => { setOpenId(openId === r.id ? null : r.id); setOpenDate(null); }} onSet={setShift} onOpen={onOpen} />)}
              <HeatLegend />
            </>}
        </div>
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
