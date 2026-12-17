import * as P from "@radix-ui/react-popover";
import { useState } from "react";
import { Button } from "@/components/ui/form";
import { keepFocusIfMoved } from "@/components/ui/popover";
import { MonthCalendar } from "@/components/ui/time-range-picker";
import { TimeSelect } from "@/components/ui/time-select";
import { addMonths, isoDay } from "@/lib/datahub/time-ui";

/** What the popover draws in a portal (a list or menu opened from inside it) is not "outside". */
const PORTAL = "[data-radix-popper-content-wrapper], [role=listbox], [role=menu], [role=dialog]";

/** Today as `yyyy-mm-dd` on this computer's clock. */
export const todayIso = (): string => {
  const n = new Date();
  return isoDay(n.getFullYear(), n.getMonth(), n.getDate());
};

/**
 * One day (and, with `withTime`, a time of day) on a month grid with "Tháng trước / Tháng sau" and "Hôm nay". `day` is `yyyy-mm-dd` or null,
 * `time` is `hh:mm`. The grid is the one of the time-range picker (`MonthCalendar`), with from = to = the chosen day.
 */
export function DatePickerPanel({ day, time, onPick, onTime, onDone }: { day: string | null; time?: string; onPick: (iso: string) => void; onTime?: (t: string) => void; onDone?: () => void }) {
  const anchor = day ?? todayIso();
  const [view, setView] = useState({ year: Number(anchor.slice(0, 4)), month: Number(anchor.slice(5, 7)) });
  // A day typed in the field moves the grid to its month.
  const [seen, setSeen] = useState(day);
  if (seen !== day) {
    setSeen(day);
    if (day) setView({ year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) });
  }
  const go = (by: number) => setView((v) => addMonths(v.year, v.month, by));
  return (
    <div className="flex w-[17.5rem] flex-col gap-2" data-testid="date-picker">
      <MonthCalendar year={view.year} month={view.month} from={day} to={day} onPick={onPick} onPrev={() => go(-1)} onNext={() => go(1)} />
      <div className="flex items-center justify-between gap-2 border-t border-border-soft pt-2">
        <Button variant="ghost" className="!min-h-8 !px-2 text-primary" data-testid="date-today" onClick={() => { const t = todayIso(); setView({ year: Number(t.slice(0, 4)), month: Number(t.slice(5, 7)) }); onPick(t); }}>Hôm nay</Button>
        {onTime && (
          <span className="flex items-center gap-2">
            <TimeSelect value={time ?? ""} onChange={onTime} step={15} aria-label="Giờ" data-testid="date-time" />
            {onDone && <Button variant="secondary" className="!min-h-8" data-testid="date-done" onClick={onDone}>Xong</Button>}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * A date picker that opens under any field (the field is `anchor`, it keeps the focus so typing still works): it opens when `open` says so, closes on
 * Esc or a click outside (`onOpenChange`). Callers open it on focus or click of the field.
 */
export function DatePopover({ anchor, open, onOpenChange, label, children, keepOpenOn }: { anchor: React.ReactNode; open: boolean; onOpenChange: (o: boolean) => void; label: string; children: React.ReactNode; /** Clicks inside this element are not "outside" (the field itself). */ keepOpenOn?: React.RefObject<HTMLElement | null> }) {
  return (
    <P.Root open={open} onOpenChange={onOpenChange}>
      <P.Anchor asChild>{anchor as React.ReactElement}</P.Anchor>
      <P.Portal>
        <P.Content
          aria-label={label}
          align="start"
          sideOffset={4}
          collisionPadding={8}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={keepFocusIfMoved}
          onEscapeKeyDown={(e) => e.stopPropagation()}
          onInteractOutside={(e) => {
            const el = e.target as Element | null;
            if (el?.closest(PORTAL) || (el && keepOpenOn?.current?.contains(el))) e.preventDefault();
          }}
          style={{ pointerEvents: "auto" }}
          className="z-[60] max-w-[calc(100vw-1rem)] fade-up rounded-pop bg-card p-3 text-[13px] outline-none shadow-pop"
        >
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
