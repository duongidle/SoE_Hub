import { useState } from "react";
import { Button, Input, Modal, Select } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { isoWeekday } from "../workhub/model";
import { DateField } from "./date-field";
import { defaultRule, describeRule, nthOfMonth, presetOf, presetOptions, presetRule, weekdayFull, type Freq, type Preset, type Rule } from "./recurrence-model";

const UNITS: { value: Freq; label: string }[] = [{ value: "DAILY", label: "ngày" }, { value: "WEEKLY", label: "tuần" }, { value: "MONTHLY", label: "tháng" }, { value: "YEARLY", label: "năm" }];
const SHORT = ["", "T2", "T3", "T4", "T5", "T6", "T7", "CN"];

/** The menu "Lặp lại" like Google: the entries for the day of the event, and "Tuỳ chỉnh…" with its own box. */
export function RecurrenceField({ date, allDay, rule, exotic, onChange }: { date: string; allDay: boolean; rule: Rule | null; exotic: boolean; onChange: (rule: Rule | null) => void }) {
  const [custom, setCustom] = useState(false);
  const current = presetOf(rule, date, allDay);
  const options = presetOptions(date);
  const value: Preset = exotic && !rule ? "custom" : current;
  const pick = (v: string) => {
    const p = v as Preset;
    if (p === "none") onChange(null);
    else if (p === "custom") setCustom(true);
    else onChange(presetRule(p, date));
  };
  return (
    <div className="flex flex-col gap-1.5" data-testid="recurrence-field">
      <Select value={value} onChange={(e) => pick(e.target.value)} aria-label="Lặp lại" data-testid="recurrence-select">
        {options.map((o) => <option key={o.value} value={o.value}>{o.value === "custom" && rule && current === "custom" ? describeRule(rule) : o.value === "custom" && exotic && !rule ? "Lặp lại tuỳ chỉnh (giữ nguyên)" : o.label}</option>)}
      </Select>
      {rule && current === "custom" && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span data-testid="recurrence-text">{describeRule(rule)}</span><button type="button" className="text-primary hover:underline" onClick={() => setCustom(true)}>Sửa</button></div>
      )}
      {custom && <CustomRule date={date} initial={rule ?? { ...defaultRule(date), freq: "WEEKLY" }} onClose={() => setCustom(false)} onSave={(r) => { setCustom(false); onChange(r); }} />}
    </div>
  );
}

function CustomRule({ date, initial, onClose, onSave }: { date: string; initial: Rule; onClose: () => void; onSave: (r: Rule) => void }) {
  const [r, setR] = useState<Rule>(initial);
  const [interval, setInterval_] = useState(String(initial.interval));
  const { n, last } = nthOfMonth(date);
  const wd = isoWeekday(date);
  const set = (p: Partial<Rule>) => setR((x) => ({ ...x, ...p }));
  const ok = r.freq !== "WEEKLY" || r.byDay.length > 0;
  const monthlyValue = r.monthly.kind === "day" ? "day" : r.monthly.n === -1 ? "last" : "nth";
  const endKind = r.end.kind;
  return (
    <Modal title="Lặp lại tuỳ chỉnh" open onClose={onClose} maxWidth="max-w-md">
      <div className="flex flex-col gap-4" data-testid="recurrence-custom">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Lặp lại mỗi</span>
          <Input className="!w-16" type="number" min={1} max={99} value={interval} aria-label="Khoảng lặp" onChange={(e) => { setInterval_(e.target.value); const v = Math.floor(Number(e.target.value)); if (v >= 1 && v <= 99) set({ interval: v }); }} />
          <Select value={r.freq} onChange={(e) => { const f = e.target.value as Freq; set({ freq: f, byDay: f === "WEEKLY" ? (r.byDay.length ? r.byDay : [wd]) : r.byDay }); }} aria-label="Đơn vị lặp" className="!w-auto">
            {UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
          </Select>
        </div>
        {r.freq === "WEEKLY" && (
          <div role="group" aria-label="Lặp vào" className="flex flex-wrap gap-1.5">
            {[1, 2, 3, 4, 5, 6, 7].map((w) => {
              const on = r.byDay.includes(w);
              return <button key={w} type="button" aria-pressed={on} aria-label={weekdayFull(w)} onClick={() => set({ byDay: on ? r.byDay.filter((x) => x !== w) : [...r.byDay, w] })} className={cn("grid size-9 place-items-center rounded-full text-xs", on ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}>{SHORT[w]}</button>;
            })}
          </div>
        )}
        {r.freq === "MONTHLY" && (
          <Select value={monthlyValue} aria-label="Lặp theo tháng" onChange={(e) => set({ monthly: e.target.value === "day" ? { kind: "day", day: Number(date.slice(8, 10)) } : { kind: "nth", n: e.target.value === "last" ? -1 : n, weekday: wd } })}>
            <option value="day">Hằng tháng vào ngày {Number(date.slice(8, 10))}</option>
            {n <= 4 && <option value="nth">Hằng tháng vào {weekdayFull(wd)} thứ {["", "nhất", "hai", "ba", "tư"][n]}</option>}
            {last && <option value="last">Hằng tháng vào {weekdayFull(wd)} cuối cùng</option>}
          </Select>
        )}
        <fieldset className="flex flex-col gap-2 text-sm">
          <legend className="mb-1 text-xs font-medium">Kết thúc</legend>
          <label className="flex items-center gap-2"><input type="radio" name="rec-end" checked={endKind === "never"} onChange={() => set({ end: { kind: "never" } })} />Không bao giờ</label>
          <label className="flex items-center gap-2"><input type="radio" name="rec-end" checked={endKind === "until"} onChange={() => set({ end: { kind: "until", date } })} />Vào ngày
            {r.end.kind === "until" && <DateField value={r.end.date} onChange={(d) => set({ end: { kind: "until", date: d } })} label="Kết thúc vào ngày" className="w-36" />}</label>
          <label className="flex items-center gap-2"><input type="radio" name="rec-end" checked={endKind === "count"} onChange={() => set({ end: { kind: "count", count: 10 } })} />Sau
            {r.end.kind === "count" && <><Input className="!w-16" type="number" min={1} max={999} aria-label="Số lần" value={r.end.count} onChange={(e) => set({ end: { kind: "count", count: Math.max(1, Math.floor(Number(e.target.value)) || 1) } })} />lần</>}</label>
        </fieldset>
        <p className="text-xs text-muted-foreground" data-testid="recurrence-preview">{describeRule(r)}</p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Huỷ</Button>
          <Button disabled={!ok} onClick={() => onSave(r)} data-testid="recurrence-done">Xong</Button>
        </div>
      </div>
    </Modal>
  );
}
