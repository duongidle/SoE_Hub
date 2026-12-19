// The properties of a block of results (design module7 2.6, 7S-3): source, kind, fields (order, label, hide when empty), title, cards in a row, choosing,
// the detail sheet, the two sentences and the colour by value.
import { ArrowDown, ArrowUp, GripVertical, MoreHorizontal, Plus, X } from "lucide-react";
import { useState } from "react";
import { Input, Select } from "@/components/ui/form";
import { Menu, MenuCheckItem } from "@/components/ui/dropdown";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import { type FormConfig, patchBlock, type ResultBlock } from "./model";
import { Fld, Hint, PanelSection, SubLabel, useFolds } from "./panel-parts";
import { TONE_KEYS, TONE_STYLE, type Tone } from "./result-block";
import { fieldType, useFieldTypes, useSourceColumns } from "./source-api";
import { sourceOf, sourcesOf } from "./source-model";

type Kind = "table" | "cards" | "list" | "single";
const kindOf = (b: ResultBlock): Kind => (b.mode === "single" ? "single" : b.display ?? "list");
const KIND_LABEL: Record<Kind, string> = { table: "Bảng", cards: "Thẻ", list: "Danh sách", single: "Một kết quả" };

export function ResultProps({ cfg, block, change }: { cfg: FormConfig; block: ResultBlock; change: (c: FormConfig) => void }) {
  const set = (p: Record<string, unknown>) => change(patchBlock(cfg, block.id, p));
  const folds = useFolds({ detail: true, text: true, color: true });
  const source = sourceOf(cfg, block.source_id);
  const types = useFieldTypes(cfg);
  const cols = useSourceColumns(source?.kind === "datahub" ? source.table_id : null);
  const kind = kindOf(block);
  const fields = block.fields ?? [];
  const [drag, setDrag] = useState<number | null>(null);
  const rest = (source?.fields ?? []).filter((f) => !fields.some((x) => x.key === f.key));
  const label = (key: string) => source?.fields.find((f) => f.key === key)?.label ?? key;
  const move = (i: number, j: number) => { if (j < 0 || j >= fields.length || i === j) return; const n = [...fields]; const [x] = n.splice(i, 1); n.splice(j, 0, x!); set({ fields: n }); };
  const setField = (i: number, p: Record<string, unknown>) => set({ fields: fields.map((f, k) => (k === i ? { ...f, ...p } : f)) });
  const variants = block.variants;
  const vcol = source?.kind === "datahub" && variants ? cols.data?.columns.find((c) => c.key === source.fields.find((f) => f.key === variants.key)?.column_id) : undefined;
  const suggest = vcol?.options.map((o) => o.name) ?? [];
  const detail = new Set(block.detail_keys ?? []);
  const setKind = (k: Kind) => set(k === "single" ? { mode: "single", display: "cards" } : { mode: "repeat", display: k });
  const setTone = (i: number, t: Tone) => set({ variants: { ...variants!, items: variants!.items.map((x, j) => (j === i ? { ...x, bg: t, border: t, color: t } : x)) } });

  return (
    <div className="flex flex-col" data-testid="props-result">
      <PanelSection id="src" title="Nguồn" summary={source?.name ?? "Chưa có"} folds={folds}>
        <Fld label="Nguồn dữ liệu">
          <Select value={block.source_id} aria-label="Nguồn dữ liệu" data-testid="result-source" onChange={(e) => { const s = sourceOf(cfg, e.target.value); set({ source_id: e.target.value, fields: (s?.fields ?? []).slice(0, 3).map((f) => ({ key: f.key })), title_key: undefined, detail_keys: undefined, variants: undefined }); }}>
            {sourcesOf(cfg).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            {!source && <option value={block.source_id}>(nguồn đã xoá)</option>}
          </Select>
        </Fld>
        <Fld label="Kiểu hiển thị">
          <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Kiểu hiển thị" data-testid="result-kind">
            {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} data-testid={"result-kind-" + k}
                className={cn("min-h-9 cursor-pointer rounded-lg border px-2 py-1.5 text-sm", kind === k ? "border-primary bg-primary-soft font-semibold text-primary" : "border-border bg-card hover:bg-muted")}>{KIND_LABEL[k]}</button>
            ))}
          </div>
        </Fld>
        {(kind === "cards") && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">Số thẻ một hàng</span>
            <Segmented label="Số thẻ một hàng" value={String(block.per_row ?? 2)} onChange={(v) => set({ per_row: Number(v) })} items={[{ value: "1", label: "1", testid: "per-row-1" }, { value: "2", label: "2", testid: "per-row-2" }, { value: "3", label: "3", testid: "per-row-3" }]} />
          </div>
        )}
      </PanelSection>

      <PanelSection id="fields" title="Trường" summary={fields.length + " trường"} folds={folds} testid="result-fields">
        <div className="flex flex-col gap-1.5">
          {fields.map((f, i) => (
            <div key={f.key} draggable onDragStart={() => setDrag(i)} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag !== null) move(drag, i); setDrag(null); }} onDragEnd={() => setDrag(null)}
              className={cn("flex flex-col gap-1.5 rounded-lg border border-border-soft p-2", drag === i && "opacity-50")} data-testid="result-field" data-key={f.key}>
              <div className="flex items-center gap-1">
                <GripVertical size={14} className="shrink-0 cursor-grab text-faint" aria-hidden />
                <Input value={f.label ?? ""} placeholder={label(f.key)} aria-label={"Tên hiện của " + label(f.key)} onChange={(e) => setField(i, { label: e.target.value || undefined })} className="h-8 min-w-0 flex-1" />
                <button type="button" aria-label="Lên" disabled={i === 0} onClick={() => move(i, i - 1)} className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted disabled:opacity-40"><ArrowUp size={13} aria-hidden /></button>
                <button type="button" aria-label="Xuống" disabled={i === fields.length - 1} onClick={() => move(i, i + 1)} className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted disabled:opacity-40"><ArrowDown size={13} aria-hidden /></button>
                <Menu trigger={<button type="button" aria-label={"Tuỳ chọn của " + label(f.key)} data-testid="result-field-menu" className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted"><MoreHorizontal size={14} aria-hidden /></button>}>
                  <MenuCheckItem checked={!!f.hide_empty} onCheckedChange={(v) => setField(i, { hide_empty: v || undefined })} data-testid="result-field-hide-empty">Ẩn khi trống</MenuCheckItem>
                </Menu>
                <button type="button" aria-label={"Bỏ trường " + label(f.key)} onClick={() => set({ fields: fields.filter((_, k) => k !== i) })} data-testid="result-field-remove" className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-bad-bg hover:text-bad"><X size={13} aria-hidden /></button>
              </div>
            </div>
          ))}
          {fields.length === 0 && <Hint>Chưa có trường nào.</Hint>}
        </div>
        {rest.length > 0 && (
          <Select value="" aria-label="Thêm trường" data-testid="result-add-field" onChange={(e) => { if (e.target.value) set({ fields: [...fields, { key: e.target.value }] }); }}>
            <option value="">+ Thêm trường…</option>
            {rest.map((f) => <option key={f.key} value={f.key}>{f.label || f.key}</option>)}
          </Select>
        )}
        {fields.length > 0 && (
          <Fld label="Trường làm tiêu đề">
            <Select value={block.title_key ?? ""} aria-label="Trường làm tiêu đề" data-testid="result-title-key" onChange={(e) => set({ title_key: e.target.value || undefined })}>
              <option value="">Trường đầu tiên</option>
              {fields.map((f) => <option key={f.key} value={f.key}>{f.label || label(f.key)}</option>)}
            </Select>
          </Fld>
        )}
      </PanelSection>

      <PanelSection id="detail" title="Ngăn chi tiết" summary={detail.size ? detail.size + " trường" : "Mọi trường"} folds={folds}>
        <Hint>Bấm một kết quả mở ngăn này. Không tích thì hiện mọi trường của khối.</Hint>
        {(source?.fields ?? []).map((f) => (
          <label key={f.key} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-primary" checked={detail.has(f.key)} onChange={(e) => { const n = new Set(detail); if (e.target.checked) n.add(f.key); else n.delete(f.key); set({ detail_keys: n.size ? [...n] : undefined }); }} data-testid={"detail-" + f.key} />
            <span className="min-w-0 truncate">{f.label || f.key}</span>
          </label>
        ))}
      </PanelSection>

      <PanelSection id="text" title="Câu hiện ra" summary={block.idle_text || block.empty_text ? "Đã đặt" : "Mặc định"} folds={folds}>
        <Fld label="Khi chưa nhập"><Input value={block.idle_text ?? ""} maxLength={300} placeholder="Chọn ngành để xem khách hàng" onChange={(e) => set({ idle_text: e.target.value || undefined })} data-testid="result-idle" /></Fld>
        <Fld label="Khi không có kết quả"><Input value={block.empty_text ?? ""} maxLength={300} placeholder="Không có kết quả." onChange={(e) => set({ empty_text: e.target.value || undefined })} data-testid="result-empty" /></Fld>
      </PanelSection>

      <PanelSection id="color" title="Màu theo giá trị" summary={variants ? label(variants.key) : "Không"} folds={folds}>
        <Fld label="Đổi màu theo trường">
          <Select value={variants?.key ?? ""} aria-label="Đổi màu theo trường" data-testid="variant-key" onChange={(e) => set({ variants: e.target.value ? { key: e.target.value, items: variants?.key === e.target.value ? variants.items : [] } : undefined })}>
            <option value="">Không đổi màu</option>
            {(source?.fields ?? []).map((f) => <option key={f.key} value={f.key}>{f.label || f.key} {fieldType(types, source!, f.key) === "text" ? "" : ""}</option>)}
          </Select>
        </Fld>
        {variants && (
          <div className="flex flex-col gap-1.5">
            <SubLabel>Mỗi giá trị một màu</SubLabel>
            {variants.items.map((it, i) => {
              const tone = (it.bg && it.bg in TONE_STYLE ? it.bg : "muted") as Tone;
              const st = TONE_STYLE[tone];
              return (
                <div key={i} className="flex items-center gap-1.5" data-testid="variant-row">
                  <Input value={it.value} list={"vs-" + block.id} placeholder="Giá trị" aria-label="Giá trị" className="h-8 min-w-0 flex-1" onChange={(e) => set({ variants: { ...variants, items: variants.items.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) } })} />
                  <Select value={tone} aria-label="Màu" className="h-8 w-28 shrink-0" onChange={(e) => setTone(i, e.target.value as Tone)}>{TONE_KEYS.map((t) => <option key={t} value={t}>{TONE_STYLE[t].label}</option>)}</Select>
                  <span aria-hidden className={cn("inline-flex h-8 w-10 shrink-0 items-center justify-center rounded-md border text-xs font-semibold", st.bg, st.border, st.text)}>Aa</span>
                  <button type="button" aria-label="Bỏ giá trị" onClick={() => set({ variants: { ...variants, items: variants.items.filter((_, j) => j !== i) } })} className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted"><X size={13} aria-hidden /></button>
                </div>
              );
            })}
            <datalist id={"vs-" + block.id}>{suggest.map((v) => <option key={v} value={v} />)}</datalist>
            <button type="button" className="flex min-h-9 cursor-pointer items-center gap-1.5 self-start text-sm font-medium text-primary hover:underline" data-testid="variant-add" onClick={() => set({ variants: { ...variants, items: [...variants.items, { value: suggest.find((v) => !variants.items.some((x) => x.value === v)) ?? "", bg: "ok", border: "ok", color: "ok" }] } })}><Plus size={14} aria-hidden />Thêm giá trị</button>
          </div>
        )}
      </PanelSection>
    </div>
  );
}
