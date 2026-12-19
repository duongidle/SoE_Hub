// The "Nguồn dữ liệu" group in the properties of a question (design module7 2.7, 7S-3): the choices come from a source, the answer is filled from a chosen result,
// or the question only feeds a source (no column, not saved).
import { Select } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { type FormConfig, patchBlock, type Question } from "./model";
import { Fld, Hint, PanelSection, type Folds } from "./panel-parts";
import { fieldType, useFieldTypes } from "./source-api";
import { autofillFits, choiceFits, clearAutofill, clearChoiceFrom, resultBlocks, setAutofill, setChoiceFrom, sourceOf, sourcesOf } from "./source-model";

export function QuestionSourceSection({ cfg, q, change, folds }: { cfg: FormConfig; q: Question; change: (c: FormConfig) => void; folds: Folds }) {
  const types = useFieldTypes(cfg);
  const sources = sourcesOf(cfg);
  const opts = (fit: (t: string) => boolean) => sources.flatMap((s) => s.fields.filter((f) => fit(fieldType(types, s, f.key))).map((f) => ({ v: s.id + ":" + f.key, label: s.name + " · " + (f.label || f.key) })));
  const split = (v: string) => { const i = v.indexOf(":"); return [v.slice(0, i), v.slice(i + 1)] as const; };
  const choice = q.options_from;
  const fill = q.autofill;
  const choiceOpts = q.input === "single_select" && !fill ? opts((t) => choiceFits({ ...q, options_from: undefined } as Question, t)) : [];
  const fillOpts = !choice ? opts((t) => autofillFits({ ...q, autofill: undefined } as Question, t)) : [];
  const canChoose = choice || choiceOpts.length > 0;
  const canFill = fill || fillOpts.length > 0;
  const noPick = fill && !resultBlocks(cfg).some((b) => b.source_id === fill.source_id && b.select);
  const summary = choice ? "Lựa chọn từ nguồn" : fill ? "Tự điền" : q.param_only ? "Chỉ tra cứu" : "Không dùng";
  return (
    <PanelSection id="source" title="Nguồn dữ liệu" summary={summary} folds={folds} testid="source-section">
      <Switch checked={!!q.param_only} onChange={(v) => change(patchBlock(cfg, q.id, v ? { param_only: true, column_id: null } : { param_only: undefined }))} label="Chỉ để tra cứu" hint="Không lưu vào bảng" testid="q-param-only" />
      {canChoose && (
        <Fld label="Lấy lựa chọn từ nguồn">
          <Select value={choice ? choice.source_id + ":" + choice.key : ""} aria-label="Lấy lựa chọn từ nguồn" data-testid="q-options-from" onChange={(e) => { if (!e.target.value) return change(clearChoiceFrom(cfg, q.id)); const [s, k] = split(e.target.value); change(setChoiceFrom(cfg, q.id, s, k)); }}>
            <option value="">{choice ? "Bỏ, tự đặt lựa chọn" : "Không dùng"}</option>
            {opts((t) => t !== "checkbox" && !/^(multi_select|set|tags|user|relation|attachment)$/.test(t)).map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
          </Select>
        </Fld>
      )}
      {canFill && (
        <>
          <Fld label="Tự điền từ kết quả đã chọn">
            <Select value={fill ? fill.source_id + ":" + fill.key : ""} aria-label="Tự điền từ kết quả đã chọn" data-testid="q-autofill" onChange={(e) => { if (!e.target.value) return change(clearAutofill(cfg, q.id)); const [s, k] = split(e.target.value); change(setAutofill(cfg, q.id, s, k, fill?.locked ?? false)); }}>
              <option value="">{fill ? "Bỏ" : "Không dùng"}</option>
              {(fill ? opts(() => true) : fillOpts).map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
            </Select>
          </Fld>
          {fill && (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">Người điền</span>
              <Segmented label="Người điền" value={fill.locked ? "lock" : "free"} onChange={(v) => change(patchBlock(cfg, q.id, { autofill: { ...fill, locked: v === "lock" } }))} items={[{ value: "lock", label: "Không sửa được", testid: "autofill-locked" }, { value: "free", label: "Cho sửa", testid: "autofill-free" }]} />
            </div>
          )}
          {noPick && sourceOf(cfg, fill.source_id) && <Hint className="text-warn">Form cần một khối kết quả của nguồn này, bật "Cho chọn kết quả".</Hint>}
        </>
      )}
      {!canChoose && !canFill && !q.param_only && <Hint>Không có trường nào hợp với câu này.</Hint>}
      <Hint>{sources.length === 0 ? "Thêm nguồn ở tab Nguồn." : ""}</Hint>
    </PanelSection>
  );
}
