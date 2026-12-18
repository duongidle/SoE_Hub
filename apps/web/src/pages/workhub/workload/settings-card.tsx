import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button, ErrorText, Field, Input, Select } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { checkHours, checkRange, checkShifts, DAY_NAMES, KEYS, moveItem, type HoursRule, type Range, type WorkloadParams } from "./settings-model";

export interface CatalogEntry { key: string; default: unknown }
export interface SettingEntry { key: string; value: unknown; version: number }

const asKey = <T,>(key: string, catalog: CatalogEntry[], rows: SettingEntry[]): { value: T; version: number | undefined } => {
  const row = rows.find((r) => r.key === key);
  return { value: (row ? row.value : catalog.find((c) => c.key === key)?.default) as T, version: row?.version };
};

/** One group of settings: a draft of the value, "Lưu" writes the key (a new key has no version, an existing one sends its version). */
function Group<T>({ title, hint, settingKey, catalog, rows, check, children }: { title: string; hint?: string; settingKey: string; catalog: CatalogEntry[]; rows: SettingEntry[]; check: (v: T) => string | null; children: (v: T, set: (v: T) => void) => React.ReactNode }) {
  const qc = useQueryClient();
  const cur = asKey<T>(settingKey, catalog, rows);
  const [draft, setDraft] = useState<T | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const value = draft ?? cur.value;
  const save = useMutation({
    mutationFn: (v: T) => api("PUT", `/system/settings/${settingKey}`, { value: v, ...(cur.version ? { version: cur.version } : {}) }),
    onSuccess: () => { setDraft(null); void qc.invalidateQueries({ queryKey: ["settings"] }); notify.ok("Đã lưu"); },
  });
  const submit = () => { const p = check(value); setProblem(p); if (!p) save.mutate(value); };
  return (
    <div className="flex flex-col gap-2 border-t border-border-soft pt-3 first:border-t-0 first:pt-0" data-testid={`setting-${settingKey}`}>
      <div className="text-sm font-medium">{title}</div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {children(value, (v) => { setDraft(v); setProblem(null); })}
      <ErrorText error={problem ?? save.error} />
      <div><Button variant="secondary" disabled={draft === null} loading={save.isPending} onClick={submit}>Lưu</Button></div>
    </div>
  );
}

function TimeRange({ value, onChange, label }: { value: Range; onChange: (r: Range) => void; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Input type="time" value={value.start} onChange={(e) => onChange({ ...value, start: e.target.value })} aria-label={`${label}: từ`} className="!w-28" />
      <span aria-hidden>-</span>
      <Input type="time" value={value.end} onChange={(e) => onChange({ ...value, end: e.target.value })} aria-label={`${label}: đến`} className="!w-28" />
    </span>
  );
}

const PARAM_FIELDS: { key: keyof WorkloadParams; label: string; unit: string; step?: number }[] = [
  { key: "capacity_hours", label: "Sức chứa mỗi ngày", unit: "giờ", step: 0.5 },
  { key: "overload_margin_min", label: "Ngưỡng quá tải (vượt sức chứa hơn)", unit: "phút" },
  { key: "overrun_min", label: "Việc quá giờ dự kiến mà chưa xong tính thêm", unit: "phút" },
  { key: "per_task_day_min", label: "Một việc chiếm tối đa mỗi ngày", unit: "phút" },
  { key: "name_similarity_pct", label: "Tên giống nhau từ", unit: "%" },
];

function HoursEditor({ value, set }: { value: HoursRule[]; set: (v: HoursRule[]) => void }) {
  const upd = (i: number, p: Partial<HoursRule>) => set(value.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const words = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
  return (
    <div className="flex flex-col gap-2" data-testid="workload-hours-table">
      {value.map((r, i) => (
        <div key={i} className="grid grid-cols-2 items-end gap-2 rounded-lg border border-border-soft p-2 sm:grid-cols-[minmax(0,2fr)_7rem_minmax(0,2fr)_minmax(0,2fr)_5rem_auto]" data-testid="workload-hours-row">
          <Field label="Tên dòng"><Input value={r.name} onChange={(e) => upd(i, { name: e.target.value })} maxLength={80} aria-label={`Tên dòng ${i + 1}`} /></Field>
          <Field label="Loại"><Select value={r.kind} onChange={(e) => upd(i, { kind: e.target.value as HoursRule["kind"] })} aria-label={`Loại dòng ${i + 1}`}><option value="any">Mọi việc</option><option value="task">Việc</option><option value="meeting">Họp</option></Select></Field>
          <Field label="Từ khoá trong tên"><Input key={r.keywords.join("|")} defaultValue={r.keywords.join(", ")} onBlur={(e) => upd(i, { keywords: words(e.target.value) })} placeholder="setup, catch up" aria-label={`Từ khoá dòng ${i + 1}`} /></Field>
          <Field label="Tag"><Input key={r.tags.join("|")} defaultValue={r.tags.join(", ")} onBlur={(e) => upd(i, { tags: words(e.target.value) })} placeholder="setup" aria-label={`Tag dòng ${i + 1}`} /></Field>
          <Field label="Phút"><Input type="number" min={1} max={1440} value={r.minutes} onChange={(e) => upd(i, { minutes: Number(e.target.value) })} aria-label={`Phút dòng ${i + 1}`} /></Field>
          <div className="col-span-2 flex items-center gap-1 sm:col-span-1">
            <Button variant="ghost" className="!px-2" disabled={i === 0} onClick={() => set(moveItem(value, i, -1))} aria-label={`Đưa dòng ${i + 1} lên`}><ArrowUp size={14} aria-hidden /></Button>
            <Button variant="ghost" className="!px-2" disabled={i === value.length - 1} onClick={() => set(moveItem(value, i, 1))} aria-label={`Đưa dòng ${i + 1} xuống`}><ArrowDown size={14} aria-hidden /></Button>
            <Button variant="ghost" className="!px-2" disabled={value.length <= 1} onClick={() => set(value.filter((_, j) => j !== i))} aria-label={`Xoá dòng ${i + 1}`}><Trash2 size={14} aria-hidden /></Button>
          </div>
        </div>
      ))}
      <div><Button variant="secondary" disabled={value.length >= 30} onClick={() => set([...value, { name: "", kind: "any", keywords: [], tags: [], minutes: 30 }])}><Plus size={14} aria-hidden /> Thêm dòng</Button></div>
    </div>
  );
}

/** The group "Workload" of the system settings (design 8.1): capacity, shifts, lunch, working days, holidays and the table of default hours. Only the Admin sees this page. */
export function WorkloadSettings({ catalog, rows, loaded }: { catalog: CatalogEntry[]; rows: SettingEntry[]; loaded: boolean }) {
  if (!loaded) return null;
  const common = { catalog, rows };
  return (
    <Card data-testid="workload-settings">
      <CardHeader><CardTitle>Workload</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <p className="text-muted-foreground">Một bộ số cho cả hệ thống, có hiệu lực ngay. Leader và Manager chỉ gán ca cho từng người.</p>
        <Group<WorkloadParams> {...common} title="Sức chứa và ngưỡng" settingKey={KEYS.params} check={(v) => (PARAM_FIELDS.some((f) => !Number.isFinite(v[f.key])) ? "Nhập số cho mọi ô." : null)}>
          {(v, set) => (
            <div className="grid gap-2 sm:grid-cols-2">
              {PARAM_FIELDS.map((f) => <Field key={f.key} label={`${f.label} (${f.unit})`}><Input type="number" step={f.step ?? 1} value={v[f.key]} onChange={(e) => set({ ...v, [f.key]: Number(e.target.value) })} aria-label={f.label} /></Field>)}
            </div>
          )}
        </Group>
        <Group<Range[]> {...common} title="Các ca làm" hint="Danh sách ca người dùng được chọn. Mỗi ca nên đủ số giờ làm sau khi trừ nghỉ trưa." settingKey={KEYS.shifts} check={checkShifts}>
          {(v, set) => (
            <div className="flex flex-col gap-2">
              {v.map((s, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2" data-testid="workload-shift-row">
                  <TimeRange value={s} onChange={(r) => set(v.map((x, j) => (j === i ? r : x)))} label={`Ca ${i + 1}`} />
                  <Button variant="ghost" className="!px-2" disabled={v.length <= 1} onClick={() => set(v.filter((_, j) => j !== i))} aria-label={`Xoá ca ${i + 1}`}><Trash2 size={14} aria-hidden /></Button>
                </div>
              ))}
              <div><Button variant="secondary" disabled={v.length >= 12} onClick={() => set([...v, { start: "08:30", end: "18:00" }])}><Plus size={14} aria-hidden /> Thêm ca</Button></div>
            </div>
          )}
        </Group>
        <Group<Range> {...common} title="Ca mặc định" hint="Ca của người chưa được gán ca." settingKey={KEYS.defaultShift} check={(v) => checkRange(v, "Ca mặc định")}>
          {(v, set) => <TimeRange value={v} onChange={set} label="Ca mặc định" />}
        </Group>
        <Group<Range> {...common} title="Nghỉ trưa" hint="Khối chung cho mọi ca: khoá trên lịch, không đặt việc, không tính vào sức chứa." settingKey={KEYS.lunch} check={(v) => checkRange(v, "Nghỉ trưa")}>
          {(v, set) => <TimeRange value={v} onChange={set} label="Nghỉ trưa" />}
        </Group>
        <Group<number[]> {...common} title="Ngày làm việc" settingKey={KEYS.workDays} check={(v) => (v.length === 0 ? "Chọn ít nhất một ngày làm việc." : null)}>
          {(v, set) => (
            <div className="flex flex-wrap gap-3" role="group" aria-label="Ngày làm việc">
              {DAY_NAMES.map((n, i) => <label key={n} className="flex items-center gap-1.5"><input type="checkbox" checked={v.includes(i + 1)} onChange={(e) => set(e.target.checked ? [...v, i + 1].sort() : v.filter((d) => d !== i + 1))} />{n}</label>)}
            </div>
          )}
        </Group>
        <Group<string[]> {...common} title="Ngày nghỉ lễ" hint="Workload không xếp việc vào ngày này; việc lặp mỗi ngày làm việc bỏ qua." settingKey={KEYS.holidays} check={(v) => (v.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d)) ? "Có ngày chưa điền." : null)}>
          {(v, set) => (
            <div className="flex flex-col gap-2">
              {v.map((d, i) => (
                <div key={i} className="flex items-center gap-2" data-testid="workload-holiday-row">
                  <Input type="date" value={d} onChange={(e) => set(v.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`Ngày nghỉ ${i + 1}`} className="!w-44" />
                  <Button variant="ghost" className="!px-2" onClick={() => set(v.filter((_, j) => j !== i))} aria-label={`Xoá ngày nghỉ ${i + 1}`}><Trash2 size={14} aria-hidden /></Button>
                </div>
              ))}
              <div><Button variant="secondary" disabled={v.length >= 400} onClick={() => set([...v, ""])}><Plus size={14} aria-hidden /> Thêm ngày nghỉ</Button></div>
            </div>
          )}
        </Group>
        <Group<HoursRule[]> {...common} title="Giờ mặc định theo loại" hint="Việc chưa có giờ dự kiến tính tạm theo bảng này; dòng khớp đầu tiên thắng (từ khoá trong tên hoặc tag), rồi giờ mặc định của list, rồi dòng không có từ khoá." settingKey={KEYS.hours} check={checkHours}>
          {(v, set) => <HoursEditor value={v} set={set} />}
        </Group>
      </CardContent>
    </Card>
  );
}
