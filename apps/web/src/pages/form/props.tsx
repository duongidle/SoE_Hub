// The "Câu hỏi" tab of the right panel of the Design step: properties of the chosen block (design module7 2.1, 2.3, 2.3a, 2.3b, 2.4, 6;
// layout V1.2-F, mockup form-sidebar). Every group folds and says what it holds while closed; the data (`column_id`, `show_if`, `reveal`,
// `answer`, `param`…) and the commands are the same as before.
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check as CheckIcon, Database, HelpCircle, Plus, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { Button, ConfirmDialog, ErrorText, Input, Select, Textarea } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { getTable } from "@/lib/datahub/api";
import { cn } from "@/lib/utils";
import { BLOCK_NAME, metaOf, TONE_CLS } from "./kinds";
import { type Block, type Cond, flat, isNumeric, isSelect, kindLabel, opsFor, patchBlock, QUESTION_KINDS, type Question, type FormConfig, type Rubric, rid } from "./model";
import { AddLink, Fld, Hint, PanelSection, SubLabel, useFolds } from "./panel-parts";

type Patch = (patch: Record<string, unknown>) => void;

/** A switch row with a hint line (kept for callers outside this panel; the panel itself uses `Switch`). */
export function Toggle({ checked, onChange, label, hint, tip, testid }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; tip?: string; testid: string }) {
  return <Switch checked={checked} onChange={onChange} label={<span className="flex items-center gap-1.5">{label}{tip && <Tip text={tip} />}</span>} hint={hint} testid={testid} />;
}

/** A small "?" that carries a long explanation as a tooltip. */
const Tip = ({ text }: { text: string }) => (
  <span title={text} aria-label={text} className="inline-flex size-4 shrink-0 cursor-help items-center justify-center text-muted-foreground hover:text-foreground"><HelpCircle size={13} aria-hidden /></span>
);

const IconX = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button type="button" aria-label={label} title={label} onClick={onClick} className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground sm:size-7"><X size={14} aria-hidden /></button>
);

/** "Câu 3. Tên câu" for a question, "Nhóm: tên" for a group, for the pickers of Logic. */
function blockName(b: Block, nums: Map<string, number>): string {
  if (b.type === "group") return `Nhóm: ${String(b.title ?? "") || BLOCK_NAME.group}`;
  const q = b as Question;
  const n = nums.get(b.id);
  return `${n ? `Câu ${n}. ` : ""}${q.label || "(chưa có tiêu đề)"}`;
}

const condCount = (c?: Cond): number => (!c ? 0 : "and" in c ? c.and.length : "or" in c ? c.or.length : 1);

/** Condition cards on earlier questions: the question on one line, operator and value on the next; "all" or "any" (design module7 2.4). */
function CondEditor({ value, onChange, before, nums }: { value?: Cond; onChange: (v: Cond | undefined) => void; before: Question[]; nums: Map<string, number> }) {
  const mode: "and" | "or" = value && "or" in value ? "or" : "and";
  const rows: Cond[] = !value ? [] : "and" in value ? value.and : "or" in value ? value.or : [value];
  const emit = (list: Cond[], m = mode) => onChange(list.length === 0 ? undefined : list.length === 1 ? list[0] : ({ [m]: list } as Cond));
  const edit = (i: number, c: Cond) => emit(rows.map((r, j) => (j === i ? c : r)));
  if (before.length === 0) return <Hint>Câu đầu tiên luôn hiện. Điều kiện chỉ đặt theo câu đứng trước.</Hint>;
  const fresh = (): Cond => ({ field: before[0]!.id, op: opsFor(before[0]!.input)[0]!.op, value: undefined });
  return (
    <div className="flex flex-col gap-2" data-testid="cond-editor">
      <Segmented label="Khi nào hiện" className="self-start" value={rows.length ? "on" : "off"} onChange={(v) => emit(v === "on" ? (rows.length ? rows : [fresh()]) : [])}
        items={[{ value: "off", label: "Luôn hiện", testid: "cond-always" }, { value: "on", label: "Có điều kiện", testid: "cond-on" }]} />
      {rows.length > 1 && (
        <Segmented label="Kiểu kết hợp" className="self-start" value={mode} onChange={(m) => emit(rows, m)}
          items={[{ value: "and", label: "Thoả tất cả" }, { value: "or", label: "Thoả một trong" }]} />
      )}
      {rows.map((r, i) => {
        const c = r as { field: string; op: string; value?: unknown };
        const src = before.find((b) => b.id === c.field) ?? before[0]!;
        const ops = opsFor(src.input);
        const op = ops.find((o) => o.op === c.op) ?? ops[0]!;
        return (
          <div key={i} className="relative flex flex-col gap-2 rounded-xl border border-border-soft p-2.5" data-testid="cond-row">
            <div className="absolute right-1 top-1"><IconX label="Bỏ điều kiện" onClick={() => emit(rows.filter((_, j) => j !== i))} /></div>
            <span className="pr-10 text-xs font-medium text-muted-foreground">Câu hỏi</span>
            <Select aria-label="Câu hỏi" value={src.id} onChange={(e) => { const s = before.find((b) => b.id === e.target.value)!; edit(i, { field: s.id, op: opsFor(s.input)[0]!.op, value: undefined }); }}>{before.map((b) => <option key={b.id} value={b.id}>{blockName(b, nums)}</option>)}</Select>
            <div className={cn("grid gap-2", !op.noValue && "grid-cols-[minmax(0,.9fr)_minmax(0,1.1fr)]")}>
              <Select aria-label="Phép so sánh" value={op.op} onChange={(e) => edit(i, { field: src.id, op: e.target.value, value: c.value })}>{ops.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}</Select>
              {!op.noValue && (isSelect(src.input) ? (
                <Select aria-label="Giá trị" value={String(c.value ?? "")} onChange={(e) => edit(i, { field: src.id, op: op.op, value: e.target.value })}><option value="">Chọn…</option>{(src.options ?? []).map((o) => <option key={o.id ?? o.label} value={o.id ?? o.label}>{o.label}</option>)}</Select>
              ) : src.input === "checkbox" ? (
                <Select aria-label="Giá trị" value={String(c.value ?? "true")} onChange={(e) => edit(i, { field: src.id, op: op.op, value: e.target.value === "true" })}><option value="true">Có</option><option value="false">Không</option></Select>
              ) : (
                <Input aria-label="Giá trị" value={String(c.value ?? "")} onChange={(e) => edit(i, { field: src.id, op: op.op, value: isNumeric(src.input) && e.target.value !== "" && Number.isFinite(Number(e.target.value)) ? Number(e.target.value) : e.target.value })} />
              ))}
            </div>
          </div>
        );
      })}
      {rows.length > 0 && <AddLink onClick={() => emit([...rows, fresh()])} testid="cond-add">Thêm điều kiện</AddLink>}
    </div>
  );
}

/** "Khi chọn thì hiện": one line per option → block (data: `q.reveal`, option id → block ids). */
function RevealEditor({ q, set, after, nums }: { q: Question; set: Patch; after: Block[]; nums: Map<string, number> }) {
  const opts = (q.options ?? []).filter((o) => o.id);
  const reveal = q.reveal ?? {};
  const [adding, setAdding] = useState<{ opt: string; target: string } | null>(null);
  if (after.length === 0) return <Hint>Cần có câu hỏi đứng sau để rẽ nhánh.</Hint>;
  const put = (next: Record<string, string[]>) => set({ reveal: Object.keys(next).length ? next : undefined });
  const drop = (opt: string, target: string) => { const n = { ...reveal }; const list = (n[opt] ?? []).filter((x) => x !== target); if (list.length) n[opt] = list; else delete n[opt]; put(n); };
  const pairs = Object.entries(reveal).flatMap(([opt, ids]) => ids.map((id) => ({ opt, id })));
  const free = (opt: string) => after.filter((b) => !(reveal[opt] ?? []).includes(b.id));
  const start = () => { const o = opts[0]; if (o) setAdding({ opt: o.id!, target: free(o.id!)[0]?.id ?? "" }); };
  return (
    <div className="flex flex-col gap-2" data-testid="reveal-editor">
      {pairs.map(({ opt, id }) => {
        const o = opts.find((x) => x.id === opt);
        const t = after.find((b) => b.id === id);
        return (
          <div key={`${opt}:${id}`} className="flex items-center gap-2 rounded-xl border border-border-soft py-1 pl-2.5 pr-1 text-[13px]" data-testid="reveal-rule">
            <span className="max-w-[40%] shrink-0 truncate rounded-md bg-muted px-2 py-0.5 font-medium">{o ? o.label || "(trống)" : "(lựa chọn đã bỏ)"}</span>
            <span aria-hidden className="text-muted-foreground">→</span>
            <span className={cn("min-w-0 flex-1 truncate", !t && "text-bad")}>{t ? blockName(t, nums) : "(câu đã xoá hoặc đứng trước)"}</span>
            <IconX label="Bỏ quy tắc" onClick={() => drop(opt, id)} />
          </div>
        );
      })}
      {adding ? (
        <div className="flex flex-col gap-2 rounded-xl border border-border-soft p-2.5">
          <Fld label="Khi chọn"><Select aria-label="Khi chọn" value={adding.opt} data-testid="reveal-opt" onChange={(e) => setAdding({ opt: e.target.value, target: free(e.target.value)[0]?.id ?? "" })}>{opts.map((o) => <option key={o.id} value={o.id}>{o.label || "(trống)"}</option>)}</Select></Fld>
          <Fld label="Thì hiện"><Select aria-label="Thì hiện" value={adding.target} data-testid="reveal-target" onChange={(e) => setAdding({ ...adding, target: e.target.value })}><option value="">Chọn…</option>{free(adding.opt).map((b) => <option key={b.id} value={b.id}>{blockName(b, nums)}</option>)}</Select></Fld>
          <div className="flex gap-2">
            <Button disabled={!adding.target} onClick={() => { put({ ...reveal, [adding.opt]: [...(reveal[adding.opt] ?? []), adding.target] }); setAdding(null); }} data-testid="reveal-confirm">Thêm</Button>
            <Button variant="ghost" onClick={() => setAdding(null)}>Huỷ</Button>
          </div>
        </div>
      ) : opts.length > 0 && <AddLink onClick={start} testid="reveal-add">Thêm quy tắc</AddLink>}
    </div>
  );
}

/** "Ghi vào cột" (design module7 2.3a): the linked column as one line, or a warning with "Chọn cột có sẵn" and "Tạo cột mới". */
function LinkSection({ formId, tableId, q, flush, reload }: { formId: string; tableId: string | null; q: Question; flush: () => Promise<void>; reload: () => Promise<void> }) {
  const [mode, setMode] = useState<"pick" | "create" | null>(null);
  const [pick, setPick] = useState("");
  const [name, setName] = useState("");
  const [ask, setAsk] = useState<{ body: { column_id?: string; create?: boolean; name?: string }; message: string } | null>(null);
  const table = useQuery({ queryKey: ["form-table", tableId], queryFn: () => getTable(tableId!), enabled: !!tableId });
  const linked = table.data?.columns.find((c) => c.key === q.column_id);
  const opts = useQuery({ queryKey: ["form-link-options", formId, q.id, q.column_id, mode === "pick"], queryFn: async () => { await flush(); return api<{ column_id: string; name: string; type: string; required: boolean }[]>("GET", `/forms/${formId}/questions/${q.id}/link-options`); }, enabled: mode === "pick" });
  const link = useMutation({
    mutationFn: async (body: { column_id?: string; create?: boolean; name?: string; add_options?: boolean }) => {
      await flush();
      return api("POST", `/forms/${formId}/questions/${q.id}/link`, body);
    },
    onSuccess: async () => { setMode(null); setAsk(null); await reload(); notify.ok("Đã nối cột"); },
    onError: (e, body) => { if (e instanceof ApiError && e.details?.reason === "option_missing") setAsk({ body, message: e.message }); },
  });
  if (!tableId) return <Hint>Form này chưa có bảng đích.</Hint>;
  const create = () => { setMode("create"); setName(q.label); };
  const typeName = linked ? QUESTION_KINDS.find((k) => k.input === linked.type)?.label : undefined;
  const lost = !!q.column_id && !linked && !!table.data && !table.isFetching; // a column made a moment ago is not in the old table yet
  return (
    <div className="flex flex-col gap-2" data-testid="link-section">
      {q.column_id && !lost ? (
        <div className="flex items-center gap-2.5 rounded-xl border border-border-soft px-3 py-2.5">
          <span className={cn("inline-flex size-8 shrink-0 items-center justify-center rounded-lg", TONE_CLS.ok)}><Database size={16} aria-hidden /></span>
          <span className="min-w-0 flex-1">
            <b className="block truncate text-[13px] font-medium" data-testid="link-status">{linked?.name ?? "Đang tải…"}</b>
            <span className="block truncate text-xs text-muted-foreground">{[typeName ? `Cột ${typeName.toLowerCase()}` : "Cột", table.data?.name].filter(Boolean).join(" · ")}</span>
          </span>
          {mode === null && <Button variant="ghost" className="shrink-0 text-primary" onClick={() => setMode("pick")} data-testid="link-open">Đổi</Button>}
        </div>
      ) : (
        <>
          <div className={cn("flex items-center gap-2.5 rounded-xl border px-3 py-2.5", lost ? "border-bad/30 bg-bad-bg" : "border-warn/30 bg-warn-bg")}>
            <span className={cn("inline-flex size-8 shrink-0 items-center justify-center rounded-lg", lost ? "bg-bad/10 text-bad" : TONE_CLS.warn)}><TriangleAlert size={16} aria-hidden /></span>
            <span className="min-w-0 flex-1">
              <b className={cn("block text-[13px] font-medium", lost ? "text-bad" : "text-warn")} data-testid="link-status">{lost ? "Cột đã bị xoá" : "Chưa nối cột"}</b>
              <span className="block text-xs text-muted-foreground">{lost ? "Cột không còn trong bảng. Nối lại để lưu câu trả lời." : "Câu trả lời sẽ không được lưu vào bảng"}</span>
            </span>
          </div>
          {mode === null && (
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1 justify-center" onClick={() => setMode("pick")} data-testid="link-open">Chọn cột có sẵn</Button>
              <Button className="flex-1 justify-center" onClick={create} data-testid="link-new"><Plus size={14} aria-hidden />Tạo cột mới</Button>
            </div>
          )}
        </>
      )}
      {mode === "pick" && (
        <div className="flex flex-col gap-2 rounded-xl border border-border-soft p-2.5">
          <Fld label="Cột chưa nối"><Select value={pick} onChange={(e) => setPick(e.target.value)} data-testid="link-pick"><option value="">Chọn cột…</option>{(opts.data ?? []).map((c) => <option key={c.column_id} value={c.column_id}>{c.name}{c.required ? " (bắt buộc)" : ""}</option>)}</Select></Fld>
          {opts.data && opts.data.length === 0 && <Hint>Bảng không còn cột chưa nối hợp với câu này.</Hint>}
          <div className="flex flex-wrap gap-2">
            <Button disabled={!pick} loading={link.isPending} onClick={() => link.mutate({ column_id: pick })} data-testid="link-existing">Nối với cột này</Button>
            <Button variant="ghost" onClick={() => setMode(null)}>Huỷ</Button>
          </div>
          {q.column_id && !lost && <AddLink onClick={create} testid="link-new">Hoặc tạo cột mới</AddLink>}
        </div>
      )}
      {mode === "create" && (
        <div className="flex flex-col gap-2 rounded-xl border border-border-soft p-2.5">
          <Fld label="Tên cột mới"><Input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} data-testid="link-new-name" /></Fld>
          <Hint>Tên lấy theo câu hỏi, sửa được.</Hint>
          <div className="flex flex-wrap gap-2">
            <Button loading={link.isPending} onClick={() => link.mutate({ create: true, name: name.trim() || undefined })} data-testid="link-create">Tạo cột</Button>
            <Button variant="ghost" onClick={() => setMode(null)}>Huỷ</Button>
          </div>
        </div>
      )}
      {!ask && <ErrorText error={link.error ?? opts.error ?? table.error} />}
      {ask && <ConfirmDialog title="Thêm lựa chọn vào cột" message={ask.message} confirmLabel="Thêm và nối" busy={link.isPending} onConfirm={() => link.mutate({ ...ask.body, add_options: true })} onClose={() => setAsk(null)} />}
    </div>
  );
}

/** The closed summary of "Ghi vào cột": the column name once the table is read (same query as `LinkSection`, so no second request). */
function LinkSummary({ tableId, q }: { tableId: string | null; q: Question }) {
  const table = useQuery({ queryKey: ["form-table", tableId], queryFn: () => getTable(tableId!), enabled: !!tableId && !!q.column_id });
  if (!tableId) return <>Không có bảng đích</>;
  if (!q.column_id) return <>Chưa nối</>;
  const col = table.data?.columns.find((c) => c.key === q.column_id);
  return <>{col?.name ?? (table.data && !table.isFetching ? "Cột đã bị xoá" : "Đã nối cột")}</>;
}

function Rubrics({ value, onChange }: { value: Rubric[]; onChange: (v: Rubric[]) => void }) {
  const set = (i: number, p: Partial<Rubric>) => onChange(value.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const n = (v: string) => (v === "" ? 0 : Number(v));
  return (
    <div className="flex flex-col gap-2" data-testid="rubric-editor">
      <SubLabel>Phiếu chấm tiêu chí</SubLabel>
      {value.map((r, i) => (
        <div key={r.id} className="grid grid-cols-2 gap-2 rounded-xl border border-border-soft p-2.5">
          <Fld label="Tiêu chí" className="col-span-2"><Input placeholder="Tên tiêu chí" value={r.label} onChange={(e) => set(i, { label: e.target.value })} /></Fld>
          <Fld label="Thang từ"><Input type="number" value={r.min} onChange={(e) => set(i, { min: n(e.target.value) })} /></Fld>
          <Fld label="đến"><Input type="number" value={r.max} onChange={(e) => set(i, { max: n(e.target.value) })} /></Fld>
          <Fld label="Trọng số"><Input type="number" value={r.weight} onChange={(e) => set(i, { weight: n(e.target.value) })} /></Fld>
          <Fld label="Điểm sàn"><Input type="number" value={r.floor ?? ""} onChange={(e) => set(i, { floor: e.target.value === "" ? undefined : n(e.target.value) })} /></Fld>
          <Button variant="ghost" className="col-span-2" onClick={() => onChange(value.filter((_, j) => j !== i))}><X size={14} aria-hidden /> Bỏ tiêu chí</Button>
        </div>
      ))}
      <AddLink onClick={() => onChange([...value, { id: rid("c"), label: "", min: 1, max: 5, weight: 1 }])} testid="rubric-add">Thêm tiêu chí</AddLink>
    </div>
  );
}

const optKey = (o: { id?: string; label: string }) => o.id ?? o.label;

/** Points and the right answer (design module7 6.1, 6.2). For a choice question the answer is marked on the option list itself. */
function QuizSection({ q, set }: { q: Question; set: Patch }) {
  const manual = q.input === "long_text" || q.input === "attachment";
  const select = isSelect(q.input);
  const chosen = (q.options ?? []).filter((o) => (Array.isArray(q.answer) ? (q.answer as string[]).includes(optKey(o)) : q.answer === optKey(o)));
  return (
    <div className="flex flex-col gap-3" data-testid="quiz-section">
      <label className="flex items-center justify-between gap-3">
        <span className="text-[13px] font-medium">Điểm của câu</span>
        <Input className="w-[88px] text-right" type="number" min={0} value={q.points ?? ""} onChange={(e) => set({ points: e.target.value === "" ? undefined : Number(e.target.value) })} data-testid="q-points" />
      </label>
      {manual ? <Hint>Câu này chấm tay. Thêm phiếu tiêu chí nếu muốn chấm theo tiêu chí.</Hint> : select ? (
        <>
          <Hint>{chosen.length ? <>Đáp án đúng: <b className="font-medium text-ok">{chosen.map((o) => o.label).join(", ")}</b>, đánh dấu ở nhóm Lựa chọn.</> : "Chưa có đáp án đúng. Bấm ô bên trái một lựa chọn ở nhóm Lựa chọn để đánh dấu."}</Hint>
          {q.input === "multi_select" && <Switch checked={!!q.partial} onChange={(v) => set({ partial: v })} label="Chấm từng phần" hint="Chọn đúng một phần thì được một phần điểm." testid="q-partial" />}
        </>
      ) : q.input === "checkbox" ? (
        <Fld label="Đáp án đúng"><Select value={String(q.answer ?? "")} onChange={(e) => set({ answer: e.target.value === "" ? undefined : e.target.value === "true" })} data-testid="q-answer"><option value="">—</option><option value="true">Có</option><option value="false">Không</option></Select></Fld>
      ) : isNumeric(q.input) ? (
        <Fld label="Đáp án đúng (số)"><Input type="number" value={typeof q.answer === "number" ? q.answer : ""} onChange={(e) => set({ answer: e.target.value === "" ? undefined : Number(e.target.value) })} data-testid="q-answer" /></Fld>
      ) : (
        <Fld label="Đáp án chấp nhận"><Textarea rows={2} value={Array.isArray(q.answer) ? (q.answer as string[]).join("\n") : ""} placeholder="Mỗi dòng một đáp án" onChange={(e) => set({ answer: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) })} data-testid="q-answer" /></Fld>
      )}
      {select ? (q.rubric?.length ?? 0) > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-bad-bg p-2.5 text-xs text-bad" data-testid="rubric-select-legacy">
          <span>Phiếu tiêu chí chỉ dùng cho câu điền. Bỏ phiếu này trước khi xuất bản.</span>
          <Button variant="ghost" onClick={() => set({ rubric: undefined })}>Bỏ phiếu</Button>
        </div>
      ) : (
        <>
          {(manual || !!q.rubric?.length) && <Rubrics value={q.rubric ?? []} onChange={(v) => set({ rubric: v })} />}
          {!manual && !q.rubric?.length && <AddLink onClick={() => set({ rubric: [{ id: rid("c"), label: "", min: 1, max: 5, weight: 1 }] })}>Chấm tay bằng phiếu tiêu chí</AddLink>}
        </>
      )}
    </div>
  );
}

/** The option list. In a quiz, the box at the left of each option marks the right answer (one for a single choice, several for a multiple choice). */
function OptionsEditor({ q, set, quiz }: { q: Question; set: Patch; quiz: boolean }) {
  const opts = q.options ?? [];
  const multi = q.input === "multi_select";
  const setOpts = (list: { id?: string; label: string }[]) => set({ options: list });
  const focusOpt = (id: string) => requestAnimationFrame(() => document.querySelector<HTMLInputElement>(`[data-opt="${id}"]`)?.focus());
  const addAfter = (i: number) => { const id = rid("o_"); const next = [...opts]; next.splice(i + 1, 0, { id, label: "" }); setOpts(next); focusOpt(id); };
  const paste = (i: number, text: string) => {
    const lines = text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    const cur = opts[i];
    const made = lines.map((label) => ({ id: rid("o_"), label }));
    if (cur && cur.label.trim() === "" && made.length) { made[0]!.id = cur.id ?? made[0]!.id; setOpts([...opts.slice(0, i), ...made, ...opts.slice(i + 1)]); }
    else setOpts([...opts.slice(0, i + 1), ...made, ...opts.slice(i + 1)]);
  };
  const isRight = (o: { id?: string; label: string }) => (multi ? Array.isArray(q.answer) && (q.answer as string[]).includes(optKey(o)) : q.answer === optKey(o));
  const mark = (o: { id?: string; label: string }) => {
    const k = optKey(o);
    if (multi) { const cur = Array.isArray(q.answer) ? (q.answer as string[]) : []; set({ answer: cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k] }); }
    else set({ answer: q.answer === k ? undefined : k });
  };
  const shape = multi ? "rounded-[4px]" : "rounded-full";
  return (
    <div className="flex flex-col gap-2" data-testid="options-editor">
      {opts.map((o, i) => {
        const right = quiz && isRight(o);
        return (
          <div key={o.id ?? i} className="flex items-center gap-2">
            {quiz ? (
              <button type="button" aria-pressed={right} aria-label={`Đáp án đúng: ${o.label || `Lựa chọn ${i + 1}`}`} title={right ? "Đáp án đúng" : "Đánh dấu là đáp án đúng"} onClick={() => mark(o)} data-testid="q-answer-opt"
                className={cn("inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg sm:size-7", right ? TONE_CLS.ok : "text-faint hover:bg-muted hover:text-muted-foreground")}>
                {right ? <CheckIcon size={14} aria-hidden /> : <span aria-hidden className={cn("size-3.5 border-[1.5px] border-current", shape)} />}
              </button>
            ) : (
              <span aria-hidden className="inline-flex size-7 shrink-0 items-center justify-center"><span className={cn("size-3.5 border-[1.5px] border-border", shape)} /></span>
            )}
            <Input aria-label={`Lựa chọn ${i + 1}`} data-opt={o.id} value={o.label} placeholder={`Lựa chọn ${i + 1}`}
              onChange={(e) => setOpts(opts.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addAfter(i); } }}
              onPaste={(e) => { const t = e.clipboardData.getData("text"); if (/\r?\n/.test(t.trim())) { e.preventDefault(); paste(i, t); } }} />
            <IconX label="Bỏ lựa chọn" onClick={() => setOpts(opts.filter((_, j) => j !== i))} />
          </div>
        );
      })}
      <AddLink onClick={() => setOpts([...opts, { id: rid("o_"), label: `Lựa chọn ${opts.length + 1}` }])}>Thêm lựa chọn</AddLink>
      <Hint>{quiz ? `Bấm ô bên trái để đánh dấu đáp án đúng${multi ? " (chọn được nhiều)" : ""}. ` : ""}Enter thêm dòng mới, dán nhiều dòng để thêm nhanh.</Hint>
    </div>
  );
}

/** The link parameter of a question from its label: no accents, lower case, `_` between words (design module7 2.3b), unique in the form. */
function paramFrom(label: string, taken: Set<string>): string | undefined {
  const base = label.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 36).replace(/_+$/, "");
  if (!base) return undefined;
  let p = base;
  for (let n = 2; taken.has(p); n++) p = `${base}_${n}`;
  return p;
}
const cleanParam = (v: string) => v.toLowerCase().replace(/[^a-z0-9_]/g, "") || undefined;

function PropsBody({ cfg, block, change, formId, tableId, flush, reload }: { cfg: FormConfig; block: Block; change: (c: FormConfig) => void; formId: string; tableId: string | null; flush: () => Promise<void>; reload: () => Promise<void> }) {
  const set: Patch = (p) => change(patchBlock(cfg, block.id, p));
  const all = flat(cfg.blocks);
  const questions = all.filter((f) => f.block.type === "question").map((f) => f.block as Question);
  const nums = new Map(questions.map((b, n) => [b.id, n + 1] as const));
  const pos = all.findIndex((f) => f.block.id === block.id);
  const before = all.slice(0, pos).map((f) => f.block).filter((b): b is Question => b.type === "question");
  const after = all.slice(pos + 1).map((f) => f.block).filter((b) => b.type === "question" || b.type === "group");
  const q = block as Question;
  const conds = condCount(block.show_if as Cond | undefined);
  const rules = Object.values(q.reveal ?? {}).reduce((n, l) => n + l.length, 0);
  // Logic starts closed when the block has none; Nâng cao always starts closed (mockup).
  const folds = useFolds({ adv: true, logic: conds === 0 && rules === 0 });
  const logicSum = [conds ? `${conds} điều kiện` : "Luôn hiện", rules ? `${rules} quy tắc` : ""].filter(Boolean).join(", ");

  if (block.type === "divider" || block.type === "page_break") return <Hint className="px-5 py-4 text-[13px]">{block.type === "divider" ? "Đường kẻ ngăn các phần của form." : "Ngắt trang: từ đây là trang kế tiếp."}</Hint>;
  if (block.type === "heading" || block.type === "text") {
    return <PanelSection id="content" title="Nội dung" summary={String(block.text ?? "")} folds={folds}><Fld label={block.type === "heading" ? "Tiêu đề" : "Đoạn chữ"}><Textarea rows={block.type === "heading" ? 2 : 5} value={String(block.text ?? "")} onChange={(e) => set({ text: e.target.value })} data-testid="block-text" /></Fld></PanelSection>;
  }
  if (block.type === "image") {
    return <PanelSection id="content" title="Ảnh" summary={String(block.alt ?? "")} folds={folds}><Fld label="Địa chỉ ảnh (URL)"><Input value={String(block.url ?? "")} placeholder="https://…" onChange={(e) => set({ url: e.target.value })} /></Fld><Fld label="Mô tả ảnh"><Input value={String(block.alt ?? "")} onChange={(e) => set({ alt: e.target.value })} /></Fld></PanelSection>;
  }
  if (block.type === "group") {
    return (
      <div className="flex flex-col">
        <PanelSection id="content" title="Nội dung" summary={String(block.title ?? "")} folds={folds}><Fld label="Tên nhóm"><Input value={String(block.title ?? "")} onChange={(e) => set({ title: e.target.value })} /></Fld></PanelSection>
        <PanelSection id="logic" title="Logic" summary={logicSum} folds={folds} testid="logic-section">
          <SubLabel>Hiện nhóm này khi</SubLabel>
          <CondEditor value={block.show_if as Cond | undefined} onChange={(v) => set({ show_if: v })} before={before} nums={nums} />
        </PanelSection>
      </div>
    );
  }
  const sc = q.scale ?? { min: 1, max: 5 };
  const quiz = !!cfg.quiz?.enabled;
  const canDefault = !isSelect(q.input) && q.input !== "attachment" && q.input !== "user" && q.input !== "relation";
  const setHidden = (v: boolean) => {
    if (!v || q.param) return set({ hidden: v });
    const taken = new Set(questions.filter((x) => x.id !== q.id && x.param).map((x) => x.param!));
    set({ hidden: v, param: paramFrom(q.label, taken) });
  };
  const advSum = [!q.hidden && q.param ? `Mã link: ${q.param}` : "", canDefault ? `Mặc định: ${q.default === undefined || q.default === "" ? "trống" : String(q.default)}` : ""].filter(Boolean).join(", ") || "Mã trên link";
  return (
    <div className="flex flex-col" data-testid="props-question">
      <PanelSection id="data" title="Ghi vào cột" summary={<LinkSummary tableId={tableId} q={q} />} folds={folds} testid="data-section"><LinkSection formId={formId} tableId={tableId} q={q} flush={flush} reload={reload} /></PanelSection>
      <PanelSection id="content" title="Nội dung" summary={q.label || "Chưa có tiêu đề"} folds={folds}>
        <Fld label="Câu hỏi"><Textarea rows={2} value={q.label} maxLength={500} onChange={(e) => set({ label: e.target.value.replace(/\r?\n/g, " ") })} data-testid="q-label" /></Fld>
        <Fld label="Mô tả"><Input placeholder="Ghi chú nhỏ dưới câu hỏi" value={q.description ?? ""} onChange={(e) => set({ description: e.target.value || undefined })} /></Fld>
        {!isSelect(q.input) && <Fld label="Gợi ý trong ô"><Input placeholder="Ví dụ: Nhập câu trả lời" value={q.hint ?? ""} onChange={(e) => set({ hint: e.target.value || undefined })} /></Fld>}
      </PanelSection>
      {isSelect(q.input) && <PanelSection id="opts" title="Lựa chọn" summary={`${(q.options ?? []).length} lựa chọn`} folds={folds}><OptionsEditor q={q} set={set} quiz={quiz} /></PanelSection>}
      {q.input === "scale" && (
        <PanelSection id="scale" title="Thang đo" summary={`${sc.min} – ${sc.max}`} folds={folds}>
          <div className="grid grid-cols-2 gap-2">
            <Fld label="Thấp nhất"><Input type="number" value={sc.min} onChange={(e) => set({ scale: { ...sc, min: Number(e.target.value) } })} /></Fld>
            <Fld label="Cao nhất"><Input type="number" value={sc.max} onChange={(e) => set({ scale: { ...sc, max: Number(e.target.value) } })} /></Fld>
            <Fld label="Nhãn thấp"><Input value={sc.min_label ?? ""} onChange={(e) => set({ scale: { ...sc, min_label: e.target.value } })} /></Fld>
            <Fld label="Nhãn cao"><Input value={sc.max_label ?? ""} onChange={(e) => set({ scale: { ...sc, max_label: e.target.value } })} /></Fld>
          </div>
        </PanelSection>
      )}
      <PanelSection id="set" title="Cài đặt" summary={[q.required ? "Bắt buộc" : "Không bắt buộc", q.hidden ? "Trường ẩn" : ""].filter(Boolean).join(", ")} folds={folds}>
        <div className="flex flex-col">
          <Switch checked={!!q.required} onChange={(v) => set({ required: v })} label="Bắt buộc trả lời" hint="Không gửi được nếu bỏ trống" testid="q-required" />
          <Switch checked={!!q.hidden} onChange={setHidden} label="Trường ẩn" hint="Lấy giá trị từ link, người điền không thấy" testid="q-hidden" />
        </div>
        {q.hidden && (
          <div className="flex flex-col gap-1.5 border-l-2 border-border-soft pl-3" data-testid="hidden-param">
            <Fld label="Mã trên link"><Input value={q.param ?? ""} maxLength={40} placeholder="cong_ty" onChange={(e) => set({ param: cleanParam(e.target.value) })} data-testid="q-param" /></Fld>
            <Hint>Link điền sẽ có dạng <code className="font-mono">…?{q.param || "cong_ty"}=giá_trị</code></Hint>
          </div>
        )}
      </PanelSection>
      {quiz && <PanelSection id="quiz" title="Bài kiểm tra" summary={q.points ? `${q.points} điểm` : "Chưa có điểm"} folds={folds}><QuizSection q={q} set={set} /></PanelSection>}
      <PanelSection id="logic" title="Logic" summary={logicSum} folds={folds} testid="logic-section">
        <SubLabel>Hiện câu này khi</SubLabel>
        <CondEditor value={q.show_if} onChange={(v) => set({ show_if: v })} before={before} nums={nums} />
        {isSelect(q.input) && (q.options ?? []).length > 0 && (
          <>
            <SubLabel className="mt-1.5">Khi chọn thì hiện</SubLabel>
            <RevealEditor q={q} set={set} after={after} nums={nums} />
          </>
        )}
      </PanelSection>
      <PanelSection id="adv" title="Nâng cao" summary={advSum} folds={folds}>
        {!q.hidden && <Fld label="Mã trên link" note="tuỳ chọn"><Input value={q.param ?? ""} maxLength={40} placeholder="cong_ty" onChange={(e) => set({ param: cleanParam(e.target.value) })} /></Fld>}
        {canDefault && <Fld label="Giá trị mặc định"><Input value={q.default === undefined ? "" : String(q.default)} placeholder="Để trống" onChange={(e) => set({ default: e.target.value === "" ? undefined : e.target.value })} /></Fld>}
        {q.hidden && !canDefault && <Hint>Câu này không có giá trị mặc định.</Hint>}
      </PanelSection>
    </div>
  );
}

/** The "Câu hỏi" tab: the kind of the chosen block and its number, then its groups. */
export function PropsPanel(p: { cfg: FormConfig; block: Block; num: number | null; change: (c: FormConfig) => void; formId: string; tableId: string | null; flush: () => Promise<void>; reload: () => Promise<void> }) {
  const { num, ...rest } = p;
  const b = p.block;
  const q = b as Question;
  const meta = metaOf(b.type, q.input);
  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2.5 px-5 pb-3 pt-4">
        <span className={cn("inline-flex h-[26px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium", TONE_CLS[meta.tone])}><meta.icon size={14} aria-hidden />{b.type === "question" ? kindLabel(q.input) : BLOCK_NAME[b.type]}</span>
        {num !== null && <span className="text-[13px] text-muted-foreground" data-testid="props-number">Câu {num}</span>}
      </div>
      <div className="border-t border-border-soft"><PropsBody {...rest} /></div>
    </div>
  );
}
