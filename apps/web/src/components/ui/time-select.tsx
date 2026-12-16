import * as React from "react";
import { cn } from "@/lib/utils";
import { Select } from "./select";

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The times a `TimeSelect` offers, as "HH:mm" (24h): every `step` minutes from 00:00 to the last one before 24:00. A `current` value that is a valid
 * time off the step (an old saved minute) is put in its place in the order, so it still shows and is not lost by opening the list.
 */
export function timeOptions(step = 15, current?: string): string[] {
  const s = Number.isInteger(step) && step > 0 && step <= 1440 ? step : 15;
  const out: string[] = [];
  for (let m = 0; m < 1440; m += s) out.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  if (current && HHMM.test(current) && !out.includes(current)) {
    const at = out.findIndex((t) => t > current);
    out.splice(at < 0 ? out.length : at, 0, current);
  }
  return out;
}

/**
 * 112px. The trigger is border 1 + padding 12 + label + gap 8 + chevron 16 + padding 12 + border 1 = 50px + label. On a phone the label is 16px:
 * digits come from "SoE Number" (Roboto, every digit 0.562em = 9.0px) and the colon from Be Vietnam Pro (0.286em = 4.6px), so any "HH:mm" is 40.6px
 * and the trigger 90.6px. If the digit font has not loaded, Be Vietnam Pro's widest digit (0.71em) gives 50px of label, 100px in all: still 12px spare.
 */
const TIME_SELECT_WIDTH = "w-28";

type SelectProps = React.ComponentProps<typeof Select>;

/**
 * A time of day picked from a list (V1.2): always shown as "HH:mm" 24h whatever the browser's language, built on the system `Select` (no native
 * `<input type="time">`, which shows AM/PM in an English browser). Empty or invalid value: the trigger shows "—" (a disabled first row of the list), the
 * caller validates as before. `ref` reaches the trigger button, so a form can move focus to it; `data-testid`, `aria-*` go on the trigger too.
 * The fixed width (112px) fits "23:45" and the chevron at the phone's 16px font: see the note at `TIME_SELECT_WIDTH`.
 */
export function TimeSelect({ value, onChange, step = 15, className, ref, ...rest }: Omit<SelectProps, "value" | "onChange" | "children" | "defaultValue" | "ref"> & { value: string; onChange: (value: string) => void; /** Minutes between two options (default 15). */ step?: number; ref?: React.Ref<HTMLButtonElement> }) {
  const valid = HHMM.test(value);
  const options = React.useMemo(() => timeOptions(step, value), [step, value]);
  return (
    <Select
      // Select spreads the props it does not use onto its trigger button, so the ref lands on the button (React 19: ref is a plain prop).
      ref={ref as unknown as React.Ref<HTMLSelectElement>}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      searchable={false}
      className={cn(TIME_SELECT_WIDTH, "shrink-0 tabular-nums", !valid && "text-faint", className)}
      {...rest}
    >
      {!valid && <option value={value} disabled>—</option>}
      {options.map((t) => <option key={t} value={t}>{t}</option>)}
    </Select>
  );
}
