// The window that sets up one data source (design module7 2.5, 7S-3): a Datahub table or an internal API (Knowledge), the fields, the filters,
// the order, how many results and when it runs; "Xem thử" shows a few real results. Everything is picked from lists made from the table.
import type { FilterNode } from "@soe/shared";
import { useMutation } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Button, Input, Modal, Select } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { ApiError, api } from "@/lib/api";
import { FilterEditor } from "@/pages/datahub/filter-editor";
import type { Column } from "@/lib/datahub/types";
import { cn } from "@/lib/utils";
import { metaOf } from "./kinds";
import { type FormConfig, type SourceDef, type SourceParam } from "./model";
import { Fld, Hint } from "./panel-parts";
import { valueText } from "./result-block";
import { kindOfField, type LookupResult, newFieldKey, OP_LABEL, PARAM_INPUT_LIST, questionList } from "./source-model";
import { type SrcApi, type SrcColumn, useInternalApis, useSourceColumns, useSourceTables } from "./source-api";
import { questionTitle } from "./names";

/** A label above a group of buttons (a label element would press the first button when its text is clicked). */
export const Group = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="flex min-w-0 flex-col gap-1.5"><span className="text-xs font-medium text-muted-foreground">{label}</span>{children}</div>;
const SECTION = "flex flex-col gap-2";
const H = "m-0 text-sm font-semibold";
const LIST_RESULTS = 5;

/** A source column as the filter editor of the Datahub reads a column. */
const RESULT_TYPE: Record<string, string> = { text: "text", number: "number", date: "date", datetime: "datetime", boolean: "checkbox", enum: "single_select", set: "multi_select" };
function asColumn(c: SrcColumn): Column {
  return {
    id: c.key, key: c.key, name: c.name, type: c.type, position: 0, required: false, unique: false, default_value: null, description: null, display: {}, version: 1, calc: null,
    config: { options: c.options.map((o) => ({ id: o.id, name: o.name, ...(o.color ? { color: o.color } : {}) })), result_type: RESULT_TYPE[c.field_type ?? "text"] ?? "text" },
  };
}
const Icon = ({ type }: { type: string }) => { const I = metaOf("question", kindOfField(type)).icon; return <I size={14} aria-hidden />; };

function Check({ on, label, sub, disabled, onChange, testid }: { on: boolean; label: React.ReactNode; sub?: string; disabled?: boolean; onChange: (v: boolean) => void; testid?: string }) {
  return (
    <label className={cn("flex min-h-9 items-center gap-2 rounded-lg px-2 py-1 text-sm", disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-muted")}>
      <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} data-testid={testid} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {sub && <span className="shrink-0 text-xs text-muted-foreground">{sub}</span>}
    </label>
  );
}

function blank(kind: "datahub" | "internal", id: string, name: string): SourceDef {
  return kind === "datahub" ? { id, name, kind, table_id: null, params: [], sort: [], fields: [], limit: 50, run: "auto" } : { id, name, kind, operation: "", params: [], fields: [], limit: 50, run: "auto" };
}

export function SourceEditor({ cfg, source, formId, tableIssue, onSave, onClose }: {
  cfg: FormConfig; source: SourceDef; formId: string; tableIssue?: boolean; onSave: (s: SourceDef) => Promise<void>; onClose: () => void;
}) {
  const [s, setS] = useState<SourceDef>(source);
  const [sample, setSample] = useState<Record<string, unknown>>({});
  const tables = useSourceTables();
  const cols = useSourceColumns(s.kind === "datahub" ? s.table_id : null);
  const apis = useInternalApis(s.kind === "internal");
  const questions = useMemo(() => questionList(cfg).filter((q) => PARAM_INPUT_LIST.includes(q.input) && q.options_from?.source_id !== s.id), [cfg, s.id]);
  const columns = cols.data?.columns ?? [];
  const usable = columns.filter((c) => c.usable);
  const api_ = apis.data?.find((a) => a.operation === s.operation);
  const patch = (p: Partial<SourceDef>) => setS((x) => ({ ...x, ...p }));
  const save = useMutation({ mutationFn: () => onSave({ ...s, name: s.name.trim() }) });
  const preview = useMutation({
    mutationFn: () => api<LookupResult>("POST", "/forms/" + formId + "/sources/preview", { source_id: s.id, answers: sample, source: { ...s, name: s.name.trim() || "Nguồn" } }),
  });
  const err = save.error ?? preview.error;
  const errText = err instanceof ApiError ? err.message : err ? "Không kết nối được máy chủ." : null;

  const setKind = (k: "datahub" | "internal") => { if (k !== s.kind) setS(blank(k, s.id, s.name)); };
  const setTable = (id: string) => {
    setS({ ...blank("datahub", s.id, s.name), table_id: id || null, limit: s.limit, run: s.run });
  };
  // the columns of the new table arrive after the choice: the first few usable ones are ticked then
  const [seeded, setSeeded] = useState<string | null>(source.fields.length ? source.table_id ?? null : null);
  if (s.kind === "datahub" && s.table_id && cols.data && seeded !== s.table_id) {
    setSeeded(s.table_id);
    if (s.fields.length === 0) {
      const f: SourceDef["fields"] = [];
      for (const c of usable.slice(0, 4)) f.push({ key: newFieldKey({ fields: f }, c.name), label: c.name, column_id: c.key });
      setS((x) => ({ ...x, fields: f }));
    }
  }
  const tickColumn = (c: SrcColumn, on: boolean) => setS((x) => on
    ? { ...x, fields: [...x.fields, { key: newFieldKey(x, c.name), label: c.name, column_id: c.key }] }
    : { ...x, fields: x.fields.filter((f) => f.column_id !== c.key) });
  const setOperation = (op: string) => {
    const a = apis.data?.find((x) => x.operation === op);
    const f: SourceDef["fields"] = [];
    for (const x of (a?.fields ?? []).slice(0, 4)) f.push({ key: newFieldKey({ fields: f }, x.label), label: x.label, path: x.path });
    setS({ ...blank("internal", s.id, s.name), operation: op, fields: f, limit: s.limit, run: s.run });
  };
  const tickApiField = (a: SrcApi["fields"][number], on: boolean) => setS((x) => on
    ? { ...x, fields: [...x.fields, { key: newFieldKey(x, a.label), label: a.label, path: a.path }] }
    : { ...x, fields: x.fields.filter((f) => f.path !== a.path) });

  const setParam = (i: number, p: Partial<SourceParam>) => setS((x) => ({ ...x, params: x.params.map((q, j) => (j === i ? { ...q, ...p } : q)) }));
  const colOf = (key?: string) => columns.find((c) => c.key === key);
  const problem = !s.name.trim() ? "Đặt tên cho nguồn." : s.kind === "datahub" ? (!s.table_id ? "Chọn bảng." : s.fields.length === 0 ? "Tích ít nhất một trường." : null) : !s.operation ? "Chọn nguồn bài." : s.fields.length === 0 ? "Tích ít nhất một trường." : null;
  const needsSample = s.params.filter((p) => p.question_id);

  return (
    <Modal title={source.fields.length || source.table_id || source.operation ? "Sửa nguồn dữ liệu" : "Thêm nguồn dữ liệu"} open onClose={onClose} maxWidth="max-w-2xl" fixedHeader
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span role="alert" className="min-w-0 flex-1 text-sm text-bad [overflow-wrap:anywhere]" data-testid="source-error">{errText}</span>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>Huỷ</Button>
            <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!!problem} disabledReason={problem ?? undefined} data-testid="source-save">Lưu nguồn</Button>
          </div>
        </div>
      }>
      <div className="flex flex-col gap-5" data-testid="source-editor">
        <div className="grid gap-3 sm:grid-cols-2">
          <Fld label="Tên nguồn"><Input value={s.name} maxLength={100} placeholder="Ví dụ: Khách hàng" onChange={(e) => patch({ name: e.target.value })} data-testid="source-name" /></Fld>
          <Group label="Lấy dữ liệu từ">
            <Segmented label="Loại nguồn" value={s.kind} onChange={setKind} items={[{ value: "datahub", label: "Bảng Datahub", testid: "source-kind-datahub" }, { value: "internal", label: "Bài Knowledge", testid: "source-kind-internal" }]} />
          </Group>
        </div>

        {s.kind === "datahub" ? (
          <>
            <Fld label="Bảng">
              <Select value={s.table_id ?? ""} onChange={(e) => setTable(e.target.value)} aria-label="Bảng" data-testid="source-table">
                <option value="">{tableIssue ? "Chọn lại bảng…" : "Chọn bảng…"}</option>
                {(tables.data ?? []).map((d) => <optgroup key={d.datahub_id} label={d.datahub_name}>{d.tables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>)}
              </Select>
              {tableIssue && !s.table_id && <span className="text-xs text-warn">Bảng cũ không phải của bạn. Chọn bảng của bạn.</span>}
            </Fld>
            {s.table_id && cols.isLoading && <Hint>Đang tải cột…</Hint>}
            {s.table_id && columns.length > 0 && (
              <>
                <section className={SECTION}>
                  <h3 className={H}>Trường hiển thị</h3>
                  <div className="grid gap-x-3 gap-y-0.5 sm:grid-cols-2" data-testid="source-columns">
                    {columns.map((c) => (
                      <Check key={c.key} on={s.fields.some((f) => f.column_id === c.key)} disabled={!c.usable} onChange={(v) => tickColumn(c, v)} testid={"source-col-" + c.key}
                        label={<span className="flex items-center gap-2"><span className="text-muted-foreground"><Icon type={c.type} /></span><span className="truncate">{c.name}</span></span>} sub={c.usable ? undefined : "không dùng được"} />
                    ))}
                  </div>
                </section>

                <section className={SECTION}>
                  <h3 className={H}>Lọc theo câu hỏi</h3>
                  {s.params.map((p, i) => {
                    const q = questions.find((x) => x.id === p.question_id);
                    const col = colOf(p.column_id);
                    const colsFor = usable.filter((c) => !q || (c.param_ops[q.input] ?? []).length > 0);
                    const ops = q && col ? col.param_ops[q.input] ?? [] : [];
                    return (
                      <div key={i} className="relative grid gap-2 rounded-xl border border-border-soft p-2.5 pr-10 sm:grid-cols-3" data-testid="source-param">
                        <button type="button" aria-label="Bỏ điều kiện" onClick={() => setS((x) => ({ ...x, params: x.params.filter((_, j) => j !== i) }))} className="absolute right-1 top-1 inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"><X size={14} aria-hidden /></button>
                        <Fld label="Câu hỏi">
                          <Select value={p.question_id ?? ""} aria-label="Câu hỏi" data-testid="param-question" onChange={(e) => { const nq = questions.find((x) => x.id === e.target.value); const ok = nq && col && (col.param_ops[nq.input] ?? []).length > 0; setParam(i, { question_id: e.target.value, ...(ok ? { op: (col!.param_ops[nq!.input] ?? []).includes(p.op ?? "") ? p.op : col!.param_ops[nq!.input]![0] } : { column_id: "", op: "" }) }); }}>
                            <option value="">Chọn câu…</option>
                            {questions.map((x) => <option key={x.id} value={x.id}>{questionTitle(x)}</option>)}
                          </Select>
                        </Fld>
                        <Fld label="Cột">
                          <Select value={p.column_id ?? ""} aria-label="Cột" data-testid="param-column" disabled={!q} onChange={(e) => { const c = colOf(e.target.value); const o = q && c ? c.param_ops[q.input] ?? [] : []; setParam(i, { column_id: e.target.value, op: o[0] ?? "" }); }}>
                            <option value="">Chọn cột…</option>
                            {colsFor.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
                          </Select>
                        </Fld>
                        <Fld label="Phép so sánh">
                          <Select value={p.op ?? ""} aria-label="Phép so sánh" data-testid="param-op" disabled={ops.length === 0} onChange={(e) => setParam(i, { op: e.target.value })}>
                            {ops.length === 0 && <option value="">—</option>}
                            {ops.map((o) => <option key={o} value={o}>{OP_LABEL[o] ?? o}</option>)}
                          </Select>
                        </Fld>
                        <div className="sm:col-span-3"><Switch checked={!!p.required} onChange={(v) => setParam(i, { required: v })} label="Bắt buộc điền câu này mới tra cứu" testid="param-required" /></div>
                      </div>
                    );
                  })}
                  {s.params.length < 10 && questions.length > 0 && (
                    <button type="button" className="flex min-h-9 cursor-pointer items-center gap-1.5 self-start text-sm font-medium text-primary hover:underline" onClick={() => setS((x) => ({ ...x, params: [...x.params, { question_id: "", column_id: "", op: "" }] }))} data-testid="param-add"><Plus size={14} aria-hidden />Thêm điều kiện</button>
                  )}
                  {questions.length === 0 && <Hint>Thêm câu hỏi vào form để lọc theo câu trả lời.</Hint>}
                </section>

                <section className={SECTION}>
                  <h3 className={H}>Luôn lọc</h3>
                  <p className="m-0 text-xs text-muted-foreground">Chỉ lấy các dòng thoả điều kiện, người điền không đổi được.</p>
                  <div data-testid="source-fixed"><FilterEditor key={s.table_id} columns={usable.map(asColumn)} value={s.fixed as FilterNode | undefined} onChange={(n) => patch({ fixed: n })} idPrefix="source-fixed" /></div>
                </section>

                <section className={SECTION}>
                  <h3 className={H}>Sắp xếp</h3>
                  {(s.sort ?? []).map((o, i) => (
                    <div key={i} className="flex items-center gap-2" data-testid="source-sort">
                      <Select value={o.column_id} aria-label="Cột sắp xếp" onChange={(e) => patch({ sort: (s.sort ?? []).map((x, j) => (j === i ? { ...x, column_id: e.target.value } : x)) })}>
                        {usable.filter((c) => c.field_type !== "set").map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
                      </Select>
                      <Select value={o.dir} aria-label="Chiều sắp xếp" className="w-36 shrink-0" onChange={(e) => patch({ sort: (s.sort ?? []).map((x, j) => (j === i ? { ...x, dir: e.target.value as "asc" | "desc" } : x)) })}>
                        <option value="asc">Tăng dần</option><option value="desc">Giảm dần</option>
                      </Select>
                      <button type="button" aria-label="Bỏ sắp xếp" onClick={() => patch({ sort: (s.sort ?? []).filter((_, j) => j !== i) })} className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"><X size={14} aria-hidden /></button>
                    </div>
                  ))}
                  {(s.sort ?? []).length < 3 && <button type="button" className="flex min-h-9 cursor-pointer items-center gap-1.5 self-start text-sm font-medium text-primary hover:underline" onClick={() => patch({ sort: [...(s.sort ?? []), { column_id: usable.find((c) => c.field_type !== "set")?.key ?? "", dir: "asc" }] })} data-testid="sort-add"><Plus size={14} aria-hidden />Thêm sắp xếp</button>}
                </section>
              </>
            )}
          </>
        ) : (
          <>
            <Fld label="Nguồn bài">
              <Select value={s.operation ?? ""} aria-label="Nguồn bài" data-testid="source-operation" onChange={(e) => setOperation(e.target.value)}>
                <option value="">Chọn…</option>
                {(apis.data ?? []).filter((a) => a.enabled || a.operation === s.operation).map((a) => <option key={a.operation} value={a.operation}>{a.label}{a.enabled ? "" : " (đang tắt)"}</option>)}
              </Select>
              {api_ && <span className="text-xs text-muted-foreground">{api_.description}</span>}
            </Fld>
            {api_ && (
              <>
                <section className={SECTION}>
                  <h3 className={H}>Tham số</h3>
                  {api_.params.map((def) => {
                    const p = s.params.find((x) => x.name === def.name);
                    const mode = !p ? "none" : p.question_id !== undefined ? "question" : "value";
                    const setP = (n: SourceParam | null) => setS((x) => ({ ...x, params: [...x.params.filter((y) => y.name !== def.name), ...(n ? [n] : [])] }));
                    return (
                      <div key={def.name} className="grid gap-2 rounded-xl border border-border-soft p-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]" data-testid="internal-param">
                        <Fld label={def.label + (def.required ? " (bắt buộc)" : "")}>
                          <Select value={mode} aria-label={def.label} onChange={(e) => setP(e.target.value === "none" ? null : e.target.value === "question" ? { name: def.name, question_id: "", required: def.required } : { name: def.name, value: def.values?.[0] ?? "" })}>
                            {!def.required && <option value="none">Không dùng</option>}
                            <option value="question">Lấy từ câu hỏi</option>
                            <option value="value">Giá trị cố định</option>
                          </Select>
                        </Fld>
                        {mode === "question" && (
                          <Fld label="Câu hỏi">
                            <Select value={p?.question_id ?? ""} aria-label="Câu hỏi" data-testid="internal-param-question" onChange={(e) => setP({ ...p!, question_id: e.target.value })}>
                              <option value="">Chọn câu…</option>
                              {questions.map((x) => <option key={x.id} value={x.id}>{questionTitle(x)}</option>)}
                            </Select>
                          </Fld>
                        )}
                        {mode === "value" && (
                          <Fld label="Giá trị">
                            {def.values ? <Select value={String(p?.value ?? "")} aria-label="Giá trị" onChange={(e) => setP({ ...p!, value: e.target.value })}>{def.values.map((v) => <option key={v} value={v}>{v}</option>)}</Select>
                              : <Input value={String(p?.value ?? "")} aria-label="Giá trị" onChange={(e) => setP({ ...p!, value: e.target.value })} />}
                          </Fld>
                        )}
                        {mode === "question" && <div className="sm:col-span-2"><Switch checked={!!p?.required} onChange={(v) => setP({ ...p!, required: v })} label="Bắt buộc điền câu này mới tra cứu" /></div>}
                      </div>
                    );
                  })}
                </section>
                <section className={SECTION}>
                  <h3 className={H}>Trường hiển thị</h3>
                  <div className="grid gap-x-3 gap-y-0.5 sm:grid-cols-2">
                    {api_.fields.map((a) => <Check key={a.path} on={s.fields.some((f) => f.path === a.path)} onChange={(v) => tickApiField(a, v)} label={<span className="flex items-center gap-2"><span className="text-muted-foreground"><Icon type={a.type} /></span>{a.label}</span>} />)}
                  </div>
                </section>
              </>
            )}
          </>
        )}

        <section className="grid gap-3 sm:grid-cols-2">
          <Fld label="Số kết quả tối đa"><Input type="number" min={1} max={500} value={s.limit ?? 50} onChange={(e) => patch({ limit: Math.max(1, Math.min(500, Number(e.target.value) || 50)) })} data-testid="source-limit" /></Fld>
          <Group label="Khi nào chạy">
            <Segmented label="Khi nào chạy" value={s.run ?? "auto"} onChange={(v) => patch({ run: v })} items={[{ value: "auto", label: "Tự động", testid: "source-run-auto" }, { value: "button", label: "Bấm nút Tra cứu", testid: "source-run-button" }]} />
          </Group>
        </section>

        <section className={cn(SECTION, "rounded-xl bg-muted/50 p-3")} data-testid="source-preview">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className={H}>Kết quả thử</h3>
            <Button variant="secondary" onClick={() => preview.mutate()} loading={preview.isPending} disabled={!!problem} data-testid="source-preview-run">Chạy thử</Button>
          </div>
          {needsSample.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-2">
              {needsSample.map((p) => { const q = questions.find((x) => x.id === p.question_id); if (!q) return null; return (
                <Fld key={p.question_id} label={questionTitle(q)}>
                  {q.input === "single_select" ? <Select value={String(sample[q.id] ?? "")} aria-label={questionTitle(q)} onChange={(e) => setSample({ ...sample, [q.id]: e.target.value })}><option value="">Để trống</option>{(q.options ?? []).map((o) => <option key={o.id ?? o.label} value={o.id ?? o.label}>{o.label}</option>)}</Select>
                    : <Input value={String(sample[q.id] ?? "")} aria-label={questionTitle(q)} onChange={(e) => setSample({ ...sample, [q.id]: ["number", "currency", "percent"].includes(q.input) && e.target.value !== "" && Number.isFinite(Number(e.target.value)) ? Number(e.target.value) : e.target.value })} />}
                </Fld>
              ); })}
            </div>
          )}
          {preview.data?.status === "incomplete" && <Hint>Điền các giá trị bắt buộc ở trên để chạy thử.</Hint>}
          {preview.data?.status === "error" && <p className="m-0 text-sm text-bad [overflow-wrap:anywhere]" role="alert" data-testid="preview-error">{preview.data.detail || preview.data.message}</p>}
          {preview.data?.status === "ok" && (
            preview.data.items.length === 0 ? <p className="m-0 text-sm text-muted-foreground" data-testid="preview-empty">Không có kết quả.</p> : (
              <div className="overflow-x-auto rounded-lg border border-border-soft bg-card">
                <table className="w-full text-sm" data-testid="preview-table">
                  <thead><tr className="bg-muted text-xs">{preview.data.fields.filter((f) => s.fields.some((x) => x.key === f.key)).map((f) => <th key={f.key} className="px-2.5 py-1.5 text-left font-semibold">{f.label}</th>)}</tr></thead>
                  <tbody>
                    {preview.data.items.slice(0, LIST_RESULTS).map((it) => <tr key={it.id} className="border-t border-border-soft">{preview.data!.fields.filter((f) => s.fields.some((x) => x.key === f.key)).map((f) => <td key={f.key} className="max-w-[16rem] truncate px-2.5 py-1.5">{valueText(f.type, it.values[f.key])}</td>)}</tr>)}
                  </tbody>
                </table>
                <p className="m-0 border-t border-border-soft px-2.5 py-1.5 text-xs text-muted-foreground">{preview.data.total !== null ? "Có " + preview.data.total + " kết quả, hiện " + Math.min(LIST_RESULTS, preview.data.items.length) : "Hiện " + Math.min(LIST_RESULTS, preview.data.items.length) + " kết quả đầu"}</p>
              </div>
            )
          )}
        </section>
      </div>
    </Modal>
  );
}
export { blank as blankSource };
