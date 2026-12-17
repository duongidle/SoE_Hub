import { useRef, useState } from "react";
import { DatePickerPanel, DatePopover, todayIso } from "@/components/ui/date-picker";
import { cn } from "@/lib/utils";
import { fixedToFormula, formulaToFixed, pickerValue, shownDate, type DateKind } from "./date-text";
import { FormulaInput } from "./formula-input";
import { useScope, VarInput } from "./variables";

type Obj = Record<string, unknown>;

/** Which keys of a step are a date or a date-time (the column type decides for a column of a row). */
export function dateKindOf(type: string, key: string, format?: string): DateKind | undefined {
  if (format === "date") return "date";
  if (format === "date-time") return "datetime";
  if (key === "due_at" || key === "received_on") return "date";
  if (key === "until" && type === "logic.delay") return "datetime";
  return undefined;
}
export const dateKindOfColumn = (columnType: string | undefined): DateKind | undefined => (columnType === "date" ? "date" : columnType === "datetime" ? "datetime" : undefined);

/**
 * A text field that takes variables and knows it is a date: focus or a click on the field opens the calendar under it (a time list too for a date-time).
 * A picked day is kept as yyyy-mm-dd (a date-time as yyyy-mm-ddThh:mm) and shown as dd/mm/yyyy; typing dd/mm/yyyy works as before, and a day picked over a variable replaces it.
 */
export function DateVarInput({ value, onChange, label, kind, placeholder }: { value: string; onChange: (v: string) => void; label: string; kind: DateKind; placeholder?: string }) {
  const ro = !!useScope()?.readOnly;
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const picked = pickerValue(kind, value);
  const day = picked ? picked.slice(0, 10) : null;
  const time = picked.length > 10 ? picked.slice(11, 16) : "00:00";
  const openOnField = (e: React.SyntheticEvent) => { if (!ro && (e.target as Element).closest("[contenteditable]")) setOpen(true); };
  return (
    <DatePopover
      open={open && !ro}
      onOpenChange={setOpen}
      label={label}
      keepOpenOn={box}
      anchor={
        <div ref={box} data-testid="date-field" onFocusCapture={openOnField} onClick={openOnField}>
          <VarInput value={shownDate(value)} onChange={onChange} label={label} placeholder={placeholder ?? (kind === "date" ? "dd/mm/yyyy" : "dd/mm/yyyy hh:mm")} />
        </div>
      }
    >
      <DatePickerPanel
        day={day}
        time={kind === "datetime" ? time : undefined}
        onPick={(iso) => { onChange(kind === "date" ? iso : `${iso}T${time}`); if (kind === "date") setOpen(false); }}
        onTime={kind === "datetime" ? (t) => onChange(`${day ?? todayIso()}T${t}`) : undefined}
        onDone={() => setOpen(false)}
      />
    </DatePopover>
  );
}

/**
 * The head of a field that can take its value from two sources: the label once, and at the right corner one small button that switches to the other
 * source ("fx" for a formula, "{ }" for data of an earlier step, a person icon to go back). The box of the active source goes right under it.
 */
export function FieldHead({ title, required, corner, head }: { title: string; required?: boolean; corner?: { label: string; on?: boolean; testid: string; onClick: () => void; children: React.ReactNode; mono?: boolean }; head?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="min-w-0 truncate text-xs font-medium text-foreground">{title}{required && <span className="text-bad" aria-hidden> *</span>}</span>
      <span className="flex shrink-0 items-center gap-1">
        {corner && (
          <button
            type="button"
            data-testid={corner.testid}
            aria-pressed={corner.on}
            aria-label={corner.label}
            title={corner.label}
            onClick={corner.onClick}
            className={cn("inline-flex h-6 min-w-7 items-center justify-center rounded-md px-1.5 text-xs font-semibold", corner.mono && "font-mono", corner.on ? "bg-primary-soft text-primary" : "text-muted-foreground hover:bg-primary-soft hover:text-primary")}
          >
            {corner.children}
          </button>
        )}
        {head}
      </span>
    </div>
  );
}

/**
 * A value that is typed once or worked out by a formula (the "Cố định" / "Công thức" of a step): the label once, the box right under it, a small
 * "fx" at the corner of the label that switches to a formula and back. A date field also has the calendar. An older draft holding a bare text is a fixed value.
 */
export function ValueBox({ value, onChange, title, label, date, required, error, head }: { value: unknown; onChange: (v: unknown) => void; title?: string; label: string; date?: DateKind; required?: boolean; error?: string | null; head?: React.ReactNode }) {
  const ro = !!useScope()?.readOnly;
  const cell: Obj | null = value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : null;
  const formula = cell?.mode === "formula";
  const shown = formula ? String(cell?.formula ?? "") : cell ? String(cell.value ?? "") : typeof value === "string" ? value : value == null ? "" : String(value);
  return (
    <div className="flex flex-col gap-1 text-sm" data-testid="value-box" data-invalid={error ? true : undefined}>
      <FieldHead
        title={title ?? label}
        required={required}
        corner={ro ? undefined : { label: formula ? "Nhập giá trị" : "Dùng công thức", on: formula, testid: "value-fx", onClick: () => onChange(formula ? { mode: "fixed", value: formulaToFixed(shown) } : { mode: "formula", formula: fixedToFormula(shown, date) }), children: "fx", mono: true }}
        head={head}
      />
      {formula ? (
        <FormulaInput value={shown} onChange={(x) => onChange({ mode: "formula", formula: x })} label={label} />
      ) : date ? (
        <DateVarInput kind={date} value={shown} onChange={(x) => onChange({ mode: "fixed", value: x })} label={label} />
      ) : (
        <VarInput value={shown} onChange={(x) => onChange({ mode: "fixed", value: x })} label={label} placeholder="Giá trị" invalid={!!error} />
      )}
      {error && <span role="alert" className="text-xs text-bad">{error}</span>}
    </div>
  );
}
