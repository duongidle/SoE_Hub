import type { Ref } from "react";
import { QUIET_DAYS } from "./quiet-model";

/**
 * The seven weekday boxes of the notification settings (morning digest days, whole quiet days), T2 … CN on ONE row. Phone: a 7-column grid sharing
 * the width, each cell a 44px-high tap target with the box above its label (at 375px a cell is about 44px wide, "CN" no longer drops to a line of
 * its own). From `sm`: cells as wide as their content, box beside the label, so the row does not stretch on a wide card. Each box is a real
 * checkbox inside its label; its test id is `<testid>-<day>` (0 = Sunday … 6 = Saturday). `ref` is the group, to move focus to its first box.
 */
export function WeekdayChecks({ days, onChange, label, testid, ref }: { days: number[]; onChange: (days: number[]) => void; label: string; testid: string; ref?: Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} role="group" aria-label={label} className="grid w-full grid-cols-7 sm:w-auto sm:grid-cols-[repeat(7,auto)] sm:gap-x-3">
      {QUIET_DAYS.map((d) => (
        <label key={d.day} className="flex min-h-11 min-w-0 cursor-pointer flex-col items-center justify-center gap-1 sm:min-h-9 sm:flex-row sm:gap-1.5">
          <input type="checkbox" className="m-0 cursor-pointer" checked={days.includes(d.day)} onChange={(e) => onChange(e.target.checked ? [...days, d.day] : days.filter((x) => x !== d.day))} data-testid={`${testid}-${d.day}`} />
          {d.label}
        </label>
      ))}
    </div>
  );
}
