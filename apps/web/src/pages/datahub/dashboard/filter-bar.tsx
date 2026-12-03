import { Filter, Plus, RotateCcw, Save, X } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { Button, Input, Select } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { Tip } from "@/components/ui/tooltip";
import { RANGES, rangeToken } from "@/lib/dashboard/config";
import { cn } from "@/lib/utils";
import type { DashCondition, DashFilters, FilterField, PickInfo } from "@/lib/dashboard/types";
import { TOOL_BTN, TOOL_ON } from "../view-tools";

const OP_WORD: Record<DashCondition["op"], string> = { eq: "=", neq: "≠", contains: "chứa", in: "thuộc" };
const show = (v: DashCondition["value"]) => (Array.isArray(v) ? v.join(", ") : v === true ? "Có" : v === false ? "Không" : String(v));

type Pick = { chartId: string; title: string; pick: PickInfo };

/** "Chọn cột…" then the value of that column: one condition is added when the value is chosen. */
function ConditionAdder({ fields, onAdd, exactText }: { fields: FilterField[]; onAdd: (c: DashCondition) => void; exactText?: boolean }) {
  const [field, setField] = useState("");
  const [text, setText] = useState("");
  const f = fields.find((x) => x.name === field);
  const add = (c: DashCondition) => {
    onAdd(c);
    setField("");
    setText("");
  };
  if (fields.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex flex-col gap-1 text-sm">
        <span className="sr-only">Lọc theo cột</span>
        <Select value={field} onChange={(e) => { setField(e.target.value); setText(""); }} aria-label="Cột để lọc" className="w-auto min-w-40" data-testid="filter-field">
          <option value="">Chọn cột…</option>
          {fields.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
        </Select>
      </label>
      {f?.kind === "enum" && (
        <Select value="" onChange={(e) => e.target.value && add({ field: f.name, op: "eq", value: e.target.value })} aria-label={`Giá trị của ${f.name}`} className="w-auto min-w-40" data-testid="filter-value">
          <option value="">Chọn giá trị…</option>
          {(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
        </Select>
      )}
      {f?.kind === "boolean" && (
        <Select value="" onChange={(e) => e.target.value && add({ field: f.name, op: "eq", value: e.target.value === "yes" })} aria-label={`Giá trị của ${f.name}`} className="w-auto min-w-32" data-testid="filter-value">
          <option value="">Chọn…</option>
          <option value="yes">Có</option>
          <option value="no">Không</option>
        </Select>
      )}
      {f?.kind === "text" && (
        <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) add({ field: f.name, op: exactText ? "eq" : "contains", value: text.trim() }); }}>
          <Input value={text} onChange={(e) => setText(e.target.value)} aria-label={`Từ cần tìm trong ${f.name}`} placeholder={exactText ? "Đúng giá trị…" : "Chứa chữ…"} className="min-w-40" data-testid="filter-value" />
          <Button type="submit" variant="secondary" disabled={!text.trim()}><Plus size={16} aria-hidden /> Thêm</Button>
        </form>
      )}
    </div>
  );
}

/** The chips of the conditions in force and of the filters made by clicking charts. */
function Chips({ conds, picks, onRemove, onClearPick, onClearPicks }: { conds: DashCondition[]; picks: Pick[]; onRemove: (i: number) => void; onClearPick: (chartId: string) => void; onClearPicks: () => void }) {
  if (conds.length === 0 && picks.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Bộ lọc đang áp dụng" data-testid="filter-chips">
      {conds.map((c, i) => (
        <li key={`${c.field}-${i}`} className="inline-flex items-center gap-1 rounded-full bg-muted py-1 pl-3 pr-1 text-sm" data-testid="filter-chip">
          <span className="[overflow-wrap:anywhere]">{c.field} {OP_WORD[c.op]} {show(c.value)}</span>
          <Button variant="ghost" className="!min-h-7 !min-w-7 !px-1" onClick={() => onRemove(i)} aria-label={`Bỏ bộ lọc ${c.field} ${OP_WORD[c.op]} ${show(c.value)}`}><X size={14} aria-hidden /></Button>
        </li>
      ))}
      {picks.map((p) => (
        <li key={p.chartId} className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-card py-1 pl-3 pr-1 text-sm" data-testid="cross-chip">
          <span className="[overflow-wrap:anywhere]">Từ “{p.title}”: {p.pick.groups.map((g, i) => `${p.pick.columns[i]?.column ?? ""} = ${g.label}`).join(", ")}</span>
          <Button variant="ghost" className="!min-h-7 !min-w-7 !px-1" onClick={() => onClearPick(p.chartId)} aria-label={`Bỏ lọc chéo từ ${p.title}`}><X size={14} aria-hidden /></Button>
        </li>
      ))}
      {picks.length > 1 && <li><Button variant="ghost" onClick={onClearPicks}>Bỏ mọi lọc chéo</Button></li>}
    </ul>
  );
}

/**
 * The common filters of a dashboard (design module3 section 8): a date range and conditions on columns, and the filters made by clicking
 * charts. A change is saved as the viewer's own copy by the caller; "Về mặc định" drops that copy. The owner may also make the current
 * filters the default for everyone.
 *
 * With `slot` (design module12 12H-52) it is the one-line form: the range chip, "Lọc" (a panel with the conditions) and a small
 * "Về mặc định" icon, drawn into the tab row that `slot` is part of. Without it, the framed bar of the Deals page.
 */
export function FilterBar({ head, fields, value, onChange, custom, onReset, onSaveDefault, exactText, flat, rangeLocked, picks, onClearPick, onClearPicks, trailing, slot }: {
  /** The first row of the card (name of the dashboard and its owner), when the page does not already show them. */
  head?: React.ReactNode;
  fields: FilterField[];
  value: DashFilters;
  onChange: (v: DashFilters) => void;
  /** The viewer has changed the filters (their own copy exists). */
  custom: boolean;
  onReset: () => void;
  /** Owner only. */
  onSaveDefault?: () => void;
  /** Viewer who is not the owner: a text column is filtered by exact value (the server refuses "chứa"). */
  exactText?: boolean;
  /** No frame of its own (the dashboard already sits in a card). */
  flat?: boolean;
  /** The date range comes from elsewhere (the shared period of Quản lý Deal): it is shown, not chosen here. */
  rangeLocked?: boolean;
  picks: Pick[];
  onClearPick: (chartId: string) => void;
  onClearPicks: () => void;
  /** The end of the one-line bar: the count of charts and the main button of the page ("Thêm biểu đồ"). */
  trailing?: React.ReactNode;
  /** The node of the tab row the one-line form is drawn into; `null` while that node is not mounted yet. */
  slot?: HTMLElement | null;
}) {
  const conds = value.conditions ?? [];
  const setRange = (token: string) => {
    const r = RANGES.find((x) => x.token === token)?.value;
    const { range: _old, ...rest } = value;
    void _old;
    onChange(r ? { ...rest, range: r } : rest);
  };
  const add = (c: DashCondition) => onChange({ ...value, conditions: [...conds, c] });
  const remove = (i: number) => {
    const next = conds.filter((_, k) => k !== i);
    const { conditions: _c, ...rest } = value;
    void _c;
    onChange(next.length ? { ...rest, conditions: next } : rest);
  };
  const tok = rangeToken(value.range);

  if (slot !== undefined) {
    if (!slot) return null;
    const n = conds.length + picks.length;
    return createPortal(
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5" data-testid="filter-bar" role="group" aria-label="Bộ lọc chung">
        {!rangeLocked && (
          <Select value={tok} onChange={(e) => setRange(e.target.value)} aria-label="Khoảng thời gian chung" className="w-auto min-w-0 !gap-1.5 !rounded-[7px] !px-2.5 !text-xs sm:!min-h-7 sm:!py-0" data-testid="filter-range">
            {RANGES.map((r) => <option key={r.token} value={r.token}>{r.label}</option>)}
            {tok === "custom" && <option value="custom">Tuỳ chỉnh (giữ nguyên)</option>}
          </Select>
        )}
        {(fields.length > 0 || n > 0) && (
          <Popover
            label="Bộ lọc theo cột"
            align="end"
            width="w-[26rem]"
            trigger={
              <Button variant="ghost" title="Lọc" aria-label={n ? `Lọc ${n}` : "Lọc"} className={cn(TOOL_BTN, n ? TOOL_ON : "text-foreground hover:!bg-muted")} data-testid="filter-open">
                <Filter size={14} aria-hidden className={cn(!n && "text-faint")} />
                <span aria-hidden>Lọc</span>
                {n > 0 && <span aria-hidden className="text-xs font-medium">{n}</span>}
              </Button>
            }
          >
            <div className="flex flex-col gap-3">
              <p className="text-[13px] font-medium text-foreground">Lọc theo cột</p>
              <ConditionAdder fields={fields} onAdd={add} exactText={exactText} />
              {n === 0 ? <p className="text-xs text-muted-foreground">Chưa có bộ lọc nào.</p> : <Chips conds={conds} picks={picks} onRemove={remove} onClearPick={onClearPick} onClearPicks={onClearPicks} />}
              {onSaveDefault && (
                <div className="flex justify-end border-t border-border-soft pt-2">
                  <Button variant="ghost" className={TOOL_BTN} onClick={onSaveDefault} disabled={!custom} data-testid="filter-save-default"><Save size={14} aria-hidden /> Lưu làm mặc định</Button>
                </div>
              )}
            </div>
          </Popover>
        )}
        {custom && (
          <Tip label="Về mặc định">
            <Button variant="ghost" aria-label="Về mặc định" className="shrink-0 !rounded-[7px] !px-2 !text-xs sm:!min-h-7 sm:!py-0" onClick={onReset} data-testid="filter-reset"><RotateCcw size={14} aria-hidden /></Button>
          </Tip>
        )}
        {trailing}
      </div>,
      slot,
    );
  }

  return (
    <section aria-label="Bộ lọc chung" className={cn("flex flex-col gap-3", !flat && "rounded-card border border-border-soft bg-card p-4")} data-testid="filter-bar">
      {head}
      <div className="flex flex-wrap items-center gap-2">
        {rangeLocked ? (
          <p className="flex min-h-9 items-center gap-2 rounded-lg border border-border-soft px-3 text-sm" data-testid="filter-range-locked">
            <span className="sr-only">Khoảng thời gian</span>
            <span className="text-muted-foreground">Theo kỳ chung ở đầu trang</span>
          </p>
        ) : (
        <label className="flex flex-col gap-1 text-sm">
          <span className="sr-only">Khoảng thời gian</span>
          <Select value={tok} onChange={(e) => setRange(e.target.value)} aria-label="Khoảng thời gian chung" className="w-auto min-w-44" data-testid="filter-range">
            {RANGES.map((r) => <option key={r.token} value={r.token}>{r.label}</option>)}
            {tok === "custom" && <option value="custom">Tuỳ chỉnh (giữ nguyên)</option>}
          </Select>
        </label>
        )}
        <ConditionAdder fields={fields} onAdd={add} exactText={exactText} />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {onSaveDefault && <Button variant="ghost" onClick={onSaveDefault} disabled={!custom} data-testid="filter-save-default"><Save size={16} aria-hidden /> Lưu làm mặc định</Button>}
          <Button variant="ghost" onClick={onReset} disabled={!custom} data-testid="filter-reset"><RotateCcw size={16} aria-hidden /> Về mặc định</Button>
          {trailing}
        </div>
      </div>
      <Chips conds={conds} picks={picks} onRemove={remove} onClearPick={onClearPick} onClearPicks={onClearPicks} />
    </section>
  );
}
