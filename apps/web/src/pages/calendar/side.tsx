import { Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, X } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { textOn } from "./color-model";
import type { useOverlay } from "./people";
import { weekdayName } from "../workhub/model";
import { monthGrid } from "./calendar-model";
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
          <button type="button" aria-label="Tháng trước" onClick={() => setShown(step(shown, -1))} className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-border/60"><ChevronLeft size={14} aria-hidden /></button>
          <button type="button" aria-label="Tháng sau" onClick={() => setShown(step(shown, 1))} className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-border/60"><ChevronRight size={14} aria-hidden /></button>
        </span>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] text-muted-foreground">{[1, 2, 3, 4, 5, 6, 7].map((w) => <span key={w} className="py-0.5">{weekdayName(w)}</span>)}</div>
      {monthGrid(`${shown}-01`).map((week) => (
        <div key={week[0]} className="grid grid-cols-7">
          {week.map((d) => {
            const inRange = d >= inView.from && d <= inView.to;
            return (
              <button key={d} type="button" onClick={() => onPick(d)} aria-label={`Chọn ngày ${d.slice(8, 10)}/${d.slice(5, 7)}`} aria-current={d === today ? "date" : undefined}
                className={cn("m-px grid h-7 place-items-center rounded-full text-[11px] tabular-nums hover:bg-primary-soft", monthOf(d) !== shown && "text-muted-foreground/60", inRange && "bg-primary-soft", d === today && "bg-primary font-semibold text-primary-foreground hover:bg-primary")}>
                {Number(d.slice(8, 10))}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Google-style tick: a real checkbox (keyboard and screen reader work), drawn as a box with the border of the calendar colour, solid with a tick when on. */
function Tick({ checked, onChange, color, label, disabled, testid }: { checked: boolean; onChange: () => void; color: string; label: string; disabled?: boolean; testid: string }) {
  return (
    <span className="relative grid size-[18px] shrink-0 place-items-center">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={onChange} aria-label={label} data-testid={testid}
        className="peer absolute inset-0 size-full cursor-pointer appearance-none rounded-[4px] border-2 bg-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default"
        style={{ borderColor: color, backgroundColor: checked ? color : undefined }} />
      {checked && <Check size={13} strokeWidth={3} aria-hidden className="pointer-events-none relative" style={{ color: textOn(color) }} />}
    </span>
  );
}

/** A group of the left column that folds (the arrow at the right of the title); the state is remembered in this browser. */
export function Group({ id, title, testid, count, children }: { id: string; title: string; testid: string; count?: number; children: React.ReactNode }) {
  const key = `soe.calendar.fold.${id}`;
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(key) !== "1"; } catch { return true; } });
  const flip = () => { setOpen(!open); try { localStorage.setItem(key, open ? "1" : "0"); } catch { /* private mode: the group just does not remember */ } };
  return (
    <section aria-label={title} className="flex flex-col gap-0.5" data-testid={testid}>
      <div className="mb-1 flex items-center justify-between px-1">
        <h3 className="text-[13px] font-semibold">{title}{count !== undefined && <span className="ml-1.5 font-normal tabular-nums text-muted-foreground" data-testid="group-count">{count}</span>}</h3>
        <button type="button" onClick={flip} aria-expanded={open} aria-label={`${open ? "Thu gọn" : "Mở"} ${title}`} className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-border/60" data-testid={`${testid}-fold`}>
          {open ? <ChevronUp size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}
        </button>
      </div>
      {open && children}
    </section>
  );
}

const ROW = "flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-1 text-sm hover:bg-border/60";

/**
 * The left column like Google Calendar (10U-G): "Lịch của tôi" (my calendars and the tasks of Workhub, all of ONE colour) and "Lịch khác" (calendars I subscribed to in Google and the people
 * I looked up, each its own colour; read live and never kept). A name that Google gives as an email shows the person's name; the email is the tooltip.
 */
export function CalendarList({ calendars, onToggle, tasksOn, onTasks, busy, mine, o }: { calendars: CalendarInfo[]; onToggle: (id: string) => void; tasksOn: boolean; onTasks: (v: boolean) => void; busy?: boolean; mine: string; o: ReturnType<typeof useOverlay> }) {
  const own = calendars.filter((c) => c.owned).sort((a, b) => Number(b.primary) - Number(a.primary) || a.summary.localeCompare(b.summary, "vi"));
  return (
    <>
      <Group id="mine" title="Lịch của tôi" testid="calendar-list">
        {own.map((c) => (
          <label key={c.id} className={ROW} title={c.id.includes("@") ? c.id : undefined}>
            <Tick checked={c.selected} disabled={busy} onChange={() => onToggle(c.id)} color={mine} label={c.summary} testid="calendar-tick" />
            <span className="min-w-0 truncate">{c.summary}</span>
          </label>
        ))}
        <label className={ROW}>
          <Tick checked={tasksOn} onChange={() => onTasks(!tasksOn)} color={mine} label="Việc Workhub" testid="tasks-tick" />
          <span className="min-w-0 truncate">Việc Workhub</span>
        </label>
      </Group>
      {o.rows.length > 0 && (
        <Group id="other" title="Lịch khác" testid="people-list">
          {o.rows.map((r) => {
            const a = o.access.get(r.email)?.access;
            return (
              <div key={r.email} className={cn(ROW, "group")} data-testid="people-row" data-email={r.email} title={r.email.includes("@") ? r.email : undefined}>
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                  <Tick checked={r.ticked} onChange={() => o.toggle(r)} color={r.color} label={`Hiện lịch của ${r.name}`} testid="people-tick" />
                  <span className="flex min-w-0 flex-1 flex-col leading-tight">
                    <span className="truncate">{r.name}</span>
                    {r.ticked && a === "none" && <span className="text-xs text-muted-foreground" data-testid="people-none">Không xem được lịch</span>}
                    {r.ticked && a === "busy" && <span className="text-xs text-muted-foreground">Chỉ thấy giờ bận</span>}
                  </span>
                </label>
                {!r.subscribed && <button type="button" aria-label={`Bỏ ${r.name}`} onClick={() => o.remove(r.email)} className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-border hover:text-foreground" data-testid="people-remove"><X size={13} aria-hidden /></button>}
              </div>
            );
          })}
        </Group>
      )}
    </>
  );
}
