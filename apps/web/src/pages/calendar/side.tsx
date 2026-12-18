import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { modernColor } from "./color-model";
import { weekdayName } from "../workhub/model";
import { monthGrid } from "../workhub/list-views/calendar-model";
import type { CalendarInfo } from "./api";

const monthOf = (d: string): string => d.slice(0, 7);
const step = (m: string, dir: -1 | 1): string => { const t = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + dir, 1)); return t.toISOString().slice(0, 7); };

/** A small month to jump to a day; the days of the period in view are marked. */
export function MiniMonth({ anchor, today, inView, onPick }: { anchor: string; today: string; inView: { from: string; to: string }; onPick: (d: string) => void }) {
  const [shown, setShown] = useState(monthOf(anchor));
  const [seen, setSeen] = useState(anchor);
  if (seen !== anchor) { setSeen(anchor); setShown(monthOf(anchor)); }
  const title = `Tháng ${shown.slice(5, 7)}/${shown.slice(0, 4)}`;
  return (
    <div data-testid="mini-month" aria-label="Lịch tháng" role="group">
      <div className="mb-1 flex items-center justify-between px-1">
        <span className="text-[13px] font-semibold tabular-nums">{title}</span>
        <span className="flex">
          <button type="button" aria-label="Tháng trước" onClick={() => setShown(step(shown, -1))} className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted"><ChevronLeft size={14} aria-hidden /></button>
          <button type="button" aria-label="Tháng sau" onClick={() => setShown(step(shown, 1))} className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted"><ChevronRight size={14} aria-hidden /></button>
        </span>
      </div>
      <div className="grid grid-cols-7 text-center text-[10px] text-faint">{[1, 2, 3, 4, 5, 6, 7].map((w) => <span key={w} className="py-0.5">{weekdayName(w)}</span>)}</div>
      {monthGrid(`${shown}-01`).map((week) => (
        <div key={week[0]} className="grid grid-cols-7">
          {week.map((d) => {
            const inRange = d >= inView.from && d <= inView.to;
            return (
              <button key={d} type="button" onClick={() => onPick(d)} aria-label={`Chọn ngày ${d.slice(8, 10)}/${d.slice(5, 7)}`} aria-current={d === today ? "date" : undefined}
                className={cn("m-px grid h-7 place-items-center rounded-full text-[11px] tabular-nums hover:bg-primary-soft", monthOf(d) !== shown && "text-faint", inRange && "bg-primary-soft", d === today && "bg-primary font-semibold text-primary-foreground hover:bg-primary")}>
                {Number(d.slice(8, 10))}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** My calendars with their Google colours; a tick shows or hides one. */
export function CalendarList({ calendars, onToggle, tasksOn, onTasks, busy }: { calendars: CalendarInfo[]; onToggle: (id: string) => void; tasksOn: boolean; onTasks: (v: boolean) => void; busy?: boolean }) {
  const sorted = [...calendars].sort((a, b) => Number(b.primary) - Number(a.primary) || a.summary.localeCompare(b.summary, "vi"));
  return (
    <section aria-label="Lịch của tôi" className="flex flex-col gap-0.5" data-testid="calendar-list">
      <h3 className="mb-1 px-1 text-[13px] font-semibold">Lịch của tôi</h3>
      {sorted.map((c) => (
        <label key={c.id} className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-1 text-sm hover:bg-muted">
          <input type="checkbox" checked={c.selected} disabled={busy} onChange={() => onToggle(c.id)} style={{ accentColor: modernColor(c.color) }} className="size-4 shrink-0" data-testid="calendar-tick" />
          <span className="min-w-0 truncate">{c.summary}</span>
        </label>
      ))}
      <label className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-1 text-sm hover:bg-muted">
        <input type="checkbox" checked={tasksOn} onChange={(e) => onTasks(e.target.checked)} className="size-4 shrink-0" data-testid="tasks-tick" />
        <span className="min-w-0 truncate">Việc Workhub</span>
      </label>
    </section>
  );
}
