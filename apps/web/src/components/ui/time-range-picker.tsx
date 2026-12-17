import { useQuery } from "@tanstack/react-query";
import { formatDate, parseLocaleDate } from "@soe/shared";
import { CalendarRange, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Button, Input } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { dhKeys, resolveTimeRange } from "@/lib/datahub/api";
import { addMonths, betweenOf, isoDay, monthWeeks, quarterMonths, rangeLabel, sameRange, stepRange, toPeriod, type PeriodRange, type PickerRange } from "@/lib/datahub/time-ui";
import { cn } from "@/lib/utils";

/**
 * The one time-range picker of the app (design module12 12H-72): a button that shows the range ("Tháng 8/2023") with ‹ › to step a period, and a
 * two-column panel: quick ranges on the left, Tháng | Quý | Năm | Khoảng ngày on the right. A choice applies at once. It only reads and writes
 * the ranges the server already understands (`TimeRange`, plus the dashboard's `last_n_months`); the days come from the server.
 */

export interface QuickRange { id: string; label: string; value: PickerRange | undefined }
export const QUICK_RANGES: QuickRange[] = [
  { id: "all", label: "Mọi thời gian", value: undefined },
  { id: "d7", label: "7 ngày qua", value: { kind: "preset", preset: "last_n_days", n: 7 } },
  { id: "d30", label: "30 ngày qua", value: { kind: "preset", preset: "last_n_days", n: 30 } },
  { id: "this_month", label: "Tháng này", value: { kind: "preset", preset: "this_month" } },
  { id: "last_month", label: "Tháng trước", value: { kind: "preset", preset: "last_month" } },
  { id: "this_quarter", label: "Quý này", value: { kind: "preset", preset: "this_quarter" } },
  { id: "last_quarter", label: "Quý trước", value: { kind: "preset", preset: "last_quarter" } },
  { id: "this_year", label: "Năm nay", value: { kind: "preset", preset: "this_year" } },
  { id: "last_year", label: "Năm trước", value: { kind: "preset", preset: "last_year" } },
  { id: "m6", label: "6 tháng gần nhất", value: { kind: "last_n_months", n: 6 } },
  { id: "m9", label: "9 tháng gần nhất", value: { kind: "last_n_months", n: 9 } },
  { id: "m12", label: "12 tháng gần nhất", value: { kind: "last_n_months", n: 12 } },
];
/** The quick ranges every server table understands (no "last N months", which only metrics know). */
export const TABLE_QUICK = ["all", "d7", "d30", "this_month", "last_month", "this_quarter", "last_quarter", "this_year", "last_year"];

export type PickerMode = "month" | "quarter" | "year" | "range";
const MODE_LABEL: Record<PickerMode, string> = { month: "Tháng", quarter: "Quý", year: "Năm", range: "Khoảng ngày" };
const MONTH_NAMES = ["Th 1", "Th 2", "Th 3", "Th 4", "Th 5", "Th 6", "Th 7", "Th 8", "Th 9", "Th 10", "Th 11", "Th 12"];
const WEEKDAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const YEARS_PER_PAGE = 12;

/** Today and where it falls (calendar month, fiscal quarter and year), as the server answers; `undefined` while loading. */
export function useTodayInfo() {
  return useQuery({ queryKey: dhKeys.timeRange({ kind: "preset", preset: "today" }), queryFn: () => resolveTimeRange({ kind: "preset", preset: "today" }), staleTime: 60_000 }).data;
}

const cell = "inline-flex cursor-pointer items-center justify-center rounded-lg border text-[13px] transition-colors duration-[130ms]";
const cellOff = "border-transparent text-foreground hover:bg-muted";
const cellOn = "border-primary-border bg-primary-soft font-semibold text-primary";
const cellNow = "border-border";

function Nav({ title, onPrev, onNext, prevLabel, nextLabel, hidePrev, hideNext }: { title: string; onPrev: () => void; onNext: () => void; prevLabel: string; nextLabel: string; hidePrev?: boolean; hideNext?: boolean }) {
  return (
    <div className="flex items-center gap-1">
      <Button variant="ghost" className={cn("!px-1.5", hidePrev && "invisible")} aria-label={prevLabel} data-testid="time-prev" onClick={onPrev}><ChevronLeft size={16} aria-hidden /></Button>
      <span className="min-w-0 flex-1 text-center text-[13px] font-semibold tabular-nums" data-testid="time-nav-title">{title}</span>
      <Button variant="ghost" className={cn("!px-1.5", hideNext && "invisible")} aria-label={nextLabel} data-testid="time-next" onClick={onNext}><ChevronRight size={16} aria-hidden /></Button>
    </div>
  );
}

export function MonthCalendar({ year, month, from, to, onPick, onPrev, onNext, nextPhoneOnly }: { year: number; month: number; from: string | null; to: string | null; onPick: (iso: string) => void; onPrev?: () => void; onNext?: () => void; nextPhoneOnly?: boolean }) {
  const arrow = "!min-h-7 !min-w-7 !px-0 sm:!min-h-7";
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex items-center">
        {onPrev ? <Button variant="ghost" className={arrow} aria-label="Tháng trước" data-testid="time-prev" onClick={onPrev}><ChevronLeft size={16} aria-hidden /></Button> : <span className="size-7" aria-hidden />}
        <p className="min-w-0 flex-1 text-center text-[13px] font-semibold tabular-nums">Tháng {month}/{year}</p>
        {onNext ? <Button variant="ghost" className={cn(arrow, nextPhoneOnly && "sm:hidden")} aria-label="Tháng sau" data-testid="time-next" onClick={onNext}><ChevronRight size={16} aria-hidden /></Button> : <span className="size-7" aria-hidden />}
      </div>
      <div className="mt-1 grid grid-cols-7 text-center text-[11px] text-faint">{WEEKDAYS.map((w) => <span key={w}>{w}</span>)}</div>
      {monthWeeks(year, month).map((week, i) => (
        <div key={i} className="grid grid-cols-7">
          {week.map((d, k) => {
            if (!d) return <span key={k} />;
            const edge = d === from || d === to;
            const inside = !!from && !!to && d > from && d < to;
            return (
              <button key={d} type="button" aria-label={formatDate(d)} aria-pressed={edge || inside} data-testid={`time-day-${d}`} onClick={() => onPick(d)}
                className={cn("mx-auto h-8 w-full max-w-8 cursor-pointer rounded-lg text-[13px] tabular-nums transition-colors duration-[130ms]", edge ? "bg-primary font-semibold text-primary-foreground" : inside ? "bg-primary-soft text-primary" : "text-foreground hover:bg-muted")}>
                {Number(d.slice(8))}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function RangeMode({ value, onChange, today }: { value: PickerRange | undefined; onChange: (r: PickerRange) => void; today: string | undefined }) {
  const initial = value?.kind === "between" ? value : { from: null, to: null };
  const anchor = initial.from ?? today ?? isoDay(new Date().getFullYear(), new Date().getMonth(), 1);
  const [view, setView] = useState({ year: Number(anchor.slice(0, 4)), month: Number(anchor.slice(5, 7)) });
  const [draft, setDraft] = useState<{ from: string | null; to: string | null }>({ from: initial.from ?? null, to: initial.to ?? null });
  const [text, setText] = useState({ from: draft.from ? formatDate(draft.from) : "", to: draft.to ? formatDate(draft.to) : "" });
  const next = addMonths(view.year, view.month, 1);
  const commit = (from: string | null, to: string | null) => {
    setDraft({ from, to });
    setText({ from: from ? formatDate(from) : "", to: to ? formatDate(to) : "" });
    if (from && to) onChange({ kind: "between", from, to });
  };
  const pick = (d: string) => {
    if (draft.from && !draft.to) { const r = betweenOf(draft.from, d); commit(r.from ?? null, r.to ?? null); }
    else commit(d, null);
  };
  const typed = (side: "from" | "to", v: string) => {
    setText((t) => ({ ...t, [side]: v }));
    const iso = v.trim() === "" ? null : parseLocaleDate(v);
    if (v.trim() !== "" && !iso) return;
    const d = { ...draft, [side]: iso };
    setDraft(d);
    if (iso) setView({ year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)) });
    if (d.from && d.to && d.from <= d.to) onChange({ kind: "between", from: d.from, to: d.to });
  };
  const bad = (v: string) => v.trim() !== "" && !parseLocaleDate(v);
  const order = draft.from && draft.to && draft.from > draft.to;
  return (
    <div className="flex flex-col gap-2" data-testid="time-range-mode">
      <div className="flex items-center gap-2">
        <Input aria-label="Từ ngày" className="!min-h-9 min-w-0 flex-1 sm:!min-h-8 sm:!text-[13px]" inputMode="numeric" placeholder="dd/mm/yyyy" value={text.from} aria-invalid={bad(text.from) || !!order} onChange={(e) => typed("from", e.target.value)} data-testid="time-from" />
        <span className="text-muted-foreground" aria-hidden>–</span>
        <Input aria-label="Đến ngày" className="!min-h-9 min-w-0 flex-1 sm:!min-h-8 sm:!text-[13px]" inputMode="numeric" placeholder="dd/mm/yyyy" value={text.to} aria-invalid={bad(text.to) || !!order} onChange={(e) => typed("to", e.target.value)} data-testid="time-to" />
      </div>
      {(bad(text.from) || bad(text.to)) && <p role="alert" className="text-xs text-bad">Nhập dạng dd/mm/yyyy, ví dụ 18/11/2026.</p>}
      {order && <p role="alert" className="text-xs text-bad">Ngày bắt đầu phải trước hoặc cùng ngày kết thúc.</p>}
      <div className="flex gap-3">
        <MonthCalendar year={view.year} month={view.month} from={draft.from} to={draft.to} onPick={pick} onPrev={() => setView(addMonths(view.year, view.month, -1))} onNext={() => setView(addMonths(view.year, view.month, 1))} nextPhoneOnly />
        <div className="hidden min-w-0 flex-1 sm:flex"><MonthCalendar year={next.year} month={next.month} from={draft.from} to={draft.to} onPick={pick} onNext={() => setView(addMonths(view.year, view.month, 1))} /></div>
      </div>
    </div>
  );
}

/**
 * The panel itself, without a button or popover (the Deal period button puts its own rules under it).
 * `concrete`: a relative month / quarter / year choice is turned into the specific period before it is reported (Quản lý Deal keeps specific periods).
 */
export function TimeRangePanel({ value, onChange, quick = QUICK_RANGES.map((q) => q.id), modes = ["month", "quarter", "year", "range"], concrete }: {
  value: PickerRange | undefined;
  /** `undefined` is "Mọi thời gian". */
  onChange: (range: PickerRange | undefined) => void;
  quick?: string[];
  modes?: PickerMode[];
  concrete?: boolean;
}) {
  const info = useTodayInfo();
  const startMode = (): PickerMode => {
    if (value?.kind === "between") return modes.includes("range") ? "range" : modes[0]!;
    const p = info ? toPeriod(value, info) : value?.kind === "period" ? value : null;
    return p && modes.includes(p.unit) ? p.unit : value?.kind === "preset" && /quarter/.test(value.preset) ? "quarter" : value?.kind === "preset" && /year/.test(value.preset) ? "year" : modes[0]!;
  };
  const [mode, setMode] = useState<PickerMode>(startMode);
  const nowYear = info?.year ?? new Date().getFullYear();
  const selected = info ? toPeriod(value, info) : value?.kind === "period" ? value : null;
  const [year, setYear] = useState(selected?.year ?? nowYear);
  const [page, setPage] = useState((selected?.year ?? nowYear) - 7);
  const fiscal = info?.fiscal_start_month ?? 1;
  const choosePeriod = (unit: PeriodRange["unit"], y: number, index?: number) => onChange({ kind: "period", unit, year: y, index });
  const quickItems = QUICK_RANGES.filter((q) => quick.includes(q.id));
  const pickQuick = (q: QuickRange) => {
    if (q.value && concrete && info) { const p = toPeriod(q.value, info); if (p) return onChange(p); }
    onChange(q.value);
  };
  const on = (unit: PeriodRange["unit"], y: number, index?: number) => selected?.unit === unit && selected.year === y && (unit === "year" || (selected.index ?? 1) === index);
  const thisMonth = info?.month;
  return (
    <div className="flex flex-col gap-3 sm:flex-row" data-testid="time-panel">
      <div className="flex shrink-0 flex-wrap gap-1.5 sm:w-[150px] sm:flex-col sm:gap-0 sm:border-r sm:border-border-soft sm:pr-3" role="group" aria-label="Mốc nhanh">
        {quickItems.map((q) => {
          const active = sameRange(value, q.value, info);
          return (
            <button key={q.id} type="button" aria-pressed={active} data-testid={`time-quick-${q.id}`} onClick={() => pickQuick(q)}
              className={cn("min-h-9 cursor-pointer whitespace-nowrap rounded-full border px-3 text-xs transition-colors duration-[130ms] sm:min-h-[30px] sm:justify-start sm:rounded-lg sm:border-transparent sm:text-left sm:text-[13px]", active ? "border-primary-border bg-primary-soft font-medium text-primary sm:!border-transparent" : "border-border font-normal text-foreground hover:bg-muted sm:border-transparent")}>
              {q.label}
            </button>
          );
        })}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {modes.length > 1 && <Segmented<PickerMode> fill label="Loại khoảng" role="tab" value={mode} onChange={setMode} testid="time-modes" items={modes.map((m) => ({ value: m, label: MODE_LABEL[m], testid: `time-mode-${m}` }))} />}
        {mode === "month" && (
          <div className="flex flex-col gap-2" data-testid="time-month-mode">
            <Nav title={String(year)} prevLabel="Năm trước" nextLabel="Năm sau" onPrev={() => setYear(year - 1)} onNext={() => setYear(year + 1)} />
            <div className="grid grid-cols-3 gap-1 sm:grid-cols-4">
              {MONTH_NAMES.map((n, i) => <button key={n} type="button" aria-pressed={on("month", year, i + 1)} data-testid={`time-month-${i + 1}`} onClick={() => choosePeriod("month", year, i + 1)} className={cn(cell, "h-9 sm:h-8", on("month", year, i + 1) ? cellOn : year === info?.year && thisMonth === i + 1 ? cellNow : cellOff)}>{n}</button>)}
            </div>
          </div>
        )}
        {mode === "quarter" && (
          <div className="flex flex-col gap-2" data-testid="time-quarter-mode">
            <Nav title={String(year)} prevLabel="Năm trước" nextLabel="Năm sau" onPrev={() => setYear(year - 1)} onNext={() => setYear(year + 1)} />
            <div className="grid grid-cols-2 gap-1">
              {[1, 2, 3, 4].map((q) => {
                const ms = quarterMonths(q, fiscal);
                return (
                  <button key={q} type="button" aria-pressed={on("quarter", year, q)} data-testid={`time-quarter-${q}`} onClick={() => choosePeriod("quarter", year, q)} className={cn(cell, "h-11 flex-col", on("quarter", year, q) ? cellOn : year === info?.fiscal_year && q === info?.fiscal_quarter ? cellNow : cellOff)}>
                    <span>Quý {q}</span>
                    <span className="text-[11px] font-normal text-muted-foreground">Th {ms[0]}–{ms[2]}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {mode === "year" && (
          <div className="flex flex-col gap-2" data-testid="time-year-mode">
            <Nav title={`${page} – ${page + YEARS_PER_PAGE - 1}`} prevLabel="Trang năm trước" nextLabel="Trang năm sau" onPrev={() => setPage(page - YEARS_PER_PAGE)} onNext={() => setPage(page + YEARS_PER_PAGE)} />
            <div className="grid grid-cols-3 gap-1 sm:grid-cols-4">
              {Array.from({ length: YEARS_PER_PAGE }, (_, i) => page + i).map((y) => <button key={y} type="button" aria-pressed={on("year", y)} data-testid={`time-year-${y}`} onClick={() => choosePeriod("year", y)} className={cn(cell, "h-9 tabular-nums sm:h-8", on("year", y) ? cellOn : y === info?.fiscal_year ? cellNow : cellOff)}>{y}</button>)}
            </div>
          </div>
        )}
        {mode === "range" && <RangeMode value={value} onChange={onChange} today={info?.today} />}
      </div>
    </div>
  );
}

/**
 * The button: "‹ [📅 Tháng 8/2023 ▾] ›". ‹ › step one period when the range is a month, quarter or year (a relative one becomes the specific
 * period); "Mọi thời gian", days and "N tháng gần nhất" have no arrows. Choosing in the panel applies at once and closes it.
 */
export function TimeRangePicker({ value, onChange, quick, modes, testid = "time-picker", className, label = "Khoảng thời gian", modal, footnote }: {
  value: PickerRange | undefined;
  onChange: (range: PickerRange | undefined) => void;
  quick?: string[];
  modes?: PickerMode[];
  testid?: string;
  className?: string;
  label?: string;
  /** Opened from inside a dialog (see `Popover`). */
  modal?: boolean;
  /** A small muted line under the panel (the dashboard says which date columns the range filters). */
  footnote?: React.ReactNode;
}) {
  const info = useTodayInfo();
  const [open, setOpen] = useState(false);
  const can = !!info && !!toPeriod(value, info);
  const step = (by: 1 | -1) => { const r = info && stepRange(value, by, info); if (r) onChange(r); };
  const arrow = "shrink-0 !rounded-[7px] !px-0 text-muted-foreground sm:!min-h-7 sm:!min-w-6 sm:!py-0 hover:!bg-muted";
  return (
    <div className="inline-flex shrink-0 items-center gap-0.5" data-testid={testid}>
      {can && <Button variant="ghost" className={arrow} aria-label="Kỳ trước" data-testid={`${testid}-prev`} onClick={() => step(-1)}><ChevronLeft size={14} aria-hidden /></Button>}
      <Popover open={open} onOpenChange={setOpen} modal={modal} label={label} align="end" width="w-[38rem]"
        trigger={
          <Button variant="ghost" aria-label={`${label}: ${rangeLabel(value)}`} className={cn("shrink-0 !gap-1.5 !rounded-[7px] !px-2.5 !text-xs sm:!min-h-7 sm:!py-0", value ? "!bg-primary-soft !text-primary" : "hover:!bg-muted", className)}>
            <CalendarRange size={14} aria-hidden className={value ? undefined : "text-faint"} />
            <span data-testid={`${testid}-name`}>{rangeLabel(value)}</span>
            <ChevronDown size={14} aria-hidden className={value ? undefined : "text-faint"} />
          </Button>
        }>
        <TimeRangePanel value={value} onChange={(r) => { onChange(r); setOpen(false); }} quick={quick} modes={modes} />
        {footnote && <p className="mt-2 whitespace-pre-line border-t border-border-soft pt-2 text-xs text-muted-foreground" data-testid={`${testid}-note`}>{footnote}</p>}
      </Popover>
      {can && <Button variant="ghost" className={arrow} aria-label="Kỳ sau" data-testid={`${testid}-next`} onClick={() => step(1)}><ChevronRight size={14} aria-hidden /></Button>}
    </div>
  );
}
