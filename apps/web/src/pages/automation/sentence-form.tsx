import { Plus, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { Input, Select } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { TimeSelect } from "@/components/ui/time-select";
import { cn } from "@/lib/utils";
import { directionOptions, slotsOf, unitOptions, type Line, type Slot } from "./sentence-forms";

type Obj = Record<string, unknown>;

const BOX = "!min-h-8 !px-2 !text-[13px]";
const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** A small number box inside a sentence. */
function NumberBox({ value, onChange, min, max, label, invalid, disabled }: { value: unknown; onChange: (v: number | undefined) => void; min?: number; max?: number; label: string; invalid?: boolean; disabled?: boolean }) {
  return (
    <Input type="number" inputMode="numeric" value={str(value)} min={min} max={max} aria-label={label} aria-invalid={invalid || undefined} disabled={disabled} data-testid="sentence-number" className={cn(BOX, "!w-14 shrink-0 text-center")} onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))} />
  );
}

/** A short dropdown inside a sentence, as wide as its word. */
function EnumBox({ value, onChange, options, label, invalid, disabled }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; label: string; invalid?: boolean; disabled?: boolean }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} aria-invalid={invalid || undefined} disabled={disabled} searchable={false} className={cn(BOX, "!w-auto shrink-0")}>
      {value === "" && <option value="">Chọn</option>}
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </Select>
  );
}

/**
 * The boxes of a step told as one sentence ("Chạy [3] [ngày] [trước] [Ngày dự kiến chốt] lúc [08:30]"); the sentence wraps on a narrow panel. `field` boxes
 * (a column, a list) are drawn by the caller with the picker the app already has. A box with a problem has a red border and its sentence is told once under the line.
 */
export function SentenceForm({ lines, value, set, readOnly, errors, renderField }: { lines: Line[]; value: Obj; set: (key: string, v: unknown) => void; readOnly?: boolean; errors?: Record<string, string>; renderField: (key: string) => ReactNode }) {
  const bad = (k: string) => !!errors?.[k];
  const box = (s: Slot): ReactNode => {
    const v = value[s.key];
    if (s.slot === "number") return <NumberBox value={v} onChange={(x) => set(s.key, x)} min={s.min} max={s.max} label={s.label} invalid={bad(s.key)} disabled={readOnly} />;
    if (s.slot === "enum") return <EnumBox value={str(v)} options={s.options} label={s.label} invalid={bad(s.key)} disabled={readOnly} onChange={(x) => set(s.key, x === "" ? undefined : s.numeric ? Number(x) : x)} />;
    if (s.slot === "time") return <TimeSelect value={str(v)} onChange={(x) => set(s.key, x)} aria-label={s.label} aria-invalid={bad(s.key) || undefined} disabled={readOnly} className={BOX} />;
    if (s.slot === "choice") return <Segmented role="radio" label={s.label} className="self-start" value={str(v)} onChange={(x) => set(s.key, x)} items={s.options.map((o) => ({ value: o.value, label: o.label, disabled: readOnly }))} />;
    return <div className={cn("min-w-[9rem] flex-1", bad(s.key) && "[&_[role=combobox]]:!border-bad [&_button]:!border-bad")}>{renderField(s.key)}</div>;
  };
  const told = [...new Set(slotsOf(lines).map((s) => errors?.[s.key]).filter((m): m is string => !!m))];
  return (
    <div className="flex flex-col gap-2" data-testid="sentence">
      {lines.map((line, i) => {
        const only = line.length === 1 && typeof line[0] !== "string" ? line[0] : null;
        if (only?.slot === "choice") return <div key={i}>{box(only)}</div>;
        return (
          <div key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm text-foreground">
            {pairs(line).map((g, j) => (
              <span key={j} className={cn("inline-flex min-w-0 items-center gap-2", g.slot?.slot === "field" && "min-w-[9rem] flex-1")}>
                {g.word !== undefined && <span className="shrink-0">{g.word}</span>}
                {g.slot && <span className={cn("inline-flex min-w-0", g.slot.slot === "field" && "flex-1")}>{box(g.slot)}</span>}
              </span>
            ))}
          </div>
        );
      })}
      {told.map((m) => <span key={m} role="alert" className="text-xs text-bad">{m}</span>)}
    </div>
  );
}

/** A word stays on the line of the box after it ("lúc" + the time), so a wrapped line never starts with a box that lost its word. */
function pairs(line: Line): { word?: string; slot?: Slot }[] {
  const out: { word?: string; slot?: Slot }[] = [];
  let word: string | undefined;
  for (const p of line) {
    if (typeof p === "string") { if (word !== undefined) out.push({ word }); word = p; } else { out.push({ word, slot: p }); word = undefined; }
  }
  if (word !== undefined) out.push({ word });
  return out;
}

const MAX_MORE = 4;
/** The extra moments of a date trigger: one short line each, "[1] [ngày] [sau] 🗑". */
export function MoreMoments({ value, onChange, readOnly }: { value: unknown; onChange: (v: unknown) => void; readOnly?: boolean }) {
  const items = (Array.isArray(value) ? value : []) as Obj[];
  const set = (i: number, k: string, v: unknown) => onChange(items.map((it, j) => (j === i ? { ...it, [k]: v } : it)));
  return (
    <div className="flex flex-col gap-2" data-testid="list-more">
      {items.map((it, i) => (
        <div key={i} className="flex items-center gap-2" data-testid="more-row">
          <NumberBox value={it.amount} min={0} max={3650} label={`Số lượng lần nhắc ${i + 1}`} disabled={readOnly} onChange={(x) => set(i, "amount", x)} />
          <EnumBox value={str(it.unit)} options={unitOptions()} label={`Đơn vị lần nhắc ${i + 1}`} disabled={readOnly} onChange={(x) => set(i, "unit", x)} />
          <EnumBox value={str(it.direction)} options={directionOptions()} label={`Thời điểm lần nhắc ${i + 1}`} disabled={readOnly} onChange={(x) => set(i, "direction", x)} />
          {!readOnly && <button type="button" aria-label={`Xoá lần nhắc ${i + 1}`} onClick={() => onChange(items.filter((_, j) => j !== i))} className="ml-auto inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-primary-soft hover:text-primary"><Trash2 size={15} aria-hidden /></button>}
        </div>
      ))}
      {!readOnly && (items.length < MAX_MORE ? (
        <button type="button" data-testid="add-more" onClick={() => onChange([...items, { direction: "before", amount: 1, unit: "day" }])} className="inline-flex items-center gap-1 self-start text-xs font-medium text-primary hover:underline"><Plus size={13} aria-hidden /> Thêm lần nhắc</button>
      ) : <span className="text-xs text-muted-foreground">Tối đa {MAX_MORE} lần nhắc</span>)}
    </div>
  );
}
