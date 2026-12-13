// The right-hand panel of the editor: properties of the chosen block (design module7 2.1, 2.3, 2.3a, 2.4, 6).
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronDown, HelpCircle, Info, Plus, X } from "lucide-react";
import { useState } from "react";
import { Button, ConfirmDialog, ErrorText, Field, Input, Select, Textarea } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { BLOCK_NAME, metaOf, TONE_CLS } from "./kinds";
import { notify } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { getTable } from "@/lib/datahub/api";
import { type Block, type Cond, flat, isNumeric, isSelect, kindLabel, opsFor, patchBlock, type Question, type FormConfig, type Rubric, rid } from "./model";

type Patch = (patch: Record<string, unknown>) => void;
const Check = ({ checked, onChange, children, testid }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; testid?: string }) => (
  <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-[13px]"><input type="checkbox" className="size-[18px] cursor-pointer accent-primary" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testid} />{children}</label>
);

/** A switch row of the properties panel (mockup: name 13px/600, hint 12px muted). */
export function Toggle({ checked, onChange, label, hint, tip, testid }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; tip?: string; testid: string }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 py-1.5 sm:min-h-9">
      <span className="min-w-0"><span className="flex items-center gap-1.5 text-[13px] font-medium">{label}{tip && <Tip text={tip} />}</span>{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</span>
      <span className="relative h-5 w-9 shrink-0">
        <input type="checkbox" className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testid} />
        <span aria-hidden className="absolute inset-0 rounded-full bg-border transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-knob after:shadow-sm after:transition-transform peer-checked:bg-primary peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2" />
      </span>
    </label>
  );
}

/** Condition rows on earlier questions, "all" or "any" (design module7 2.4). */
function CondEditor({ value, onChange, before }: { value?: Cond; onChange: (v: Cond | undefined) => void; before: Question[] }) {
  const mode: "and" | "or" = value && "or" in value ? "or" : "and";
  const rows: Cond[] = !value ? [] : "and" in value ? value.and : "or" in value ? value.or : [value];
  const emit = (list: Cond[], m = mode) => onChange(list.length === 0 ? undefined : list.length === 1 ? list[0] : ({ [m]: list } as Cond));
  const edit = (i: number, c: Cond) => emit(rows.map((r, j) => (j === i ? c : r)));
  if (before.length === 0) return <p className="text-xs text-muted-foreground">Chưa có câu hỏi đứng trước để đặt điều kiện.</p>;
  return (
    <div className="flex flex-col gap-2" data-testid="cond-editor">
      {rows.map((r, i) => {
        const c = r as { field: string; op: string; value?: unknown };
        const src = before.find((b) => b.id === c.field) ?? before[0]!;
        const ops = opsFor(src.input);
        const op = ops.find((o) => o.op === c.op) ?? ops[0]!;
        return (
          <div key={i} className="flex flex-wrap items-center gap-1 rounded-lg border border-border-soft p-2">
            <Select aria-label="Câu hỏi" className="min-w-0 flex-1" value={src.id} onChange={(e) => { const s = before.find((b) => b.id === e.target.value)!; edit(i, { field: s.id, op: opsFor(s.input)[0]!.op, value: undefined }); }}>{before.map((b) => <option key={b.id} value={b.id}>{b.label || b.id}</option>)}</Select>
            <Select aria-label="Phép so sánh" value={op.op} onChange={(e) => edit(i, { field: src.id, op: e.target.value, value: c.value })}>{ops.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}</Select>
            {!op.noValue && (isSelect(src.input) ? (
              <Select aria-label="Giá trị" value={String(c.value ?? "")} onChange={(e) => edit(i, { field: src.id, op: op.op, value: e.target.value })}><option value="">Chọn…</option>{(src.options ?? []).map((o) => <option key={o.id ?? o.label} value={o.id ?? o.label}>{o.label}</option>)}</Select>
            ) : src.input === "checkbox" ? (
              <Select aria-label="Giá trị" value={String(c.value ?? "true")} onChange={(e) => edit(i, { field: src.id, op: op.op, value: e.target.value === "true" })}><option value="true">Có</option><option value="false">Không</option></Select>
            ) : (
              <Input aria-label="Giá trị" value={String(c.value ?? "")} onChange={(e) => edit(i, { field: src.id, op: op.op, value: isNumeric(src.input) && e.target.value !== "" && Number.isFinite(Number(e.target.value)) ? Number(e.target.value) : e.target.value })} />
            ))}
            <Button variant="ghost" aria-label="Bỏ điều kiện" onClick={() => emit(rows.filter((_, j) => j !== i))}><X size={14} aria-hidden /></Button>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => emit([...rows, { field: before[0]!.id, op: opsFor(before[0]!.input)[0]!.op, value: undefined }])} data-testid="cond-add"><Plus size={14} aria-hidden /> Thêm điều kiện</Button>
        {rows.length > 1 && <Select aria-label="Kiểu kết hợp" className="w-auto" value={mode} onChange={(e) => emit(rows, e.target.value as "and" | "or")}><option value="and">Thoả tất cả</option><option value="or">Thoả một trong</option></Select>}
      </div>
    </div>
  );
}

/** "Nối cột": choose an unlinked column of the right type, or make a new one named after the question (design module7 2.3a). */
function LinkSection({ formId, tableId, q, flush, reload }: { formId: string; tableId: string | null; q: Question; flush: () => Promise<void>; reload: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState("");
  const [name, setName] = useState("");
  const [ask, setAsk] = useState<{ body: { column_id?: string; create?: boolean; name?: string }; message: string } | null>(null);
  const table = useQuery({ queryKey: ["form-table", tableId], queryFn: () => getTable(tableId!), enabled: !!tableId });
  const linked = table.data?.columns.find((c) => c.key === q.column_id);
  const opts = useQuery({ queryKey: ["form-link-options", formId, q.id, q.column_id, open], queryFn: async () => { await flush(); return api<{ column_id: string; name: string; type: string; required: boolean }[]>("GET", `/forms/${formId}/questions/${q.id}/link-options`); }, enabled: open });
  const link = useMutation({
    mutationFn: async (body: { column_id?: string; create?: boolean; name?: string; add_options?: boolean }) => {
      await flush();
      return api("POST", `/forms/${formId}/questions/${q.id}/link`, body);
    },
    onSuccess: async () => { setOpen(false); setAsk(null); await reload(); notify.ok("Đã nối cột"); },
    onError: (e, body) => { if (e instanceof ApiError && e.details?.reason === "option_missing") setAsk({ body, message: e.message }); },
  });
  if (!tableId) return <p className="text-xs text-muted-foreground">Form này chưa có bảng đích.</p>;
  return (
    <div className="flex flex-col gap-2" data-testid="link-section">
      <div className="flex items-center gap-3"><span className="w-16 shrink-0 text-[13px] text-muted-foreground">Ghi vào</span><div className="flex min-h-9 min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border border-border px-3 text-[13px]"><span className="min-w-0 truncate" data-testid="link-status">{q.column_id ? (linked ? <b className="font-medium">{linked.name}</b> : <span className="text-bad">Cột đã bị xoá hoặc không còn trong bảng</span>) : <span className="text-warn">Chưa nối cột</span>}</span>{!open && <button type="button" className="shrink-0 cursor-pointer text-xs font-medium text-primary hover:underline" onClick={() => { setOpen(true); setName(q.label); }} data-testid="link-open">{q.column_id ? "Đổi cột" : "Nối cột"}</button>}</div></div>
      {open && (
        <div className="flex flex-col gap-2">
          <Field label="Chọn cột chưa nối">
            <Select value={pick} onChange={(e) => setPick(e.target.value)} data-testid="link-pick"><option value="">—</option>{(opts.data ?? []).map((c) => <option key={c.column_id} value={c.column_id}>{c.name}{c.required ? " (bắt buộc)" : ""}</option>)}</Select>
          </Field>
          <Button variant="secondary" disabled={!pick} loading={link.isPending} onClick={() => link.mutate({ column_id: pick })} data-testid="link-existing">Nối với cột này</Button>
          <Field label="Hoặc tạo cột mới" hint="Tên lấy theo câu hỏi, sửa được."><Input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} data-testid="link-new-name" /></Field>
          <Button loading={link.isPending} onClick={() => link.mutate({ create: true, name: name.trim() || undefined })} data-testid="link-create">Tạo cột mới</Button>
          {!ask && <ErrorText error={link.error ?? opts.error} />}
        </div>
      )}
      {ask && <ConfirmDialog title="Thêm lựa chọn vào cột" message={ask.message} confirmLabel="Thêm và nối" busy={link.isPending} onConfirm={() => link.mutate({ ...ask.body, add_options: true })} onClose={() => setAsk(null)} />}
    </div>
  );
}

function Rubrics({ value, onChange }: { value: Rubric[]; onChange: (v: Rubric[]) => void }) {
  const set = (i: number, p: Partial<Rubric>) => onChange(value.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const n = (v: string) => (v === "" ? 0 : Number(v));
  return (
    <div className="flex flex-col gap-2" data-testid="rubric-editor">
      <p className="text-[13px] font-medium">Phiếu chấm tiêu chí</p>
      {value.map((r, i) => (
        <div key={r.id} className="grid grid-cols-2 gap-2 rounded-lg border border-border-soft p-2.5">
          <Input className="col-span-2" aria-label="Tiêu chí" placeholder="Tên tiêu chí" value={r.label} onChange={(e) => set(i, { label: e.target.value })} />
          <Field label="Thang từ"><Input type="number" value={r.min} onChange={(e) => set(i, { min: n(e.target.value) })} /></Field>
          <Field label="đến"><Input type="number" value={r.max} onChange={(e) => set(i, { max: n(e.target.value) })} /></Field>
          <Field label="Trọng số"><Input type="number" value={r.weight} onChange={(e) => set(i, { weight: n(e.target.value) })} /></Field>
          <Field label="Điểm sàn"><Input type="number" value={r.floor ?? ""} onChange={(e) => set(i, { floor: e.target.value === "" ? undefined : n(e.target.value) })} /></Field>
          <Button variant="ghost" className="col-span-2" onClick={() => onChange(value.filter((_, j) => j !== i))}><X size={14} aria-hidden /> Bỏ tiêu chí</Button>
        </div>
      ))}
      <Button variant="secondary" onClick={() => onChange([...value, { id: rid("c"), label: "", min: 1, max: 5, weight: 1 }])} data-testid="rubric-add"><Plus size={14} aria-hidden /> Thêm tiêu chí</Button>
    </div>
  );
}

/** The right answer and the points of a question (design module7 6.1, 6.2). A rubric (hand grading) is only for fill-in questions, never for choice questions. */
function QuizSection({ q, set }: { q: Question; set: Patch }) {
  const manual = q.input === "long_text" || q.input === "attachment";
  const select = isSelect(q.input);
  const opts = q.options ?? [];
  return (
    <div className="flex flex-col gap-3" data-testid="quiz-section">
      <Row label="Điểm của câu"><Input className="w-24 text-right" type="number" min={0} value={q.points ?? ""} onChange={(e) => set({ points: e.target.value === "" ? undefined : Number(e.target.value) })} data-testid="q-points" /></Row>
      {manual ? <p className="text-xs text-muted-foreground">Câu này chấm tay. Thêm phiếu tiêu chí nếu muốn chấm theo tiêu chí.</p> : q.input === "single_select" ? (
        <Field label="Đáp án đúng"><Select value={String(q.answer ?? "")} onChange={(e) => set({ answer: e.target.value || undefined })} data-testid="q-answer"><option value="">—</option>{opts.map((o) => <option key={o.id ?? o.label} value={o.id ?? o.label}>{o.label}</option>)}</Select></Field>
      ) : q.input === "multi_select" ? (
        <div>
          <p className="text-[13px] font-medium">Đáp án đúng</p>
          {opts.map((o) => { const cur = Array.isArray(q.answer) ? (q.answer as string[]) : []; return <Check key={o.id ?? o.label} checked={cur.includes(o.id ?? o.label)} onChange={(v) => set({ answer: v ? [...cur, o.id ?? o.label] : cur.filter((x) => x !== (o.id ?? o.label)) })}>{o.label}</Check>; })}
          <Toggle checked={!!q.partial} onChange={(v) => set({ partial: v })} label="Chấm từng phần" tip="Chọn đúng một phần thì được một phần điểm." testid="q-partial" />
        </div>
      ) : q.input === "checkbox" ? (
        <Field label="Đáp án đúng"><Select value={String(q.answer ?? "")} onChange={(e) => set({ answer: e.target.value === "" ? undefined : e.target.value === "true" })}><option value="">—</option><option value="true">Có</option><option value="false">Không</option></Select></Field>
      ) : isNumeric(q.input) ? (
        <Field label="Đáp án đúng (số)"><Input type="number" value={typeof q.answer === "number" ? q.answer : ""} onChange={(e) => set({ answer: e.target.value === "" ? undefined : Number(e.target.value) })} data-testid="q-answer" /></Field>
      ) : (
        <Field label="Đáp án đúng"><Textarea rows={2} value={Array.isArray(q.answer) ? (q.answer as string[]).join("\n") : ""} placeholder="Mỗi dòng một đáp án chấp nhận" onChange={(e) => set({ answer: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) })} data-testid="q-answer" /></Field>
      )}
      {select ? (q.rubric?.length ?? 0) > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-bad/5 p-2.5 text-xs text-bad" data-testid="rubric-select-legacy">
          <span>Phiếu tiêu chí chỉ dùng cho câu điền. Bỏ phiếu này trước khi xuất bản.</span>
          <Button variant="ghost" onClick={() => set({ rubric: undefined })}>Bỏ phiếu</Button>
        </div>
      ) : (
        <>
          {(manual || q.rubric?.length) && <Rubrics value={q.rubric ?? []} onChange={(v) => set({ rubric: v })} />}
          {!manual && !q.rubric?.length && <Button variant="ghost" onClick={() => set({ rubric: [{ id: rid("c"), label: "", min: 1, max: 5, weight: 1 }] })}>Chấm tay bằng phiếu tiêu chí</Button>}
        </>
      )}
    </div>
  );
}

/** A small "?" that carries a long explanation as a tooltip. */
const Tip = ({ text }: { text: string }) => (
  <span title={text} aria-label={text} className="inline-flex size-4 shrink-0 cursor-help items-center justify-center text-muted-foreground hover:text-foreground"><HelpCircle size={13} aria-hidden /></span>
);

/** A group of the panel: small title, fields under it. `fold` makes it a closed-by-default disclosure. */
function Section({ title, children, fold, open, testid }: { title: string; children: React.ReactNode; fold?: boolean; open?: boolean; testid?: string }) {
  const cls = "text-[13px] font-semibold text-foreground";
  if (fold) {
    return (
      <details className="group border-t border-border-soft py-4" open={open} data-testid={testid}>
        <summary className={cn(cls, "flex cursor-pointer list-none items-center justify-between")}>{title}<ChevronDown size={14} aria-hidden className="transition-transform group-open:rotate-180" /></summary>
        <div className="mt-3 flex flex-col gap-3">{children}</div>
      </details>
    );
  }
  return (
    <section className="flex flex-col gap-3 py-5 first:pt-0" data-testid={testid}>
      <h3 className={cls}>{title}</h3>
      {children}
    </section>
  );
}

/** Label column at the left (64px), the control fills the rest of the line (like the reference panel). */
function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex items-center gap-3">
      <span className="w-16 shrink-0 text-[13px] text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </label>
  );
}

/** Label at the left, a short control at the right. */
function Row({ label, tip, children }: { label: string; tip?: string; children: React.ReactNode }) {
  return (
    <label className="flex min-h-9 items-center justify-between gap-3">
      <span className="flex items-center gap-1.5 text-[13px] font-medium">{label}{tip && <Tip text={tip} />}</span>
      {children}
    </label>
  );
}

/** Label above a wide control (text boxes). */
function Stack({ label, tip, children }: { label: string; tip?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="flex items-center gap-1.5 text-[13px] font-medium">{label}{tip && <Tip text={tip} />}</span>
      {children}
    </label>
  );
}

function OptionsEditor({ q, set }: { q: Question; set: Patch }) {
  const opts = q.options ?? [];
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
  return (
    <div className="flex flex-col gap-2" data-testid="options-editor">
      {opts.map((o, i) => (
        <div key={o.id ?? i} className="flex flex-col gap-1">
          <div className="flex items-center gap-1.5">
            <Input aria-label={`Lựa chọn ${i + 1}`} data-opt={o.id} value={o.label} placeholder={`Lựa chọn ${i + 1}`}
              onChange={(e) => setOpts(opts.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addAfter(i); } }}
              onPaste={(e) => { const t = e.clipboardData.getData("text"); if (/\r?\n/.test(t.trim())) { e.preventDefault(); paste(i, t); } }} />
            <Button variant="ghost" aria-label="Bỏ lựa chọn" onClick={() => setOpts(opts.filter((_, j) => j !== i))}><X size={14} aria-hidden /></Button>
          </div>
        </div>
      ))}
      <button type="button" className="flex min-h-9 cursor-pointer items-center gap-1.5 self-start text-[13px] font-medium text-primary hover:underline" onClick={() => setOpts([...opts, { id: rid("o_"), label: `Lựa chọn ${opts.length + 1}` }])}><Plus size={14} aria-hidden />Thêm lựa chọn</button>
    </div>
  );
}

/** "Nếu chọn <lựa chọn> → hiện <câu / nhóm>" for each option that has a rule (data: `q.reveal`). */
function RevealEditor({ q, set, after }: { q: Question; set: Patch; after: Block[] }) {
  const opts = (q.options ?? []).filter((o) => o.id);
  const reveal = q.reveal ?? {};
  const ruled = opts.filter((o) => reveal[o.id!] !== undefined);
  const free = opts.filter((o) => reveal[o.id!] === undefined);
  const put = (next: Record<string, string[]>) => set({ reveal: Object.keys(next).length ? next : undefined });
  const nameOf = (b: Block) => (b.type === "group" ? `Nhóm: ${b.title ?? b.id}` : (b as Question).label || b.id);
  if (after.length === 0) return <p className="text-xs text-muted-foreground">Cần có câu hỏi đứng sau để rẽ nhánh.</p>;
  return (
    <div className="flex flex-col gap-3" data-testid="reveal-editor">
      {ruled.map((o) => {
        const cur = reveal[o.id!] ?? [];
        return (
          <div key={o.id} className="flex flex-col gap-0.5 rounded-lg border border-border-soft p-2.5" data-testid="reveal-rule">
            <div className="flex items-center justify-between gap-2"><span className="min-w-0 truncate text-[13px] font-medium">Nếu chọn “{o.label || o.id}” thì hiện</span>
              <Button variant="ghost" aria-label="Bỏ quy tắc" onClick={() => { const n = { ...reveal }; delete n[o.id!]; put(n); }}><X size={14} aria-hidden /></Button></div>
            {after.map((b) => <Check key={b.id} checked={cur.includes(b.id)} onChange={(v) => { const list = v ? [...cur, b.id] : cur.filter((x) => x !== b.id); const n = { ...reveal }; if (list.length) n[o.id!] = list; else delete n[o.id!]; put(n); }}>{nameOf(b)}</Check>)}
          </div>
        );
      })}
      {free.length > 0 && (
        <Select aria-label="Thêm quy tắc" value="" data-testid="reveal-add" onChange={(e) => { if (e.target.value) put({ ...reveal, [e.target.value]: [after[0]!.id] }); }}>
          <option value="">+ Thêm quy tắc</option>{free.map((o) => <option key={o.id} value={o.id}>Nếu chọn “{o.label || o.id}”</option>)}
        </Select>
      )}
    </div>
  );
}

function PropsBody({ cfg, block, change, formId, tableId, flush, reload }: { cfg: FormConfig; block: Block; change: (c: FormConfig) => void; formId: string; tableId: string | null; flush: () => Promise<void>; reload: () => Promise<void> }) {
  const set: Patch = (p) => change(patchBlock(cfg, block.id, p));
  const all = flat(cfg.blocks);
  const pos = all.findIndex((f) => f.block.id === block.id);
  const before = all.slice(0, pos).map((f) => f.block).filter((b): b is Question => b.type === "question");
  const after = all.slice(pos + 1).map((f) => f.block).filter((b) => b.type === "question" || b.type === "group");
  if (block.type === "divider" || block.type === "page_break") return <p className="text-sm text-muted-foreground">{block.type === "divider" ? "Đường kẻ" : "Ngắt trang: từ đây là trang kế tiếp."}</p>;
  if (block.type === "heading" || block.type === "text") return <Stack label={block.type === "heading" ? "Tiêu đề" : "Đoạn chữ"}><Textarea rows={block.type === "heading" ? 2 : 5} value={String(block.text ?? "")} onChange={(e) => set({ text: e.target.value })} data-testid="block-text" /></Stack>;
  if (block.type === "image") return <div className="flex flex-col gap-3"><Stack label="Địa chỉ ảnh (URL)"><Input value={String(block.url ?? "")} onChange={(e) => set({ url: e.target.value })} /></Stack><Stack label="Mô tả ảnh"><Input value={String(block.alt ?? "")} onChange={(e) => set({ alt: e.target.value })} /></Stack></div>;
  if (block.type === "group") {
    return <div className="flex flex-col"><Section title="Nội dung"><Stack label="Tên nhóm"><Input value={String(block.title ?? "")} onChange={(e) => set({ title: e.target.value })} /></Stack></Section><Section title="Hiện khi"><CondEditor value={block.show_if as Cond | undefined} onChange={(v) => set({ show_if: v })} before={before} /></Section></div>;
  }
  const q = block as Question;
  const sc = q.scale ?? { min: 1, max: 5 };
  const special = q.hidden ? "Trường ẩn: giá trị lấy từ link, người điền không thấy." : null;
  return (
    <div className="flex flex-col divide-y divide-border-soft" data-testid="props-question">
      {special && <div className="mb-5 flex items-center gap-2.5 rounded-lg border border-dashed border-primary-border bg-primary-soft/50 px-3 py-2.5 text-[13px] text-muted-foreground" data-testid="q-special"><Info size={15} className="shrink-0 text-primary" aria-hidden />{special}</div>}
      <Section title="Dữ liệu"><LinkSection formId={formId} tableId={tableId} q={q} flush={flush} reload={reload} /></Section>
      <Section title="Nội dung">
        <Line label="Tiêu đề"><Input value={q.label} maxLength={500} onChange={(e) => set({ label: e.target.value })} data-testid="q-label" /></Line>
        <Line label="Mô tả"><Input placeholder="Ghi chú dưới câu hỏi" value={q.description ?? ""} onChange={(e) => set({ description: e.target.value || undefined })} /></Line>
        {!isSelect(q.input) && <Line label="Gợi ý"><Input placeholder="Ví dụ: Nhập câu trả lời" value={q.hint ?? ""} onChange={(e) => set({ hint: e.target.value || undefined })} /></Line>}
      </Section>
      {isSelect(q.input) && <Section title="Lựa chọn"><OptionsEditor q={q} set={set} /></Section>}
      {isSelect(q.input) && (q.options ?? []).length > 0 && <Section title="Rẽ nhánh" fold open={Object.keys(q.reveal ?? {}).length > 0} testid="reveal-section"><RevealEditor q={q} set={set} after={after} /></Section>}
      {q.input === "scale" && (
        <Section title="Thang đo">
          <Line label="Thấp nhất"><Input type="number" value={sc.min} onChange={(e) => set({ scale: { ...sc, min: Number(e.target.value) } })} /></Line>
          <Line label="Cao nhất"><Input type="number" value={sc.max} onChange={(e) => set({ scale: { ...sc, max: Number(e.target.value) } })} /></Line>
          <Line label="Nhãn thấp"><Input value={sc.min_label ?? ""} onChange={(e) => set({ scale: { ...sc, min_label: e.target.value } })} /></Line>
          <Line label="Nhãn cao"><Input value={sc.max_label ?? ""} onChange={(e) => set({ scale: { ...sc, max_label: e.target.value } })} /></Line>
        </Section>
      )}
      <Section title="Cài đặt">
        <Check checked={!!q.required} onChange={(v) => set({ required: v })} testid="q-required">Bắt buộc</Check>
        <Check checked={!!q.hidden} onChange={(v) => set({ hidden: v })} testid="q-hidden">Trường ẩn (lấy từ link)</Check>
      </Section>
      {cfg.quiz?.enabled && <Section title="Bài kiểm tra"><QuizSection q={q} set={set} /></Section>}
      <Section title="Hiện khi"><CondEditor value={q.show_if} onChange={(v) => set({ show_if: v })} before={before} /></Section>
      <Section title="Nâng cao" fold>
        <Line label="Mã link"><Input value={q.param ?? ""} maxLength={40} placeholder="cong_ty" onChange={(e) => set({ param: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "") || undefined })} /></Line>
        {!isSelect(q.input) && q.input !== "attachment" && q.input !== "user" && q.input !== "relation" && <Line label="Mặc định"><Input value={q.default === undefined ? "" : String(q.default)} onChange={(e) => set({ default: e.target.value === "" ? undefined : e.target.value })} /></Line>}
      </Section>
    </div>
  );
}

/** The right column: what kind of block is chosen (and its number), then its properties. */
export function PropsPanel(p: { cfg: FormConfig; block: Block; num: number | null; change: (c: FormConfig) => void; formId: string; tableId: string | null; flush: () => Promise<void>; reload: () => Promise<void> }) {
  const { num, ...rest } = p;
  const b = p.block;
  const q = b as Question;
  const meta = metaOf(b.type, q.input);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-2.5 pb-1">
        <span className={cn("mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-lg", TONE_CLS[meta.tone])}><meta.icon size={15} aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold leading-7">{(b.type === "question" && q.label) || (b.type === "question" ? kindLabel(q.input) : BLOCK_NAME[b.type])}</h2>
          <p className="text-xs text-muted-foreground">{num !== null ? `${p.cfg.quiz?.enabled ? "Câu " : ""}${num} · ` : ""}{b.type === "question" ? kindLabel(q.input) : BLOCK_NAME[b.type]}</p>
        </div>
      </div>
      <PropsBody {...rest} />
    </div>
  );
}
