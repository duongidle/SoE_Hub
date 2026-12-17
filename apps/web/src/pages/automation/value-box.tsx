import { Braces, ListChecks, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Input, Select } from "@/components/ui/form";
import { DatePickerPanel, DatePopover, todayIso } from "@/components/ui/date-picker";
import { cn } from "@/lib/utils";
import { fixedToFormula, formulaToFixed, pickerValue, shownDate, type DateKind } from "./date-text";
import { FormulaInput } from "./formula-input";
import { entryOf, joinChoices, refPrefix, soleRef, splitChoices, withCurrent, type Choice, type Entry, type ValueKind, type Want } from "./field-kinds";
import { varLabel } from "./describe";
import { PersonPicker } from "./pickers";
import { fittingRefs, refOf, useScope, useScopeItems, VarInput, VarPicker } from "./variables";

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
export function DateVarInput({ value, onChange, label, kind, placeholder, want }: { value: string; onChange: (v: string) => void; label: string; kind: DateKind; placeholder?: string; want?: Want }) {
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
          <VarInput value={shownDate(value)} onChange={onChange} label={label} want={want ?? "date"} placeholder={placeholder ?? (kind === "date" ? "dd/mm/yyyy" : "dd/mm/yyyy hh:mm")} />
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
export function ValueBox({ value, onChange, title, label, date, kind, required, error, head }: { kind?: ValueKind; value: unknown; onChange: (v: unknown) => void; title?: string; label: string; date?: DateKind; required?: boolean; error?: string | null; head?: React.ReactNode }) {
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
      ) : kind && kind.kind !== "text" ? (
        <TypedValue kind={kind} entry={entryOf(kind, "eq")} value={shown} onChange={(x) => onChange({ mode: "fixed", value: x })} label={label} invalid={!!error} />
      ) : (
        <VarInput value={shown} onChange={(x) => onChange({ mode: "fixed", value: x })} label={label} placeholder="Giá trị" invalid={!!error} />
      )}
      {error && <span role="alert" className="text-xs text-bad">{error}</span>}
    </div>
  );
}

// ---- values entered by their kind (13K-E) ---------------------------------------------------------------------------------------------

const CHIP = "inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-2.5 text-xs has-[:checked]:border-primary-border has-[:checked]:bg-primary-soft has-[:checked]:text-primary";

/** One of a fixed list, as a dropdown. A value the list no longer has stays in it, marked. */
export function ChoiceSelect({ options, value, onChange, label, placeholder = "Chọn", disabled }: { options: Choice[]; value: string; onChange: (v: string) => void; label: string; placeholder?: string; disabled?: boolean }) {
  const list = withCurrent(options, value);
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} disabled={disabled} searchable={list.length > 8}>
      <option value="">{placeholder}</option>
      {list.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </Select>
  );
}

/** Several of a fixed list, as ticks; the value is the names joined by a comma ("A, B"), the way the steps read a list of choices. */
function ChoiceTicks({ options, value, onChange, label, disabled }: { options: Choice[]; value: string; onChange: (v: string) => void; label: string; disabled?: boolean }) {
  const cur = splitChoices(value);
  const list = withCurrent(options, "").concat(cur.filter((c) => !options.some((o) => o.value === c)).map((c) => ({ value: c, label: `${c} (không còn trong danh sách)` })));
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={label} data-testid="typed-choices">
      {list.map((o) => (
        <label key={o.value} className={CHIP}>
          <input type="checkbox" className="sr-only" checked={cur.includes(o.value)} disabled={disabled} onChange={() => onChange(joinChoices(cur.includes(o.value) ? cur.filter((x) => x !== o.value) : [...cur, o.value]))} />
          {o.label}
        </label>
      ))}
      {list.length === 0 && <span className="self-center text-xs text-muted-foreground">Cột này chưa có lựa chọn nào.</span>}
    </div>
  );
}

/**
 * A value entered by its kind (13K-E): a choice from the options of the column, a person from the list, Có / Không, a number, a date from the calendar;
 * plain text is typed. The "{ }" at the right switches to data of an earlier step and the list icon goes back. One component for a rule, the value of a column and any box
 * whose kind is known, so no screen decides by itself how a value is entered.
 */
export function TypedValue({ kind, entry, value, onChange, label, invalid }: { kind: ValueKind; entry: Entry; value: string; onChange: (v: string) => void; label: string; invalid?: boolean }) {
  const ro = !!useScope()?.readOnly;
  const [varMode, setVarMode] = useState(value.includes("{"));
  if (entry === "none") return null;
  if (entry === "text") return <VarInput value={value} onChange={onChange} label={label} placeholder="Giá trị" invalid={invalid} />;
  if (entry === "date" || entry === "datetime") return <DateVarInput kind={entry} value={value} onChange={onChange} label={label} />;
  const asVar = varMode || value.includes("{");
  const options = kind.kind === "choice" ? kind.options : [];
  const control = asVar ? (
    <VarInput value={value} onChange={onChange} label={label} placeholder="Dữ liệu của bước trước" invalid={invalid} />
  ) : entry === "number" ? (
    <Input type="number" inputMode="decimal" value={value} aria-label={label} disabled={ro} className="!min-h-9 !text-sm" onChange={(e) => onChange(e.target.value)} />
  ) : entry === "boolean" ? (
    <ChoiceSelect options={[{ value: "true", label: "Có" }, { value: "false", label: "Không" }]} value={value} onChange={onChange} label={label} disabled={ro} />
  ) : entry === "person" ? (
    <PersonPicker value={value} onChange={onChange} label={label} />
  ) : entry === "choices" ? (
    <ChoiceTicks options={options} value={value} onChange={onChange} label={label} disabled={ro} />
  ) : (
    <ChoiceSelect options={options} value={value} onChange={onChange} label={label} disabled={ro} />
  );
  return (
    <div className={cn("flex items-start gap-1", entry === "choices" && "flex-col")} data-testid="typed-value" data-entry={entry}>
      <div className="min-w-0 flex-1 self-stretch">{control}</div>
      {!ro && (
        <button
          type="button"
          data-testid="typed-switch"
          aria-label={asVar ? "Chọn từ danh sách" : "Dùng dữ liệu của bước trước"}
          title={asVar ? "Chọn từ danh sách" : "Dùng dữ liệu của bước trước"}
          onClick={() => { if (asVar) { onChange(""); setVarMode(false); } else setVarMode(true); }}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-primary-soft hover:text-primary"
        >
          {asVar ? <ListChecks size={15} aria-hidden /> : <Braces size={15} aria-hidden />}
        </button>
      )}
    </div>
  );
}

/** A box that takes only data of an earlier step, picked from a list that offers what fits (the list of a loop, the id of a row), never typed. */
export function VarSelect({ value, onChange, want, label, required }: { value: string; onChange: (v: string | undefined) => void; want?: Want; label: string; required?: boolean }) {
  const ro = !!useScope()?.readOnly;
  return (
    <div className="flex items-start gap-1" data-testid="var-select" aria-label={label}>
      <div className="min-w-0 flex-1"><VarPicker variant="field" want={want} value={value} onPick={(n, p) => onChange(`{${n}.${p}}`)} /></div>
      {!ro && !required && value !== "" && (
        <button type="button" aria-label={`Bỏ ${label}`} title="Bỏ" data-testid="var-select-clear" onClick={() => onChange(undefined)} className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-primary-soft hover:text-primary"><X size={15} aria-hidden /></button>
      )}
    </div>
  );
}

/**
 * The row, the task or the instalment a step works on, picked from the data above (never typed). When exactly one thing fits (the deal the trigger is
 * about) and the box is empty, it is filled in by itself and shown as one short line, "Của: Deal", with a small "Đổi" link; with several, a list of what fits.
 * `autofill`: only for a box that must be filled (an optional one stays empty until the person picks).
 */
export function RefSelect({ value, onChange, want, label, required, autofill = required }: { value: string; onChange: (v: string | undefined) => void; want: Want; label: string; required?: boolean; autofill?: boolean }) {
  const scope = useScope();
  const items = useScopeItems(scope);
  const ro = !!scope?.readOnly;
  const sole = soleRef(fittingRefs(items, want).filter((c, i, all) => all.findIndex((x) => x.nodeId === c.nodeId && x.path === c.path) === i));
  const soleValue = sole ? `{${sole.nodeId}.${sole.path}}` : "";
  useEffect(() => {
    if (!ro && autofill && value === "" && soleValue) onChange(soleValue);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ro, autofill, value, soleValue]);
  const ref = value && scope ? refOf(value) : null;
  if (!ref || !scope) return <VarSelect value={value} onChange={onChange} want={want} label={label} required={required} />;
  const l = varLabel(scope.flow, scope.lk, ref.nodeId, ref.path);
  const node = scope.flow.nodes.find((n) => n.id === ref.nodeId);
  const name = node?.type.startsWith("trigger.") ? l.field : l.s;
  return (
    <div className="flex items-center gap-2 text-sm" data-testid="ref-line" aria-label={label}>
      <span className={cn("min-w-0 truncate", l.bad ? "text-bad" : "text-foreground")} title={l.s}>{refPrefix(want) && `${refPrefix(want)}: `}<span className="font-medium">{name}</span></span>
      {!ro && <VarPicker variant="link" want={want} value={value} onPick={(n, p) => onChange(`{${n}.${p}}`)} />}
      {!ro && !required && (
        <button type="button" aria-label={`Bỏ ${label}`} title="Bỏ" data-testid="var-select-clear" onClick={() => onChange(undefined)} className="ml-auto inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-primary-soft hover:text-primary"><X size={13} aria-hidden /></button>
      )}
    </div>
  );
}
