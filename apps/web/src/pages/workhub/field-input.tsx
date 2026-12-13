import { Download, Loader2, Paperclip, Star, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button, Input, Select, Textarea } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { uploadFile } from "@/lib/datahub/api";
import { editText } from "@/lib/datahub/cells";
import { cn } from "@/lib/utils";
import { OptionChip } from "@/pages/datahub/pickers";
import { uploadError } from "@/pages/datahub/attachment-field";
import { usePeopleByIds, taskPath } from "./api";
import { PersonSelect, PersonValue } from "./fields";
import { fieldColumn, isEmptyValue, optionsOfField, parseFieldText } from "./field-model";
import type { FieldFile, FieldOut } from "./types";

const sizeText = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} KB` : `${(n / 1024 / 1024).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} MB`);
const valueRow = (value: unknown) => ({ id: "v", data: { v: value } }) as never;

/**
 * The input of one custom field (design 3.3), by the column type of Module 2: the same options, parsing and Vietnamese date and number text as a Datahub cell.
 * It holds no state of the value: `onCommit` is called with the value to store (text boxes when they lose focus, pickers at once). `taskId` is the task whose
 * files a file field downloads from (a dialog before the task is saved has none). `flagged`: the field is required and still empty, shown in red.
 */
export function FieldInput({ f, value, files, taskId, editable, flagged, onCommit }: { f: FieldOut; value: unknown; files?: FieldFile[]; taskId?: string; editable: boolean; flagged?: boolean; onCommit: (v: unknown) => void | Promise<void> }) {
  const uid = useId(); // the same field can be on screen twice (docked task pane under a dialog): ids must stay unique so labels reach their own input
  const id = `wf-${f.id}-${uid}`;
  const col = fieldColumn(f);
  const stored = editText(col, valueRow(value));
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const text = draft ?? stored;
  const commitText = () => {
    if (draft === null || draft === stored) return setDraft(null);
    const p = parseFieldText(f, draft);
    if (!p.ok) return setError(p.message);
    setError(null);
    setDraft(null);
    void onCommit(p.value);
  };

  const label = (
    <label htmlFor={id} className="flex items-baseline gap-1 text-xs font-medium text-foreground">
      <span className="[overflow-wrap:anywhere]">{f.name}</span>
      {f.required && <span className="text-bad" aria-label="bắt buộc">*</span>}
    </label>
  );
  let control: React.ReactNode;
  const invalid = flagged || !!error || undefined;
  if (f.type === "attachment") {
    control = <FileControl f={f} value={value} files={files ?? []} taskId={taskId} editable={editable} onCommit={onCommit} />;
  } else if (!editable) {
    control = <ReadOnly f={f} value={value} />;
  } else if (f.type === "checkbox") {
    control = (
      <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-9">
        <input id={id} type="checkbox" className="size-5" aria-invalid={invalid} checked={value === true} onChange={(e) => void onCommit(e.target.checked)} />
        {value === true ? "Có" : "Không"}
      </label>
    );
  } else if (f.type === "single_select") {
    control = (
      <Select id={id} aria-invalid={invalid} value={typeof value === "string" ? value : ""} onChange={(e) => void onCommit(e.target.value || null)}>
        <option value="">Chưa chọn</option>
        {optionsOfField(f).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </Select>
    );
  } else if (f.type === "multi_select") {
    const ids = Array.isArray(value) ? (value as string[]) : [];
    const opts = optionsOfField(f);
    control = (
      <div id={id} role="group" aria-label={f.name} className={cn("flex flex-wrap gap-2", invalid && "rounded-md ring-1 ring-bad")}>
        {opts.map((o, i) => {
          const on = ids.includes(o.id);
          const next = on ? ids.filter((x) => x !== o.id) : [...ids, o.id];
          return (
            <button key={o.id} type="button" aria-pressed={on} onClick={() => void onCommit(next.length ? next : null)} className={cn("min-h-11 rounded-md border px-2 py-1 sm:min-h-9", on ? "border-primary" : "border-border")}>
              <OptionChip option={o} index={i} />
              {on && <span className="sr-only"> (đã chọn)</span>}
            </button>
          );
        })}
        {opts.length === 0 && <span className="text-sm text-muted-foreground">Trường chưa có lựa chọn nào.</span>}
      </div>
    );
  } else if (f.type === "rating") {
    const max = typeof f.config.max === "number" ? f.config.max : 5;
    const v = typeof value === "number" ? value : null;
    control = (
      <div id={id} role="radiogroup" aria-label={f.name} className={cn("flex flex-wrap items-center gap-1", invalid && "rounded-md ring-1 ring-bad")}>
        {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
          <button key={n} type="button" role="radio" aria-checked={v === n} aria-label={`${n} sao`} onClick={() => void onCommit(v === n ? null : n)} className="grid size-11 place-items-center rounded hover:bg-muted sm:size-9">
            <Star size={20} aria-hidden className={n <= (v ?? 0) ? "fill-warn text-warn" : "text-muted-foreground"} />
          </button>
        ))}
      </div>
    );
  } else if (f.type === "user") {
    control = <UserControl id={id} value={value} flagged={!!invalid} onCommit={onCommit} name={f.name} />;
  } else if (f.type === "long_text") {
    control = <Textarea id={id} rows={3} aria-invalid={invalid} value={text} onFocus={() => setDraft((d) => d ?? stored)} onChange={(e) => setDraft(e.target.value)} onBlur={commitText} maxLength={20000} />;
  } else if (f.type === "date") {
    control = <Input id={id} type="date" aria-invalid={invalid} value={typeof value === "string" ? value.slice(0, 10) : ""} onChange={(e) => void onCommit(e.target.value || null)} />;
  } else {
    const numeric = ["number", "currency", "percent"].includes(f.type);
    control = (
      <Input
        id={id}
        value={text}
        type="text"
        autoComplete="off"
        aria-invalid={invalid}
        inputMode={numeric ? "decimal" : f.type === "phone" ? "tel" : f.type === "email" ? "email" : f.type === "url" ? "url" : undefined}
        className={cn(numeric && "text-right")}
        placeholder={f.type === "datetime" ? "dd/mm/yyyy hh:mm" : f.type === "percent" ? "12,5%" : f.type === "url" ? "https://" : undefined}
        onFocus={() => setDraft((d) => d ?? stored)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitText}
        onKeyDown={(e) => { if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur(); }}
      />
    );
  }
  return (
    <div className="flex flex-col gap-1" data-testid="ws-field" data-field-id={f.id} data-flagged={flagged ? "true" : undefined}>
      {label}
      {control}
      {f.hint && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{f.hint}</span>}
      {error ? <span role="alert" className="text-xs text-bad">{error}</span> : flagged ? <span role="alert" className="text-xs text-bad">Trường bắt buộc, chưa có giá trị.</span> : null}
    </div>
  );
}

function ReadOnly({ f, value }: { f: FieldOut; value: unknown }) {
  const ids = f.type === "user" && typeof value === "string" ? [value] : [];
  const people = usePeopleByIds(ids);
  let body: React.ReactNode;
  if (isEmptyValue(value)) body = <span className="text-muted-foreground">Chưa có</span>;
  else if (f.type === "user") body = <PersonValue id={String(value)} name={people.get(String(value))?.full_name ?? "…"} />;
  else if (f.type === "single_select" || f.type === "multi_select") {
    const opts = optionsOfField(f);
    const list = (Array.isArray(value) ? value : [value]) as string[];
    body = <span className="flex flex-wrap gap-1.5">{list.map((x) => { const i = opts.findIndex((o) => o.id === x); return i < 0 ? null : <OptionChip key={x} option={opts[i]!} index={i} />; })}</span>;
  } else if (f.type === "checkbox") body = <span>{value === true ? "Có" : "Không"}</span>;
  else if (f.type === "rating") body = <span className="inline-flex items-center gap-0.5">{Array.from({ length: Number(value) }, (_, i) => <Star key={i} size={14} aria-hidden className="fill-warn text-warn" />)}<span className="sr-only">{String(value)} sao</span></span>;
  else if (f.type === "url" && typeof value === "string") body = <a href={/^https?:\/\//i.test(value) ? value : `https://${value}`} target="_blank" rel="noopener noreferrer" className="text-primary underline [overflow-wrap:anywhere]">{value}</a>;
  else body = <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{editText(fieldColumn(f), valueRow(value))}</span>;
  return <div className="min-h-9 py-1.5 text-sm">{body}</div>;
}

function UserControl({ id, value, flagged, onCommit, name }: { id: string; value: unknown; flagged: boolean; onCommit: (v: unknown) => void | Promise<void>; name: string }) {
  const uid = typeof value === "string" ? value : null;
  const people = usePeopleByIds([uid]);
  return (
    <PersonSelect label={`Chọn người: ${name}`} allowClear onPick={(p) => void onCommit(p?.id ?? null)} trigger={
      <Button id={id} variant="secondary" aria-invalid={flagged || undefined} className={cn("justify-start", flagged && "!border-bad")}>
        <PersonValue id={uid} name={uid ? (people.get(uid)?.full_name ?? "…") : null} empty="Chọn người" plain />
      </Button>
    } />
  );
}

function FileControl({ f, value, files, taskId, editable, onCommit }: { f: FieldOut; value: unknown; files: FieldFile[]; taskId?: string; editable: boolean; onCommit: (v: unknown) => void | Promise<void> }) {
  const ids = Array.isArray(value) ? (value as string[]) : [];
  const [known, setKnown] = useState<Record<string, FieldFile>>({});
  const [busy, setBusy] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const max = typeof f.config.max_files === "number" ? f.config.max_files : 20;
  const info = (id: string): FieldFile | undefined => known[id] ?? files.find((x) => x.id === id);
  const upload = async (list: FileList | null) => {
    let next = [...ids];
    for (const file of Array.from(list ?? [])) {
      if (next.length >= max) { notify.error(`Trường này nhận tối đa ${max} file.`); break; }
      setBusy((b) => [...b, file.name]);
      try {
        const r = await uploadFile(file);
        setKnown((k) => ({ ...k, [r.id]: { id: r.id, filename: r.filename, size_bytes: r.size_bytes } }));
        next = [...next, r.id];
        await onCommit(next);
      } catch (e) {
        notify.error(uploadError(e, file.name));
      } finally {
        setBusy((b) => b.filter((x) => x !== file.name));
      }
    }
    if (input.current) input.current.value = "";
  };
  const download = async (fid: string) => {
    if (!taskId) return;
    try {
      const r = await api<{ url: string }>("GET", taskPath(taskId, `/attachments/${fid}/download-url`));
      window.open(r.url, "_blank", "noopener");
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Không tải được file.");
    }
  };
  if (!editable && ids.length === 0) return <div className="min-h-9 py-1.5 text-sm text-muted-foreground">Chưa có</div>;
  return (
    <div className="flex flex-col gap-1.5" data-testid="field-files">
      {ids.map((fid) => {
        const x = info(fid);
        return (
          <div key={fid} className="flex min-h-11 items-center gap-2 rounded-lg border border-border-soft bg-card px-2.5 text-sm sm:min-h-9" data-testid="field-file">
            <Paperclip size={14} className="shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1 truncate" title={x?.filename}>{x?.filename ?? "Tệp"}</span>
            {x && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{sizeText(x.size_bytes)}</span>}
            {taskId && <Button variant="ghost" className="!px-2" aria-label={`Tải về ${x?.filename ?? "tệp"}`} onClick={() => void download(fid)}><Download size={15} aria-hidden /></Button>}
            {editable && <Button variant="ghost" className="!px-2" aria-label={`Gỡ ${x?.filename ?? "tệp"}`} onClick={() => { const next = ids.filter((y) => y !== fid); void onCommit(next.length ? next : null); }}><X size={15} aria-hidden /></Button>}
          </div>
        );
      })}
      {busy.map((n) => <div key={n} className="flex items-center gap-1.5 px-2.5 text-xs text-muted-foreground"><Loader2 size={12} className="animate-spin" aria-hidden />Đang tải lên {n}…</div>)}
      {editable && (
        <div>
          <input ref={input} type="file" multiple hidden onChange={(e) => void upload(e.target.files)} data-testid={`field-file-input-${f.id}`} />
          <Button variant="secondary" onClick={() => input.current?.click()}><Paperclip size={14} aria-hidden />Đính kèm file</Button>
        </div>
      )}
    </div>
  );
}
