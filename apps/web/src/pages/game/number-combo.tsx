// A number box with a short list of usual values: type any whole number, or open the list and pick one. The value is taken when the box loses focus or on Enter
// (never while typing, so half a number does not reach the question); a value outside the range is pulled into it.
import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export function NumberCombo({ value, onCommit, choices, min, max, unit, label, testid, disabled }: {
  value: number;
  onCommit: (n: number) => void;
  choices: readonly number[];
  min: number;
  max: number;
  unit?: string;
  label: string;
  testid: string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? String(value);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);
  const commit = (raw: string) => {
    const n = Number(raw.trim().replace(",", "."));
    setDraft(null);
    if (raw.trim() === "" || !Number.isFinite(n)) return;
    const next = Math.min(max, Math.max(min, Math.round(n)));
    if (next !== value) onCommit(next);
  };
  return (
    <div ref={box} className="relative" data-testid={testid}>
      <div className={cn("flex min-h-11 items-center rounded-[9px] border border-border bg-card pr-1 transition-colors focus-within:border-primary hover:border-primary-border sm:min-h-9", disabled && "bg-muted opacity-60")}>
        <input
          value={text}
          inputMode="numeric"
          aria-label={label}
          disabled={disabled}
          data-testid={`${testid}-input`}
          className="min-w-0 flex-1 bg-transparent px-3 py-1.5 text-[16px] outline-none sm:text-sm"
          onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, "").slice(0, 4))}
          onBlur={() => commit(text)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(text); } if (e.key === "Escape") setOpen(false); }}
        />
        {unit && <span className="pr-1 text-xs text-muted-foreground">{unit}</span>}
        <button type="button" disabled={disabled} aria-label={`Chọn nhanh: ${label}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} data-testid={`${testid}-toggle`}
          className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-primary-soft hover:text-foreground disabled:cursor-not-allowed">
          <ChevronDown size={14} aria-hidden />
        </button>
      </div>
      {open && (
        <ul id={id} role="listbox" aria-label={label} className="absolute left-0 right-0 z-20 mt-1 max-h-60 overflow-y-auto rounded-pop bg-card p-1 text-[13px] shadow-lg ring-1 ring-border-soft">
          {choices.map((c) => (
            <li key={c} role="option" aria-selected={c === value}>
              <button type="button" disabled={c < min} data-testid={`${testid}-${c}`} onClick={() => { setOpen(false); setDraft(null); if (c !== value) onCommit(c); }}
                className={cn("flex min-h-9 w-full cursor-pointer items-center justify-between rounded-md px-2 hover:bg-primary-soft disabled:cursor-not-allowed disabled:opacity-40", c === value && "font-semibold text-primary")}>
                <span className="num">{c}{unit ? ` ${unit}` : ""}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
