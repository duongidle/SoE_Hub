import { useRef, useState } from "react";
import { DatePickerPanel, DatePopover } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/form";

/** "2026-12-18" shown as "18/12/2026", and back. */
export const showDay = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
export function readDay(text: string): string | null {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(text);
  if (!m) return null;
  const iso = `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** A day typed as dd/mm/yyyy or picked on a month grid that opens under the field. */
export function DateField({ value, onChange, label, className }: { value: string; onChange: (iso: string) => void; label: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(showDay(value));
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(value);
  if (seen !== value) { setSeen(value); setText(showDay(value)); }
  const bad = readDay(text) === null;
  return (
    <DatePopover open={open} onOpenChange={setOpen} label={label} keepOpenOn={box}
      anchor={(
        <div ref={box} className={className}>
          <Input value={text} aria-label={label} aria-invalid={bad} inputMode="numeric" placeholder="dd/mm/yyyy" onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
            onChange={(e) => { setText(e.target.value); const d = readDay(e.target.value); if (d) onChange(d); }}
            onBlur={() => { if (bad) setText(showDay(value)); }} />
        </div>
      )}>
      <DatePickerPanel day={value} onPick={(iso) => { onChange(iso); setOpen(false); }} />
    </DatePopover>
  );
}
